/**
 * Device status, service figures and the monthly report back to Prima Home (docs/prima-home/07; Fauzan, 5 Dec 2026
 * "Proceed"). The estate office sees, without guard names, whether the guarding it pays for was delivered (J2, J3,
 * K10, D17). Build 1 sends figures the OM keys in and approves; Prima suggests them from its own records (roster, clock,
 * patrol scans, cases) and the OM decides. A figure not recorded is left out, never sent as 0, so Prima Home shows
 * Unknown. The monthly report waits for the OM's check before it is sent. The later feeds (duty coverage, patrol rounds
 * a day late, incident summaries) are built here and each is off per site until the OM switches it on.
 *
 * No message here carries a guard's name, staff number or pay: the outbox refuses those keys (01).
 */
import type { Attendance, Case, GateCheckRecord, Id, IsoDate, IsoDateTime, PatrolCheckpoint, PatrolScan, Shift } from './types';

export const FIGURE_NAMES = [
  'guards_contracted',
  'guards_present',
  'shortfall_action',
  'patrol_rounds_done',
  'patrol_rounds_missed',
  'incidents_closed',
] as const;
export type FigureName = (typeof FIGURE_NAMES)[number];
/** Figures counted per shift (D or N); the others are for the whole site. shortfall_action is text. */
export const SHIFT_FIGURES: readonly FigureName[] = ['guards_contracted', 'guards_present', 'shortfall_action'];
export const FIGURE_LABEL: Record<FigureName, string> = {
  guards_contracted: 'Guards contracted',
  guards_present: 'Guards present',
  shortfall_action: 'What was done about a shortfall',
  patrol_rounds_done: 'Patrol rounds done',
  patrol_rounds_missed: 'Patrol rounds missed',
  incidents_closed: 'Incidents closed',
};
export const FIGURE_SOURCES = ['roster', 'clock', 'JA file', 'OM count'] as const;
export type FigureSource = (typeof FIGURE_SOURCES)[number];
export type ShiftCode = 'D' | 'N';

export interface HomeFigure {
  name: FigureName;
  shift?: ShiftCode | null;
  value?: number | null;
  text?: string | null;
}

/** One approval of a day's or month's figures (write-once; a correction is a new row with a higher revision). */
export interface HomeFigures {
  id: Id;
  companyId: Id;
  siteId: Id;
  estateId: string;
  period: { kind: 'day' | 'month'; from: IsoDate; to: IsoDate };
  figures: HomeFigure[];
  source: FigureSource;
  revision: number;
  note: string;
  by: string;
  byId: Id;
  at: IsoDateTime;
}

/** The monthly security report for one site (J3): drafted on the 1st, sent only after the OM checks it. */
export interface HomeMonthlyReport {
  id: Id;
  companyId: Id;
  siteId: Id;
  estateId: string;
  /** YYYY-MM. */
  month: string;
  lines: string[];
  madeAt: IsoDateTime;
  status: 'draft' | 'sent';
  checked: { by: string; byId: Id; at: IsoDateTime; note: string } | null;
  sentAt: IsoDateTime | null;
}

/** The later feeds, per site, each off until the OM switches it on (07 "Later"). */
export interface HomeFeeds {
  dutyCoverage: boolean;
  patrolRounds: boolean;
  incidentSummary: boolean;
  /** Build 4, addition 27: the site's cameras, alarm panel and site device, online or not, every 5 minutes. */
  hardwareStatus?: boolean;
  /** Build 4, addition 30: CMS alarms at the site once a CMS operator acknowledged them (no command). */
  cmsEvents?: boolean;
}
export const NO_FEEDS: HomeFeeds = {
  dutyCoverage: false,
  patrolRounds: false,
  incidentSummary: false,
  hardwareStatus: false,
  cmsEvents: false,
};

