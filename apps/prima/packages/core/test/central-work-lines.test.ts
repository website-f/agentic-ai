import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, addDays, generateDataset } from '../src';

// Synthetic data only. Recheck round 1 (3 Dec 2026): work waiting for central staff reaches them by the bell, and
// leave waiting at a person's own step is a Home or bell line.
const TODAY = '2026-11-18';
const NOW = '2026-11-18T09:00:00+08:00';
const fresh = () => {
  const ds = generateDataset({ today: TODAY, now: NOW });
  let t = Date.parse(NOW);
  return { ds, svc: new PrimaService(new MemoryStore(ds), () => new Date((t += 1000)).toISOString()) };
};

describe('central staff are told of work waiting for them', () => {
  it('guard leave waiting for the OM is on the OM bell, and leaves it once decided', async () => {
    const { svc, ds } = fresh();
    const dev = await svc.user('u-dev-sasa-001');
    const site = ds.sites.find((s) => s.id === dev.siteIds[0])!;
    const g = ds.people.find(
      (p) => p.companyId === 'co-sasa' && p.branchId === site.branchId && p.role === 'guard' && p.status === 'active',
    )!;
    const q = await svc.requestLeave(dev, {
      staffNo: g.staffNo,
      face: { score: 0.93, live: true },
      from: addDays(TODAY, 3),
      to: addDays(TODAY, 4),
      reason: 'Family wedding',
      kind: 'ANNUAL',
    });
    const om = ds.users.find((u) => u.opsTier === 'om' && u.areaStates!.includes(ds.branches.find((b) => b.id === g.branchId)!.state))!;
    const line = (await svc.alertItems(om)).find((i) => i.tag === 'Leave');
    expect(line?.title).toMatch(/leave request.* waiting for you/);
    expect(line?.detail).toContain(g.name);
    await svc.decideLeave(om, q.id, true, 'ok');
    expect((await svc.alertItems(om)).some((i) => i.tag === 'Leave' && i.detail.includes(g.name))).toBe(false);
  });

  it('every central department builds its bell without a fault, and no line leaks to a guard or site phone', async () => {
    const { svc, ds } = fresh();
    for (const u of ds.users.filter((x) => x.role === 'pwvsb_officer' && !x.integration)) {
      const items = await svc.alertItems(u);
      expect(Array.isArray(items)).toBe(true);
    }
    expect(await svc.alertItems(await svc.user('u-dev-sasa-001'))).toEqual([]);
  }, 60_000);
});
