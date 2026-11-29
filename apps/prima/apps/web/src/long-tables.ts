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

function rows(t: HTMLTableElement): HTMLTableRowElement[] {
  const b = t.tBodies[0];
  return b ? (Array.from(b.rows) as HTMLTableRowElement[]) : [];
}

function headers(t: HTMLTableElement): string[] {
  const head = t.tHead?.rows[0];
  if (!head) return [];
  return Array.from(head.cells).map((c) => (c.textContent ?? "").trim());
}

function moreButton(t: HTMLTableElement): HTMLButtonElement | null {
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

function clip(t: HTMLTableElement, lang: () => string) {
  const n = rows(t).length;
  let btn = moreButton(t);
  if (n <= CLIP_OVER) {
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

function paint(t: HTMLTableElement, btn: HTMLButtonElement, lang: string) {
  const n = rows(t).length;
  const ms = lang !== "en";
  const text =
    t.dataset.clip === "on"
      ? ms
        ? `Tunjuk semua ${n} baris (${n - SHOW} lagi)`
        : `Show all ${n} rows (${n - SHOW} more)`
      : ms
        ? `Tunjuk ${SHOW} baris pertama sahaja`
        : `Show the first ${SHOW} only`;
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
      if (!(b.previousElementSibling instanceof HTMLTableElement)) b.remove();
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
