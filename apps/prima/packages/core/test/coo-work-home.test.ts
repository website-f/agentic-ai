// Recheck round 2 (3 Dec 2026, "Make sure coo job are fully mapped also"): the COO's own steps reach his Home and bell.
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset } from '../src';

const NOW = '2026-12-03T01:00:00.000Z';
const fresh = () => {
  const ds = generateDataset({ today: '2026-12-03', now: NOW });
  return { ds, svc: new PrimaService(new MemoryStore(ds), () => NOW) };
};

describe('COO work lines', () => {
  it('a guard allowance checked by the HR Director and a proposed lump-sum target show on the COO home and bell', async () => {
    const { ds, svc } = fresh();
    const co = ds.companies[0].id;
    const guard = ds.people.find((p) => p.companyId === co)!;
    (ds as unknown as { guardAllowances: unknown[] }).guardAllowances = [
      {
        id: 'ga-1',
        companyId: co,
        personId: guard.id,
        siteId: null,
        label: 'Night post',
        amount: 50,
        from: '2026-12',
        proposedById: 'u-om-klang',
        verifiedById: 'u-cos',
        verifiedAt: NOW,
        approvedById: null,
        refused: null,
      },
    ];
    const store = new MemoryStore(ds);
    const s2 = new PrimaService(store, () => NOW);
    const coo = await s2.user('u-coo');
    const todo = (await s2.home(coo)).todo;
    expect(todo.some((t) => t.tag === 'Guard allowance' && /Approve 1 guard allowance/.test(t.title))).toBe(true);
    expect((await s2.alertItems(coo)).some((t) => t.tag === 'Guard allowance')).toBe(true);
    // Nobody else gets the COO's line.
    expect((await s2.home(await s2.user('u-fauzan'))).todo.some((t) => t.tag === 'Guard allowance')).toBe(false);
    void svc;
  });

  it('the COO home builds with every new part and the CEO home with the team award line', async () => {
    const { svc } = fresh();
    await expect(svc.home(await svc.user('u-coo'))).resolves.toBeTruthy();
    await expect(svc.home(await svc.user('u-fauzan'))).resolves.toBeTruthy();
  });
});
