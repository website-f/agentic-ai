import { framed, tellOffice } from '../office-embed';

/**
 * P177n: which design Prima opens in. The current design stays the default for everyone; the proposed Systems design
 * opens only when asked for by the address: /prima/?ui=new (standalone, and the test version /prima/demo/?ui=new), or
 * the Agentic Office's own page /prima-new, which frames /prima/?ui=new. Same bundle, same screens, same server checks:
 * only the shell around the screens differs. Nothing is remembered, so /prima always opens the current design.
 */
export const NEW_UI: boolean = (() => {
  try {
    return new URLSearchParams(window.location.search).get('ui') === 'new';
  } catch {
    return false;
  }
})();

/** The screen open now, as an address both designs read (#attendance, #hr/leave); Systems pages go back to Home. */
function screenHash(hash: string): string {
  return /^#[a-z][a-z0-9-]{0,39}(\/[^\s]{0,400})?$/.test(hash) && !hash.startsWith('#sys') ? hash : '';
}

/**
 * Open the other design on the same screen. Inside the office page the office moves between /prima and /prima-new
 * (both frames stay loaded); opened on its own, the address changes (?ui=new on or off).
 */
export function switchDesign(to: 'new' | 'old'): void {
  const hash = screenHash(window.location.hash);
  if (framed) {
    tellOffice({ type: 'switch-ui', ui: to, hash });
    return;
  }
  const params = new URLSearchParams(window.location.search);
  if (to === 'new') params.set('ui', 'new');
  else params.delete('ui');
  const q = params.toString();
  window.location.assign(`${window.location.pathname}${q ? `?${q}` : ''}${hash}`);
}
