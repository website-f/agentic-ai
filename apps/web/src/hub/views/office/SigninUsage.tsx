/**
 * P155 (Fitri, 1 Dec 2026: "in prima add one page to list out all users, and then their status of logged in, which can
 * log in already and actually used this and their screen time and their logs, and then who are not used this system
 * yet, and then who are having issues on logging in ... advanced datatables with advanced filters and reports and can
 * export as well"): Members and organization > Sign-in and usage.
 *
 * P158 (Fitri, 2 Dec 2026: "add one more filter to see who's logged in that use @outlook.com so there we know who use
 * company email to log in and who is not ... make this fully flexible. and the datatables make it super responsive ...
 * make it advanced, and then the filter make it pop out instead of too much dropdown"):
 * - Sign-in email: personal (outlook.com, gmail.com ...: the office's PERSONAL_DOMAINS) or company, and each domain with
 *   its count. Both combine with every other filter, and the Excel/CSV follow them (the office filters the files).
 * - Every filter sits in one Filters panel (a side sheet on a computer, a bottom sheet on a phone) with sections, option
 *   pills with live counts and searchable multi-picks; the chosen ones show as removable chips under the toolbar. The
 *   last filters, sort, page size and density are kept in this browser.
 * - The table is drawn here (not DataTable): sticky heading and name column, a person cell, state dots, screen-time bars,
 *   compact issue chips, sort, density, column chooser, pages, ticks with "Email a sign-in password" for the ticked.
 *   1280 px and wider: every chosen column; 760 to 1280 px: name, state, last seen, screen time and issues; narrower:
 *   one card per person.
 *
 * Still here from P155: the cards pick a filter, the period, Refresh, Excel, CSV, Print report, each person's log (sign-in
 * tries, history, screen time per day, the quick fixes) and the emails nobody here has that tried to sign in.
 * Screen time is counted from a heartbeat the office and Prima send once a minute while the person really uses the
 * screen (activity-beat.ts); it starts from 1 Dec 2026, so earlier days show sign-ins only.
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowClockwiseIcon,
  AtIcon,
  BuildingsIcon,
  CaretDownIcon,
  CaretLeftIcon,
  CaretRightIcon,
  CaretUpDownIcon,
  CaretUpIcon,
  ColumnsIcon,
  DotsThreeVerticalIcon,
  EnvelopeSimpleIcon,
  FileCsvIcon,
  FileXlsIcon,
  FunnelSimpleIcon,
  LinkBreakIcon,
  ListDashesIcon,
  TrashIcon,
  PrinterIcon,
  RowsIcon,
  SlidersHorizontalIcon,
  UserListIcon,
  XIcon,
} from '@phosphor-icons/react';
import { heldText, office } from '../../api/office';
import {
  ALL,
  usage,
  type EmailKind,
  type MsAccount,
  type MsBindings,
  type TwoFactorState,
  type UsageAttempt,
  type UsageFilters,
  type UsageIssue,
  type UsagePeriod,
  type UsageRow,
  type UsageState,
  type UsageStatus,
} from '../../api/office-usage';
import { countLine, fold, pageButtons, pageRange, words } from '../../datatable-model';
import { activateDrawer } from '../../drawer-focus';
import { useBackClose } from '../../back-close';
import { Avatar, Card, Empty, Facts, Search, Stat, Stats } from '../../kit';
import { Chip, Drawer, ErrorNotice, Loading, useLoad, useToast, type Tone } from '../../ui';
import { EmailSignin, ResetMicrosoft } from './Members';
import { PersonAiUse } from './PersonAiUse';
import { CustomReport } from './CustomReport';
import { ConfirmDialog, roleLabel, usePowers } from './shared';
import '../../styles/signin-usage.css';

// ---------- Words ----------

const PERIODS: { id: UsagePeriod; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
  { id: 'month', label: 'This month' },
  { id: 'last_month', label: 'Last month' },
  { id: 'custom', label: 'Custom dates' },
];

export const STATE_TEXT: Record<UsageState, string> = {
  active: 'Active',
  signed_in_idle: 'Signed in but idle',
  never_signed_in: 'Never signed in',
  cannot_sign_in: 'Switched off',
  has_issues: 'Having issues',
};
const STATE_TONE: Record<UsageState, Tone> = {
  active: 'ok',
  signed_in_idle: 'neutral',
  never_signed_in: 'unknown',
  cannot_sign_in: 'neutral',
  has_issues: 'crit',
};
const STATE_ORDER: UsageState[] = ['active', 'signed_in_idle', 'never_signed_in', 'cannot_sign_in', 'has_issues'];
const STATUS_TEXT: Record<UsageStatus, string> = {
  can_sign_in: 'Can sign in',
  active: 'Active in the period',
  signed_in_not_active: 'Signed in but idle',
  never_signed_in: 'Never signed in',
  issues: 'Having issues',
  locked: 'Locked now',
  disabled: 'Switched off',
};
const ISSUE_TEXT: Record<UsageIssue, string> = {
  failed_signins: 'Sign-ins failing',
  locked: 'Locked now',
  microsoft_error: 'Microsoft connection stopped',
  password_not_used: 'Emailed password not used',
  twofa_due: 'Two-step sign-in not set up',
  prima_relink: 'Prima account waits to update',
};
/** The table's compact chips; the full words show on hover and in the log. */
const ISSUE_SHORT: Record<UsageIssue, string> = {
  failed_signins: 'Sign-ins failing',
  locked: 'Locked',
  microsoft_error: 'Microsoft stopped',
  password_not_used: 'Password not used',
  twofa_due: 'Two-step not set',
  prima_relink: 'Prima update waits',
};
const ISSUE_HELP: Record<UsageIssue, string> = {
  failed_signins: 'Their sign-ins failed in this period and none worked since.',
  locked: 'Too many wrong passwords or codes. It opens again by itself within 15 minutes, or email them a sign-in password.',
  microsoft_error: 'Their Microsoft connection stopped. They sign in with Microsoft again to fix it.',
  password_not_used: 'A sign-in password was emailed to them and they have not signed in yet. Ask them to look in Junk too.',
  twofa_due: 'Two-step sign-in is required of them and not set up yet. They are asked to set it up when they sign in.',
  prima_relink: 'Their Prima account is brought up to date the next time they open Prima.',
};
const issueTone = (i: UsageIssue): Tone => (i === 'locked' || i === 'failed_signins' ? 'crit' : 'warn');
const TWO_FACTOR_TEXT: Record<TwoFactorState, string> = { on: 'On', required_not_set: 'Required, not set up', off: 'Off' };
const KIND_TEXT: Record<EmailKind, string> = { personal: 'Personal email', company: 'Company email' };
const KIND_SHORT: Record<EmailKind, string> = { personal: 'Personal', company: 'Company' };
const ACCESS_TEXT: Record<string, string> = { agentic: 'Office and Prima', prima_only: 'Prima only' };
const M365_TEXT: Record<string, string> = { has: 'Has accounts', none: 'None', trouble: 'Needs reconnecting', shared: 'Shared with others' };
const MS_STATUS: Record<string, { text: string; tone: Tone }> = {
  connected: { text: 'Connected', tone: 'ok' },
  reconnect_needed: { text: 'Needs reconnecting', tone: 'warn' },
  error: { text: 'Stopped with an error', tone: 'crit' },
  disconnected: { text: 'Disconnected', tone: 'neutral' },
  pending: { text: 'Waiting for approval', tone: 'info' },
};
const METHOD_TEXT: Record<UsageAttempt['method'], string> = {
  password: 'Password',
  code: 'Emailed password',
  '2fa': 'Two-step code',
  microsoft: 'Microsoft',
  reset: 'Password reset',
};
const AUDIT_TEXT: Record<string, string> = {
  'auth.login': 'Signed in',
  'auth.password_changed': 'Changed their password',
  'auth.password_reset': 'Reset their password',
  'auth.2fa_recovery_used': 'Used a recovery code',
  'auth.2fa_enabled': 'Turned on two-step sign-in',
  'auth.2fa_disabled': 'Turned off two-step sign-in',
  'auth.2fa_reset': 'Two-step sign-in was reset',
};
const SEEN: { value: string; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: '7d', label: 'In the last 7 days' },
  { value: '30d', label: 'In the last 30 days' },
  { value: 'older', label: 'Over 30 days ago' },
  { value: 'never', label: 'Never' },
];

// ---------- Small helpers ----------

/** "3 h 20 min", "45 min", "2 h"; nothing is a dash. */
export function screenTime(seconds: number): string {
  const mins = Math.floor((seconds || 0) / 60);
  if (!mins) return '–';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h && m) return `${h} h ${m} min`;
  return h ? `${h} h` : `${m} min`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n: number) => String(n).padStart(2, '0');

/** A moment in this device's time: "1 Dec 2026, 14:05". */
function when(t: string | null | undefined): string {
  if (!t) return '–';
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return '–';
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** "5 min ago", "3 h ago", "2 days ago". */
function ago(t: string | null | undefined, now: number): string {
  if (!t) return 'Never';
  const s = Math.max(0, (now - new Date(t).getTime()) / 1000);
  if (s < 90) return 'Just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  const days = Math.round(s / 86400);
  return days === 1 ? 'Yesterday' : `${days} days ago`;
}

function lastAny(r: UsageRow): number | null {
  const ts = [r.last_seen_at, r.last_login_at].filter(Boolean).map((t) => new Date(t as string).getTime());
  return ts.length ? Math.max(...ts) : null;
}

function seenBucket(r: UsageRow, now: number): string[] {
  const last = lastAny(r);
  if (last == null) return ['never'];
  const days = (now - last) / 86_400_000;
  const out: string[] = [];
  if (new Date(last).toDateString() === new Date(now).toDateString()) out.push('today');
  if (days <= 7) out.push('7d');
  if (days <= 30) out.push('30d');
  else out.push('older');
  return out;
}

/** "Chrome on Windows" from a browser's user agent. */
function browserOf(ua: string | null): string {
  if (!ua) return '';
  const app = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  return [app, os].filter(Boolean).join(' on ') || 'Other browser';
}

function ways(r: UsageRow): string[] {
  const out: string[] = [];
  if (r.microsoft_linked) out.push('Microsoft');
  if (r.own_password) out.push('Own password');
  else out.push('Temporary password');
  if (r.email_code) out.push('Emailed password');
  return out;
}

/** The sign-in email's domain: the office's, or worked out here for an older office. */
function domainOf(r: UsageRow): string {
  if (r.email_domain) return r.email_domain;
  const at = r.email.lastIndexOf('@');
  return at >= 0 ? r.email.slice(at + 1).trim().toLowerCase() : '';
}

function kindOf(r: UsageRow, personal: ReadonlySet<string>): EmailKind {
  return r.email_kind ?? (personal.has(domainOf(r)) ? 'personal' : 'company');
}

function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches);
  useEffect(() => {
    const m = window.matchMedia?.(query);
    if (!m) return;
    const set = () => setOn(m.matches);
    set();
    m.addEventListener?.('change', set);
    return () => m.removeEventListener?.('change', set);
  }, [query]);
  return on;
}

// ---------- Filters ----------

/** P159 (Fitri, 2 Dec 2026: "multi select ... like we want to see never signed in and switched off only"): every
 * filter is a list. Within a group the picks add up (any of them); across groups each narrows the others. */
interface Filters {
  status: string[];
  state: string[];
  seen: string[];
  email_kind: string[];
  domain: string[];
  microsoft: string[];
  m365: string[];
  work_email: string[];
  ms_domain: string[];
  ms_account: string[];
  twofa: string[];
  company: string[];
  department: string[];
  role: string[];
  access: string[];
  issue: string[];
}
type Key = keyof Filters;
const NO_FILTERS: Filters = { status: [], state: [], seen: [], email_kind: [], domain: [], microsoft: [], m365: [], work_email: [], ms_domain: [], ms_account: [], twofa: [], company: [], department: [], role: [], access: [], issue: [] };
const KEYS = Object.keys(NO_FILTERS) as Key[];

/** One person, with what the filters, search and sort read worked out once. */
interface Person {
  r: UsageRow;
  domain: string;
  kind: EmailKind;
  seen: string[];
  hay: string;
}

