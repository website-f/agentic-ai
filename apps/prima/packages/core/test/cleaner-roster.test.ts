// Cleaners on the monthly roster (Fauzan, 12 Dec 2026: same publisher as guards; usually 7.30 to 4.30 with Sunday off,
// some sites other hours or nights). Each coverage shift is for guards or cleaners, with its own weekdays. Synthetic data.
import { describe, expect, it } from 'vitest';
import {
  MemoryStore,
  PrimaService,
  checkRoster,
  generateDataset,
  monthDates,
  myt,
  requiredCoverage,
  siteHasCleaning,
  type RosterDay,
  type RosterPerson,
  type SiteCoverage,
} from '../src';

const cov: SiteCoverage = {
  siteId: 'S',
  effectiveFrom: '2026-01-01',
  sector: 'government',
  calendar: { kind: 'every_day' },
  shifts: [
    { code: 'D', start: '07:00', end: '19:00', posts: 1 },
    { code: 'C', start: '07:30', end: '16:30', posts: 1, team: 'cleaners', weekdays: [1, 2, 3, 4, 5, 6] },
  ],
  minActive: 1,
  armed: false,
  clientLimits: {},
  billing: 'fixed_monthly_post',
  breakPermissionRef: null,
  reason: 'Contract (synthetic)',
  documentRef: 'DOC',
  setById: 'U',
};
const person = (id: string, team: 'guards' | 'cleaners'): RosterPerson => ({
  personId: id,
  joinedOn: '2020-01-01',
  leftOn: null,
  armedUntil: null,
  licenceUntil: team === 'cleaners' ? '9999-12-31' : '2030-01-01',
  home: null,
  team,
});
const day = (personId: string, date: string, code: 'D' | 'C' | null): RosterDay => {
  const start = code === 'C' ? `${date}T07:30:00+08:00` : `${date}T07:00:00+08:00`;
  const hours = code === 'C' ? 9 : 12;
  return {
    personId,
    siteId: 'S',
    postId: 'P',
    date,
    planned: code ? 'WORK_D' : new Date(`${date}T00:00:00Z`).getUTCDay() === 0 ? 'OFF_REST' : 'OFF_ADD',
    shiftCode: code === 'C' ? 'C' : null,
    actual: null,
    plannedStart: code ? start : null,
    plannedEnd: code ? new Date(Date.parse(start) + hours * 3_600_000).toISOString() : null,
  } as RosterDay;
};
const sunday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay() === 0;

describe('cleaner roster', () => {
  it('needs a cleaner Monday to Saturday only, and a guard every day', () => {
    const need = requiredCoverage([cov], 'S', '2026-12');
    expect(need.byDate['2026-12-13'].C ?? 0).toBe(0); // Sunday
    expect(need.byDate['2026-12-14'].C).toBe(1);
    expect(need.byDate['2026-12-13'].D).toBe(1);
  });

  it('refuses a cleaner on a guard shift and a guard on a cleaners shift', () => {
    const dates = monthDates('2026-12');
    const days = [
      ...dates.map((d) => day('G', d, d === '2026-12-02' ? 'C' : 'D')),
      ...dates.map((d) => day('K', d, sunday(d) ? null : d === '2026-12-03' ? 'D' : 'C')),
    ];
    const r = checkRoster({
      siteId: 'S',
      month: '2026-12',
      days,
      otherDays: [],
      coverage: [cov],
      people: [person('G', 'guards'), person('K', 'cleaners')],
      normalHoursPerDay: 8,
      evidence: [],
    });
    const mism = r.findings.filter((f) => f.code === 'TEAM_MISMATCH');
    expect(mism.map((f) => `${f.personId} ${f.date}`).sort()).toEqual(['G 2026-12-02', 'K 2026-12-03']);
    expect(r.canPublish).toBe(false);
    // A cleaner is never asked for a KDN card.
    expect(r.findings.some((f) => f.code === 'LICENCE' && f.personId === 'K')).toBe(false);
  });

  it('a correct mixed roster has no team or cover blocks', () => {
    const dates = monthDates('2026-12');
    const days = [...dates.map((d) => day('G', d, 'D')), ...dates.map((d) => day('K', d, sunday(d) ? null : 'C'))];
    const r = checkRoster({
      siteId: 'S',
      month: '2026-12',
      days,
      otherDays: [],
      coverage: [cov],
      people: [person('G', 'guards'), person('K', 'cleaners')],
      normalHoursPerDay: 8,
      evidence: [],
    });
    expect(r.findings.filter((f) => ['TEAM_MISMATCH', 'UNCOVERED', 'OVER_COVERAGE', 'LICENCE'].includes(f.code))).toEqual([]);
  });
});

describe('cleaner roster on the roster builder', () => {
  it('takes cleaners only at a cleaning site, and lists them on its board', async () => {
    const ds = generateDataset({ today: '2026-10-26', now: myt('2026-10-26', '09:00') });
    const svc = new PrimaService(new MemoryStore(ds), () => myt('2026-10-26', '09:00'));
    const ogm = await svc.user('u-ogm');
    const site = ds.sites.find((s) => siteHasCleaning(s) && s.sector === 'government')!;
    const plain = ds.sites.find((s) => s.companyId === site.companyId && !siteHasCleaning(s) && s.sector === 'government')!;
    const input = {
      effectiveFrom: '2026-11-01',
      calendar: { kind: 'every_day' },
      shifts: [
        { code: 'D', start: '07:00', end: '19:00', posts: 1 },
        { code: 'C', start: '07:30', end: '16:30', posts: 2, team: 'cleaners', weekdays: [1, 2, 3, 4, 5, 6] },
      ],
      minActive: 1,
      armed: false,
      clientLimits: {},
      billing: 'fixed_monthly_post',
      breakPermissionRef: null,
      reason: 'KPM guarding and cleaning contract (synthetic)',
      documentRef: 'DOC-1',
    };
    await expect(svc.saveSiteCoverage(ogm, plain.id, input as never)).rejects.toThrow(/not marked for cleaning/);
    await svc.saveSiteCoverage(ogm, site.id, input as never);
    const board = await svc.rosterBoard(ogm, site.id, '2026-11');
    expect(board.coverage?.shifts.find((s) => s.code === 'C')).toMatchObject({ team: 'cleaners', weekdays: [1, 2, 3, 4, 5, 6] });
    expect(board.people.some((p) => p.team === 'cleaners')).toBe(true);
    expect(board.people.some((p) => p.team === 'guards')).toBe(true);
    expect(board.site.services).toEqual(['security', 'cleaning']);
  });
});
