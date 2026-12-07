/**
 * The Prima Home gate on the site device (docs/prima-home/04-gate-screens.md; Fauzan, 5 Dec 2026 "Go").
 *
 * What Prima Home sends for the gate (passes, QR keys, the unit roll, standing rules, walk-in answers, call outcomes,
 * consents) is kept as it arrived, in the link's write-once inbox (01). This file checks each kind's shape when it
 * arrives and builds the site's current gate picture from the saved rows: the highest revision of each pass, the latest
 * roll, the first answer to each walk-in. Nothing about residents is kept beyond what the messages carry: no phone
 * numbers, and no resident names except the guest name on a pass.
 *
 * Pattern flags (W2.19, B36; rule HOME-GATE-PATTERNS) are rules, not AI. A flag never refuses entry by itself and is
 * never sent to residents.
 */
import { registerInboundHandler, type InboundHandler, type PrimaHomeInboxRow, type PhInKind } from './primahome-link';
import { RULES } from './rules';
import { toMs } from './time';
import type { GateEntry, Id, IsoDateTime } from './types';

// ---------- Shapes of what Prima Home sends (01 message catalogue, additions 1 to 5, 12, 13) ----------

export type HomePassKind = 'guest' | 'regular' | 'party' | 'contractor' | 'rider' | 'goods_out';
export interface HomePass {
  passId: string;
  revision: number;
  unitLabel: string;
  guestName: string;
  plate: string | null;
  purpose: string;
  kind: HomePassKind;
  validFrom: string;
  validTo: string;
  entriesAllowed: number;
  peopleExpected: number | null;
  timeAllowedMin: number | null;
  qrKeyId: string;
  rotationSeed: string;
  codeSalt: string;
  codeHash: string;
  days: number[] | null;
  dailyFrom: string | null;
  dailyTo: string | null;
  flags: string[];
  status: 'active' | 'revoked';
  cancelReason: string | null;
}
export interface HomeUnit {
  unitLabel: string;
  block: string | null;
  floor: string | null;
  noApp: boolean;
  empty: boolean;
  away: boolean;
  plates: string[];
}
export interface HomeQrKey {
  qrKeyId: string;
  alg: 'Ed25519';
  publicKey: string;
  validFrom: string;
  validTo: string | null;
}
export type HomeUnitRule = 'always_ask' | 'let_riders_in' | 'leave_parcels' | 'no_parcels';

/** The site's gate picture as the device holds it. */
export interface HomeGateState {
  passes: HomePass[];
  keys: HomeQrKey[];
  units: HomeUnit[];
  serviceVehicles: { name: string; plate: string | null }[];
  services: string[];
  rules: { unitLabel: string; rule: HomeUnitRule; on: boolean }[];
  walkinAnswers: {
    requestId: string;
    answer: 'yes' | 'no';
    answeredByRole: string | null;
    answeredAt: string;
    receivedAt: string;
    later: { answer: string; answeredAt: string }[];
  }[];
  calls: { requestId: string; unitLabel: string; outcome: string; at: string }[];
  consents: { unitLabel: string; feature: string; unitHasConsent: boolean; at: string }[];
  /** The latest saved row's time: the device's cursor. */
  cursor: string | null;
}

const str = (v: unknown, max: number) => typeof v === 'string' && v.length > 0 && v.length <= max;
const optStr = (v: unknown, max: number) => v == null || (typeof v === 'string' && v.length <= max);
const isTime = (v: unknown) => typeof v === 'string' && !Number.isNaN(Date.parse(v));
const B64U = /^[A-Za-z0-9_-]+$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const PASS_KINDS: HomePassKind[] = ['guest', 'regular', 'party', 'contractor', 'rider', 'goods_out'];
const UNIT_RULES: HomeUnitRule[] = ['always_ask', 'let_riders_in', 'leave_parcels', 'no_parcels'];

