/**
 * The screen language each person chose, kept apart from the big word table in i18n.ts so a screen that only needs to
 * know the language (the guard phone app) does not download the table (review action 5, 13 Dec 2026: first load size).
 */
export type Lang = 'en' | 'ms' | 'mix';

export function savedLang(): Lang {
  try {
    const v = localStorage.getItem('prima.lang');
    if (v === 'en' || v === 'ms' || v === 'mix') return v;
    // P97: opened from the Agentic Office (same site): the office's language until Prima's own is picked.
    const office = localStorage.getItem('agentic.lang');
    if (office === 'en' || office === 'ms') return office;
  } catch {
    /* private window: use the default */
  }
  // Default full Bahasa Melayu; each person may still choose BM + English or English (Fauzan, 5 Nov 2026).
  return 'ms';
}
