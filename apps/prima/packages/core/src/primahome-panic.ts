/**
 * Panic, alerts to the guard, the watch list and resident reports at a Prima Home site (docs/prima-home/06; W4.1, W4.2,
 * W4.11, W2.12, W2.13; features D1, D2, K7, K8, K14, B12, B40). Reuses the existing CMS-to-device urgent message, the
 * site alarm list CMS reads, and the case ladder; no second alarm path. Rule HOME-PANIC (Unverified).
 */
import type { Id, IsoDateTime } from './types';
import type { PrimaHomeInboxRow } from './primahome-link';

export type PanicStep =
  'received' | 'acknowledged' | 'escalated' | 'assigned' | 'on_the_way' | 'arrived' | 'help_given' | 'resolved' | 'checked';
export const PANIC_STEPS: PanicStep[] = [
  'received',
  'acknowledged',
  'escalated',
  'assigned',
  'on_the_way',
  'arrived',
  'help_given',
  'resolved',
  'checked',
];
/** Who took a step: a role, never a name (panic.progress). */
export type PanicRole = 'guard' | 'patrol' | 'cms' | 'om';
export type PanicOutcome = 'real' | 'false' | 'test';
export type PanicPlaceKind = 'unit' | 'common_area' | 'gps';

/** A resident's panic as Prima Secure handles it. One row per panicId; steps are added, never removed. */
export interface HomePanic {
  id: Id;
  companyId: Id;
  siteId: Id;
  estateId: string;
  panicId: string;
  unitLabel: string;
  residentName: string;
  phoneMasked: string | null;
  callRef: string | null;
  place: { kind: PanicPlaceKind; label: string; lat: number | null; lng: number | null };
  silent: boolean;
  medicalNote: string | null;
  safeContact: 'call' | 'message' | 'do_not_call';
  /** D7: the monthly test press. Rings the device marked TEST; nothing to CMS, no case. */
  test: boolean;
  pressedAt: IsoDateTime;
  /** The urgent message to the site device, the P1 case and the CMS alarm (only when CMS is on for the site). */
  dispatchId: Id | null;
  caseId: Id | null;
  alarmId: Id | null;
  status: 'ringing' | 'taken' | 'resolved' | 'checked' | 'cancelled';
  /** The five times of the quality bar. */
  times: {
    received: IsoDateTime;
    acknowledged: IsoDateTime | null;
    escalated: IsoDateTime | null;
    arrived: IsoDateTime | null;
    resolved: IsoDateTime | null;
  };
  escalation: { secondAt: IsoDateTime | null; omAt: IsoDateTime | null };
  cancel: { at: IsoDateTime; inWindow: boolean } | null;
  steps: { step: PanicStep; at: IsoDateTime; byRole: PanicRole; outcome?: PanicOutcome; note?: string | null; photoId?: Id | null }[];
  outcome: PanicOutcome | null;
  note: string | null;
  photoId: Id | null;
  /** The guard who took it and closed it: kept here only, never sent to Prima Home. */
  by: { step: PanicStep; personId: Id; staffNo: string; name: string; at: IsoDateTime }[];
}

const str = (v: unknown, max: number) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const optStr = (v: unknown, max: number) => v == null || (typeof v === 'string' && v.length <= max);
const isTime = (v: unknown) => typeof v === 'string' && !Number.isNaN(Date.parse(v));
const optNum = (v: unknown) => v == null || (typeof v === 'number' && Number.isFinite(v));
const ref = (v: unknown) => typeof v === 'string' && /^[A-Za-z0-9_:.-]{1,80}$/.test(v);

/** What a panic.raised must carry; anything else is held bad_payload for a person (and the guard phones the unit). */
export function panicRaisedProblem(p: Record<string, unknown>): string | null {
  if (!ref(p.panicId)) return 'panicId';
  if (!str(p.unitLabel, 40)) return 'unitLabel';
  if (!str(p.residentName, 120)) return 'residentName';
  if (!optStr(p.phoneMasked, 40) || !optStr(p.callRef, 120)) return 'phoneMasked or callRef';
  const place = p.place as Record<string, unknown> | undefined;
  if (
    !place ||
    !['unit', 'common_area', 'gps'].includes(String(place.kind)) ||
    !optStr(place.label, 120) ||
    !optNum(place.lat) ||
    !optNum(place.lng)
  )
    return 'place';
  if (p.silent != null && typeof p.silent !== 'boolean') return 'silent';
  if (!optStr(p.medicalNote, 300)) return 'medicalNote';
  if (p.safeContact != null && !['call', 'message', 'do_not_call'].includes(String(p.safeContact))) return 'safeContact';
  if (!isTime(p.pressedAt)) return 'pressedAt';
  if (p.test != null && typeof p.test !== 'boolean') return 'test';
  return null;
}

export type ResidentReportKind = 'suspicious' | 'guard_service' | 'parcel_lost' | 'parcel_damaged' | 'repair_emergency' | 'other';
export const RESIDENT_REPORT_KINDS: ResidentReportKind[] = [
  'suspicious',
  'guard_service',
  'parcel_lost',
  'parcel_damaged',
  'repair_emergency',
  'other',
];
/** Addition 14 (G1, W7.1 step 3): what the repair emergency is. Guards tell and guide; they never repair. */
export const REPAIR_EMERGENCIES = ['flood', 'fire_smell', 'lift_trapped', 'power_out', 'gas_smell', 'other'] as const;
export type RepairEmergency = (typeof REPAIR_EMERGENCIES)[number];
export const REPAIR_EMERGENCY_LABEL: Record<RepairEmergency, string> = {
  flood: 'Flood or burst pipe',
  fire_smell: 'Smell of burning',
  lift_trapped: 'Someone trapped in a lift',
  power_out: 'Power out',
  gas_smell: 'Smell of gas',
  other: 'Other emergency',
};
export const RESIDENT_REPORT_LABEL: Record<ResidentReportKind, string> = {
  suspicious: 'Something suspicious',
  guard_service: 'Guard service',
  parcel_lost: 'Parcel lost',
  parcel_damaged: 'Parcel damaged',
  repair_emergency: 'Repair emergency',
  other: 'Other',
};