function valuesOf(p: Person, k: Key): string[] {
  const r = p.r;
  switch (k) {
    case 'status':
      return r.statuses;
    case 'state':
      return [r.state];
    case 'seen':
      return p.seen;
    case 'email_kind':
      return [p.kind];
    case 'domain':
      return [p.domain];
    case 'microsoft':
      return [r.microsoft_linked ? 'yes' : 'no'];
    case 'm365':
      return [(r.ms_accounts ?? 0) > 0 ? 'has' : 'none', ...((r.ms_trouble ?? 0) > 0 ? ['trouble'] : []), ...(r.ms_shared ? ['shared'] : [])];
    case 'work_email':
      return [r.work_email ? 'set' : 'none'];
    case 'ms_domain':
      return [...new Set((r.ms_emails ?? []).map((e) => e.slice(e.lastIndexOf('@') + 1)))];
    case 'ms_account':
      return r.ms_emails ?? [];
    case 'twofa':
      return [r.two_factor];
    case 'company':
      return [r.company_id ?? 'none'];
    case 'department':
      return [r.department_id ?? 'none'];
    case 'role':
      return [r.role];
    case 'access':
      return [r.access];
    case 'issue':
      return r.issues;
  }
}

function passes(p: Person, k: Key, f: Filters): boolean {
  const want = f[k];
  return !want.length || valuesOf(p, k).some((v) => want.includes(v));
}

/**
 * The rows the search and every filter let through, and for each filter how many people each of its options would
 * find with the other filters kept (so the panel's numbers always say what a click will show).
 */
function narrow(people: Person[], f: Filters, q: string): { found: Person[]; counts: Record<Key, Map<string, number>> } {
  const counts = Object.fromEntries(KEYS.map((k) => [k, new Map<string, number>()])) as Record<Key, Map<string, number>>;
  const ws = words(q);
  const found: Person[] = [];
  const tally = (p: Person, k: Key) => {
    const m = counts[k];
    for (const v of new Set(valuesOf(p, k))) m.set(v, (m.get(v) ?? 0) + 1);
  };
  for (const p of people) {
    if (ws.length && !ws.every((w) => p.hay.includes(w))) continue;
    const failed = KEYS.filter((k) => !passes(p, k, f));
    if (failed.length === 0) {
      found.push(p);
      for (const k of KEYS) tally(p, k);
    } else if (failed.length === 1) tally(p, failed[0]);
  }
  return { found, counts };
}

function activeCount(f: Filters): number {
  return KEYS.reduce((n, k) => n + f[k].length, 0);
}

/** The panel's choices as the office's filters, so the Excel and CSV hold exactly the rows on screen. */
function serverFilters(base: Pick<UsageFilters, 'period' | 'from' | 'to'>, f: Filters, q: string, sort: string, dir: 'asc' | 'desc'): UsageFilters {
  const list = (v: string[]) => (v.length ? v.join(',') : undefined);
  return {
    ...base,
    q,
    status: list(f.status),
    state: list(f.state),
    seen: list(f.seen),
    email_kind: list(f.email_kind),
    domain: list(f.domain),
    microsoft: list(f.microsoft),
    m365: list(f.m365),
    work_email: list(f.work_email),
    ms_domain: list(f.ms_domain),
    ms_account: list(f.ms_account),
    twofa: list(f.twofa),
    company: list(f.company),
    department: list(f.department),
    role: list(f.role),
    access: list(f.access),
    issue: list(f.issue),
    sort: SERVER_SORT[sort] ?? 'name',
    dir,
  };
}

// ---------- What this browser keeps: filters, sort, page size, density, columns ----------

type Density = 'comfortable' | 'compact';
interface View {
  f: Filters;
  sort: string;
  dir: 'asc' | 'desc';
  size: number;
  density: Density;
}
const VIEW_KEY = 'prima.signin-usage.view';
const SIZES = [25, 50, 100];
const DEFAULT_VIEW: View = { f: NO_FILTERS, sort: 'name', dir: 'asc', size: 25, density: 'comfortable' };

function loadView(): View {
  try {
    const raw = localStorage.getItem(VIEW_KEY);
    const v = raw ? (JSON.parse(raw) as Partial<View>) : null;
    if (!v || typeof v !== 'object') return DEFAULT_VIEW;
    const f = { ...NO_FILTERS };
    const src = (v.f ?? {}) as Record<string, unknown>;
    for (const k of KEYS) {
      const x = src[k];
      const slot = f as unknown as Record<string, string | string[]>;
      // A view saved before P159 holds one value per group: it becomes a list of one.
      slot[k] = Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : typeof x === 'string' && x ? [x] : [];
    }
    return {
      f,
      sort: typeof v.sort === 'string' ? v.sort : 'name',
      dir: v.dir === 'desc' ? 'desc' : 'asc',
      size: SIZES.includes(Number(v.size)) ? Number(v.size) : 25,
      density: v.density === 'compact' ? 'compact' : 'comfortable',
    };
  } catch {
    return DEFAULT_VIEW; // a private window: the usual view
  }
}

function saveView(v: View) {
  try {
    localStorage.setItem(VIEW_KEY, JSON.stringify(v));
  } catch {
    // not kept: fine
  }
}

const OPTIONAL: { id: string; label: string; on: boolean }[] = [
  { id: 'email_kind', label: 'Email type', on: true },
  { id: 'company', label: 'Company', on: true },
  { id: 'department', label: 'Department', on: false },
  { id: 'role', label: 'Role', on: false },
  { id: 'access', label: 'Access', on: false },
  { id: 'last_login', label: 'Last sign-in', on: true },
  { id: 'last_seen', label: 'Last seen', on: true },
  { id: 'screen_time', label: 'Screen time', on: true },
  { id: 'days_active', label: 'Days active', on: false },
  { id: 'failed', label: 'Failed sign-ins', on: true },
  { id: 'issues', label: 'Issues', on: true },
  { id: 'ways', label: 'Sign-in ways', on: false },
  { id: 'two_factor', label: 'Two-step sign-in', on: false },
  { id: 'm365', label: 'Microsoft 365', on: true },
  { id: 'work_email', label: 'Work email', on: false },
  { id: 'first_prima', label: 'First opened Prima', on: false },
  { id: 'prima_calls', label: 'Prima calls', on: false },
];
/** 760 to 1280 px wide: only these (and the name). */
const CORE = new Set(['state', 'last_seen', 'screen_time', 'issues']);
const COLS_KEY = 'prima.signin-usage.columns';
const COLS_KEY_2 = 'prima.signin-usage.columns.v2';

function useColumnChoice(): [Set<string>, (id: string, on: boolean) => void, () => void] {
  const defaults = () => new Set(OPTIONAL.filter((c) => c.on).map((c) => c.id));
  const [shown, setShown] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem(COLS_KEY_2);
      const ids = raw ? (JSON.parse(raw) as unknown) : null;
      if (Array.isArray(ids)) return new Set(ids.filter((x): x is string => typeof x === 'string'));
      // P155's choice: kept, with the new Email type column added.
      const old = localStorage.getItem(COLS_KEY);
      const was = old ? (JSON.parse(old) as unknown) : null;
      if (Array.isArray(was)) return new Set([...was.filter((x): x is string => typeof x === 'string'), 'email_kind', 'm365']);
    } catch {
      // private window: the defaults
    }
    return defaults();
  });
  const keep = (next: Set<string>) => {
    setShown(next);
    try {
      localStorage.setItem(COLS_KEY_2, JSON.stringify([...next]));
    } catch {
      // not kept: fine
    }
  };
  const toggle = (id: string, on: boolean) => {
    const next = new Set(shown);
    if (on) next.add(id);
    else next.delete(id);
    keep(next);
  };
  return [shown, toggle, () => keep(defaults())];
}

function ColumnChooser({ shown, toggle, reset, narrow: isNarrow }: { shown: Set<string>; toggle: (id: string, on: boolean) => void; reset: () => void; narrow: boolean }) {
  const box = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const away = (e: PointerEvent) => {
      const d = box.current;
      if (d?.open && !d.contains(e.target as Node)) d.open = false;
    };
    const esc = (e: KeyboardEvent) => {
      const d = box.current;
      if (e.key === 'Escape' && d?.open) {
        d.open = false;
        d.querySelector('summary')?.focus();
      }
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, []);
  return (
    <details ref={box} className="su-cols">
      <summary className="btn btn-sm" aria-label="Columns">
        <ColumnsIcon size={16} aria-hidden="true" />
        <span className="su-hide-sm">Columns</span>
      </summary>
      <div className="su-cols-menu" role="group" aria-label="Columns to show">
        {isNarrow && <p className="su-cols-note">This screen is narrow, so only name, state, last seen, screen time and issues show. Wider screens show the rest.</p>}
        {OPTIONAL.map((c) => (
          <label key={c.id} className="su-check">
            <input type="checkbox" checked={shown.has(c.id)} onChange={(e) => toggle(c.id, e.target.checked)} />
            {c.label}
          </label>
        ))}
        <button type="button" className="btn btn-ghost btn-sm" onClick={reset}>
          Back to the usual columns
        </button>
      </div>
    </details>
  );
}

// ---------- The table's columns ----------

interface Col {
  id: string;
  label: string;
  /** What it sorts by; none: a plain heading. Empty values go last either way round. */
  sort?: (p: Person) => string | number | null;
  /** Numbers and times start high when first sorted. */
  desc?: boolean;
  align?: 'right';
  cell: (p: Person) => ReactNode;
}

/** The office's sort names for the files (the same order as the table). */
const SERVER_SORT: Record<string, string> = {
  name: 'name',
  email_kind: 'email_kind',
  state: 'state',
  company: 'company',
  department: 'department',
  role: 'role',
  last_login: 'last_login',
  last_seen: 'last_seen',
  screen_time: 'screen_time',
  days_active: 'days_active',
  failed: 'failed',
  first_prima: 'first_prima',
  prima_calls: 'prima_calls',
  m365: 'm365',
  work_email: 'work_email',
  // P208b: the office sorts these too now (before, the file fell back to the name).
  access: 'access',
  two_factor: 'two_factor',
};

function sortPeople(people: Person[], col: Col | undefined, dir: 'asc' | 'desc'): Person[] {
  const byName = [...people].sort((a, b) => a.r.name.localeCompare(b.r.name, 'en', { sensitivity: 'base' }) || a.r.user_id.localeCompare(b.r.user_id));
  if (!col?.sort || col.id === 'name') return dir === 'desc' && col?.id === 'name' ? byName.reverse() : byName;
  const key = col.sort;
  const have = byName.filter((p) => key(p) != null && key(p) !== '');
  const empty = byName.filter((p) => key(p) == null || key(p) === '');
  const sign = dir === 'desc' ? -1 : 1;
  have.sort((a, b) => {
    const x = key(a) as string | number;
    const y = key(b) as string | number;
    if (typeof x === 'number' && typeof y === 'number') return (x - y) * sign;
    return String(x).localeCompare(String(y), 'en', { sensitivity: 'base', numeric: true }) * sign;
  });
  return [...have, ...empty];
}

function TimeAgo({ t, now, never = 'Never' }: { t: string | null; now: number; never?: string }) {
  if (!t) return <span className="muted">{never}</span>;
  return (
    <time dateTime={t} title={when(t)}>
      {ago(t, now)}
    </time>
  );
}

function StateDot({ state }: { state: UsageState }) {
  return (
    <span className="su-state" data-state={state}>
      <i className="su-dot" aria-hidden="true" />
      {STATE_TEXT[state]}
    </span>
  );
}

function KindTag({ kind, short }: { kind: EmailKind; short?: boolean }) {
  return (
    <span className="su-kind" data-kind={kind} title={KIND_TEXT[kind]}>
      {kind === 'company' ? <BuildingsIcon size={12} weight="bold" aria-hidden="true" /> : <AtIcon size={12} weight="bold" aria-hidden="true" />}
      {short ? KIND_SHORT[kind] : KIND_TEXT[kind]}
    </span>
  );
}

function Email({ p }: { p: Person }) {
  const at = p.r.email.lastIndexOf('@');
  if (at < 0)
    return (
      <span className="su-email" data-no-translate>
        {p.r.email}
      </span>
    );
  return (
    <span className="su-email" data-no-translate title={p.r.email}>
      <span className="su-email-local">{p.r.email.slice(0, at)}</span>
      <span className="su-email-domain" data-kind={p.kind}>
        @{p.r.email.slice(at + 1)}
      </span>
    </span>
  );
}

