// CMS: patrol officer visits against the published route, and the site runbook the company approved (Fauzan, 2 Dec
// 2026: "Built", after the audit said both were still planned). CMS watches and tells; the company decides.
//
// Visit watch: the OM publishes each patrolling officer's route for a day (Guard duty plans > Officer routes). CMS sees,
// for every visit on today's routes, whether the officer started a site visit in Prima at that site: done, late, due now,
// missed, or still to come, and visits the officer made off the plan. A missed visit is a call to the officer and the
// OM who published the route; nothing is changed by CMS and nothing is held against the officer automatically.
//
// Site runbook: for each kind of alarm at a site (and for a message with no alarm), what CMS does, in order, the
// highest message CMS may send to the site device, and whether CMS may call the police or fire brigade itself. The OM
// covering the site (or the operations managers above them) writes it; the company manager approves it with a comment,
// never their own writing. Only the approved version counts. A CMS message to the site device must stay within the
// approved runbook for that kind of alarm; with no approved runbook CMS may still ask the site to check, and the
// screen says the company decides.
import type { Id, IsoDate, IsoDateTime } from './types';
import type { DutyPlan } from './security-plan';
import { dateOf, toMs } from './time';

export const RUNBOOK_EVENTS = [
  'GUARD_SOS',
  'PANIC',
  'INTRUSION',
  'FIRE',
  'CAMERA_TAMPER',
  'LINK_LOST',
  'AI_CCTV',
  'AI_SENSOR',
  'VEHICLE_WATCH',
  'GENERAL',
] as const;
export type RunbookEvent = (typeof RUNBOOK_EVENTS)[number];
export const RUNBOOK_EVENT_LABEL: Record<RunbookEvent, string> = {
  GUARD_SOS: 'Guard SOS',
  PANIC: 'Panic button',
  INTRUSION: 'Intrusion alarm',
  FIRE: 'Fire alarm',
  CAMERA_TAMPER: 'Camera tamper',
  LINK_LOST: 'Site link lost',
  AI_CCTV: 'AI on CCTV',
  AI_SENSOR: 'AI on sensor',
  VEHICLE_WATCH: 'Vehicle on watch at gate',
  GENERAL: 'Any other message from CMS (no alarm)',
};

/** The most CMS may send to the site device for this kind of event: nothing (phone the company), or up to that level. */
export type RunbookMaxLevel = 'none' | 'instruction' | 'alert' | 'urgent';
export const RUNBOOK_LEVEL_RANK: Record<RunbookMaxLevel, number> = { none: 0, instruction: 1, alert: 2, urgent: 3 };

export interface RunbookEntry {
  event: RunbookEvent;
  /** What CMS does, in order (who to call, what to ask the site to check). */
  steps: string[];
  maxLevel: RunbookMaxLevel;
  /** CMS may call the police (or the fire brigade for FIRE) itself; otherwise the company calls. */
  cmsCallsAuthorities: boolean;
}

export interface RunbookPerson {
  userId: Id;
  name: string;
}

export interface SiteRunbook {
  /** rbk-<siteId>: one runbook per site. */
  id: Id;
  companyId: Id;
  siteId: Id;
  /** The version in force: only this one counts for CMS. */
  approved: {
    version: number;
    entries: RunbookEntry[];
    writtenBy: RunbookPerson;
    approvedBy: RunbookPerson;
    approvedAt: IsoDateTime;
    comment: string;
  } | null;
  /** The OM's next version, while it is written or waits for the company manager. */
  draft: {
    entries: RunbookEntry[];
    writtenBy: RunbookPerson;
    writtenAt: IsoDateTime;
    status: 'draft' | 'waiting' | 'returned';
    returnNote: string | null;
  } | null;
  history: { at: IsoDateTime; by: string; action: 'saved' | 'sent' | 'approved' | 'returned'; note: string }[];
}

/** Checks and tidies the entries the OM typed. Throws a plain message the screen can show. */
export function checkRunbookEntries(input: unknown, limits: { maxSteps: number; stepMax: number }): RunbookEntry[] {
  if (!Array.isArray(input) || !input.length) throw new Error('Write at least one kind of alarm and what CMS does.');
  const seen = new Set<string>();
  const out: RunbookEntry[] = [];
  for (const raw of input as Record<string, unknown>[]) {
    const event = String(raw?.event ?? '') as RunbookEvent;
    if (!RUNBOOK_EVENTS.includes(event)) throw new Error('Unknown kind of alarm.');
    if (seen.has(event)) throw new Error(`${RUNBOOK_EVENT_LABEL[event]} is written twice.`);
    seen.add(event);
    const steps = (Array.isArray(raw.steps) ? raw.steps : []).map((s) => String(s ?? '').trim()).filter(Boolean);
    if (!steps.length) throw new Error(`${RUNBOOK_EVENT_LABEL[event]}: write at least one step.`);
    if (steps.length > limits.maxSteps) throw new Error(`${RUNBOOK_EVENT_LABEL[event]}: keep it to ${limits.maxSteps} steps.`);
    for (const s of steps) {
      if (s.length < 5) throw new Error(`${RUNBOOK_EVENT_LABEL[event]}: each step needs a few words.`);
      if (s.length > limits.stepMax) throw new Error(`${RUNBOOK_EVENT_LABEL[event]}: keep each step under ${limits.stepMax} characters.`);
    }
    const maxLevel = String(raw.maxLevel ?? '') as RunbookMaxLevel;
    if (!(maxLevel in RUNBOOK_LEVEL_RANK)) throw new Error(`${RUNBOOK_EVENT_LABEL[event]}: choose what CMS may send to the site device.`);
    out.push({ event, steps, maxLevel, cmsCallsAuthorities: raw.cmsCallsAuthorities === true });
  }
  return out.sort((a, b) => RUNBOOK_EVENTS.indexOf(a.event) - RUNBOOK_EVENTS.indexOf(b.event));
}

