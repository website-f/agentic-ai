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
  for (const ev of ['pointerdown', 'keydown', 'touchstart', 'wheel', 'scroll'] as const)
    window.addEventListener(ev, used, { passive: true, capture: true });
}

function randomId(): string {
  const b = new Uint8Array(24);
  crypto.getRandomValues(b);
  return (
    'w' +
    Array.from(b, (x) => x.toString(36).padStart(2, '0'))
      .join('')
      .slice(0, 40)
  );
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
    return ((webSessionId as unknown as { mem?: string }).mem ??= randomId());
  }
}

/** A short label from the browser itself: system and browser name only. */
export function browserLabel(): string {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /Android/.test(ua)
      ? 'Android'
      : /iPhone|iPad/.test(ua)
        ? 'iPhone or iPad'
        : /Mac OS X/.test(ua)
          ? 'Mac'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'Computer';
  const br = /Edg\//.test(ua)
    ? 'Edge'
    : /Chrome\//.test(ua)
      ? 'Chrome'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Browser';
  return `${os} · ${br}`;
}

export function idleSeconds(): number {
  return Math.max(0, Math.round((Date.now() - lastUse) / 1000));
}

/**
 * The Microsoft sign-in check (Fauzan, 1 Dec 2026; rule SIGNIN-CHECK), when the server has it on: the tab sends its ID
 * token so the server can see when the person last signed in with the password.
 */
let checkOn = false;
let idTokenOf: (() => string | null) | null = null;
export function setSignInCheck(on: boolean, idToken: (() => string | null) | null): void {
  checkOn = on;
  idTokenOf = idToken;
}

export function webSessionHeaders(): Record<string, string> {
  const idToken = checkOn ? idTokenOf?.() : null;
  // Staging View as (api/view-as.ts) rides with the same headers, so every request of the tab carries it.
  return {
    'x-prima-session': webSessionId(),
    'x-prima-idle': String(idleSeconds()),
    'x-prima-device': browserLabel(),
    ...(idToken ? { 'x-prima-id-token': idToken } : {}),
    ...viewAsHeaders(),
  };
}

/**
 * After a lock or a remote sign-out: forget this tab's id. `fresh` means the person's daily, weekly or monthly
 * Microsoft check is due, so the next sign-in asks for the password. A tab locked for no use asks for the password too,
 * unless the sign-in check is on: then Microsoft's account page opens it again until the check is due.
 */
export function markLocked(fresh = false): void {
  try {
    sessionStorage.removeItem(ID_KEY);
    sessionStorage.setItem(LOCKED_KEY, fresh ? 'fresh' : '1');
  } catch {
    /* ignore */
  }
}

/** True while this tab is locked: no token is sent until the person signs in again with Microsoft. */
export function isLocked(): boolean {
  try {
    const v = sessionStorage.getItem(LOCKED_KEY);
    return v === '1' || v === 'fresh';
  } catch {
    return false;
  }
}

/** Whether the next Microsoft sign-in must ask for the password. */
export function takeLockedFlag(): boolean {
  try {
    const v = sessionStorage.getItem(LOCKED_KEY);
    sessionStorage.removeItem(LOCKED_KEY);
    return v === 'fresh' || (v === '1' && !checkOn);
  } catch {
    return false;
  }
}

export function resetUse(): void {
  lastUse = Date.now();
}
