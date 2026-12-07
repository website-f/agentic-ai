/**
 * The parcel desk at a Prima Home site (docs/prima-home/05; W3.1 to W3.5). Prima Home is master for parcel custody:
 * the site device records what the guard did (parcel.event) and holds only the salt and hash of each collection code
 * (parcel.code), so a hand-over works with no internet. Rule HOME-PARCEL.
 */
import { registerInboundHandler, type InboundHandler, type PrimaHomeInboxRow } from './primahome-link';
import type { Id, IsoDate, IsoDateTime } from './types';

export type HomeParcelEventKind =
  'received' | 'collected' | 'exception' | 'correction' | 'shift_count' | 'returned' | 'refused_rule' | 'locked';
export const HOME_PARCEL_EVENTS: HomeParcelEventKind[] = [
  'received',
  'collected',
  'exception',
  'correction',
  'shift_count',
  'returned',
  'refused_rule',
  'locked',
];
export type ParcelCollectorRole = 'resident' | 'family' | 'helper' | 'other';
export const PARCEL_COLLECTOR_ROLES: ParcelCollectorRole[] = ['resident', 'family', 'helper', 'other'];
export const PARCEL_UNIT_NOT_KNOWN = 'unit_not_known';

/** One thing the guard did with a parcel. Write-once; the guard's details stay here and never go to Prima Home. */
export interface HomeParcelEvent {
  id: Id;
  companyId: Id;
  siteId: Id;
  estateId: string;
  clientRef: string;
  /** The device's intake id for `received`, or Prima Home's id once a code arrived. Null for a shift count. */
  parcelId: string | null;
  event: HomeParcelEventKind;
  unitLabel: string | null;
  shelf: string | null;
  large: boolean;
  cold: boolean;
  /** The label photo, masked on the device before it was sent; the unmasked picture never leaves the phone. */
  maskedPhotoId: Id | null;
  collectedByRole: ParcelCollectorRole | null;
  collectedByName: string | null;
  shiftCount: { expected: number; confirmed: number; missing: string[] } | null;
  courierName: string | null;
  slipPhotoId: Id | null;
  /** For a correction: the collection it reopens. */
  correctsEventId: Id | null;
  note: string;
  deviceAt: IsoDateTime;
  serverAt: IsoDateTime;
  sentLate: boolean;
  by: { personId: Id; staffNo: string; name: string };
  keepUntil: IsoDate;
}

export type ParcelStatus = 'on_shelf' | 'collected' | 'returned' | 'locked' | 'refused';

export interface ParcelOnRecord {
  /** The device's intake id (the record's own key). */
  intakeId: string;
  /** Prima Home's id, once its code arrived. */
  homeId: string | null;
  unitLabel: string;
  shelf: string | null;
  large: boolean;
  cold: boolean;
  receivedAt: IsoDateTime;
  status: ParcelStatus;
  missing: boolean;
  exceptions: number;
  lastCollected: { eventId: Id; at: IsoDateTime } | null;
  code: { salt: string; codeHash: string; attemptsLeft: number | null } | null;
}

const hex64 = (v: unknown) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const ref = (v: unknown) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(v);

/** What a parcel.code must carry; anything else is held bad_payload for a person. */
export function parcelCodeProblem(p: Record<string, unknown>): string | null {
  if (!ref(p.parcelId)) return 'parcelId';
  if (p.intakeId != null && !ref(p.intakeId)) return 'intakeId';
  if (typeof p.unitLabel !== 'string' || !p.unitLabel || p.unitLabel.length > 40) return 'unitLabel';
  if (typeof p.salt !== 'string' || !p.salt || p.salt.length > 64) return 'salt';
  if (!hex64(p.codeHash)) return 'codeHash';
  if (p.attemptsLeft != null && !(Number.isInteger(p.attemptsLeft) && Number(p.attemptsLeft) >= 0)) return 'attemptsLeft';
  return null;
}
const keepCode: InboundHandler = async ({ env }) =>
  parcelCodeProblem(env.payload ?? {}) ? { status: 'held', reason: 'bad_payload' } : { status: 'saved' };
