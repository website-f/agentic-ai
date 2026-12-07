/**
 * Prima Home's estate life on the site device (link additions 14 to 23, Build 2; Fauzan, 5 Dec 2026 "Go").
 *
 * What Prima Home sends here (facility bookings, courier returns, fire roll calls, estate events, lost and found, a
 * resident's thanks) is kept as it arrived, in the link's write-once inbox (01). This file checks each kind's shape when
 * it arrives and builds the site's current estate picture from the saved rows and from what the guards did
 * (home_estate_events). No resident phone numbers; resident names only where a line of the contract says so.
 *
 * The extra jobs (M9) are the OM-approved list Prima Home sends in units.roll guardDuties. A message for a job not on
 * the list is held as `duty_not_agreed`, and the device refuses the step, so a guard is never given work the company
 * did not agree.
 */
import type { PrimaHomeInboxRow } from './primahome-link';
import type { HomeEstateEvent, HomeEstateOp, IsoDateTime } from './types';

export const HOME_DUTIES = [
  'returns',
  'lobby_food',
  'lost_found',
  'parking',
  'facility_checkin',
  'holiday_watch',
  'elderly_check',
  'escort',
  'child_alone',
] as const;
export type HomeDuty = (typeof HOME_DUTIES)[number];
export const HOME_DUTY_LABEL: Record<HomeDuty, string> = {
  returns: 'Courier returns',
  lobby_food: 'Food at the lobby',
  lost_found: 'Lost and found',
  parking: 'Wrongly parked cars',
  facility_checkin: 'Facility check-in',
  holiday_watch: 'Holiday watch',
  elderly_check: 'Elderly check-in',
  escort: 'Walk me home',
  child_alone: 'Children who may not leave alone',
};

/** The inbound kinds of additions 15 to 22 that this file keeps. */
export const HOME_ESTATE_IN_KINDS = [
  'booking.upserted',
  'booking.cancelled',
  'return.upserted',
  'rollcall.started',
  'rollcall.status',
  'rollcall.ended',
  'event.upserted',
  'lost.upserted',
  'guard.task',
] as const;

/** Addition 25: what a guard task asks, and the steps the guard may send back for it. */
export const TASK_WHATS = ['holiday_watch', 'elderly_check', 'escort', 'knock'] as const;
export type TaskWhat = (typeof TASK_WHATS)[number];
export const TASK_STEPS = ['seen', 'done', 'finding', 'no_answer', 'answered', 'met', 'home'] as const;
export type TaskStep = (typeof TASK_STEPS)[number];
export const STEPS_OF_WHAT: Record<TaskWhat, TaskStep[]> = {
  holiday_watch: ['seen', 'done', 'finding'],
  elderly_check: ['seen', 'done', 'finding'],
  knock: ['seen', 'answered', 'no_answer', 'finding'],
  escort: ['seen', 'met', 'home', 'finding'],
};
/** Steps that finish a task; seen and met do not. */
export const CLOSING_STEPS: TaskStep[] = ['done', 'finding', 'no_answer', 'answered', 'home'];
export const TASK_STEP_LABEL: Record<TaskStep, string> = {
  seen: 'Seen, going',
  done: 'Done, all well',
  finding: 'Something found',
  no_answer: 'No answer',
  answered: 'Answered, all well',
  met: 'Met the resident',
  home: 'Resident home',
};
export const TASK_WHAT_LABEL: Record<TaskWhat, string> = {
  holiday_watch: 'Holiday watch',
  elderly_check: 'Elderly check-in',
  escort: 'Walk me home',
  knock: 'Knock on the door',
};
/** The job on the roll's guardDuties a guard task needs. */
export const DUTY_OF_TASK: Record<TaskWhat, HomeDuty> = {
  holiday_watch: 'holiday_watch',
  elderly_check: 'elderly_check',
  knock: 'elderly_check',
  escort: 'escort',
};
/** Addition 26: what happened when a child who may not leave alone came to the gate. */
export const CHILD_OUTCOMES = ['held_at_gate', 'parent_came', 'parent_allowed', 'left'] as const;
export type ChildOutcome = (typeof CHILD_OUTCOMES)[number];
export const CHILD_OUTCOME_LABEL: Record<ChildOutcome, string> = {
  held_at_gate: 'Kept at the guardhouse',
  parent_came: 'Parent came',
  parent_allowed: 'Parent allowed by phone',
  left: 'Left, could not keep them',
};
/** Addition 29: the guard's own look at the visitor's face against the ID photo. */
export const FACE_RESULTS = ['match', 'no_match', 'unsure'] as const;
export type FaceResult = (typeof FACE_RESULTS)[number];