function IssueChips({ issues, max = 2 }: { issues: UsageIssue[]; max?: number }) {
  if (!issues.length) return <span className="muted">–</span>;
  const shown = issues.slice(0, max);
  const rest = issues.slice(max);
  return (
    <span className="su-issues">
      {shown.map((i) => (
        <span key={i} className="su-issue" data-tone={issueTone(i)} title={`${ISSUE_TEXT[i]}. ${ISSUE_HELP[i]}`}>
          {ISSUE_SHORT[i]}
        </span>
      ))}
      {rest.length > 0 && (
        <span className="su-issue" data-tone="more" title={rest.map((i) => ISSUE_TEXT[i]).join(', ')}>
          +{rest.length}
        </span>
      )}
    </span>
  );
}

function ScreenBar({ secs, peak }: { secs: number; peak: number }) {
  const pct = peak > 0 ? Math.max(secs ? 3 : 0, Math.round((secs / peak) * 100)) : 0;
  return (
    <span className="su-st">
      <span className="su-st-text">{screenTime(secs)}</span>
      <span className="su-st-track" aria-hidden="true">
        <span className="su-st-fill" style={{ width: `${pct}%` }} />
      </span>
    </span>
  );
}

// ---------- A row's menu (drawn on top of the page so the table's scroll box never cuts it) ----------

interface MenuItem {
  label: string;
  icon: ReactNode;
  onClick: () => void;
}

