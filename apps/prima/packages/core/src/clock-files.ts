// Clocking files (Fauzan, 2 Dec 2026: "Do we upload gep and tracker hero data of attendance and clocking and also
// clocking device report?"; "We also have punch card machine"; "And thumb print attendance"; plan doc answers: "Let
// company or om choose what to upload as some site use gep, some use tracker hero and some use digital clocking with
// punch card. So a universal upload part"; "Punch card use paper card only. So it will be scan copy"; "Let it be
// uploaded monthly"; "No api for now"; then "Make sure easy to use. Dont add much workflow"; "Use prima or ai more").
//
// One upload for every clocking system. The person picks the file and presses Upload; nothing else is asked. The file
// is read on their own phone or computer into lines of words (Excel, CSV, PDF, a photo or scan of a punch card), and
// Prima finds in each line what it needs by fixed rules: the guard by a staff number the company really has, the date,
// the times, and a checkpoint the site really has. No column matching, no preview, no approval. Lines Prima could not
// read are listed with the reason and kept (IC and long numbers out) to be read again once a guard's number is matched;
// never fingerprints. Each guard's number in the other systems is in their numbers file (see below).
import { AccessDenied } from './access';
import { RULES } from './rules';
import { BadRequest, type HomeItem, type PrimaService } from './service';
import type { Store } from './store';
import { addDays, dateOf, myt, toMs } from './time';
import type { ProofInput } from './service';
import type { Attendance, AttendanceFlag, Id, IsoDate, IsoDateTime, Shift, User } from './types';
import { parseFormLine } from './clock-forms';

export type ClockSource = 'gep' | 'trackerhero' | 'thumbprint' | 'punchcard' | 'clocking' | 'other';
export const CLOCK_SOURCES: ClockSource[] = ['gep', 'trackerhero', 'thumbprint', 'punchcard', 'clocking', 'other'];
export const CLOCK_SOURCE_LABEL: Record<ClockSource, string> = {
  gep: 'GEP',
  trackerhero: 'TrackerHero',
  thumbprint: 'Thumbprint machine',
  punchcard: 'Punch card (scan)',
  clocking: 'Clocking device (patrol)',
  other: 'Other system',
};

/** One guard's stretch of work as the file shows it. Either end may be missing (a single punch). */
export interface ClockStint {
  staffNo: string;
  date: IsoDate;
  in: IsoDateTime | null;
  out: IsoDateTime | null;
  /** A tick under a shift (GEP PKK 2): the shift's times, not a clocking. A real clocking always wins over it. */
  planned?: true;
}
/** One checkpoint scan. The staff number is empty when the report names no guard (PKK 4). */
export interface ClockScan {
  staffNo: string;
  at: IsoDateTime;
  checkpoint: string;
}
export interface ClockUnread {
  line: number;
  text: string;
  reason: string;
}

/** One uploaded file, as kept (table clock_files). */
export interface ClockFileBatch {
  id: Id;
  companyId: Id;
  siteId: Id;
  month: string;
  source: ClockSource;
  fileName: string;
  by: string;
  byId: Id;
  at: IsoDateTime;
  /** Lines read from the file, and how many of them gave a clocking. */
  linesRead: number;
  stints: ClockStint[];
  scans: ClockScan[];
  unread: number;
  /** The scan of a paper punch card, kept as evidence. */
  docIds?: Id[];
  /** The lines not read yet (IC and long numbers taken out), read again when a guard's number is matched or by the
   * online reader. */
  unreadLines?: { line: number; text: string }[];
  /** The online reader's one pass over the file. */
  ai?: { at: IsoDateTime; lines: number; matches: number };
  /** Cleared 12 months after its month (rule CLOCK-FILES keepMonths): times, scans and unread lines removed. */
  cleared?: { at: IsoDateTime; by: string; stints: number; scans: number; unread: number };
}

