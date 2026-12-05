/**
 * Where a Home to-do line asked to open (Fauzan, 1 Dec 2026: "When it came out to my to do list at main page. Link it
 * directly to pages for me to do"). A line can name the screen's tab and the part of the screen (`anchor`) where the
 * work is done. The screen takes its tab once when it opens; the part is scrolled to and marked when it appears.
 */
export interface ScreenTarget {
  view: string;
  tab?: string;
  anchor?: string;
}

let pending: ScreenTarget | null = null;

export function setScreenTarget(t: ScreenTarget | null) {
  pending = t;
  if (t?.anchor) scrollToAnchor(t.anchor);
}

/** The tab a Home line asked this screen to open on, read once. */
export function takeScreenTab<T extends string>(view: string): T | null {
  if (!pending || pending.view !== view || !pending.tab) return null;
  const tab = pending.tab as T;
  pending = { ...pending, tab: undefined };
  return tab;
}

/** Waits for the part named by `data-anchor` to appear (screens load their data first), then scrolls to it. */
export function scrollToAnchor(anchor: string, waitMs = 8000) {
  if (typeof document === 'undefined') return;
  const started = Date.now();
  const tick = () => {
    const el = document.querySelector<HTMLElement>(`[data-anchor="${CSS.escape(anchor)}"]`);
    if (el) {
      if (el instanceof HTMLDetailsElement) el.open = true;
      // P176: a folded HR group (closed on a phone) opens first, so the part is not hidden inside it.
      const folded = el.closest<HTMLElement>('.hr-group[data-closed]');
      if (folded?.id) window.dispatchEvent(new CustomEvent('hr-open', { detail: folded.id }));
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      el.classList.add('anchor-flash');
      setTimeout(() => el.classList.remove('anchor-flash'), 2500);
      return;
    }
    if (Date.now() - started < waitMs) setTimeout(tick, 150);
  };
  setTimeout(tick, 0);
}
