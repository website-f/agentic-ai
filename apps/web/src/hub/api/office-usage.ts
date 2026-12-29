/**
 * P155 (Fitri, 1 Dec 2026): Sign-in and usage. Typed calls to the office's report of who can sign in, who signed in
 * and really uses the system (screen time), who has not used it yet and who has trouble signing in
 * (apps/api/agentic/api/routers/signin_usage.py). Owners, global admins, IT support, management and HR (members.manage).
 */
import { savedLang } from '../i18n';
import { OfficeError, officeFetch, type Held, type OfficeAccessKind, type OfficeRole } from './office';

export type UsagePeriod = 'today' | '7d' | '30d' | 'month' | 'last_month' | 'custom';
export type UsageState = 'active' | 'signed_in_idle' | 'never_signed_in' | 'cannot_sign_in' | 'has_issues';
export type UsageIssue = 'failed_signins' | 'locked' | 'microsoft_error' | 'password_not_used' | 'twofa_due' | 'prima_relink';
export type UsageStatus = 'can_sign_in' | 'never_signed_in' | 'signed_in_not_active' | 'active' | 'issues' | 'locked' | 'disabled';
export type TwoFactorState = 'on' | 'required_not_set' | 'off';
/** P158: a public mailbox (outlook.com, gmail.com ...: the office's PERSONAL_DOMAINS) or the company's own. */
export type EmailKind = 'personal' | 'company';

/** P219: one member and the staff clock (kept by Prima) and their log-in (kept here). */
export interface MemberStatusRow {
  user_id: string;
  clock: 'clocks' | 'ready' | 'never_signed_in' | 'off' | 'not_needed' | 'closed' | 'second' | 'unknown';
  clock_text: string;
  first_clock_at: string | null;
  last_clock_at: string | null;
  days_clocked: number;
  clocked_today: boolean;
  login: 'signed_in' | 'never' | 'off';
  last_login_at: string | null;
  last_used_at: string | null;
}

export interface UsageRow {
  user_id: string;
  name: string;
  email: string;
  role: OfficeRole;
  company_id: string | null;
  company: string | null;
  department_id: string | null;
  department: string | null;
  job_title: string | null;
  access: OfficeAccessKind;
  is_active: boolean;
  microsoft_linked: boolean;
  email_code: boolean;
  own_password: boolean;
  two_factor: TwoFactorState;
  last_login_at: string | null;
  last_seen_at: string | null;
  active_seconds: number;
  days_active: number;
  prima_calls: number;
  office_calls: number;
  first_prima_at: string | null;
  failed_attempts: number;
  last_failure_reason: string | null;
  last_failure_at: string | null;
  last_ok_attempt_at: string | null;
  locked: boolean;
  microsoft_status: string | null;
  microsoft_error: string | null;
  /** P158: the sign-in email's domain ("outlook.com") and its kind. Older offices leave them out. */
  email_domain?: string;
  email_kind?: EmailKind;
  /** P158b: their work email, their Microsoft 365 accounts (not the disconnected ones) and how many need reconnecting. */
  work_email?: string | null;
  ms_accounts?: number;
  ms_trouble?: number;
  /** P161: the Microsoft 365 accounts they bound (lower case) and whether someone else here bound one of them. */
  ms_emails?: string[];
  ms_shared?: boolean;
  /** P208: their successful sign-ins in the period, by method, the last one's method, and the Microsoft account their
   * Microsoft sign-in is linked to. Older offices leave them out. */
  ok_signins?: number;
  signins_by?: Partial<Record<UsageAttempt['method'], number>>;
  last_method?: UsageAttempt['method'] | null;
  ms_signin_email?: string | null;
  ms_signin_tenant?: 'personal' | 'organization' | '';
  state: UsageState;
  issues: UsageIssue[];
  statuses: UsageStatus[];
}

