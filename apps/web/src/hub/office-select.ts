/** Copy of apps/prima/apps/web/src/office-select.ts (keep the two the same).
 *
 * Agentic Office (P205, Fitri 17 Dec 2026: "in all select dropdowns in Prima make it a select2 searchable select,
 * nicely formatted and readable"). Glue, not upstream: every single-choice <select> in Prima gets a searchable picker
 * drawn over it. The real <select> stays in the page (hidden from the eye, still in the form) and keeps the value:
 * picking an option sets it and sends the same change event a person's pick would, so every screen works unchanged.
 *
 * - Not touched: <select multiple>, list boxes (size > 1), anything inside [data-native-select], and the hidden one behind
 *   the hub's own picker (.ksel-native, P219: its filters showed twice).
 * - Search shows when there are more than SEARCH_FROM options; words match anywhere, accents and case ignored.
 * - Keys: Up/Down/Home/End move, Enter picks, Escape closes, typing a letter on the closed picker opens the search.
 * - Phones (narrow screens): the list opens as a sheet from the bottom.
 * Switch off for one browser with localStorage "agentic.nativeSelects" = "1".
 */

const SEARCH_FROM = 7;
const MARK = 'data-osel';

type Item = { kind: 'group'; label: string } | { kind: 'option'; index: number; label: string; hint: string; disabled: boolean; key: string };

const valueDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!;
const indexDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex')!;
const selectedDesc = Object.getOwnPropertyDescriptor(HTMLOptionElement.prototype, 'selected')!;

const pickers = new Map<HTMLSelectElement, Picker>();
const dirty = new Set<HTMLSelectElement>();
let flushQueued = false;

function queueRefresh(sel: HTMLSelectElement | null | undefined) {
  if (!sel || !pickers.has(sel)) return;
  dirty.add(sel);
  if (flushQueued) return;
  flushQueued = true;
  queueMicrotask(() => {
    flushQueued = false;
    for (const s of dirty) pickers.get(s)?.refresh();
    dirty.clear();
  });
}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

function labelOf(sel: HTMLSelectElement): string {
  const own = sel.getAttribute('aria-label');
  if (own) return own;
  const by = sel.getAttribute('aria-labelledby');
  if (by) {
    const t = by
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent?.trim() ?? '')
      .join(' ')
      .trim();
    if (t) return t;
  }
  const l = sel.labels?.[0];
  if (l) {
    // The label's own words, without the select's options (a <label> often wraps the select).
    const copy = l.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('select, .osel, button').forEach((n) => n.remove());
    const t = copy.textContent?.replace(/\s+/g, ' ').trim();
    if (t) return t;
  }
  return sel.title || sel.name || 'Choose';
}

function itemsOf(sel: HTMLSelectElement): Item[] {
  const out: Item[] = [];
  let group: HTMLOptGroupElement | null = null;
  for (let i = 0; i < sel.options.length; i++) {
    const o = sel.options[i]!;
    if (o.hidden) continue;
    const g = o.parentElement instanceof HTMLOptGroupElement ? o.parentElement : null;
    if (g !== group) {
      group = g;
      if (g) out.push({ kind: 'group', label: g.label });
    }
    const label = (o.label || o.text || '').replace(/\s+/g, ' ').trim();
    out.push({ kind: 'option', index: i, label, hint: o.title || '', disabled: o.disabled || !!g?.disabled, key: fold(`${label} ${o.value} ${g?.label ?? ''}`) });
  }
  return out;
}

