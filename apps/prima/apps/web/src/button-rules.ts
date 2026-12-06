/**
 * Button rules that hold on every screen (Fauzan, 5 Dec 2026: "I agree with all you propose"; the button research of
 * 5 Dec 2026, changes 4 and 6). Like the screen language and the long tables, they work on the page itself, so every
 * screen gets them without its own code:
 *
 * - A greyed-out button says why (change 4). Pressing a button that is not ready yet shows a short note under it naming
 *   the boxes still empty around it, marks them, and moves to the first one. Nothing is sent.
 * - A step that cannot be taken back asks once, by name (change 6). Ending, cancelling, withdrawing, deleting or cutting
 *   off shows a short sheet that names the item and says it cannot be undone; the safe choice is the default. A payment
 *   shows a review sheet with the amount found on the card, and the go button carries the amount. When the person has
 *   already written a reason next to the button, the reason is their check and no sheet shows.
 *
 * The sheet only stands in front of the screen's own button: "Yes" presses that same button, so the server's own checks
 * (who may act, reasons, second approver) all stay as they are. A button can opt out with data-no-confirm.
 */

type Lang = () => string;

/** Words that start a step that cannot be put back (English as written, and the Malay the translator shows). */
const FINAL =
  /^(end\b|terminate|revoke|cut off|void\b|write off|delete\b|cancel \S|withdraw|sign \S.* out|close (the )?(case|account|contract)|take (it )?out\b|tamatkan|batalkan \S|padam|tarik balik|hapus|putuskan|keluarkan rekod|batal (permohonan|tempahan|kerja|perjalanan))/i;
/** Words that send money. */
const MONEY =
  /^((pay|bayar)( (now|sekarang|it|this|the payment|bayaran|ini))?$|(pay|bayar) RM|release (the )?payment|lepaskan bayaran|send (it )?to (the )?bank|hantar ke bank|pay (the )?(supplier|claim|advance|staff|guards?)\b)/i;
/** Plain closing words never ask. */
const PLAIN = /^(cancel|batal|close|tutup|back|kembali|no|tidak|jangan)$/i;

const allowed = new WeakSet<HTMLElement>();

function ms(lang: Lang): boolean {
  return lang() !== 'en';
}

