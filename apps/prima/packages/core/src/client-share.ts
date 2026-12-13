import type { IsoDate } from './types';
import type { IsoDateTime } from './types';
import type { Id } from './types';

// Client portal, first step (Fauzan, 3 Nov 2026: "Shared report links first"). The company manager makes a read-only,
// expiring link for one client covering one period. Whoever opens it sees only that client's own sites: no Prima
// sign-in, no staff or guard names, no case descriptions, no money owed. A link can be revoked at any time.

/** Longest a link may stay open, in days. */
export const SHARE_MAX_DAYS = 30;
/** Longest period one link may cover, in days. */
export const SHARE_MAX_PERIOD_DAYS = 92;

export interface ClientShareLink {
  id: Id;
  /** Who at the client receives it, by role or name: kept for the audit, never shown on the page. */
  recipient: string;
  from: IsoDate;
  to: IsoDate;
  expiresOn: IsoDate;
  by: string;
  byId: Id;
  at: IsoDateTime;
  revokedBy: string | null;
  revokedAt: IsoDateTime | null;
  revokeReason: string | null;
  views: number;
  lastViewAt: IsoDateTime | null;
  /** Feedback and requests the client sent through this link today (client portal, A7): at most SHARE_MAX_POSTS_PER_DAY. */
  posts?: { on: IsoDate; n: number } | null;
}

/** Who a client's own feedback or request is recorded as. */
export const SHARE_CLIENT_ACTOR = 'Client (report link)';
/** Client portal (A7, Fauzan 11 Nov 2026): what a client may send through one link in one day. */
export const SHARE_MAX_POSTS_PER_DAY = 5;
/** Request kinds a client may choose on the link page (the rest are recorded by Operations). */
export const SHARE_REQUEST_KINDS = ['more_guards', 'fewer_guards', 'temporary', 'schedule', 'other'] as const;

/** Case kinds a client may see on its own report. Staffing, identity, arms and compliance cases stay internal. */
export const SHARE_CASE_LABEL: Record<string, string> = {
  INCIDENT: 'Incident',
  SOS: 'Emergency alert',
  COMPLAINT: 'Complaint',
};

/** What the page shows a client. Built only from the client's own sites and period. */
export interface ClientShareReport {
  clientName: string;
  companyName: string;
  from: IsoDate;
  to: IsoDate;
  expiresOn: IsoDate;
  generatedAt: IsoDateTime;
  sites: { name: string; patrolScans: number; visits: number }[];
  incidents: { ref: string; on: IsoDate; site: string; kind: string; severity: string; status: 'Open' | 'In hand' | 'Resolved' }[];
  invoices: { period: string; amount: number; sentOn: IsoDate | null }[];
  reports: string[];
  /** Months whose report PDF the client can download from the link. */
  reportFiles?: string[];
  /** Whether the client may send feedback and requests from this page. */
  canSend?: boolean;
  /**
   * The client's requests (sent through a link or logged by staff for it): still open, or closed in the last SHARE_REQUEST_DAYS days (idea 3,
   * Fauzan 12 Dec 2026). note is the closer's words only when they ticked "Show this note to the client".
   */
  requests?: {
    id: Id;
    on: IsoDate;
    kind: string;
    what: string;
    status: 'Open' | 'Done' | 'Not taken forward';
    closedOn: IsoDate | null;
    note: string;
    rated: boolean;
  }[];
}

/** How long a closed request stays on the client's link page. */
export const SHARE_REQUEST_DAYS = 90;

/** What the client reads for a closed request when the closer did not tick "Show this note to the client". */
export const SHARE_REQUEST_STANDARD = {
  done: 'Done.',
  declined: 'Not taken forward. Please contact your account manager.',
} as const;

/** A share link is usable on `today` when it is not revoked and not past its expiry date. */
export function shareLinkLive(l: Pick<ClientShareLink, 'revokedAt' | 'expiresOn'>, today: IsoDate): boolean {
  return !l.revokedAt && today <= l.expiresOn;
}

/**
 * Invoices and monthly reports are kept per month (YYYY-MM). A month is listed on a link only when the whole month lies
 * inside the link's period, so a link for 20 to 26 October never shows the October invoice as if it covered those days.
 */
export function monthInsidePeriod(period: string, from: IsoDate, to: IsoDate): boolean {
  if (!/^\d{4}-\d{2}$/.test(period)) return false;
  const [y, m] = period.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${period}-01` >= from && `${period}-${String(last).padStart(2, '0')}` <= to;
}