/** Why a payload of this kind is not usable, or null. A bad payload is held as `bad_payload` for IT to look at. */
export function homePayloadProblem(kind: PhInKind, p: Record<string, unknown>): string | null {
  switch (kind) {
    case 'pass.upserted': {
      if (!str(p.passId, 64) || !str(p.unitLabel, 40) || !str(p.guestName, 120) || !optStr(p.plate, 20) || !optStr(p.purpose, 200))
        return 'pass ids, unit or guest name';
      if (!PASS_KINDS.includes(p.kind as HomePassKind)) return 'pass kind';
      if (!isTime(p.validFrom) || !isTime(p.validTo) || Date.parse(String(p.validTo)) < Date.parse(String(p.validFrom)))
        return 'pass times';
      if (!Number.isInteger(p.entriesAllowed) || (p.entriesAllowed as number) < 1 || (p.entriesAllowed as number) > 1000)
        return 'entries allowed';
      if (
        !str(p.qrKeyId, 80) ||
        !str(p.rotationSeed, 64) ||
        !B64U.test(String(p.rotationSeed)) ||
        !str(p.codeSalt, 64) ||
        !/^[0-9a-f]{64}$/.test(String(p.codeHash ?? ''))
      )
        return 'QR or code';
      if (p.days != null && (!Array.isArray(p.days) || p.days.some((d) => !Number.isInteger(d) || d < 0 || d > 6))) return 'days';
      if ((p.dailyFrom != null && !HHMM.test(String(p.dailyFrom))) || (p.dailyTo != null && !HHMM.test(String(p.dailyTo))))
        return 'daily hours';
      if (p.flags != null && (!Array.isArray(p.flags) || p.flags.some((f) => !str(f, 60)))) return 'flags';
      return null;
    }
    case 'pass.cancelled':
      return str(p.passId, 64) ? null : 'passId';
    case 'walkin.answer':
      if (!str(p.requestId, 64) || (p.answer !== 'yes' && p.answer !== 'no') || !isTime(p.answeredAt)) return 'requestId, answer or time';
      return null;
    case 'unit.rule':
      return str(p.unitLabel, 40) && UNIT_RULES.includes(p.rule as HomeUnitRule) && typeof p.on === 'boolean' ? null : 'unit rule';
    case 'units.roll': {
      if (!Array.isArray(p.units) || p.units.length > 20000) return 'units';
      for (const u of p.units as Record<string, unknown>[])
        if (!u || !str(u.unitLabel, 40) || (u.plates != null && !Array.isArray(u.plates))) return 'unit line';
      if (p.serviceVehicles != null && !Array.isArray(p.serviceVehicles)) return 'service vehicles';
      return null;
    }
    case 'passkeys.update': {
      if (!Array.isArray(p.keys) || !p.keys.length || p.keys.length > 20) return 'keys';
      for (const k of p.keys as Record<string, unknown>[])
        if (
          !k ||
          !str(k.qrKeyId, 80) ||
          k.alg !== 'Ed25519' ||
          !str(k.publicKey, 100) ||
          !B64U.test(String(k.publicKey)) ||
          !isTime(k.validFrom)
        )
          return 'key line';
      return null;
    }
    case 'call.placed':
      return str(p.requestId, 64) && str(p.unitLabel, 40) && str(p.outcome, 40) ? null : 'call';
    case 'consent.withdrawn':
      return str(p.unitLabel, 40) && str(p.feature, 40) && isTime(p.at) ? null : 'consent';
    default:
      return 'kind';
  }
}

/** The gate kinds this file applies. Each is kept in the inbox as it arrived; the device reads the picture from there. */
export const HOME_GATE_IN_KINDS: PhInKind[] = [
  'pass.upserted',
  'pass.cancelled',
  'walkin.answer',
  'unit.rule',
  'units.roll',
  'passkeys.update',
  'call.placed',
  'consent.withdrawn',
];

const keepAsArrived: InboundHandler = async ({ env }) => {
  const problem = homePayloadProblem(env.kind as PhInKind, env.payload ?? {});
  return problem ? { status: 'held', reason: 'bad_payload' } : { status: 'saved' };
};
for (const k of HOME_GATE_IN_KINDS) registerInboundHandler(k, keepAsArrived);

