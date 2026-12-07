import { isActHead, isFinanceStaff, isGroupLeader, isHrDirector } from './access';
import { RULES } from './rules';
import type { Id, IsoDateTime, User } from './types';

/**
 * Signed-in computers (Fauzan, 29 Nov 2026, gap review round 3 item 3 "Yes", decision card "Remote sign-out and
 * lock"). Each browser tab that signs in to Prima carries a random session id. The server keeps one line per tab: whose
 * it is, the browser's own short label, when it started and when the person last used it. A tab left alone past the
 * person's idle limit is locked (the next request is refused and the person signs in again with Microsoft); the person
 * can sign any of their own tabs out from another device, and the CEO or the IT Manager can sign out anyone's, with a
 * reason. Prima keeps no screen, keystroke or location: only the label the browser gives and the times.
 *
 * Full remote control of the computer itself is not Prima's job (a browser cannot do it): Fauzan was told 29 Nov 2026
 * that company PCs use Microsoft Intune (and Remote Help) or Quick Assist for that.
 */
export interface WebSession {
  /** Random id the browser tab made; never reused after it ends. */
  id: Id;
  userId: Id;
  /** Kept for the database's company wall: the person's company, or the group employer. */
  companyId: Id;
  /** e.g. "Windows · Edge", from the browser; no IP address, no device serial. */
  label: string;
  startedAt: IsoDateTime;
  /** Last time the person pressed a key, clicked or touched (as the tab reports it), not the last background refresh. */
  lastActiveAt: IsoDateTime;
  /** Last request of any kind. */
  lastSeenAt: IsoDateTime;
  endedAt: IsoDateTime | null;
  endReason: 'idle' | 'signed_out' | 'ended_remotely' | 'fresh_sign_in' | null;
  endedBy: string | null;
  endedById: Id | null;
  endNote: string | null;
  /**
   * When the person last signed in to Microsoft with their password (and Authenticator, as the tenant asks), from the
   * verified Microsoft sign-in token. Only kept when the sign-in check is on (SIGNIN_CHECK=on).
   */
  signedInAt?: IsoDateTime | null;
}

/**
 * Sign-in check (Fauzan, 1 Dec 2026: "authenticator requested once a day or a week"; "let hr set what needed for each
 * staff"; decision card "HR sets per staff in Prima"; "Let act director and ceo wont need authenticator. Just done once
 * a month"). HR sets, per person, how long a Prima tab may be left before it locks and how often the person must sign in
 * to Microsoft again with the password (and Authenticator, as the tenant's policy asks). Between those fresh sign-ins a
 * locked tab opens again through Microsoft's own account page, with no password. The CEO and the ACT Director sign in
 * fresh once a month, set by the owner, not by HR.
 */
export type FreshSignIn = 'daily' | 'weekly' | 'monthly';

export interface SignInCheck {
  /** One line per person: the person's user id. */
  id: Id;
  userId: Id;
  companyId: Id;
  lockMinutes: number | null;
  fresh: 'daily' | 'weekly' | null;
  reason: string;
  by: string;
  byId: Id;
  at: IsoDateTime;
  history: { lockMinutes: number | null; fresh: 'daily' | 'weekly' | null; reason: string; by: string; at: IsoDateTime }[];
}

/** The CEO and the ACT Director: a fresh Microsoft sign-in once a month, fixed by the owner (HR cannot change it). */
export function freshFixedMonthly(user: User): boolean {
  return user.opsTier === 'ceo' || isActHead(user);
}

export function freshSignInFor(user: User, setting?: SignInCheck | null): FreshSignIn {
  if (freshFixedMonthly(user)) return 'monthly';
  const r = RULES.signInCheck.value;
  return setting?.fresh ?? (locksSoon(user) ? r.moneyHrFresh : r.otherFresh);
}

export function freshDays(f: FreshSignIn): number {
  return RULES.signInCheck.value.days[f];
}

/** Money and HR jobs lock sooner: group leaders, Finance, HR, company heads (they approve company money). */
export function locksSoon(user: User): boolean {
  return (
    isGroupLeader(user) ||
    isHrDirector(user) ||
    isFinanceStaff(user) ||
    user.department === 'finance' ||
    user.department === 'hr' ||
    user.leadership === 'finance_director' ||
    user.role === 'company_manager'
  );
}

export function idleMinutesFor(user: User, setting?: SignInCheck | null): number {
  const r = RULES.webSessions.value;
  return setting?.lockMinutes ?? (locksSoon(user) ? r.moneyHrIdleMinutes : r.otherIdleMinutes);
}

/** Who may sign out another person's computer: the CEO, or the IT Manager (never a group leader's, unless the CEO). */
export function canEndOthers(user: User): boolean {
  return user.opsTier === 'ceo' || (user.department === 'it' && user.itRole === 'manager');
}

