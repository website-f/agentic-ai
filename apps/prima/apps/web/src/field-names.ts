// Every form field has a name a screen reader can say (accessibility check, Fauzan 2 Dec 2026: "Check also
// functionality. Accesibility"). Screens should name their fields themselves (a <label>, aria-label or Named); this is
// the safety net for any field that still has none: it borrows the nearest visible words, the empty first choice of a
// list, or the kind of field, and never overwrites a name the screen gave.

const KIND: Record<string, string> = {
  month: 'Month',
  date: 'Date',
  'datetime-local': 'Date and time',
  time: 'Time',
  file: 'File',
  number: 'Number',
  search: 'Search',
  email: 'Email',
  tel: 'Phone',
  url: 'Link',
  password: 'Password',
};

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

function hasName(el: Field): boolean {
  if (el.getAttribute('aria-label')?.trim() || el.getAttribute('aria-labelledby') || el.title?.trim()) return true;
  if (el.closest('label')) return true;
  if (el.id && el.ownerDocument.querySelector(`label[for="${CSS.escape(el.id)}"]`)) return true;
  if ('placeholder' in el && el.placeholder?.trim()) return true;
  return false;
}

const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);

/** A short name from what is around the field, or null. */
export function borrowedName(el: Field): string | null {
  if (el instanceof HTMLSelectElement) {
    const first = el.options[0];
    if (first && first.value === '' && clean(first.text)) return clean(first.text);
  }
  // The words just before the field in its row: a span or strong with a few words.
  let prev = el.previousElementSibling;
  for (let i = 0; prev && i < 3; i++, prev = prev.previousElementSibling) {
    if (/^(SPAN|STRONG|B|LABEL|DIV)$/.test(prev.tagName) && !prev.querySelector('input,select,textarea,button')) {
      const t = clean(prev.textContent);
      if (t && t.length <= 60) return t.replace(/:$/, '');
    }
  }
  const type = el instanceof HTMLInputElement ? el.type : el instanceof HTMLSelectElement ? 'select' : 'textarea';
  if (KIND[type]) return KIND[type];
  if (type === 'select') return 'Choose';
  if (type === 'textarea') return 'Text';
  return null;
}

/** Names every unnamed field under root; returns how many it named. */
export function nameFields(root: ParentNode): number {
  let n = 0;
  for (const el of root.querySelectorAll<Field>('input:not([type="hidden"]), select, textarea')) {
    if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio' || el.type === 'button' || el.type === 'submit')) {
      if (hasName(el)) continue;
    } else if (hasName(el)) continue;
    const name = borrowedName(el);
    if (name) {
      el.setAttribute('aria-label', name);
      n++;
    }
  }
  return n;
}

/** Keeps naming fields as screens change. Returns a stop function. */
export function watchFieldNames(root: HTMLElement): () => void {
  let queued = false;
  const run = () => {
    queued = false;
    nameFields(root);
  };
  const obs = new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(run);
  });
  nameFields(root);
  obs.observe(root, { childList: true, subtree: true });
  return () => obs.disconnect();
}
