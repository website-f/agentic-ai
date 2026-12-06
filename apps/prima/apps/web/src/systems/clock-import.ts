/**
 * P177n (Fitri, 7 Dec 2026: "they can monitor clock ins and then can import the data clock in from another platform
 * freely and flexible"): clock records exported from any other attendance system (CSV or Excel), whatever its columns
 * are called, turned into Prima's timesheet: one row per person per day, with the first time in and the last time out.
 *
 * Two layouts are read:
 *  - one row per person per day, with a time-in and a time-out column (most timesheet exports);
 *  - one clock punch per row (fingerprint and face machines, GEP, ZKTeco-style logs): a date and time (in one column or
 *    two) and, when the file has one, whether it was in or out. The punches of one person on one date become that day's
 *    first in and last out.
 *
 * The person picks which column is which (Prima guesses first). Nothing here is sent anywhere: the result is the same
 * timesheet table the existing import reads (core attendanceFromTable), then checked and matched to staff by the server
 * before anything is saved (apps/api attendance-reports, its own HR permission checks).
 *
 * No imports at run time: the date and time readers are handed in (core timesheetDate / timesheetTime), so this file
 * is tested on its own (scripts/systems-clock-import.test.mjs).
 */

export type ClockField = 'staffNo' | 'name' | 'email' | 'company' | 'department' | 'date' | 'in' | 'out' | 'stamp' | 'time' | 'direction';
export type ClockLayout = 'day' | 'punch';
export type DateOrderChoice = 'auto' | 'dmy' | 'mdy';

export interface ClockMapping {
  layout: ClockLayout;
  /** The heading row (0-based). */
  headerRow: number;
  columns: Partial<Record<ClockField, number>>;
  dateOrder: DateOrderChoice;
}

export interface ClockParsers {
  /** A date cell to YYYY-MM-DD (null when it is not a date); a time after the date is ignored. */
  date: (raw: string, order: 'dmy' | 'mdy') => string | null;
  /** A time cell (or a date-and-time cell) to HH:MM; null for no time, undefined when it is not a time. */
  time: (raw: string) => string | null | undefined;
  /** Day first or month first, from the whole column. */
  order: (values: string[]) => { order: 'dmy' | 'mdy' | 'mixed'; assumed: boolean };
}

export interface ClockDay {
  key: string;
  staffNo: string;
  name: string;
  email: string;
  company: string;
  department: string;
  date: string;
  in: string | null;
  out: string | null;
  /** Clock punches read for the day (1 for a timesheet row). */
  punches: number;
}

export interface ClockRead {
  days: ClockDay[];
  people: number;
  rows: number;
  skipped: { row: number; reason: string }[];
  skippedCount: number;
  from: string | null;
  to: string | null;
  dateOrder: 'dmy' | 'mdy';
  dateOrderAssumed: boolean;
  /** Punches with no in/out word that were placed by time (first = in, last = out). */
  guessedDirection: number;
}

export class ClockImportError extends Error {}

/** Headings each field is known by: English, Malay and the words attendance machines print. Lower case, squeezed. */
const NAMES: [ClockField, string[]][] = [
  ['staffNo', ['emp code', 'empcode', 'employee code', 'emp no', 'employee no', 'employee number', 'staff no', 'staff number', 'staff id', 'employee id', 'emp id', 'no pekerja', 'nombor pekerja', 'id pekerja', 'kod pekerja', 'badge', 'badge no', 'user id', 'userid', 'ac no', 'ac-no', 'acno', 'enroll no', 'enrollnumber', 'enroll number', 'pin', 'person id', 'id', 'no staf', 'card no']],
  ['name', ['name', 'nama', 'employee name', 'staff name', 'nama pekerja', 'full name', 'person name', 'first name', 'user name', 'username']],
  ['email', ['email', 'e mail', 'emel', 'email address', 'work email', 'alamat emel']],
  ['company', ['company', 'syarikat', 'company name', 'nama syarikat', 'employer']],
  ['department', ['department', 'dept', 'jabatan', 'bahagian', 'site', 'location', 'lokasi', 'branch', 'cawangan']],
  ['stamp', ['date time', 'datetime', 'date and time', 'timestamp', 'time stamp', 'punch time', 'check time', 'checktime', 'clock time', 'log time', 'tarikh masa', 'tarikh dan masa', 'verify time', 'event time', 'record time']],
  ['date', ['date', 'tarikh', 'work date', 'attendance date', 'tarikh kehadiran', 'day date', 'punch date', 'log date']],
  ['in', ['in', 'time in', 'clock in', 'check in', 'masuk', 'waktu masuk', 'masa masuk', 'in time', 'first in', 'clock in time', 'on duty', 'start', 'start time']],
  ['out', ['out', 'time out', 'clock out', 'check out', 'keluar', 'waktu keluar', 'masa keluar', 'out time', 'last out', 'clock out time', 'off duty', 'end', 'end time']],
  ['time', ['time', 'masa', 'waktu', 'punch', 'clock', 'log']],
  ['direction', ['direction', 'in out', 'in/out', 'type', 'punch type', 'state', 'status', 'check type', 'checktype', 'jenis', 'arah', 'verify mode', 'event', 'mode']],
];

