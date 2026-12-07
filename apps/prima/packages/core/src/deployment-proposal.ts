// Deployment proposal (Fauzan, 30 Nov 2026, after Shahirah's OPS 6 test; rule DEPLOY-PROPOSAL). From the client's posts,
// shifts and terms, Prima works out the guards on duty, the relief guards and the month's price, and ticks each client
// term and our legal limits, so the OM can structure the deployment and show the client that the guards meet the
// parameters. A planning aid only: nothing is saved and no roster changes.
// Site parameters (Fauzan, 1 Dec 2026; rule DEPLOY-SIZING): each post can carry the premise's own numbers (vehicles and
// visitors in the busiest hour, cameras, patrol route and how often a round is due, two-person posts); Prima works out
// the guards each post needs and shows the client how, so the guard number is realistic.
import { RULES } from './rules';
import { BadRequest } from './service';
import { GUARD_MONTH_DAYS, guardShiftHours } from './security-plan';

/**
 * One post and the premise's own parameters for it (Fauzan, 1 Dec 2026; rule DEPLOY-SIZING). Every parameter is
 * optional: with none, the OM's number stands. With some, Prima works out how many guards the post needs on a shift,
 * shows the client how, and flags a number below it.
 */
export interface DeploymentPost {
  name: string;
  /** The guards the client asks for (or the OM plans) on each shift; null takes Prima's number. */
  guardsPerShift: number | null;
  /** Busiest hour at a vehicle gate: vehicles in and out. */
  vehiclesPerHour?: number | null;
  /** Busiest hour at a lobby or pedestrian gate: visitors to check and register. */
  visitorsPerHour?: number | null;
  /** Cameras the post watches live (guard house or control room). */
  cameras?: number | null;
  /** Patrol route length in metres, tour points on it, and a round due every N minutes. */
  patrolMetres?: number | null;
  patrolPoints?: number | null;
  patrolEveryMin?: number | null;
  /** The client or the risk asks for two guards together at this post (cash, armed, high-risk). */
  twoPerson?: boolean;
  /** The shifts the post runs, by shift name; empty runs every shift (allocate posts, Fauzan, 1 Dec 2026). */
  shifts?: string[];
}

export interface PostSizing {
  post: string;
  /** Guards the parameters need on a shift; null when no parameter was given. */
  needed: number | null;
  /** Guards planned on a shift: the asked number, or Prima's when none was asked. */
  planned: number;
  /** How the number was reached, one line per duty, in words the client can read. */
  reasons: string[];
}

export interface DeploymentInput {
  title: string;
  clientName: string;
  posts: DeploymentPost[];
  shifts: { name: string; start: string; end: string }[];
  /** Days a week the premise needs guards (7 for round the clock, 5 or 6 for office premises). */
  daysPerWeek: number;
  /** Client's price per guard-hour (KHS); null leaves the price out. */
  ratePerGuardHour: number | null;
  /** Our own cost of one guard a month (pay, statutory, uniform), to show the margin; null leaves it out. */
  costPerGuardMonth: number | null;
  /** Guard tour points the client asks for, and the points at the premise; null when not asked or not known. */
  minCheckpoints: number | null;
  siteCheckpoints: number | null;
  /** Officer visit every N days the client asks for; null when not asked. */
  officerVisitDays: number | null;
  /** Daily report to the premise administrator by HH:MM; null when not asked. */
  dailyReportBy: string | null;
  /** Hours of the day the client needs covered (24 for round the clock); null when not asked. */
  coverHoursPerDay: number | null;
  /** The premise survey (Fauzan, 1 Dec 2026); null when not done. */
  survey: PremiseSurvey | null;
  /**
   * The site's own limits, set by the OM (Fauzan, 2 Dec 2026: "let om can set accordingly. As some site have different
   * requirement"). Empty keeps the rule DEPLOY-PROPOSAL value; a limit may be stricter than the law, never looser.
   */
  limits?: Partial<DeployLimits> | null;
}

export interface DeployLimits {
  restDaysPerWeek: number;
  leaveReliefPct: number;
  normalHoursPerWeek: number;
  normalHoursPerDay: number;
  maxShiftHours: number;
  maxOtHoursMonth: number;
}

/** The limits a proposal uses: the OM's for this site where set, else the rule's. */
export function deployLimits(input: Pick<DeploymentInput, 'limits'>): DeployLimits {
  const R = RULES.deployProposal.value;
  const l = input.limits ?? {};
  return {
    restDaysPerWeek: l.restDaysPerWeek ?? R.restDaysPerWeek,
    leaveReliefPct: l.leaveReliefPct ?? R.leaveReliefPct,
    normalHoursPerWeek: l.normalHoursPerWeek ?? R.normalHoursPerWeek,
    normalHoursPerDay: l.normalHoursPerDay ?? R.normalHoursPerDay,
    maxShiftHours: l.maxShiftHours ?? R.maxShiftHours,
    maxOtHoursMonth: l.maxOtHoursMonth ?? R.maxOtHoursMonth,
  };
}

