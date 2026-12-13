import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, RULES, generateDataset, goingOn, guardNeeds, myt, type GuardNeedsInput } from '../src';

// Guard needs look-ahead (idea 4, Fauzan 12 Dec 2026). Synthetic sites and people only.
const TODAY = '2026-12-12';
const person = (id: string, over: Partial<GuardNeedsInput['people'][number]> = {}): GuardNeedsInput['people'][number] => ({
  id,
  name: `Guard ${id}`,
  staffNo: `S-${id}`,
  foreign: false,
  dob: '1990-01-01',
  ageExceptionUntil: null,
  permitExpiresOn: null,
  permitRenewalSubmitted: false,
  lastDayOn: null,
  ...over,
});
const base = (): GuardNeedsInput => ({
  today: TODAY,
  sites: [
    { id: 's1', name: 'Site one', posts: 4, from: 'coverage' },
    { id: 's2', name: 'Site two', posts: 6, from: 'contract' },
    { id: 's3', name: 'Site three', posts: 0, from: 'none' },
  ],
  newWork: [],
  maybe: [],
  ending: [],
  people: Array.from({ length: 12 }, (_, i) => person(`p${i}`)),
});

describe('guard needs (idea 4)', () => {
  it('needed is posts times the relief factor, by month for the rule horizon', () => {
    const r = guardNeeds(base());
    expect(r.months.map((m) => m.month)).toEqual(['2026-12', '2027-01', '2027-02'].slice(0, RULES.guardNeeds.value.months));
    expect(r.months[0]).toMatchObject({ posts: 10, needed: Math.ceil(10 * RULES.guardNeeds.value.relief), have: 12, going: 0 });
    expect(r.months[0].gap).toBe(Math.ceil(10 * RULES.guardNeeds.value.relief) - 12);
    expect(r.unknownSites).toBe(1);
  });

  it('won work adds; a proposal shows on the maybe line only; a contract let go removes its posts after its end', () => {
    const i = base();
    i.newWork = [{ kind: 'tender', id: 't1', name: 'Won tender', guards: 5 }];
    i.maybe = [{ id: 'l1', name: 'Proposal lead', guards: 9 }];
    i.ending = [{ clientId: 'c1', name: 'Leaving client', endsOn: '2027-01-15', siteIds: ['s2'] }];
    const r = guardNeeds(i);
    const relief = RULES.guardNeeds.value.relief;
    expect(r.months[0]).toMatchObject({ needed: Math.ceil(10 * relief) + 5, maybe: 9, removed: 0 });
    expect(r.months[1]).toMatchObject({ posts: 4, needed: Math.ceil(4 * relief) + 5, removed: Math.ceil(6 * relief) });
    expect(r.ending[0].posts).toBe(6);
  });

  it('going: permit ending with no renewal, over the age limit, last day recorded; a submitted renewal stays', () => {
    const i = base();
    const limit = RULES.maxGuardAge.value;
    i.people = [
      person('fw', { foreign: true, permitExpiresOn: '2026-12-20' }),
      person('fw-ok', { foreign: true, permitExpiresOn: '2026-12-20', permitRenewalSubmitted: true }),
      person('old', { dob: `${2027 - limit - 1}-01-10` }),
      person('old-ex', { dob: `${2027 - limit - 1}-01-10`, ageExceptionUntil: '2027-12-31' }),
      person('leaver', { lastDayOn: '2027-02-05' }),
      person('stay'),
    ];
    const r = guardNeeds(i);
    expect(r.going.map((g) => [g.id, g.reason, g.on])).toEqual([
      ['fw', 'permit', '2026-12-21'],
      ['old', 'age', '2027-01-10'],
      ['leaver', 'leaving', '2027-02-06'],
    ]);
    expect(r.months.map((m) => m.going)).toEqual([1, 2, 3].slice(0, r.months.length));
    expect(goingOn(i.people[3], '2027-02-28')).toBeNull();
  });
});

describe('guard needs on the service', () => {
  it('the company manager sees own company; another company manager and a guard cannot', async () => {
    const now = myt('2026-10-26', '10:30');
    const ds = generateDataset({ today: '2026-10-26', now });
    const svc = new PrimaService(new MemoryStore(ds), () => now);
    const r = await svc.guardNeeds(await svc.user('u-cm-sasa'), 'co-sasa');
    expect(r.months[0].have).toBe(
      ds.people.filter((p) => p.companyId === 'co-sasa' && p.status === 'active' && (p.role === 'guard' || p.role === 'supervisor')).length,
    );
    expect(r.sites.length).toBe(ds.sites.filter((s) => s.companyId === 'co-sasa').length);
    await expect(svc.guardNeeds(await svc.user('u-cm-arsh'), 'co-sasa')).rejects.toThrow();
    await expect(svc.guardNeeds(await svc.user('u-guard-sasa-1'), 'co-sasa')).rejects.toThrow();
    expect((await svc.guardNeeds(await svc.user('u-coo'), 'co-sasa')).months.length).toBe(RULES.guardNeeds.value.months);
  });
});