/** The job an inbound message needs on the roll's guardDuties, or null. */
export function dutyOfIn(kind: string, p: Record<string, unknown>): HomeDuty | null {
  if (kind === 'guard.task') return DUTY_OF_TASK[p.what as TaskWhat] ?? null;
  return DUTY_OF_KIND[kind] ?? null;
}

/** The job each inbound kind needs on the roll's guardDuties; a kind not listed needs none. */
export const DUTY_OF_KIND: Partial<Record<string, HomeDuty>> = {
  'booking.upserted': 'facility_checkin',
  'booking.cancelled': 'facility_checkin',
  'return.upserted': 'returns',
  'lost.upserted': 'lost_found',
};

/** The job each device step needs; null for steps every Prima Home site does (roll call, which is life safety). */
export const DUTY_OF_OP: Record<HomeEstateOp, HomeDuty | null> = {
  booking_checkin: 'facility_checkin',
  return_dropped: 'returns',
  return_collected: 'returns',
  lobby_food: 'lobby_food',
  rollcall_start: null,
  rollcall_mark: null,
  parking_offence: 'parking',
  lost_item: 'lost_found',
  thanks: null,
  task_step: null,
  child_stop: 'child_alone',
  face_check: null,
};

export const ROLLCALL_ANSWERS = ['safe', 'need_help', 'no_answer'] as const;
export type RollCallAnswer = (typeof ROLLCALL_ANSWERS)[number];
export const LOST_STEPS = ['posted', 'received', 'returned'] as const;
export const THANKS_ABOUT = ['visit', 'parcel', 'panic', 'patrol', 'general'] as const;

const str = (v: unknown, max: number) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const optStr = (v: unknown, max: number) => v == null || (typeof v === 'string' && v.length <= max);
const isTime = (v: unknown) => typeof v === 'string' && !Number.isNaN(Date.parse(v));
const REF = /^[A-Za-z0-9._:-]{1,80}$/;
const ref = (v: unknown) => typeof v === 'string' && REF.test(v);
const HEX64 = /^[0-9a-f]{64}$/;
const isDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const strList = (v: unknown, max: number, each: number) => Array.isArray(v) && v.length <= max && v.every((x) => str(x, each));

