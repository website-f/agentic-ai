import { describe, expect, it } from 'vitest';
import {
  AccessDenied,
  MemoryStore,
  PrimaService,
  checkWebSession,
  freshSignInFor,
  generateDataset,
  idleMinutesFor,
  myt,
  type SignInCheck,
  type User,
  type WebSession,
} from '../src';

// Fauzan, 1 Dec 2026: "authenticator requested once a day or a week"; "let hr set what needed for each staff"; decision
// card "HR sets per staff in Prima"; "Let act director and ceo wont need authenticator. Just done once a month".
const today = '2026-12-01';
const T0 = Date.parse(myt(today, '09:00'));
const DAY = 86_400_000;
const ID = 'tab_abcdefghijklmnopqrstuvwx';

function setup() {
  const ds = generateDataset({ today, now: myt(today, '09:00') });
  let t = T0;
  const store = new MemoryStore(ds);
  const svc = new PrimaService(store, () => new Date((t += 1000)).toISOString());
  const u = (id: string) => ds.users.find((x) => x.id === id)! as User;
  return { ds, svc, u };
}

describe('Sign-in check periods (rule SIGNIN-CHECK)', () => {
  const { ds, u } = setup();
  const fin = u('u-fin-t1-lead');
  const exec = ds.users.find((x) => x.role === 'admin_exec')! as User;
  const ceo = u('u-fauzan');
  const act = u('u-audit');
  const setting = (over: Partial<SignInCheck>): SignInCheck => ({
    id: exec.id,
    userId: exec.id,
    companyId: 'x',
    lockMinutes: null,
    fresh: null,
    reason: 'synthetic test reason',
    by: 'HR',
    byId: 'u-pwvsb-hr',
    at: myt(today, '08:00'),
    history: [],
    ...over,
  });

  it('money and HR jobs sign in daily, others weekly, the CEO and the ACT Director monthly whatever HR sets', () => {
    expect(freshSignInFor(fin)).toBe('daily');
    expect(freshSignInFor(exec)).toBe('weekly');
    expect(freshSignInFor(ceo)).toBe('monthly');
    expect(freshSignInFor(act)).toBe('monthly');
    expect(freshSignInFor(ceo, setting({ userId: ceo.id, fresh: 'daily' }))).toBe('monthly');
    expect(freshSignInFor(exec, setting({ fresh: 'daily' }))).toBe('daily');
  });

  it("HR's lock time replaces the default", () => {
    expect(idleMinutesFor(exec)).toBe(120);
    expect(idleMinutesFor(exec, setting({ lockMinutes: 30 }))).toBe(30);
  });

  it('a new tab needs a Microsoft sign-in inside the period; with the check off nothing changes', () => {
    const base = { existing: null, user: exec, id: ID, label: 'Edge', idleSeconds: 0, nowMs: T0 };
    // Check off: no sign-in time needed.
    expect(checkWebSession(base).kind).toBe('new');
    // Check on, no token: locked for a fresh sign-in.
    expect(checkWebSession({ ...base, signedInMs: null })).toMatchObject({ kind: 'locked', reason: 'fresh_sign_in' });
    // Signed in 6 days ago, weekly: fine, and the time is kept on the line.
    const ok = checkWebSession({ ...base, signedInMs: T0 - 6 * DAY });
    expect(ok.kind).toBe('new');
    expect((ok as { session: WebSession }).session.signedInAt).toBe(new Date(T0 - 6 * DAY).toISOString());
    // Eight days ago: too old.
    expect(checkWebSession({ ...base, signedInMs: T0 - 8 * DAY })).toMatchObject({ kind: 'locked', reason: 'fresh_sign_in' });
    // Daily for money jobs: 25 hours is too old.
    expect(checkWebSession({ ...base, user: fin, signedInMs: T0 - 25 * 3_600_000 })).toMatchObject({
      kind: 'locked',
      reason: 'fresh_sign_in',
    });
    // The CEO: 29 days is fine, 31 is not.
    expect(checkWebSession({ ...base, user: ceo, signedInMs: T0 - 29 * DAY }).kind).toBe('new');
    expect(checkWebSession({ ...base, user: ceo, signedInMs: T0 - 31 * DAY })).toMatchObject({ kind: 'locked', reason: 'fresh_sign_in' });
  });

  it('an open tab locks for a fresh sign-in when its period runs out, even while in use', () => {
    const s = (
      checkWebSession({ existing: null, user: fin, id: ID, label: 'Edge', idleSeconds: 0, nowMs: T0, signedInMs: T0 - 23 * 3_600_000 }) as {
        session: WebSession;
      }
    ).session;
    expect(
      checkWebSession({ existing: s, user: fin, id: ID, label: '', idleSeconds: 0, nowMs: T0 + 30 * 60_000, signedInMs: null }).kind,
    ).toBe('touch');
    const due = checkWebSession({ existing: s, user: fin, id: ID, label: '', idleSeconds: 0, nowMs: T0 + 2 * 3_600_000, signedInMs: null });
    expect(due).toMatchObject({ kind: 'locked', reason: 'fresh_sign_in', patch: { endReason: 'fresh_sign_in' } });
  });
});