/**
 * Whether a CMS message to the site device stays within the approved runbook. No runbook: allowed, marked so the
 * screen says the company decides. A runbook without this kind of event, or a lower level, refuses with the reason.
 */
export function runbookAllows(
  rb: SiteRunbook | null | undefined,
  event: RunbookEvent,
  level: Exclude<RunbookMaxLevel, 'none'>,
): { ok: true; entry: RunbookEntry | null; version: number | null } | { ok: false; why: string } {
  if (!rb?.approved) return { ok: true, entry: null, version: null };
  const entry = rb.approved.entries.find((e) => e.event === event) ?? null;
  if (!entry)
    return {
      ok: false,
      why: `The site runbook the company approved says nothing for ${RUNBOOK_EVENT_LABEL[event]}. Phone the company; the company decides.`,
    };
  if (RUNBOOK_LEVEL_RANK[level] > RUNBOOK_LEVEL_RANK[entry.maxLevel])
    return {
      ok: false,
      why:
        entry.maxLevel === 'none'
          ? `${RUNBOOK_EVENT_LABEL[event]}: the approved runbook says phone the company, not the site device.`
          : `${RUNBOOK_EVENT_LABEL[event]}: the approved runbook allows up to ${entry.maxLevel === 'instruction' ? 'an instruction' : `an ${entry.maxLevel}`}. Phone the company for more.`,
    };
  return { ok: true, entry, version: rb.approved.version };
}

export type VisitState = 'done' | 'late' | 'due' | 'missed' | 'upcoming';

export interface VisitWatchRow {
  taskId: Id;
  planId: Id;
  officerId: Id;
  officerName: string;
  siteId: Id;
  companyId: Id;
  start: IsoDateTime;
  end: IsoDateTime;
  state: VisitState;
  /** The site visit that met it, if any. */
  visit: { id: Id; startedAt: IsoDateTime; place: string; distanceM: number; status: string } | null;
  publishedBy: string;
}

export interface VisitLike {
  id: Id;
  siteId: Id;
  userId: Id;
  companyId: Id;
  startedAt: IsoDateTime;
  place: string;
  distanceM: number;
  status: string;
}

/**
 * Today's planned visits against the visits the officers started. A visit counts for the planned one at the same site
 * that day when it starts no earlier than `earlyMin` before the planned start; it is late when it starts more than
 * `graceMin` after the planned end. A planned visit with nothing by then is missed. Visits that met no plan are off plan.
 */
export function visitWatch(input: {
  routes: DutyPlan[];
  visits: VisitLike[];
  date: IsoDate;
  now: IsoDateTime;
  graceMin: number;
  earlyMin: number;
}): { rows: VisitWatchRow[]; offPlan: VisitLike[] } {
  const nowMs = toMs(input.now);
  const used = new Set<Id>();
  const rows: VisitWatchRow[] = [];
  const planned = input.routes
    .filter((r) => r.kind === 'route' && r.date === input.date && r.officerId)
    .flatMap((r) => r.tasks.filter((t) => t.kind === 'visit' && t.siteId).map((t) => ({ r, t })))
    .sort((a, b) => a.t.start.localeCompare(b.t.start));
  const dayVisits = input.visits.filter((v) => dateOf(v.startedAt) === input.date).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  for (const { r, t } of planned) {
    const from = toMs(t.start) - input.earlyMin * 60_000;
    const lateAfter = toMs(t.end) + input.graceMin * 60_000;
    const v =
      dayVisits.find((x) => !used.has(x.id) && x.userId === r.officerId && x.siteId === t.siteId && toMs(x.startedAt) >= from) ?? null;
    if (v) used.add(v.id);
    const state: VisitState = v
      ? toMs(v.startedAt) > lateAfter
        ? 'late'
        : 'done'
      : nowMs > lateAfter
        ? 'missed'
        : nowMs >= toMs(t.start)
          ? 'due'
          : 'upcoming';
    rows.push({
      taskId: t.id,
      planId: r.id,
      officerId: r.officerId!,
      officerName: t.whoName,
      siteId: t.siteId!,
      companyId: r.companyId,
      start: t.start,
      end: t.end,
      state,
      visit: v ? { id: v.id, startedAt: v.startedAt, place: v.place, distanceM: v.distanceM, status: v.status } : null,
      publishedBy: r.publishedBy,
    });
  }
  const officers = new Set(planned.map((p) => p.r.officerId));
  const offPlan = dayVisits.filter((v) => !used.has(v.id) && officers.has(v.userId));
  return { rows, offPlan };
}