/** Why a payload of this kind is not usable, or null. A bad payload is held as `bad_payload` for IT to look at. */
export function estatePayloadProblem(kind: string, p: Record<string, unknown>): string | null {
  switch (kind) {
    case 'booking.upserted':
      if (!ref(p.bookingId) || !str(p.facility, 80) || !str(p.unitLabel, 40)) return 'booking ids, facility or unit';
      if (!isTime(p.startsAt) || !isTime(p.endsAt) || Date.parse(String(p.endsAt)) < Date.parse(String(p.startsAt))) return 'booking times';
      if (p.guests != null && (!Number.isInteger(p.guests) || (p.guests as number) < 0 || (p.guests as number) > 500)) return 'guests';
      if (!optStr(p.qrToken, 200)) return 'qrToken';
      return null;
    case 'booking.cancelled':
      return ref(p.bookingId) && optStr(p.reason, 200) ? null : 'booking';
    case 'return.upserted':
      if (!ref(p.returnId) || !str(p.unitLabel, 40) || !str(p.courier, 80) || !optStr(p.trackingNo, 80))
        return 'return ids, unit or courier';
      if (!str(p.codeSalt, 64) || !HEX64.test(String(p.codeHash ?? ''))) return 'code';
      return null;
    case 'rollcall.started':
      if (
        !ref(p.rollCallId) ||
        !strList(p.blocks, 100, 40) ||
        !optStr(p.reason, 200) ||
        typeof p.drill !== 'boolean' ||
        !isTime(p.startedAt)
      )
        return 'roll call';
      return null;
    case 'rollcall.status': {
      if (!ref(p.rollCallId) || !Array.isArray(p.units) || p.units.length > 20000) return 'roll call units';
      for (const u of p.units as Record<string, unknown>[])
        if (
          !u ||
          !str(u.unitLabel, 40) ||
          !(ROLLCALL_ANSWERS as readonly string[]).includes(u.answer as string) ||
          (u.peopleCount != null && (!Number.isInteger(u.peopleCount) || (u.peopleCount as number) < 0 || (u.peopleCount as number) > 50))
        )
          return 'roll call unit line';
      return null;
    }
    case 'rollcall.ended':
      return ref(p.rollCallId) && isTime(p.endedAt) ? null : 'roll call end';
    case 'event.upserted':
      if (!ref(p.eventId) || !str(p.title, 120) || !optStr(p.place, 120) || !isTime(p.startsAt) || !isTime(p.endsAt)) return 'event';
      if (
        (p.expectedHeads != null && !Number.isInteger(p.expectedHeads)) ||
        (p.outsideGuests != null && !Number.isInteger(p.outsideGuests))
      )
        return 'event heads';
      return null;
    case 'lost.upserted':
      if (!ref(p.itemId) || !str(p.title, 120) || !optStr(p.place, 120) || !optStr(p.photoRef, 200) || !str(p.status, 20))
        return 'lost item';
      if (!optStr(p.claimantName, 120) || !optStr(p.claimantUnit, 40)) return 'claimant';
      return null;
    case 'guard.task':
      if (
        !ref(p.taskId) ||
        !optStr(p.requestRef, 80) ||
        !(TASK_WHATS as readonly string[]).includes(p.what as string) ||
        !str(p.unitLabel, 40) ||
        !optStr(p.where, 120)
      )
        return 'task';
      if (
        (p.by != null && !isTime(p.by)) ||
        (p.from != null && !isDate(p.from)) ||
        (p.to != null && !isDate(p.to)) ||
        (p.dailyBy != null && !(typeof p.dailyBy === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(p.dailyBy)))
      )
        return 'task times';
      if (
        (p.how != null && p.how !== 'walk' && p.how !== 'cctv') ||
        !optStr(p.text, 1000) ||
        (p.cancelled != null && typeof p.cancelled !== 'boolean')
      )
        return 'task how';
      return null;
    case 'cms.summary':
      if (!ref(p.eventId) || !str(p.summary, 4000) || !isTime(p.signedAt) || p.draftedBy !== 'arisha' || p.checkedBy !== 'om')
        return 'cms summary';
      return null;
    case 'guard.thanks':
      if (
        !ref(p.thanksId) ||
        !(THANKS_ABOUT as readonly string[]).includes(p.about as string) ||
        !isTime(p.happenedAt) ||
        !str(p.text, 1000) ||
        !optStr(p.ref, 80) ||
        !optStr(p.unitLabel, 40)
      )
        return 'thanks';
      return null;
    default:
      return 'kind';
  }
}

/** Addition 21: the estate parts of units.roll. A missing part means none; bad lines are left out. */
export interface HomeEstateRoll {
  gates: { name: string; kind: string; secondCheck: boolean }[];
  visitorBays: number | null;
  guardDuties: HomeDuty[];
  landed: { boomFrom: string | null; boomTo: string | null; selfServiceLane: boolean; neverRefuse: boolean } | null;
  /** Addition 26: only while the child_alone job is agreed (Prima Home also checks its childAlone switch). */
  children: { childId: string; unitLabel: string; firstName: string; until: string }[];
  /** Addition 27: which gate routes the estate switched on; all off when Prima Home did not say. */
  access: { plateEntry: boolean; phoneKey: boolean; faceDoor: boolean; faceMatch: boolean; gateCheckIn: boolean };
  autoPlates: string[];
}

