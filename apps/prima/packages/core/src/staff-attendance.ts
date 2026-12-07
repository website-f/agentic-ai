// Staff attendance for a month (Fauzan, 2 Dec 2026, plan "Finish the unfinished workflows", step 2; card "Build steps
// 2-5"): HR, group leaders, each Company Manager for their own companies and the IT Manager for the IT team see one row
// per office person and one cell per day, read from the staff clock, approved leave, working-from-home days and the
// public holiday list. A day with no clock-in is "No record", shown as unknown, never as absent: Prima never deducts
// pay, marks unpaid leave or opens a discipline case from it (discipline is never automatic).
import type { IsoDate, LeaveKind } from './types';
import { monthDates } from './roster-engine';
import { weekdayOf } from './remote';

/** What one day shows, in this order of priority. */
export type StaffDayMark = 'holiday' | 'rest' | 'leave' | 'clocked' | 'home' | 'no_record' | 'today' | 'future';

/** The day measured against working hours (rule HR-STAFF-HOURS), as the staff clock works it out. */
export interface StaffDayHoursLite {
  workedMin: number;
  late: boolean;
  lateMin: number;
  early: boolean;
  longBreak: boolean;
}

export interface StaffMonthDay {
  date: IsoDate;
  mark: StaffDayMark;
  /** The holiday's name on a public holiday. */
  holiday?: string;
  /** The approved leave's kind on a leave day. */
  leaveKind?: LeaveKind;
  /** A working-from-home day HR allowed. */
  home?: boolean;
  /** Clocked that day (also on a holiday, rest day or leave day). */
  workedMin: number;
  late: boolean;
  lateMin: number;
  early: boolean;
  longBreak: boolean;
}

export interface StaffMonthTotals {
  clockedDays: number;
  late: number;
  early: number;
  longBreak: number;
  leaveDays: number;
  homeDays: number;
  noRecordDays: number;
  workedMin: number;
}

/** Office staff work Monday to Friday (pilot hours, rule HR-STAFF-HOURS); Saturday and Sunday are rest days. */
export function isOfficeRestDay(date: IsoDate): boolean {
  return weekdayOf(date) >= 6;
}

/** One day's cell. Holidays and rest days first, then approved leave, then the clock, then a home day, then No record. */
export function staffMonthDay(i: {
  date: IsoDate;
  today: IsoDate;
  holiday: string | null;
  leaveKind: LeaveKind | null;
  home: boolean;
  hours: StaffDayHoursLite | null;
}): StaffMonthDay {
  const h = i.hours;
  const base = {
    date: i.date,
    workedMin: h?.workedMin ?? 0,
    late: false,
    lateMin: 0,
    early: false,
    longBreak: false,
    ...(i.home ? { home: true } : {}),
  };
  if (i.date > i.today) return { ...base, mark: 'future' };
  if (i.holiday !== null) return { ...base, mark: 'holiday', holiday: i.holiday };
  if (isOfficeRestDay(i.date)) return { ...base, mark: 'rest' };
  if (i.leaveKind) return { ...base, mark: 'leave', leaveKind: i.leaveKind };
  if (h) return { ...base, mark: 'clocked', late: h.late, lateMin: h.lateMin, early: h.early, longBreak: h.longBreak };
  if (i.home) return { ...base, mark: 'home' };
  return { ...base, mark: i.date === i.today ? 'today' : 'no_record' };
}

export function staffMonthTotals(days: StaffMonthDay[]): StaffMonthTotals {
  const t: StaffMonthTotals = { clockedDays: 0, late: 0, early: 0, longBreak: 0, leaveDays: 0, homeDays: 0, noRecordDays: 0, workedMin: 0 };
  for (const d of days) {
    if (d.workedMin > 0) t.clockedDays += 1;
    t.workedMin += d.workedMin;
    if (d.late) t.late += 1;
    if (d.early) t.early += 1;
    if (d.longBreak) t.longBreak += 1;
    if (d.mark === 'leave') t.leaveDays += 1;
    if (d.home && d.mark !== 'holiday' && d.mark !== 'rest' && d.mark !== 'leave' && d.mark !== 'future') t.homeDays += 1;
    if (d.mark === 'no_record') t.noRecordDays += 1;
  }
  return t;
}

/** Short cell text for the month grid and the download. */
export const STAFF_DAY_CODE: Record<StaffDayMark, string> = {
  holiday: 'PH',
  rest: 'R',
  leave: 'L',
  clocked: 'C',
  home: 'H',
  no_record: '?',
  today: '…',
  future: '',
};

/** The download: one line per person, one column per day, then the totals. */
export function staffMonthCsv(
  month: string,
  rows: { name: string; title: string | null; company: string; days: StaffMonthDay[]; totals: StaffMonthTotals }[],
): string {
  const dates = monthDates(month);
  const q = (v: string | number) => {
    const s = String(v);
    // Spreadsheet formula guard: a cell starting with = + - @ is read as text.
    const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const cell = (d: StaffMonthDay) => {
    if (d.mark === 'clocked') {
      const f = [d.late ? 'late' : '', d.early ? 'early' : '', d.longBreak ? 'long break' : ''].filter(Boolean).join(' ');
      return f ? `C ${f}` : 'C';
    }
    if (d.mark === 'leave') return `L ${d.leaveKind ?? ''}`.trim();
    if (d.mark === 'holiday') return 'PH';
    return STAFF_DAY_CODE[d.mark];
  };
  const head = [
    'Name',
    'Post',
    'Company',
    ...dates.map((d) => d.slice(8)),
    'Days clocked',
    'Late',
    'Left early',
    'Break over 1 hour',
    'Leave days',
    'Home days',
    'No record',
    'Hours worked',
  ];
  const lines = rows.map((r) => [
    r.name,
    r.title ?? '',
    r.company,
    ...dates.map((d) => {
      const x = r.days.find((y) => y.date === d);
      return x ? cell(x) : '';
    }),
    r.totals.clockedDays,
    r.totals.late,
    r.totals.early,
    r.totals.longBreak,
    r.totals.leaveDays,
    r.totals.homeDays,
    r.totals.noRecordDays,
    Math.round((r.totals.workedMin / 60) * 10) / 10,
  ]);
  return [head, ...lines].map((l) => l.map(q).join(',')).join('\n') + '\n';
}