const MYT = 8 * 3_600_000;
/** D for a shift starting 06:00 to 17:59 Malaysia time, else N. */
export function shiftCodeOf(start: IsoDateTime): ShiftCode {
  const h = new Date(Date.parse(start) + MYT).getUTCHours();
  return h >= 6 && h < 18 ? 'D' : 'N';
}

/** The input the OM sends; returns the problem in plain words, or null. Values are whole numbers 0 to 999. */
export function figuresProblem(input: {
  period?: { kind?: unknown; from?: unknown; to?: unknown };
  figures?: unknown;
  source?: unknown;
}): string | null {
  const p = input.period;
  if (!p || (p.kind !== 'day' && p.kind !== 'month')) return 'Choose a day or a month.';
  const re = /^\d{4}-\d{2}-\d{2}$/;
  if (typeof p.from !== 'string' || typeof p.to !== 'string' || !re.test(p.from) || !re.test(p.to) || p.to < p.from)
    return 'The dates are not valid.';
  if (p.kind === 'day' && p.from !== p.to) return 'A day has one date.';
  if (p.kind === 'month' && (p.from.slice(8) !== '01' || p.from.slice(0, 7) !== p.to.slice(0, 7)))
    return 'A month runs from its 1st to its last day.';
  if (!FIGURE_SOURCES.includes(input.source as FigureSource)) return 'Say where the figures come from.';
  if (!Array.isArray(input.figures) || input.figures.length === 0) return 'Enter at least one figure. Leave out what was not recorded.';
  if (input.figures.length > 40) return 'Too many figures.';
  const seen = new Set<string>();
  for (const f of input.figures as Record<string, unknown>[]) {
    if (!f || !FIGURE_NAMES.includes(f.name as FigureName)) return 'Unknown figure.';
    const name = f.name as FigureName;
    const perShift = SHIFT_FIGURES.includes(name);
    if (perShift ? f.shift !== 'D' && f.shift !== 'N' : f.shift != null)
      return `${FIGURE_LABEL[name]}: ${perShift ? 'choose the shift' : 'not per shift'}.`;
    const k = `${name}:${f.shift ?? ''}`;
    if (seen.has(k)) return `${FIGURE_LABEL[name]} is entered twice.`;
    seen.add(k);
    if (name === 'shortfall_action') {
      if (typeof f.text !== 'string' || f.text.trim().length < 3 || f.text.length > 300) return 'Say what was done about the shortfall.';
      if (f.value != null) return 'The shortfall action is words, not a number.';
    } else {
      if (typeof f.value !== 'number' || !Number.isInteger(f.value) || f.value < 0 || f.value > 999)
        return `${FIGURE_LABEL[name]} must be a whole number. Leave it out if it was not recorded.`;
      if (f.text != null) return `${FIGURE_LABEL[name]} is a number only.`;
    }
  }
  return null;
}

/** Keeps only the fields a figure carries, in a fixed order. */
export function cleanFigures(figures: HomeFigure[]): HomeFigure[] {
  return figures.map((f) => ({
    name: f.name,
    ...(SHIFT_FIGURES.includes(f.name) ? { shift: f.shift } : {}),
    ...(f.name === 'shortfall_action' ? { text: String(f.text).trim() } : { value: f.value }),
  }));
}

const dateOfMyt = (iso: IsoDateTime) => new Date(Date.parse(iso) + MYT).toISOString().slice(0, 10);

/**
 * Prima's suggestion for one site and period, from its own records only. A figure Prima has nothing for is left out
 * (Unknown), never 0: no published shift means no contracted figure; no checkpoints means no patrol figure.
 */