export function homeEstateRoll(rows: PrimaHomeInboxRow[]): HomeEstateRoll {
  let roll: PrimaHomeInboxRow | null = null;
  for (const r of rows) if (r.status === 'saved' && r.kind === 'units.roll' && (!roll || r.revision >= roll.revision)) roll = r;
  const p = (roll?.payload ?? {}) as Record<string, unknown>;
  const gates = (Array.isArray(p.gates) ? (p.gates as Record<string, unknown>[]) : [])
    .filter((g) => g && str(g.name, 60))
    .slice(0, 30)
    .map((g) => ({
      name: String(g.name).trim(),
      kind: typeof g.kind === 'string' ? g.kind.slice(0, 20) : 'gate',
      secondCheck: g.secondCheck === true,
    }));
  const bays =
    Number.isInteger(p.visitorBays) && (p.visitorBays as number) >= 0 && (p.visitorBays as number) <= 5000
      ? (p.visitorBays as number)
      : null;
  const duties = (Array.isArray(p.guardDuties) ? p.guardDuties : []).filter((d): d is HomeDuty =>
    (HOME_DUTIES as readonly unknown[]).includes(d),
  );
  const l = p.landed && typeof p.landed === 'object' && !Array.isArray(p.landed) ? (p.landed as Record<string, unknown>) : null;
  const hhmm = (v: unknown) => (typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : null);
  const agreed = [...new Set(duties)];
  const children = !agreed.includes('child_alone')
    ? []
    : (Array.isArray(p.children) ? (p.children as Record<string, unknown>[]) : [])
        .filter((c) => c && ref(c.childId) && str(c.unitLabel, 40) && str(c.firstName, 60) && isDate(c.until))
        .slice(0, 2000)
        .map((c) => ({
          childId: String(c.childId),
          unitLabel: String(c.unitLabel),
          firstName: String(c.firstName).trim(),
          until: String(c.until),
        }));
  const a = p.access && typeof p.access === 'object' && !Array.isArray(p.access) ? (p.access as Record<string, unknown>) : {};
  const access = {
    plateEntry: a.plateEntry === true,
    phoneKey: a.phoneKey === true,
    faceDoor: a.faceDoor === true,
    faceMatch: a.faceMatch === true,
    gateCheckIn: a.gateCheckIn !== false,
  };
  const autoPlates = access.plateEntry
    ? [
        ...new Set(
          (Array.isArray(p.autoPlates) ? p.autoPlates : [])
            .filter((x): x is string => typeof x === 'string' && /^[A-Z0-9 ]{2,16}$/.test(x))
            .map((x) => x.replace(/\s+/g, '')),
        ),
      ].slice(0, 20000)
    : [];
  return {
    gates,
    visitorBays: bays,
    guardDuties: agreed,
    // B33: in a landed estate on public roads the device never refuses entry, whatever else the roll says.
    landed: l
      ? { boomFrom: hhmm(l.boomFrom), boomTo: hhmm(l.boomTo), selfServiceLane: l.selfServiceLane === true, neverRefuse: true }
      : null,
    children,
    access,
    autoPlates,
  };
}

export interface HomeEstateState extends HomeEstateRoll {
  bookings: {
    bookingId: string;
    facility: string;
    unitLabel: string;
    startsAt: string;
    endsAt: string;
    guests: number;
    qrToken: string | null;
    status: 'booked' | 'cancelled' | 'checked_in';
    checkedInAt: string | null;
  }[];
  returns: {
    returnId: string;
    unitLabel: string;
    courier: string;
    trackingNo: string | null;
    codeSalt: string;
    codeHash: string;
    status: 'expected' | 'dropped' | 'collected';
    droppedAt: string | null;
    collectedAt: string | null;
  }[];
  rollCall: {
    rollCallId: string | null;
    blocks: string[];
    reason: string | null;
    drill: boolean;
    startedAt: string;
    /** Asked from this device; Prima Home has not started it yet (it needs the estate's Bomba-approved procedure). */
    waiting: boolean;
    units: {
      unitLabel: string;
      block: string | null;
      floor: string | null;
      answer: RollCallAnswer;
      peopleCount: number | null;
      mayNeedHelp: boolean;
    }[];
    marked: { unitLabel: string; answer: RollCallAnswer; at: string }[];
  } | null;
  events: {
    eventId: string;
    title: string;
    place: string | null;
    startsAt: string;
    endsAt: string;
    expectedHeads: number | null;
    outsideGuests: number | null;
  }[];
  lost: {
    itemId: string;
    title: string;
    place: string | null;
    photoRef: string | null;
    status: string;
    claimantName: string | null;
    claimantUnit: string | null;
  }[];
  food: { unitLabel: string; note: string | null; at: string }[];
  parking: { plate: string; place: string; at: string }[];
  /** Addition 25: the guards' open tasks, and those finished in the last 12 hours. */
  tasks: {
    taskId: string;
    requestRef: string | null;
    what: TaskWhat;
    where: string | null;
    unitLabel: string;
    by: string | null;
    from: string | null;
    to: string | null;
    dailyBy: string | null;
    how: 'walk' | 'cctv' | null;
    text: string | null;
    steps: { step: TaskStep; at: string }[];
    closed: boolean;
  }[];
  /** Addition 26: children stopped at the gate today. */
  childStops: { childId: string; outcome: ChildOutcome; at: string }[];
  /** Addition 29: the gate refs this device sent a face check for in the last day. */
  faceChecked: string[];
}