function RowMenu({ name, items }: { name: string; items: MenuItem[] }) {
  const [at, setAt] = useState<{ top: number; right: number; up: boolean } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const close = (focus = true) => {
    setAt(null);
    if (focus) btn.current?.focus();
  };
  useEffect(() => {
    if (!at) return;
    menu.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const away = (e: PointerEvent) => {
      if (!menu.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setAt(null);
    };
    const gone = () => setAt(null);
    document.addEventListener('pointerdown', away);
    window.addEventListener('resize', gone);
    window.addEventListener('scroll', gone, true);
    return () => {
      document.removeEventListener('pointerdown', away);
      window.removeEventListener('resize', gone);
      window.removeEventListener('scroll', gone, true);
    };
  }, [at]);
  const open = () => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const up = r.bottom + 48 * items.length + 24 > window.innerHeight;
    setAt({ top: up ? r.top - 4 : r.bottom + 4, right: Math.max(8, window.innerWidth - r.right), up });
  };
  const onKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const list = [...(menu.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      list[(i + 1) % list.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      list[(i - 1 + list.length) % list.length]?.focus();
    } else if (e.key === 'Tab') close(false);
  };
  return (
    <>
      <button
        ref={btn}
        type="button"
        className="su-icon-btn"
        aria-label={`More for ${name}`}
        aria-haspopup="menu"
        aria-expanded={!!at}
        onClick={(e) => {
          e.stopPropagation();
          if (at) close();
          else open();
        }}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <DotsThreeVerticalIcon size={18} weight="bold" aria-hidden="true" />
      </button>
      {at &&
        createPortal(
          <div
            ref={menu}
            className="su-menu"
            role="menu"
            aria-label={`More for ${name}`}
            style={at.up ? { bottom: window.innerHeight - at.top, right: at.right } : { top: at.top, right: at.right }}
            onKeyDown={onKey}
          >
            {items.map((m) => (
              <button
                key={m.label}
                type="button"
                role="menuitem"
                onClick={(e) => {
                  e.stopPropagation();
                  setAt(null);
                  m.onClick();
                }}
              >
                {m.icon}
                {m.label}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

// ---------- The tab ----------

export function SigninUsageTab() {
  const p = usePowers();
  const toast = useToast();
  const [period, setPeriod] = useState<UsagePeriod>('30d');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const ready = period !== 'custom' || (!!from && !!to && from <= to);
  const base = useMemo(() => ({ period, from: period === 'custom' ? from : undefined, to: period === 'custom' ? to : undefined }), [period, from, to]);
  const data = useLoad(() => (ready ? usage.list(base, 1, ALL) : Promise.resolve(null)), [ready, base]);
  const [view, setViewState] = useState<View>(loadView);
  const setView = (change: Partial<View>) =>
    setViewState((v) => {
      const next = { ...v, ...change };
      saveView(next);
      return next;
    });
  const f = view.f;
  const setF = (change: Partial<Filters>) => {
    setView({ f: { ...f, ...change } });
    setPage(1);
  };
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [shown, toggle, resetCols] = useColumnChoice();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [emailing, setEmailing] = useState<UsageRow | null>(null);
  const [resetting, setResetting] = useState<UsageRow | null>(null);
  const [bulk, setBulk] = useState<UsageRow[] | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<'xlsx' | 'csv' | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [scrolledX, setScrolledX] = useState(false);
  const filterBtn = useRef<HTMLButtonElement>(null);
  const wide = useMedia('(min-width: 1280px)');
  const phone = useMedia('(max-width: 759px)');
  const now = Date.now();
  const rows = data.data?.items ?? null;
  const isMe = (r: UsageRow) => r.user_id === p.me.user.id;
  // P204: a report only in the Agentic hub (p.edit is false): no ticks, no sign-in emails, no Microsoft resets.
  const selectable = p.edit && p.members;
  const canEmail = (r: UsageRow) => p.edit && p.members && r.is_active && !isMe(r);

  const personal = useMemo(() => new Set(data.data?.personal_domains ?? []), [data.data]);
  const people = useMemo<Person[]>(
    () =>
      (rows ?? []).map((r) => {
        const domain = domainOf(r);
        return {
          r,
          domain,
          kind: kindOf(r, personal),
          seen: seenBucket(r, Date.now()),
          hay: fold([r.name, r.email, r.job_title, r.company, r.department, r.work_email, ...(r.ms_emails ?? [])].filter(Boolean).join(' ')),
        };
      }),
    [rows, personal],
  );
  const companyName = useMemo(() => new Map((rows ?? []).filter((r) => r.company_id).map((r) => [r.company_id as string, r.company ?? ''])), [rows]);
  const dept = useMemo(
    () => new Map((rows ?? []).filter((r) => r.department_id).map((r) => [r.department_id as string, { name: r.department ?? '', company: r.company ?? '' }])),
    [rows],
  );
  const peak = useMemo(() => Math.max(0, ...(rows ?? []).map((r) => r.active_seconds)), [rows]);
  const { found: matched, counts } = useMemo(() => narrow(people, f, q), [people, f, q]);

  // ----- Columns -----
  const kindCol = shown.has('email_kind') && wide;
  const companyCol = shown.has('company') && wide;
  const all: Col[] = [
    { id: 'name', label: 'Name', sort: (x) => x.r.name.toLowerCase(), cell: () => null },
    { id: 'state', label: 'State', sort: (x) => STATE_ORDER.indexOf(x.r.state), cell: (x) => <StateDot state={x.r.state} /> },
    { id: 'email_kind', label: 'Email type', sort: (x) => `${x.kind === 'personal' ? 0 : 1} ${x.domain}`, cell: (x) => <KindTag kind={x.kind} short /> },
    { id: 'company', label: 'Company', sort: (x) => x.r.company?.toLowerCase() ?? null, cell: (x) => <span data-no-translate>{x.r.company || '–'}</span> },
    { id: 'department', label: 'Department', sort: (x) => x.r.department?.toLowerCase() ?? null, cell: (x) => <span data-no-translate>{x.r.department || '–'}</span> },
    { id: 'role', label: 'Role', sort: (x) => roleLabel(x.r.role), cell: (x) => roleLabel(x.r.role) },
    { id: 'access', label: 'Access', sort: (x) => ACCESS_TEXT[x.r.access] ?? x.r.access, cell: (x) => ACCESS_TEXT[x.r.access] ?? x.r.access },
    { id: 'last_login', label: 'Last sign-in', desc: true, sort: (x) => (x.r.last_login_at ? new Date(x.r.last_login_at).getTime() : null), cell: (x) => <TimeAgo t={x.r.last_login_at} now={now} /> },
    { id: 'last_seen', label: 'Last seen', desc: true, sort: (x) => (x.r.last_seen_at ? new Date(x.r.last_seen_at).getTime() : null), cell: (x) => <TimeAgo t={x.r.last_seen_at} now={now} never="–" /> },
    { id: 'screen_time', label: 'Screen time', desc: true, sort: (x) => x.r.active_seconds, cell: (x) => <ScreenBar secs={x.r.active_seconds} peak={peak} /> },
    { id: 'days_active', label: 'Days active', desc: true, align: 'right', sort: (x) => x.r.days_active, cell: (x) => x.r.days_active || <span className="muted">–</span> },
    {
      id: 'failed',
      label: 'Failed sign-ins',
      desc: true,
      align: 'right',
      sort: (x) => x.r.failed_attempts,
      cell: (x) =>
        x.r.failed_attempts ? (
          <span className="su-bad" title={x.r.last_failure_reason ? (data.data?.reasons[x.r.last_failure_reason] ?? x.r.last_failure_reason) : undefined}>
            {x.r.failed_attempts}
          </span>
        ) : (
          <span className="muted">–</span>
        ),
    },
    { id: 'issues', label: 'Issues', cell: (x) => <IssueChips issues={x.r.issues} /> },
    { id: 'ways', label: 'Sign-in ways', cell: (x) => <span className="su-wrap">{ways(x.r).join(', ')}</span> },
    { id: 'two_factor', label: 'Two-step sign-in', sort: (x) => TWO_FACTOR_TEXT[x.r.two_factor], cell: (x) => TWO_FACTOR_TEXT[x.r.two_factor] },
    { id: 'm365', label: 'Microsoft 365', desc: true, sort: (x) => x.r.ms_accounts || null, cell: (x) => <M365Cell r={x.r} /> },
    {
      id: 'work_email',
      label: 'Work email',
      sort: (x) => x.r.work_email?.toLowerCase() ?? null,
      cell: (x) =>
        x.r.work_email ? (
          <span className="su-work" data-no-translate title={x.r.work_email}>
            {x.r.work_email}
          </span>
        ) : (
          <span className="muted">–</span>
        ),
    },
    { id: 'first_prima', label: 'First opened Prima', desc: true, sort: (x) => (x.r.first_prima_at ? new Date(x.r.first_prima_at).getTime() : null), cell: (x) => (x.r.first_prima_at ? <span title={when(x.r.first_prima_at)}>{when(x.r.first_prima_at).split(',')[0]}</span> : <span className="muted">–</span>) },
    { id: 'prima_calls', label: 'Prima calls', desc: true, align: 'right', sort: (x) => x.r.prima_calls, cell: (x) => x.r.prima_calls || <span className="muted">–</span> },
  ];
  const columns = all.filter((c) => c.id !== 'name' && (c.id === 'state' || shown.has(c.id)) && (wide || CORE.has(c.id)));
  const sortCol = all.find((c) => c.id === view.sort);
  const found = useMemo(() => sortPeople(matched, sortCol, view.dir), [matched, sortCol?.id, view.dir]); // eslint-disable-line react-hooks/exhaustive-deps
  const pr = pageRange(page, view.size, found.length);
  const pageRows = found.slice(pr.from ? pr.from - 1 : 0, pr.to);
  const sortBy = (c: Col) => {
    if (!c.sort) return;
    setView(view.sort === c.id ? { dir: view.dir === 'asc' ? 'desc' : 'asc' } : { sort: c.id, dir: c.desc ? 'desc' : 'asc' });
    setPage(1);
  };

  // ----- Ticks -----
  const tickedRows = found.filter((x) => ticked.has(x.r.user_id)).map((x) => x.r);
  const pageIds = pageRows.map((x) => x.r.user_id);
  const pageAll = pageIds.length > 0 && pageIds.every((id) => ticked.has(id));
  const pageSome = pageIds.some((id) => ticked.has(id));
  const tick = (id: string, on: boolean) =>
    setTicked((t) => {
      const next = new Set(t);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const tickPage = (on: boolean) =>
    setTicked((t) => {
      const next = new Set(t);
      for (const id of pageIds) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  // ----- Chips of what is chosen -----
  const chips: { key: Key; value: string; label: string }[] = [];
  const single = (key: Key, label: (v: string) => string) => {
    for (const v of f[key]) chips.push({ key, value: v, label: label(v) });
  };
  single('status', (v) => STATUS_TEXT[v as UsageStatus] ?? v);
  single('state', (v) => `State: ${STATE_TEXT[v as UsageState] ?? v}`);
  single('seen', (v) => `Last seen: ${SEEN.find((s) => s.value === v)?.label ?? v}`);
  single('email_kind', (v) => KIND_TEXT[v as EmailKind] ?? v);
  for (const d of f.domain) chips.push({ key: 'domain', value: d, label: `@${d}` });
  single('microsoft', (v) => (v === 'yes' ? 'Microsoft linked' : 'Microsoft not linked'));
  single('m365', (v) => `Microsoft 365: ${M365_TEXT[v] ?? v}`);
  single('work_email', (v) => (v === 'set' ? 'Work email set' : 'No work email'));
  for (const d of f.ms_domain) chips.push({ key: 'ms_domain', value: d, label: `Microsoft 365 @${d}` });
  for (const a of f.ms_account) chips.push({ key: 'ms_account', value: a, label: `Microsoft 365 ${a}` });
  single('twofa', (v) => `Two-step sign-in: ${TWO_FACTOR_TEXT[v as TwoFactorState] ?? v}`);
  for (const c of f.company) chips.push({ key: 'company', value: c, label: c === 'none' ? 'No company' : (companyName.get(c) ?? 'A company') });
  for (const d of f.department) chips.push({ key: 'department', value: d, label: d === 'none' ? 'No department' : (dept.get(d)?.name ?? 'A department') });
  single('role', (v) => `Role: ${roleLabel(v)}`);
  single('access', (v) => ACCESS_TEXT[v] ?? v);
  single('issue', (v) => `Issue: ${ISSUE_TEXT[v as UsageIssue] ?? v}`);
  const removeChip = (c: { key: Key; value: string }) => {
    setF({ [c.key]: f[c.key].filter((x) => x !== c.value) } as Partial<Filters>);
  };
  const clearAll = () => {
    setView({ f: NO_FILTERS });
    setPage(1);
  };
  const nActive = activeCount(f);

  const pick = (status: UsageStatus | '') =>
    setF({ status: !status ? [] : f.status.includes(status) ? f.status.filter((x) => x !== status) : [...f.status, status] });
  const count = (s: UsageStatus) => rows?.filter((r) => r.statuses.includes(s)).length ?? 0;
  const num = (n: number) => (rows ? n : '…');
  const period0 = data.data?.period;
  const nPersonal = people.filter((x) => x.kind === 'personal').length;
  const nCompany = people.length - nPersonal;
  const topDomains = useMemo(() => {
    if (data.data?.domains?.length) return data.data.domains;
    const m = new Map<string, { domain: string; kind: EmailKind; count: number }>();
    for (const x of people) {
      const d = m.get(x.domain) ?? { domain: x.domain, kind: x.kind, count: 0 };
      d.count++;
      m.set(x.domain, d);
    }
    return [...m.values()].sort((a, b) => b.count - a.count || a.domain.localeCompare(b.domain));
  }, [data.data, people]);

  // P161: the bound Microsoft 365 accounts: people per domain and per account (most first).
  const { msDomains, msBound } = useMemo(() => {
    if (data.data?.ms_domains && data.data.ms_bound) return { msDomains: data.data.ms_domains, msBound: data.data.ms_bound };
    const byDomain = new Map<string, Set<string>>();
    const byAccount = new Map<string, number>();
    for (const { r } of people) {
      for (const e of r.ms_emails ?? []) {
        const d = e.slice(e.lastIndexOf('@') + 1);
        byDomain.set(d, (byDomain.get(d) ?? new Set()).add(r.user_id));
        byAccount.set(e, (byAccount.get(e) ?? 0) + 1);
      }
    }
    return {
      msDomains: [...byDomain.entries()]
        .map(([domain, who]) => ({ domain, kind: (personal.has(domain) ? 'personal' : 'company') as EmailKind, count: who.size }))
        .sort((a, b) => b.count - a.count || a.domain.localeCompare(b.domain)),
      msBound: [...byAccount.entries()].map(([email, count]) => ({ email, domain: email.slice(email.lastIndexOf('@') + 1), count })).sort((a, b) => b.count - a.count || a.email.localeCompare(b.email)),
    };
  }, [data.data, people, personal]);
  const msShared = msBound.filter((a) => a.count > 1);
  const nBound = people.filter((x) => (x.r.ms_emails ?? []).length > 0).length;
  const flipIn = (k: 'ms_domain' | 'ms_account', v: string) => setF({ [k]: f[k].includes(v) ? f[k].filter((x) => x !== v) : [...f[k], v] } as Partial<Filters>);

  const download = async (kind: 'xlsx' | 'csv') => {
    setBusy(kind);
    try {
      const n = await usage.download(kind, serverFilters(base, f, q, view.sort, view.dir));
      // P208: say how many people the file holds (every page of the list, not the one on screen).
      if (n !== null) toast(`${kind === 'xlsx' ? 'Excel' : 'CSV'} downloaded: ${n.toLocaleString('en-MY')} ${n === 1 ? 'person' : 'people'}.`);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const open = (r: UsageRow) => setOpenId(r.user_id);
  const menuFor = (r: UsageRow): MenuItem[] => [
    { label: 'Open report', icon: <UserListIcon size={16} aria-hidden="true" />, onClick: () => open(r) },
    ...(canEmail(r) ? [{ label: 'Email a sign-in password', icon: <EnvelopeSimpleIcon size={16} aria-hidden="true" />, onClick: () => setEmailing(r) }] : []),
    ...(p.edit && p.members && r.microsoft_linked && !isMe(r) ? [{ label: 'Reset Microsoft link', icon: <LinkBreakIcon size={16} aria-hidden="true" />, onClick: () => setResetting(r) }] : []),
  ];

  const loadingFirst = data.loading && !rows;
  const failedFirst = !!data.error && !rows;
  const ariaSort = (c: { id: string }) => (view.sort === c.id ? (view.dir === 'asc' ? 'ascending' : 'descending') : undefined);
  const SortIcon = ({ id }: { id: string }) =>
    view.sort === id ? (
      view.dir === 'asc' ? (
        <CaretUpIcon size={12} weight="bold" aria-hidden="true" />
      ) : (
        <CaretDownIcon size={12} weight="bold" aria-hidden="true" />
      )
    ) : (
      <CaretUpDownIcon size={12} aria-hidden="true" className="su-sort-idle" />
    );

  const nothing = rows && found.length === 0 && (
    <div className="su-empty">
      {rows.length === 0 ? (
        <Empty title="No one to show.">Nobody the office lets you manage is in this list yet.</Empty>
      ) : (
        <Empty
          title="No one matches."
          action={
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                clearAll();
                setQ('');
              }}
            >
              Clear the search and filters
            </button>
          }
        >
          Try fewer filters, or another search.
        </Empty>
      )}
    </div>
  );

  return (
    <div className="oa-stack su-page">
      <div className="su-bar">
        <label className="field su-period">
          <span className="label">Period</span>
          <select className="input" value={period} onChange={(e) => setPeriod(e.target.value as UsagePeriod)}>
            {PERIODS.map((x) => (
              <option key={x.id} value={x.id}>
                {x.label}
              </option>
            ))}
          </select>
        </label>
        {period === 'custom' && (
          <>
            <label className="field su-date">
              <span className="label">From</span>
              <input className="input" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label className="field su-date">
              <span className="label">To</span>
              <input className="input" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
            </label>
          </>
        )}
        <div className="su-bar-end">
          {period0 && <span className="muted small">{period0.start === period0.end ? period0.start : `${period0.start} to ${period0.end}`}</span>}
          <button type="button" className="btn btn-sm" onClick={data.reload} disabled={data.loading} aria-busy={data.loading || undefined}>
            <ArrowClockwiseIcon size={16} aria-hidden="true" />
            Refresh
          </button>
        </div>
      </div>
      {!ready && <p className="muted small">Pick a start and an end date.</p>}

      <Stats>
        <Stat label="Everyone" value={num(rows?.length ?? 0)} note="Pick a card to filter" onClick={() => pick('')} />
        <Stat label="Active in the period" value={num(count('active'))} tone="ok" note={rows ? `${screenTime(rows.reduce((s, r) => s + r.active_seconds, 0))} in all` : undefined} onClick={() => pick('active')} />
        <Stat label="Signed in but idle" value={num(count('signed_in_not_active'))} tone="neutral" onClick={() => pick('signed_in_not_active')} />
        <Stat label="Never signed in" value={num(count('never_signed_in'))} tone={count('never_signed_in') ? 'unknown' : undefined} onClick={() => pick('never_signed_in')} />
        <Stat label="Having issues" value={num(count('issues'))} tone={count('issues') ? 'crit' : undefined} onClick={() => pick('issues')} />
        <Stat label="Locked now" value={num(count('locked'))} tone={count('locked') ? 'warn' : undefined} onClick={() => pick('locked')} />
      </Stats>

      {rows && rows.length > 0 && (
        <section className="su-split" aria-label="Sign-in email">
          <div className="su-split-head">
            <span className="su-split-title">Sign-in email</span>
            <span className="muted small">Personal email is outlook.com, hotmail.com, gmail.com and other public mailboxes.</span>
          </div>
          <div className="su-split-bar" aria-hidden="true">
            <span data-kind="company" style={{ flexGrow: nCompany }} />
            <span data-kind="personal" style={{ flexGrow: nPersonal }} />
          </div>
          <div className="su-split-sides">
            {(['company', 'personal'] as EmailKind[]).map((k) => {
              const n = k === 'company' ? nCompany : nPersonal;
              return (
                <button key={k} type="button" className="su-split-side" data-kind={k} aria-pressed={f.email_kind.includes(k)} onClick={() => setF({ email_kind: f.email_kind.includes(k) ? f.email_kind.filter((x) => x !== k) : [...f.email_kind, k] })}>
                  <i aria-hidden="true" />
                  <span>{KIND_TEXT[k]}</span>
                  <b>{n}</b>
                  <small>{people.length ? Math.round((n / people.length) * 100) : 0}%</small>
                </button>
              );
            })}
          </div>
          <div className="su-domains" aria-label="Most used email domains">
            {topDomains.slice(0, phone ? 4 : 8).map((d) => {
              const on = f.domain.includes(d.domain);
              return (
                <button
                  key={d.domain}
                  type="button"
                  className="su-domain-pill"
                  data-kind={d.kind}
                  aria-pressed={on}
                  onClick={() => setF({ domain: on ? f.domain.filter((x) => x !== d.domain) : [...f.domain, d.domain] })}
                  data-no-translate
                >
                  @{d.domain}
                  <span className="su-count">{d.count}</span>
                </button>
              );
            })}
            {topDomains.length > (phone ? 4 : 8) && (
              <button type="button" className="su-domain-more" onClick={() => setFiltersOpen(true)}>
                {`All ${topDomains.length} domains`}
              </button>
            )}
          </div>
        </section>
      )}

      {rows && msDomains.length > 0 && (
        <section className="su-split su-bound" aria-label="Microsoft 365 work accounts">
          <div className="su-split-head">
            <span className="su-split-title">Microsoft 365 work accounts</span>
            <span className="muted small">{`${nBound} of ${people.length} people bound a Microsoft 365 account. Pick a domain or an account to see who bound it.`}</span>
          </div>
          <div className="su-domains" aria-label="Domains of the bound accounts">
            {msDomains.slice(0, phone ? 4 : 8).map((d) => (
              <button key={d.domain} type="button" className="su-domain-pill" data-kind={d.kind} aria-pressed={f.ms_domain.includes(d.domain)} onClick={() => flipIn('ms_domain', d.domain)} data-no-translate>
                @{d.domain}
                <span className="su-count">{d.count}</span>
              </button>
            ))}
            {msDomains.length > (phone ? 4 : 8) && (
              <button type="button" className="su-domain-more" onClick={() => setFiltersOpen(true)}>
                {`All ${msDomains.length} domains`}
              </button>
            )}
          </div>
          {msShared.length > 0 && (
            <>
              <span className="su-bound-sub">{`Accounts bound by more than one person (${msShared.length})`}</span>
              <div className="su-domains" aria-label="Accounts bound by more than one person">
                {msShared.slice(0, phone ? 4 : 10).map((a) => (
                  <button key={a.email} type="button" className="su-domain-pill" data-kind="shared" aria-pressed={f.ms_account.includes(a.email)} onClick={() => flipIn('ms_account', a.email)} title={a.email} data-no-translate>
                    {a.email}
                    <span className="su-count">{a.count}</span>
                  </button>
                ))}
                {msShared.length > (phone ? 4 : 10) && (
                  <button type="button" className="su-domain-more" onClick={() => setF({ m365: f.m365.includes('shared') ? f.m365 : [...f.m365, 'shared'] })}>
                    {`Everyone sharing an account`}
                  </button>
                )}
              </div>
            </>
          )}
        </section>
      )}

      <section className="su-table-card" aria-label="Sign-in and usage">
        <div className="su-toolbar">
          <div className="su-toolbar-main">
            <Search
              value={q}
              onChange={(v) => {
                setQ(v);
                setPage(1);
              }}
              placeholder="Search name, email, company or job title"
              label="Search people"
            />
            <button ref={filterBtn} type="button" className="btn su-filter-btn" aria-haspopup="dialog" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(true)}>
              <FunnelSimpleIcon size={16} weight="bold" aria-hidden="true" />
              Filters
              {nActive > 0 && (
                <span className="su-badge" aria-label={`${nActive} on`}>
                  {nActive}
                </span>
              )}
            </button>
          </div>
          <div className="su-toolbar-end">
            {!phone && (
              <div className="su-density" role="group" aria-label="Row spacing">
                <button type="button" aria-pressed={view.density === 'comfortable'} title="Comfortable rows" aria-label="Comfortable rows" onClick={() => setView({ density: 'comfortable' })}>
                  <RowsIcon size={16} aria-hidden="true" />
                </button>
                <button type="button" aria-pressed={view.density === 'compact'} title="Compact rows" aria-label="Compact rows" onClick={() => setView({ density: 'compact' })}>
                  <ListDashesIcon size={16} aria-hidden="true" />
                </button>
              </div>
            )}
            {!phone && <ColumnChooser shown={shown} toggle={toggle} reset={resetCols} narrow={!wide} />}
            <button type="button" className="btn btn-sm" disabled={!rows || !!busy} aria-busy={busy === 'xlsx' || undefined} aria-label="Excel" title="Download Excel (the rows found)" onClick={() => void download('xlsx')}>
              <FileXlsIcon size={16} aria-hidden="true" />
              <span className="su-hide-sm">Excel</span>
            </button>
            <button type="button" className="btn btn-sm" disabled={!rows || !!busy} aria-busy={busy === 'csv' || undefined} aria-label="CSV" title="Download CSV (the rows found)" onClick={() => void download('csv')}>
              <FileCsvIcon size={16} aria-hidden="true" />
              <span className="su-hide-sm">CSV</span>
            </button>
            <button type="button" className="btn btn-sm" disabled={!rows} aria-label="Custom report" title="Custom report: Sign-in email, or the columns you choose" onClick={() => setReportOpen(true)}>
              <SlidersHorizontalIcon size={16} aria-hidden="true" />
              <span className="su-hide-sm">Custom report</span>
            </button>
            <button type="button" className="btn btn-sm" disabled={!rows} aria-label="Print report" title="Print report" onClick={() => window.print()}>
              <PrinterIcon size={16} aria-hidden="true" />
              <span className="su-hide-sm">Print report</span>
            </button>
          </div>
        </div>

        {chips.length > 0 && (
          <div className="su-active" role="group" aria-label="Filters on">
            {chips.map((c) => (
              <span key={`${c.key}:${c.value}`} className="su-active-chip" data-no-translate={c.key === 'domain' || c.key === 'ms_domain' || c.key === 'ms_account' || c.key === 'company' || c.key === 'department' || undefined}>
                <span className="su-active-text">{c.label}</span>
                <button type="button" aria-label={`Remove filter: ${c.label}`} onClick={() => removeChip(c)}>
                  <XIcon size={12} weight="bold" aria-hidden="true" />
                </button>
              </span>
            ))}
            <button type="button" className="su-link" onClick={clearAll}>
              Clear all
            </button>
          </div>
        )}

        {tickedRows.length > 0 && (
          <div className="su-bulk" role="region" aria-label="Ticked people">
            <b>{tickedRows.length === 1 ? '1 person ticked' : `${tickedRows.length} people ticked`}</b>
            {pageAll && found.length > tickedRows.length && (
              <button type="button" className="su-link" onClick={() => setTicked(new Set(found.map((x) => x.r.user_id)))}>
                {`Tick all ${found.length} found`}
              </button>
            )}
            <span className="su-bulk-end">
              <button type="button" className="btn btn-sm btn-primary" disabled={!tickedRows.some(canEmail)} onClick={() => setBulk(tickedRows)}>
                <EnvelopeSimpleIcon size={16} aria-hidden="true" />
                Email a sign-in password
              </button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setTicked(new Set())}>
                Clear ticks
              </button>
            </span>
          </div>
        )}

        <div className="su-meta" aria-live="polite">
          <span>
            {rows ? (
              found.length ? (
                <>
                  {countLine(pr.from, pr.to, found.length)} {found.length === 1 ? 'person' : 'people'}
                  {found.length < people.length && <span className="muted"> {`(of ${people.length})`}</span>}
                </>
              ) : (
                'No one found'
              )
            ) : loadingFirst ? (
              'Loading…'
            ) : null}
          </span>
          <label className="su-size">
            <span>Rows per page</span>
            <select
              className="input su-size-select"
              value={view.size}
              onChange={(e) => {
                setView({ size: Number(e.target.value) });
                setPage(1);
              }}
            >
              {SIZES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
        </div>

        {failedFirst ? (
          <div className="su-failed">
            <ErrorNotice error={data.error} />
            <button type="button" className="btn btn-sm" onClick={data.reload}>
              <ArrowClockwiseIcon size={16} aria-hidden="true" />
              Try again
            </button>
          </div>
        ) : phone ? (
          <ul className="su-cards" aria-busy={loadingFirst || undefined}>
            {loadingFirst
              ? Array.from({ length: 5 }, (_, i) => (
                  <li key={i} className="su-card su-skel-card" aria-hidden="true">
                    <span className="su-skel su-skel-avatar" />
                    <span className="su-skel-lines">
                      <span className="su-skel" style={{ width: '60%' }} />
                      <span className="su-skel" style={{ width: '80%' }} />
                      <span className="su-skel" style={{ width: '40%' }} />
                    </span>
                  </li>
                ))
              : pageRows.map((x) => {
                  const r = x.r;
                  return (
                    <li key={r.user_id} className="su-card" data-state={r.state} data-ticked={ticked.has(r.user_id) || undefined}>
                      {selectable && (
                        <label className="su-tick">
                          <input type="checkbox" checked={ticked.has(r.user_id)} onChange={(e) => tick(r.user_id, e.target.checked)} aria-label={`Tick ${r.name}`} />
                        </label>
                      )}
                      <button type="button" className="su-card-main" onClick={() => open(r)}>
                        <span className="su-card-who">
                          <Avatar name={r.name} size={36} />
                          <span className="su-person-text">
                            <span className="su-person-name">
                              <b data-no-translate>{r.name}</b>
                              {isMe(r) && <Chip tone="info">You</Chip>}
                            </span>
                            <Email p={x} />
                          </span>
                        </span>
                        <span className="su-card-line">
                          <StateDot state={r.state} />
                          <KindTag kind={x.kind} short />
                        </span>
                        <span className="su-card-grid">
                          <span>
                            <small>Last seen</small>
                            <TimeAgo t={r.last_seen_at ?? r.last_login_at} now={now} />
                          </span>
                          <span>
                            <small>Screen time</small>
                            <ScreenBar secs={r.active_seconds} peak={peak} />
                          </span>
                        </span>
                        {r.issues.length > 0 && <IssueChips issues={r.issues} max={3} />}
                      </button>
                      <span className="su-card-menu">
                        <RowMenu name={r.name} items={menuFor(r)} />
                      </span>
                    </li>
                  );
                })}
          </ul>
        ) : (
          <div
            className="su-grid-wrap"
            data-density={view.density}
            data-x={scrolledX || undefined}
            data-select={selectable || undefined}
            onScroll={(e) => {
              const x = (e.currentTarget as HTMLDivElement).scrollLeft > 2;
              if (x !== scrolledX) setScrolledX(x);
            }}
          >
            <table className="su-grid" aria-busy={loadingFirst || undefined} aria-rowcount={found.length + 1}>
              <thead>
                <tr>
                  {selectable && (
                    <th className="su-c-tick" scope="col">
                      <label className="su-tick">
                        <input
                          type="checkbox"
                          checked={pageAll}
                          ref={(el) => {
                            if (el) el.indeterminate = !pageAll && pageSome;
                          }}
                          disabled={!pageRows.length}
                          onChange={(e) => tickPage(e.target.checked)}
                          aria-label="Tick everyone on this page"
                        />
                      </label>
                    </th>
                  )}
                  <th className="su-c-person" scope="col" aria-sort={ariaSort({ id: 'name' })}>
                    <button type="button" className="su-sort" onClick={() => sortBy(all[0])}>
                      Name
                      <SortIcon id="name" />
                    </button>
                  </th>
                  {columns.map((c) => (
                    <th key={c.id} scope="col" className={`su-c-${c.id}`} data-align={c.align} aria-sort={c.sort ? ariaSort(c) : undefined}>
                      {c.sort ? (
                        <button type="button" className="su-sort" onClick={() => sortBy(c)}>
                          {c.label}
                          <SortIcon id={c.id} />
                        </button>
                      ) : (
                        <span className="su-th">{c.label}</span>
                      )}
                    </th>
                  ))}
                  <th className="su-c-menu" scope="col">
                    <span className="su-sr">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {loadingFirst
                  ? Array.from({ length: 8 }, (_, i) => (
                      <tr key={i} className="su-skel-row" aria-hidden="true">
                        {selectable && <td className="su-c-tick" />}
                        <td className="su-c-person">
                          <span className="su-person">
                            <span className="su-skel su-skel-avatar" />
                            <span className="su-skel-lines">
                              <span className="su-skel" style={{ width: 120 + ((i * 37) % 60) }} />
                              <span className="su-skel" style={{ width: 150 + ((i * 23) % 50) }} />
                            </span>
                          </span>
                        </td>
                        {columns.map((c) => (
                          <td key={c.id}>
                            <span className="su-skel" style={{ width: 48 + ((i * 13 + c.id.length * 7) % 40) }} />
                          </td>
                        ))}
                        <td className="su-c-menu" />
                      </tr>
                    ))
                  : pageRows.map((x) => {
                      const r = x.r;
                      const place = [r.company, r.department].filter(Boolean).join(' · ');
                      return (
                        <tr
                          key={r.user_id}
                          tabIndex={0}
                          data-state={r.state}
                          data-ticked={ticked.has(r.user_id) || undefined}
                          aria-label={`${r.name}, ${STATE_TEXT[r.state]}. Press Enter to open their report.`}
                          onClick={() => open(r)}
                          onKeyDown={(e) => {
                            if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) {
                              e.preventDefault();
                              open(r);
                            }
                          }}
                        >
                          {selectable && (
                            <td className="su-c-tick" onClick={(e) => e.stopPropagation()}>
                              <label className="su-tick">
                                <input type="checkbox" checked={ticked.has(r.user_id)} onChange={(e) => tick(r.user_id, e.target.checked)} aria-label={`Tick ${r.name}`} />
                              </label>
                            </td>
                          )}
                          <td className="su-c-person">
                            <span className="su-person">
                              <Avatar name={r.name} size={view.density === 'compact' ? 28 : 34} />
                              <span className="su-person-text">
                                <span className="su-person-name">
                                  <b data-no-translate title={r.name}>
                                    {r.name}
                                  </b>
                                  {isMe(r) && <Chip tone="info">You</Chip>}
                                  {!kindCol && <KindTag kind={x.kind} short />}
                                </span>
                                <span className="su-person-sub">
                                  <Email p={x} />
                                </span>
                                {!companyCol && place && (
                                  <span className="su-person-place" data-no-translate>
                                    {place}
                                  </span>
                                )}
                              </span>
                            </span>
                          </td>
                          {columns.map((c) => (
                            <td key={c.id} className={`su-c-${c.id}`} data-align={c.align}>
                              {c.cell(x)}
                            </td>
                          ))}
                          <td className="su-c-menu" onClick={(e) => e.stopPropagation()}>
                            <RowMenu name={r.name} items={menuFor(r)} />
                          </td>
                        </tr>
                      );
                    })}
              </tbody>
            </table>
          </div>
        )}
        {nothing}

        {pr.pages > 1 && (
          <nav className="su-pages" aria-label="Pages">
            <button type="button" className="su-page-btn" disabled={pr.page <= 1} onClick={() => setPage(pr.page - 1)} aria-label="Previous page">
              <CaretLeftIcon size={16} weight="bold" aria-hidden="true" />
            </button>
            {phone ? (
              <span className="su-page-of">{`Page ${pr.page} of ${pr.pages}`}</span>
            ) : (
              pageButtons(pr.page, pr.pages).map((n, i) =>
                n === '…' ? (
                  <span key={`gap${i}`} className="su-page-gap" aria-hidden="true">
                    …
                  </span>
                ) : (
                  <button key={n} type="button" className="su-page-btn" aria-current={n === pr.page ? 'page' : undefined} aria-label={`Page ${n}`} onClick={() => setPage(n)}>
                    {n}
                  </button>
                ),
              )
            )}
            <button type="button" className="su-page-btn" disabled={pr.page >= pr.pages} onClick={() => setPage(pr.page + 1)} aria-label="Next page">
              <CaretRightIcon size={16} weight="bold" aria-hidden="true" />
            </button>
          </nav>
        )}
      </section>

      <UnknownEmails items={data.data?.unknown ?? null} reasons={data.data?.reasons ?? {}} />

      <p className="muted small">
        Screen time counts the minutes someone really uses the office or Prima (the page is open and they type, click,
        scroll or touch). It is counted from 1 Dec 2026; earlier days show sign-ins only.
      </p>

      {reportOpen && rows && data.data && (
        <CustomReport
          everyone={rows.length}
          found={found.length}
          filtered={found.length !== rows.length || chips.length > 0 || !!q.trim()}
          base={{ ...base, sort: SERVER_SORT[view.sort] ?? 'name', dir: view.dir }}
          current={serverFilters(base, f, q, view.sort, view.dir)}
          periodText={data.data.period.start === data.data.period.end ? data.data.period.start : `${data.data.period.start} to ${data.data.period.end}`}
          onClose={() => setReportOpen(false)}
        />
      )}
      {rows && data.data && <PrintReport rows={found.map((x) => x.r)} all={rows} period={data.data.period} chosen={[...(q ? [`search "${q}"`] : []), ...chips.map((c) => c.label)]} now={now} personal={personal} />}

      {filtersOpen && (
        <FilterSheet
          f={f}
          setF={setF}
          counts={counts}
          found={found.length}
          active={nActive}
          onClear={clearAll}
          onClose={() => {
            setFiltersOpen(false);
            window.setTimeout(() => filterBtn.current?.focus(), 0);
          }}
          domains={topDomains}
          msDomains={msDomains}
          msBound={msBound}
          personalList={data.data?.personal_domains ?? []}
          companies={[...companyName.entries()].sort((a, b) => a[1].localeCompare(b[1]))}
          departments={[...dept.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name) || a[1].company.localeCompare(b[1].company))}
          roles={[...new Set((rows ?? []).map((r) => r.role))]}
        />
      )}
      {openId && <PersonLog userId={openId} base={base} reasons={data.data?.reasons ?? {}} personal={personal} onClose={() => setOpenId(null)} onEmail={setEmailing} onReset={setResetting} onChanged={data.reload} />}
      {emailing && <EmailSignin member={emailing} onClose={() => setEmailing(null)} />}
      {resetting && <ResetMicrosoft member={resetting} onClose={() => setResetting(null)} />}
      {bulk && (
        <BulkEmail
          people={bulk}
          canEmail={canEmail}
          onClose={() => setBulk(null)}
          onDone={(msg) => {
            setBulk(null);
            setTicked(new Set());
            toast(msg);
            data.reload();
          }}
        />
      )}
    </div>
  );
}

// ---------- Email a sign-in password to the ticked (the same office call as one person's, once each) ----------

function BulkEmail({ people, canEmail, onClose, onDone }: { people: UsageRow[]; canEmail: (r: UsageRow) => boolean; onClose: () => void; onDone: (msg: string) => void }) {
  const go = people.filter(canEmail);
  const skipped = people.length - go.length;
  const run = async () => {
    let sent = 0;
    let held = 0;
    const failed: string[] = [];
    let firstError = '';
    for (const r of go) {
      try {
        const res = await office.emailSignin(r.user_id);
        if (heldText(res)) held++;
        else sent++;
      } catch (e) {
        failed.push(r.name);
        firstError ||= e instanceof Error ? e.message : String(e);
      }
    }
    if (!sent && !held) throw new Error(firstError || 'The office could not email them.');
    const parts = [sent ? `Sign-in password emailed to ${sent === 1 ? '1 person' : `${sent} people`}.` : '', held ? `${held === 1 ? '1 is' : `${held} are`} sent to the admins for approval.` : '', failed.length ? `Not sent to ${failed.join(', ')}: ${firstError}` : ''];
    onDone(parts.filter(Boolean).join(' '));
  };
  return (
    <ConfirmDialog
      title={go.length === 1 ? 'Email a sign-in password to 1 person?' : `Email a sign-in password to ${go.length} people?`}
      body={
        <>
          {'Each gets a new sign-in password at their sign-in email, and their old password stops working. Ask them to look in Junk too.'}
          {skipped > 0 && <> {skipped === 1 ? '1 ticked person is left out (switched off, or you).' : `${skipped} ticked people are left out (switched off, or you).`}</>}
          {go.length > 0 && (
            <ul className="su-bulk-names" data-no-translate>
              {go.slice(0, 8).map((r) => (
                <li key={r.user_id}>
                  {r.name} <span className="muted">{r.email}</span>
                </li>
              ))}
              {go.length > 8 && <li className="muted">{`and ${go.length - 8} more`}</li>}
            </ul>
          )}
        </>
      }
      confirmLabel="Email them"
      run={run}
      onClose={onClose}
    />
  );
}

// ---------- The Filters panel ----------

interface Opt {
  value: string;
  label: string;
  sub?: string;
  kind?: EmailKind;
}

function Options({ name, label, value, options, counts, onChange, anyLabel = 'Any' }: { name: string; label: string; value: string[]; options: Opt[]; counts: Map<string, number>; onChange: (v: string[]) => void; anyLabel?: string }) {
  // P159: several can be ticked; the first choice ("Any ...") clears the group.
  const flip = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  return (
    <fieldset className="su-fs">
      <legend className="su-fs-legend-row">
        <span>{label}</span>
        {value.length > 1 && <span className="su-fs-picked">{`${value.length} picked`}</span>}
      </legend>
      <div className="su-opts" role="group" aria-label={label}>
        <label key="any" className="su-opt">
          <input type="checkbox" name={`${name}-any`} checked={value.length === 0} onChange={() => onChange([])} />
          <span>{anyLabel}</span>
        </label>
        {options.map((o) => {
          const n = counts.get(o.value) ?? 0;
          return (
            <label key={o.value} className="su-opt" data-zero={(n === 0 && !value.includes(o.value)) || undefined}>
              <input type="checkbox" name={name} value={o.value} checked={value.includes(o.value)} onChange={() => flip(o.value)} />
              <span>{o.label}</span>
              <span className="su-count">{n}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function MultiPick({ label, options, value, counts, onChange, placeholder, noTranslate }: { label: string; options: Opt[]; value: string[]; counts: Map<string, number>; onChange: (v: string[]) => void; placeholder: string; noTranslate?: boolean }) {
  const [find, setFind] = useState('');
  const id = useId();
  const ws = words(find);
  const list = options.filter((o) => !ws.length || ws.every((w) => fold(`${o.label} ${o.sub ?? ''}`).includes(w)));
  const flip = (v: string, on: boolean) => onChange(on ? [...value, v] : value.filter((x) => x !== v));
  return (
    <fieldset className="su-fs">
      <legend className="su-fs-legend-row">
        <span>{label}</span>
        {value.length > 0 && <span className="su-fs-picked">{`${value.length} picked`}</span>}
      </legend>
      {value.length > 0 && (
        <button type="button" className="su-link su-fs-clear" onClick={() => onChange([])}>
          {`Clear ${label.toLowerCase()}`}
        </button>
      )}
      {options.length > 6 && (
        <input className="input su-find" type="search" value={find} placeholder={placeholder} aria-label={placeholder} aria-controls={id} onChange={(e) => setFind(e.target.value)} />
      )}
      <div className="su-picks" id={id} role="group" aria-label={label}>
        {list.length === 0 && <p className="muted small">Nothing matches.</p>}
        {list.map((o) => {
          const n = counts.get(o.value) ?? 0;
          const on = value.includes(o.value);
          return (
            <label key={o.value} className="su-pick" data-zero={(!on && n === 0) || undefined}>
              <input type="checkbox" checked={on} onChange={(e) => flip(o.value, e.target.checked)} />
              <span className="su-pick-text" data-no-translate={noTranslate || undefined}>
                <span>{o.label}</span>
                {o.sub && <small>{o.sub}</small>}
              </span>
              {o.kind && <KindTag kind={o.kind} short />}
              <span className="su-count">{n}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function FilterSheet({
  f,
  setF,
  counts,
  found,
  active,
  onClear,
  onClose,
  domains,
  msDomains,
  msBound,
  personalList,
  companies,
  departments,
  roles,
}: {
  f: Filters;
  setF: (c: Partial<Filters>) => void;
  counts: Record<Key, Map<string, number>>;
  found: number;
  active: number;
  onClear: () => void;
  onClose: () => void;
  domains: { domain: string; kind: EmailKind; count: number }[];
  msDomains: { domain: string; kind: EmailKind; count: number }[];
  msBound: { email: string; domain: string; count: number }[];
  personalList: string[];
  companies: [string, string][];
  departments: [string, { name: string; company: string }][];
  roles: string[];
}) {
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => (box.current ? activateDrawer(box.current, () => close.current()) : undefined), []);
  useBackClose(true, () => close.current());
  // Tab stays inside the panel while it is open.
  const trap = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab' || !box.current) return;
    const items = [...box.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select, [tabindex]:not([tabindex="-1"])')].filter((el) => el.offsetParent !== null);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === box.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };
  const withNone = (list: Opt[], noneLabel: string, k: Key) => (counts[k].get('none') || (f[k] as string[]).includes('none') ? [...list, { value: 'none', label: noneLabel }] : list);
  return createPortal(
    <>
      <div className="scrim su-sheet-scrim" onClick={onClose} />
      <div ref={box} className="su-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onKeyDown={trap}>
        <header className="su-sheet-head">
          <span className="su-sheet-grip" aria-hidden="true" />
          <h2 id={titleId}>
            Filters
            {active > 0 && <span className="su-badge">{active}</span>}
          </h2>
          <button type="button" className="su-icon-btn" aria-label="Close filters" onClick={onClose}>
            <XIcon size={18} weight="bold" aria-hidden="true" />
          </button>
        </header>
        <div className="su-sheet-body">
          <section className="su-sec" aria-labelledby={`${titleId}-a`}>
            <h3 id={`${titleId}-a`}>Activity</h3>
            <p className="su-sec-note">The period is picked at the top of the page.</p>
            <Options name="status" label="Shows" anyLabel="Everyone" value={f.status} counts={counts.status} onChange={(v) => setF({ status: v })} options={(Object.keys(STATUS_TEXT) as UsageStatus[]).map((s) => ({ value: s, label: STATUS_TEXT[s] }))} />
            <Options name="state" label="State" anyLabel="Any state" value={f.state} counts={counts.state} onChange={(v) => setF({ state: v })} options={STATE_ORDER.map((s) => ({ value: s, label: STATE_TEXT[s] }))} />
            <Options name="seen" label="Last seen" anyLabel="Any time" value={f.seen} counts={counts.seen} onChange={(v) => setF({ seen: v })} options={SEEN} />
          </section>

          <section className="su-sec" aria-labelledby={`${titleId}-b`}>
            <h3 id={`${titleId}-b`}>Sign-in</h3>
            <Options name="email_kind" label="Sign-in email" value={f.email_kind} counts={counts.email_kind} onChange={(v) => setF({ email_kind: v })} options={[{ value: 'company', label: 'Company email' }, { value: 'personal', label: 'Personal email' }]} />
            {personalList.length > 0 && (
              <details className="su-personal-list">
                <summary>Which emails count as personal</summary>
                <p className="muted small" data-no-translate>
                  {personalList.join(', ')}
                </p>
                <p className="muted small">Every other domain counts as a company email.</p>
              </details>
            )}
            <MultiPick
              label="Email domain"
              placeholder="Find a domain"
              noTranslate
              value={f.domain}
              counts={counts.domain}
              onChange={(v) => setF({ domain: v })}
              options={domains.map((d) => ({ value: d.domain, label: `@${d.domain}`, kind: d.kind }))}
            />
            <Options name="microsoft" label="Microsoft sign-in" value={f.microsoft} counts={counts.microsoft} onChange={(v) => setF({ microsoft: v })} options={[{ value: 'yes', label: 'Linked' }, { value: 'no', label: 'Not linked' }]} />
            <Options name="m365" label="Microsoft 365 accounts" value={f.m365} counts={counts.m365} onChange={(v) => setF({ m365: v })} options={(['has', 'none', 'trouble', 'shared'] as const).map((k) => ({ value: k, label: M365_TEXT[k] }))} />
            {/* P161: who bound a Microsoft 365 account on a domain, or one account (and how many people bound it). */}
            {msDomains.length > 0 && (
              <MultiPick
                label="Microsoft 365 account domain"
                placeholder="Find a domain"
                noTranslate
                value={f.ms_domain}
                counts={counts.ms_domain}
                onChange={(v) => setF({ ms_domain: v })}
                options={msDomains.map((d) => ({ value: d.domain, label: `@${d.domain}`, kind: d.kind }))}
              />
            )}
            {msBound.length > 0 && (
              <MultiPick
                label="Microsoft 365 account"
                placeholder="Find an account"
                noTranslate
                value={f.ms_account}
                counts={counts.ms_account}
                onChange={(v) => setF({ ms_account: v })}
                options={msBound.map((a) => ({ value: a.email, label: a.email, sub: a.count > 1 ? `Bound by ${a.count} people` : undefined }))}
              />
            )}
            <Options name="work_email" label="Work email" value={f.work_email} counts={counts.work_email} onChange={(v) => setF({ work_email: v })} options={[{ value: 'set', label: 'Set' }, { value: 'none', label: 'Not set' }]} />
            <Options name="twofa" label="Two-step sign-in" value={f.twofa} counts={counts.twofa} onChange={(v) => setF({ twofa: v })} options={(['on', 'required_not_set', 'off'] as TwoFactorState[]).map((s) => ({ value: s, label: TWO_FACTOR_TEXT[s] }))} />
          </section>

          <section className="su-sec" aria-labelledby={`${titleId}-c`}>
            <h3 id={`${titleId}-c`}>Organization</h3>
            <MultiPick
              label="Company"
              placeholder="Find a company"
              noTranslate
              value={f.company}
              counts={counts.company}
              onChange={(v) => setF({ company: v })}
              options={withNone(
                companies.map(([id, name]) => ({ value: id, label: name })),
                'No company',
                'company',
              )}
            />
            <MultiPick
              label="Department"
              placeholder="Find a department"
              noTranslate
              value={f.department}
              counts={counts.department}
              onChange={(v) => setF({ department: v })}
              options={withNone(
                departments.map(([id, d]) => ({ value: id, label: d.name, sub: d.company })),
                'No department',
                'department',
              )}
            />
            <Options name="role" label="Role" anyLabel="Every role" value={f.role} counts={counts.role} onChange={(v) => setF({ role: v })} options={roles.map((r) => ({ value: r, label: roleLabel(r) })).sort((a, b) => a.label.localeCompare(b.label))} />
            <Options name="access" label="Access" value={f.access} counts={counts.access} onChange={(v) => setF({ access: v })} options={[{ value: 'agentic', label: 'Office and Prima' }, { value: 'prima_only', label: 'Prima only' }]} />
          </section>

          <section className="su-sec" aria-labelledby={`${titleId}-d`}>
            <h3 id={`${titleId}-d`}>Issues</h3>
            <Options name="issue" label="Issue" anyLabel="Any issue" value={f.issue} counts={counts.issue} onChange={(v) => setF({ issue: v })} options={(Object.keys(ISSUE_TEXT) as UsageIssue[]).map((i) => ({ value: i, label: ISSUE_TEXT[i] }))} />
          </section>
        </div>
        <footer className="su-sheet-foot">
          <button type="button" className="btn btn-ghost" disabled={!active} onClick={onClear}>
            Clear all
          </button>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            {found === 1 ? 'Show 1 person' : `Show ${found} people`}
          </button>
        </footer>
      </div>
    </>,
    document.body,
  );
}

// ---------- Emails nobody here has ----------

function UnknownEmails({ items, reasons }: { items: { email: string; attempts: number; last_at: string; reason: string }[] | null; reasons: Record<string, string> }) {
  if (!items) return null;
  return (
    <Card title="Emails nobody here has" sub="Someone tried to sign in with these in the period. Add the ones who should be here on Members and roles, or Office access.">
      {items.length === 0 ? (
        <p className="muted small">No one tried to sign in with an unknown email in this period.</p>
      ) : (
        <ul className="su-list">
          {items.map((u) => (
            <li key={u.email}>
              <span className="su-list-main">
                <b data-no-translate className="oa-email">
                  {u.email}
                </b>
                <small className="muted">{reasons[u.reason] ?? 'No one here with this email'}</small>
              </span>
              <span className="su-list-side">
                <span>{u.attempts === 1 ? '1 try' : `${u.attempts} tries`}</span>
                <small className="muted">{when(u.last_at)}</small>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// ---------- One person's full report ----------

type Removing = { kind: 'account'; acct: MsAccount } | { kind: 'work'; email: string };

function PersonLog({
  userId,
  base,
  reasons,
  personal,
  onClose,
  onEmail,
  onReset,
  onChanged,
}: {
  userId: string;
  base: Pick<UsageFilters, 'period' | 'from' | 'to'>;
  reasons: Record<string, string>;
  personal: ReadonlySet<string>;
  onClose: () => void;
  onEmail: (r: UsageRow) => void;
  onReset: (r: UsageRow) => void;
  onChanged: () => void;
}) {
  const p = usePowers();
  const toast = useToast();
  const log = useLoad(() => usage.log(userId, base), [userId, base]);
  const [more, setMore] = useState<UsageAttempt[]>([]);
  const [page, setPage] = useState(1);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [ms, setMs] = useState<MsBindings | null>(null);
  const [removing, setRemoving] = useState<Removing | null>(null);
  const ids = useId();
  const d = log.data;
  const r = d?.person;
  const me = r?.user_id === p.me.user.id;
  // The office decides; this only hides what it would refuse (themselves, an owner unless an owner asks).
  const mayChange = !!r && p.edit && p.members && !me && (r.role !== 'owner' || p.owner);
  const bindings = ms ?? d?.microsoft ?? null;

  const loadMore = async () => {
    setLoadingMore(true);
    setMoreError(null);
    try {
      const next = await usage.log(userId, base, page + 1);
      setMore((m) => [...m, ...next.attempts]);
      setPage(page + 1);
    } catch (e) {
      setMoreError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingMore(false);
    }
  };

  const remove = async (what: Removing) => {
    if (!r) return;
    const res = what.kind === 'account' ? await usage.removeMsAccount(r.user_id, what.acct.id) : await usage.removeWorkEmail(r.user_id);
    const held = heldText(res);
    if (held) toast(held);
    else {
      setMs(res as MsBindings);
      toast(what.kind === 'work' ? 'Work email removed.' : what.acct.main ? 'Microsoft account disconnected.' : 'Microsoft account removed.');
    }
    onChanged();
  };

  const attempts = d ? [...d.attempts, ...more] : [];
  const days = d ? dayBars(d.period.start, d.period.end, d.days) : [];
  const peak = Math.max(60, ...days.map((x) => x.secs));
  const sections = [
    { id: `${ids}-sum`, label: 'Summary' },
    { id: `${ids}-sign`, label: 'Sign-in' },
    { id: `${ids}-ms`, label: 'Microsoft 365' },
    { id: `${ids}-time`, label: 'Screen time' },
    { id: `${ids}-ai`, label: 'AI use' },
  ];
  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  return (
    <>
    <Drawer title={r ? <span data-no-translate>{r.name}</span> : 'Sign-in log'} sub={r ? <span data-no-translate>{r.email}</span> : undefined} onClose={onClose}>
      {log.error ? (
        <ErrorNotice error={log.error} />
      ) : !d || !r ? (
        <Loading what="their report" />
      ) : (
        <div className="oa-stack su-log">
          <nav className="su-log-nav" aria-label="Sections">
            {sections.map((s) => (
              <button key={s.id} type="button" onClick={() => jump(s.id)}>
                {s.label}
              </button>
            ))}
          </nav>

          <section className="su-log-sec" id={sections[0].id} aria-labelledby={`${sections[0].id}-h`}>
            <h3 className="su-log-h" id={`${sections[0].id}-h`}>
              Summary
            </h3>
            <div className="su-chips">
              <Chip tone={STATE_TONE[r.state]}>{STATE_TEXT[r.state]}</Chip>
              <KindTag kind={kindOf(r, personal)} />
              {r.issues.map((i) => (
                <Chip key={i} tone={issueTone(i)}>
                  {ISSUE_TEXT[i]}
                </Chip>
              ))}
            </div>
            {r.issues.length > 0 && (
              <ul className="su-help">
                {r.issues.map((i) => (
                  <li key={i}>{ISSUE_HELP[i]}</li>
                ))}
              </ul>
            )}
            {p.edit && p.members && !me && r.is_active && (
              <div className="row su-actions">
                <button type="button" className="btn btn-sm" onClick={() => onEmail(r)}>
                  <EnvelopeSimpleIcon size={16} aria-hidden="true" />
                  Email a sign-in password
                </button>
              </div>
            )}
            <Facts
              items={[
                [
                  'Sign-in email',
                  <span key="e">
                    {`${KIND_TEXT[kindOf(r, personal)]} (`}
                    <span data-no-translate>@{domainOf(r)}</span>)
                  </span>,
                ],
                ['Last sign-in', when(r.last_login_at)],
                ['Last seen', when(r.last_seen_at)],
                ['Screen time in the period', `${screenTime(r.active_seconds)}${r.days_active ? ` over ${r.days_active} ${r.days_active === 1 ? 'day' : 'days'}` : ''}`],
                ['First opened Prima', r.first_prima_at ? when(r.first_prima_at) : 'Not yet'],
                ['Access', ACCESS_TEXT[r.access] ?? r.access],
              ]}
            />
          </section>

          <section className="su-log-sec" id={sections[1].id} aria-labelledby={`${sections[1].id}-h`}>
            <h3 className="su-log-h" id={`${sections[1].id}-h`}>
              Sign-in
            </h3>
            <Facts
              items={[
                ['Sign-in ways', ways(r).join(', ')],
                // P208: how they really signed in during the period, and with which Microsoft account.
                [
                  'Signed in with (this period)',
                  Object.entries(r.signins_by ?? {})
                    .filter(([, n]) => n)
                    .sort((x, y) => (y[1] ?? 0) - (x[1] ?? 0))
                    .map(([m, n]) => `${METHOD_TEXT[m as UsageAttempt['method']] ?? m} (${n})`)
                    .join(', ') || 'No sign-in in this period',
                ],
                ...(r.ms_signin_email
                  ? ([
                      [
                        'Microsoft sign-in account',
                        <span key="ms" data-no-translate>
                          {r.ms_signin_email}
                          {r.ms_signin_tenant === 'personal' ? ' (personal)' : r.ms_signin_tenant === 'organization' ? ' (work or school)' : ''}
                        </span>,
                      ],
                    ] as [string, ReactNode][])
                  : []),
                ['Two-step sign-in', TWO_FACTOR_TEXT[r.two_factor]],
                ['Failed sign-ins in the period', r.failed_attempts ? String(r.failed_attempts) : 'None'],
              ]}
            />
            <h4 className="su-log-h4">Sign-in tries</h4>
            {attempts.length === 0 ? (
              <p className="muted small">No sign-in tries in this period.</p>
            ) : (
              <ul className="su-list">
                {attempts.map((a) => (
                  <li key={a.id}>
                    <span className="su-list-main">
                      <span className="su-chips">
                        <Chip tone={a.ok ? 'ok' : 'crit'}>{a.ok ? 'Worked' : 'Failed'}</Chip>
                        <span>{METHOD_TEXT[a.method] ?? a.method}</span>
                      </span>
                      <small className="muted">{reasons[a.reason] ?? a.reason_text}</small>
                    </span>
                    <span className="su-list-side">
                      <span>{when(a.ts)}</span>
                      <small className="muted" data-no-translate>
                        {[browserOf(a.user_agent), a.ip].filter(Boolean).join(' · ')}
                      </small>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {moreError && <ErrorNotice error={moreError} />}
            {attempts.length < d.attempts_total && (
              <button type="button" className="btn btn-sm" disabled={loadingMore} aria-busy={loadingMore || undefined} onClick={() => void loadMore()}>
                {loadingMore ? 'Loading…' : `Show more (${d.attempts_total - attempts.length} left)`}
              </button>
            )}
            <h4 className="su-log-h4">Sign-in history</h4>
            {d.audit.length === 0 ? (
              <p className="muted small">Nothing about their sign-in was recorded in this period.</p>
            ) : (
              <ul className="su-list">
                {d.audit.map((x) => (
                  <li key={x.id}>
                    <span className="su-list-main">
                      <span>{AUDIT_TEXT[x.action] ?? x.action}</span>
                      {x.note && (
                        <small className="muted" data-no-translate>
                          {x.note}
                        </small>
                      )}
                    </span>
                    <span className="su-list-side">{when(x.ts)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="su-log-sec" id={sections[2].id} aria-labelledby={`${sections[2].id}-h`}>
            <h3 className="su-log-h" id={`${sections[2].id}-h`}>
              Microsoft 365
            </h3>
            {!bindings ? (
              <p className="muted small">This office does not show Microsoft 365 accounts yet.</p>
            ) : (
              <>
                <div className="su-bind">
                  <div className="su-bind-main">
                    <span className="su-bind-label">Microsoft sign-in</span>
                    <span>
                      {bindings.signin_linked ? (bindings.signin_tenant === 'personal' ? 'Linked to a personal Microsoft account' : bindings.signin_tenant === 'organization' ? 'Linked to a work or school account' : 'Linked') : 'Not linked'}
                    </span>
                    {bindings.signin_email && (
                      <small className="muted" data-no-translate>
                        {bindings.signin_email}
                      </small>
                    )}
                  </div>
                  {mayChange && r.microsoft_linked && (
                    <button type="button" className="btn btn-sm" onClick={() => onReset(r)}>
                      <LinkBreakIcon size={16} aria-hidden="true" />
                      Reset Microsoft link
                    </button>
                  )}
                </div>
                <div className="su-bind">
                  <div className="su-bind-main">
                    <span className="su-bind-label">Work email</span>
                    {bindings.work_email ? <span data-no-translate>{bindings.work_email}</span> : <span className="muted">Not set</span>}
                  </div>
                  {mayChange && bindings.work_email && (
                    <button type="button" className="btn btn-sm" onClick={() => setRemoving({ kind: 'work', email: bindings.work_email as string })}>
                      <TrashIcon size={16} aria-hidden="true" />
                      Remove
                    </button>
                  )}
                </div>
                <h4 className="su-log-h4">{bindings.accounts.length === 1 ? '1 account connected' : `${bindings.accounts.length} accounts connected`}</h4>
                {bindings.accounts.length === 0 ? (
                  <p className="muted small">No Microsoft 365 accounts connected. They connect them on the Microsoft 365 page.</p>
                ) : (
                  <ul className="su-ms-list">
                    {bindings.accounts.map((a) => {
                      const st = MS_STATUS[a.status] ?? { text: a.status, tone: 'neutral' as Tone };
                      return (
                        <li key={a.id} className="su-ms" data-status={a.status}>
                          <div className="su-ms-top">
                            <span className="su-ms-who">
                              <b data-no-translate title={a.email}>
                                {a.email || 'No email yet'}
                              </b>
                              {a.display_name && (
                                <small className="muted" data-no-translate>
                                  {a.display_name}
                                </small>
                              )}
                            </span>
                            {mayChange && (
                              <button type="button" className="btn btn-sm su-ms-remove" onClick={() => setRemoving({ kind: 'account', acct: a })} aria-label={`${a.main ? 'Disconnect' : 'Remove'} ${a.email}`}>
                                <TrashIcon size={16} aria-hidden="true" />
                                {a.main ? 'Disconnect' : 'Remove'}
                              </button>
                            )}
                          </div>
                          <div className="su-chips">
                            <span className="su-tag">{a.main ? 'Main account' : a.label ? `Extra: ${a.label}` : 'Extra account'}</span>
                            <KindTag kind={a.kind} short />
                            {a.tenant && <span className="su-tag">{a.tenant === 'personal' ? 'Personal Microsoft account' : 'Work or school account'}</span>}
                            <Chip tone={st.tone}>{st.text}</Chip>
                            {a.signs_in && <span className="su-tag su-tag-strong">Signs them in</span>}
                          </div>
                          <small className="muted">
                            {[a.connected_at ? `Connected ${when(a.connected_at)}` : '', a.last_sync_at ? `last synced ${ago(a.last_sync_at, Date.now()).toLowerCase()}` : ''].filter(Boolean).join(', ')}
                          </small>
                          {a.last_error && a.status !== 'connected' && <small className="su-bad-text">{a.last_error}</small>}
                          {(a.status === 'reconnect_needed' || a.status === 'error') && <small className="muted">To reconnect, they open the Microsoft 365 page and sign in to this account again.</small>}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </>
            )}
          </section>

          <section className="su-log-sec" id={sections[3].id} aria-labelledby={`${sections[3].id}-h`}>
            <h3 className="su-log-h" id={`${sections[3].id}-h`}>
              Screen time per day
            </h3>
            {days.every((x) => !x.secs) ? (
              <p className="muted small">No screen time in this period.</p>
            ) : (
              <ul className="su-days">
                {days.map((x) => (
                  <li key={x.day} title={x.title}>
                    <span className="su-day">{x.label}</span>
                    <span className="su-track" aria-hidden="true">
                      <span className="su-fill" style={{ width: `${Math.round((x.secs / peak) * 100)}%` }} />
                    </span>
                    <span className="su-day-time">{screenTime(x.secs)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* P205b: what they used the AI for, their chats and the tasks it did, for the same period. */}
          <section className="su-log-sec" id={sections[4].id} aria-labelledby={`${sections[4].id}-h`}>
            <h3 className="su-log-h" id={`${sections[4].id}-h`}>
              AI use
            </h3>
            <PersonAiUse userId={r.user_id} when={base} />
          </section>
        </div>
      )}
    </Drawer>
      {removing && r && (
        <ConfirmDialog
          danger
          title={
            removing.kind === 'work' ? (
              <>
                Remove the work email of <q data-no-translate>{r.name}</q>?
              </>
            ) : (
              <>
                {removing.acct.main ? 'Disconnect ' : 'Remove '}
                <q data-no-translate>{removing.acct.email}</q>
                {' from '}
                <q data-no-translate>{r.name}</q>?
              </>
            )
          }
          body={
            removing.kind === 'work'
              ? 'It is no longer their work email here, and the Microsoft 365 page stops showing it as theirs. It can be set again later.'
              : removing.acct.main
                ? 'This disconnects their main Microsoft 365 account: the office stops reading its mail and calendar, and the mail it synced here is deleted. Their AI, Teams and Prima stop using it until they connect it again on the Microsoft 365 page.'
                : `This disconnects the account and removes it, with the mail it synced here.${removing.acct.status === 'pending' ? ' Their request to add it is cancelled.' : ''} They can add it again on the Microsoft 365 page.`
          }
          confirmLabel={removing.kind === 'account' && removing.acct.main ? 'Disconnect' : 'Remove'}
          run={() => remove(removing)}
          onClose={() => setRemoving(null)}
        />
      )}
    </>
  );
}

function M365Cell({ r }: { r: UsageRow }) {
  const n = r.ms_accounts ?? 0;
  const bad = r.ms_trouble ?? 0;
  if (!n) return <span className="muted">None</span>;
  return (
    <span className="su-m365">
      <span>{n === 1 ? '1 account' : `${n} accounts`}</span>
      {bad > 0 && (
        <span className="su-issue" data-tone="warn" title="They open the Microsoft 365 page and sign in again to reconnect.">
          {bad === 1 ? '1 to reconnect' : `${bad} to reconnect`}
        </span>
      )}
    </span>
  );
}

function dayBars(start: string, end: string, rows: { day: string; active_seconds: number; first_at: string | null; last_at: string | null }[]) {
  const by = new Map(rows.map((r) => [r.day, r]));
  const out: { day: string; label: string; secs: number; title: string }[] = [];
  const d0 = new Date(`${start}T00:00:00Z`);
  const d1 = new Date(`${end}T00:00:00Z`);
  const span = Math.round((d1.getTime() - d0.getTime()) / 86_400_000) + 1;
  const label = (iso: string) => {
    const dt = new Date(`${iso}T00:00:00Z`);
    return `${dt.getUTCDate()} ${MONTHS[dt.getUTCMonth()]}`;
  };
  const one = (iso: string) => {
    const r = by.get(iso);
    const title = r?.first_at && r.last_at ? `${when(r.first_at)} to ${when(r.last_at).split(', ')[1]}` : '';
    out.push({ day: iso, label: label(iso), secs: r?.active_seconds ?? 0, title });
  };
  if (span > 62) {
    // A long period: only the days with screen time.
    for (const r of rows) if (r.active_seconds) one(r.day);
    return out;
  }
  for (let i = 0; i < span; i++) one(new Date(d0.getTime() + i * 86_400_000).toISOString().slice(0, 10));
  return out.reverse(); // newest first
}

// ---------- The printable report ----------

function PrintReport({
  rows,
  all,
  period,
  chosen,
  now,
  personal,
}: {
  rows: UsageRow[];
  all: UsageRow[];
  period: { start: string; end: string; timezone: string };
  chosen: string[];
  now: number;
  personal: ReadonlySet<string>;
}) {
  const count = (s: UsageStatus) => all.filter((r) => r.statuses.includes(s)).length;
  const nPersonal = all.filter((r) => kindOf(r, personal) === 'personal').length;
  return (
    <section className="print-sheet su-print" aria-hidden="true">
      <h1>Sign-in and usage</h1>
      <p>
        {period.start === period.end ? period.start : `${period.start} to ${period.end}`} ({period.timezone}). Printed {when(new Date(now).toISOString())}.
      </p>
      <table className="su-print-sum">
        <tbody>
          <tr>
            <th>Everyone</th>
            <td>{all.length}</td>
            <th>Active in the period</th>
            <td>{count('active')}</td>
            <th>Signed in but idle</th>
            <td>{count('signed_in_not_active')}</td>
          </tr>
          <tr>
            <th>Never signed in</th>
            <td>{count('never_signed_in')}</td>
            <th>Having issues</th>
            <td>{count('issues')}</td>
            <th>Locked now</th>
            <td>{count('locked')}</td>
          </tr>
          <tr>
            <th>Company email</th>
            <td>{all.length - nPersonal}</td>
            <th>Personal email</th>
            <td>{nPersonal}</td>
            <th />
            <td />
          </tr>
        </tbody>
      </table>
      {chosen.length > 0 && (
        <p>
          Filters: {chosen.join(', ')}. {rows.length} of {all.length} people.
        </p>
      )}
      <table className="su-print-rows">
        <thead>
          <tr>
            <th>Name</th>
            <th>Email</th>
            <th>Email type</th>
            <th>Company</th>
            <th>State</th>
            <th>Last sign-in</th>
            <th>Last seen</th>
            <th>Screen time</th>
            <th>Failed</th>
            <th>Issues</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.user_id}>
              <td data-no-translate>{r.name}</td>
              <td data-no-translate>{r.email}</td>
              <td>{KIND_TEXT[kindOf(r, personal)]}</td>
              <td data-no-translate>{r.company || '–'}</td>
              <td>{STATE_TEXT[r.state]}</td>
              <td>{when(r.last_login_at)}</td>
              <td>{when(r.last_seen_at)}</td>
              <td>{screenTime(r.active_seconds)}</td>
              <td>{r.failed_attempts || '–'}</td>
              <td>{r.issues.map((i) => ISSUE_TEXT[i]).join(', ') || '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