const squeeze = (s: string) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[_\-()/:.#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Which column holds what, from one heading row. A field is taken once, by the first column that names it. */
export function guessColumns(header: string[]): Partial<Record<ClockField, number>> {
  const out: Partial<Record<ClockField, number>> = {};
  const taken = new Set<number>();
  // Exact names first, then names inside a longer heading ("Employee Name (as per IC)").
  for (const pass of ['exact', 'within'] as const)
    for (const [field, names] of NAMES) {
      if (out[field] !== undefined) continue;
      const i = header.findIndex((h, at) => {
        if (taken.has(at)) return false;
        const k = squeeze(h);
        if (!k) return false;
        if (pass === 'exact') return names.includes(k);
        // Short names ("in", "id", "out") only as a whole word, never inside another word.
        return names.some((n) => n.length > 3 && ` ${k} `.includes(` ${n} `));
      });
      if (i >= 0) {
        out[field] = i;
        taken.add(i);
      }
    }
  return out;
}

/** The heading row: the first of the top 20 rows that names a date or time column and a person column. */
export function guessHeaderRow(grid: string[][]): number {
  for (let r = 0; r < Math.min(20, grid.length); r++) {
    const c = guessColumns(grid[r] ?? []);
    const when = c.date !== undefined || c.stamp !== undefined || c.time !== undefined || c.in !== undefined;
    const who = c.staffNo !== undefined || c.name !== undefined || c.email !== undefined;
    if (when && who) return r;
  }
  // Else the first row with three or more cells filled.
  const r = grid.findIndex((row) => row.filter((x) => String(x ?? '').trim()).length >= 3);
  return r >= 0 ? r : 0;
}

/** The whole mapping, guessed: the layout is "one punch per row" when there is no time-out column. */
export function guessMapping(grid: string[][]): ClockMapping {
  const headerRow = guessHeaderRow(grid);
  const columns = guessColumns(grid[headerRow] ?? []);
  const layout: ClockLayout = columns.out !== undefined && (columns.in !== undefined || columns.time === undefined) ? 'day' : columns.stamp !== undefined || columns.time !== undefined || columns.in !== undefined ? 'punch' : 'day';
  // In the punch layout a lone "In" or "Clock" column is the punch time.
  if (layout === 'punch' && columns.stamp === undefined && columns.time === undefined && columns.in !== undefined) {
    columns.time = columns.in;
    delete columns.in;
  }
  // No date column: the time column holds the date and time together ("01/12/2026 08:01").
  if (layout === 'punch' && columns.date === undefined && columns.stamp === undefined && columns.time !== undefined) {
    columns.stamp = columns.time;
    delete columns.time;
  }
  return { layout, headerRow, columns, dateOrder: 'auto' };
}

const IN_WORDS = /^(in|i|c ?in|check ?in|clock ?in|masuk|on ?duty|duty ?on|start|0|checkin|ot ?in|break ?in)$/;
const OUT_WORDS = /^(out|o|c ?out|check ?out|clock ?out|keluar|off ?duty|duty ?off|end|1|checkout|ot ?out|break ?out)$/;

/** "C/In", "Check-out", "Masuk", "0"/"1" (ZKTeco): in, out, or unknown. */
export function directionOf(raw: string): 'in' | 'out' | null {
  const v = squeeze(raw).replace(/\//g, ' ');
  if (!v) return null;
  if (IN_WORDS.test(v)) return 'in';
  if (OUT_WORDS.test(v)) return 'out';
  return null;
}

/** Whether the mapping has what the layout needs; the first thing missing, in plain words, else null. */
export function mappingProblem(m: ClockMapping): string | null {
  const c = m.columns;
  if (c.staffNo === undefined && c.name === undefined && c.email === undefined) return 'Pick the column with the staff number, the name or the email.';
  if (m.layout === 'day') {
    if (c.date === undefined && c.stamp === undefined) return 'Pick the Date column.';
    if (c.in === undefined && c.out === undefined) return 'Pick the Time in or the Time out column.';
  } else {
    if (c.stamp === undefined && c.date === undefined) return 'Pick the column with the date (or the date and time).';
    if (c.stamp === undefined && c.time === undefined) return 'Pick the column with the clock time.';
  }
  return null;
}

const cell = (row: string[], i: number | undefined) => (i === undefined ? '' : String(row[i] ?? '').trim());
const MAX_ROWS = 200_000;

/** The file's rows read with the mapping: one day per person and date, sorted by person then date. */
export function readClockRows(grid: string[][], m: ClockMapping, p: ClockParsers): ClockRead {
  const problem = mappingProblem(m);
  if (problem) throw new ClockImportError(problem);
  const c = m.columns;
  const body = grid.slice(m.headerRow + 1);
  if (body.length > MAX_ROWS) throw new ClockImportError('This file has more than 200,000 rows. Export one month at a time.');
  const dateCol = c.date ?? c.stamp;
  const detected = p.order(body.map((r) => cell(r, dateCol)));
  if (m.dateOrder === 'auto' && detected.order === 'mixed')
    throw new ClockImportError('The dates are written day first in some rows and month first in others. Pick "Day first" or "Month first" below.');
  const order: 'dmy' | 'mdy' = m.dateOrder === 'auto' ? (detected.order === 'mdy' ? 'mdy' : 'dmy') : m.dateOrder;
  const skipped: ClockRead['skipped'] = [];
  let skippedCount = 0;
  const skip = (row: number, reason: string) => {
    skippedCount++;
    if (skipped.length < 50) skipped.push({ row, reason });
  };
  type Acc = Omit<ClockDay, 'in' | 'out' | 'punches'> & { ins: string[]; outs: string[]; any: string[]; punches: number };
  const days = new Map<string, Acc>();
  let guessedDirection = 0;
  body.forEach((row, i) => {
    const line = m.headerRow + 2 + i;
    const staffNo = cell(row, c.staffNo);
    const name = cell(row, c.name);
    const email = cell(row, c.email).toLowerCase();
    const rawDate = cell(row, c.date) || cell(row, c.stamp);
    if (!staffNo && !name && !email && !rawDate) return;
    if (/^(total|jumlah|grand total|sub ?total)\b/i.test(name || staffNo || rawDate)) return;
    if (!staffNo && !name && !email) return skip(line, 'no staff number, name or email');
    const date = p.date(rawDate, order);
    if (!date) return skip(line, rawDate ? `"${rawDate.slice(0, 24)}" is not a date on the calendar` : 'no date');
    const key = `${(staffNo || email || name).toUpperCase().replace(/\s+/g, ' ')}`;
    const dayKey = `${key}\u0000${date}`;
    let d = days.get(dayKey);
    if (!d) {
      d = { key, staffNo, name, email, company: cell(row, c.company), department: cell(row, c.department), date, ins: [], outs: [], any: [], punches: 0 };
      days.set(dayKey, d);
    }
    if (!d.name && name) d.name = name;
    if (m.layout === 'day') {
      const tin = c.in === undefined ? null : p.time(cell(row, c.in));
      const tout = c.out === undefined ? null : p.time(cell(row, c.out));
      if (tin === undefined || tout === undefined) return skip(line, 'a clock time that is not a time');
      if (tin) d.ins.push(tin);
      if (tout) d.outs.push(tout);
      d.punches += 1;
      return;
    }
    // One punch per row: the time from its own column, else from the date-and-time column.
    const t = c.time !== undefined ? p.time(cell(row, c.time)) : p.time(cell(row, c.stamp));
    if (!t) return skip(line, t === undefined ? 'a clock time that is not a time' : 'no clock time');
    d.punches += 1;
    const dir = c.direction === undefined ? null : directionOf(cell(row, c.direction));
    if (dir === 'in') d.ins.push(t);
    else if (dir === 'out') d.outs.push(t);
    else d.any.push(t);
  });
  const out: ClockDay[] = [];
  for (const d of days.values()) {
    const ins = [...d.ins].sort();
    const outs = [...d.outs].sort();
    const any = [...d.any].sort();
    let tin = ins[0] ?? null;
    let tout = outs.at(-1) ?? null;
    // Punches with no in/out word: the first of the day is the time in, the last (when later than it) the time out.
    if (any.length) {
      guessedDirection += any.length;
      const first = any[0];
      const last = any.at(-1)!;
      if (!tin || first < tin) tin = first;
      if (last > tin && (!tout || last > tout)) tout = last;
    }
    out.push({ key: d.key, staffNo: d.staffNo, name: d.name, email: d.email, company: d.company, department: d.department, date: d.date, in: tin, out: tout, punches: d.punches });
  }
  out.sort((a, b) => a.key.localeCompare(b.key) || a.date.localeCompare(b.date));
  const dates = out.map((d) => d.date).sort();
  return {
    days: out,
    people: new Set(out.map((d) => d.key)).size,
    rows: body.length,
    skipped,
    skippedCount,
    from: dates[0] ?? null,
    to: dates.at(-1) ?? null,
    dateOrder: order,
    dateOrderAssumed: m.dateOrder === 'auto' && detected.assumed,
    guessedDirection,
  };
}

export interface StaffRef {
  id: string;
  name: string;
  staffNo?: string | null;
  email?: string | null;
  sub?: string | null;
}

export interface PersonMatch {
  key: string;
  staffNo: string;
  name: string;
  email: string;
  days: number;
  from: string;
  to: string;
  match: StaffRef | null;
  how: 'staff number' | 'email' | 'name' | null;
}

const nameKey = (s: string) =>
  String(s ?? '')
    .toUpperCase()
    .replace(/\b(BIN|BINTI|BT|BTE|B|A\/L|A\/P|AL|AP)\b\.?/g, ' ')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();

/** Each person in the file matched to a Prima record this device can see: by staff number, then email, then exact name. */
export function matchPeople(days: ClockDay[], staff: StaffRef[]): PersonMatch[] {
  const byNo = new Map<string, StaffRef>();
  const byEmail = new Map<string, StaffRef>();
  const byName = new Map<string, StaffRef[]>();
  for (const s of staff) {
    if (s.staffNo) byNo.set(String(s.staffNo).trim().toUpperCase(), s);
    if (s.email) byEmail.set(String(s.email).trim().toLowerCase(), s);
    const n = nameKey(s.name);
    if (n) byName.set(n, [...(byName.get(n) ?? []), s]);
  }
  const people = new Map<string, PersonMatch>();
  for (const d of days) {
    let p = people.get(d.key);
    if (!p) {
      let match: StaffRef | null = null;
      let how: PersonMatch['how'] = null;
      if (d.staffNo && byNo.has(d.staffNo.toUpperCase())) (match = byNo.get(d.staffNo.toUpperCase())!), (how = 'staff number');
      else if (d.email && byEmail.has(d.email)) (match = byEmail.get(d.email)!), (how = 'email');
      else {
        // A name counts only when exactly one record has it: two people with the same name are never guessed.
        const same = byName.get(nameKey(d.name)) ?? [];
        if (d.name && same.length === 1) (match = same[0]), (how = 'name');
      }
      p = { key: d.key, staffNo: d.staffNo, name: d.name || match?.name || '', email: d.email, days: 0, from: d.date, to: d.date, match, how };
      people.set(d.key, p);
    }
    p.days += 1;
    if (d.date < p.from) p.from = d.date;
    if (d.date > p.to) p.to = d.date;
  }
  return [...people.values()].sort((a, b) => Number(!!a.match) - Number(!!b.match) || a.name.localeCompare(b.name));
}

/**
 * Prima's timesheet table (the headings core attendanceFromTable reads): one row per person per day. A person known
 * only by email takes the name of the record it matched, so the server can match them too.
 */
export function toTimesheetGrid(days: ClockDay[], matches: PersonMatch[] = []): string[][] {
  const byKey = new Map(matches.map((m) => [m.key, m]));
  const rows = days.map((d) => {
    const m = byKey.get(d.key);
    const name = d.name || m?.match?.name || d.email;
    const staffNo = d.staffNo || m?.match?.staffNo || '';
    return [d.company, staffNo, name, d.department, d.date, d.in ?? '', d.out ?? ''];
  });
  return [['Company', 'Emp Code', 'Name', 'Department', 'Date', 'Time In', 'Time Out'], ...rows];
}