function choose(sel: HTMLSelectElement, index: number) {
  if (sel.selectedIndex === index) return;
  indexDesc.set!.call(sel, index);
  sel.dispatchEvent(new Event('input', { bubbles: true }));
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  queueRefresh(sel);
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

let openPicker: Picker | null = null;
let seq = 0;

class Picker {
  readonly btn: HTMLButtonElement;
  private readonly text: HTMLSpanElement;
  private pop: HTMLDivElement | null = null;
  private backdrop: HTMLDivElement | null = null;
  private list: HTMLDivElement | null = null;
  private search: HTMLInputElement | null = null;
  private items: Item[] = [];
  private shown: Extract<Item, { kind: 'option' }>[] = [];
  private active = -1;
  private readonly id = `osel-${++seq}`;

  constructor(readonly sel: HTMLSelectElement) {
    this.btn = el('button', 'osel');
    this.btn.type = 'button';
    this.btn.setAttribute('aria-haspopup', 'listbox');
    this.btn.setAttribute('aria-expanded', 'false');
    this.text = el('span', 'osel-text');
    const caret = el('span', 'osel-caret');
    caret.setAttribute('aria-hidden', 'true');
    this.btn.append(this.text, caret);
    this.size();
    sel.setAttribute(MARK, ''); // hides the real select (office-select.css), after its width was read
    sel.insertAdjacentElement('afterend', this.btn);
    sel.tabIndex = -1;
    sel.setAttribute('aria-hidden', 'true');
    this.btn.addEventListener('click', () => (this.pop ? this.close(true) : this.open('')));
    this.btn.addEventListener('keydown', (e) => this.onButtonKey(e));
    sel.addEventListener('focus', this.forwardFocus);
    sel.addEventListener('change', this.onNativeChange);
    this.refresh();
  }

  /** As wide as the select was drawn: the full line when it filled its box, else its own width. */
  private size() {
    const s = this.sel;
    if (s.style.width) {
      this.btn.style.width = s.style.width;
      return;
    }
    const w = s.offsetWidth;
    const box = s.parentElement?.clientWidth ?? 0;
    if (w > 0 && box > 0 && w >= box - 4) this.btn.classList.add('osel-full');
    else if (w > 0) this.btn.style.minWidth = `${Math.max(w, 96)}px`;
    else {
      const cs = getComputedStyle(s);
      if (cs.width.endsWith('%') || cs.display === 'block') this.btn.classList.add('osel-full');
    }
    // A select styled to sit small (toolbars, table pagers) stays small.
    if (s.classList.contains('btn-sm') || s.classList.contains('input-sm') || s.closest('.toolbar, .table-tools, .dt-tools'))
      this.btn.classList.add('osel-sm');
  }

  private forwardFocus = () => this.btn.focus();
  private onNativeChange = () => queueRefresh(this.sel);

  refresh() {
    const s = this.sel;
    if (!s.isConnected) return;
    const o = s.selectedIndex >= 0 ? s.options[s.selectedIndex] : null;
    const label = o ? (o.label || o.text).replace(/\s+/g, ' ').trim() : '';
    const empty = !o || o.value === '';
    this.text.textContent = label || '—';
    this.btn.classList.toggle('osel-empty', empty);
    this.btn.disabled = s.disabled;
    this.btn.hidden = s.hidden || getComputedStyle(s).display === 'none';
    this.btn.title = label;
    this.btn.setAttribute('aria-label', `${labelOf(s)}: ${label || 'none chosen'}`);
    if (s.required) this.btn.setAttribute('aria-required', 'true');
    else this.btn.removeAttribute('aria-required');
    if (s.getAttribute('aria-invalid') === 'true' || s.matches(':user-invalid')) this.btn.setAttribute('aria-invalid', 'true');
    else this.btn.removeAttribute('aria-invalid');
    if (this.pop) this.render(this.search?.value ?? '');
  }

  private onButtonKey(e: KeyboardEvent) {
    if (this.pop) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ' || (e.altKey && e.key === 'ArrowDown')) {
      e.preventDefault();
      this.open('');
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      this.open(e.key);
    }
  }

  open(typed: string) {
    if (this.btn.disabled) return;
    openPicker?.close(false);
    openPicker = this;
    this.items = itemsOf(this.sel);
    const options = this.items.filter((i) => i.kind === 'option').length;
    const phone = window.matchMedia('(max-width: 640px)').matches;

    const pop = el('div', phone ? 'osel-pop osel-sheet' : 'osel-pop');
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', labelOf(this.sel));
    if (phone) {
      const head = el('div', 'osel-head');
      head.append(el('b', '', labelOf(this.sel)));
      const x = el('button', 'osel-close', '×');
      x.type = 'button';
      x.setAttribute('aria-label', 'Close');
      x.addEventListener('click', () => this.close(true));
      head.append(x);
      pop.append(head);
      this.backdrop = el('div', 'osel-backdrop');
      this.backdrop.addEventListener('pointerdown', () => this.close(true));
      document.body.append(this.backdrop);
    }
    if (options > SEARCH_FROM || typed) {
      const wrap = el('div', 'osel-search');
      const input = el('input');
      input.type = 'search';
      input.placeholder = 'Search…';
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.setAttribute('aria-controls', this.id);
      input.setAttribute('aria-autocomplete', 'list');
      input.value = typed;
      input.addEventListener('input', () => this.render(input.value));
      input.addEventListener('keydown', (e) => this.onListKey(e));
      wrap.append(input);
      pop.append(wrap);
      this.search = input;
    }
    const list = el('div', 'osel-list');
    list.id = this.id;
    list.setAttribute('role', 'listbox');
    list.tabIndex = -1;
    list.addEventListener('keydown', (e) => this.onListKey(e));
    list.addEventListener('pointerdown', (e) => e.preventDefault());
    list.addEventListener('click', (e) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>('[data-i]');
      if (!row || row.getAttribute('aria-disabled') === 'true') return;
      choose(this.sel, Number(row.dataset.i));
      this.close(true);
    });
    pop.append(list);
    this.list = list;
    this.pop = pop;
    document.body.append(pop);
    this.btn.setAttribute('aria-expanded', 'true');
    this.btn.classList.add('osel-open');
    this.render(typed);
    this.place();
    (this.search ?? list).focus({ preventScroll: true });
    if (this.search) this.search.setSelectionRange(typed.length, typed.length);
    document.addEventListener('pointerdown', this.onOutside, true);
    window.addEventListener('resize', this.onMove);
    window.addEventListener('scroll', this.onMove, true);
  }

  private onOutside = (e: PointerEvent) => {
    const t = e.target as Node;
    if (this.pop?.contains(t) || this.btn.contains(t)) return;
    this.close(false);
  };

  private onMove = (e: Event) => {
    if (e.type === 'scroll' && this.pop?.contains(e.target as Node)) return;
    if (!this.btn.isConnected) this.close(false);
    else this.place();
  };

  private place() {
    const pop = this.pop;
    if (!pop || pop.classList.contains('osel-sheet')) return;
    const r = this.btn.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.min(Math.max(r.width, 240), vw - 16);
    pop.style.width = `${width}px`;
    pop.style.left = `${Math.max(8, Math.min(r.left, vw - width - 8))}px`;
    const below = vh - r.bottom - 8;
    const above = r.top - 8;
    const want = Math.min(pop.scrollHeight, 360);
    if (below >= Math.min(want, 220) || below >= above) {
      pop.style.top = `${r.bottom + 4}px`;
      pop.style.bottom = '';
      pop.style.maxHeight = `${Math.min(360, Math.max(160, below - 4))}px`;
    } else {
      pop.style.top = '';
      pop.style.bottom = `${vh - r.top + 4}px`;
      pop.style.maxHeight = `${Math.min(360, Math.max(160, above - 4))}px`;
    }
  }

  private render(query: string) {
    const list = this.list;
    if (!list) return;
    const words = fold(query).split(/\s+/).filter(Boolean);
    const current = this.sel.selectedIndex;
    list.replaceChildren();
    this.shown = [];
    let pendingGroup: string | null = null;
    for (const it of this.items) {
      if (it.kind === 'group') {
        pendingGroup = it.label;
        continue;
      }
      if (words.length && !words.every((w) => it.key.includes(w))) continue;
      if (pendingGroup !== null) {
        const g = el('div', 'osel-group', pendingGroup);
        g.setAttribute('role', 'presentation');
        list.append(g);
        pendingGroup = null;
      }
      const row = el('div', 'osel-opt');
      row.id = `${this.id}-${it.index}`;
      row.setAttribute('role', 'option');
      row.dataset.i = String(it.index);
      row.setAttribute('aria-selected', String(it.index === current));
      if (it.disabled) row.setAttribute('aria-disabled', 'true');
      if (it.hint) row.title = it.hint;
      row.append(highlight(it.label || '—', words));
      if (it.label === '' || this.sel.options[it.index]?.value === '') row.classList.add('osel-opt-empty');
      list.append(row);
      this.shown.push(it);
    }
    if (this.shown.length === 0) list.append(el('div', 'osel-none', 'Nothing matches.'));
    const at = this.shown.findIndex((i) => i.index === current);
    this.setActive(words.length ? this.shown.findIndex((i) => !i.disabled) : at >= 0 ? at : this.shown.findIndex((i) => !i.disabled), true);
  }

  private setActive(n: number, center = false) {
    const list = this.list;
    if (!list) return;
    list.querySelector('.osel-active')?.classList.remove('osel-active');
    this.active = n;
    const it = this.shown[n];
    if (!it) {
      (this.search ?? list).removeAttribute('aria-activedescendant');
      return;
    }
    const row = document.getElementById(`${this.id}-${it.index}`);
    row?.classList.add('osel-active');
    (this.search ?? list).setAttribute('aria-activedescendant', `${this.id}-${it.index}`);
    row?.scrollIntoView({ block: center ? 'center' : 'nearest' });
  }

  private step(from: number, by: number) {
    const n = this.shown.length;
    if (!n) return;
    let i = from;
    for (let k = 0; k < n; k++) {
      i = Math.min(n - 1, Math.max(0, i + by));
      if (!this.shown[i]?.disabled) return this.setActive(i);
      if (i === 0 || i === n - 1) break;
    }
  }

  private onListKey(e: KeyboardEvent) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      this.step(this.active, 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      this.step(this.active, -1);
    } else if (e.key === 'Home' && !this.search) {
      e.preventDefault();
      this.step(-1, 1);
    } else if (e.key === 'End' && !this.search) {
      e.preventDefault();
      this.step(this.shown.length, -1);
    } else if (e.key === 'PageDown') {
      e.preventDefault();
      this.step(this.active, 8);
    } else if (e.key === 'PageUp') {
      e.preventDefault();
      this.step(this.active, -8);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const it = this.shown[this.active];
      if (it && !it.disabled) {
        choose(this.sel, it.index);
        this.close(true);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.close(true);
    } else if (e.key === 'Tab') {
      this.close(false);
    }
  }

  close(focusButton: boolean) {
    if (!this.pop) return;
    this.pop.remove();
    this.backdrop?.remove();
    this.pop = this.backdrop = this.list = this.search = null;
    this.shown = [];
    this.btn.setAttribute('aria-expanded', 'false');
    this.btn.classList.remove('osel-open');
    document.removeEventListener('pointerdown', this.onOutside, true);
    window.removeEventListener('resize', this.onMove);
    window.removeEventListener('scroll', this.onMove, true);
    if (openPicker === this) openPicker = null;
    if (focusButton && this.btn.isConnected) this.btn.focus({ preventScroll: true });
  }

  destroy() {
    this.close(false);
    this.btn.remove();
    this.sel.removeEventListener('focus', this.forwardFocus);
    this.sel.removeEventListener('change', this.onNativeChange);
    this.sel.removeAttribute(MARK);
    this.sel.removeAttribute('aria-hidden');
    this.sel.removeAttribute('tabindex');
  }
}