/** The last month whose clocking files are cleared on a day: keepMonths whole months are kept before this month. */
export function clockFilesClearBefore(today: IsoDate, keepMonths: number): string {
  const [y, m] = today.slice(0, 7).split('-').map(Number);
  const total = y * 12 + (m - 1) - keepMonths;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

/**
 * Whether the 12-month clean-up clears a file now (plan step 4, 2 Dec 2026). Not while a case at its site is open, and
 * not while a real (not trial) guard pay run for its company and month is still unpaid.
 */
export function clockFileClearable(
  b: Pick<ClockFileBatch, 'companyId' | 'siteId' | 'month' | 'cleared' | 'stints' | 'scans' | 'unreadLines'>,
  ctx: { clearBefore: string; openCaseSites: Set<Id>; unpaidRuns: Set<string> },
): { clear: boolean; held: string | null } {
  if (b.cleared || b.month >= ctx.clearBefore) return { clear: false, held: null };
  if (!b.stints.length && !b.scans.length && !(b.unreadLines ?? []).length) return { clear: false, held: null };
  if (ctx.openCaseSites.has(b.siteId)) return { clear: false, held: 'an open case at the site' };
  if (ctx.unpaidRuns.has(`${b.companyId}:${b.month}`)) return { clear: false, held: 'the guard pay run for the month is not paid' };
  return { clear: true, held: null };
}

// ---------- Reading the words of a file (pure) ----------

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const pad2 = (n: number) => String(n).padStart(2, '0');

function validDate(y: number, m: number, d: number): IsoDate | null {
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return null;
  const iso = `${y}-${pad2(m)}-${pad2(d)}`;
  return new Date(`${iso}T00:00:00Z`).toISOString().slice(0, 10) === iso ? iso : null;
}

/** A date written the Malaysian way (day first), or as 2026-11-03, or 03-Nov-2026. A day-first date that only fits
 * the month asked for when read month first is read month first. */
export function readClockDate(token: string, month?: string): IsoDate | null {
  const t = token.trim().replace(/[,.]$/, '');
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t);
  if (m) return validDate(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(t);
  if (m) {
    const dayFirst = validDate(+m[3], +m[2], +m[1]);
    const monthFirst = validDate(+m[3], +m[1], +m[2]);
    if (month && dayFirst?.slice(0, 7) !== month && monthFirst?.slice(0, 7) === month) return monthFirst;
    return dayFirst;
  }
  m = /^(\d{1,2})[-/ ]?([A-Za-z]{3})[a-z]*[-/ ]?(\d{2}|\d{4})$/.exec(t);
  if (m) {
    const mi = MONTHS.indexOf(m[2].toLowerCase());
    return mi < 0 ? null : validDate(+m[3], mi + 1, +m[1]);
  }
  return null;
}

/** A time like 7:02, 07:02:33, 19.05, or 7:02 PM (the AM/PM may be the next word). */
export function readClockTime(token: string, next?: string): string | null {
  const m = /^(\d{1,2})[:.](\d{2})(?::(\d{2}))?([ap]\.?m\.?)?$/i.exec(token.trim());
  if (!m) return null;
  let h = +m[1];
  const min = +m[2];
  const ap = (m[4] ?? (next && /^[ap]\.?m\.?$/i.test(next) ? next : '')).toLowerCase();
  if (min > 59) return null;
  if (ap) {
    if (h < 1 || h > 12) return null;
    if (ap.startsWith('p') && h < 12) h += 12;
    if (ap.startsWith('a') && h === 12) h = 0;
  }
  if (h > 23) return null;
  return `${pad2(h)}:${pad2(min)}`;
}

const IN_WORD = /^(in|masuk|checkin|check-in|c\/in|clockin|clock-in|timein|i)$/i;
const OUT_WORD = /^(out|keluar|checkout|check-out|c\/out|clockout|clock-out|timeout|o)$/i;

export interface ClockReadContext {
  /** The month the file is for (YYYY-MM). */
  month: string;
  /** The company's staff numbers, upper case. */
  staffNos: Set<string>;
  /** The site's checkpoints: lower-case name or tag code -> the name kept. */
  checkpoints: Map<string, string>;
  /** The guard's number in the system the file came from (normalised, see normClockNo) -> the Prima staff number. */
  aliases?: Map<string, string>;
}

export interface ClockRead {
  stints: ClockStint[];
  scans: ClockScan[];
  unread: ClockUnread[];
  /** Lines that held a clocking at all (dates or times next to a guard). */
  used: number;
}

/** The reason given for a line with times but no guard Prima knows: its number may be matched to a guard. */
export const CLOCK_NO_STAFF = 'no staff number of this company on the line';

type Punch = { staffNo: string; at: IsoDateTime; dir: 'in' | 'out' | null };

/**
 * Finds the clockings in the lines of a file. Works on any report layout: each line is split into words, the guard is
 * the word that is one of the company's staff numbers (a line with a staff number and no time sets the guard for the
 * lines under it, as on a punch card or a report grouped by guard), the date is any date word (or a day number 1-31 at
 * the start of the line, in the month asked for), and the times are the time words. Two or more times on a line are the
 * clock-in and clock-out; one time is a punch, and punches are paired in time order. A line naming one of the site's
 * checkpoints is a patrol scan.
 */
export function readClockLines(lines: string[], ctx: ClockReadContext): ClockRead {
  const stints: ClockStint[] = [];
  const scans: ClockScan[] = [];
  const unread: ClockUnread[] = [];
  const punches: Punch[] = [];
  const cps = [...ctx.checkpoints.entries()].filter(([k]) => k.length >= 3).sort((a, b) => b[0].length - a[0].length);
  let current: string | null = null;
  let used = 0;
  lines.forEach((raw, i) => {
    const text = String(raw ?? '').slice(0, 400);
    // A line made from a known form (GEP and TrackerHero PKK reports): the guard by name, through the numbers file.
    const form = parseFormLine(text);
    if (form) {
      const show = text.trim().slice(0, 120);
      if ('checkpoint' in form) {
        if (form.at.slice(0, 7) !== ctx.month)
          return void unread.push({ line: i + 1, text: show, reason: `the date is not in ${ctx.month}` });
        used++;
        scans.push({
          staffNo: '',
          at: myt(form.at.slice(0, 10), form.at.slice(11)),
          checkpoint: ctx.checkpoints.get(form.checkpoint.toLowerCase()) ?? form.checkpoint,
        });
        return;
      }
      const who = ctx.aliases?.get(clockNameKey(form.name)) ?? ctx.aliases?.get(normClockNo(form.name)) ?? null;
      if (!who) return void unread.push({ line: i + 1, text: show, reason: CLOCK_NO_STAFF });
      const date = (form.in ?? form.out)!.slice(0, 10);
      if (date.slice(0, 7) !== ctx.month) return void unread.push({ line: i + 1, text: show, reason: `the date is not in ${ctx.month}` });
      used++;
      const at = (v: string | null) => (v ? myt(v.slice(0, 10), v.slice(11)) : null);
      stints.push({ staffNo: who, date, in: at(form.in), out: at(form.out), ...(form.planned ? { planned: true as const } : {}) });
      return;
    }
    const words = text
      .replace(/(\d)T(\d)/g, '$1 $2')
      .split(/[\s\t,;|]+/)
      .map((w) => w.replace(/^["'(]+|["')]+$/g, ''))
      .filter(Boolean);
    if (!words.length) return;
    // The guard: the number this system gives them (from the guard's numbers file) first, else a Prima staff number.
    // A date or a time is never taken as a guard's number.
    let staff: string | null = null;
    for (const w of words) {
      if (readClockDate(w, ctx.month) || readClockTime(w)) continue;
      const alias = ctx.aliases?.get(normClockNo(w));
      if (alias) {
        staff = alias;
        break;
      }
      if (ctx.staffNos.has(w.toUpperCase())) {
        staff = w.toUpperCase();
        break;
      }
    }
    let date: IsoDate | null = null;
    const times: string[] = [];
    let dir: 'in' | 'out' | null = null;
    words.forEach((w, k) => {
      const d = readClockDate(w, ctx.month);
      if (d && !date) date = d;
      const t = readClockTime(w, words.at(k + 1));
      if (t) times.push(t);
      if (IN_WORD.test(w)) dir = 'in';
      else if (OUT_WORD.test(w)) dir = 'out';
    });
    if (!date && /^\d{1,2}$/.test(words[0]) && times.length) {
      const day = +words[0];
      date = validDate(+ctx.month.slice(0, 4), +ctx.month.slice(5, 7), day);
    }
    if (staff && !times.length) {
      current = staff;
      return;
    }
    if (!times.length) return;
    const who = staff ?? current;
    const show = text.trim().slice(0, 120);
    if (!who) return void unread.push({ line: i + 1, text: show, reason: CLOCK_NO_STAFF });
    if (!date) return void unread.push({ line: i + 1, text: show, reason: 'no date on the line' });
    if (date.slice(0, 7) !== ctx.month) return void unread.push({ line: i + 1, text: show, reason: `the date is not in ${ctx.month}` });
    used++;
    const lower = ` ${text.toLowerCase()} `;
    const cp = cps.find(([k]) => new RegExp(`[^a-z0-9]${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^a-z0-9]`).test(lower));
    if (cp) {
      scans.push({ staffNo: who, at: myt(date, times[0]), checkpoint: cp[1] });
      return;
    }
    if (times.length >= 2) {
      const a = times[0];
      const b = times[times.length - 1];
      stints.push({ staffNo: who, date, in: myt(date, a), out: myt(b > a ? date : addDays(date, 1), b) });
      return;
    }
    punches.push({ staffNo: who, at: myt(date, times[0]), dir });
  });
  stints.push(...pairPunches(punches));
  return { stints: dedupeStints(stints), scans: dedupeScans(scans), unread, used };
}

/** Punches of one guard in time order: an in opens a stretch, the next punch within 24 hours closes it (shifts of 13, 14, 16 and 19 hours are real; Fauzan, 3 Dec 2026). Punches within
 * 2 minutes of the one before are the same punch. */
export function pairPunches(punches: Punch[]): ClockStint[] {
  const out: ClockStint[] = [];
  const by = new Map<string, Punch[]>();
  for (const p of punches) by.set(p.staffNo, [...(by.get(p.staffNo) ?? []), p]);
  for (const [staffNo, list] of by) {
    const sorted = [...list].sort((a, b) => toMs(a.at) - toMs(b.at));
    let open: Punch | null = null;
    let last = -Infinity;
    for (const p of sorted) {
      const t = toMs(p.at);
      if (t - last < 2 * 60_000) continue;
      last = t;
      if (open && p.dir !== 'in' && t - toMs(open.at) <= 24 * 3600_000) {
        out.push({ staffNo, date: dateOf(open.at), in: open.at, out: p.at });
        open = null;
        continue;
      }
      if (open) out.push({ staffNo, date: dateOf(open.at), in: open.at, out: null });
      if (p.dir === 'out') {
        out.push({ staffNo, date: dateOf(p.at), in: null, out: p.at });
        open = null;
      } else open = p;
    }
    if (open) out.push({ staffNo, date: dateOf(open.at), in: open.at, out: null });
  }
  return out;
}

function dedupeStints(list: ClockStint[]): ClockStint[] {
  const seen = new Set<string>();
  return list.filter((s) => {
    const k = `${s.staffNo}|${s.in ?? ''}|${s.out ?? ''}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
function dedupeScans(list: ClockScan[]): ClockScan[] {
  const seen = new Set<string>();
  return list.filter((s) => {
    const k = `${s.staffNo}|${s.at}|${s.checkpoint}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Which system a file came from, guessed from its name and first words; the person can change it. */
export function guessClockSource(fileName: string, words: string, isPicture: boolean): ClockSource {
  const s = `${fileName} ${words.slice(0, 2000)}`.toLowerCase();
  if (/tracker\s*hero|trackerhero/.test(s)) return 'trackerhero';
  if (/\bgep\b/.test(s)) return 'gep';
  if (/finger|thumb|biometric|attlog|zkteco|\bzk\b/.test(s)) return 'thumbprint';
  if (/checkpoint|patrol|rondaan|guard tour|wand/.test(s)) return 'clocking';
  if (isPicture || /punch|kad perakam|time card|timecard/.test(s)) return 'punchcard';
  return 'other';
}

/** Takes IC numbers, phone numbers and long account-like numbers out of the words before they leave the device. */
export function redactClockLine(line: string): string {
  return line
    .replace(/\b\d{6}[- ]?\d{2}[- ]?\d{4}\b/g, '[IC]')
    .replace(/\b\d{10,}\b/g, '[number]')
    .slice(0, 200);
}

/** The lines worth sending: those with a time, and short lines with a number (a guard's number heading the lines under it). */
export function clockLinesToSend(words: string): string[] {
  return words
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && (/\d{1,2}[:.]\d{2}/.test(l) || (l.length <= 80 && /\d/.test(l))))
    .map(redactClockLine);
}

// ---------- Each guard's numbers in the other systems (pure) ----------
//
// Fauzan, 2 Dec 2026: "Use ai to coorelate staff numbering in our system, with ja system. With gep with tracker hero.
// So each guard need a files of its numbering." Every guard has one numbers file: the number the JA Group app, GEP,
// TrackerHero, the thumbprint machine, the punch card and the clocking device each give them. Prima fills it from
// what it is sure of (the same number, or the same full name and only one such guard); the online reader suggests
// the rest, and a person confirms each suggestion before Prima uses it.

export type ClockNumberSystem = 'ja' | 'gep' | 'trackerhero' | 'thumbprint' | 'punchcard' | 'clocking';
export const CLOCK_NUMBER_SYSTEMS: ClockNumberSystem[] = ['ja', 'gep', 'trackerhero', 'thumbprint', 'punchcard', 'clocking'];
export const CLOCK_NUMBER_LABEL: Record<ClockNumberSystem, string> = {
  ja: 'JA Group app',
  gep: 'GEP',
  trackerhero: 'TrackerHero',
  thumbprint: 'Thumbprint machine',
  punchcard: 'Punch card',
  clocking: 'Clocking device',
};
/** The numbers file a clocking file's guards are looked up in. A file from another system uses Prima's numbers only. */
export const clockNumberSystemOf = (s: ClockSource): ClockNumberSystem | null => (s === 'other' ? null : s);

/** rule: Prima was sure; ai: the online reader suggested it; person: keyed in or confirmed by a person. */
export type ClockNumberHow = 'rule' | 'ai' | 'person';
export interface ClockNumberEntry {
  value: string;
  how: ClockNumberHow;
  /** false only for an online reader's suggestion nobody has confirmed yet; Prima does not use it. */
  checked: boolean;
  /** Why Prima matched it: "same number", "same name" or the reader's suggestion. */
  why: string;
  by: string;
  byId: Id;
  at: IsoDateTime;
}
/** One guard's numbers file (table clock_numbers): the id is the person's id. */
export interface ClockNumbers {
  id: Id;
  companyId: Id;
  personId: Id;
  numbers: Partial<Record<ClockNumberSystem, ClockNumberEntry>>;
  history: { system: ClockNumberSystem; value: string | null; how: ClockNumberHow | 'removed'; by: string; at: IsoDateTime }[];
}

/** A number as systems write it differently: capitals and digits only ("gep-0123" and "GEP0123" are one number). */
export const normClockNo = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
/** The key a printed name is looked up by. */
export const clockNameKey = (s: string): string => `N:${normClockName(s)}`;
/** The number without its letters in front and its leading zeros ("S0123" and "123" are the same core number). */
export const coreClockNo = (s: string): string =>
  normClockNo(s)
    .replace(/^[A-Z]+/, '')
    .replace(/^0+/, '');

const NAME_DROP = new Set([
  'BIN',
  'BINTI',
  'BT',
  'BTE',
  'B',
  'AL',
  'AP',
  'SO',
  'DO',
  'MR',
  'MRS',
  'MS',
  'EN',
  'ENCIK',
  'PN',
  'PUAN',
  'CIK',
]);
/** A name for comparing: capitals, no titles, no bin/binti/a/l/a/p, single spaces. */
export function normClockName(s: string): string {
  return s
    .toUpperCase()
    .replace(/\b([AS])\/([LOP])\b/g, '')
    .replace(/[^A-Z\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !NAME_DROP.has(w))
    .join(' ');
}

const NOT_NAME = new RegExp(
  '^(in|out|masuk|keluar|am|pm|date|tarikh|time|masa|staff|staf|no|name|nama|total|jumlah|id|emp|employee|pekerja|shift|syif|day|hari|' +
    'mon|tue|wed|thu|fri|sat|sun|isnin|selasa|rabu|khamis|jumaat|sabtu|ahad|' +
    MONTHS.join('|') +
    '|january|february|march|april|june|july|august|september|october|november|december|ok|present|absent|late|lewat|ot)$',
  'i',
);

/** A number from another system seen in a file or list, with the name beside it when there is one. */
export interface ClockUnknown {
  id: string;
  name: string | null;
  lines: number;
}

/**
 * The guard numbers in lines Prima could not place (a file whose guards are numbered by another system, or that
 * system's staff list): on each line, the first word with a digit that is not a date, a time or a day of the month,
 * and the run of plain words beside it as the name. Grouped by number, with the name seen most often.
 */
export function clockUnknownIds(lines: string[], month?: string): ClockUnknown[] {
  const seen = new Map<string, { id: string; names: Map<string, number>; lines: number }>();
  for (const raw of lines) {
    const form = parseFormLine(String(raw ?? ''));
    if (form && 'name' in form) {
      const key = clockNameKey(form.name);
      const v = seen.get(key) ?? { id: form.name.slice(0, 60), names: new Map<string, number>([[form.name, 1]]), lines: 0 };
      v.lines++;
      seen.set(key, v);
      continue;
    }
    if (form) continue;
    const words = String(raw ?? '')
      .slice(0, 400)
      .replace(/(\d)T(\d)/g, '$1 $2')
      .split(/[\s\t,;|]+/)
      .map((w) => w.replace(/^["'(]+|["')]+$/g, ''))
      .filter(Boolean);
    let id: string | null = null;
    let at = -1;
    words.forEach((w, k) => {
      if (id || !/\d/.test(w) || !/^[A-Za-z0-9][A-Za-z0-9\-/]{0,19}$/.test(w)) return;
      if (readClockDate(w, month) || readClockTime(w, words[k + 1]) || /^\d{1,2}$/.test(w)) return;
      if (/^\d{1,2}[:.]\d{2}/.test(w)) return;
      id = w;
      at = k;
    });
    if (!id) continue;
    // The name: the longest run of plain words on the line, up to six words.
    let best: string[] = [];
    let run: string[] = [];
    words.forEach((w, k) => {
      const plain =
        k !== at && /^[A-Za-z][A-Za-z'.@/-]*$/.test(w) && !NOT_NAME.test(w.replace(/[.]$/, '')) && !IN_WORD.test(w) && !OUT_WORD.test(w);
      if (plain) run.push(w);
      if (!plain || k === words.length - 1) {
        if (run.length > best.length) best = run;
        run = [];
      }
    });
    const name = best.slice(0, 6).join(' ');
    const key = normClockNo(id);
    if (!key) continue;
    const v = seen.get(key) ?? { id, names: new Map<string, number>(), lines: 0 };
    v.lines++;
    if (name.replace(/[^A-Za-z]/g, '').length >= 3) v.names.set(name, (v.names.get(name) ?? 0) + 1);
    seen.set(key, v);
  }
  return [...seen.values()].map((v) => ({
    id: v.id,
    name: [...v.names.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
    lines: v.lines,
  }));
}

export interface ClockGuard {
  personId: Id;
  staffNo: string;
  name: string;
}
export interface ClockMatch {
  id: string;
  personId: Id;
  staffNo: string;
  why: 'same number' | 'same name';
}

/**
 * Matches Prima is sure of, with no online reader: the same core number with no other name beside it (or a name
 * that shares a word with the guard's), or else the same full name held by only one guard. A guard already numbered
 * in that system, or matched once here, is never matched again.
 */
export function matchClockNumbers(unknown: ClockUnknown[], guards: ClockGuard[], taken: Set<Id>): ClockMatch[] {
  const out: ClockMatch[] = [];
  const used = new Set(taken);
  const free = () => guards.filter((g) => !used.has(g.personId));
  const nameWords = (s: string) =>
    new Set(
      normClockName(s)
        .split(' ')
        .filter((w) => w.length >= 3),
    );
  for (const u of unknown) {
    const core = coreClockNo(u.id);
    let hit: ClockGuard[] = [];
    let why: ClockMatch['why'] = 'same number';
    if (core.length >= 3) {
      hit = free().filter((g) => coreClockNo(g.staffNo) === core);
      if (u.name) {
        const mine = nameWords(u.name);
        hit = hit.filter((g) => [...nameWords(g.name)].some((w) => mine.has(w)));
      }
    }
    if (hit.length !== 1 && u.name) {
      const n = normClockName(u.name);
      if (n.length >= 5 && n.includes(' ')) {
        hit = free().filter((g) => normClockName(g.name) === n);
        why = 'same name';
      }
    }
    if (hit.length !== 1) continue;
    used.add(hit[0].personId);
    out.push({ id: u.id, personId: hit[0].personId, staffNo: hit[0].staffNo, why });
  }
  return out;
}

/** The numbers Prima uses for one system: confirmed entries only, normalised -> the guard's Prima staff number. */
export function clockAliases(files: ClockNumbers[], system: ClockNumberSystem | null, staffNoOf: Map<Id, string>): Map<string, string> {
  const m = new Map<string, string>();
  if (!system) return m;
  for (const f of files) {
    const e = f.numbers[system];
    const no = staffNoOf.get(f.personId);
    if (!e?.checked || !no) continue;
    if (normClockNo(e.value)) m.set(normClockNo(e.value), no);
    // A report that prints names only (GEP and TrackerHero PKK forms): the name as printed is the guard's "number".
    if (/[A-Za-z]{2,}\s+[A-Za-z]/.test(e.value)) m.set(clockNameKey(e.value), no);
  }
  return m;
}

/**
 * JA imports find a guard by the JA number in the guard's numbers file (Fauzan, 2 Dec 2026, plan step 3: "So each
 * guard need a files of its numbering"). Prima's own staff number is tried first; then a confirmed JA number. A
 * number Prima or the reader only suggested is not used, and a JA number on two guards is refused, never guessed.
 * A number that is one guard's Prima staff number and another guard's JA number in the same company (confirmed or only
 * suggested) is flagged and never assigned (Fauzan's review, 2 Dec 2026): a JA salary row could otherwise land on the
 * wrong guard.
 */
export type JaNumberMatch<P> = { person: P; via: 'staff' | 'ja' } | { person: null; reason: string };
export function jaNumberResolver<P extends { id: Id; staffNo: string }>(
  people: P[],
  files: ClockNumbers[],
): (raw: string) => JaNumberMatch<P> {
  const byStaff = new Map(people.map((p) => [p.staffNo.trim().toUpperCase(), p]));
  const byId = new Map(people.map((p) => [p.id, p]));
  const confirmed = new Map<string, Set<Id>>();
  const unconfirmed = new Set<string>();
  const jaOwners = new Map<string, Set<Id>>();
  for (const f of files) {
    const e = f.numbers.ja;
    if (!e || !byId.has(f.personId)) continue;
    const k = normClockNo(e.value);
    if (!k) continue;
    if (!jaOwners.has(k)) jaOwners.set(k, new Set());
    jaOwners.get(k)!.add(f.personId);
    if (!e.checked) {
      unconfirmed.add(k);
      continue;
    }
    if (!confirmed.has(k)) confirmed.set(k, new Set());
    confirmed.get(k)!.add(f.personId);
  }
  return (raw: string) => {
    const no = String(raw ?? '')
      .trim()
      .toUpperCase();
    if (!no) return { person: null, reason: 'staff number missing' };
    const own = byStaff.get(no);
    const k = normClockNo(no);
    if (own && [...(jaOwners.get(k) ?? [])].some((id) => id !== own.id))
      return {
        person: null,
        reason:
          "this number is one guard's Prima staff number and another guard's JA number: check the numbers file before this line is used",
      };
    if (own) return { person: own, via: 'staff' };
    const hit = confirmed.get(k);
    if (hit && hit.size > 1) return { person: null, reason: "this JA number is on more than one guard's numbers file" };
    if (hit && hit.size === 1) return { person: byId.get([...hit][0])!, via: 'ja' };
    if (unconfirmed.has(k)) return { person: null, reason: "JA number not confirmed in the guard's numbers file" };
    return { person: null, reason: 'no guard with this staff number or JA number in the company' };
  };
}

// ---------- The online reader: lines and numbers the rules could not place (pure) ----------
//
// Fauzan, 2 Dec 2026: "Do ai reading". System first, AI last: the rules above read every line they can and match
// every number they are sure of; only what is left goes to the online reader, once per file, with IC and long numbers
// already taken out. It returns where each guard, date and time is in a line, and which guard a number from another
// system belongs to. Prima keeps a line only when its guard is known and its date is in the month; a suggested
// number waits for a person to confirm it. The reader decides nothing and saves nothing.

export interface ClockAiInput {
  month: string;
  lines: { n: number; text: string }[];
  /** Numbers from another system with no guard yet, and the guards they may belong to. */
  unknown: { id: string; name: string | null }[];
  guards: { no: string; name: string }[];
  checkpoints: string[];
}

export const CLOCK_AI_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['lines', 'matches'],
  properties: {
    lines: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['n', 'id', 'date', 'in', 'out', 'checkpoint'],
        properties: {
          n: { type: 'integer' },
          id: { type: 'string' },
          date: { type: 'string' },
          in: { type: ['string', 'null'] },
          out: { type: ['string', 'null'] },
          checkpoint: { type: ['string', 'null'] },
        },
      },
    },
    matches: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'no'],
        properties: { id: { type: 'string' }, no: { type: ['string', 'null'] } },
      },
    },
  },
} as const;

export function clockAiInput(
  month: string,
  lines: { line: number; text: string }[],
  unknown: ClockUnknown[],
  guards: ClockGuard[],
  checkpoints: string[],
  max = { lines: 150, guards: 300 },
): ClockAiInput | null {
  const ls = lines.slice(0, max.lines).map((l) => ({ n: l.line, text: redactClockLine(l.text) }));
  const un = unknown.slice(0, 100).map((u) => ({ id: u.id.slice(0, 60), name: u.name ? u.name.slice(0, 60) : null }));
  if (!ls.length && !un.length) return null;
  return {
    month,
    lines: ls,
    unknown: un,
    guards: un.length ? guards.slice(0, max.guards).map((g) => ({ no: g.staffNo, name: g.name.slice(0, 60) })) : [],
    checkpoints: checkpoints.slice(0, 100),
  };
}

export interface ClockAiFound {
  stints: ClockStint[];
  scans: ClockScan[];
  /** Line numbers the reader placed and Prima kept. */
  read: number[];
  matches: { id: string; staffNo: string }[];
}

/**
 * Keeps only what can be checked: a line the reader was given, a guard number written in that very line and known to
 * Prima (or a number from this system already in a guard's file), a date in the month, real times whose minutes are
 * in the line, a checkpoint the site has. A suggested match must pair a number it was given with a guard it was given,
 * each once.
 */
export function checkClockAiOutput(
  input: ClockAiInput,
  raw: unknown,
  ctx: { staffNos: Set<string>; aliases: Map<string, string>; checkpoints: Map<string, string> },
): ClockAiFound {
  const out: ClockAiFound = { stints: [], scans: [], read: [], matches: [] };
  const r = raw && typeof raw === 'object' ? (raw as { lines?: unknown; matches?: unknown }) : {};
  const lineOf = new Map(input.lines.map((l) => [l.n, l.text]));
  const timeOk = (t: unknown, text: string): string | null => {
    if (typeof t !== 'string') return null;
    const m = /^(\d{1,2}):(\d{2})$/.exec(t.trim());
    if (!m || +m[1] > 23 || +m[2] > 59) return null;
    return text.includes(m[2]) ? `${pad2(+m[1])}:${m[2]}` : null;
  };
  for (const a of Array.isArray(r.lines) ? r.lines.slice(0, 500) : []) {
    const x = a as { n?: unknown; id?: unknown; date?: unknown; in?: unknown; out?: unknown; checkpoint?: unknown };
    const text = typeof x.n === 'number' ? lineOf.get(x.n) : undefined;
    if (!text || typeof x.id !== 'string' || out.read.includes(x.n as number)) continue;
    const id = x.id.trim();
    if (!id || !normClockNo(text).includes(normClockNo(id))) continue;
    const staffNo = ctx.aliases.get(normClockNo(id)) ?? (ctx.staffNos.has(id.toUpperCase()) ? id.toUpperCase() : null);
    if (!staffNo) continue;
    const date =
      typeof x.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.date)
        ? validDate(+x.date.slice(0, 4), +x.date.slice(5, 7), +x.date.slice(8, 10))
        : null;
    if (!date || date.slice(0, 7) !== input.month) continue;
    const tin = timeOk(x.in, text);
    const tout = timeOk(x.out, text);
    if (!tin && !tout) continue;
    const cp = typeof x.checkpoint === 'string' ? ctx.checkpoints.get(x.checkpoint.trim().toLowerCase()) : undefined;
    if (cp) out.scans.push({ staffNo, at: myt(date, (tin ?? tout)!), checkpoint: cp });
    else
      out.stints.push({
        staffNo,
        date,
        in: tin ? myt(date, tin) : null,
        out: tout ? myt(tin && tout <= tin ? addDays(date, 1) : date, tout) : null,
      });
    out.read.push(x.n as number);
  }
  const ids = new Map(input.unknown.map((u) => [normClockNo(u.id), u.id]));
  const nos = new Set(input.guards.map((g) => g.no));
  const usedId = new Set<string>();
  const usedNo = new Set<string>();
  for (const a of Array.isArray(r.matches) ? r.matches.slice(0, 200) : []) {
    const x = a as { id?: unknown; no?: unknown };
    if (typeof x.id !== 'string' || typeof x.no !== 'string') continue;
    const id = ids.get(normClockNo(x.id));
    if (!id || !nos.has(x.no) || usedId.has(id) || usedNo.has(x.no)) continue;
    usedId.add(id);
    usedNo.add(x.no);
    out.matches.push({ id, staffNo: x.no });
  }
  out.stints = dedupeStints(out.stints);
  out.scans = dedupeScans(out.scans);
  return out;
}

// ---------- The month at one site (pure) ----------

export type ClockDutyState = 'ok' | 'late' | 'left_early' | 'no_out' | 'no_record' | 'not_yet';
export const CLOCK_DUTY_LABEL: Record<ClockDutyState, string> = {
  ok: 'Clocked',
  late: 'Late',
  left_early: 'Left early',
  no_out: 'No clock-out',
  no_record: 'No clocking',
  not_yet: 'Not yet',
};

export interface ClockDutyRow {
  shiftId: Id;
  date: IsoDate;
  staffNo: string;
  personId: Id;
  start: IsoDateTime;
  end: IsoDateTime;
  in: IsoDateTime | null;
  out: IsoDateTime | null;
  source: ClockSource | null;
  state: ClockDutyState;
}
export interface ClockGuardHours {
  staffNo: string;
  personId: Id;
  rosteredH: number;
  clockedH: number;
  gapH: number;
  flagged: boolean;
  /** JA's overtime hours for the month, when JA's salary file is uploaded. */
  jaOtHours: number | null;
}

/**
 * The clockings that count: per staff number and day the newest file wins, so a corrected file replaces the old lines
 * and weekly files add up. A tick under a shift (PKK 2, `planned`) is the roster, not a clocking: it never counts as
 * attendance or clocked hours (Fauzan, 2 Dec 2026: the roster-only case must show zero clocked hours).
 */
export function activeStints(batches: ClockFileBatch[]): (ClockStint & { source: ClockSource })[] {
  const newest = new Map<string, string>();
  const sorted = [...batches].sort((a, b) => toMs(a.at) - toMs(b.at));
  for (const b of sorted) for (const s of b.stints) if (!s.planned) newest.set(`${s.staffNo}|${s.date}`, b.id);
  return sorted.flatMap((b) =>
    b.stints.filter((s) => !s.planned && newest.get(`${s.staffNo}|${s.date}`) === b.id).map((s) => ({ ...s, source: b.source })),
  );
}

/** Ticks under a shift with no clocking for that guard and day in any file: shown as "ticked only", never as hours. */
export function tickedOnly(batches: ClockFileBatch[]): ClockStint[] {
  const real = new Set(activeStints(batches).map((s) => `${s.staffNo}|${s.date}`));
  const seen = new Set<string>();
  return batches
    .flatMap((b) => b.stints)
    .filter((s) => {
      const k = `${s.staffNo}|${s.date}`;
      if (!s.planned || real.has(k) || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
}

export function activeScans(batches: ClockFileBatch[]): (ClockScan & { source: ClockSource })[] {
  const newest = new Map<string, string>();
  const sorted = [...batches].sort((a, b) => toMs(a.at) - toMs(b.at));
  for (const b of sorted) for (const s of b.scans) newest.set(`${s.staffNo}|${dateOf(s.at)}`, b.id);
  return sorted.flatMap((b) =>
    b.scans.filter((s) => newest.get(`${s.staffNo}|${dateOf(s.at)}`) === b.id).map((s) => ({ ...s, source: b.source })),
  );
}

/** Each published duty against the clockings: matched by the guard, a clock-in from 3 hours before the start to the end. */
export function clockDutyRows(
  shifts: Shift[],
  staffNoOf: Map<Id, string>,
  stints: (ClockStint & { source: ClockSource })[],
  now: IsoDateTime,
  graceMin: number,
): { rows: ClockDutyRow[]; extra: (ClockStint & { source: ClockSource })[] } {
  const used = new Set<ClockStint>();
  const rows: ClockDutyRow[] = [];
  for (const sh of [...shifts].sort((a, b) => toMs(a.start) - toMs(b.start))) {
    if (!sh.personId || sh.status !== 'published') continue;
    const staffNo = staffNoOf.get(sh.personId);
    if (!staffNo) continue;
    const s0 = toMs(sh.start);
    const e0 = toMs(sh.end);
    const m = stints.find((x) => {
      if (used.has(x) || x.staffNo !== staffNo) return false;
      const t = x.in ? toMs(x.in) : toMs(x.out!);
      return x.in ? t >= s0 - 3 * 3600_000 && t <= e0 : t >= s0 && t <= e0 + 3 * 3600_000;
    });
    if (m) used.add(m);
    const grace = graceMin * 60_000;
    let state: ClockDutyState;
    if (!m) state = e0 > toMs(now) ? 'not_yet' : 'no_record';
    else if (!m.in || !m.out) state = 'no_out';
    else if (toMs(m.in) > s0 + grace) state = 'late';
    else if (toMs(m.out) < e0 - grace) state = 'left_early';
    else state = 'ok';
    rows.push({
      shiftId: sh.id,
      date: sh.date,
      staffNo,
      personId: sh.personId,
      start: sh.start,
      end: sh.end,
      in: m?.in ?? null,
      out: m?.out ?? null,
      source: m?.source ?? null,
      state,
    });
  }
  return { rows, extra: stints.filter((x) => !used.has(x)) };
}

const hoursOf = (a: IsoDateTime, b: IsoDateTime) => Math.max(0, (toMs(b) - toMs(a)) / 3600_000);
const round1 = (n: number) => Math.round(n * 10) / 10;

/** Rostered against clocked hours per guard for the month; a gap over the rule's hours is flagged, never acted on. */
export function clockGuardHours(
  rows: ClockDutyRow[],
  extra: ClockStint[],
  staffPerson: Map<string, Id>,
  jaOt: Map<string, number>,
  gapH: number,
): ClockGuardHours[] {
  const acc = new Map<string, { r: number; c: number }>();
  const add = (k: string, r: number, c: number) => {
    const v = acc.get(k) ?? { r: 0, c: 0 };
    acc.set(k, { r: v.r + r, c: v.c + c });
  };
  for (const r of rows) if (r.state !== 'not_yet') add(r.staffNo, hoursOf(r.start, r.end), r.in && r.out ? hoursOf(r.in, r.out) : 0);
  for (const x of extra) if (x.in && x.out) add(x.staffNo, 0, hoursOf(x.in, x.out));
  return [...acc.entries()]
    .map(([staffNo, v]) => {
      const gap = round1(v.c - v.r);
      return {
        staffNo,
        personId: staffPerson.get(staffNo) ?? '',
        rosteredH: round1(v.r),
        clockedH: round1(v.c),
        gapH: gap,
        flagged: Math.abs(gap) > gapH,
        jaOtHours: jaOt.get(staffNo) ?? null,
      };
    })
    .sort((a, b) => Math.abs(b.gapH) - Math.abs(a.gapH) || a.staffNo.localeCompare(b.staffNo));
}

// ---------- The service ----------

/** A guard's number in another system, or the name a report prints instead of a number. */
const CLOCK_ID_RE = /^[A-Za-z0-9][A-Za-z0-9 .'@/-]{0,59}$/;
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export class ClockFilesService {
  constructor(
    private store: Store,
    private clock: () => IsoDateTime,
    private svc: PrimaService,
  ) {}
  private now() {
    return this.clock();
  }
  private today() {
    return dateOf(this.clock());
  }
  private async installed() {
    return !this.store.hasTable || (await this.store.hasTable('clockFiles'));
  }
  private async batches(companyId: Id, siteId?: Id): Promise<ClockFileBatch[]> {
    if (!(await this.installed())) return [];
    const all = (await this.store.list('clockFiles', { companyId: [companyId] }).catch(() => [])) as ClockFileBatch[];
    return siteId ? all.filter((b) => b.siteId === siteId) : all;
  }
  private lastMonth() {
    return addDays(`${this.today().slice(0, 7)}-01`, -1).slice(0, 7);
  }
  /** The sites this person uploads for (the OM covering the site, or the company office), with their company. */
  private async uploadSites(user: User): Promise<{ id: Id; name: string; companyName: string; companyId: Id }[]> {
    const out: { id: Id; name: string; companyName: string; companyId: Id }[] = [];
    for (const s of (await this.svc.jaUploadOptions(user)).rosterSites) {
      const st = await this.store.get('sites', s.id);
      if (st) out.push({ ...s, companyId: st.companyId });
    }
    return out;
  }
  /** The person keeps a company's guard numbers when they upload clocking files for one of its sites. */
  private async mayKeepNumbers(user: User, companyId: Id) {
    return (await this.uploadSites(user)).some((s) => s.companyId === companyId);
  }
  private async numberFiles(companyId: Id, tx: Store = this.store): Promise<ClockNumbers[]> {
    if (!(await this.installed())) return [];
    return (await tx.list('clockNumbers', { companyId: [companyId] }).catch(() => [])) as ClockNumbers[];
  }
  /** The confirmed and suggested numbers files of a company, for the JA imports (empty until clocking-files-v1 is installed). */
  async numbersForJa(companyId: Id, tx: Store = this.store): Promise<ClockNumbers[]> {
    return this.numberFiles(companyId, tx);
  }
  private static guards(people: { id: Id; staffNo: string; name: string; role: string; status: string }[]): ClockGuard[] {
    return people
      .filter((p) => p.role !== 'office' && p.status !== 'left' && p.staffNo.trim())
      .map((p) => ({ personId: p.id, staffNo: p.staffNo.trim().toUpperCase(), name: p.name }));
  }
  /**
   * Writes one guard's number in one system. A value another guard of the company already holds in that system is
   * never written (the person is told); a confirmed number is never replaced by Prima's or the reader's suggestion.
   */
  private async putNumber(
    tx: Store,
    companyId: Id,
    personId: Id,
    system: ClockNumberSystem,
    entry: ClockNumberEntry | null,
    files: ClockNumbers[],
  ): Promise<'saved' | 'held' | 'kept'> {
    if (entry) {
      const other = files.find(
        (f) => f.personId !== personId && f.numbers[system] && normClockNo(f.numbers[system]!.value) === normClockNo(entry.value),
      );
      if (other) return 'held';
    }
    const was = files.find((f) => f.personId === personId);
    if (was?.numbers[system]?.checked && entry && entry.how !== 'person') return 'kept';
    const history = [
      ...(was?.history ?? []),
      { system, value: entry?.value ?? null, how: entry?.how ?? ('removed' as const), by: entry?.by ?? '', at: entry?.at ?? this.now() },
    ].slice(-50);
    const numbers = { ...(was?.numbers ?? {}) };
    if (entry) numbers[system] = entry;
    else delete numbers[system];
    if (was) {
      await tx.update('clockNumbers', personId, { numbers, history } as never);
      was.numbers = numbers;
      was.history = history;
    } else {
      const row: ClockNumbers = { id: personId, companyId, personId, numbers, history };
      await tx.insert('clockNumbers', row as never);
      files.push(row);
    }
    return 'saved';
  }

  async act(user: User, op: string, i: Record<string, unknown>): Promise<unknown> {
    if (user.integration || user.role === 'guard' || user.role === 'site_device') throw new AccessDenied('view', '(clocking files)');
    switch (op) {
      case 'options':
        return this.options(user);
      case 'upload':
        return this.upload(user, i);
      case 'month':
        return this.month(user, i);
      case 'numbers':
        return this.numbersList(user, i);
      case 'setNumber':
        return this.setNumber(user, i);
      case 'confirmNumbers':
        return this.confirmNumbers(user, i);
      case 'numberList':
        return this.numberList(user, i);
      default:
        throw new BadRequest('Unknown clocking file action.');
    }
  }

  /** The sites this person may upload for, the month to default to, and whether the module is installed. */
  async options(user: User) {
    const sites = await this.uploadSites(user);
    const companies = [...new Map(sites.map((s) => [s.companyId, { id: s.companyId, name: s.companyName }])).values()];
    return {
      installed: await this.installed(),
      sites,
      companies,
      lastMonth: this.lastMonth(),
      sources: CLOCK_SOURCES.map((s) => ({ id: s, label: CLOCK_SOURCE_LABEL[s] })),
      systems: CLOCK_NUMBER_SYSTEMS.map((s) => ({ id: s, label: CLOCK_NUMBER_LABEL[s] })),
      rule: RULES.clockFiles,
    };
  }

  /**
   * One file for one site and month. The lines are the file's words, read on the person's device with IC and long
   * numbers taken out. Nothing is asked: Prima keeps what it can read and lists the rest.
   */
  async upload(user: User, i: Record<string, unknown>) {
    if (!(await this.installed())) throw new BadRequest('Clocking files are not switched on yet. Ask IT (module clocking-files-v1).');
    const siteId = str(i.siteId, 80);
    const site = await this.store.get('sites', siteId);
    if (!site) throw new BadRequest('Choose the site.');
    const may = (await this.svc.jaUploadOptions(user)).rosterSites.some((s) => s.id === site.id);
    if (!may) throw new AccessDenied('view', '(the OM covering the site, or the company office, uploads its clocking files)');
    const month = str(i.month, 7);
    if (!MONTH_RE.test(month)) throw new BadRequest('Choose the month (YYYY-MM).');
    if (month > this.today().slice(0, 7)) throw new BadRequest('The month cannot be in the future.');
    const source = str(i.source, 20) as ClockSource;
    if (!CLOCK_SOURCES.includes(source)) throw new BadRequest('Choose where the file came from.');
    const lines = Array.isArray(i.lines) ? i.lines.slice(0, 10_001).map((l) => redactClockLine(String(l ?? ''))) : [];
    if (!lines.length) throw new BadRequest('Prima could not read any words in the file.');
    if (lines.length > 10_000)
      throw new BadRequest('The file has more than 10,000 clocking lines. Upload it in two parts (for example by fortnight).');
    const fileName = str(i.fileName, 120) || 'Clocking file';
    const [people, checkpoints] = await Promise.all([
      this.store.list('people', { companyId: [site.companyId] }),
      this.store.list('checkpoints', { companyId: [site.companyId] }),
    ]);
    const staffNos = new Set(people.map((p) => p.staffNo.trim().toUpperCase()).filter(Boolean));
    const cps = new Map<string, string>();
    for (const c of checkpoints.filter((c) => c.siteId === site.id)) {
      cps.set(c.name.trim().toLowerCase(), c.name);
      if (c.tagCode) cps.set(c.tagCode.trim().toLowerCase(), c.name);
    }
    // The guards' numbers in the file's own system, from their numbers files; then the numbers Prima is sure of.
    const system = clockNumberSystemOf(source);
    const files = await this.numberFiles(site.companyId);
    const staffNoOf = new Map(people.map((p) => [p.id, p.staffNo.trim().toUpperCase()]));
    const aliases = clockAliases(files, system, staffNoOf);
    let read = readClockLines(lines, { month, staffNos, checkpoints: cps, aliases });
    const guards = ClockFilesService.guards(people);
    let matched: ClockMatch[] = [];
    if (system) {
      const unknown = clockUnknownIds(
        read.unread.filter((u) => u.reason === CLOCK_NO_STAFF).map((u) => lines[u.line - 1]),
        month,
      );
      matched = matchClockNumbers(unknown, guards, new Set(files.filter((f) => f.numbers[system]).map((f) => f.personId)));
      if (matched.length) {
        for (const m of matched) aliases.set(normClockNo(m.id), m.staffNo);
        read = readClockLines(lines, { month, staffNos, checkpoints: cps, aliases });
      }
    }
    const unknownLeft = system
      ? clockUnknownIds(
          read.unread.filter((u) => u.reason === CLOCK_NO_STAFF).map((u) => lines[u.line - 1]),
          month,
        )
      : [];
    if (!read.stints.length && !read.scans.length && !unknownLeft.length)
      throw new BadRequest(
        `No clocking found in the file for ${month}. Prima looks for this company's staff numbers (or each guard's number in that system) with dates and times on the same line or under the guard's number. ${read.unread.length ? `First line not read: ${read.unread[0].reason}.` : ''}`,
      );
    const scan = Array.isArray(i.scan) ? (i.scan as ProofInput[]).slice(0, 1) : [];
    const proof = scan.length ? this.svc.ssProof(user, site.companyId, null, scan, true) : { photos: [], docs: [] };
    const at = this.now();
    const batch: ClockFileBatch = {
      id: `clockfile-${site.id}-${month}-${toMs(at)}-${Math.random().toString(36).slice(2, 7)}`,
      companyId: site.companyId,
      siteId: site.id,
      month,
      source,
      fileName,
      by: user.name,
      byId: user.id,
      at,
      linesRead: read.used,
      stints: read.stints,
      scans: read.scans,
      unread: read.unread.length,
      unreadLines: read.unread.slice(0, 2000).map((u) => ({ line: u.line, text: lines[u.line - 1] })),
    };
    return this.store.transaction(async (tx) => {
      if (proof.docs.length) batch.docIds = await this.svc.ssSaveProof(tx, proof);
      await tx.insert('clockFiles', batch as never);
      const txFiles = await this.numberFiles(site.companyId, tx);
      let numbersSaved = 0;
      for (const m of matched)
        if (
          (await this.putNumber(
            tx,
            site.companyId,
            m.personId,
            system!,
            { value: m.id, how: 'rule', checked: true, why: m.why, by: user.name, byId: user.id, at },
            txFiles,
          )) === 'saved'
        )
          numbersSaved++;
      const filled = await this.fillRecords(
        tx,
        site.id,
        site.companyId,
        month,
        people,
        checkpoints.filter((c) => c.siteId === site.id),
      );
      await tx.audit({
        at,
        actor: user.name,
        companyId: site.companyId,
        action: 'clock.upload',
        entity: 'site',
        entityId: site.id,
        summary: `${CLOCK_SOURCE_LABEL[source]} file "${fileName}" for ${site.name}, ${month}: ${read.stints.filter((x) => !x.planned).length} clocking(s), ${read.stints.filter((x) => x.planned).length} roster tick(s) (no hours), ${read.scans.length} patrol scan(s), ${read.unread.length} line(s) not read; ${matched.length} guard number(s) matched by Prima; ${filled.attendance} attendance and ${filled.patrol} patrol record(s) filled.`,
      });
      return {
        id: batch.id,
        siteId: site.id,
        month,
        source,
        stints: read.stints.filter((x) => !x.planned).length,
        ticks: read.stints.filter((x) => x.planned).length,
        scans: read.scans.length,
        unread: read.unread.slice(0, 200),
        unreadCount: read.unread.length,
        filled,
        numbers: { matched: numbersSaved, unknown: unknownLeft.slice(0, 50) },
      };
    });
  }

  /**
   * Fills Prima's own attendance and patrol records from the site's files for the month (Fauzan, 2 Dec 2026: "Make sure
   * it filled for system wide data when uploaded"), so the day sheet, the attendance lock, guard pay, the site's
   * man-hours and profit and loss, and the guard's file read them like any clock-in. Each clocking matched to a duty is
   * that duty's attendance; one with no duty is kept as not rostered. A record clocked on Prima itself, or a day already
   * locked, is never changed. The newest file wins per guard and day.
   */
  private async fillRecords(
    tx: Store,
    siteId: Id,
    companyId: Id,
    month: string,
    people: { id: Id; staffNo: string }[],
    checkpoints: { id: Id; name: string }[],
  ) {
    const batches = ((await tx.list('clockFiles', { companyId: [companyId] })) as ClockFileBatch[]).filter(
      (b) => b.siteId === siteId && b.month === month,
    );
    const staffNoOf = new Map(people.map((p) => [p.id, p.staffNo.trim().toUpperCase()]));
    const personOf = new Map(people.map((p) => [p.staffNo.trim().toUpperCase(), p.id]));
    const shifts = (await tx.list('shifts', { companyId: [companyId] })).filter((s) => s.siteId === siteId && s.date.slice(0, 7) === month);
    const { rows, extra } = clockDutyRows(shifts, staffNoOf, activeStints(batches), this.now(), RULES.lateGraceMin.value);
    const existing = (await tx.list('attendance', { companyId: [companyId] })).filter((a) => a.siteId === siteId);
    const byId = new Map(existing.map((a) => [a.id, a]));
    const liveShift = new Set(existing.filter((a) => a.shiftId && !a.deviceId.startsWith('file:')).map((a) => a.shiftId));
    let attendance = 0;
    const put = async (a: Attendance) => {
      const old = byId.get(a.id);
      if (old?.locked) return;
      if (old) await tx.update('attendance', a.id, { clockIn: a.clockIn, clockOut: a.clockOut, flags: a.flags, deviceId: a.deviceId });
      else await tx.insert('attendance', a);
      attendance++;
    };
    const base = { companyId, siteId, lat: null, lng: null, distanceM: null, photo: false, locked: false };
    for (const r of rows) {
      if (!r.source || liveShift.has(r.shiftId)) continue;
      const flags: AttendanceFlag[] = ['FROM_FILE'];
      if (r.state === 'late') flags.push('LATE');
      if (r.state === 'left_early') flags.push('EARLY_LEAVE');
      await put({
        ...base,
        id: `clockfile:${r.shiftId}`,
        shiftId: r.shiftId,
        personId: r.personId,
        deviceId: `file:${r.source}`,
        clockIn: r.in,
        clockOut: r.out,
        flags,
      });
    }
    for (const x of extra) {
      const personId = personOf.get(x.staffNo);
      if (!personId) continue;
      await put({
        ...base,
        id: `clockfile:${personId}:${x.in ?? x.out}`,
        shiftId: null,
        personId,
        deviceId: `file:${x.source}`,
        clockIn: x.in,
        clockOut: x.out,
        flags: ['FROM_FILE', 'NOT_ROSTERED'],
      });
    }
    let patrol = 0;
    const cpId = new Map(checkpoints.map((c) => [c.name, c.id]));
    const scansHeld = new Set((await tx.list('scans', { companyId: [companyId] })).map((s) => s.id));
    for (const s of activeScans(batches)) {
      const checkpointId = cpId.get(s.checkpoint);
      const personId = personOf.get(s.staffNo);
      if (!checkpointId || !personId) continue;
      const id = `clockfile:${checkpointId}:${personId}:${s.at}`;
      if (scansHeld.has(id)) continue;
      await tx.insert('scans', { id, companyId, siteId, checkpointId, personId, at: s.at, method: 'FILE', tagSerial: null });
      patrol++;
    }
    return { attendance, patrol };
  }

  // ---------- Each guard's numbers file ----------

  /** The company's guards with their number in each system, and the reader's suggestions waiting for a person. */
  async numbersList(user: User, i: Record<string, unknown>) {
    const companyId = str(i.companyId, 80);
    if (!companyId || !(await this.svc.clockMayRead(user, companyId))) throw new AccessDenied('view', companyId || '(company)');
    const [people, files] = await Promise.all([this.store.list('people', { companyId: [companyId] }), this.numberFiles(companyId)]);
    const fileOf = new Map(files.map((f) => [f.personId, f]));
    const rows = ClockFilesService.guards(people)
      .sort((a, b) => a.staffNo.localeCompare(b.staffNo))
      .map((g) => ({ personId: g.personId, staffNo: g.staffNo, name: g.name, numbers: fileOf.get(g.personId)?.numbers ?? {} }));
    return {
      installed: await this.installed(),
      companyId,
      mayEdit: await this.mayKeepNumbers(user, companyId),
      systems: CLOCK_NUMBER_SYSTEMS.map((s) => ({ id: s, label: CLOCK_NUMBER_LABEL[s] })),
      rows,
      toConfirm: rows.reduce((n, r) => n + Object.values(r.numbers).filter((e) => e && !e.checked).length, 0),
    };
  }

  private async keeperOf(user: User, personId: string) {
    if (!(await this.installed())) throw new BadRequest('Clocking files are not switched on yet. Ask IT (module clocking-files-v1).');
    const person = await this.store.get('people', personId);
    if (!person || person.role === 'office') throw new BadRequest('Choose the guard.');
    if (!(await this.mayKeepNumbers(user, person.companyId)))
      throw new AccessDenied('view', "(the OM covering a site, or the company office, keeps its guards' numbers)");
    return person;
  }
  private static system(v: unknown): ClockNumberSystem {
    if (!CLOCK_NUMBER_SYSTEMS.includes(v as ClockNumberSystem)) throw new BadRequest('Choose the system.');
    return v as ClockNumberSystem;
  }

  /** A person keys in, changes or clears one guard's number in one system. Files waiting for it are read again. */
  async setNumber(user: User, i: Record<string, unknown>) {
    const person = await this.keeperOf(user, str(i.personId, 80));
    const system = ClockFilesService.system(i.system);
    const value = str(i.value, 60);
    if (value && !CLOCK_ID_RE.test(value))
      throw new BadRequest("A number (or the name a report prints) has letters, digits, spaces, . ' - / or @ only (up to 60).");
    const at = this.now();
    return this.store.transaction(async (tx) => {
      const files = await this.numberFiles(person.companyId, tx);
      const r = await this.putNumber(
        tx,
        person.companyId,
        person.id,
        system,
        value ? { value, how: 'person', checked: true, why: 'keyed in', by: user.name, byId: user.id, at } : null,
        files,
      );
      if (r === 'held')
        throw new BadRequest(`Another guard already has ${CLOCK_NUMBER_LABEL[system]} number ${value}. Clear it there first.`);
      await tx.audit({
        at,
        actor: user.name,
        companyId: person.companyId,
        action: 'clock.number',
        entity: 'person',
        entityId: person.id,
        summary: `${CLOCK_NUMBER_LABEL[system]} number for ${person.staffNo}: ${value || '(cleared)'}.`,
      });
      const again = await this.reread(tx, person.companyId);
      return { ok: true, linesRead: again.lines };
    });
  }

  /** A person confirms (or turns down) the reader's suggestions. Confirmed numbers are used at once. */
  async confirmNumbers(user: User, i: Record<string, unknown>) {
    const companyId = str(i.companyId, 80);
    if (!(await this.installed())) throw new BadRequest('Clocking files are not switched on yet. Ask IT (module clocking-files-v1).');
    if (!companyId || !(await this.mayKeepNumbers(user, companyId)))
      throw new AccessDenied('view', "(the OM covering a site, or the company office, keeps its guards' numbers)");
    const items = Array.isArray(i.items) ? i.items.slice(0, 500) : [];
    const turnDown = i.turnDown === true;
    if (!items.length) throw new BadRequest('Choose the numbers to confirm.');
    const at = this.now();
    return this.store.transaction(async (tx) => {
      const files = await this.numberFiles(companyId, tx);
      let done = 0;
      for (const it of items as { personId?: unknown; system?: unknown }[]) {
        const f = files.find((x) => x.personId === it.personId);
        const system = CLOCK_NUMBER_SYSTEMS.includes(it.system as ClockNumberSystem) ? (it.system as ClockNumberSystem) : null;
        const e = system ? f?.numbers[system] : undefined;
        if (!f || !system || !e || e.checked) continue;
        await this.putNumber(
          tx,
          companyId,
          f.personId,
          system,
          turnDown ? null : { ...e, checked: true, by: user.name, byId: user.id, at },
          files,
        );
        done++;
      }
      if (!done) throw new BadRequest('Nothing waiting to confirm.');
      await tx.audit({
        at,
        actor: user.name,
        companyId,
        action: 'clock.number',
        entity: 'company',
        entityId: companyId,
        summary: `${done} suggested guard number(s) ${turnDown ? 'turned down' : 'confirmed'}.`,
      });
      const again = turnDown ? { lines: 0 } : await this.reread(tx, companyId);
      return { ok: true, done, linesRead: again.lines };
    });
  }

  /**
   * Another system's staff list (the JA Group app, GEP, TrackerHero and the others): its numbers with the names
   * beside them. Prima matches the ones it is sure of and returns the rest for the online reader.
   */
  async numberList(user: User, i: Record<string, unknown>) {
    const companyId = str(i.companyId, 80);
    if (!(await this.installed())) throw new BadRequest('Clocking files are not switched on yet. Ask IT (module clocking-files-v1).');
    if (!companyId || !(await this.mayKeepNumbers(user, companyId)))
      throw new AccessDenied('view', "(the OM covering a site, or the company office, keeps its guards' numbers)");
    const system = ClockFilesService.system(i.system);
    const lines = Array.isArray(i.lines) ? i.lines.slice(0, 20_000).map((l) => redactClockLine(String(l ?? ''))) : [];
    if (!lines.length) throw new BadRequest('Prima could not read any words in the list.');
    const unknown = clockUnknownIds(lines);
    if (!unknown.length) throw new BadRequest('No staff numbers found in the list.');
    const people = await this.store.list('people', { companyId: [companyId] });
    const at = this.now();
    return this.store.transaction(async (tx) => {
      const files = await this.numberFiles(companyId, tx);
      const known = new Set(files.map((f) => f.numbers[system] && normClockNo(f.numbers[system]!.value)).filter(Boolean) as string[]);
      const fresh = unknown.filter((u) => !known.has(normClockNo(u.id)));
      const matched = matchClockNumbers(
        fresh,
        ClockFilesService.guards(people),
        new Set(files.filter((f) => f.numbers[system]).map((f) => f.personId)),
      );
      let saved = 0;
      for (const m of matched)
        if (
          (await this.putNumber(
            tx,
            companyId,
            m.personId,
            system,
            { value: m.id, how: 'rule', checked: true, why: m.why, by: user.name, byId: user.id, at },
            files,
          )) === 'saved'
        )
          saved++;
      await tx.audit({
        at,
        actor: user.name,
        companyId,
        action: 'clock.number',
        entity: 'company',
        entityId: companyId,
        summary: `${CLOCK_NUMBER_LABEL[system]} staff list: ${unknown.length} number(s), ${unknown.length - fresh.length} already known, ${saved} matched by Prima.`,
      });
      const again = saved ? await this.reread(tx, companyId) : { lines: 0 };
      const taken = new Set(matched.map((m) => normClockNo(m.id)));
      return {
        total: unknown.length,
        known: unknown.length - fresh.length,
        matched: saved,
        unknown: fresh.filter((u) => !taken.has(normClockNo(u.id))).slice(0, 100),
        linesRead: again.lines,
      };
    });
  }

  /**
   * Reads again the lines of the company's files that waited for a guard's number, with the numbers files as they
   * are now, and fills the records of each site and month that gained a clocking.
   */
  private async reread(tx: Store, companyId: Id): Promise<{ lines: number }> {
    const batches = ((await tx.list('clockFiles', { companyId: [companyId] })) as ClockFileBatch[]).filter((b) => b.unreadLines?.length);
    if (!batches.length) return { lines: 0 };
    const [people, checkpoints, files] = await Promise.all([
      tx.list('people', { companyId: [companyId] }),
      tx.list('checkpoints', { companyId: [companyId] }),
      this.numberFiles(companyId, tx),
    ]);
    const staffNos = new Set(people.map((p) => p.staffNo.trim().toUpperCase()).filter(Boolean));
    const staffNoOf = new Map(people.map((p) => [p.id, p.staffNo.trim().toUpperCase()]));
    let lines = 0;
    const touched = new Set<string>();
    for (const b of batches) {
      const aliases = clockAliases(files, clockNumberSystemOf(b.source), staffNoOf);
      if (!aliases.size) continue;
      const cps = new Map<string, string>();
      for (const c of checkpoints.filter((c) => c.siteId === b.siteId)) {
        cps.set(c.name.trim().toLowerCase(), c.name);
        if (c.tagCode) cps.set(c.tagCode.trim().toLowerCase(), c.name);
      }
      const ul = b.unreadLines!;
      const read = readClockLines(
        ul.map((l) => l.text),
        { month: b.month, staffNos, checkpoints: cps, aliases },
      );
      if (!read.stints.length && !read.scans.length) continue;
      const still = new Set(read.unread.map((u) => u.line));
      const unreadLines = ul.filter((_, k) => still.has(k + 1));
      lines += ul.length - unreadLines.length;
      await tx.update('clockFiles', b.id, {
        stints: dedupeStints([...b.stints, ...read.stints]),
        scans: dedupeScans([...b.scans, ...read.scans]),
        unreadLines,
        unread: unreadLines.length,
      } as never);
      touched.add(`${b.siteId}|${b.month}`);
    }
    for (const k of touched) {
      const [siteId, month] = k.split('|');
      await this.fillRecords(
        tx,
        siteId,
        companyId,
        month,
        people,
        checkpoints.filter((c) => c.siteId === siteId),
      );
    }
    return { lines };
  }

  // ---------- The online reader (called by the API outside any transaction) ----------

  /**
   * What goes to the online reader for one file (its lines not read, and the numbers with no guard) or for a staff
   * list's numbers left over. Null when nothing is left for it.
   */
  async aiPrep(user: User, i: Record<string, unknown>): Promise<{ input: ClockAiInput; companyId: Id } | null> {
    if (!(await this.installed())) return null;
    const fileId = str(i.fileId, 120);
    if (fileId) {
      const b = (await this.store.get('clockFiles', fileId)) as ClockFileBatch | null;
      if (!b || !(await this.uploadSites(user)).some((s) => s.id === b.siteId)) throw new AccessDenied('view', '(clocking file)');
      if (b.ai || !b.unreadLines?.length) return null;
      const system = clockNumberSystemOf(b.source);
      const [people, files, checkpoints] = await Promise.all([
        this.store.list('people', { companyId: [b.companyId] }),
        this.numberFiles(b.companyId),
        this.store.list('checkpoints', { companyId: [b.companyId] }),
      ]);
      const unknown = system
        ? clockUnknownIds(
            b.unreadLines.map((l) => l.text),
            b.month,
          )
        : [];
      const free = system
        ? ClockFilesService.guards(people).filter((g) => !files.find((f) => f.personId === g.personId)?.numbers[system])
        : [];
      const input = clockAiInput(
        b.month,
        b.unreadLines,
        free.length ? unknown : [],
        free,
        checkpoints.filter((c) => c.siteId === b.siteId).map((c) => c.name),
        RULES.clockFiles.value.ai,
      );
      return input ? { input, companyId: b.companyId } : null;
    }
    const companyId = str(i.companyId, 80);
    const system = ClockFilesService.system(i.system);
    if (!companyId || !(await this.mayKeepNumbers(user, companyId))) throw new AccessDenied('view', '(company)');
    const unknown: ClockUnknown[] = (Array.isArray(i.unknown) ? i.unknown.slice(0, 100) : [])
      .map((u) => u as { id?: unknown; name?: unknown })
      .filter((u) => typeof u.id === 'string' && CLOCK_ID_RE.test(u.id))
      .map((u) => ({ id: u.id as string, name: typeof u.name === 'string' ? redactClockLine(u.name).slice(0, 60) : null, lines: 1 }));
    const [people, files] = await Promise.all([this.store.list('people', { companyId: [companyId] }), this.numberFiles(companyId)]);
    const free = ClockFilesService.guards(people).filter((g) => !files.find((f) => f.personId === g.personId)?.numbers[system]);
    if (!unknown.length || !free.length) return null;
    const input = clockAiInput(this.today().slice(0, 7), [], unknown, free, [], RULES.clockFiles.value.ai);
    return input ? { input, companyId } : null;
  }

  /**
   * Keeps what can be checked from the reader's answer: lines it placed are added to the file and filled into the
   * records; the numbers it matched are kept as suggestions that a person confirms before Prima uses them.
   */
  async aiApply(user: User, i: Record<string, unknown>, input: ClockAiInput, raw: unknown) {
    const fileId = str(i.fileId, 120);
    const at = this.now();
    return this.store.transaction(async (tx) => {
      const b = fileId ? ((await tx.get('clockFiles', fileId)) as ClockFileBatch | null) : null;
      const companyId = b ? b.companyId : str(i.companyId, 80);
      if (b ? !(await this.uploadSites(user)).some((s) => s.id === b.siteId) : !(await this.mayKeepNumbers(user, companyId)))
        throw new AccessDenied('view', '(clocking file)');
      const system = b ? clockNumberSystemOf(b.source) : ClockFilesService.system(i.system);
      const [people, checkpoints, files] = await Promise.all([
        tx.list('people', { companyId: [companyId] }),
        tx.list('checkpoints', { companyId: [companyId] }),
        this.numberFiles(companyId, tx),
      ]);
      const staffNoOf = new Map(people.map((p) => [p.id, p.staffNo.trim().toUpperCase()]));
      const personOf = new Map(people.map((p) => [p.staffNo.trim().toUpperCase(), p.id]));
      const cps = new Map<string, string>();
      for (const c of checkpoints.filter((c) => !b || c.siteId === b.siteId)) cps.set(c.name.trim().toLowerCase(), c.name);
      const found = checkClockAiOutput(input, raw, {
        staffNos: new Set(staffNoOf.values()),
        aliases: clockAliases(files, system, staffNoOf),
        checkpoints: cps,
      });
      let suggested = 0;
      if (system)
        for (const m of found.matches) {
          const personId = personOf.get(m.staffNo);
          if (
            personId &&
            (await this.putNumber(
              tx,
              companyId,
              personId,
              system,
              { value: m.id, how: 'ai', checked: false, why: 'suggested by the online reader', by: user.name, byId: user.id, at },
              files,
            )) === 'saved'
          )
            suggested++;
        }
      let filled = { attendance: 0, patrol: 0 };
      if (b) {
        const done = new Set(found.read);
        const unreadLines = (b.unreadLines ?? []).filter((l) => !done.has(l.line));
        await tx.update('clockFiles', b.id, {
          stints: dedupeStints([...b.stints, ...found.stints]),
          scans: dedupeScans([...b.scans, ...found.scans]),
          unreadLines,
          unread: unreadLines.length,
          ai: { at, lines: found.read.length, matches: suggested },
        } as never);
        if (found.read.length)
          filled = await this.fillRecords(
            tx,
            b.siteId,
            companyId,
            b.month,
            people,
            checkpoints.filter((c) => c.siteId === b.siteId),
          );
      }
      await tx.audit({
        at,
        actor: user.name,
        companyId,
        action: 'clock.ai',
        entity: b ? 'clock_file' : 'company',
        entityId: b?.id ?? companyId,
        summary: `Online reader: ${found.read.length} line(s) read, ${suggested} guard number(s) suggested for a person to confirm.`,
      });
      return { linesRead: found.read.length, suggested, filled };
    });
  }

  /** The month at one site: each duty against the clockings, hours per guard, patrol by day, and the files. */
  async month(user: User, i: Record<string, unknown>) {
    const site = await this.store.get('sites', str(i.siteId, 80));
    if (!site) throw new BadRequest('Choose the site.');
    if (!(await this.svc.clockMayRead(user, site.companyId))) throw new AccessDenied('view', site.companyId);
    const month = MONTH_RE.test(str(i.month, 7)) ? str(i.month, 7) : this.lastMonth();
    const installed = await this.installed();
    const batches = (await this.batches(site.companyId, site.id)).filter((b) => b.month === month);
    const [people, shifts, ja] = await Promise.all([
      this.store.list('people', { companyId: [site.companyId] }),
      this.store.list('shifts', { companyId: [site.companyId] }),
      this.store.list('jaRecords', { companyId: [site.companyId], dataset: 'paySummary' } as never).catch(() => []),
    ]);
    const staffNoOf = new Map(people.map((p) => [p.id, p.staffNo.trim().toUpperCase()]));
    const staffPerson = new Map(people.map((p) => [p.staffNo.trim().toUpperCase(), p.id]));
    const monthShifts = shifts.filter((s) => s.siteId === site.id && s.date.slice(0, 7) === month);
    const stints = activeStints(batches);
    const { rows, extra } = clockDutyRows(monthShifts, staffNoOf, stints, this.now(), RULES.lateGraceMin.value);
    const jaOt = new Map<string, number>();
    for (const r of ja as { paySummary?: { staffNo: string; period: string; otHours: number } }[])
      if (r.paySummary?.period === month) jaOt.set(r.paySummary.staffNo.trim().toUpperCase(), r.paySummary.otHours);
    const hours = clockGuardHours(rows, extra, staffPerson, jaOt, RULES.clockFiles.value.hoursGap);
    const scans = activeScans(batches);
    const days = new Map<IsoDate, { scans: number; checkpoints: Set<string> }>();
    for (const s of scans) {
      const d = dateOf(s.at);
      const v = days.get(d) ?? { scans: 0, checkpoints: new Set<string>() };
      v.scans++;
      v.checkpoints.add(s.checkpoint);
      days.set(d, v);
    }
    const dutyDays = [
      ...new Set(monthShifts.filter((s) => s.status === 'published' && toMs(s.end) < toMs(this.now())).map((s) => s.date)),
    ].sort();
    const patrol = scans.length
      ? dutyDays.map((d) => ({ date: d, scans: days.get(d)?.scans ?? 0, checkpoints: days.get(d)?.checkpoints.size ?? 0 }))
      : [];
    const count = (s: ClockDutyState) => rows.filter((r) => r.state === s).length;
    return {
      installed,
      site: { id: site.id, name: site.name, code: site.code, companyId: site.companyId },
      month,
      files: batches
        .sort((a, b) => toMs(b.at) - toMs(a.at))
        .map((b) => ({
          id: b.id,
          source: b.source,
          fileName: b.fileName,
          by: b.by,
          at: b.at,
          stints: b.stints.filter((x) => !x.planned).length,
          ticks: b.stints.filter((x) => x.planned).length,
          scans: b.scans.length,
          unread: b.unread,
          scanKept: !!b.docIds?.length,
          cleared: !!b.cleared,
        })),
      totals: {
        duties: rows.length,
        tickedOnly: tickedOnly(batches).length,
        ok: count('ok'),
        late: count('late'),
        leftEarly: count('left_early'),
        noOut: count('no_out'),
        noRecord: count('no_record'),
        notYet: count('not_yet'),
        extra: extra.length,
      },
      duties: rows.filter((r) => r.state !== 'ok' && r.state !== 'not_yet'),
      extra: extra.slice(0, 200),
      hours,
      patrol,
      canUpload: (await this.svc.jaUploadOptions(user)).rosterSites.some((s) => s.id === site.id),
    };
  }

  /** From the due day, the uploader's sites that had duties last month but no clocking file for it. */
  async homeItems(user: User): Promise<HomeItem[]> {
    if (!(await this.installed())) return [];
    if (+this.today().slice(8, 10) < RULES.clockFiles.value.dueDay) return [];
    const sites = (await this.svc.jaUploadOptions(user)).rosterSites;
    if (!sites.length) return [];
    const m = this.lastMonth();
    const missing: string[] = [];
    const byCompany = new Map<Id, Id[]>();
    for (const s of sites) {
      const st = await this.store.get('sites', s.id);
      if (st) byCompany.set(st.companyId, [...(byCompany.get(st.companyId) ?? []), st.id]);
    }
    for (const [companyId, ids] of byCompany) {
      // Only companies whose clocking files this person may open (central HR reads staff, not guards).
      if (!(await this.svc.clockMayRead(user, companyId))) continue;
      const [shifts, batches] = await Promise.all([this.store.list('shifts', { companyId: [companyId] }), this.batches(companyId)]);
      for (const id of ids) {
        const hadDuties = shifts.some((x) => x.siteId === id && x.status === 'published' && x.date.slice(0, 7) === m);
        if (hadDuties && !batches.some((b) => b.siteId === id && b.month === m)) missing.push(sites.find((s) => s.id === id)!.name);
      }
    }
    if (!missing.length) return [];
    return [
      {
        tone: 'warn',
        tag: 'Fail kehadiran',
        title: `${missing.length} tapak belum hantar fail kehadiran ${m}`,
        detail: missing.slice(0, 3).join(', ') + (missing.length > 3 ? ` dan ${missing.length - 3} lagi` : ''),
        go: { view: 'attendance', tab: 'clockfiles' },
      },
    ];
  }
}