/** Builds the site's gate picture from its saved inbox rows (status saved only; held and stale rows never count). */
export function homeGateState(rows: PrimaHomeInboxRow[], nowMs: number): HomeGateState {
  const saved = rows
    .filter((r) => r.status === 'saved' && HOME_GATE_IN_KINDS.includes(r.kind as PhInKind))
    .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt) || a.revision - b.revision);
  const days = RULES.homeGate.value.syncPassDays;
  const passes = new Map<string, HomePass>();
  const cancels = new Map<string, { at: string; reason: string | null }>();
  let roll: PrimaHomeInboxRow | null = null;
  let keys: PrimaHomeInboxRow | null = null;
  const rules = new Map<string, { unitLabel: string; rule: HomeUnitRule; on: boolean; rev: number }>();
  const answers = new Map<string, HomeGateState['walkinAnswers'][number]>();
  const calls: HomeGateState['calls'] = [];
  const consents = new Map<string, HomeGateState['consents'][number]>();
  for (const r of saved) {
    const p = r.payload as Record<string, unknown>;
    switch (r.kind) {
      case 'pass.upserted': {
        const old = passes.get(String(p.passId));
        if (old && old.revision >= r.revision) break;
        passes.set(String(p.passId), {
          passId: String(p.passId),
          revision: r.revision,
          unitLabel: String(p.unitLabel),
          guestName: String(p.guestName),
          plate: (p.plate as string) ?? null,
          purpose: String(p.purpose ?? ''),
          kind: p.kind as HomePassKind,
          validFrom: String(p.validFrom),
          validTo: String(p.validTo),
          entriesAllowed: Number(p.entriesAllowed),
          peopleExpected: p.peopleExpected == null ? null : Number(p.peopleExpected),
          timeAllowedMin: p.timeAllowedMin == null ? null : Number(p.timeAllowedMin),
          qrKeyId: String(p.qrKeyId),
          rotationSeed: String(p.rotationSeed),
          codeSalt: String(p.codeSalt),
          codeHash: String(p.codeHash),
          days: (p.days as number[]) ?? null,
          dailyFrom: (p.dailyFrom as string) ?? null,
          dailyTo: (p.dailyTo as string) ?? null,
          flags: ((p.flags as string[]) ?? []).slice(0, 20),
          status: 'active',
          cancelReason: null,
          // Kept to compare with a cancel that came before a newer revision.
          ...({ occurredAt: r.occurredAt } as object),
        } as HomePass);
        break;
      }
      case 'pass.cancelled':
        cancels.set(String(p.passId), { at: r.occurredAt, reason: typeof p.reason === 'string' ? p.reason.slice(0, 200) : null });
        break;
      case 'units.roll':
        if (!roll || r.revision >= roll.revision) roll = r;
        break;
      case 'passkeys.update':
        if (!keys || r.revision >= keys.revision) keys = r;
        break;
      case 'unit.rule': {
        const k = `${p.unitLabel}|${p.rule}`;
        const old = rules.get(k);
        if (!old || r.revision >= old.rev)
          rules.set(k, { unitLabel: String(p.unitLabel), rule: p.rule as HomeUnitRule, on: p.on === true, rev: r.revision });
        break;
      }
      case 'walkin.answer': {
        // Two different answers: the first one stands; later ones are shown but not used (V3 change to W2.2).
        const id = String(p.requestId);
        const first = answers.get(id);
        if (!first)
          answers.set(id, {
            requestId: id,
            answer: p.answer as 'yes' | 'no',
            answeredByRole: typeof p.answeredByRole === 'string' ? p.answeredByRole : null,
            answeredAt: String(p.answeredAt),
            receivedAt: r.receivedAt,
            later: [],
          });
        else first.later.push({ answer: String(p.answer), answeredAt: String(p.answeredAt) });
        break;
      }
      case 'call.placed':
        calls.push({
          requestId: String(p.requestId),
          unitLabel: String(p.unitLabel),
          outcome: String(p.outcome).slice(0, 40),
          at: r.occurredAt,
        });
        break;
      case 'consent.withdrawn':
        consents.set(`${p.unitLabel}|${p.feature}`, {
          unitLabel: String(p.unitLabel),
          feature: String(p.feature),
          unitHasConsent: p.unitHasConsent === true,
          at: String(p.at),
        });
        break;
    }
  }
  for (const [id, c] of cancels) {
    const pass = passes.get(id) as (HomePass & { occurredAt?: string }) | undefined;
    if (pass && (!pass.occurredAt || c.at >= pass.occurredAt)) {
      pass.status = 'revoked';
      pass.cancelReason = c.reason;
    }
  }
  // Passes valid today and tomorrow (and those still running); old ones stay in the inbox, not on the device.
  const from = nowMs - 86_400_000;
  const to = nowMs + days * 86_400_000;
  const list = [...passes.values()]
    .filter((p) => Date.parse(p.validTo) >= from && Date.parse(p.validFrom) <= to)
    .map((p) => {
      const { occurredAt: _o, ...rest } = p as HomePass & { occurredAt?: string };
      return rest as HomePass;
    });
  const rp = (roll?.payload ?? {}) as Record<string, unknown>;
  const units = ((rp.units as Record<string, unknown>[]) ?? []).map((u) => ({
    unitLabel: String(u.unitLabel),
    block: typeof u.block === 'string' ? u.block : null,
    floor: u.floor == null ? null : String(u.floor),
    noApp: u.noApp === true,
    empty: u.empty === true,
    away: u.away === true,
    plates: ((u.plates as unknown[]) ?? []).filter((x): x is string => typeof x === 'string').slice(0, 10),
  }));
  const kp = (keys?.payload ?? {}) as Record<string, unknown>;
  return {
    passes: list,
    keys: ((kp.keys as Record<string, unknown>[]) ?? []).map((k) => ({
      qrKeyId: String(k.qrKeyId),
      alg: 'Ed25519' as const,
      publicKey: String(k.publicKey),
      validFrom: String(k.validFrom),
      validTo: typeof k.validTo === 'string' ? k.validTo : null,
    })),
    units,
    serviceVehicles: ((rp.serviceVehicles as Record<string, unknown>[]) ?? [])
      .filter((v) => v && typeof v.name === 'string')
      .map((v) => ({ name: String(v.name).slice(0, 80), plate: typeof v.plate === 'string' ? v.plate : null })),
    services: ((rp.services as unknown[]) ?? []).filter((x): x is string => typeof x === 'string'),
    rules: [...rules.values()].map(({ rev: _r, ...x }) => x),
    walkinAnswers: [...answers.values()],
    calls,
    consents: [...consents.values()],
    cursor: saved.length ? saved[saved.length - 1].receivedAt : null,
  };
}