function highlight(text: string, words: string[]): DocumentFragment {
  const f = document.createDocumentFragment();
  if (!words.length) {
    f.append(text);
    return f;
  }
  // Mark each word found (on the folded text; folding keeps one character per letter for Latin text).
  const folded = fold(text);
  const marks: [number, number][] = [];
  for (const w of words) {
    const at = folded.indexOf(w);
    if (at >= 0 && folded.length === text.length) marks.push([at, at + w.length]);
  }
  marks.sort((a, b) => a[0] - b[0]);
  let pos = 0;
  for (const [a, b] of marks) {
    if (a < pos) continue;
    f.append(text.slice(pos, a), el('mark', '', text.slice(a, b)));
    pos = b;
  }
  f.append(text.slice(pos));
  return f;
}

function wanted(s: HTMLSelectElement): boolean {
  return !s.multiple && s.size <= 1 && !s.closest('[data-native-select], .ksel-native') && !s.hasAttribute(MARK);
}

let scanQueued = false;
function scan() {
  scanQueued = false;
  for (const [s, p] of pickers) {
    if (!s.isConnected) {
      p.destroy();
      pickers.delete(s);
    } else if (!p.btn.isConnected || p.btn.previousElementSibling !== s) {
      // Moved or the picker was taken out by the page: draw it again beside the select.
      p.destroy();
      pickers.delete(s);
    }
  }
  document.querySelectorAll<HTMLSelectElement>(`select:not([${MARK}])`).forEach((s) => {
    if (wanted(s)) pickers.set(s, new Picker(s));
  });
}
function queueScan() {
  if (scanQueued) return;
  scanQueued = true;
  requestAnimationFrame(scan);
}

