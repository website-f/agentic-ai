/**
 * Keeping location readings past their keep period while an issue is open (Fauzan, 1 Dec 2026, decision card "Keep 12
 * months, holds as proposed"; rule LOCATION-HOLD). The daily clean-up (apps/api/src/purge-locations.ts) deletes guard
 * phone and staff clock readings older than 12 months, except readings that an open hold covers:
 *  - automatic: an open site case keeps the guard phone readings at that site, and an open SOCSO claim or HR case keeps
 *    that person's readings, from a few days before to a few days after the event. The hold lasts as long as the record
 *    stays open, however long that takes.
 *  - manual: HR, the Operations Director, the OGM, ACT, the PDPA officer, PWVSB legal or a group leader keeps one
 *    person's readings for a date range, with a reason (a late complaint, a lawyer's letter). It stays until someone
 *    releases it with a reason.
 * Pure functions only; the service keeps the manual holds and the clean-up job reads the open records.
 */
import { RULES } from './rules';
import type { Case, HrCase, Id, IsoDate, IsoDateTime, LocationHold, SocsoClaim } from './types';

/** A stretch of readings that must be kept: one site's guard phone readings, or one person's readings. */
export type LocationKeepWindow =
  | { kind: 'site'; siteId: Id; from: IsoDate; to: IsoDate; why: string }
  | { kind: 'person'; personId: Id; from: IsoDate; to: IsoDate; why: string };

const DAY = 86_400_000;
const day = (at: IsoDateTime | IsoDate, shiftDays: number): IsoDate =>
  new Date(Date.parse(at.length === 10 ? `${at}T00:00:00Z` : at) + shiftDays * DAY).toISOString().slice(0, 10);

/** Every stretch of readings an open record or an open manual hold keeps. */
export function locationKeepWindows(input: {
  cases: Pick<Case, 'id' | 'ref' | 'siteId' | 'openedAt' | 'status'>[];
  socsoClaims: Pick<SocsoClaim, 'id' | 'personId' | 'incidentAt' | 'status'>[];
  hrCases: Pick<HrCase, 'id' | 'personId' | 'openedAt' | 'status'>[];
  holds: Pick<LocationHold, 'id' | 'personId' | 'from' | 'to' | 'released'>[];
}): LocationKeepWindow[] {
  const { beforeDays, afterDays } = RULES.locationHold.value;
  const out: LocationKeepWindow[] = [];
  for (const c of input.cases)
    if (c.siteId && c.status !== 'closed')
      out.push({
        kind: 'site',
        siteId: c.siteId,
        from: day(c.openedAt, -beforeDays),
        to: day(c.openedAt, afterDays),
        why: `case ${c.ref}`,
      });
  for (const s of input.socsoClaims)
    if (s.status !== 'CLOSED')
      out.push({
        kind: 'person',
        personId: s.personId,
        from: day(s.incidentAt, -beforeDays),
        to: day(s.incidentAt, afterDays),
        why: `SOCSO claim ${s.id}`,
      });
  for (const h of input.hrCases)
    if (h.status === 'open')
      out.push({
        kind: 'person',
        personId: h.personId,
        from: day(h.openedAt, -beforeDays),
        to: day(h.openedAt, afterDays),
        why: `HR case ${h.id}`,
      });
  for (const h of input.holds)
    if (!h.released) out.push({ kind: 'person', personId: h.personId, from: h.from, to: h.to, why: `hold ${h.id}` });
  return out;
}

/**
 * Whether an open record or hold keeps a reading. A guard phone reading carries its person and site; a staff clock
 * reading carries only its account, so the caller passes the person that account belongs to (null when none).
 */
export function locationReadingHeld(
  reading: { capturedAt: IsoDateTime; personId: Id | null; siteId: Id | null },
  windows: LocationKeepWindow[],
): boolean {
  const d = reading.capturedAt.slice(0, 10);
  return windows.some(
    (w) => d >= w.from && d <= w.to && (w.kind === 'site' ? w.siteId === reading.siteId : w.personId === reading.personId),
  );
}
