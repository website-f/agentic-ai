import { createRef, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type DragEvent as ReactDragEvent } from 'react';

/**
 * P170 (Fitri, 2 Dec 2026: "when I try to drag, the background gets auto-selected (random things get highlighted) and it
 * is hard to navigate. Enhance the whole org chart canvas to be more like an advanced editor. When I Open all or Close
 * all, sometimes things go missing ... make it automatically go to the root items. Same when I expand: it is buggy. Make
 * the whole experience smooth and fast").
 *
 * The chart's camera: where it is (a move and a zoom) is kept here, not in React state, and written straight to the
 * canvas's transform at most once a frame, so moving and zooming never draw the tree again. Dragging moves only after a
 * few pixels (a click stays a click), never selects text, and Space or the middle button moves over the boxes too.
 * Moves made by the chart itself (Fit, Center on the top, Open all, Close all, finding a person) glide there.
 *
 * Why things went missing: the chart is centred on its widest row and drawn from its top left corner, so opening or
 * closing boxes made it wider or narrower and moved every box sideways while the view stayed where it was (Close all
 * could leave an empty screen, Open all put the top far off to one side), and the first fit of the Departments and
 * Companies views ran on "Loading the structure…" before the tree was there. Now Open all and Close all fit the top of
 * the chart once the new layout is drawn (again while it settles), the box you open or close stays exactly where it was
 * on screen (measured before and after the change), and what it opened is brought into view.
 */
export type Cam = { s: number; x: number; y: number };
export const MIN = 0.2;
export const MAX = 1.8;
/** A fitted chart is never made smaller than this (names stay readable). */
const FIT_MIN = 0.5;
const PAD = 24;
/** The zoom buttons and the key sit over the bottom of the canvas. */
const BOTTOM = 72;
const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));
/** Where a press never moves the chart: typing, and the open menus. */
const NO_PAN = 'input, textarea, select, [contenteditable="true"], .oc-menu';
/** Where a press is left alone (no text-selection guard): controls, and boxes that are dragged onto others. */
const OWN_PRESS = 'button, a, input, textarea, select, label, [contenteditable="true"], [draggable="true"], .oc-menu';
const TYPING = 'input, textarea, select, button, [contenteditable="true"]';

type Fit = { kind: 'roots' | 'all'; smooth: boolean; until: number; ran: boolean };
type Anim = { from: Cam; to: Cam; t0: number; ms: number; raf: number; at?: { x: number; y: number } };