export function residentReportProblem(p: Record<string, unknown>): string | null {
  if (!ref(p.reportId)) return 'reportId';
  if (!optStr(p.unitLabel, 40)) return 'unitLabel';
  if (!str(p.place, 120)) return 'place';
  if (!RESIDENT_REPORT_KINDS.includes(p.kind as ResidentReportKind)) return 'kind';
  if (!str(p.text, 2000)) return 'text';
  if (p.kind === 'repair_emergency' && !(REPAIR_EMERGENCIES as readonly string[]).includes(p.emergency as string)) return 'emergency';
  if (!optStr(p.photoRef, 200)) return 'photoRef';
  if (!isTime(p.at)) return 'at';
  return null;
}

/** case.reply statuses (01). */
export type CaseReplyStatus = 'received' | 'assigned' | 'in_progress' | 'resolved' | 'checked' | 'closed' | 'reopened';

/** A watch-list entry from Prima Home (B12): plate, name and the ID's salted hash; never the ID number. */
export interface HomeWatchEntry {
  entryId: string;
  plate: string | null;
  name: string | null;
  reasonCode: string;
  until: string | null;
  idKind: string | null;
  idLast4: string | null;
  idSalt: string | null;
  idHash: string | null;
  revision: number;
}

export function watchEntryProblem(kind: string, p: Record<string, unknown>): string | null {
  if (!ref(p.entryId)) return 'entryId';
  if (kind === 'watchlist.ended') return null;
  if (!optStr(p.plate, 20) || !optStr(p.name, 120)) return 'plate or name';
  if (!str(p.reasonCode, 40)) return 'reasonCode';
  if (p.until != null && !isTime(p.until)) return 'until';
  if (!optStr(p.idKind, 20) || !(p.idLast4 == null || (typeof p.idLast4 === 'string' && /^[A-Za-z0-9]{1,4}$/.test(p.idLast4))))
    return 'idKind or idLast4';
  if (!optStr(p.idSalt, 64) || !(p.idHash == null || (typeof p.idHash === 'string' && /^[0-9a-f]{64}$/.test(p.idHash))))
    return 'idSalt or idHash';
  if ((p.idHash == null) !== (p.idSalt == null)) return 'idSalt and idHash go together';
  if (!p.plate && !p.name && !p.idHash) return 'an entry needs a plate, a name or an ID';
  return null;
}

/** Normalises a plate the way the gate does (upper case, letters and digits). */
export const watchPlate = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** The site's active watch-list entries from Prima Home, from its saved inbox rows. */
export function homeWatchList(rows: PrimaHomeInboxRow[], nowMs: number): HomeWatchEntry[] {
  const saved = rows
    .filter((r) => r.status === 'saved' && (r.kind === 'watchlist.upserted' || r.kind === 'watchlist.ended'))
    .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt) || a.revision - b.revision);
  const live = new Map<string, HomeWatchEntry>();
  const ended = new Map<string, string>();
  for (const r of saved) {
    const p = r.payload as Record<string, unknown>;
    const id = String(p.entryId);
    if (r.kind === 'watchlist.ended') {
      ended.set(id, r.occurredAt);
      continue;
    }
    const old = live.get(id);
    if (old && old.revision > r.revision) continue;
    // An upsert after the end opens the entry again.
    if (ended.has(id) && ended.get(id)! <= r.occurredAt) ended.delete(id);
    live.set(id, {
      entryId: id,
      plate: typeof p.plate === 'string' && p.plate ? watchPlate(p.plate) : null,
      name: typeof p.name === 'string' && p.name ? p.name : null,
      reasonCode: String(p.reasonCode),
      until: typeof p.until === 'string' ? p.until : null,
      idKind: typeof p.idKind === 'string' ? p.idKind : null,
      idLast4: typeof p.idLast4 === 'string' ? p.idLast4 : null,
      idSalt: typeof p.idSalt === 'string' ? p.idSalt : null,
      idHash: typeof p.idHash === 'string' ? p.idHash : null,
      revision: r.revision,
    });
  }
  return [...live.values()].filter((e) => !ended.has(e.entryId) && (!e.until || Date.parse(e.until) > nowMs));
}

/** A guard's duress PIN (B40): only its hash, set by the guard with their own PIN. Never shown or sent anywhere. */
export interface GuardDuressPin {
  id: Id;
  companyId: Id;
  personId: Id;
  hash: string;
  setAt: IsoDateTime;
}

/** The last time a site device was heard from (W2.13, K14; device.status in 07 reads it). */
export interface HomeDeviceSeen {
  id: Id;
  companyId: Id;
  siteId: Id;
  lastSeenAt: IsoDateTime;
  /** Waiting entries the device reported at its last sync. */
  queuedEntries: number;
  /** The line-down alert raised for the current silence, cleared when the device is heard from again. */
  downSince: IsoDateTime | null;
  alarmId: Id | null;
}

export const PANIC_STEP_LABEL: Record<PanicStep, string> = {
  received: 'Received',
  acknowledged: 'Taken on the site device',
  escalated: 'Escalated',
  assigned: 'Assigned',
  on_the_way: 'On the way',
  arrived: 'Arrived',
  help_given: 'Help given',
  resolved: 'Resolved',
  checked: 'Checked by the OM',
};
