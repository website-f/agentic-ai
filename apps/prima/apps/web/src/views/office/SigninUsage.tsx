/**
 * P155 (Fitri, 1 Dec 2026: "in prima add one page to list out all users, and then their status of logged in, which can
 * log in already and actually used this and their screen time and their logs, and then who are not used this system
 * yet, and then who are having issues on logging in ... advanced datatables with advanced filters and reports and can
 * export as well"): Members and organization > Sign-in and usage.
 *
 * - Cards: everyone, active in the period, signed in but idle, never signed in, having issues, locked now. A card picks
 *   that filter (again: shows everyone).
 * - The table: everyone the office lets this person manage (members.manage), for the chosen period, with filters
 *   (state, status, company, department, role, access, issue, two-step, Microsoft, last seen), sort, column chooser,
 *   search and pages; phones get cards. Excel and CSV come from the office with the same filters; Print gives a
 *   summary report of the rows found.
 * - A row opens the person's log: sign-in tries (worked / failed and why), sign-in history, screen time per day, the
 *   first time they opened Prima, and the quick fixes the office already has (email a sign-in password, reset the
 *   Microsoft link).
 * - Below: emails nobody here has that tried to sign in.
 * Screen time is counted from a heartbeat the office and Prima send once a minute while the person really uses the
 * screen (activity-beat.ts); it starts from 1 Dec 2026, so earlier days show sign-ins only.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { ArrowClockwiseIcon, ColumnsIcon, EnvelopeSimpleIcon, FileCsvIcon, FileXlsIcon, LinkBreakIcon, PrinterIcon } from '@phosphor-icons/react';
import {
  ALL,
  usage,
  type TwoFactorState,
  type UsageAttempt,
  type UsageFilters,
  type UsageIssue,
  type UsagePeriod,
  type UsageRow,
  type UsageState,
  type UsageStatus,
} from '../../api/office-usage';
import { DataTable, useTableState, type DtColumn, type DtFilter } from '../../DataTable';
import { haystack, viewRows, type TableState } from '../../datatable-model';
import { Card, Empty, Facts, Stat, Stats } from '../../kit';
import { Chip, Drawer, ErrorNotice, Loading, useLoad, useToast, type Tone } from '../../ui';
import { EmailSignin, ResetMicrosoft } from './Members';
import { roleLabel, usePowers } from './shared';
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
const ISSUE_HELP: Record<UsageIssue, string> = {
  failed_signins: 'Their sign-ins failed in this period and none worked since.',
  locked: 'Too many wrong passwords or codes. It opens again by itself within 15 minutes, or email them a sign-in password.',
  microsoft_error: 'Their Microsoft connection stopped. They sign in with Microsoft again to fix it.',
  password_not_used: 'A sign-in password was emailed to them and they have not signed in yet. Ask them to look in Junk too.',
  twofa_due: 'Two-step sign-in is required of them and not set up yet. They are asked to set it up when they sign in.',
  prima_relink: 'Their Prima account is brought up to date the next time they open Prima.',
};
const TWO_FACTOR_TEXT: Record<TwoFactorState, string> = { on: 'On', required_not_set: 'Required, not set up', off: 'Off' };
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

/** The table's state as the office's filters, so the files hold exactly the rows on screen. */
function serverFilters(base: Pick<UsageFilters, 'period' | 'from' | 'to'>, st: TableState): UsageFilters {
  const f = st.f;
  return {
    ...base,
    q: st.q,
    company: f.company,
    department: f.department,
    role: f.role,
    access: f.access,
    status: f.status,
    state: f.state,
    issue: f.issue,
    twofa: f.twofa,
    microsoft: f.microsoft,
    seen: f.seen,
    sort: st.sort || 'name',
    dir: st.dir,
  };
}

// ---------- Optional columns ----------

const OPTIONAL: { id: string; label: string; on: boolean }[] = [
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
  { id: 'first_prima', label: 'First opened Prima', on: false },
  { id: 'prima_calls', label: 'Prima calls', on: false },
];
const COLS_KEY = 'prima.signin-usage.columns';

