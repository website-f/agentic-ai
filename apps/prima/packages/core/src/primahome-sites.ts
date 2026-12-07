/**
 * A Prima Secure site tied to one Prima Home estate (docs/prima-home/02-site-link-and-switch.md; Master Plan V3 Part 4.1,
 * 4.2, 4.6; Fauzan, 5 Dec 2026 "Go"). Rule PRIMAHOME-SITE.
 *
 *   1. The OM covering the site asks to tie it to a Prima Home estate (the estate id pasted from Prima Home's estate
 *      page) from a date, with a reason.
 *   2. The company manager approves or refuses with a comment, never their own request.
 *   3. IT adds the key scope (PRIMAHOME_IN_KEYS_JSON). Messages for the site are applied only while a tie is active on
 *      the message's Malaysia date and the key covers the site and estate; otherwise they are held `no_site_tie`.
 *   4. The OM turns "Prima Home screens on this site device" on or off with a reason (off by default), next to the
 *      gate check-in switch. Messages are kept either way; the device shows Prima Home screens only while it is on.
 *   5. When the site changes hands or the contract ends, the OM or the company manager ends the tie on a date; messages
 *      for that company stop from the next day, and the screen reminds IT to take the old key scope out.
 * One open tie per site and one per estate. A row keeps its site, estate, company and request; a change is a new row.
 * Needs module db/modules/primahome-link-v1.sql (prima.primahome_sites).
 */
import { registerInboundGate } from './primahome-link';
import { RULES } from './rules';
import { addDays, dateOf, fromMs } from './time';
import type { Id, IsoDate, IsoDateTime } from './types';

export type PrimaHomeSiteStatus = 'requested' | 'refused' | 'active' | 'ended';

export interface PrimaHomeSite {
  /** `phs-` and 8 letters or digits. */
  id: Id;
  companyId: Id;
  siteId: Id;
  siteCode: string;
  siteName: string;
  /** Prima Home's estate id, pasted from its estate page. */
  estateId: string;
  from: IsoDate;
  /** Last day the tie holds; null = open. */
  until: IsoDate | null;
  status: PrimaHomeSiteStatus;
  reason: string;
  requestedBy: string;
  requestedById: Id;
  requestedAt: IsoDateTime;
  decidedBy: string | null;
  decidedById: Id | null;
  decidedAt: IsoDateTime | null;
  decisionNote: string | null;
  /** "Prima Home screens on this site device": off until the OM turns it on. */
  screensOn: boolean;
  screensLog: { on: boolean; by: string; byId: Id; at: IsoDateTime; reason: string }[];
  endedBy: string | null;
  endedById: Id | null;
  endedAt: IsoDateTime | null;
  endReason: string | null;
  /** IT took the company's key scope out of PRIMAHOME_IN_KEYS_JSON after the tie ended. */
  keyScopeRemovedAt: IsoDateTime | null;
  keyScopeRemovedBy: string | null;
}

export const ESTATE_ID = /^[A-Za-z0-9._:-]{3,120}$/;

/** Whether a tie holds on a Malaysia date. */
export function tieHolds(t: PrimaHomeSite, date: IsoDate): boolean {
  // An ended tie still holds up to its last day.
  return (t.status === 'active' || t.status === 'ended') && t.from <= date && (t.until === null || date <= t.until);
}

/** A tie that still counts for "one open tie per site and per estate": asked, or active and not ended before today. */
export function tieOpen(t: PrimaHomeSite, today: IsoDate): boolean {
  return t.status === 'requested' || ((t.status === 'active' || t.status === 'ended') && (t.until === null || t.until >= today));
}

/** The tie of a site on a date, if any. */
export function tieOn(ties: PrimaHomeSite[], siteId: Id, date: IsoDate): PrimaHomeSite | null {
  return ties.find((t) => t.siteId === siteId && tieHolds(t, date)) ?? null;
}

/** IT still has to take a company's key scope out: the tie ended and the reminder is due. */
export function keyScopeReminderDue(t: PrimaHomeSite, today: IsoDate): boolean {
  return (
    t.status === 'ended' && !t.keyScopeRemovedAt && !!t.until && today >= addDays(t.until, RULES.primaHomeSite.value.keyRemovalReminderDays)
  );
}

/** The Malaysia date of an ISO time. */
export function mytDate(iso: string): IsoDate {
  return dateOf(fromMs(Date.parse(iso)));
}

// Inbound messages are applied only while an active tie matches the company, site and estate on the message's date.
registerInboundGate(async ({ store, env }) => {
  if (store.hasTable && !(await store.hasTable('primaHomeSites'))) return 'no_site_tie';
  const ties = (await store.list('primaHomeSites', { companyId: env.companyId, siteId: env.siteId })) as PrimaHomeSite[];
  const t = tieOn(ties, env.siteId, mytDate(env.occurredAt));
  return t && t.estateId === env.estateId && t.companyId === env.companyId ? null : 'no_site_tie';
});
