import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, myt } from '../src';
import { actsAsCoo, isGroupLeader } from '../src/access';

// Fauzan, 3 Dec 2026: "OD cover or ceo cover". The Operations Director or the CEO covers the COO
// while a delegation line for the COO post is in force.
const TODAY = '2026-11-10';
const fresh = () => {
  const ds = generateDataset({ today: TODAY, now: myt(TODAY, '10:00') });
  const svc = new PrimaService(new MemoryStore(ds), () => myt(TODAY, '10:00'));
  return { ds, svc };
};
const line = (over: Record<string, unknown> = {}) => ({
  id: 'dl-coo-1',
  companyId: 'pwvsb',
  kind: 'LEAVE_COVER',
  post: 'COO',
  holderId: 'u-coo',
  holderName: 'COO (mock)',
  delegateId: 'u-opsdir',
  delegateName: 'Operations Director (mock)',
  scope: 'COO steps while on leave',
  from: '2026-11-01',
  to: '2026-11-20',
  reason: 'Annual leave',
  by: 'CoS (mock)',
  byId: 'u-cos',
  at: myt('2026-10-30', '09:00'),
  approved: { by: 'CEO (mock)', byId: 'u-fauzan', at: myt('2026-10-31', '09:00'), note: 'OK' },
  ended: null,
  ...over,
});

describe('COO cover (3 Dec 2026)', () => {
  it('the OD with a COO line in force takes COO steps, is told on Home, and is not made a group leader', async () => {
    const { ds, svc } = fresh();
    const before = await svc.user('u-opsdir');
    expect(actsAsCoo(before)).toBe(false);
    await expect(svc.waiveClientSlip(before, 'nope', '2026-10', 'reason long enough')).rejects.toThrow(/only the COO/);
    (ds as unknown as { delegations: unknown[] }).delegations.push(line());
    const od = await svc.user('u-opsdir');
    expect(od.actingCoo).toEqual({ holderName: 'COO (mock)', to: '2026-11-20' });
    expect(actsAsCoo(od)).toBe(true);
    expect(isGroupLeader(od)).toBe(false);
    await expect(svc.waiveClientSlip(od, 'nope', '2026-10', 'reason long enough')).rejects.not.toThrow(/only the COO/);
    const lines = await (svc as unknown as { centralWorkLines(u: unknown): Promise<{ tag: string; title: string }[]> }).centralWorkLines(
      od,
    );
    expect(lines.some((l) => l.tag === 'COO cover' && /You cover the COO until/.test(l.title))).toBe(true);
  });

  it('the CEO can cover too; an unapproved, ended or other-post line, or someone else, gives nothing', async () => {
    const { ds, svc } = fresh();
    (ds as unknown as { delegations: unknown[] }).delegations.push(line({ delegateId: 'u-fauzan' }));
    expect((await svc.user('u-fauzan')).actingCoo).toBeTruthy();
    for (const over of [
      { approved: null },
      { to: '2026-11-01' },
      { post: 'Finance Director' },
      { kind: 'SUCCESSION' },
      { delegateId: 'u-it-mgr' },
    ]) {
      const f = fresh();
      (f.ds as unknown as { delegations: unknown[] }).delegations.push(line(over));
      const u = await f.svc.user(String(over.delegateId ?? 'u-opsdir'));
      expect(actsAsCoo(u)).toBe(false);
    }
  });
});