function useColumnChoice(): [Set<string>, (id: string, on: boolean) => void, () => void] {
  const defaults = () => new Set(OPTIONAL.filter((c) => c.on).map((c) => c.id));
  const [shown, setShown] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem(COLS_KEY);
      const ids = raw ? (JSON.parse(raw) as unknown) : null;
      if (Array.isArray(ids)) return new Set(ids.filter((x): x is string => typeof x === 'string'));
    } catch {
      // private window: the defaults
    }
    return defaults();
  });
  const keep = (next: Set<string>) => {
    setShown(next);
    try {
      localStorage.setItem(COLS_KEY, JSON.stringify([...next]));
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

function ColumnChooser({ shown, toggle, reset }: { shown: Set<string>; toggle: (id: string, on: boolean) => void; reset: () => void }) {
  return (
    <details className="su-cols">
      <summary className="btn btn-sm">
        <ColumnsIcon size={16} aria-hidden="true" />
        Columns
      </summary>
      <div className="su-cols-menu" role="group" aria-label="Columns to show">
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

// ---------- The tab ----------

const TABLE_KEY = 'office.signin-usage';

export function SigninUsageTab() {
  const p = usePowers();
  const toast = useToast();
  const [period, setPeriod] = useState<UsagePeriod>('30d');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const ready = period !== 'custom' || (!!from && !!to && from <= to);
  const base = useMemo(() => ({ period, from: period === 'custom' ? from : undefined, to: period === 'custom' ? to : undefined }), [period, from, to]);
  const data = useLoad(() => (ready ? usage.list(base, 1, ALL) : Promise.resolve(null)), [ready, base]);
  const table = useTableState(TABLE_KEY, { sort: 'name' });
  const [shown, toggle, resetCols] = useColumnChoice();
  const [openId, setOpenId] = useState<string | null>(null);
  const [emailing, setEmailing] = useState<UsageRow | null>(null);
  const [resetting, setResetting] = useState<UsageRow | null>(null);
  const [busy, setBusy] = useState<'xlsx' | 'csv' | null>(null);
  const now = Date.now();
  const rows = data.data?.items ?? null;
  const isMe = (r: UsageRow) => r.user_id === p.me.user.id;

  const companyName = useMemo(() => new Map((rows ?? []).filter((r) => r.company_id).map((r) => [r.company_id as string, r.company ?? ''])), [rows]);
  const deptName = useMemo(() => new Map((rows ?? []).filter((r) => r.department_id).map((r) => [r.department_id as string, r.department ?? ''])), [rows]);

  const all: DtColumn<UsageRow>[] = [
    {
      id: 'name',
      label: 'Name',
      value: (r) => r.name,
      phone: 'title',
      render: (r) => (
        <span className="oa-name">
          <b data-no-translate>{r.name}</b>
          {isMe(r) && <Chip tone="info">You</Chip>}
          <small data-no-translate>{r.email}</small>
        </span>
      ),
      exportValue: (r) => r.name,
    },
    {
      id: 'state',
      label: 'State',
      value: (r) => STATE_TEXT[r.state],
      translate: true,
      phone: 'sub',
      render: (r) => <Chip tone={STATE_TONE[r.state]}>{STATE_TEXT[r.state]}</Chip>,
    },
    { id: 'company', label: 'Company', value: (r) => r.company, render: (r) => <span data-no-translate>{r.company || '–'}</span>, hideBelow: 1000 },
    { id: 'department', label: 'Department', value: (r) => r.department, render: (r) => <span data-no-translate>{r.department || '–'}</span>, hideBelow: 1100 },
    { id: 'role', label: 'Role', value: (r) => roleLabel(r.role), translate: true, hideBelow: 1100 },
    { id: 'access', label: 'Access', value: (r) => (r.access === 'prima_only' ? 'Prima only' : 'Office and Prima'), translate: true, hideBelow: 1200 },
    { id: 'last_login', label: 'Last sign-in', value: (r) => r.last_login_at, sort: 'date', render: (r) => <span title={when(r.last_login_at)}>{r.last_login_at ? ago(r.last_login_at, now) : <span className="muted">Never</span>}</span> },
    { id: 'last_seen', label: 'Last seen', value: (r) => r.last_seen_at, sort: 'date', render: (r) => <span title={when(r.last_seen_at)}>{r.last_seen_at ? ago(r.last_seen_at, now) : <span className="muted">–</span>}</span>, hideBelow: 800 },
    { id: 'screen_time', label: 'Screen time', value: (r) => r.active_seconds, sort: 'number', render: (r) => screenTime(r.active_seconds), exportValue: (r) => screenTime(r.active_seconds) },
    { id: 'days_active', label: 'Days active', value: (r) => r.days_active, sort: 'number', hideBelow: 1100 },
    {
      id: 'failed',
      label: 'Failed sign-ins',
      value: (r) => r.failed_attempts,
      sort: 'number',
      render: (r) => (r.failed_attempts ? <span className="su-bad" title={r.last_failure_reason ? (data.data?.reasons[r.last_failure_reason] ?? r.last_failure_reason) : undefined}>{r.failed_attempts}</span> : '–'),
      hideBelow: 900,
    },
    {
      id: 'issues',
      label: 'Issues',
      value: (r) => r.issues.map((i) => ISSUE_TEXT[i]).join(', ') || null,
      translate: true,
      sort: false,
      render: (r) =>
        r.issues.length ? (
          <span className="su-chips">
            {r.issues.map((i) => (
              <Chip key={i} tone={i === 'locked' || i === 'failed_signins' ? 'crit' : 'warn'} title={ISSUE_HELP[i]}>
                {ISSUE_TEXT[i]}
              </Chip>
            ))}
          </span>
        ) : (
          '–'
        ),
      hideBelow: 1000,
    },
    { id: 'ways', label: 'Sign-in ways', value: (r) => ways(r).join(', '), translate: true, sort: false, hideBelow: 1300 },
    { id: 'two_factor', label: 'Two-step sign-in', value: (r) => TWO_FACTOR_TEXT[r.two_factor], translate: true, hideBelow: 1300 },
    { id: 'first_prima', label: 'First opened Prima', value: (r) => r.first_prima_at, sort: 'date', render: (r) => <span title={when(r.first_prima_at)}>{r.first_prima_at ? when(r.first_prima_at) : '–'}</span>, hideBelow: 1300 },
    { id: 'prima_calls', label: 'Prima calls', value: (r) => r.prima_calls, sort: 'number', hideBelow: 1300 },
  ];
  const columns = all.filter((c) => c.id === 'name' || c.id === 'state' || shown.has(c.id));
  const searchText = (r: UsageRow) => `${r.email} ${r.job_title ?? ''}`;

  const filters: DtFilter<UsageRow>[] = [
    { id: 'status', label: 'Shows', value: (r) => r.statuses, optionLabel: (s) => STATUS_TEXT[s as UsageStatus] ?? s, allLabel: 'Everyone' },
    { id: 'state', label: 'State', value: (r) => r.state, optionLabel: (s) => STATE_TEXT[s as UsageState] ?? s, allLabel: 'Any state' },
    { id: 'issue', label: 'Issue', value: (r) => r.issues, optionLabel: (s) => ISSUE_TEXT[s as UsageIssue] ?? s, allLabel: 'Any issue' },
    { id: 'company', label: 'Company', value: (r) => r.company_id, optionLabel: (id) => companyName.get(id) ?? id, allLabel: 'Every company' },
    { id: 'department', label: 'Department', value: (r) => r.department_id, optionLabel: (id) => deptName.get(id) ?? id, allLabel: 'Every department' },
    { id: 'role', label: 'Role', value: (r) => r.role, optionLabel: roleLabel, allLabel: 'Every role' },
    { id: 'access', label: 'Access', value: (r) => r.access, optionLabel: (a) => (a === 'prima_only' ? 'Prima only' : 'Office and Prima'), allLabel: 'Any access' },
    { id: 'twofa', label: 'Two-step sign-in', value: (r) => r.two_factor, optionLabel: (s) => TWO_FACTOR_TEXT[s as TwoFactorState] ?? s, allLabel: 'Any' },
    {
      id: 'microsoft',
      label: 'Microsoft',
      value: (r) => (r.microsoft_linked ? 'yes' : 'no'),
      options: [
        { value: 'yes', label: 'Linked' },
        { value: 'no', label: 'Not linked' },
      ],
      allLabel: 'Any',
    },
    { id: 'seen', label: 'Last seen', value: (r) => seenBucket(r, now), options: SEEN, allLabel: 'Any time' },
  ];

  const pick = (status: UsageStatus | '') => table.set({ f: { status: table.state.f.status === status ? '' : status } });
  const count = (s: UsageStatus) => rows?.filter((r) => r.statuses.includes(s)).length ?? 0;
  const num = (n: number) => (rows ? n : '…');
  const period0 = data.data?.period;

  const download = async (kind: 'xlsx' | 'csv') => {
    setBusy(kind);
    try {
      await usage.download(kind, serverFilters(base, table.state));
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const found = rows ? viewRows(rows, columns, filters, table.state, (r) => haystack(r, columns, null, searchText)).all : [];
  const open = (r: UsageRow) => setOpenId(r.user_id);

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
          {period0 && (
            <span className="muted small">
              {period0.start === period0.end ? period0.start : `${period0.start} to ${period0.end}`}
            </span>
          )}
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

      <DataTable
        label="Sign-in and usage"
        control={table}
        rows={rows}
        rowKey={(r) => r.user_id}
        columns={columns}
        filters={filters}
        searchText={searchText}
        searchPlaceholder="Search name, email or job title"
        loading={data.loading && !data.data}
        loadingWhat="sign-in and usage"
        error={data.error}
        empty={<Empty title="No one to show.">Nobody the office lets you manage is in this list yet.</Empty>}
        rowTone={(r) => (r.state === 'has_issues' ? 'crit' : r.state === 'never_signed_in' ? 'info' : undefined)}
        recordName={(r) => r.name}
        onView={open}
        viewLabel="Open log"
        actions={(r) => [
          {
            label: 'Email a sign-in password',
            icon: <EnvelopeSimpleIcon size={16} aria-hidden="true" />,
            hidden: !p.members || !r.is_active || isMe(r),
            onClick: () => setEmailing(r),
          },
          {
            label: 'Reset Microsoft link',
            icon: <LinkBreakIcon size={16} aria-hidden="true" />,
            hidden: !p.members || !r.microsoft_linked || isMe(r),
            onClick: () => setResetting(r),
          },
        ]}
        exportable={false}
        toolbar={
          <div className="su-tools">
            <ColumnChooser shown={shown} toggle={toggle} reset={resetCols} />
            <button type="button" className="btn btn-sm" disabled={!rows || !!busy} aria-busy={busy === 'xlsx' || undefined} onClick={() => void download('xlsx')}>
              <FileXlsIcon size={16} aria-hidden="true" />
              Excel
            </button>
            <button type="button" className="btn btn-sm" disabled={!rows || !!busy} aria-busy={busy === 'csv' || undefined} onClick={() => void download('csv')}>
              <FileCsvIcon size={16} aria-hidden="true" />
              CSV
            </button>
            <button type="button" className="btn btn-sm" disabled={!rows} onClick={() => window.print()}>
              <PrinterIcon size={16} aria-hidden="true" />
              Print report
            </button>
          </div>
        }
      />

      <UnknownEmails items={data.data?.unknown ?? null} reasons={data.data?.reasons ?? {}} />

      <p className="muted small">
        Screen time counts the minutes someone really uses the office or Prima (the page is open and they type, click,
        scroll or touch). It is counted from 1 Dec 2026; earlier days show sign-ins only.
      </p>

      {rows && data.data && <PrintReport rows={found} all={rows} period={data.data.period} state={table.state} now={now} />}

      {openId && <PersonLog userId={openId} base={base} reasons={data.data?.reasons ?? {}} onClose={() => setOpenId(null)} onEmail={setEmailing} onReset={setResetting} />}
      {emailing && <EmailSignin member={emailing} onClose={() => setEmailing(null)} />}
      {resetting && <ResetMicrosoft member={resetting} onClose={() => setResetting(null)} />}
    </div>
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

// ---------- One person's log ----------

function PersonLog({
  userId,
  base,
  reasons,
  onClose,
  onEmail,
  onReset,
}: {
  userId: string;
  base: Pick<UsageFilters, 'period' | 'from' | 'to'>;
  reasons: Record<string, string>;
  onClose: () => void;
  onEmail: (r: UsageRow) => void;
  onReset: (r: UsageRow) => void;
}) {
  const p = usePowers();
  const log = useLoad(() => usage.log(userId, base), [userId, base]);
  const [more, setMore] = useState<UsageAttempt[]>([]);
  const [page, setPage] = useState(1);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const d = log.data;
  const r = d?.person;
  const me = r?.user_id === p.me.user.id;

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

  const attempts = d ? [...d.attempts, ...more] : [];
  const days = d ? dayBars(d.period.start, d.period.end, d.days) : [];
  const peak = Math.max(60, ...days.map((x) => x.secs));

  return (
    <Drawer title={r ? <span data-no-translate>{r.name}</span> : 'Sign-in log'} sub={r ? <span data-no-translate>{r.email}</span> : undefined} onClose={onClose}>
      {log.error ? (
        <ErrorNotice error={log.error} />
      ) : !d || !r ? (
        <Loading what="their log" />
      ) : (
        <div className="oa-stack su-log">
          <div className="su-chips">
            <Chip tone={STATE_TONE[r.state]}>{STATE_TEXT[r.state]}</Chip>
            {r.issues.map((i) => (
              <Chip key={i} tone={i === 'locked' || i === 'failed_signins' ? 'crit' : 'warn'}>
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
          {p.members && !me && (r.is_active || r.microsoft_linked) && (
            <div className="row su-actions">
              {r.is_active && (
                <button type="button" className="btn btn-sm" onClick={() => onEmail(r)}>
                  <EnvelopeSimpleIcon size={16} aria-hidden="true" />
                  Email a sign-in password
                </button>
              )}
              {r.microsoft_linked && (
                <button type="button" className="btn btn-sm" onClick={() => onReset(r)}>
                  <LinkBreakIcon size={16} aria-hidden="true" />
                  Reset Microsoft link
                </button>
              )}
            </div>
          )}
          <Facts
            items={[
              ['Last sign-in', when(r.last_login_at)],
              ['Last seen', when(r.last_seen_at)],
              ['Screen time in the period', `${screenTime(r.active_seconds)}${r.days_active ? ` over ${r.days_active} ${r.days_active === 1 ? 'day' : 'days'}` : ''}`],
              ['First opened Prima', r.first_prima_at ? when(r.first_prima_at) : 'Not yet'],
              ['Sign-in ways', ways(r).join(', ')],
              ['Two-step sign-in', TWO_FACTOR_TEXT[r.two_factor]],
              ['Access', r.access === 'prima_only' ? 'Prima only' : 'Office and Prima'],
              ...(r.microsoft_status ? ([['Microsoft connection', r.microsoft_error ? `${r.microsoft_status}: ${r.microsoft_error}` : r.microsoft_status]] as [ReactNode, ReactNode][]) : []),
            ]}
          />

          <section>
            <h3 className="oa-h3">Screen time per day</h3>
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

          <section>
            <h3 className="oa-h3">Sign-in tries</h3>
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
          </section>

          <section>
            <h3 className="oa-h3">Sign-in history</h3>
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
        </div>
      )}
    </Drawer>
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

function PrintReport({ rows, all, period, state, now }: { rows: UsageRow[]; all: UsageRow[]; period: { start: string; end: string; timezone: string }; state: TableState; now: number }) {
  const count = (s: UsageStatus) => all.filter((r) => r.statuses.includes(s)).length;
  const chosen = Object.entries(state.f).filter(([, v]) => v);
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
        </tbody>
      </table>
      {(chosen.length > 0 || state.q) && (
        <p>
          Filters: {[state.q ? `search "${state.q}"` : '', ...chosen.map(([k, v]) => `${k} = ${v}`)].filter(Boolean).join(', ')}. {rows.length} of {all.length} people.
        </p>
      )}
      <table className="su-print-rows">
        <thead>
          <tr>
            <th>Name</th>
            <th>Email</th>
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