/** Builds the site's estate picture from its saved inbox rows and the guards' own steps. */
export function homeEstateState(rows: PrimaHomeInboxRow[], events: HomeEstateEvent[], nowMs: number): HomeEstateState {
  const roll = homeEstateRoll(rows);
  const saved = rows
    .filter((r) => r.status === 'saved' && (HOME_ESTATE_IN_KINDS as readonly string[]).includes(r.kind))
    .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt) || a.revision - b.revision);
  const latest = <T>(m: Map<string, { rev: number; p: T }>, id: string, rev: number, p: T) => {
    const old = m.get(id);
    if (!old || rev >= old.rev) m.set(id, { rev, p });
  };
  const bookings = new Map<string, { rev: number; p: Record<string, unknown> }>();
  const cancelled = new Set<string>();
  const returns = new Map<string, { rev: number; p: Record<string, unknown> }>();
  const evs = new Map<string, { rev: number; p: Record<string, unknown> }>();
  const lost = new Map<string, { rev: number; p: Record<string, unknown> }>();
  const calls = new Map<
    string,
    { started: Record<string, unknown>; status: { rev: number; p: Record<string, unknown> } | null; ended: boolean }
  >();
  for (const r of saved) {
    const p = r.payload as Record<string, unknown>;
    switch (r.kind) {
      case 'booking.upserted':
        latest(bookings, String(p.bookingId), r.revision, p);
        break;
      case 'booking.cancelled':
        cancelled.add(String(p.bookingId));
        break;
      case 'return.upserted':
        latest(returns, String(p.returnId), r.revision, p);
        break;
      case 'event.upserted':
        latest(evs, String(p.eventId), r.revision, p);
        break;
      case 'lost.upserted':
        latest(lost, String(p.itemId), r.revision, p);
        break;
      case 'rollcall.started':
        if (!calls.has(String(p.rollCallId))) calls.set(String(p.rollCallId), { started: p, status: null, ended: false });
        break;
      case 'rollcall.status': {
        const c = calls.get(String(p.rollCallId));
        if (c && (!c.status || r.revision >= c.status.rev)) c.status = { rev: r.revision, p };
        break;
      }
      case 'rollcall.ended': {
        const c = calls.get(String(p.rollCallId));
        if (c) c.ended = true;
        break;
      }
    }
  }
  const mine = [...events].sort((a, b) => a.deviceAt.localeCompare(b.deviceAt));
  const of = (op: HomeEstateOp) => mine.filter((e) => e.op === op);
  const day = 86_400_000;
  const checkins = new Map(of('booking_checkin').map((e) => [e.subjectId, e.deviceAt]));
  const outBookings = [...bookings.values()]
    .map(({ p }) => p)
    .filter((p) => Date.parse(String(p.endsAt)) >= nowMs - day / 4 && Date.parse(String(p.startsAt)) <= nowMs + 2 * day)
    .map((p) => {
      const id = String(p.bookingId);
      const at = checkins.get(id) ?? null;
      return {
        bookingId: id,
        facility: String(p.facility),
        unitLabel: String(p.unitLabel),
        startsAt: String(p.startsAt),
        endsAt: String(p.endsAt),
        guests: Number(p.guests ?? 0),
        qrToken: typeof p.qrToken === 'string' ? p.qrToken : null,
        status: (cancelled.has(id) ? 'cancelled' : at ? 'checked_in' : 'booked') as 'booked' | 'cancelled' | 'checked_in',
        checkedInAt: at,
      };
    })
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const dropped = new Map(of('return_dropped').map((e) => [e.subjectId, e.deviceAt]));
  const collected = new Map(of('return_collected').map((e) => [e.subjectId, e.deviceAt]));
  const outReturns = [...returns.values()]
    .map(({ p }) => {
      const id = String(p.returnId);
      const d = dropped.get(id) ?? null;
      const c = collected.get(id) ?? null;
      return {
        returnId: id,
        unitLabel: String(p.unitLabel),
        courier: String(p.courier),
        trackingNo: typeof p.trackingNo === 'string' ? p.trackingNo : null,
        codeSalt: String(p.codeSalt),
        codeHash: String(p.codeHash),
        status: (c ? 'collected' : d ? 'dropped' : 'expected') as 'expected' | 'dropped' | 'collected',
        droppedAt: d,
        collectedAt: c,
      };
    })
    // A collected return stays on the device for a day, so the guard can see it went.
    .filter((x) => x.status !== 'collected' || Date.parse(x.collectedAt!) >= nowMs - day);
  // The roll call: the newest one Prima Home has not ended, else a start this device asked for in the last hour.
  let rollCall: HomeEstateState['rollCall'] = null;
  const open = [...calls.entries()]
    .filter(([, c]) => !c.ended)
    .sort((a, b) => String(b[1].started.startedAt).localeCompare(String(a[1].started.startedAt)))[0];
  if (open) {
    const [id, c] = open;
    const su = ((c.status?.p.units as Record<string, unknown>[]) ?? []).map((u) => ({
      unitLabel: String(u.unitLabel),
      block: typeof u.block === 'string' ? u.block : null,
      floor: u.floor == null ? null : String(u.floor),
      answer: u.answer as RollCallAnswer,
      peopleCount: u.peopleCount == null ? null : Number(u.peopleCount),
      mayNeedHelp: u.mayNeedHelp === true,
    }));
    const marked = new Map<string, { unitLabel: string; answer: RollCallAnswer; at: string }>();
    for (const e of of('rollcall_mark'))
      if (e.data.rollCallId === id)
        marked.set(String(e.data.unitLabel), {
          unitLabel: String(e.data.unitLabel),
          answer: e.data.answer as RollCallAnswer,
          at: e.deviceAt,
        });
    rollCall = {
      rollCallId: id,
      blocks: (c.started.blocks as string[]) ?? [],
      reason: typeof c.started.reason === 'string' ? c.started.reason : null,
      drill: c.started.drill === true,
      startedAt: String(c.started.startedAt),
      waiting: false,
      units: su,
      marked: [...marked.values()],
    };
  } else {
    const asked = of('rollcall_start')
      .filter((e) => Date.parse(e.deviceAt) >= nowMs - 3_600_000)
      .pop();
    const startedSince = asked && [...calls.values()].some((c) => Date.parse(String(c.started.startedAt)) >= Date.parse(asked.deviceAt));
    if (asked && !startedSince)
      rollCall = {
        rollCallId: null,
        blocks: (asked.data.blocks as string[]) ?? [],
        reason: (asked.data.reason as string) ?? null,
        drill: asked.data.drill === true,
        startedAt: asked.deviceAt,
        waiting: true,
        units: [],
        marked: [],
      };
  }
  const outEvents = [...evs.values()]
    .map(({ p }) => p)
    .filter((p) => p.cancelled !== true && Date.parse(String(p.endsAt)) >= nowMs && Date.parse(String(p.startsAt)) <= nowMs + 7 * day)
    .map((p) => ({
      eventId: String(p.eventId),
      title: String(p.title),
      place: typeof p.place === 'string' ? p.place : null,
      startsAt: String(p.startsAt),
      endsAt: String(p.endsAt),
      expectedHeads: p.expectedHeads == null ? null : Number(p.expectedHeads),
      outsideGuests: p.outsideGuests == null ? null : Number(p.outsideGuests),
    }))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const outLost = [...lost.values()]
    .map(({ p }) => p)
    .filter((p) => !['returned', 'closed', 'disposed'].includes(String(p.status)))
    .map((p) => ({
      itemId: String(p.itemId),
      title: String(p.title),
      place: typeof p.place === 'string' ? p.place : null,
      photoRef: typeof p.photoRef === 'string' ? p.photoRef : null,
      status: String(p.status),
      claimantName: typeof p.claimantName === 'string' ? p.claimantName : null,
      claimantUnit: typeof p.claimantUnit === 'string' ? p.claimantUnit : null,
    }));
  const recent = (e: HomeEstateEvent) => Date.parse(e.deviceAt) >= nowMs - day;
  const tasks = new Map<string, { rev: number; p: Record<string, unknown> }>();
  for (const r of saved)
    if (r.kind === 'guard.task')
      latest(tasks, String((r.payload as Record<string, unknown>).taskId), r.revision, r.payload as Record<string, unknown>);
  const stepsOf = new Map<string, { step: TaskStep; at: string }[]>();
  for (const e of of('task_step'))
    stepsOf.set(e.subjectId, [...(stepsOf.get(e.subjectId) ?? []), { step: e.data.step as TaskStep, at: e.deviceAt }]);
  const today = new Date(nowMs).toISOString().slice(0, 10);
  const outTasks = [...tasks.values()]
    .map(({ p }) => p)
    .filter((p) => p.cancelled !== true && (p.to == null || String(p.to) >= addDay(today, -1)))
    .map((p) => {
      const steps = stepsOf.get(String(p.taskId)) ?? [];
      const last = steps.filter((x) => CLOSING_STEPS.includes(x.step)).pop();
      return {
        taskId: String(p.taskId),
        requestRef: typeof p.requestRef === 'string' ? p.requestRef : null,
        what: p.what as TaskWhat,
        where: typeof p.where === 'string' ? p.where : null,
        unitLabel: String(p.unitLabel),
        by: typeof p.by === 'string' ? p.by : null,
        from: typeof p.from === 'string' ? p.from : null,
        to: typeof p.to === 'string' ? p.to : null,
        dailyBy: typeof p.dailyBy === 'string' ? p.dailyBy : null,
        how: (p.how === 'walk' || p.how === 'cctv' ? p.how : null) as 'walk' | 'cctv' | null,
        text: typeof p.text === 'string' ? p.text : null,
        steps,
        closed: !!last,
        closedAt: last?.at ?? null,
      };
    })
    .filter((t) => !t.closedAt || Date.parse(t.closedAt) >= nowMs - day / 2)
    .map(({ closedAt: _c, ...t }) => t)
    .sort((a, b) => Number(a.closed) - Number(b.closed) || (a.by ?? '9').localeCompare(b.by ?? '9'));
  return {
    ...roll,
    bookings: outBookings,
    returns: outReturns,
    rollCall,
    events: outEvents,
    lost: outLost,
    food: of('lobby_food')
      .filter(recent)
      .map((e) => ({ unitLabel: String(e.data.unitLabel), note: (e.data.note as string) ?? null, at: e.deviceAt })),
    parking: of('parking_offence')
      .filter(recent)
      .map((e) => ({ plate: String(e.data.plate), place: String(e.data.place), at: e.deviceAt })),
    tasks: outTasks,
    childStops: of('child_stop')
      .filter(recent)
      .map((e) => ({ childId: String(e.data.childId), outcome: e.data.outcome as ChildOutcome, at: e.deviceAt })),
    faceChecked: of('face_check')
      .filter(recent)
      .map((e) => e.subjectId),
  };
}