export const WEB_SESSION_ID = /^[A-Za-z0-9_-]{20,64}$/;

/** A browser's own label, cut to letters, digits and a few signs, at most 60 characters. */
export function cleanLabel(s: string | undefined | null): string {
  return (
    (s ?? '')
      .replace(/[^A-Za-z0-9 .·()/_-]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60) || 'Browser'
  );
}

export type WebSessionCheck =
  | { kind: 'new'; session: WebSession }
  | { kind: 'touch'; patch: Partial<WebSession> | null }
  | { kind: 'locked'; reason: 'idle' | 'signed_out' | 'ended_remotely' | 'fresh_sign_in'; patch: Partial<WebSession> | null };

/**
 * What the server does with one request's session header. `idleSeconds` is how long the tab says it has been since the
 * person last used it. Background refreshes therefore never keep a tab awake. A request that pushes past the limit
 * locks the line for good; the tab must sign in again and then starts a new id.
 */
export function checkWebSession(input: {
  existing: WebSession | null;
  user: User;
  id: Id;
  label: string;
  idleSeconds: number;
  nowMs: number;
  /** The person's HR setting, when there is one. */
  setting?: SignInCheck | null;
  /**
   * Only when the sign-in check is on: when the person last signed in to Microsoft with the password (ms), from the
   * verified sign-in token, or null when the tab sent none. Undefined when the check is off.
   */
  signedInMs?: number | null;
}): WebSessionCheck {
  const { existing, user, id, nowMs } = input;
  const checking = input.signedInMs !== undefined;
  const freshMs = freshDays(freshSignInFor(user, input.setting)) * 86_400_000;
  const now = new Date(nowMs).toISOString();
  const idle = Number.isFinite(input.idleSeconds) && input.idleSeconds > 0 ? Math.min(input.idleSeconds, 86_400 * 7) : 0;
  const activeMs = nowMs - idle * 1000;
  const limitMinutes = idleMinutesFor(user, input.setting);
  const limitMs = limitMinutes * 60_000;
  if (!existing) {
    // A new tab line needs a Microsoft sign-in within the person's period (daily, weekly or monthly).
    if (checking && (input.signedInMs == null || nowMs - input.signedInMs > freshMs))
      return { kind: 'locked', reason: 'fresh_sign_in', patch: null };
    return {
      kind: 'new',
      session: {
        id,
        userId: user.id,
        companyId: user.companyIds[0] ?? 'pwvsb',
        label: cleanLabel(input.label),
        startedAt: now,
        lastActiveAt: new Date(activeMs).toISOString(),
        lastSeenAt: now,
        endedAt: null,
        endReason: null,
        endedBy: null,
        endedById: null,
        endNote: null,
        ...(checking ? { signedInAt: new Date(input.signedInMs!).toISOString() } : {}),
      },
    };
  }
  // Another person's id (a copied header) is never accepted.
  if (existing.userId !== user.id) return { kind: 'locked', reason: 'ended_remotely', patch: null };
  if (existing.endedAt) return { kind: 'locked', reason: existing.endReason ?? 'signed_out', patch: null };
  // The tab's own count is trusted as reported: a tab that says it has been left alone is locked, even if an earlier
  // request said otherwise.
  const lastActive = activeMs;
  if (nowMs - lastActive > limitMs) {
    return {
      kind: 'locked',
      reason: 'idle',
      patch: { endedAt: now, endReason: 'idle', endedBy: 'Prima', endedById: null, endNote: `No use for over ${limitMinutes} minutes.` },
    };
  }
  // The period since the last Microsoft sign-in has run out: the tab asks for the password again.
  if (checking && (!existing.signedInAt || nowMs - Date.parse(existing.signedInAt) > freshMs)) {
    return {
      kind: 'locked',
      reason: 'fresh_sign_in',
      patch: {
        endedAt: now,
        endReason: 'fresh_sign_in',
        endedBy: 'Prima',
        endedById: null,
        endNote: `Microsoft sign-in older than the ${freshSignInFor(user, input.setting)} check.`,
      },
    };
  }
  // Write at most once a minute per tab, so busy screens do not write on every request.
  const stale = nowMs - Date.parse(existing.lastSeenAt) >= 60_000 || Math.abs(lastActive - Date.parse(existing.lastActiveAt)) >= 60_000;
  return { kind: 'touch', patch: stale ? { lastSeenAt: now, lastActiveAt: new Date(lastActive).toISOString() } : null };
}

export const WEB_SESSION_MESSAGES = {
  idle: 'Prima locked this computer after a time with no use. Sign in again.',
  signed_out: 'This computer was signed out of Prima. Sign in again.',
  ended_remotely: 'This computer was signed out of Prima from another device. Sign in again.',
  fresh_sign_in: 'Time for your Microsoft sign-in check. Sign in again with your password.',
} as const;
