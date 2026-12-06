import { useCallback, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * Fewer words on screen (Fauzan, 28 Nov 2026: "make sure its not clutter with words. Just put ? for descriptions of it
 * if needed"). A long explanation shows as a small ? button; tapping it opens the text and tapping again closes it.
 * Warnings, errors and messages that depend on what the person did are not hidden this way.
 *
 * P177b (Fitri, 7 Dec 2026: "the ? icon is not align well in most pages"): one place decides how every ? looks and sits.
 * - The ? is a small circle (22 px, a 44 px tap area) that sits on the line of the title, label or row it explains:
 *   after a heading it stays beside the heading (styles/polish.css), in a row it is one more item of the row.
 * - The explanation opens as a small card anchored under the ? (above it when there is no room below). It floats over
 *   the page, so nothing below it moves; it closes on a tap outside, on Escape (focus goes back to the ?) and on the ?.
 * - A ? that ends up alone on its own line (nothing beside it) says "About this" next to the circle, so it reads as a
 *   link rather than a stray mark.
 * className and style were the open text's own look when it opened in place; the card has one look everywhere now, so
 * they are kept only so the screens that pass them need no change.
 */
export function Help({ children, label }: { className?: string; style?: CSSProperties; children: ReactNode; label?: string }) {
  const [open, setOpen] = useState(false);
  const [alone, setAlone] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const id = useId();
  const [pos, setPos] = useState<CSSProperties & { '--help-arrow'?: string }>({ visibility: 'hidden' });

  // Alone on its line: neither the element before it nor the one after it shares the ?'s line.
  useLayoutEffect(() => {
    const w = wrap.current;
    if (!w) return;
    const check = () => {
      const q = btn.current?.getBoundingClientRect();
      if (!q || !q.height) return;
      const mid = (q.top + q.bottom) / 2;
      const beside = (e: Element | null) => {
        if (!e) return false;
        const r = e.getBoundingClientRect();
        return r.height > 0 && r.top <= mid && r.bottom >= mid;
      };
      setAlone(!beside(w.previousElementSibling) && !beside(w.nextElementSibling));
    };
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);

  const place = useCallback(() => {
    const b = btn.current?.getBoundingClientRect();
    const c = card.current;
    if (!b || !c) return;
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const width = Math.min(340, vw - 16);
    const left = Math.max(8, Math.min(b.left + b.width / 2 - 28, vw - width - 8));
    const h = c.offsetHeight;
    const below = b.bottom + 8 + h <= vh - 8 || b.top - 8 - h < 8;
    setPos({
      width,
      left,
      top: below ? b.bottom + 8 : Math.max(8, b.top - 8 - h),
      '--help-arrow': `${Math.round(b.left + b.width / 2 - left)}px`,
      visibility: 'visible',
    });
    c.dataset.side = below ? 'below' : 'above';
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      setPos({ visibility: 'hidden' });
      return;
    }
    place();
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (btn.current?.contains(t) || card.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Before an open drawer's own Escape (drawer-focus.ts skips a handled key): only the card closes.
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      btn.current?.focus({ preventScroll: true });
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, place]);

  const name = label ?? 'What is this?';
  return (
    <span ref={wrap} className="help-wrap" data-alone={alone || undefined} data-open={open || undefined}>
      <button
        ref={btn}
        type="button"
        className="help-q"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-describedby={open ? id : undefined}
        aria-label={name}
        title={open ? undefined : name}
        onClick={(e) => {
          // Not the row, label or folding summary it sits in: only the ? opens.
          e.preventDefault();
          e.stopPropagation();
          setOpen((o) => !o);
        }}
      >
        <span className="help-q-mark" aria-hidden="true">
          ?
        </span>
        {alone && <span className="help-q-text">About this</span>}
      </button>
      {open &&
        createPortal(
          // A tap on the card stays in the card (React passes a portal's clicks up to the row or summary the ? sits in).
          <div ref={card} id={id} role="tooltip" className="help-pop" style={pos} onClick={(e) => e.stopPropagation()}>
            <div className="help-pop-body">{children}</div>
          </div>,
          document.body,
        )}
    </span>
  );
}