function checkLimits(v: unknown): Partial<DeployLimits> | null {
  if (v == null) return null;
  const t = (v ?? {}) as Record<string, unknown>;
  // The law sets the outer bound (Employment Act 1955): at least 1 rest day, 45 normal hours a week and 8 a day, 12 hours
  // a day, 104 overtime hours a month. A site may ask for less, never more.
  const out: Partial<DeployLimits> = {};
  const set = <K extends keyof DeployLimits>(k: K, what: string, min: number, max: number, int = true) => {
    const n = num(t[k], what, min, max, int);
    if (n !== null) out[k] = n;
  };
  set('restDaysPerWeek', 'Rest days a week (the law gives at least 1)', 1, 3);
  set('leaveReliefPct', 'Relief for leave and MC (%)', 0, 50);
  set('normalHoursPerWeek', 'Normal hours a week (the law allows at most 45)', 20, 45);
  set('normalHoursPerDay', 'Normal hours a day (the law allows at most 8)', 4, 8);
  set('maxShiftHours', 'Longest shift (the law allows at most 12 hours)', 4, 12);
  set('maxOtHoursMonth', 'Overtime a month (the law allows at most 104 hours)', 0, 104);
  return Object.keys(out).length ? out : null;
}

export const PREMISE_TYPES = [
  'office',
  'factory',
  'warehouse',
  'residential',
  'hospital',
  'school',
  'government',
  'retail',
  'construction',
  'other',
] as const;
export type PremiseType = (typeof PREMISE_TYPES)[number];
export const PREMISE_RISKS = ['low', 'medium', 'high'] as const;
export type PremiseRisk = (typeof PREMISE_RISKS)[number];

/** What the OM finds at the site survey: which posts the premise needs, and the busiest-hour numbers that size them. */
export interface PremiseSurvey {
  premiseType: PremiseType;
  risk: PremiseRisk;
  vehicleGates24h: number;
  vehicleGatesDay: number;
  /** Vehicles in and out in the busiest hour, all vehicle gates together. */
  vehiclesPerHour: number;
  pedestrianGates: number;
  /** Visitors in the busiest hour, all pedestrian gates together. */
  visitorsPerHour: number;
  /** Lobbies or counters the client wants manned on day shifts. */
  lobbies: number;
  /** Cameras watched live in a control room (0: no control room). */
  cameras: number;
  /** The patrol: route length, tour points on it, and a round due every N minutes. */
  patrolMetres: number;
  tourPoints: number;
  roundEveryMin: number | null;
}

/** A post the survey calls for: the post with its parameters, when it runs and why the premise needs it. */
export type RecommendedPost = { post: DeploymentPost & { shifts: string[] }; when: 'all' | 'day'; why: string; needed: number };

export interface SurveyResult {
  posts: RecommendedPost[];
  /** Guards the premise needs on each shift, and what the plan gives. */
  perShift: { shift: string; needed: number; planned: number }[];
  short: boolean;
}

export type DeploymentTick = { term: string; ok: boolean | null; detail: string; kind: 'client' | 'law' };

