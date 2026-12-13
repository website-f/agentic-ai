// Security, cleaning or both at each site (Fauzan, 12 Dec 2026: "Om usually monitor both in its area. Some is security
// sites, some is cleaner services sites."). Mock data only.
import { describe, expect, it } from 'vitest';
import {
  kpmSchoolAreas,
  kpmSchoolStock,
  kpmWeek,
  MemoryStore,
  PrimaService,
  generateDataset,
  myt,
  siteHasCleaning,
  siteHasGuards,
  siteServices,
  type Dataset,
  type Site,
  type User,
} from '../src';

const TODAY = '2026-10-26';
const NOW = myt(TODAY, '06:00');

function fresh() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const svc = new PrimaService(new MemoryStore(ds), () => NOW);
  return { ds, svc };
}

/** The Klang OM and the sites they manage. */
async function omSites(svc: PrimaService, ds: Dataset): Promise<{ om: User; mine: Site[] }> {
  const om = await svc.user('u-om-klang');
  const mine: Site[] = [];
  for (const s of ds.sites) if ((await svc.cleaning.access(om, s)) === 'manage') mine.push(s);
  return { om, mine };
}

describe('site services', () => {
  it('reads a site with no list as security only', () => {
    expect(siteServices({})).toEqual(['security']);
    expect(siteHasGuards({})).toBe(true);
    expect(siteHasCleaning({})).toBe(false);
    expect(siteServices({ services: ['cleaning', 'security'] })).toEqual(['security', 'cleaning']);
  });

  it('lets the OM mark a site, needs a reason, and keeps guard work safe', async () => {
    const { ds, svc } = fresh();
    const { om, mine } = await omSites(svc, ds);
    const site = mine.find((s) => !siteHasCleaning(s) && ds.shifts.some((x) => x.siteId === s.id && x.date >= TODAY))!;
    expect(site).toBeTruthy();
    await expect(svc.setSiteServices(om, site.id, { services: ['security', 'cleaning'], note: '' })).rejects.toThrow(/contract/);
    await expect(svc.setSiteServices(om, site.id, { services: ['gardening'], note: 'x' })).rejects.toThrow(/security, cleaning or both/);
    // Shifts still ahead: it cannot become cleaning only.
    await expect(svc.setSiteServices(om, site.id, { services: ['cleaning'], note: 'Contract change' })).rejects.toThrow(/guard shift/);
    const r = await svc.setSiteServices(om, site.id, { services: ['cleaning', 'security'], note: 'Cleaning added to contract' });
    expect(r.services).toEqual(['security', 'cleaning']);
    const detail = await svc.siteDetail(om, site.id);
    expect(detail.services.list).toEqual(['security', 'cleaning']);
    expect(detail.services.note).toBe('Cleaning added to contract');
    const board = await svc.cleaning.board(om);
    expect(board.startable.some((x) => x.siteId === site.id)).toBe(true);
  });

  it('keeps cleaning-only sites out of the guard roster list and guard sites out of cleaning starts', async () => {
    const { ds, svc } = fresh();
    const { om, mine } = await omSites(svc, ds);
    const any = mine.find((s) => !siteHasCleaning(s))!;
    const site = mine.find((s) => !siteHasCleaning(s) && !ds.shifts.some((x) => x.siteId === s.id && x.date >= TODAY));
    const before = await svc.cleaning.board(om);
    expect(before.startable.every((x) => siteHasCleaning(ds.sites.find((s) => s.id === x.siteId)!))).toBe(true);
    const facts = { acres: 3, blocks: 4, floors: 8, toiletCubicles: 16 };
    const stock = kpmSchoolStock();
    const setup = {
      template: 'kpm_school' as const,
      contractRef: 'TEST',
      requiredHeadcount: 2,
      facts,
      week: kpmWeek('sat_sun'),
      secondSession: null,
      closedDays: [],
      cycleStart: '2026-11-02',
      monthlyWage: 1700,
      crew: [
        { id: 'w1', name: 'Sup (test)', role: 'supervisor' as const, session: 1 as const, personId: null },
        { id: 'w2', name: 'C1 (test)', role: 'cleaner' as const, session: 1 as const, personId: null },
      ],
      areas: kpmSchoolAreas(facts, false),
      equipment: stock.equipment,
      supplies: stock.supplies,
    };
    await expect(svc.cleaning.saveSetup(om, any.id, setup, null)).rejects.toThrow(/not marked for cleaning/);
    await svc.setSiteServices(om, any.id, { services: ['security', 'cleaning'], note: 'Cleaning added' });
    expect((await svc.cleaning.saveSetup(om, any.id, setup, null)).version).toBe(1);
    // With a set-up it cannot be taken off cleaning.
    await expect(svc.setSiteServices(om, any.id, { services: ['security'], note: 'x' })).rejects.toThrow(/cleaning set-up/);
    if (site) {
      await svc.setSiteServices(om, site.id, { services: ['cleaning'], note: 'Cleaning contract only' });
      const coo = await svc.user('u-fauzan');
      const list = await svc.rosterSites(coo, site.companyId);
      expect(list.some((x) => x.id === site.id)).toBe(false);
    }
  });
});