function addDay(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** The guard on duty at the site at a time, from clock-ins: the one who clocked in last before it and had not left. */
export function guardOnDutyAt<A extends { personId: string; clockIn: IsoDateTime | null; clockOut: IsoDateTime | null }>(
  attendance: A[],
  at: IsoDateTime,
): A | null {
  const t = Date.parse(at);
  const on = attendance
    .filter((a) => a.clockIn && Date.parse(a.clockIn) <= t && (!a.clockOut || Date.parse(a.clockOut) >= t))
    .sort((a, b) => b.clockIn!.localeCompare(a.clockIn!));
  return on[0] ?? null;
}

/**
 * Addition 27: hardware.status items for a site: each CCTV recorder and alarm panel CMS is linked to (body cameras are
 * the guard's, not the estate's, and are left out), plus the site device. A system whose state CMS does not know is
 * left out rather than sent as down. A device not heard from for 10 minutes is offline (rule HOME-CARE).
 */
export function homeHardwareItems(
  systems: { id: string; siteId: string; kind: string; linked: boolean; status: string; lastHeartbeatAt: string | null }[],
  siteId: string,
  deviceLastSeenAt: string | null,
  nowMs: number,
  downMin = 10,
): { hwId: string; kind: 'reader' | 'camera' | 'barrier' | 'guard_device' | 'intercom' | 'other'; online: boolean; lastSeenAt?: string }[] {
  const items: {
    hwId: string;
    kind: 'reader' | 'camera' | 'barrier' | 'guard_device' | 'intercom' | 'other';
    online: boolean;
    lastSeenAt?: string;
  }[] = [];
  for (const s of systems) {
    if (s.siteId !== siteId || !s.linked || s.kind === 'BODYCAM' || s.status === 'unknown') continue;
    items.push({
      hwId: s.id.slice(0, 80),
      kind: s.kind === 'CCTV' ? 'camera' : 'other',
      online: s.status === 'online',
      ...(s.lastHeartbeatAt ? { lastSeenAt: s.lastHeartbeatAt } : {}),
    });
  }
  const online = !!deviceLastSeenAt && nowMs - Date.parse(deviceLastSeenAt) < downMin * 60_000;
  items.push({
    hwId: `device:${siteId}`.slice(0, 80),
    kind: 'guard_device',
    online,
    ...(deviceLastSeenAt ? { lastSeenAt: deviceLastSeenAt } : {}),
  });
  return items.slice(0, 500);
}

const ALARM_WORDS: Record<string, string> = {
  GUARD_SOS: 'Guard SOS',
  PANIC: 'Panic',
  INTRUSION: 'Intrusion',
  FIRE: 'Fire',
  CAMERA_TAMPER: 'Camera tamper',
  LINK_LOST: 'Link lost',
  AI_CCTV: 'Camera analytics',
  AI_SENSOR: 'Sensor analytics',
  VEHICLE_WATCH: 'Vehicle watch',
  CMS_EVENT: 'CMS event',
};

/**
 * Addition 30: cms.event for one acknowledged alarm. Roles only, never a person: the guard's or operator's name, the
 * CMS summary text and notes stay in Prima Secure. `closed` (Prima Secure's own field) is true once CMS closed it.
 */
export function cmsEventPayload(
  a: {
    id: string;
    kind: string;
    at: string;
    ackAt: string | null;
    status: string;
    verdict: 'real' | 'false' | null;
    detection?: { device: string } | null;
  },
  nowAt: string,
): {
  eventId: string;
  kind: string;
  place: string;
  startedAt: string;
  acknowledgedAt: string | null;
  steps: { at: string; what: string; by: 'cms' | 'system' }[];
  closed: boolean;
} {
  const kind = ALARM_WORDS[a.kind] ?? 'CMS event';
  const steps: { at: string; what: string; by: 'cms' | 'system' }[] = [{ at: a.at, what: `${kind} alarm raised`, by: 'system' }];
  if (a.ackAt) steps.push({ at: a.ackAt, what: 'Acknowledged by the CMS operator', by: 'cms' });
  const closed = a.status === 'closed';
  if (closed)
    steps.push({
      at: nowAt,
      what:
        a.verdict === 'real'
          ? 'Closed at CMS: real event, an incident case was opened'
          : a.verdict === 'false'
            ? 'Closed at CMS: false alarm'
            : 'Closed at CMS',
      by: 'cms',
    });
  return {
    eventId: cmsEventIdOf(a.id),
    kind,
    place: (a.detection?.device ?? '').slice(0, 120),
    startedAt: a.at,
    acknowledgedAt: a.ackAt,
    steps,
    closed,
  };
}

/** Prima Home takes event ids up to 80 characters; a longer alarm id is cut and given a short hash so it stays unique. */
export function cmsEventIdOf(alarmId: string): string {
  if (alarmId.length <= 80 && /^[A-Za-z0-9._:-]+$/.test(alarmId)) return alarmId;
  let h = 2166136261;
  for (let i = 0; i < alarmId.length; i++) h = Math.imul(h ^ alarmId.charCodeAt(i), 16777619) >>> 0;
  return `${alarmId.replace(/[^A-Za-z0-9._:-]/g, '_').slice(0, 70)}~${h.toString(36)}`.replace('~', '-');
}