registerInboundHandler('parcel.code', keepCode);

/** The site's parcels from its events and the codes Prima Home sent, in the order things happened. */
export function parcelShelf(events: HomeParcelEvent[], inbox: PrimaHomeInboxRow[]): ParcelOnRecord[] {
  const parcels = new Map<string, ParcelOnRecord>();
  const alias = new Map<string, string>();
  const codes = inbox
    .filter((r) => r.kind === 'parcel.code' && r.status === 'saved')
    .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt) || a.revision - b.revision);
  for (const c of codes) {
    const p = c.payload as Record<string, unknown>;
    if (typeof p.intakeId === 'string') alias.set(String(p.parcelId), p.intakeId);
  }
  const keyOf = (id: string | null) => (id ? (alias.get(id) ?? id) : null);
  // Same server second (a fast hand-over and its reopen): the device's own time, then intake first and a correction
  // after the hand-over it corrects.
  const rank = (e: HomeParcelEvent) => (e.event === 'received' ? 0 : e.event === 'correction' ? 2 : 1);
  for (const e of [...events].sort(
    (a, b) => a.serverAt.localeCompare(b.serverAt) || a.deviceAt.localeCompare(b.deviceAt) || rank(a) - rank(b) || a.id.localeCompare(b.id),
  )) {
    if (e.event === 'received' && e.parcelId) {
      parcels.set(e.parcelId, {
        intakeId: e.parcelId,
        homeId: null,
        unitLabel: e.unitLabel ?? PARCEL_UNIT_NOT_KNOWN,
        shelf: e.shelf,
        large: e.large,
        cold: e.cold,
        receivedAt: e.deviceAt,
        status: 'on_shelf',
        missing: false,
        exceptions: 0,
        lastCollected: null,
        code: null,
      });
      continue;
    }
    if (e.event === 'shift_count') {
      for (const m of e.shiftCount?.missing ?? []) {
        const x = parcels.get(keyOf(m) ?? '');
        if (x) x.missing = true;
      }
      for (const x of parcels.values())
        if (x.status === 'on_shelf' && !(e.shiftCount?.missing ?? []).some((m) => keyOf(m) === x.intakeId)) x.missing = false;
      continue;
    }
    const x = parcels.get(keyOf(e.parcelId) ?? '');
    if (!x) continue;
    if (e.event === 'collected') {
      x.status = 'collected';
      x.lastCollected = { eventId: e.id, at: e.deviceAt };
    } else if (e.event === 'correction') {
      // A correction reopens only the hand-over it names, so a later hand-over in the same second is not undone.
      if (e.correctsEventId && x.lastCollected && x.lastCollected.eventId !== e.correctsEventId) continue;
      x.status = 'on_shelf';
      x.lastCollected = null;
    } else if (e.event === 'returned') x.status = 'returned';
    else if (e.event === 'locked') x.status = 'locked';
    else if (e.event === 'exception') x.exceptions += 1;
  }
  for (const c of codes) {
    const p = c.payload as Record<string, unknown>;
    const x = parcels.get(keyOf(String(p.parcelId)) ?? '');
    if (!x) continue;
    x.homeId = String(p.parcelId);
    if (typeof p.unitLabel === 'string' && x.unitLabel === PARCEL_UNIT_NOT_KNOWN) x.unitLabel = p.unitLabel;
    x.code = { salt: String(p.salt), codeHash: String(p.codeHash), attemptsLeft: p.attemptsLeft == null ? null : Number(p.attemptsLeft) };
    if (x.code.attemptsLeft === 0 && x.status === 'on_shelf') x.status = 'locked';
  }
  return [...parcels.values()].sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
}

/** Finds a parcel by either of its ids. */
export function parcelById(list: ParcelOnRecord[], id: string): ParcelOnRecord | undefined {
  return list.find((p) => p.intakeId === id || p.homeId === id);
}
