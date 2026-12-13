// Roster what-if, "Cuba dulu" (Slack and Salesforce plan, idea 11; Fauzan 12 Dec 2026: "We can create idea 11").
// A change is tried on a copy of the draft; the draft is never changed. Synthetic data only.
import { describe, expect, it } from 'vitest';
import {
  MemoryStore,
  PrimaService,
  applyWhatIf,
  cleanWhatIf,
  generateDataset,
  monthDates,
  whatIfSide,
  type HybridSettings,
  type RosterDay,
  type RosterPerson,
  type RosterStatus,
  type SiteCoverage,
} from '../src';

const MONTH = '2026-12';
const cov: SiteCoverage = {
  siteId: 'S',
  effectiveFrom: '2026-01-01',
  sector: 'private',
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
const guard: RosterPerson = {
  personId: 'G',
  joinedOn: '2020-01-01',
  leftOn: null,
  armedUntil: null,
  licenceUntil: '2030-01-01',
  home: null,
};
// One guard on the 12-hour day shift every day except Sundays (a weekly rest day).
const days: RosterDay[] = monthDates(MONTH).map((date) => {
  const sunday = new Date(`${date}T00:00:00Z`).getUTCDay() === 0;
  return {
    personId: 'G',
    siteId: 'S',
    postId: null,
    date,
    planned: (sunday ? 'OFF_REST' : 'WORK_D') as RosterStatus,
    actual: null,
    plannedStart: sunday ? null : `${date}T07:00:00+08:00`,
    plannedEnd: sunday ? null : `${date}T19:00:00+08:00`,
  };
});
const base = { siteId: 'S', month: MONTH, days, otherDays: [], coverage: [cov], people: [guard], normalHoursPerDay: 8, evidence: [] };
const settings: HybridSettings = {
  basicMonthly: 1700,
  normalHoursPerDay: 8,
  workDaysPerWeek: 6,
  otNormalRate: 1.5,
  otRestDayRate: 2,
  otPublicHolidayRate: 3,
  restDayDays: 1,
  publicHolidayDays: 2,
  otRateBase: 'statutory',
  otRateRounding: 'exact',
  restDayExtraTreatment: 'same_as_rest_day',
  restDayNormalRateBase: 'statutory',
  restDayOtMultiplier: 2,
  normalWorkingDaysPerMonth: 26,
  incompleteMonthMethod: 'working_days',
};

describe('roster what-if', () => {
  it('reads only a clear change', () => {
    expect(cleanWhatIf({ kind: 'shift_hours', hours: 10 })).toHaveProperty('error');
    expect(cleanWhatIf({ kind: 'more_guards', shift: 'D', count: 9, weekdays: [5] })).toHaveProperty('error');
    expect(cleanWhatIf({ kind: 'more_guards', shift: 'D', count: 1, weekdays: [] })).toHaveProperty('error');
    expect(cleanWhatIf({ kind: 'nothing' })).toHaveProperty('error');
    expect(cleanWhatIf({ kind: 'more_guards', shift: 'd', count: 1, weekdays: [5, 5] })).toEqual({
      kind: 'more_guards',
      shift: 'D',
      count: 1,
      weekdays: [5],
    });
  });

  it('a relief guard on Fridays adds duties on Fridays only, and leaves the draft as it was', () => {
    const before = JSON.stringify(days);
    const r = applyWhatIf(base, { kind: 'more_guards', shift: 'D', count: 1, weekdays: [5] });
    const extra = r.days.filter((d) => d.personId === 'what-if-extra-1' && d.planned === 'RELIEF_D');
    expect(extra.map((d) => d.date)).toEqual(['2026-12-04', '2026-12-11', '2026-12-18', '2026-12-25']);
    expect(r.extra[0].team).toBe('guards');
    expect(JSON.stringify(days)).toBe(before);
    const side = whatIfSide({ ...base, days: r.days, people: [guard, ...r.extra] }, settings, { G: '2020-01-01' });
    expect(side.guards).toBe(2);
    expect(side.dutyHours).toBe(whatIfSide(base, settings, { G: '2020-01-01' }).dutyHours + 4 * 12);
  });

  it("follows a cleaners' shift and its weekdays: nothing on a Sunday", () => {
    const r = applyWhatIf(base, { kind: 'more_guards', shift: 'C', count: 1, weekdays: [0] });
    expect(r.days.filter((d) => d.personId === 'what-if-extra-1' && d.planned !== 'OFF_ADD')).toHaveLength(0);
    expect(r.notes[0]).toMatch(/nothing was added/);
    const sat = applyWhatIf(base, { kind: 'more_guards', shift: 'C', count: 1, weekdays: [6] });
    expect(sat.extra[0].team).toBe('cleaners');
  });

  it('8-hour duties cut hours and overtime pay against 12-hour duties', () => {
    const now = whatIfSide(base, settings, { G: '2020-01-01' });
    const eight = whatIfSide({ ...base, days: applyWhatIf(base, { kind: 'shift_hours', hours: 8 }).days }, settings, { G: '2020-01-01' });
    expect(eight.dutyHours).toBeLessThan(now.dutyHours);
    expect(eight.pay!.otHours).toBe(0);
    expect(now.pay!.otHours).toBeGreaterThan(0);
    expect(eight.pay!.gross).toBeLessThan(now.pay!.gross);
    expect(whatIfSide(base, null, {}).pay).toBeNull();
  });

  it('on the roster board: the OM tries a change, nothing is saved, and a viewer cannot try', async () => {
    const TODAY = '2026-11-14';
    const NOW = '2026-11-14T02:00:00.000Z';
    const SITE = 'st-sasa-001';
    const ds = generateDataset({ today: TODAY, now: NOW });
    const store = new MemoryStore(ds);
    const svc = new PrimaService(store, () => NOW);
    const om = await svc.user('u-om-klang'),
      od = await svc.user('u-opsdir');
    const a = (await svc.user('u-guard-sasa-1')).personId!;
    await svc.saveSiteCoverage(od, SITE, {
      effectiveFrom: '2026-11-01',
      calendar: { kind: 'every_day' },
      shifts: [{ code: 'D', start: '08:00', end: '20:00', posts: 1 }],
      minActive: 1,
      armed: false,
      clientLimits: { maxDutyHours: 12 },
      billing: 'fixed_monthly_post',
      breakPermissionRef: null,
      reason: 'Signed contract schedule A',
      documentRef: 'CONTRACT-TEST-1',
    });
    await expect(svc.rosterWhatIf(om, SITE, MONTH, { kind: 'shift_hours', hours: 8 })).rejects.toThrow(/no roster/);
    await svc.saveRosterDraft(om, SITE, MONTH, {
      days: monthDates(MONTH).map((date) => ({
        personId: a,
        date,
        planned: 'WORK_D' as RosterStatus,
        plannedStart: `${date}T08:00:00+08:00`,
        plannedEnd: `${date}T20:00:00+08:00`,
      })),
    });
    const daysBefore = (await store.list('rosterDays', {})).length;
    const r = await svc.rosterWhatIf(om, SITE, MONTH, { kind: 'more_guards', shift: 'D', count: 1, weekdays: [0, 1, 2, 3, 4, 5, 6] });
    expect(r.saved).toBe(false);
    expect(r.after.guards).toBe(r.before.guards + 1);
    expect((await store.list('rosterDays', {})).length).toBe(daysBefore);
    const sv = (await store.list('users', {})).find((u) => u.role === 'supervisor' && u.siteIds.includes(SITE))!;
    await expect(svc.rosterWhatIf(sv, SITE, MONTH, { kind: 'shift_hours', hours: 8 })).rejects.toThrow();
    await expect(svc.rosterWhatIf(om, SITE, MONTH, { kind: 'shift_hours', hours: 9 })).rejects.toThrow(/8 or 12/);
  });
});