function words(el: Element | null): string {
  return (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function container(b: Element): HTMLElement | null {
  return b.closest<HTMLElement>('form, .card, .drawer, [role="dialog"], li, tr, section, .panel');
}

/** The name of the record the button acts on: the card's heading, else the row's first cell. */
function itemName(box: HTMLElement | null, button: HTMLElement): string {
  if (!box) return '';
  const h = box.querySelector('h1, h2, h3, h4, strong, b, .title, td, th');
  const t = words(h);
  if (!t || t === words(button)) return '';
  return t.length > 80 ? `${t.slice(0, 77)}…` : t;
}

function fieldName(f: HTMLElement): string {
  const own = f.getAttribute('aria-label') || '';
  const wrap = f.closest('.named, label, .field');
  const lab = wrap?.querySelector('.label, .named-label, span, legend');
  const t = (lab && lab !== f ? words(lab) : '') || own || f.getAttribute('placeholder') || '';
  const name = t.replace(/[:*]\s*$/, '').trim();
  return name.length > 40 ? `${name.slice(0, 38)}…` : name;
}

function emptyFields(box: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  box.querySelectorAll<HTMLElement>('input, select, textarea').forEach((f) => {
    const i = f as HTMLInputElement;
    if (i.disabled || i.readOnly || i.type === 'hidden' || i.type === 'button' || i.type === 'submit') return;
    if (f.offsetParent === null) return;
    if (i.type === 'checkbox' || i.type === 'radio') {
      if (i.required && !i.checked) out.push(f);
      return;
    }
    const v = (i.value ?? '').trim();
    const min = Number(f.getAttribute('minlength') || 0);
    if (!v || (min && v.length < min)) out.push(f);
  });
  return out;
}

// ---- change 4: say why a button is greyed out --------------------------------------------------------------------

let note: HTMLElement | null = null;
let noteTimer = 0;

function clearNote() {
  note?.remove();
  note = null;
  document.querySelectorAll('.why-missing').forEach((e) => e.classList.remove('why-missing'));
}

function explain(button: HTMLButtonElement, lang: Lang) {
  clearNote();
  // The nearest group around the button that holds boxes: its own form row, not the whole page section.
  let box: HTMLElement | null = button.parentElement;
  while (box && box !== document.body && !box.querySelector('input, select, textarea')) box = box.parentElement;
  if (!box || box === document.body) box = container(button);
  const own = button.getAttribute('title') || button.getAttribute('data-why') || '';
  const missing = box ? emptyFields(box) : [];
  const names = Array.from(new Set(missing.map(fieldName).filter(Boolean))).slice(0, 3);
  const m = ms(lang);
  let text: string;
  if (own) text = own;
  else if (busy(button)) text = m ? 'Sedang diproses. Tunggu sebentar.' : 'Working on it. Please wait a moment.';
  else if (names.length)
    text = m ? `Belum boleh. Isi dahulu: ${names.join(', ')}.` : `Not ready yet. Fill in first: ${names.join(', ')}.`;
  else if (missing.length) text = m ? 'Belum boleh. Isi kotak yang bertanda merah dahulu.' : 'Not ready yet. Fill in the boxes marked in red first.';
  else
    text = m
      ? 'Belum boleh ditekan: langkah sebelum ini belum selesai, atau anda tiada kuasa untuk langkah ini.'
      : 'Not ready yet: the step before this is not done, or this step is not yours to take.';
  const n = document.createElement('div');
  n.className = 'why-note';
  n.setAttribute('role', 'status');
  n.setAttribute('data-no-translate', '');
  n.setAttribute('data-why-note', '');
  n.textContent = text;
  const r = button.getBoundingClientRect();
  n.style.top = `${Math.round(r.bottom + window.scrollY + 6)}px`;
  n.style.left = `${Math.round(Math.max(8, Math.min(r.left + window.scrollX, window.scrollX + document.documentElement.clientWidth - 288)))}px`;
  document.body.appendChild(n);
  note = n;
  missing.forEach((f) => {
    (f.closest('.named') ?? f).classList.add('why-missing');
    f.addEventListener('input', () => (f.closest('.named') ?? f).classList.remove('why-missing'), { once: true });
  });
  const first = missing[0];
  if (first && !own) {
    try {
      first.focus({ preventScroll: true });
      first.scrollIntoView({ block: 'center', behavior: 'smooth' });
    } catch {
      /* an old browser: the red marks are enough */
    }
  }
  window.clearTimeout(noteTimer);
  noteTimer = window.setTimeout(clearNote, 7000);
}

function busy(b: HTMLElement): boolean {
  return /…$|\.\.\.$/.test(words(b)) || b.getAttribute('aria-busy') === 'true';
}

// ---- change 6: one named check before a step that cannot be undone, and a money review -------------------------

let sheet: HTMLElement | null = null;

function closeSheet() {
  sheet?.remove();
  sheet = null;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function amounts(box: HTMLElement | null): string[] {
  const t = words(box);
  return Array.from(new Set(t.match(/RM\s?[\d,]+(?:\.\d{2})?/g) ?? [])).slice(0, 3);
}

function ask(button: HTMLButtonElement, kind: 'final' | 'money', lang: Lang) {
  closeSheet();
  const m = ms(lang);
  const label = words(button);
  const box = container(button);
  const name = itemName(box, button);
  const back = el('div', 'act-sheet-back');
  back.setAttribute('data-no-translate', '');
  back.setAttribute('data-act-sheet', kind);
  const s = el('div', 'act-sheet');
  s.setAttribute('role', 'dialog');
  s.setAttribute('aria-modal', 'true');
  back.appendChild(s);
  const go = el('button', `btn ${kind === 'final' ? 'btn-danger' : 'btn-primary'} act-go`);
  go.type = 'button';
  go.setAttribute('data-confirm-go', '');
  const no = el('button', 'btn act-no', m ? 'Jangan, kembali' : 'No, go back');
  no.type = 'button';
  no.setAttribute('data-confirm-no', '');
  if (kind === 'final') {
    s.appendChild(el('h3', '', `${label}${name ? `: ${name}` : ''}?`));
    s.appendChild(
      el(
        'p',
        'muted',
        m
          ? 'Langkah ini tidak boleh dibuat asal. Semak nama di atas sebelum teruskan.'
          : 'This step cannot be undone. Check the name above before you go on.',
      ),
    );
    go.textContent = label;
  } else {
    const amt = amounts(box);
    s.appendChild(el('h3', '', m ? 'Semak sebelum bayar' : 'Check before you pay'));
    if (amt[0]) s.appendChild(el('div', 'act-amount', amt[0]));
    if (name) s.appendChild(el('p', '', name));
    const lines = (box?.innerText ?? '')
      .split('\n')
      .map((x) => x.trim())
      .filter((x) => x && x !== name && x !== label && !/^(approve|lulus|pay|bayar|reject|tolak|send back|kembalikan)\b/i.test(x))
      .slice(0, 5);
    if (lines.length) {
      const ul = el('ul', 'act-lines');
      lines.forEach((x) => ul.appendChild(el('li', '', x.length > 90 ? `${x.slice(0, 87)}…` : x)));
      s.appendChild(ul);
    }
    s.appendChild(
      el('p', 'muted', m ? 'Bayaran tidak boleh ditarik balik selepas bank menerimanya.' : 'A payment cannot be pulled back once the bank takes it.'),
    );
    go.textContent = amt.length === 1 ? `${label} ${amt[0]}` : label;
  }
  const row = el('div', 'act-buttons');
  row.appendChild(go);
  row.appendChild(no);
  s.appendChild(row);
  go.addEventListener('click', () => {
    closeSheet();
    allowed.add(button);
    button.click();
    allowed.delete(button);
  });
  no.addEventListener('click', closeSheet);
  back.addEventListener('click', (e) => {
    if (e.target === back) closeSheet();
  });
  back.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeSheet();
  });
  document.body.appendChild(back);
  sheet = back;
  no.focus();
}

/** A reason written in the same box is the person's own check: no sheet. */
function reasonWritten(box: HTMLElement | null): boolean {
  if (!box) return false;
  const REASON = /reason|why|sebab|kenapa|alasan|comment|komen|ulasan|note|catatan/i;
  return Array.from(box.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('textarea, input')).some((t) => {
    if (t.value.trim().length < 3) return false;
    if (t.tagName === 'TEXTAREA') return true;
    if (t.type && t.type !== 'text') return false;
    const name = [t.getAttribute('aria-label'), t.placeholder, t.name, t.closest('label')?.textContent, t.closest('.named')?.textContent]
      .filter(Boolean)
      .join(' ');
    return REASON.test(name);
  });
}

export function kindOf(label: string): 'final' | 'money' | null {
  const t = label.replace(/\s+/g, ' ').trim();
  if (!t || PLAIN.test(t)) return null;
  if (MONEY.test(t)) return 'money';
  if (FINAL.test(t)) return 'final';
  return null;
}

/** Start the rules on the page. Returns a stop function. */
export function startButtonRules(lang: Lang): () => void {
  const onUp = (e: PointerEvent) => {
    const t = e.target as Element | null;
    const b = t?.closest?.('button') as HTMLButtonElement | null;
    if (!b || !b.disabled || b.closest('[data-why-skip], .tabbar, [role="tablist"]')) return;
    explain(b, lang);
  };
  const onClick = (e: MouseEvent) => {
    const t = e.target as Element | null;
    const b = t?.closest?.('button') as HTMLButtonElement | null;
    if (!b || b.disabled || allowed.has(b)) return;
    if (b.closest('[data-act-sheet], [data-no-confirm], [data-screen-tools], .gp, nav')) return;
    if (b.hasAttribute('data-no-confirm') || b.getAttribute('role') === 'tab') return;
    const kind = kindOf(words(b));
    if (!kind) return;
    const box = container(b);
    if (kind === 'final' && reasonWritten(box)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    ask(b, kind, lang);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      closeSheet();
      clearNote();
    }
  };
  document.addEventListener('pointerup', onUp, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('keydown', onKey, true);
  return () => {
    document.removeEventListener('pointerup', onUp, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('keydown', onKey, true);
    closeSheet();
    clearNote();
  };
}

// ---- change 7: more than five tabs is a short section menu on a phone --------------------------------------------

const PHONE = '(max-width: 860px)';
const MANY = 5;

function tabsOf(bar: Element): HTMLElement[] {
  return Array.from(bar.children).filter((c) => c.getAttribute('role') === 'tab') as HTMLElement[];
}

function paintBars(lang: Lang) {
  const phone = window.matchMedia ? window.matchMedia(PHONE).matches : false;
  document.querySelectorAll<HTMLElement>('.tabbar').forEach((bar) => {
    const tabs = tabsOf(bar);
    const many = phone && tabs.length > MANY && !bar.closest('[data-keep-tabs]');
    if (!many) {
      bar.classList.remove('tabbar-many', 'tabbar-open');
      return;
    }
    if (!bar.classList.contains('tabbar-many')) bar.classList.add('tabbar-many');
    const more = ms(lang) ? `Bahagian lain (${tabs.length - 1}) ▾` : `Other sections (${tabs.length - 1}) ▾`;
    for (const t of tabs) {
      if (t.getAttribute('aria-selected') === 'true') {
        if (t.getAttribute('data-more') !== more) t.setAttribute('data-more', more);
      }
    }
  });
}

/** Keep tab bars short on a phone as React updates the page. Returns a stop function. */
export function startTabMenus(lang: Lang): () => void {
  let queued = 0;
  const run = () => {
    queued = 0;
    paintBars(lang);
  };
  const queue = () => {
    if (!queued) queued = window.requestAnimationFrame(run);
  };
  const onClick = (e: MouseEvent) => {
    const tab = (e.target as Element | null)?.closest?.('[role="tab"]') as HTMLElement | null;
    const bar = tab?.parentElement;
    if (!tab || !bar || !bar.classList.contains('tabbar-many')) return;
    if (!bar.classList.contains('tabbar-open')) {
      if (tab.getAttribute('aria-selected') === 'true') {
        // The open section's row opens the list of the other sections.
        e.preventDefault();
        e.stopPropagation();
        bar.classList.add('tabbar-open');
      }
      return;
    }
    bar.classList.remove('tabbar-open');
  };
  run();
  const obs = new MutationObserver(queue);
  obs.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-selected'] });
  const mq = window.matchMedia ? window.matchMedia(PHONE) : null;
  mq?.addEventListener?.('change', queue);
  document.addEventListener('click', onClick, true);
  return () => {
    obs.disconnect();
    mq?.removeEventListener?.('change', queue);
    document.removeEventListener('click', onClick, true);
    if (queued) window.cancelAnimationFrame(queued);
  };
}
