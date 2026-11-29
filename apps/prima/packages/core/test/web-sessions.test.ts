import { describe, expect, it } from 'vitest';
import { AccessDenied, MemoryStore, PrimaService, checkWebSession, generateDataset, idleMinutesFor, myt, type User, type WebSession } from '../src';

const today = '2026-11-30';
const T0 = Date.parse(myt(today, '09:00'));
const ID = 'tab_abcdefghijklmnopqrstuvwx';

describe('Signed-in computers: idle lock (rule WEB-IDLE-LOCK)', () => {
  const ds = generateDataset({ today, now: myt(today, '09:00') });
  const fin = ds.users.find((u) => u.id === 'u-fin-t1-lead')! as User;
  const other = ds.users.find((u) => u.role === 'admin_exec')! as User;

  it('money and HR jobs lock after 15 minutes, others after 60', () => {
    expect(idleMinutesFor(fin)).toBe(15);
    expect(idleMinutesFor(other)).toBe(60);
  });

  it('starts a line, keeps it awake while used, locks it when left, and never accepts another person\'s id', () => {
    const first = checkWebSession({ existing: null, user: fin, id: ID, label: 'Windows · Edge <script>', idleSeconds: 0, nowMs: T0 });
    expect(first.kind).toBe('new');
    const s = (first as { session: WebSession }).session;
    expect(s.label).toBe('Windows · Edge script');
    // Background refresh 14 minutes later, nobody touched it for 14 minutes: still fine, no lock.
    expect(checkWebSession({ existing: s, user: fin, id: ID, label: '', idleSeconds: 14 * 60, nowMs: T0 + 14 * 60_000 }).kind).toBe('touch');
    // A refresh 20 minutes in, still no use since the start: locked for good.
    const late = checkWebSession({ existing: s, user: fin, id: ID, label: '', idleSeconds: 20 * 60, nowMs: T0 + 20 * 60_000 });
    expect(late).toMatchObject({ kind: 'locked', reason: 'idle' });
    // A copied header from someone else is refused.
    expect(checkWebSession({ existing: s, user: other, id: ID, label: '', idleSeconds: 0, nowMs: T0 + 1000 })).toMatchObject({ kind: 'locked' });
    // An ended line stays ended.
    expect(checkWebSession({ existing: { ...s, endedAt: myt(today, '09:05'), endReason: 'ended_remotely' }, user: fin, id: ID, label: '', idleSeconds: 0, nowMs: T0 + 6 * 60_000 })).toMatchObject({ kind: 'locked', reason: 'ended_remotely' });
  });
});

describe('Signed-in computers: remote sign-out', () => {
  it('own from anywhere; others only by the CEO or the IT Manager with a reason; a leader only by the CEO', async () => {
    const ds = generateDataset({ today, now: myt(today, '09:00') });
    let t = T0;
    const store = new MemoryStore(ds);
    const svc = new PrimaService(store, () => new Date((t += 1000)).toISOString());
    const users = ds.users as User[];
    const ceo = users.find((u) => u.opsTier === 'ceo' && !u.integration)!;
    const itMgr = users.find((u) => u.department === 'it' && u.itRole === 'manager' && !u.integration)!;
    const coo = users.find((u) => u.opsTier === 'coo' && !u.integration)!;
    const staff = users.find((u) => u.role === 'admin_exec' && !u.integration)!;
    const line = (u: User, id: string) => (checkWebSession({ existing: null, user: u, id, label: 'Windows · Edge', idleSeconds: 0, nowMs: t }) as { session: WebSession }).session;
    ds.webSessions.push(line(staff, 'tab_staff_aaaaaaaaaaaaaaaaaaaa'), line(staff, 'tab_staff_bbbbbbbbbbbbbbbbbbbb'), line(coo, 'tab_coo_ccccccccccccccccccccc'));

    const mine = await svc.webSessionsBoard(staff, 'tab_staff_aaaaaaaaaaaaaaaaaaaa');
    expect(mine.mine).toHaveLength(2);
    expect(mine.mine.find((r) => r.thisOne)?.id).toBe('tab_staff_aaaaaaaaaaaaaaaaaaaa');
    expect(mine.others).toHaveLength(0);
    await expect(svc.endWebSession(staff, 'tab_coo_ccccccccccccccccccccc')).rejects.toBeInstanceOf(AccessDenied);

    expect((await svc.endMyOtherWebSessions(staff, 'tab_staff_aaaaaaaaaaaaaaaaaaaa')).ended).toBe(1);
    await expect(svc.endWebSession(itMgr, 'tab_staff_aaaaaaaaaaaaaaaaaaaa', '')).rejects.toThrow(/Say why/);
    expect((await svc.webSessionsBoard(itMgr)).others.map((r) => r.id)).toContain('tab_staff_aaaaaaaaaaaaaaaaaaaa');
    await svc.endWebSession(itMgr, 'tab_staff_aaaaaaaaaaaaaaaaaaaa', 'Left signed in on the front desk PC');
    expect(ds.webSessions.find((s) => s.id === 'tab_staff_aaaaaaaaaaaaaaaaaaaa')).toMatchObject({ endReason: 'ended_remotely', endedById: itMgr.id });
    await expect(svc.endWebSession(itMgr, 'tab_coo_ccccccccccccccccccccc', 'Shared PC')).rejects.toThrow(/only the CEO/);
    await svc.endWebSession(ceo, 'tab_coo_ccccccccccccccccccccc', 'Left on a shared PC');
    expect((await svc.webSessionsBoard(staff)).mine).toHaveLength(0);
  });
});
