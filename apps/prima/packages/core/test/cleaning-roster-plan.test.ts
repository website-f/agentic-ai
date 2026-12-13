// The day's cleaning plan takes who works from the published monthly cleaner roster (Fauzan, 12 Dec 2026: cleaners
// rostered like guards, published by the OGM or Ops Director). Synthetic data only.
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset } from '../src';

const TODAY = '2026-11-04'; // a Wednesday
const NOW = '2026-11-04T03:00:00.000Z';

async function setUp(publish: boolean) {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const store = new MemoryStore(ds);
  const svc = new PrimaService(store, () => NOW);
  const om = await svc.user('u-om-klang');
  const setup = ds.cleaningSites[0];
  const site = ds.sites.find((s) => s.id === setup.siteId)!;
  const crew = setup.crew.filter((c) => c.personId);
  expect(crew.length).toBeGreaterThan(1);
  const offId = crew[0].personId!;
  const vId = `rv-test-${site.id}`;
  await store.insert('rosterVersions', {
    id: vId,
    companyId: site.companyId,
    siteId: site.id,
    month: '2026-11',
    version: 1,
    status: publish ? 'published' : 'draft',
    preparedById: 'u-om-klang',
    steps: [],
    changeReason: null,
    replacesId: null,
    createdAt: NOW,
    publishedAt: publish ? NOW : null,
    replacedById: null,
    lastCheck: null,
  } as never);
  for (const c of crew) {
    const off = c.personId === offId;
    await store.insert('rosterDays', {
      id: `rd-test-${c.personId}`,
      companyId: site.companyId,
      rosterVersionId: vId,
      removed: false,
      actualById: null,
      actualCorrection: null,
      absDecision: null,
      personId: c.personId!,
      siteId: site.id,
      postId: 'P-clean',
      date: TODAY,
      planned: off ? 'OFF_ADD' : 'WORK_D',
      shiftCode: off ? null : 'C',
      actual: null,
      plannedStart: off ? null : `${TODAY}T07:30:00+08:00`,
      plannedEnd: off ? null : `${TODAY}T16:30:00+08:00`,
    } as never);
  }
  return { svc, om, setup, crew, offCrewId: crew[0].id };
}

describe('cleaning plan from the published cleaner roster', () => {
  it('leaves out crew who are off by the roster and says so on the site', async () => {
    const { svc, om, setup, crew, offCrewId } = await setUp(true);
    const view = await svc.cleaning.site(om, setup.siteId, TODAY);
    expect(view.roster?.off.map((o) => o.id)).toEqual([offCrewId]);
    expect(view.roster?.onDuty.length).toBe(crew.length - 1);
    const day = await svc.cleaning.makePlan(om, setup.siteId, TODAY, []);
    expect(day.absentIds).toEqual([offCrewId]);
    expect(day.tasks.every((t) => t.crewId !== offCrewId)).toBe(true);
  });

  it('keeps hand-marked absences too', async () => {
    const { svc, om, setup, crew, offCrewId } = await setUp(true);
    const day = await svc.cleaning.makePlan(om, setup.siteId, TODAY, [crew[1].id]);
    expect([...day.absentIds].sort()).toEqual([offCrewId, crew[1].id].sort());
  });

  it('a draft roster changes nothing: the OM marks absences by hand as before', async () => {
    const { svc, om, setup } = await setUp(false);
    expect((await svc.cleaning.site(om, setup.siteId, TODAY)).roster).toMatchObject({ state: 'none', needsReason: false });
    expect((await svc.cleaning.makePlan(om, setup.siteId, TODAY, [])).absentIds).toEqual([]);
  });
});

// Fauzan, 12 Dec 2026: if Prima cannot read the roster it must not fall back to manual planning without a warning.
describe('cleaning plan when the roster cannot be used', () => {
  it('a failed roster read is shown as a warning and the plan needs the OM reason', async () => {
    const ds = generateDataset({ today: TODAY, now: NOW });
    class Broken extends MemoryStore {
      override async list(table: never, ...rest: never[]) {
        if (table === 'rosterDays' || table === 'rosterVersions') throw new Error('synthetic read failure');
        return (super.list as (...a: unknown[]) => Promise<never>)(table, ...rest);
      }
    }
    const svc = new PrimaService(new Broken(ds), () => NOW);
    const om = await svc.user('u-om-klang');
    const setup = ds.cleaningSites[0];
    const view = await svc.cleaning.site(om, setup.siteId, TODAY);
    expect(view.roster).toMatchObject({ state: 'unavailable', needsReason: true });
    await expect(svc.cleaning.makePlan(om, setup.siteId, TODAY, [])).rejects.toThrow(/could not read the published roster/);
    const day = await svc.cleaning.makePlan(om, setup.siteId, TODAY, [setup.crew[0].id], 'Roster screen down, checked by phone');
    expect(day.absentIds).toEqual([setup.crew[0].id]);
    expect(day.log.at(-1)?.what).toMatch(/WITHOUT the roster \(could not be read\): Roster screen down/);
  });

  it('a site with cleaners on its cover but no published roster needs a reason too', async () => {
    const ds = generateDataset({ today: TODAY, now: NOW });
    const store = new MemoryStore(ds);
    const svc = new PrimaService(store, () => NOW);
    const om = await svc.user('u-om-klang');
    const setup = ds.cleaningSites[0];
    const site = ds.sites.find((s) => s.id === setup.siteId)!;
    await store.insert('siteCoverage', {
      id: `cov-test-${site.id}`,
      siteId: site.id,
      companyId: site.companyId,
      effectiveFrom: '2026-11-01',
      sector: site.sector,
      calendar: { kind: 'every_day' },
      shifts: [{ code: 'C', start: '07:30', end: '16:30', posts: 2, team: 'cleaners', weekdays: [1, 2, 3, 4, 5, 6] }],
      minActive: 1,
      armed: false,
      clientLimits: {},
      billing: 'fixed_monthly_post',
      breakPermissionRef: null,
      reason: 'Synthetic',
      documentRef: 'DOC',
      setById: 'u-ogm',
    } as never);
    expect((await svc.cleaning.site(om, setup.siteId, TODAY)).roster).toMatchObject({ state: 'none', expected: true, needsReason: true });
    await expect(svc.cleaning.makePlan(om, setup.siteId, TODAY, [])).rejects.toThrow(/roster for 2026-11 is not published/);
  });

  it('a site that does not use a cleaner roster plans by hand as before, with no reason asked', async () => {
    const ds = generateDataset({ today: TODAY, now: NOW });
    const svc = new PrimaService(new MemoryStore(ds), () => NOW);
    const om = await svc.user('u-om-klang');
    const setup = ds.cleaningSites[0];
    expect((await svc.cleaning.site(om, setup.siteId, TODAY)).roster).toMatchObject({ state: 'none', expected: false, needsReason: false });
    await svc.cleaning.makePlan(om, setup.siteId, TODAY, []);
  });
});
