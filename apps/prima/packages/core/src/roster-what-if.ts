// Roster what-if, "Cuba dulu" (Slack and Salesforce plan, idea 11; Fauzan 12 Dec 2026: "We can create idea 11").
// A copy of the draft roster is changed in memory only: more guards on a shift on chosen weekdays (one more guard, or a
// relief guard on Fridays), or every duty made 8 or 12 hours. The same checker and pay engine read the copy, and the
// result is shown beside the draft. Nothing is saved: to use a change, the OM makes it in the draft as today and it goes
// through the same three steps with reasons.
import {
  addDaysIso,
  checkRoster,
  coverageFor,
  coverageCoversDate,
  hybridPay,
  isDuty,
  isNightShift,
  minutesBetweenIso,
  monthDates,
  type HybridSettings,
  type RosterCheckInput,
  type RosterDay,
  type RosterFinding,
  type RosterPerson,
  type RosterTeam,
} from './roster-engine';
import type { Id, IsoDate } from './types';

export type WhatIfChange =
  { kind: 'more_guards'; shift: string; count: number; weekdays: number[] } | { kind: 'shift_hours'; hours: 8 | 12 };

export const WHAT_IF_MAX_EXTRA = 5;
export const WHAT_IF_EXTRA_PREFIX = 'what-if-extra-';

