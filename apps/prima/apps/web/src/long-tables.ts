/**
 * Staff ease recheck (Fauzan, 29 Nov 2026: "Make my staff life easier"), items U5 and U6.
 *
 * U5: a table with more than 25 rows shows its first 20 and a "Show all N rows" button, so a long screen (HR monitor,
 * FWM home) opens short and the person reaches the next panel without scrolling past hundreds of lines. Nothing is
 * cut from the data: one press shows every row, and a table filtered down to 25 or fewer shows in full again.
 *
 * U6: on a phone a table of four or more columns shows each row as a card, with each value under its column name,
 * instead of a strip that scrolls sideways.
 *
 * Both work on the page itself, like the screen language, so every screen gets them without its own code. A table
 * marked data-keep="all" is left alone (printed rosters, price tables).
 */

const CLIP_OVER = 25;
const SHOW = 20;
// P152 (Fitri, 30 Nov 2026: "super mobile friendly"): a phone shows each row as a card, so a long table opens with its
// first 6 (over 8 rows) instead of 20: twenty cards of a dozen figures were a whole screen each (Site profit and loss).
const PHONE_CLIP_OVER = 8;
const PHONE_SHOW = 6;
const isPhone = () =>
  typeof window !== "undefined" && !!window.matchMedia?.("(max-width: 640px)").matches;
// P152: long lists drawn as rows (HR and people queues): the same first rows and Show all as a table.
const LISTS = "ul.hx-rows, ul.list";
const over = () => (isPhone() ? PHONE_CLIP_OVER : CLIP_OVER);
const shown = () => (isPhone() ? PHONE_SHOW : SHOW);

function rows(t: HTMLTableElement): HTMLTableRowElement[] {
  const b = t.tBodies[0];
  return b ? (Array.from(b.rows) as HTMLTableRowElement[]) : [];
}

/** P152: the rows of a long list (ul.hx-rows, ul.list) count like a table's. */
function items(t: HTMLElement): Element[] {
  return t instanceof HTMLTableElement ? rows(t) : Array.from(t.children).filter((c) => c.tagName === "LI");
}

function headers(t: HTMLTableElement): string[] {
  const head = t.tHead?.rows[0];
  if (!head) return [];
  return Array.from(head.cells).map((c) => (c.textContent ?? "").trim());
}

function moreButton(t: HTMLElement): HTMLButtonElement | null {
  const n = t.nextElementSibling;
  return n instanceof HTMLButtonElement && n.dataset.longMore === "1"
    ? n
    : null;
}

function label(t: HTMLTableElement) {
  const hs = headers(t);
  if (hs.length < 4) {
    if (t.dataset.cards) delete t.dataset.cards;
    return;
  }
  const sig = hs.join("|");
  if (t.dataset.cards !== "1") t.dataset.cards = "1";
  tappable(t);
  const fresh = t.dataset.cols !== sig;
  if (fresh) t.dataset.cols = sig;
  for (const r of rows(t)) {
    const cells = Array.from(r.cells);
    if (cells.length !== hs.length) continue; // a sub-row or a spanning note keeps its own layout
    cells.forEach((c, i) => {
      if (fresh || !c.hasAttribute("data-label")) {
        const want = hs[i];
        if (c.getAttribute("data-label") !== want)
          c.setAttribute("data-label", want);
      }
    });
  }
}

/** Button research change 8 (5 Dec 2026): a card row with one Open button opens with a tap anywhere on the row. */
const OPEN_WORDS = /^(open|view|lihat|buka|details|butiran|see|semak)\b/i;
function tappable(t: HTMLTableElement) {
  for (const r of rows(t)) {
    const btns = Array.from(r.querySelectorAll<HTMLButtonElement>("button"));
    const open = btns.filter((b) => OPEN_WORDS.test((b.textContent ?? "").trim()));
    if (open.length !== 1) {
      if (r.dataset.tap) delete r.dataset.tap;
      continue;
    }
    const b = open[0];
    if (r.dataset.tap !== "1") r.dataset.tap = "1";
    if (b.dataset.tapOpen !== "1") b.dataset.tapOpen = "1";
    if (r.dataset.tapBound === "1") continue;
    r.dataset.tapBound = "1";
    r.addEventListener("click", (e) => {
      if (r.dataset.tap !== "1") return;
      const target = e.target as Element;
      if (target.closest("button, a, input, select, textarea, label, summary")) return;
      const own = r.querySelector<HTMLButtonElement>('button[data-tap-open="1"]');
      if (own && !own.disabled) own.click();
    });
  }
}

function clip(t: HTMLElement, lang: () => string) {
  const n = items(t).length;
  let btn = moreButton(t);
  const show = String(shown());
  if (t.dataset.show !== show) t.dataset.show = show;
  if (n <= over()) {
    if (t.dataset.clip) delete t.dataset.clip;
    btn?.remove();
    return;
  }
  if (!t.dataset.clip) t.dataset.clip = "on";
  if (!btn) {
    btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-sm long-more";
    btn.dataset.longMore = "1";
    btn.addEventListener("click", () => {
      t.dataset.clip = t.dataset.clip === "on" ? "off" : "on";
      paint(t, btn!, lang());
    });
    t.after(btn);
  }
  paint(t, btn, lang());
}

function paint(t: HTMLElement, btn: HTMLButtonElement, lang: string) {
  const n = items(t).length;
  const ms = lang !== "en";
  const text =
    t.dataset.clip === "on"
      ? ms
        ? `Tunjuk semua ${n} baris (${n - shown()} lagi)`
        : `Show all ${n} rows (${n - shown()} more)`
      : ms
        ? `Tunjuk ${shown()} baris pertama sahaja`
        : `Show the first ${shown()} only`;
  if (btn.textContent !== text) btn.textContent = text;
}

/** Keep long tables short and wide tables readable on a phone as React updates the page. Returns a stop function. */
export function startLongTables(
  root: HTMLElement,
  lang: () => string,
): () => void {
  let queued = 0;
  const pass = () => {
    queued = 0;
    for (const b of Array.from(
      root.querySelectorAll<HTMLButtonElement>('button[data-long-more="1"]'),
    )) {
      const prev = b.previousElementSibling;
      if (!(prev instanceof HTMLTableElement || prev?.matches(LISTS))) b.remove();
    }
    for (const t of Array.from(
      root.querySelectorAll<HTMLTableElement>(".main table"),
    )) {
      if (
        t.dataset.keep === "all" ||
        t.classList.contains("price-table") ||
        t.closest('.print-sheet, [data-keep="all"]')
      )
        continue;
      clip(t, lang);
      label(t);
    }
    for (const l of Array.from(root.querySelectorAll<HTMLElement>(`.main :is(${LISTS})`))) {
      if (l.dataset.keep === "all" || l.closest('.print-sheet, [data-keep="all"], .drawer, [role=dialog]')) continue;
      clip(l, lang);
    }
  };
  const obs = new MutationObserver((list) => {
    // Our own attribute writes are not observed; skip changes that are only our button text.
    if (
      list.every(
        (m) =>
          m.target instanceof HTMLButtonElement &&
          (m.target as HTMLElement).dataset.longMore === "1",
      )
    )
      return;
    if (!queued) queued = requestAnimationFrame(pass);
  });
  pass();
  obs.observe(root, { subtree: true, childList: true, characterData: true });
  return () => {
    obs.disconnect();
    if (queued) cancelAnimationFrame(queued);
  };
}
