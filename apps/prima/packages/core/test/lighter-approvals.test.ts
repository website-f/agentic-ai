// Audit fix batch 4 (Fauzan, 1 Dec 2026, decision card "All five in order"): lighter approvals, with today's behaviour
// as the default until he sets the new values. Synthetic data only, in memory.
import { afterEach, describe, expect, it } from 'vitest';
import { GROUP_EMPLOYER_ID, MemoryStore, PrimaService, RULES, addDays, generateDataset, myt, partsToCheck } from '../src';

const TODAY = '2026-10-26';
const NOW = myt(TODAY, '10:30');
const top = RULES.leaveEscalateTop.value;
afterEach(() => {
  (RULES.leaveEscalateTop as { value: string }).value = top;
});

describe('H3: leave inside the balance can end at HR', () => {
  async function staffLeave(kind: 'ANNUAL' | 'UNPAID') {
    const ds = generateDataset({ today: TODAY, now: NOW });
    const svc = new PrimaService(new MemoryStore(ds), () => NOW);
    const staff =
      ds.people.find(
        (p) =>
          p.companyId === GROUP_EMPLOYER_ID &&
          p.role === 'office' &&
          p.status === 'active' &&
          ds.users.some((u) => u.personId === p.id && u.department === 'it'),
      ) ??
      ds.people.find(
        (p) => p.role === 'office' && p.status === 'active' && ds.users.some((u) => u.personId === p.id && u.department === 'it'),
      )!;
    const asker = ds.users.find((u) => u.personId === staff.id)!;
    const q = await svc.requestLeave(asker, { personId: staff.id, kind, from: '2026-11-10', to: '2026-11-11', reason: 'Family matter' });
    return { svc, q };
  }
  it('by default (Fauzan, 2 Dec 2026) annual leave ends at HR; the CEO can send all leave to the Vice Chairman again', async () => {
    expect(RULES.staffLeaveVcScope).toMatchObject({ value: 'unpaid', label: 'Policy' });
    const a = await staffLeave('ANNUAL');
    const hr = await a.svc.user('u-pwvsb-hr');
    expect((await a.svc.decideLeave(hr, a.q.id, true, 'Cover arranged')).status).toBe('approved');
    const b = await staffLeave('ANNUAL');
    const [hr2, ceo, cos] = await Promise.all(['u-pwvsb-hr', 'u-fauzan', 'u-cos'].map((id) => b.svc.user(id)));
    expect((await b.svc.staffLeaveVcSetting(ceo)).scope).toBe('unpaid');
    await expect(b.svc.setStaffLeaveVc(cos, { on: true, scope: 'all', reason: 'All leave to him' })).rejects.toThrow();
    await b.svc.setStaffLeaveVc(ceo, { on: true, scope: 'all', reason: 'VC wants to see all leave again' });
    expect((await b.svc.staffLeaveVcSetting(ceo)).scope).toBe('all');
    expect((await b.svc.decideLeave(hr2, b.q.id, true, 'Cover arranged')).status).toBe('pending');
  });
  it('unpaid leave still goes to the Vice Chairman when the scope is "only unpaid leave"', async () => {
    const c = await staffLeave('UNPAID');
    const [hr, ceo] = await Promise.all(['u-pwvsb-hr', 'u-fauzan'].map((id) => c.svc.user(id)));
    expect((await c.svc.staffLeaveVcSetting(ceo)).scope).toBe('unpaid');
    expect((await c.svc.decideLeave(hr, c.q.id, true, 'Cover arranged')).status).toBe('pending');
  });
});

describe('O1: guard leave stops climbing at the company head (Fauzan, 2 Dec 2026)', () => {
  it('stops at the head of operations by default with the hours waited; climbs to the CEO when set to CEO', async () => {
    expect(RULES.leaveEscalateTop).toMatchObject({ value: 'HEAD', label: 'Policy' });
    const later = myt(addDays(TODAY, 20), '10:30');
    const ds = generateDataset({ today: TODAY, now: NOW });
    const svc = new PrimaService(new MemoryStore(ds), () => later);
    const ceo = await svc.user('u-fauzan');
    const row = async () =>
      (await svc.leaveRequests(ceo)).rows.find((r) => r.request.kind === 'EMERGENCY' && r.request.status === 'pending')!.waitingWith!;
    const w = await row();
    expect(w.level).toBe('HEAD');
    expect(w.label).toMatch(/waiting \d+ hours/);
    expect(w.nextAt).toBeNull();
    (RULES.leaveEscalateTop as { value: string }).value = 'CEO';
    expect((await row()).level).toBe('CEO');
  });
});

describe('O2: ACT checks only the parts a person wrote or added', () => {
  it('leaves out Prima figures and hidden parts', () => {
    const r = partsToCheck([
      { title: 'Summary', lines: ['12 tickets closed'] },
      { title: 'Risks', lines: [], note: 'Server room aircon weak' },
      { title: 'Own part', lines: [], source: 'own', note: 'x' },
      { title: 'Added by DO', lines: [], source: 'added' },
      { title: 'People', lines: ['3 joiners'], hidden: true },
    ]);
    expect(r).toEqual({ toCheck: ['Risks', 'Own part', 'Added by DO'], fromRecords: 1 });
  });
});
