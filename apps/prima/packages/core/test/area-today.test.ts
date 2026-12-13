// My area today (Fauzan, 12 Dec 2026): guard and cleaning sites on one board for the OM. Mock data only.
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, myt, siteHasCleaning } from '../src';

const TODAY = '2026-10-26';
const NOW = myt(TODAY, '09:00');

function fresh() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  return { ds, svc: new PrimaService(new MemoryStore(ds), () => NOW) };
}

describe('my area today', () => {
  it("puts the OM's guard and cleaning sites, in every company, on one board", async () => {
    const { ds, svc } = fresh();
    const om = await svc.user('u-om-klang');
    const b = await svc.areaToday(om);
    expect(b.rows.length).toBeGreaterThan(0);
    expect(new Set(b.rows.map((r) => r.companyId)).size).toBeGreaterThan(1);
    const both = b.rows.find((r) => r.security && r.cleaning);
    expect(both).toBeTruthy();
    expect(siteHasCleaning(ds.sites.find((s) => s.id === both!.siteId)!)).toBe(true);
    expect(b.rows.every((r) => r.cleaning === null || r.services.includes('cleaning') || r.cleaning.setUp)).toBe(true);
    // Sites needing the OM come first.
    const att = b.rows.map((r) => r.attention);
    expect([...att].sort((x, y) => y - x)).toEqual(att);
  });

  it('shows a cleaning-only site without guard lines', async () => {
    const { ds, svc } = fresh();
    const om = await svc.user('u-om-klang');
    const before = await svc.areaToday(om);
    const target = before.rows.find(
      (r) => r.security && r.security.shifts === 0 && !ds.shifts.some((x) => x.siteId === r.siteId && x.date >= TODAY),
    );
    if (!target) return;
    await svc.setSiteServices(om, target.siteId, { services: ['cleaning'], note: 'Cleaning contract only' });
    const row = (await svc.areaToday(om)).rows.find((r) => r.siteId === target.siteId)!;
    expect(row.security).toBeNull();
    expect(row.cleaning?.setUp).toBe(false);
  });

  it('keeps a company manager to their own company and refuses a guard', async () => {
    const { svc } = fresh();
    const cm = await svc.user('u-cm-sasa');
    const b = await svc.areaToday(cm);
    expect(b.rows.every((r) => r.companyId === 'co-sasa')).toBe(true);
    const guard = await svc.user('u-guard-sasa-1');
    await expect(svc.areaToday(guard)).rejects.toThrow();
  });
});