export function startOfficeSelects() {
  try {
    if (localStorage.getItem('agentic.nativeSelects') === '1') return;
  } catch {
    /* storage refused: pickers stay on */
  }
  // The page setting a value (React does, on every render) redraws the picker's words.
  Object.defineProperty(HTMLSelectElement.prototype, 'value', {
    ...valueDesc,
    set(this: HTMLSelectElement, v: string) {
      valueDesc.set!.call(this, v);
      queueRefresh(this);
    },
  });
  Object.defineProperty(HTMLSelectElement.prototype, 'selectedIndex', {
    ...indexDesc,
    set(this: HTMLSelectElement, v: number) {
      indexDesc.set!.call(this, v);
      queueRefresh(this);
    },
  });
  Object.defineProperty(HTMLOptionElement.prototype, 'selected', {
    ...selectedDesc,
    set(this: HTMLOptionElement, v: boolean) {
      selectedDesc.set!.call(this, v);
      queueRefresh(this.parentElement instanceof HTMLOptGroupElement ? (this.parentElement.parentElement as HTMLSelectElement) : (this.parentElement as HTMLSelectElement));
    },
  });
  new MutationObserver((records) => {
    let structure = false;
    for (const r of records) {
      const t = r.target instanceof Element ? r.target : r.target.parentElement;
      if (t?.closest('.osel-pop, .osel')) continue; // the picker's own drawing
      const sel = t?.closest('select');
      if (sel) queueRefresh(sel);
      if (r.type === 'childList' && !sel) structure = true;
      if (r.type === 'attributes' && t instanceof HTMLSelectElement && (r.attributeName === 'multiple' || r.attributeName === 'size')) structure = true;
    }
    if (structure) queueScan();
  }).observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['disabled', 'hidden', 'label', 'selected', 'multiple', 'size', 'aria-invalid'],
  });
  queueScan();
}
