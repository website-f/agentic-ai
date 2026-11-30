/**
 * Signed-in computers (Fauzan, 29 Nov 2026; rule WEB-IDLE-LOCK): this tab's random session id and how long since the
 * person last used it. Every request to the Prima API carries both, so the server can lock a tab left alone and sign a
 * tab out from another device. Only a key press, click, touch or scroll counts as use; background refreshes do not.
 */
import { viewAsHeaders } from './view-as';

const ID_KEY = 'prima-web-session';
const LOCKED_KEY = 'prima-web-locked';
let lastUse = Date.now();

if (typeof window !== 'undefined') {
  const used = () => {
    lastUse = Date.now();
  };
  for (const ev of ['pointerdown', 'keydown', 'touchstart', 'wheel', 'scroll'] as const) window.addEventListener(ev, used, { passive: true, capture: true });
}

function randomId(): string {
  const b = new Uint8Array(24);
  crypto.getRandomValues(b);
  return 'w' + Array.from(b, (x) => x.toString(36).padStart(2, '0')).join('').slice(0, 40);
}

export function webSessionId(): string {
  try {
    let id = sessionStorage.getItem(ID_KEY);
    if (!id) {
      id = randomId();
      sessionStorage.setItem(ID_KEY, id);
    }
    return id;
  } catch {
    return (webSessionId as unknown as { mem?: string }).mem ??= randomId();
  }
}

/** A short label from the browser itself: system and browser name only. */
export function browserLabel(): string {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone or iPad' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Computer';
  const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${os} · ${br}`;
}

export function idleSeconds(): number {
  return Math.max(0, Math.round((Date.now() - lastUse) / 1000));
}

export function webSessionHeaders(): Record<string, string> {
  // Staging View as (api/view-as.ts) rides with the same headers, so every request of the tab carries it.
  return { 'x-prima-session': webSessionId(), 'x-prima-idle': String(idleSeconds()), 'x-prima-device': browserLabel(), ...viewAsHeaders() };
}

/** After a lock or a remote sign-out: forget this tab's id, and ask Microsoft for the password at the next sign-in. */
export function markLocked(): void {
  try {
    sessionStorage.removeItem(ID_KEY);
    sessionStorage.setItem(LOCKED_KEY, '1');
  } catch {
    /* ignore */
  }
}

/** True while this tab is locked: no token is sent until the person signs in again with Microsoft. */
export function isLocked(): boolean {
  try {
    return sessionStorage.getItem(LOCKED_KEY) === '1';
  } catch {
    return false;
  }
}

export function takeLockedFlag(): boolean {
  try {
    const on = sessionStorage.getItem(LOCKED_KEY) === '1';
    sessionStorage.removeItem(LOCKED_KEY);
    return on;
  } catch {
    return false;
  }
}

export function resetUse(): void {
  lastUse = Date.now();
}