function reduced(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/** Whether a wheel turn over `target` should scroll a list inside the chart (a long team) rather than zoom. */
function scrollsInside(target: EventTarget | null, stopAt: Element, dx: number, dy: number): boolean {
  for (let el = target instanceof Element ? target : null; el && el !== stopAt; el = el.parentElement) {
    if (el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1) continue;
    const cs = getComputedStyle(el);
    if (dy && /(auto|scroll)/.test(cs.overflowY) && ((dy < 0 && el.scrollTop > 0) || (dy > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 1))) return true;
    if (dx && /(auto|scroll)/.test(cs.overflowX) && ((dx < 0 && el.scrollLeft > 0) || (dx > 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 1))) return true;
  }
  return false;
}

function createCamera(initial: Cam | null, settled: () => void) {
  const view = createRef<HTMLDivElement>();
  const inner = createRef<HTMLDivElement>();
  const pct = createRef<HTMLSpanElement>();
  const zoomOutBtn = createRef<HTMLButtonElement>();
  const zoomInBtn = createRef<HTMLButtonElement>();
  const cam = { current: initial ? { ...initial } : { s: 1, x: 0, y: 0 } };
  /** The camera last written to the page (measurements are taken against it). */
  let shown: Cam = { ...cam.current };
  let frame = 0;
  let anim: Anim | null = null;
  let fitReq: Fit | null = null;
  let anchor: { el: HTMLElement; x: number; y: number } | null = null;
  let after: (() => void) | null = null;
  // Back from a member's page the chart is where it was: no fit takes that back.
  let touched = !!initial;
  let saveTimer = 0;
  let movingTimer = 0;
  let space = false;
  let suppressClick = false;
  const g = { pts: new Map<number, { x: number; y: number }>(), sx: 0, sy: 0, on: false, last: null as { x: number; y: number; d: number } | null };

  const write = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    const el = inner.current;
    if (!el) return;
    const c = cam.current;
    el.style.transform = `translate3d(${c.x}px, ${c.y}px, 0) scale(${c.s})`;
    shown = { ...c };
    if (pct.current) pct.current.textContent = `${Math.round(c.s * 100)}%`;
    if (zoomOutBtn.current) zoomOutBtn.current.disabled = c.s <= MIN + 0.001;
    if (zoomInBtn.current) zoomInBtn.current.disabled = c.s >= MAX - 0.001;
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(settled, 300);
  };
  const flush = () => {
    if (frame) write();
  };
  /** While it moves the canvas is one layer (fast); at rest it is drawn sharp at its size. */
  const moving = () => {
    view.current?.classList.add('is-moving');
    window.clearTimeout(movingTimer);
    movingTimer = window.setTimeout(() => view.current?.classList.remove('is-moving'), 220);
  };
  const put = (c: Cam) => {
    cam.current = { s: clamp(c.s, MIN, MAX), x: c.x, y: c.y };
    moving();
    if (!frame) frame = requestAnimationFrame(write);
  };
  const jump = (c: Cam) => {
    stop();
    cam.current = { s: clamp(c.s, MIN, MAX), x: c.x, y: c.y };
    write();
  };
  const stop = () => {
    if (anim) cancelAnimationFrame(anim.raf);
    anim = null;
  };
  /** The person moved the chart: nothing pending (a fit, a glide) takes it back. */
  const byHand = () => {
    stop();
    touched = true;
    fitReq = null;
  };
  const fitting = () => {
    if (fitReq && performance.now() > fitReq.until) fitReq = null;
    return !!fitReq;
  };

  /** A smooth move to `to` (eased). With `at`, the point of the screen at `at` stays put while the size changes. */
  const animate = (to: Cam, ms = 280, at?: { x: number; y: number }) => {
    stop();
    flush();
    const target = { s: clamp(to.s, MIN, MAX), x: to.x, y: to.y };
    const from = { ...cam.current };
    if (reduced() || (Math.abs(from.s - target.s) < 0.001 && Math.hypot(from.x - target.x, from.y - target.y) < 1)) return jump(target);
    const a: Anim = { from, to: target, t0: performance.now(), ms, raf: 0, at };
    const step = (now: number) => {
      const k = Math.min(1, (now - a.t0) / a.ms);
      const e = 1 - (1 - k) ** 3;
      const s = a.from.s + (a.to.s - a.from.s) * e;
      cam.current = a.at
        ? { s, x: a.at.x - ((a.at.x - a.from.x) * s) / a.from.s, y: a.at.y - ((a.at.y - a.from.y) * s) / a.from.s }
        : { s, x: a.from.x + (a.to.x - a.from.x) * e, y: a.from.y + (a.to.y - a.from.y) * e };
      if (k >= 1) cam.current = { ...a.to };
      moving();
      write();
      if (k < 1) a.raf = requestAnimationFrame(step);
      else if (anim === a) anim = null;
    };
    anim = a;
    a.raf = requestAnimationFrame(step);
  };

  // ---------- measuring (in the chart's own, unscaled units, from its top left corner)
  const local = (el: Element, ir: DOMRect) => {
    const r = el.getBoundingClientRect();
    return { l: (r.left - ir.left) / shown.s, t: (r.top - ir.top) / shown.s, w: r.width / shown.s, h: r.height / shown.s };
  };
  /** The top row of boxes (the root items): their span, and the middle of the one with the most under it. */
  const roots = () => {
    const box = inner.current;
    if (!box) return null;
    flush();
    const ir = box.getBoundingClientRect();
    let top = Infinity;
    const rs: { el: Element; l: number; t: number; w: number }[] = [];
    for (const b of box.querySelectorAll('.oc-box')) {
      const r = local(b, ir);
      if (!r.w) continue;
      rs.push({ el: b, ...r });
      top = Math.min(top, r.t);
    }
    const row = rs.filter((r) => r.t <= top + 12);
    if (!row.length) return null;
    // The main root: the widest tree under a top box (the chief among a chairman and a vice chairman with nobody under).
    let main = row[0];
    let widest = -1;
    for (const r of row) {
      const w = (r.el.closest('.oc-node') as HTMLElement | null)?.offsetWidth ?? 0;
      if (w > widest) {
        widest = w;
        main = r;
      }
    }
    return { l: Math.min(...row.map((r) => r.l)), r: Math.max(...row.map((r) => r.l + r.w)), main: main.l + main.w / 2 };
  };
  /** The top of the chart in the middle, at a size that shows its width when it can (`keep`: at the size it is now). */
  const rootsView = (keep: boolean): Cam | null => {
    const el = view.current;
    const box = inner.current;
    if (!el || !box || !el.clientWidth || !box.offsetWidth) return null;
    const vw = el.clientWidth;
    const w = box.offsetWidth;
    const r = roots();
    const room = vw - 2 * PAD;
    let s = cam.current.s;
    // The whole width when it fits at a readable size, else all the root items when they fit, else the main one.
    if (!keep) s = clamp(room / w, FIT_MIN, 1);
    const cx = w * s <= room + 1 || !r ? w / 2 : (r.r - r.l) * s <= room + 1 ? (r.l + r.r) / 2 : r.main;
    return { s, x: vw / 2 - cx * s, y: 28 };
  };
  /** The whole chart on the screen. */
  const allView = (): Cam | null => {
    const el = view.current;
    const box = inner.current;
    if (!el || !box || !box.offsetWidth) return null;
    const w = box.offsetWidth;
    const h = box.offsetHeight;
    const vw = el.clientWidth;
    const vh = el.clientHeight;
    const s = clamp(Math.min((vw - 2 * PAD) / w, (vh - 2 * PAD) / h, 1), MIN, 1);
    return { s, x: (vw - w * s) / 2, y: Math.max(PAD, (vh - h * s) / 2) };
  };
  const runFit = () => {
    const r = fitReq;
    if (!r) return;
    r.ran = true;
    const to = r.kind === 'roots' ? rootsView(false) : allView();
    if (!to) return;
    if (r.smooth) animate(to);
    else jump(to);
  };

  // ---------- keeping what was touched where it was
  /** Remembers where this box is, to keep it on the same spot of the screen when the layout changes. */
  const pin = (target: EventTarget | null) => {
    const box = inner.current;
    const el = target instanceof HTMLElement ? (target.closest<HTMLElement>('.oc-box, .oc-team, .oc-roles, .oc-pcard, .oc-pair') ?? target) : null;
    if (!box || !el || !box.contains(el) || el === box) return;
    // A press in the chart: the person takes over from a fit still settling.
    fitReq = null;
    flush();
    const r = local(el, box.getBoundingClientRect());
    // Its top middle (the tree is centred under each box, so a box that changes width stays centred on its spot).
    anchor = { el, x: r.l + r.w / 2, y: r.t };
  };
  /** After a change of layout: the pinned box back on its spot (before the change is painted). */
  const reanchor = () => {
    const a = anchor;
    const box = inner.current;
    if (!a || !box || fitting()) return;
    if (!a.el.isConnected) {
      anchor = null;
      return;
    }
    flush();
    const r = local(a.el, box.getBoundingClientRect());
    const dx = a.x - (r.l + r.w / 2);
    const dy = a.y - r.t;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
    a.x = r.l + r.w / 2;
    a.y = r.t;
    stop();
    const c = cam.current;
    cam.current = { s: c.s, x: c.x + dx * c.s, y: c.y + dy * c.s };
    write();
  };
  /** What a box just opened, brought into view (the box itself stays on screen). */
  const reveal = (btn: HTMLElement) => {
    const el = view.current;
    const node = btn.closest('.oc-node');
    const box = btn.closest('.oc-box, .oc-team, .oc-roles') ?? btn;
    if (!el || !node) return;
    flush();
    const vr = el.getBoundingClientRect();
    const nr = node.getBoundingClientRect();
    const br = box.getBoundingClientRect();
    const vw = vr.width;
    const vh = vr.height;
    const n = { l: nr.left - vr.left, r: nr.right - vr.left, b: nr.bottom - vr.top };
    const b = { l: br.left - vr.left, r: br.right - vr.left, t: br.top - vr.top };
    let dx = 0;
    let dy = 0;
    if (n.r - n.l <= vw - 2 * PAD) {
      if (n.l < PAD) dx = PAD - n.l;
      else if (n.r > vw - PAD) dx = vw - PAD - n.r;
    } else if (b.l < PAD || b.r > vw - PAD || Math.abs((b.l + b.r) / 2 - vw / 2) > vw / 4) dx = vw / 2 - (b.l + b.r) / 2;
    if (n.b > vh - BOTTOM) dy = -Math.min(n.b - (vh - BOTTOM), Math.max(0, b.t - PAD));
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
    const c = cam.current;
    animate({ s: c.s, x: c.x + dx, y: c.y + dy });
  };

  // ---------- what the chart does
  const zoomBy = (factor: number, at?: { x: number; y: number }, smooth = false) => {
    const el = view.current;
    if (!el) return;
    const p = at ?? { x: el.clientWidth / 2, y: el.clientHeight / 2 };
    const base = smooth && anim && !anim.at ? anim.to : cam.current;
    const s = clamp(base.s * factor, MIN, MAX);
    const to = { s, x: p.x - ((p.x - base.x) * s) / base.s, y: p.y - ((p.y - base.y) * s) / base.s };
    if (smooth) animate(to, 200);
    else {
      stop();
      put(to);
    }
  };
  const panBy = (dx: number, dy: number, smooth = false) => {
    const base = smooth && anim && !anim.at ? anim.to : cam.current;
    const to = { s: base.s, x: base.x + dx, y: base.y + dy };
    if (smooth) animate(to, 160);
    else {
      stop();
      put(to);
    }
  };

  const api = {
    view,
    inner,
    pct,
    zoomOutBtn,
    zoomInBtn,
    cam,
    write,
    /** Zoom by a step from the middle (or a point), as the buttons and keys do. */
    zoom: (factor: number, at?: { x: number; y: number }) => {
      byHand();
      zoomBy(factor, at, true);
    },
    /** Back to 100%, from the middle. */
    zoomTo: (s: number) => {
      const el = view.current;
      if (!el) return;
      byHand();
      const at = { x: el.clientWidth / 2, y: el.clientHeight / 2 };
      const c = cam.current;
      animate({ s, x: at.x - ((at.x - c.x) * s) / c.s, y: at.y - ((at.y - c.y) * s) / c.s }, 240, at);
    },
    pan: (dx: number, dy: number) => {
      byHand();
      panBy(dx, dy, true);
    },
    /** Fit (F, 0): the whole chart on the screen. */
    fitAll: () => {
      byHand();
      const to = allView();
      if (to) animate(to);
    },
    /** Center on the top: the root items in the middle, at the size the chart is now. */
    centerTop: () => {
      byHand();
      const to = rootsView(true);
      if (to) animate(to);
    },
    /**
     * Fit the top of the chart once the next layout is drawn (Open all, Close all, another view), and again while it
     * settles (a second or so), unless the person moves it first.
     */
    requestFit: (kind: 'roots' | 'all', smooth: boolean) => {
      anchor = null;
      touched = false;
      stop();
      fitReq = { kind, smooth, until: performance.now() + 900, ran: false };
      requestAnimationFrame(() => {
        if (fitReq && !fitReq.ran) runFit();
      });
    },
    /** The structure arrived: fit it unless the chart has been moved since the last fit. */
    refitIfUntouched: () => {
      if (touched) return;
      fitReq = { kind: 'roots', smooth: false, until: performance.now() + 900, ran: false };
      runFit();
    },
    /** Runs `fn` once the next layout is drawn (opening the path to a person found, then moving to them). */
    after: (fn: () => void) => {
      anchor = null;
      fitReq = null;
      after = fn;
      requestAnimationFrame(() => {
        if (after === fn) {
          after = null;
          fn();
        }
      });
    },
    /** After each render of the chart (before it is painted). */
    afterCommit: () => {
      if (after) {
        const fn = after;
        after = null;
        fn();
      } else if (fitReq && !fitReq.ran) runFit();
      else reanchor();
    },
    /** Moves so this box is in view, a little above the middle. */
    centerOn: (node: Element) => {
      const el = view.current;
      const box = inner.current;
      if (!el || !box) return;
      byHand();
      flush();
      const r = local(node, box.getBoundingClientRect());
      const s = Math.max(cam.current.s, 0.85);
      animate({ s, x: el.clientWidth / 2 - (r.l + r.w / 2) * s, y: el.clientHeight * 0.35 - r.t * s }, 340);
    },
    // ---------- listeners for the canvas element
    bind: {
      onPointerDownCapture: (e: ReactPointerEvent<HTMLDivElement>) => pin(e.target),
      onKeyDownCapture: (e: { target: EventTarget }) => pin(e.target),
      onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => {
        const t = e.target as HTMLElement;
        const el = view.current;
        if (!el || t.closest(NO_PAN)) return;
        const mouse = e.pointerType === 'mouse';
        if (mouse && e.button !== 0 && e.button !== 1) return;
        // Space or the middle button: move from anywhere, over the boxes too.
        const force = mouse && (e.button === 1 || space);
        // A box that is dragged onto another (a new line, a role) keeps its own drag with the mouse.
        if (mouse && !force && t.closest('[draggable="true"]')) return;
        if (mouse) g.pts.clear();
        g.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (g.pts.size === 1) {
          g.sx = e.clientX;
          g.sy = e.clientY;
        }
        g.last = null;
        if (force || g.pts.size > 1) begin();
      },
      onPointerMove: (e: ReactPointerEvent<HTMLDivElement>) => {
        const p = g.pts.get(e.pointerId);
        const el = view.current;
        if (!p || !el) return;
        if (e.pointerType === 'mouse' && e.buttons === 0) return end(e.pointerId);
        p.x = e.clientX;
        p.y = e.clientY;
        if (!g.on) {
          // A few pixels first: a click on a box stays a click.
          if (Math.hypot(e.clientX - g.sx, e.clientY - g.sy) < (e.pointerType === 'mouse' ? 4 : 8)) return;
          begin();
        }
        const ps = [...g.pts.values()];
        const r = el.getBoundingClientRect();
        const cx = ps.reduce((a, q) => a + q.x, 0) / ps.length - r.left;
        const cy = ps.reduce((a, q) => a + q.y, 0) / ps.length - r.top;
        const d = ps.length > 1 ? Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y) : 0;
        const l = g.last;
        if (l) {
          let { s, x, y } = cam.current;
          if (d && l.d) {
            const ns = clamp(s * (d / l.d), MIN, MAX);
            x = cx - ((cx - x) * ns) / s;
            y = cy - ((cy - y) * ns) / s;
            s = ns;
          }
          put({ s, x: x + (cx - l.x), y: y + (cy - l.y) });
        }
        g.last = { x: cx, y: cy, d };
      },
      onPointerUp: (e: ReactPointerEvent<HTMLDivElement>) => end(e.pointerId),
      onPointerCancel: (e: ReactPointerEvent<HTMLDivElement>) => end(e.pointerId),
      onLostPointerCapture: (e: ReactPointerEvent<HTMLDivElement>) => end(e.pointerId),
      onMouseDown: (e: ReactMouseEvent<HTMLDivElement>) => {
        const t = e.target as HTMLElement;
        // The middle button never starts the browser's own scrolling here.
        if (e.button === 1) return e.preventDefault();
        if (t.closest(OWN_PRESS)) {
          // Space held: a box is moved over, not dragged.
          if (space && e.button === 0 && !t.closest('input, textarea, select')) e.preventDefault();
          return;
        }
        // The background and the text of a box: no text selection, no highlight.
        e.preventDefault();
        view.current?.focus({ preventScroll: true });
      },
      onClickCapture: (e: ReactMouseEvent<HTMLDivElement>) => {
        if (suppressClick) {
          // The press that moved the chart is not also a click on what it started on.
          suppressClick = false;
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        const btn = (e.target as HTMLElement).closest<HTMLElement>('button');
        if (!btn || !inner.current?.contains(btn)) return;
        const opens = btn.matches('.oc-toggle, .oc-sunit-team');
        // React has drawn the change by the next frame: the box back on its spot, then what it opened into view.
        requestAnimationFrame(() => {
          reanchor();
          if (opens && btn.isConnected && (btn.getAttribute('aria-expanded') === 'true' || btn.getAttribute('aria-pressed') === 'true')) reveal(btn);
        });
      },
      onInputCapture: () => requestAnimationFrame(reanchor),
      onDragStartCapture: (e: ReactDragEvent<HTMLDivElement>) => {
        if (g.on || space) e.preventDefault();
      },
    },
    /** Window and element listeners (wheel, Safari's pinch, Space, sizes); returns the clean-up. */
    attach: () => {
      const el = view.current;
      const box = inner.current;
      if (!el || !box) return () => undefined;
      const onWheel = (e: WheelEvent) => {
        const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1;
        const dx = e.deltaX * k;
        const dy = e.deltaY * k;
        if (!e.ctrlKey && !e.metaKey && scrollsInside(e.target, el, dx, dy)) return;
        e.preventDefault();
        byHand();
        const r = el.getBoundingClientRect();
        const at = { x: e.clientX - r.left, y: e.clientY - r.top };
        // A trackpad pinch comes as the wheel with Ctrl; Shift and sideways turns move left and right.
        if (e.ctrlKey || e.metaKey) zoomBy(clamp(Math.exp(-dy * 0.01), 0.5, 2), at);
        else if (e.shiftKey) panBy(-(dx || dy), 0);
        else if (Math.abs(dy) >= Math.abs(dx)) zoomBy(clamp(Math.exp(-dy * 0.0018), 0.5, 2), at);
        else panBy(-dx, 0);
      };
      // Safari's trackpad pinch (its own gesture events); a phone pinch is handled by the pointers.
      let gs = 1;
      const onGestureStart = (e: Event) => {
        e.preventDefault();
        if (g.pts.size) return;
        byHand();
        gs = 1;
      };
      const onGestureChange = (e: Event) => {
        e.preventDefault();
        if (g.pts.size) return;
        const ge = e as Event & { scale: number; clientX: number; clientY: number };
        const r = el.getBoundingClientRect();
        zoomBy(ge.scale / gs, { x: ge.clientX - r.left, y: ge.clientY - r.top });
        gs = ge.scale;
      };
      const typing = (t: EventTarget | null) => t instanceof Element && !!t.closest(TYPING);
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key !== ' ' || typing(e.target) || document.querySelector('.drawer, .oc-side')) return;
        e.preventDefault();
        if (!space) {
          space = true;
          el.classList.add('is-space');
        }
      };
      const offSpace = () => {
        space = false;
        el.classList.remove('is-space');
      };
      const onKeyUp = (e: KeyboardEvent) => {
        if (e.key === ' ') offSpace();
      };
      // The chart's size changes (window, phone turned): the middle stays in the middle.
      let vw = el.clientWidth;
      const viewSize = new ResizeObserver(() => {
        const w = el.clientWidth;
        if (w && vw && w !== vw) {
          const c = cam.current;
          cam.current = { ...c, x: c.x + (w - vw) / 2 };
          if (anim) {
            anim.from = { ...anim.from, x: anim.from.x + (w - vw) / 2 };
            anim.to = { ...anim.to, x: anim.to.x + (w - vw) / 2 };
          }
          write();
        }
        vw = w;
      });
      // The tree's size changes (boxes opened or closed, a team searched, the structure read again): while a fit is
      // asked for, fit again; otherwise the box last touched stays where it was.
      const treeSize = new ResizeObserver(() => {
        if (fitting()) runFit();
        else reanchor();
      });
      el.addEventListener('wheel', onWheel, { passive: false });
      el.addEventListener('gesturestart', onGestureStart);
      el.addEventListener('gesturechange', onGestureChange);
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      window.addEventListener('blur', offSpace);
      viewSize.observe(el);
      treeSize.observe(box);
      return () => {
        el.removeEventListener('wheel', onWheel);
        el.removeEventListener('gesturestart', onGestureStart);
        el.removeEventListener('gesturechange', onGestureChange);
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup', onKeyUp);
        window.removeEventListener('blur', offSpace);
        viewSize.disconnect();
        treeSize.disconnect();
        stop();
        if (frame) cancelAnimationFrame(frame);
        window.clearTimeout(saveTimer);
        window.clearTimeout(movingTimer);
      };
    },
  };

  function begin() {
    const el = view.current;
    if (!el) return;
    if (!g.on) {
      g.on = true;
      byHand();
      el.classList.add('is-panning');
      window.getSelection()?.removeAllRanges();
    }
    for (const id of g.pts.keys())
      try {
        el.setPointerCapture(id);
      } catch {
        /* that pointer is already up */
      }
  }
  function end(id: number) {
    if (!g.pts.delete(id)) return;
    g.last = null;
    if (g.pts.size || !g.on) return;
    g.on = false;
    view.current?.classList.remove('is-panning');
    suppressClick = true;
    window.setTimeout(() => (suppressClick = false), 0);
  }

  return api;
}

export type OrgCamera = ReturnType<typeof createCamera>;

/** The chart's camera (see above). `settled` runs a moment after it stops moving (to remember where it is). */
export function useOrgCamera(initial: Cam | null, settled: () => void): OrgCamera {
  const latest = useRef(settled);
  latest.current = settled;
  const [camera] = useState(() => createCamera(initial, () => latest.current()));
  useLayoutEffect(() => {
    camera.write();
    return camera.attach();
  }, [camera]);
  return camera;
}