export interface DeploymentProposal {
  input: DeploymentInput;
  rows: { post: string; shift: string; start: string; end: string; hours: number; guards: number }[];
  onDutyPerDay: number;
  guardHoursPerDay: number;
  guardHoursPerMonth: number;
  workDaysPerGuardWeek: number;
  headcount: number;
  relief: number;
  otHoursPerGuardMonth: number;
  coveredHoursPerDay: number;
  officerVisitsPerMonth: number | null;
  monthlyPrice: number | null;
  monthlyCost: number | null;
  margin: number | null;
  ticks: DeploymentTick[];
  survey: SurveyResult | null;
  /** Per post: guards the premise's parameters need, guards planned, and the working-out (rule DEPLOY-SIZING). */
  sizing: PostSizing[];
  /** The limits used: the OM's for this site where set, else the rule's. */
  limits: DeployLimits;
  siteLimits: boolean;
  rule: string;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const round2 = (n: number) => Math.round(n * 100) / 100;
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
function num(v: unknown, what: string, min: number, max: number, int = true): number | null {
  if (v == null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max || (int && !Number.isInteger(n))) throw new BadRequest(`${what}: ${min} to ${max}.`);
  return int ? n : round2(n);
}

/** Checks what the OM typed; throws plain words. */
export function checkDeploymentInput(v: unknown): DeploymentInput {
  const t = (v ?? {}) as Record<string, unknown>;
  if (!Array.isArray(t.posts) || t.posts.length < 1 || t.posts.length > 30) throw new BadRequest('Give 1 to 30 posts.');
  const posts: DeploymentPost[] = t.posts.map((x, i) => {
    const y = (x ?? {}) as Record<string, unknown>;
    const n = `Post ${i + 1}`;
    const post: DeploymentPost = {
      name: str(y.name, 60) || n,
      guardsPerShift: num(y.guardsPerShift, `${n} guards on each shift`, 1, 50),
      vehiclesPerHour: num(y.vehiclesPerHour, `${n} vehicles in the busiest hour`, 0, 5000),
      visitorsPerHour: num(y.visitorsPerHour, `${n} visitors in the busiest hour`, 0, 5000),
      cameras: num(y.cameras, `${n} cameras watched`, 0, 1000),
      patrolMetres: num(y.patrolMetres, `${n} patrol route (metres)`, 0, 50000),
      patrolPoints: num(y.patrolPoints, `${n} tour points on the route`, 0, 200),
      patrolEveryMin: num(y.patrolEveryMin, `${n} a round every (minutes)`, 10, 1440),
      twoPerson: y.twoPerson === true,
      shifts: Array.isArray(y.shifts) ? [...new Set(y.shifts.map((z) => str(z, 40)).filter(Boolean))] : [],
    };
    const patrolGiven = !!(post.patrolMetres || post.patrolPoints);
    if (patrolGiven && !post.patrolEveryMin) throw new BadRequest(`${n}: say how often a patrol round is due (minutes).`);
    if (post.guardsPerShift == null && !hasParameters(post))
      throw new BadRequest(`${n}: give the guards on each shift, or the post's parameters for Prima to work them out.`);
    return post;
  });
  if (!Array.isArray(t.shifts) || t.shifts.length < 1 || t.shifts.length > 4) throw new BadRequest('Give 1 to 4 shifts.');
  const shifts = t.shifts.map((x, i) => {
    const y = (x ?? {}) as Record<string, unknown>;
    const start = String(y.start ?? '');
    const end = String(y.end ?? '');
    if (!HHMM.test(start) || !HHMM.test(end) || start === end) throw new BadRequest(`Shift ${i + 1}: start and end as HH:MM.`);
    return { name: str(y.name, 40) || `Shift ${i + 1}`, start, end };
  });
  if (new Set(shifts.map((x) => x.name.toLowerCase())).size !== shifts.length) throw new BadRequest('Give each shift its own name.');
  for (const p of posts)
    for (const n of p.shifts ?? []) if (!shifts.some((x) => x.name === n)) throw new BadRequest(`${p.name}: no shift named ${n}.`);
  const daysPerWeek = num(t.daysPerWeek ?? 7, 'Days a week', 1, 7)!;
  const dailyReportBy = t.dailyReportBy == null || t.dailyReportBy === '' ? null : String(t.dailyReportBy);
  if (dailyReportBy !== null && !HHMM.test(dailyReportBy)) throw new BadRequest('Daily report time as HH:MM.');
  return {
    title: str(t.title, 120) || 'Guard deployment proposal',
    clientName: str(t.clientName, 120),
    posts,
    shifts,
    daysPerWeek,
    ratePerGuardHour: num(t.ratePerGuardHour, 'Rate per guard-hour (RM)', 0.01, 500, false),
    costPerGuardMonth: num(t.costPerGuardMonth, 'Cost of one guard a month (RM)', 1, 50000, false),
    minCheckpoints: num(t.minCheckpoints, 'Guard tour points asked', 0, 100),
    siteCheckpoints: num(t.siteCheckpoints, 'Guard tour points at the premise', 0, 100),
    officerVisitDays: num(t.officerVisitDays, 'Officer visit every (days)', 1, 90),
    dailyReportBy,
    coverHoursPerDay: num(t.coverHoursPerDay, 'Hours a day to cover', 1, 24),
    survey: t.survey == null ? null : checkSurvey(t.survey),
    limits: checkLimits(t.limits),
  };
}

function checkSurvey(v: unknown): PremiseSurvey {
  const t = (v ?? {}) as Record<string, unknown>;
  const n = (x: unknown, what: string, max: number) => num(x ?? 0, what, 0, max) ?? 0;
  const s: PremiseSurvey = {
    premiseType: PREMISE_TYPES.find((x) => x === t.premiseType) ?? 'other',
    risk: PREMISE_RISKS.find((x) => x === t.risk) ?? 'medium',
    vehicleGates24h: n(t.vehicleGates24h, 'Vehicle gates open 24 hours', 20),
    vehicleGatesDay: n(t.vehicleGatesDay, 'Vehicle gates open by day', 20),
    vehiclesPerHour: n(t.vehiclesPerHour, 'Vehicles in the busiest hour', 5000),
    pedestrianGates: n(t.pedestrianGates, 'Pedestrian gates', 20),
    visitorsPerHour: n(t.visitorsPerHour, 'Visitors in the busiest hour', 5000),
    lobbies: n(t.lobbies, 'Lobbies or counters', 30),
    cameras: n(t.cameras, 'Cameras watched live', 1000),
    patrolMetres: n(t.patrolMetres, 'Patrol route (metres)', 50000),
    tourPoints: n(t.tourPoints, 'Tour points on the route', 200),
    roundEveryMin:
      t.roundEveryMin == null || t.roundEveryMin === '' || t.roundEveryMin === 0
        ? null
        : num(t.roundEveryMin, 'A round every (minutes)', 10, 1440),
  };
  if ((s.patrolMetres || s.tourPoints) && !s.roundEveryMin)
    throw new BadRequest('Premise survey: say how often a patrol round is due (minutes).');
  if (
    s.vehicleGates24h + s.vehicleGatesDay + s.pedestrianGates + s.lobbies + s.cameras + s.patrolMetres + s.tourPoints === 0 &&
    !s.visitorsPerHour
  )
    throw new BadRequest('Premise survey: give at least one gate, lobby, camera or patrol route.');
  return s;
}

/** A shift counts as a day shift when it starts between 05:00 and 13:59; with none, day posts run on every shift. */
const isDayShift = (start: string) => mins(start) >= 5 * 60 && mins(start) < 14 * 60;
const dayShiftNames = (shifts: DeploymentInput['shifts']) => {
  const day = shifts.filter((x) => isDayShift(x.start)).map((x) => x.name);
  return day.length && day.length < shifts.length ? day : [];
};

/**
 * The posts the premise needs (Fauzan, 1 Dec 2026): the survey decides which posts exist and gives each its own
 * busiest-hour numbers; sizePost then works out each post's guards, so the client sees a realistic number and why.
 */
export function recommendPosts(sv: PremiseSurvey, shifts: DeploymentInput['shifts']): RecommendedPost[] {
  const S = RULES.deploySizing.value;
  const day = dayShiftNames(shifts);
  const high = sv.risk === 'high';
  const out: Omit<RecommendedPost, 'needed'>[] = [];
  const add = (name: string, when: 'all' | 'day', why: string, params: Partial<DeploymentPost>) =>
    out.push({ post: { name, guardsPerShift: null, ...params, shifts: when === 'day' ? day : [] }, when, why });
  const gates = sv.vehicleGates24h + sv.vehicleGatesDay;
  const perGate = gates ? Math.ceil(sv.vehiclesPerHour / gates) : 0;
  for (let g = 0; g < sv.vehicleGates24h; g++) {
    const main = g === 0;
    add(
      main ? 'Main vehicle gate' : `Vehicle gate ${g + 1}`,
      'all',
      `Open 24 hours: every vehicle checked in and out${perGate ? ` (about ${perGate} in the busiest hour)` : ''}.${main && high ? ' High-risk premise: two guards together.' : ''}`,
      {
        vehiclesPerHour: perGate || null,
        twoPerson: main && high,
        guardsPerShift: perGate ? null : 1,
      },
    );
  }
  for (let g = 0; g < sv.vehicleGatesDay; g++)
    add(
      `Day vehicle gate ${g + 1}`,
      'day',
      `Open on day shifts only${perGate ? ` (about ${perGate} vehicles in the busiest hour)` : ''}.`,
      { vehiclesPerHour: perGate || null, guardsPerShift: perGate ? null : 1 },
    );
  const perPed = sv.pedestrianGates ? Math.ceil(sv.visitorsPerHour / sv.pedestrianGates) : 0;
  for (let g = 0; g < sv.pedestrianGates; g++)
    add(`Pedestrian gate ${g + 1}`, 'day', `Visitor checks and passes${perPed ? ` (about ${perPed} visitors in the busiest hour)` : ''}.`, {
      visitorsPerHour: perPed || null,
      guardsPerShift: perPed ? null : 1,
    });
  if (!sv.pedestrianGates && sv.visitorsPerHour)
    add('Visitor counter', 'day', `${sv.visitorsPerHour} visitors in the busiest hour to check and register.`, {
      visitorsPerHour: sv.visitorsPerHour,
    });
  if (sv.lobbies)
    add(
      sv.lobbies === 1 ? 'Lobby' : 'Lobbies',
      'day',
      `${sv.lobbies} lobb${sv.lobbies === 1 ? 'y' : 'ies'} or counter${sv.lobbies === 1 ? '' : 's'} the client wants manned.`,
      { guardsPerShift: sv.lobbies },
    );
  if (sv.cameras)
    add('Control room', 'all', `${sv.cameras} cameras watched live every shift; the watcher stays at the screens.`, {
      cameras: sv.cameras,
    });
  if ((sv.patrolMetres || sv.tourPoints) && sv.roundEveryMin)
    add(
      'Roving patrol',
      'all',
      `Rounds of ${sv.patrolMetres ? `${sv.patrolMetres} m` : 'the premise'}${sv.tourPoints ? ` with ${sv.tourPoints} tour points` : ''}, one due every ${sv.roundEveryMin} minutes; post guards stay at their posts.${high ? ' High-risk premise: patrols go in pairs.' : ''}`,
      {
        patrolMetres: sv.patrolMetres || null,
        patrolPoints: sv.tourPoints || null,
        patrolEveryMin: sv.roundEveryMin,
        twoPerson: high,
      },
    );
  const sized: RecommendedPost[] = out.map((x) => ({ ...x, needed: sizePost(x.post).needed ?? x.post.guardsPerShift ?? 1 }));
  const most = Math.max(0, ...shifts.map((x) => sized.filter((r) => runsOn(r.post, x.name)).reduce((n, r) => n + r.needed, 0)));
  if (most >= S.supervisorFromOnDuty)
    sized.push({
      post: { name: 'Shift supervisor', guardsPerShift: 1, shifts: [] },
      when: 'all',
      why: `${most} guards on duty: a supervisor each shift from ${S.supervisorFromOnDuty} guards.`,
      needed: 1,
    });
  return sized;
}

const runsOn = (p: DeploymentPost, shift: string) => !p.shifts?.length || p.shifts.includes(shift);

/** Minutes of the day covered by the shifts (a shift past midnight wraps), and whether any shifts overlap. */
function coverage(shifts: DeploymentInput['shifts']) {
  const day = new Array<number>(1440).fill(0);
  for (const s of shifts) {
    const a = mins(s.start);
    const len = guardShiftHours(s.start, s.end) * 60;
    for (let m = 0; m < len; m++) day[(a + m) % 1440]++;
  }
  return { covered: day.filter((n) => n > 0).length, overlap: day.some((n) => n > 1) };
}

function hasParameters(p: DeploymentPost): boolean {
  return !!(p.vehiclesPerHour || p.visitorsPerHour || p.cameras || p.patrolMetres || p.patrolPoints || p.twoPerson);
}

/** Guards one post needs on a shift from its parameters, with the working-out (rule DEPLOY-SIZING). */
export function sizePost(p: DeploymentPost): PostSizing {
  const S = RULES.deploySizing.value;
  const reasons: string[] = [];
  let needed = 0;
  if (p.vehiclesPerHour) {
    const g = Math.ceil(p.vehiclesPerHour / S.vehiclesPerGuardHour);
    needed += g;
    reasons.push(
      `Vehicle checks: ${p.vehiclesPerHour} vehicles in the busiest hour, one guard checks about ${S.vehiclesPerGuardHour} an hour: ${g} guard${g === 1 ? '' : 's'}.`,
    );
  }
  if (p.visitorsPerHour) {
    const g = Math.ceil(p.visitorsPerHour / S.visitorsPerGuardHour);
    needed += g;
    reasons.push(
      `Visitors: ${p.visitorsPerHour} in the busiest hour, one guard checks and registers about ${S.visitorsPerGuardHour} an hour: ${g} guard${g === 1 ? '' : 's'}.`,
    );
  }
  if (p.cameras) {
    const g = Math.ceil(p.cameras / S.camerasPerGuard);
    needed += g;
    reasons.push(`CCTV: ${p.cameras} cameras watched live, one guard watches about ${S.camerasPerGuard}: ${g} guard${g === 1 ? '' : 's'}.`);
  }
  if ((p.patrolMetres || p.patrolPoints) && p.patrolEveryMin) {
    const roundMin = Math.ceil((p.patrolMetres ?? 0) / S.walkMetresPerMin + (p.patrolPoints ?? 0) * S.minutesPerPoint);
    const g = Math.max(1, Math.ceil(roundMin / p.patrolEveryMin));
    needed += g;
    reasons.push(
      `Patrol: a ${p.patrolMetres ?? 0} m route${p.patrolPoints ? ` with ${p.patrolPoints} tour points` : ''} takes about ${roundMin} minutes a round; a round is due every ${p.patrolEveryMin} minutes: ${g} patrolling guard${g === 1 ? '' : 's'}, apart from the guards who stay at the post.`,
    );
  }
  if (p.twoPerson && needed < 2) {
    reasons.push(`Two-person post: two guards are together at all times.`);
    needed = 2;
  }
  if (!reasons.length) return { post: p.name, needed: null, planned: p.guardsPerShift ?? 1, reasons: [] };
  needed = Math.max(1, needed);
  return { post: p.name, needed, planned: p.guardsPerShift ?? needed, reasons };
}

/** Whether a shift runs into the night hours of rule DEPLOY-SIZING. */
function runsAtNight(s: { start: string; end: string }): boolean {
  const S = RULES.deploySizing.value;
  const a = mins(s.start);
  const len = guardShiftHours(s.start, s.end) * 60;
  const from = mins(S.nightFrom);
  const to = mins(S.nightTo);
  for (let m = 0; m < len; m += 15) {
    const t = (a + m) % 1440;
    if (from > to ? t >= from || t < to : t >= from && t < to) return true;
  }
  return false;
}

/** Works the proposal out. Pure: the same input always gives the same proposal. */
export function deploymentProposal(raw: unknown): DeploymentProposal {
  const input = checkDeploymentInput(raw);
  const R = deployLimits(input);
  const S = RULES.deploySizing.value;
  const sizing = input.posts.map(sizePost);
  const rows = input.posts.flatMap((p, i) =>
    input.shifts
      .filter((s) => runsOn(p, s.name))
      .map((s) => ({
        post: p.name,
        shift: s.name,
        start: s.start,
        end: s.end,
        hours: guardShiftHours(s.start, s.end),
        guards: sizing[i].planned,
      })),
  );
  const onDutyPerDay = rows.reduce((n, r) => n + r.guards, 0);
  const guardHoursPerDay = rows.reduce((n, r) => n + r.guards * r.hours, 0);
  const daysPerMonth = (GUARD_MONTH_DAYS * input.daysPerWeek) / 7;
  const guardHoursPerMonth = round2(guardHoursPerDay * daysPerMonth);
  // Each guard works one shift a day and takes the rest days the law gives; relief covers rest days, leave and MC.
  const workDaysPerGuardWeek = Math.min(input.daysPerWeek, 7 - R.restDaysPerWeek);
  const slotsPerWeek = onDutyPerDay * input.daysPerWeek;
  const headcount = Math.max(onDutyPerDay, Math.ceil((slotsPerWeek / workDaysPerGuardWeek) * (1 + R.leaveReliefPct / 100)));
  const relief = headcount - onDutyPerDay;
  const longest = Math.max(...input.shifts.map((s) => guardShiftHours(s.start, s.end)));
  const weeklyHours = longest * workDaysPerGuardWeek;
  const dailyOt = Math.max(0, longest - R.normalHoursPerDay) * workDaysPerGuardWeek;
  const weeklyOt = Math.max(dailyOt, weeklyHours - R.normalHoursPerWeek);
  const otHoursPerGuardMonth = round2((weeklyOt * 52) / 12);
  const cov = coverage(input.shifts);
  const coveredHoursPerDay = round2(cov.covered / 60);
  const officerVisitsPerMonth = input.officerVisitDays ? Math.ceil(GUARD_MONTH_DAYS / input.officerVisitDays) : null;
  const monthlyPrice = input.ratePerGuardHour == null ? null : round2(input.ratePerGuardHour * guardHoursPerMonth);
  const monthlyCost = input.costPerGuardMonth == null ? null : round2(input.costPerGuardMonth * headcount);
  const margin = monthlyPrice != null && monthlyCost != null ? round2(monthlyPrice - monthlyCost) : null;

  const ticks: DeploymentTick[] = [];
  let survey: SurveyResult | null = null;
  if (input.survey) {
    const posts = recommendPosts(input.survey, input.shifts);
    const perShift = input.shifts.map((x) => ({
      shift: x.name,
      needed: posts.filter((r) => runsOn(r.post, x.name)).reduce((n, r) => n + r.needed, 0),
      planned: rows.filter((r) => r.shift === x.name).reduce((n, r) => n + r.guards, 0),
    }));
    survey = { posts, perShift, short: perShift.some((x) => x.planned < x.needed) };
    const gaps = perShift.filter((x) => x.planned < x.needed);
    ticks.push({
      term: 'Guards meet the premise survey',
      ok: !survey.short,
      detail: survey.short
        ? `Short on ${gaps.map((x) => `${x.shift} (${x.planned} planned, ${x.needed} needed)`).join(', ')}: see why each post is needed.`
        : `Each shift has at least the guards the premise needs (${perShift.map((x) => `${x.shift} ${x.planned} of ${x.needed}`).join(', ')}).`,
      kind: 'client',
    });
  }
  const daysWord = `${input.daysPerWeek} day${input.daysPerWeek === 1 ? '' : 's'} a week, with relief for rest days, leave and MC.`;
  for (const [i, z] of sizing.entries()) {
    const on = input.posts[i].shifts?.length ? input.posts[i].shifts! : null;
    const every = on
      ? `Planned on ${on.join(' and ')}, ${daysWord}`
      : `Planned on all ${input.shifts.length} shift${input.shifts.length === 1 ? '' : 's'}, ${daysWord}`;
    const term = `${z.post}: ${z.planned} guard${z.planned === 1 ? '' : 's'} on ${on ? on.join(' and ') : 'every shift'}`;
    if (z.needed == null) ticks.push({ term, ok: true, detail: every, kind: 'client' });
    else if (z.planned >= z.needed) ticks.push({ term, ok: true, detail: `The post's duties need ${z.needed}. ${every}`, kind: 'client' });
    else
      ticks.push({
        term,
        ok: false,
        detail: `The post's duties need ${z.needed} guard${z.needed === 1 ? '' : 's'} on a shift, ${z.needed - z.planned} more than asked: with ${z.planned}, some duties are left undone in the busiest hour or rounds run late.`,
        kind: 'client',
      });
  }
  const lone = input.shifts
    .filter(runsAtNight)
    .map((x) => ({ shift: x.name, on: rows.filter((r) => r.shift === x.name).reduce((n, r) => n + r.guards, 0) }))
    .filter((x) => x.on < S.minOnSiteAtNight);
  if (lone.length)
    ticks.push({
      term: `At least ${S.minOnSiteAtNight} guards on the premise at night`,
      ok: false,
      detail: `Only ${lone.map((x) => `${x.on} on the ${x.shift} shift`).join(' and ')}: a lone guard at night cannot patrol, take a break or call for help safely. Add a guard or agree an officer check.`,
      kind: 'client',
    });
  if (input.coverHoursPerDay != null)
    ticks.push({
      term: `Cover ${input.coverHoursPerDay} hours a day`,
      ok: coveredHoursPerDay >= input.coverHoursPerDay,
      detail: `The shifts cover ${coveredHoursPerDay} hours a day${cov.overlap ? ' (some shifts overlap)' : ''}.`,
      kind: 'client',
    });
  else if (cov.overlap)
    ticks.push({ term: 'Shifts do not overlap', ok: false, detail: 'Two shifts overlap: check the start and end times.', kind: 'client' });
  if (input.minCheckpoints != null && input.minCheckpoints > 0)
    ticks.push({
      term: `At least ${input.minCheckpoints} guard tour points`,
      ok: input.siteCheckpoints == null ? null : input.siteCheckpoints >= input.minCheckpoints,
      detail:
        input.siteCheckpoints == null
          ? 'Points at the premise not entered yet: count them at the site survey.'
          : `${input.siteCheckpoints} points at the premise.`,
      kind: 'client',
    });
  if (input.officerVisitDays != null)
    ticks.push({
      term: `Officer visit every ${input.officerVisitDays} day${input.officerVisitDays === 1 ? '' : 's'}`,
      ok: true,
      detail: `${officerVisitsPerMonth} planned visits a month on the patrolling officer's route.`,
      kind: 'client',
    });
  if (input.dailyReportBy)
    ticks.push({
      term: `Daily report by ${input.dailyReportBy}`,
      ok: true,
      detail: "The day's first shift writes it up in the duty plan.",
      kind: 'client',
    });
  if (sizing.some((z) => z.planned === 1 && z.needed == null))
    ticks.push({
      term: 'Patrol with one guard on a post',
      ok: null,
      detail:
        'A lone guard locks the post or calls the officer while on a round: agree how often to patrol with the premise administrator.',
      kind: 'client',
    });

  ticks.push({
    term: `No shift longer than ${R.maxShiftHours} hours`,
    ok: longest <= R.maxShiftHours,
    detail: `Longest shift ${longest} hours.`,
    kind: 'law',
  });
  ticks.push({
    term: `${R.restDaysPerWeek} rest day a week for every guard`,
    ok: true,
    detail: `Each guard works ${workDaysPerGuardWeek} days a week; ${relief} relief guard${relief === 1 ? ' covers' : 's cover'} the rest days and about ${R.leaveReliefPct}% for leave and MC.`,
    kind: 'law',
  });
  ticks.push({
    term: `Overtime at most ${R.maxOtHoursMonth} hours a month`,
    ok: otHoursPerGuardMonth <= R.maxOtHoursMonth ? true : false,
    detail:
      otHoursPerGuardMonth <= R.maxOtHoursMonth
        ? `About ${otHoursPerGuardMonth} hours of overtime a guard a month.`
        : `About ${otHoursPerGuardMonth} hours of overtime a guard a month: above the limit unless the company holds the Labour Department's exemption. Otherwise use shorter shifts or more guards.`,
    kind: 'law',
  });
  return {
    input,
    rows,
    onDutyPerDay,
    guardHoursPerDay,
    guardHoursPerMonth,
    workDaysPerGuardWeek,
    headcount,
    relief,
    otHoursPerGuardMonth,
    coveredHoursPerDay,
    officerVisitsPerMonth,
    monthlyPrice,
    monthlyCost,
    margin,
    ticks,
    survey,
    sizing,
    limits: R,
    siteLimits: !!input.limits,
    rule: RULES.deployProposal.id,
  };
}

/**
 * What a deployment proposal carries to the quotation, the contract and the site posts (Fauzan, 3 Dec 2026: "Yes carry
 * through"), so the OM's posts and shifts are keyed once. Kept on the quotation; the contract takes one post line per post
 * and shift, and the site's posts are made from it.
 */
export interface CarriedDeployment {
  title: string;
  clientName: string;
  posts: { name: string; shifts: { name: string; start: string; end: string; hours: number; guards: number }[] }[];
  onDutyPerDay: number;
  headcount: number;
  ratePerGuardHour: number | null;
  monthlyPrice: number | null;
}

export function carryDeployment(p: DeploymentProposal): CarriedDeployment {
  const names = [...new Set(p.rows.map((r) => r.post))];
  return {
    title: p.input.title,
    clientName: p.input.clientName,
    posts: names.map((name) => ({
      name,
      shifts: p.rows
        .filter((r) => r.post === name)
        .map((r) => ({ name: r.shift, start: r.start, end: r.end, hours: r.hours, guards: r.guards })),
    })),
    onDutyPerDay: p.onDutyPerDay,
    headcount: p.headcount,
    ratePerGuardHour: p.input.ratePerGuardHour,
    monthlyPrice: p.monthlyPrice,
  };
}

/** The quotation's own numbers from a carried proposal: guards to hire, the longer shift, the monthly rate per guard. */
export function quotationFromDeployment(d: CarriedDeployment): { guards: number; hoursPerDay: 8 | 12; ratePerGuard: number | null } {
  const longest = Math.max(0, ...d.posts.flatMap((p) => p.shifts.map((s) => s.hours)));
  return {
    guards: d.headcount,
    hoursPerDay: longest > 8 ? 12 : 8,
    ratePerGuard: d.monthlyPrice != null && d.headcount > 0 ? round2(d.monthlyPrice / d.headcount) : null,
  };
}

/** The contract's post lines: one per post and shift, at the proposal's rate per guard-hour. */
export function contractPostsFromDeployment(
  d: CarriedDeployment,
  rate: number,
): { label: string; guards: number; hoursPerDay: number; rate: number }[] {
  return d.posts.flatMap((p) =>
    p.shifts.map((s) => ({ label: p.shifts.length > 1 ? `${p.name} (${s.name})` : p.name, guards: s.guards, hoursPerDay: s.hours, rate })),
  );
}

/**
 * A site post from a carried post: the fixed pattern when its shifts match one (A two 12-hour, B three 8-hour, C day 12
 * hours, D night 12 hours, E office hours up to 9), otherwise the post's own hours (X, 3 Dec 2026: 8, 11, 13, 14, 16, 19
 * hours and so on), and the most guards on any of its shifts.
 */
export function sitePostFromDeployment(p: CarriedDeployment['posts'][number]): {
  name: string;
  shiftStructure: 'A' | 'B' | 'C' | 'D' | 'E' | 'X';
  guardsPerShift: number;
  shiftHours?: number;
  shiftsPerDay?: number;
  firstStart?: string;
} {
  const n = p.shifts.length;
  const guardsPerShift = Math.max(1, ...p.shifts.map((s) => s.guards));
  const name = p.name.slice(0, 80);
  const all = (h: number) => p.shifts.every((s) => Math.abs(s.hours - h) < 0.01);
  const night = p.shifts.some((s) => mins(s.start) >= 18 * 60 || mins(s.end) <= 8 * 60 || mins(s.end) < mins(s.start));
  let fixed: 'A' | 'B' | 'C' | 'D' | 'E' | null = null;
  if (n === 3 && all(8)) fixed = 'B';
  else if (n === 2 && all(12)) fixed = 'A';
  else if (n === 1 && all(12)) fixed = night ? 'D' : 'C';
  else if (n === 1 && !night && p.shifts[0].hours <= 9 && mins(p.shifts[0].start) >= 7 * 60) fixed = 'E';
  if (fixed || n === 0) return { name, shiftStructure: fixed ?? 'C', guardsPerShift };
  // Shifts of mixed lengths are kept as the average length; the post's hours a day stay the same.
  const total = p.shifts.reduce((s, x) => s + x.hours, 0);
  const shiftsPerDay = Math.min(6, n);
  const shiftHours = Math.min(24, Math.max(1, Math.round((total / shiftsPerDay) * 100) / 100));
  return {
    name,
    shiftStructure: 'X',
    guardsPerShift,
    shiftHours: Math.min(shiftHours, Math.floor((24 / shiftsPerDay) * 100) / 100),
    shiftsPerDay,
    firstStart: p.shifts[0].start,
  };
}