describe("HR sets each person's sign-in check", () => {
  it("HR Admin and HR Director set it with a reason; never their own, the CEO's or the ACT Director's; others cannot", async () => {
    const { ds, svc, u } = setup();
    const hr = u('u-pwvsb-hr');
    const cos = u('u-cos');
    const exec = ds.users.find((x) => x.role === 'admin_exec')! as User;

    const board = await svc.signInChecksBoard(hr);
    expect(board.canSet).toBe(true);
    expect(board.rows.find((r) => r.userId === 'u-fauzan')).toMatchObject({ fresh: 'monthly', fixed: true, canSet: false });
    expect(board.rows.find((r) => r.userId === 'u-audit')).toMatchObject({ fresh: 'monthly', fixed: true, canSet: false });
    expect(board.rows.find((r) => r.userId === hr.id)?.canSet).toBe(false);
    expect(board.rows.some((r) => ds.users.find((x) => x.id === r.userId)?.role === 'guard')).toBe(false);

    await expect(svc.signInChecksBoard(exec)).rejects.toBeInstanceOf(AccessDenied);
    await expect(svc.setSignInCheck(exec, { userId: cos.id, fresh: 'weekly', reason: 'synthetic reason here' })).rejects.toBeInstanceOf(
      AccessDenied,
    );
    await expect(svc.setSignInCheck(hr, { userId: hr.id, fresh: 'weekly', reason: 'synthetic reason here' })).rejects.toBeInstanceOf(
      AccessDenied,
    );
    await expect(svc.setSignInCheck(hr, { userId: 'u-fauzan', fresh: 'daily', reason: 'synthetic reason here' })).rejects.toThrow(
      /once a month/,
    );
    await expect(svc.setSignInCheck(hr, { userId: 'u-audit', fresh: 'daily', reason: 'synthetic reason here' })).rejects.toThrow(
      /once a month/,
    );
    await expect(svc.setSignInCheck(hr, { userId: exec.id, lockMinutes: 45, reason: 'synthetic reason here' })).rejects.toThrow(
      /lock time/,
    );
    await expect(svc.setSignInCheck(hr, { userId: exec.id, fresh: 'weekly', reason: 'short' })).rejects.toThrow(/why/);

    await svc.setSignInCheck(hr, { userId: exec.id, lockMinutes: 30, fresh: 'daily', reason: 'Handles client cash at the counter' });
    expect(await svc.mySignInCheck(exec)).toMatchObject({ lockMinutes: 30, fresh: 'daily', by: hr.name });
    await svc.setSignInCheck(cos, { userId: exec.id, lockMinutes: null, fresh: 'weekly', reason: 'Back to normal desk work now' });
    const mine = (await svc.mySignInCheck(exec))!;
    expect(mine).toMatchObject({ lockMinutes: null, fresh: 'weekly' });
    expect(mine.history).toHaveLength(1);
    expect(idleMinutesFor(exec, mine)).toBe(120);
    const row = (await svc.signInChecksBoard(cos)).rows.find((r) => r.userId === exec.id)!;
    expect(row).toMatchObject({ lockMinutes: 120, lockSet: false, fresh: 'weekly', freshSet: true });
  });
});