// ---------- Pattern flags (W2.19, B36; rule HOME-GATE-PATTERNS) ----------

/** The codes a pattern flag can carry. */
export const HOME_PATTERN_CODES = [
  'id_many_names',
  'plate_many_drivers',
  'person_many_units',
  'unit_many_invites',
  'unit_empty_or_away',
  'night_entry',
  'pass_shown_twice',
  'pass_not_valid_at_server',
  'device_unsure',
] as const;

/**
 * Pattern codes for a new Prima Home entry, from the site's recent entries and its gate picture. Rules only; the guard
 * still decides and the entry is never refused for a flag.
 */
export function homePatterns(
  e: {
    at: IsoDateTime;
    visitorName: string | null;
    idKind: string | null;
    idLast4: string | null;
    plate: string | null;
    unitLabel: string;
    passId: string | null;
  },
  recent: Pick<GateEntry, 'id' | 'inAt' | 'visitor' | 'vehicle' | 'home'>[],
  state: Pick<HomeGateState, 'passes' | 'units'>,
): string[] {
  const r = RULES.homeGatePatterns.value;
  const at = toMs(e.at);
  const codes = new Set<string>();
  const within = (days: number) => recent.filter((x) => at - toMs(x.inAt) <= days * 86_400_000 && toMs(x.inAt) <= at);
  const norm = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const win = within(r.lookbackDays);
  if (e.idLast4 && e.idKind) {
    const same = win.filter((x) => x.visitor && x.visitor.idKind === e.idKind && x.visitor.idLast4 === e.idLast4);
    if (e.visitorName && same.some((x) => norm(x.visitor!.name) !== norm(e.visitorName))) codes.add('id_many_names');
    const units = new Set(
      within(r.unitsPerPersonDays)
        .filter((x) => x.visitor && x.visitor.idKind === e.idKind && x.visitor.idLast4 === e.idLast4 && x.home)
        .map((x) => x.home!.unitLabel),
    );
    units.add(e.unitLabel);
    if (units.size >= r.unitsPerPerson) codes.add('person_many_units');
  }
  if (e.plate) {
    const p = norm(e.plate);
    const drivers = new Set(
      win
        .filter((x) => x.vehicle && norm(x.vehicle.plate) === p && x.visitor?.idLast4)
        .map((x) => `${x.visitor!.idKind}:${x.visitor!.idLast4}`),
    );
    if (e.idLast4) drivers.add(`${e.idKind}:${e.idLast4}`);
    if (drivers.size >= 2) codes.add('plate_many_drivers');
  }
  const day = new Date(at + 8 * 3_600_000).toISOString().slice(0, 10);
  const invites = state.passes.filter(
    (p) => p.unitLabel === e.unitLabel && new Date(Date.parse(p.validFrom) + 8 * 3_600_000).toISOString().slice(0, 10) === day,
  ).length;
  if (invites >= r.invitesPerUnitDay) codes.add('unit_many_invites');
  const unit = state.units.find((u) => u.unitLabel === e.unitLabel);
  if (unit && (unit.empty || unit.away)) codes.add('unit_empty_or_away');
  const hm = new Date(at + 8 * 3_600_000).toISOString().slice(11, 16);
  if (hm >= r.nightFrom && hm < r.nightTo) codes.add('night_entry');
  if (e.passId) {
    const pass = state.passes.find((p) => p.passId === e.passId);
    const used = recent.filter((x) => x.home?.passId === e.passId).length;
    if (pass && used >= pass.entriesAllowed) codes.add('pass_shown_twice');
  }
  return [...codes];
}

/** The walk-in request id for a device reference. */
export function walkinRequestId(siteId: Id, clientRef: string): string {
  return `wr-${siteId}-${clientRef}`.slice(0, 64).replace(/[^A-Za-z0-9_-]/g, '-');
}
