import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { savedLang } from './lang-saved';
import { ToastHost } from './ui';
import { GuardPhoneApp } from './views/GuardPhone';
import './styles.css';

/**
 * The guard phone app's own start page (review action 5, 13 Dec 2026: first load size). The Android and iPhone app
 * (apps/guard-app) open guard.html, which loads only the guard screens, not the whole office app and its word table.
 * The office website keeps opening the same screens at #guard-phone.
 */
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ToastHost>
      <GuardPhoneApp onLeave={() => location.replace('./index.html')} />
    </ToastHost>
  </StrictMode>,
);
// The guard screens write their own words in BM or English; the shared parts (leave form, face camera, messages) are
// translated by the word table, loaded just after the first screen shows so it never holds it up.
if (savedLang() !== 'en') void import('./i18n').then((m) => m.startTranslator(document.body, savedLang()));
document.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet][media=print]').forEach((l) => (l.media = 'all'));