/** P158b: one Microsoft 365 account a person connected. */
export interface MsAccount {
  id: string;
  email: string;
  display_name: string;
  label: string;
  /** Their main account (AI, Teams, Prima use it); the others are extras. */
  main: boolean;
  kind: EmailKind;
  /** personal: a personal Microsoft account; organization: a work or school account; '' unknown. */
  tenant: 'personal' | 'organization' | '';
  status: string;
  last_error: string | null;
  last_sync_at: string | null;
  connected_at: string | null;
  signs_in: boolean;
}

/** P158b: what of Microsoft 365 a person is bound to. */
export interface MsBindings {
  signin_linked: boolean;
  signin_tenant: 'personal' | 'organization' | '';
  signin_email: string | null;
  work_email: string | null;
  accounts: MsAccount[];
}

export interface UsageSummary {
  everyone: number;
  can_sign_in: number;
  active: number;
  signed_in_not_active: number;
  never_signed_in: number;
  issues: number;
  locked: number;
  disabled: number;
  active_seconds: number;
  personal_email?: number;
  company_email?: number;
}

export interface UsagePeriodOut {
  key: UsagePeriod;
  start: string;
  end: string;
  days: number;
  timezone: string;
}

export interface UnknownTry {
  email: string;
  attempts: number;
  last_at: string;
  reason: string;
}

export interface UsageOut {
  period: UsagePeriodOut;
  summary: UsageSummary;
  items: UsageRow[];
  total: number;
  page: number;
  page_size: number;
  unknown: UnknownTry[];
  /** Each sign-in reason code in plain English. */
  reasons: Record<string, string>;
  /** P158: each sign-in email domain in scope with how many people use it (most first). */
  domains?: { domain: string; kind: EmailKind; count: number }[];
  /** P158: the domains the office counts as personal email (one list, kept in the office). */
  personal_domains?: string[];
  /** P161: the domains of the bound Microsoft 365 accounts (people per domain) and each account with its people. */
  ms_domains?: { domain: string; kind: EmailKind; count: number }[];
  ms_bound?: { email: string; domain: string; count: number }[];
}

export interface UsageAttempt {
  id: number;
  ts: string;
  method: 'password' | 'code' | '2fa' | 'microsoft' | 'reset';
  ok: boolean;
  reason: string;
  reason_text: string;
  ip: string | null;
  user_agent: string | null;
}

export interface UsageAuditRow {
  id: number;
  ts: string;
  action: string;
  actor: string;
  note: string | null;
}

export interface UsageDay {
  day: string;
  active_seconds: number;
  beats: number;
  first_at: string | null;
  last_at: string | null;
  prima_calls: number;
  office_calls: number;
}

export interface UsageLog {
  period: UsagePeriodOut;
  person: UsageRow;
  attempts: UsageAttempt[];
  attempts_total: number;
  page: number;
  page_size: number;
  audit: UsageAuditRow[];
  days: UsageDay[];
  /** P158b: their Microsoft 365 bindings (older offices leave it out). */
  microsoft?: MsBindings | null;
}

/** The report's filters, as the office takes them (empty values are left out). */
export interface UsageFilters {
  period: UsagePeriod;
  from?: string;
  to?: string;
  q?: string;
  company?: string;
  department?: string;
  role?: string;
  access?: string;
  status?: string;
  state?: string;
  issue?: string;
  twofa?: string;
  microsoft?: string;
  seen?: string;
  /** P158: personal | company. */
  email_kind?: string;
  /** P158: email domains, a comma list ("outlook.com,gmail.com"). `company` and `department` take a comma list too. */
  domain?: string;
  /** P158b: has | none | trouble (accounts that need reconnecting); P161: shared (bound by someone else too). */
  m365?: string;
  /** P161: the bound Microsoft 365 accounts' domains, and the accounts themselves (comma lists). */
  ms_domain?: string;
  ms_account?: string;
  /** P158b: set | none. */
  work_email?: string;
  sort?: string;
  dir?: 'asc' | 'desc';
}