export function suggestFigures(
  period: { from: IsoDate; to: IsoDate },
  data: { shifts: Shift[]; attendance: Attendance[]; checkpoints: PatrolCheckpoint[]; scans: PatrolScan[]; cases: Case[] },
): { figures: HomeFigure[]; notes: string[] } {
  const inP = (d: IsoDate) => d >= period.from && d <= period.to;
  const figures: HomeFigure[] = [];
  const notes: string[] = [];
  const shifts = data.shifts.filter((s) => s.status === 'published' && inP(s.date));
  const present = new Set(data.attendance.filter((a) => a.clockIn && a.shiftId).map((a) => a.shiftId as Id));
  for (const code of ['D', 'N'] as const) {
    const mine = shifts.filter((s) => shiftCodeOf(s.start) === code);
    if (!mine.length) continue;
    figures.push({ name: 'guards_contracted', shift: code, value: mine.length });
    figures.push({ name: 'guards_present', shift: code, value: mine.filter((s) => present.has(s.id)).length });
  }
  if (!shifts.length) notes.push('No published roster: guards contracted and present are left for you.');
  if (data.checkpoints.length) {
    // A round is one tap of every checkpoint: the day's rounds are the fewest taps of any one checkpoint.
    const days = new Map<IsoDate, Map<Id, number>>();
    for (const s of data.scans) {
      const d = dateOfMyt(s.at);
      if (!inP(d)) continue;
      const m = days.get(d) ?? new Map<Id, number>();
      m.set(s.checkpointId, (m.get(s.checkpointId) ?? 0) + 1);
      days.set(d, m);
    }
    let rounds = 0;
    for (const m of days.values()) rounds += Math.min(...data.checkpoints.map((c) => m.get(c.id) ?? 0));
    figures.push({ name: 'patrol_rounds_done', value: rounds });
    notes.push(
      'Patrol rounds done counts full rounds (every checkpoint tapped). Rounds missed depend on the site plan: enter them yourself.',
    );
  } else notes.push('No patrol checkpoints at this site: patrol rounds are left for you.');
  const closed = data.cases.filter(
    (c) => (c.status === 'resolved' || c.status === 'closed') && c.events.length && inP(dateOfMyt(c.events[c.events.length - 1].at)),
  );
  figures.push({ name: 'incidents_closed', value: closed.length });
  return { figures, notes };
}

/** The coverage of one day for duty.coverage: per shift contracted, present and late; no names. */
export function dutyCoverage(date: IsoDate, shifts: Shift[], attendance: Attendance[]) {
  const out: { shift: ShiftCode; contracted: number; present: number; late: number }[] = [];
  const mine = shifts.filter((s) => s.status === 'published' && s.date === date);
  for (const code of ['D', 'N'] as const) {
    const these = mine.filter((s) => shiftCodeOf(s.start) === code);
    if (!these.length) continue;
    const ids = new Set(these.map((s) => s.id));
    const att = attendance.filter((a) => a.shiftId && ids.has(a.shiftId) && a.clockIn);
    out.push({
      shift: code,
      contracted: these.length,
      present: new Set(att.map((a) => a.shiftId)).size,
      late: att.filter((a) => a.flags.includes('LATE')).length,
    });
  }
  return out;
}

/** patrol.rounds for one day: full rounds per checkpoint area, counts only (D17: never times, never live). */
export function patrolRoundsByArea(date: IsoDate, checkpoints: PatrolCheckpoint[], scans: PatrolScan[]) {
  const counts = new Map<Id, number>();
  for (const s of scans) if (dateOfMyt(s.at) === date) counts.set(s.checkpointId, (counts.get(s.checkpointId) ?? 0) + 1);
  // D17: never by checkpoint. Checkpoints carry no area, so the whole site is one area: complete rounds are the fewest
  // scans at any checkpoint that day.
  if (!checkpoints.length) return [];
  return [{ area: 'Whole site', rounds: Math.min(...checkpoints.map((c) => counts.get(c.id) ?? 0)), checkpoints: checkpoints.length }];
}

