// Prima Home may open a site gate only for a company that has given its signed, written consent (Fauzan, 4 Dec 2026:
// "3 and 4. Yes", on the Prima Home handover's open item 2: "CMS has no route to open gates or arm panels by design.
// Any Prima Home 'open the gate for my visitor' feature needs the company's written consent per site and a new,
// separately approved route").
//
// The consent is the licensed company's own decision. Its office records the signed letter (who signed, their post,
// the date, the sites it covers, an end date if the letter has one) with the scanned letter attached; a second person
// confirms it: the company manager when someone else recorded it, otherwise the CEO or the COO. Only the confirmed
// version counts. The company manager, the CEO or the COO withdraws it at any time with a reason, and it is off at
// once. With no confirmed consent every site of the company is off (the default).
//
// Every request from Prima Home to open a gate is kept in the gate opening log, allowed or refused, with the reason.
// The company and CMS see the log. Prima Secure answers yes or no and records it; the barrier itself is moved by the
// site's gate system through the CMS gate adaptor, which is a separate change on site with its own go.
import type { Id, IsoDate, IsoDateTime } from './types';

export interface GateConsentPerson {
  userId: Id;
  name: string;
}

/** What the signed letter says. */
export interface GateConsentLetter {
  /** Sites of the company the letter covers. */
  siteIds: Id[];
  /** The person who signed for the company, as on the letter. */
  signedBy: string;
  /** Their post, as on the letter (for example Director, Company Manager). */
  signedRole: string;
  signedOn: IsoDate;
  /** The letter's own end date, if it has one. */
  until: IsoDate | null;
  /** The scanned signed letter (evidence documents). */
  docIds: Id[];
}

export interface GateOpenConsent {
  /** goc-<companyId>: one record per company. */
  id: Id;
  companyId: Id;
  /** The version in force. Null means off for every site of the company. */
  active:
    | (GateConsentLetter & {
        version: number;
        recordedBy: GateConsentPerson;
        confirmedBy: GateConsentPerson;
        confirmedAt: IsoDateTime;
        comment: string;
      })
    | null;
  /** A recorded letter waiting for the second person. */
  pending: (GateConsentLetter & { recordedBy: GateConsentPerson; recordedAt: IsoDateTime; note: string }) | null;
  history: { at: IsoDateTime; by: string; action: 'recorded' | 'confirmed' | 'returned' | 'withdrawn'; note: string }[];
}

/** One request from Prima Home to open a gate, and Prima Secure's answer. Written once, never changed. */
export interface GateOpenRequest {
  /** gop-<companyId>-<clientRef> */
  id: Id;
  companyId: Id;
  siteId: Id;
  /** Prima Home's own reference for the request, so a resend is answered the same and kept once. */
  clientRef: string;
  /** Which gate or barrier, as Prima Home names it. */
  gate: string;
  /** Prima Home's visit or invitation reference; never the visitor's identity. */
  visitRef: string;
  /** Who asked in Prima Home, as a role only: resident, management office or guard. */
  askedBy: 'resident' | 'management' | 'guard';
  requestedAt: IsoDateTime;
  receivedAt: IsoDateTime;
  decision: 'allowed' | 'refused';
  why: string;
  /** The consent version that allowed it. */
  consentVersion: number | null;
}

export type GateConsentCheck = { ok: true; version: number } | { ok: false; why: string };

/** Whether the company's confirmed consent lets Prima Home open a gate at this site today. */
export function gateConsentCovers(consent: GateOpenConsent | null | undefined, siteId: Id, today: IsoDate): GateConsentCheck {
  const a = consent?.active;
  if (!a) return { ok: false, why: 'The company has no confirmed written consent for Prima Home to open gates.' };
  if (!a.siteIds.includes(siteId)) return { ok: false, why: "This site is not in the company's signed consent." };
  if (a.until && today > a.until) return { ok: false, why: `The company's signed consent ended on ${a.until}.` };
  return { ok: true, version: a.version };
}

/** Checks and tidies the letter details typed in. Throws a plain message the screen can show. */
export function checkConsentLetter(
  input: { siteIds?: unknown; signedBy?: unknown; signedRole?: unknown; signedOn?: unknown; until?: unknown },
  companySiteIds: Id[],
  today: IsoDate,
  maxSites: number,
): Omit<GateConsentLetter, 'docIds'> {
  const raw = Array.isArray(input.siteIds) ? input.siteIds.filter((x): x is string => typeof x === 'string') : [];
  const siteIds = [...new Set(raw)];
  if (!siteIds.length) throw new Error('Tick the sites the signed letter covers.');
  if (siteIds.length > maxSites) throw new Error(`A letter covers at most ${maxSites} sites.`);
  const own = new Set(companySiteIds);
  if (siteIds.some((s) => !own.has(s))) throw new Error("Every site must be one of this company's own sites.");
  const signedBy = String(input.signedBy ?? '')
    .trim()
    .slice(0, 120);
  const signedRole = String(input.signedRole ?? '')
    .trim()
    .slice(0, 80);
  if (signedBy.length < 3) throw new Error('Write who signed the letter for the company.');
  if (signedRole.length < 3) throw new Error('Write the post of the person who signed.');
  const signedOn = String(input.signedOn ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(signedOn) || signedOn > today)
    throw new Error('Give the date the letter was signed (not in the future).');
  const until = input.until == null || input.until === '' ? null : String(input.until);
  if (until !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(until) || until < today))
    throw new Error('The end date must be today or later, or left empty.');
  if (until !== null && until < signedOn) throw new Error('The end date is before the signing date.');
  return { siteIds, signedBy, signedRole, signedOn, until };
}