/** The change as given, or why it cannot be tried. Weekdays: 0 Sunday to 6 Saturday. */
export function cleanWhatIf(v: unknown): WhatIfChange | { error: string } {
  const c = (v ?? {}) as Record<string, unknown>;
  if (c.kind === 'shift_hours') {
    if (c.hours !== 8 && c.hours !== 12) return { error: 'Choose 8 or 12 hours a duty.' };
    return { kind: 'shift_hours', hours: c.hours };
  }
  if (c.kind === 'more_guards') {
    const count = Number(c.count);
    if (!Number.isInteger(count) || count < 1 || count > WHAT_IF_MAX_EXTRA) return { error: `Try 1 to ${WHAT_IF_MAX_EXTRA} more people.` };
    const shift = typeof c.shift === 'string' ? c.shift.trim().toUpperCase() : '';
    if (!/^[A-Z][A-Z0-9]{0,3}$/.test(shift)) return { error: 'Choose the shift.' };
    const weekdays = Array.isArray(c.weekdays)
      ? [...new Set(c.weekdays.map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
      : [];
    if (!weekdays.length) return { error: 'Choose at least one day of the week.' };
    return { kind: 'more_guards', shift, count, weekdays: weekdays.sort() };
  }
  return { error: 'Choose what to try: more people on a shift, or duty hours.' };
}

const weekdayOf = (d: IsoDate) => new Date(`${d}T00:00:00Z`).getUTCDay();
const at = (date: IsoDate, hhmm: string) => `${date}T${hhmm}:00+08:00`;

/** The draft's days with the change applied, and any extra (made-up) guards it adds. Never touches the draft itself. */
export function applyWhatIf(
  input: Pick<RosterCheckInput, 'siteId' | 'month' | 'days' | 'coverage'>,
  change: WhatIfChange,
): { days: RosterDay[]; extra: RosterPerson[]; notes: string[] } {
  const notes: string[] = [];
  if (change.kind === 'shift_hours') {
    const days = input.days.map((d) => {
      if (!isDuty(d.planned) || !d.plannedStart) return { ...d };
      const end = new Date(Date.parse(d.plannedStart) + change.hours * 3_600_000);
      // Keep the start's own offset: write the end in Malaysia time like every planned time in the roster.
      const local = new Date(end.getTime() + 8 * 3_600_000).toISOString().slice(0, 16);
      return { ...d, plannedEnd: `${local}:00+08:00` };
    });
    notes.push(`Every duty made ${change.hours} hours from its own start. The site's required posts stay as they are.`);
    return { days, extra: [], notes };
  }
  const dates = monthDates(input.month);
  const extra: RosterPerson[] = [];
  const added: RosterDay[] = [];
  const allDays = change.weekdays.length === 7;
  let covered = 0;
  for (let n = 1; n <= change.count; n++) {
    const personId = `${WHAT_IF_EXTRA_PREFIX}${n}`;
    let team: RosterTeam = 'guards';
    for (const date of dates) {
      const cov = coverageFor(input.coverage, input.siteId, date);
      const def = cov && coverageCoversDate(cov, date) ? cov.shifts.find((s) => s.code === change.shift) : undefined;
      if (def?.team) team = def.team;
      // A shift with its own weekdays (cleaners usually Monday to Saturday) runs only on those.
      const runs = !!def && (!def.weekdays?.length || def.weekdays.includes(weekdayOf(date)));
      const on = runs && change.weekdays.includes(weekdayOf(date));
      if (on && n === 1) covered++;
      const night = def ? isNightShift(def) : change.shift === 'N';
      added.push({
        personId,
        siteId: input.siteId,
        postId: null,
        date,
        planned: on ? (allDays ? (night ? 'WORK_N' : 'WORK_D') : night ? 'RELIEF_N' : 'RELIEF_D') : 'OFF_ADD',
        shiftCode: on ? change.shift : null,
        actual: null,
        plannedStart: on && def ? at(date, def.start) : null,
        plannedEnd: on && def ? at(def.end <= def.start ? addDaysIso(date, 1) : date, def.end) : null,
      });
    }
    // A made-up person holds every paper the shift needs: the check shows the roster's problems, not missing papers.
    extra.push({ personId, joinedOn: dates[0], leftOn: null, armedUntil: '9999-12-31', licenceUntil: '9999-12-31', home: null, team });
  }
  if (!covered) notes.push(`The site has no ${change.shift} shift on those days this month, so nothing was added.`);
  else notes.push(`${change.count} made-up person(s) on ${covered} date(s) of the ${change.shift} shift, with no other duties elsewhere.`);
  return { days: [...input.days.map((d) => ({ ...d })), ...added], extra, notes };
}

export interface WhatIfSide {
  findings: { block: number; red: number; amber: number; info: number };
  /** The findings themselves, most serious first (a short list). */
  top: RosterFinding[];
  canPublish: boolean;
  guards: number;
  dutyHours: number;
  /** Pay from the site's pay formula, worked as planned; null when the site has no roster pay formula. */
  pay: { gross: number; otHours: number; restDayHours: number } | null;
}

const RANK = { block: 0, red: 1, amber: 2, info: 3 } as const;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** One side of the comparison: the checker's findings and the month's pay, worked as planned. */
export function whatIfSide(input: RosterCheckInput, settings: HybridSettings | null, joined: Record<Id, IsoDate>): WhatIfSide {
  const check = checkRoster(input);
  const findings = { block: 0, red: 0, amber: 0, info: 0 };
  for (const f of check.findings) findings[f.level]++;
  const people = [...new Set(input.days.map((d) => d.personId))];
  const mins = (d: RosterDay) => (d.plannedStart && d.plannedEnd ? Math.max(0, minutesBetweenIso(d.plannedStart, d.plannedEnd)) : 0);
  const dutyHours = r2(input.days.filter((d) => isDuty(d.planned)).reduce((s, d) => s + mins(d), 0) / 60);
  let pay: WhatIfSide['pay'] = null;
  if (settings) {
    pay = { gross: 0, otHours: 0, restDayHours: 0 };
    for (const p of people) {
      const own = input.days.filter((d) => d.personId === p);
      const r = hybridPay({
        month: input.month,
        mode: 'roster_hybrid',
        settings,
        days: own.map((d) => ({ date: d.date, planned: d.planned, actual: null })),
        duties: own
          .filter((d) => isDuty(d.planned))
          .map((d) => ({ date: d.date, siteId: d.siteId, planned: d.planned, workedMinutes: mins(d), publicHoliday: false })),
        absDecidedUnpaid: [],
        joinedOn: joined[p] ?? monthDates(input.month)[0],
        leftOn: null,
      });
      pay.gross += r.gross;
      pay.otHours += r.otMinutes / 60;
      pay.restDayHours += r.restDayMinutes / 60;
    }
    pay = { gross: r2(pay.gross), otHours: r2(pay.otHours), restDayHours: r2(pay.restDayHours) };
  }
  return {
    findings,
    top: [...check.findings].sort((a, b) => RANK[a.level] - RANK[b.level]).slice(0, 12),
    canPublish: check.canPublish,
    guards: people.length,
    dutyHours,
    pay,
  };
}