/** The draft lines of a monthly report: security matters only, no guard names. */
export function monthlyLines(
  month: string,
  data: {
    figures: HomeFigures[];
    checks: GateCheckRecord[];
    cases: Case[];
    panics: { times: { received: string; arrived: string | null }; outcome: string | null; test: boolean }[];
  },
): string[] {
  const lines: string[] = [];
  // The latest approval of each day.
  const days = new Map<IsoDate, HomeFigures>();
  for (const f of data.figures.filter((x) => x.period.kind === 'day' && x.period.from.startsWith(month))) {
    const cur = days.get(f.period.from);
    if (!cur || cur.revision < f.revision) days.set(f.period.from, f);
  }
  const ndays = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  lines.push(
    `Daily figures checked by the OM for ${days.size} of ${ndays} days${days.size < ndays ? '; the other days show as Unknown' : ''}.`,
  );
  let short = 0;
  const actions: string[] = [];
  for (const [d, f] of [...days].sort()) {
    for (const code of ['D', 'N'] as const) {
      const c = f.figures.find((x) => x.name === 'guards_contracted' && x.shift === code)?.value;
      const p = f.figures.find((x) => x.name === 'guards_present' && x.shift === code)?.value;
      if (c != null && p != null && p < c) {
        short++;
        const a = f.figures.find((x) => x.name === 'shortfall_action' && x.shift === code)?.text;
        actions.push(`${d} ${code}: ${p} of ${c} present${a ? `; ${a}` : '; no action recorded'}`);
      }
    }
  }
  lines.push(short ? `Shifts short of guards: ${short}.` : 'No shift recorded short of guards.');
  lines.push(...actions.slice(0, 15));
  const sum = (n: FigureName) => [...days.values()].reduce((t, f) => t + (f.figures.find((x) => x.name === n)?.value ?? 0), 0);
  const has = (n: FigureName) => [...days.values()].some((f) => f.figures.some((x) => x.name === n && x.value != null));
  if (has('patrol_rounds_done'))
    lines.push(
      `Patrol rounds done: ${sum('patrol_rounds_done')}${has('patrol_rounds_missed') ? `; missed: ${sum('patrol_rounds_missed')}` : ''}.`,
    );
  const closed = data.cases.filter(
    (c) =>
      (c.status === 'resolved' || c.status === 'closed') &&
      c.events.length &&
      dateOfMyt(c.events[c.events.length - 1].at).startsWith(month),
  );
  const bySev = ['P1', 'P2', 'P3', 'P4'].map((s) => [s, closed.filter((c) => c.severity === s).length] as const).filter(([, n]) => n > 0);
  lines.push(
    closed.length ? `Incidents closed: ${closed.length} (${bySev.map(([s, n]) => `${s} ${n}`).join(', ')}).` : 'No incidents closed.',
  );
  const real = data.panics.filter((p) => !p.test);
  if (real.length) {
    const arrive = real.filter((p) => p.times.arrived).map((p) => (Date.parse(p.times.arrived!) - Date.parse(p.times.received)) / 60_000);
    const avg = arrive.length ? Math.round((arrive.reduce((a, b) => a + b, 0) / arrive.length) * 10) / 10 : null;
    lines.push(
      `Resident panics: ${real.length} (${real.filter((p) => p.outcome === 'real').length} real, ${real.filter((p) => p.outcome === 'false').length} false)${avg != null ? `; average ${avg} minutes to arrive` : ''}.`,
    );
  } else lines.push('No resident panics.');
  const spots = data.checks.filter((c) => c.kind === 'spot');
  const dayChecks = data.checks.filter((c) => c.kind === 'day');
  if (spots.length) {
    const rows = spots.flatMap((s) => s.sample);
    const bad = rows.filter((r) => !r.photoOk || !r.idOk || !r.answerOk || !r.timeOutOk).length;
    lines.push(`Gate spot checks: ${spots.length} weeks, ${rows.length} entries sampled, ${bad} with a problem.`);
  } else lines.push('No gate spot checks recorded.');
  lines.push(`Daily gate checks: ${dayChecks.length} days.`);
  return lines.map((l) => l.slice(0, 500)).slice(0, 50);
}
