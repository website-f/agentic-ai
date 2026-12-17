import { createContext, useContext } from 'react';

/**
 * P204: the Agentic hub's language. Prima translated its screens on the page (its i18n.ts dictionary); the hub shows
 * them in English. savedLang reads the office's own language choice for the few calls that send it (x-lang).
 */
export type Lang = 'en' | 'ms';
export function savedLang(): Lang {
  try {
    return localStorage.getItem('agentic.lang') === 'ms' ? 'ms' : 'en';
  } catch {
    return 'en';
  }
}
export const LangCtx = createContext<{ lang: Lang; setLang: (l: Lang) => void }>({ lang: 'en', setLang: () => {} });
export const useLang = () => useContext(LangCtx);
/** No on-page translation in the hub: the text as written. */
export function tr(text: string, _lang?: Lang, _raw = false): string {
  return text;
}