/** P208: what a custom report can hold, and the ready-made reports (their column keys). */
export interface ReportColumns {
  columns: { key: string; label: string }[];
  presets: Record<string, string[]>;
}

/** P208: a custom report: its columns (keys, in order), a ready-made one, and its title (the file's name). */
export interface ReportChoice {
  columns?: string[];
  preset?: string;
  title?: string;
}

/** Everyone in one call: the screen's table searches, filters, sorts and pages them itself. */
export const ALL = 1000;

function query(f: UsageFilters & { page?: number; page_size?: number }): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  return p.toString();
}

export const usage = {
  /** P158b: a person's Microsoft 365 bindings, and an admin removing one (IT support's change is held: Held). */
  microsoft: (userId: string) => officeFetch<MsBindings>('GET', `/api/members/${encodeURIComponent(userId)}/microsoft`),
  removeMsAccount: (userId: string, accountId: string) =>
    officeFetch<MsBindings | Held>(
      'DELETE',
      `/api/members/${encodeURIComponent(userId)}/microsoft-accounts/${encodeURIComponent(accountId)}`,
    ),
  removeWorkEmail: (userId: string) => officeFetch<MsBindings | Held>('DELETE', `/api/members/${encodeURIComponent(userId)}/work-email`),
  list: (f: UsageFilters, page = 1, pageSize = ALL) =>
    officeFetch<UsageOut>('GET', `/api/members/usage?${query({ ...f, page, page_size: pageSize })}`),
  log: (userId: string, f: Pick<UsageFilters, 'period' | 'from' | 'to'>, page = 1) =>
    officeFetch<UsageLog>('GET', `/api/members/usage/${encodeURIComponent(userId)}/log?${query({ ...f, page, page_size: 50 })}`),
  /** P208: the columns and ready-made reports a custom report can use. */
  columns: () => officeFetch<ReportColumns>('GET', '/api/members/usage/columns'),
  /** The Excel or CSV file of the rows the filters find (every page), saved by the browser; P208: a custom report's
   * columns, and the number of people in the file (null from an older office). */
  download: async (kind: 'xlsx' | 'csv', f: UsageFilters, report: ReportChoice = {}): Promise<number | null> => {
    const extra: Record<string, string> = {};
    if (report.columns?.length) extra.columns = report.columns.join(',');
    if (report.preset) extra.preset = report.preset;
    if (report.title?.trim()) extra.title = report.title.trim();
    return save(`/api/members/usage/report.${kind}?${query({ ...f, ...extra })}`, `sign-in-and-usage.${kind}`);
  },
  /** P219: can each member clock in, have they logged in (for the Members list). */
  status: () => officeFetch<{ items: MemberStatusRow[]; prima: boolean }>('GET', '/api/members/status'),
  /** P219: the two Excel files HR asked for: who can clock in, and who has logged in. */
  statusFile: (which: 'clock-in' | 'log-in') => save(`/api/members/status/${which}.xlsx`, `${which}-status.xlsx`),
};

/** A file of the office, saved by the browser under the office's own name; the number of people in it when it says so. */
async function save(url: string, fallback: string): Promise<number | null> {
  let res: Response;
  try {
    res = await fetch(url, {
      credentials: 'same-origin',
      headers: { 'x-lang': savedLang() === 'en' ? 'en' : 'ms' },
    });
  } catch {
    throw new OfficeError('Could not reach the office. Check your connection and try again.', 0, 'network');
  }
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { message?: unknown; code?: unknown } | null;
    const message = typeof data?.message === 'string' && data.message ? data.message : `The office refused (${res.status}).`;
    throw new OfficeError(message, res.status, typeof data?.code === 'string' ? data.code : '');
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? fallback;
  const file = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = file;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(file), 10_000);
  const rows = Number(res.headers.get('x-report-rows'));
  return res.headers.has('x-report-rows') && Number.isFinite(rows) ? rows : null;
}
