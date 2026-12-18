/**
 * P208 (Fitri, 18 Dec 2026: "the report can be custom: we want to generate a report on all users' email sign-in, using
 * what email, and then other custom reports"): Sign-in and usage > Custom report. A ready-made report (Sign-in email:
 * which email each person signs in with and how), everything, or the columns picked here; for everyone or only the
 * people the filters find. The office builds the file from every person (never one page) and says how many it holds.
 */
import { useMemo, useState } from 'react';
import { usage, type ReportColumns, type UsageFilters } from '../../api/office-usage';
import { Drawer, ErrorNotice, Loading, useLoad, useToast } from '../../ui';

type Kind = 'signin_email' | 'everything' | 'choose';

const KINDS: { id: Kind; label: string; note: string }[] = [
  {
    id: 'signin_email',
    label: 'Sign-in email',
    note: 'Which email each person signs in with and how (Microsoft, email code or password), their Microsoft sign-in account, work email and the Microsoft 365 accounts they connected.',
  },
  { id: 'everything', label: 'Everything', note: 'Every column the office keeps for each person.' },
  { id: 'choose', label: 'Choose columns', note: 'Tick the columns you want, in any mix.' },
];

const SAVED = 'agentic.signinUsage.customReport';

// P208b (Fitri, 18 Dec 2026: "in the People tab why it is not sorted"): the file's own order, Name A to Z unless
// chosen here (it no longer follows whichever column the list was last sorted by).
const SORTS: { id: string; label: string; dir: 'asc' | 'desc' }[] = [
  { id: 'name', label: 'Name (A to Z)', dir: 'asc' },
  { id: 'company', label: 'Company, then name', dir: 'asc' },
  { id: 'department', label: 'Department, then name', dir: 'asc' },
  { id: 'email', label: 'Email (A to Z)', dir: 'asc' },
  { id: 'domain', label: 'Email domain, then name', dir: 'asc' },
  { id: 'email_kind', label: 'Personal email first, then domain', dir: 'asc' },
  { id: 'last_method', label: 'How they last signed in', dir: 'asc' },
  { id: 'ms_signin', label: 'Microsoft sign-in account', dir: 'asc' },
  { id: 'state', label: 'State', dir: 'asc' },
  { id: 'role', label: 'Role', dir: 'asc' },
  { id: 'last_login', label: 'Last sign-in (newest first)', dir: 'desc' },
  { id: 'last_seen', label: 'Last seen (newest first)', dir: 'desc' },
  { id: 'screen_time', label: 'Screen time (most first)', dir: 'desc' },
  { id: 'days_active', label: 'Days active (most first)', dir: 'desc' },
  { id: 'failed', label: 'Failed sign-ins (most first)', dir: 'desc' },
];

interface Saved {
  kind: Kind;
  picked: string[];
  scope: 'everyone' | 'found';
  sort?: string;
}

function loadSaved(): Saved | null {
  try {
    const v = JSON.parse(localStorage.getItem(SAVED) ?? 'null') as Partial<Saved> | null;
    if (!v || !KINDS.some((k) => k.id === v.kind)) return null;
    return {
      kind: v.kind as Kind,
      picked: Array.isArray(v.picked) ? v.picked.filter((x) => typeof x === 'string') : [],
      scope: v.scope === 'found' ? 'found' : 'everyone',
      sort: SORTS.some((x) => x.id === v.sort) ? v.sort : 'name',
    };
  } catch {
    return null;
  }
}

export function CustomReport({
  everyone,
  found,
  filtered,
  base,
  current,
  periodText,
  onClose,
}: {
  /** How many people the report covers without filters, and with the page's filters. */
  everyone: number;
  found: number;
  /** Whether any filter or search is on (otherwise "only the filtered" is the same as everyone). */
  filtered: boolean;
  /** The page's period and sort, without filters (everyone), and with them (the people found). */
  base: UsageFilters;
  current: UsageFilters;
  periodText: string;
  onClose: () => void;
}) {
  const cols = useLoad(() => usage.columns(), []);
  const toast = useToast();
  const saved = useMemo(loadSaved, []);
  const [kind, setKind] = useState<Kind>(saved?.kind ?? 'signin_email');
  const [picked, setPicked] = useState<string[]>(saved?.picked ?? []);
  const [scope, setScope] = useState<'everyone' | 'found'>(filtered ? (saved?.scope ?? 'everyone') : 'everyone');
  const [sort, setSort] = useState(saved?.sort ?? 'name');
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState<'xlsx' | 'csv' | null>(null);

  if (cols.error)
    return (
      <Drawer title="Custom report" onClose={onClose}>
        <ErrorNotice error={cols.error} />
      </Drawer>
    );
  if (!cols.data)
    return (
      <Drawer title="Custom report" onClose={onClose}>
        <Loading what="the report's columns" />
      </Drawer>
    );
  const data: ReportColumns = cols.data;
  const keys = data.columns.map((c) => c.key);
  const preset = data.presets.signin_email ?? [];
  // The columns the file holds, in order: the ready-made report's order, or the office's order for the ticked ones.
  const chosen = kind === 'signin_email' ? preset : kind === 'everything' ? keys : keys.filter((k) => picked.includes(k));
  const defaultTitle = kind === 'signin_email' ? 'Sign-in email' : kind === 'everything' ? 'Sign-in and usage' : 'Custom sign-in report';
  const people = scope === 'found' && filtered ? found : everyone;

  const pick = (k: Kind) => {
    // "Choose columns" starts from what was on screen, so a ready-made report can be changed a little.
    if (k === 'choose' && kind !== 'choose' && picked.length === 0) setPicked(kind === 'signin_email' ? preset : keys);
    setKind(k);
  };
  const flip = (key: string) => setPicked((p) => (p.includes(key) ? p.filter((x) => x !== key) : [...p, key]));

  const download = async (fmt: 'xlsx' | 'csv') => {
    if (chosen.length === 0) return;
    setBusy(fmt);
    try {
      localStorage.setItem(SAVED, JSON.stringify({ kind, picked, scope, sort } satisfies Saved));
      const name = title.trim() || defaultTitle;
      const by = SORTS.find((x) => x.id === sort) ?? SORTS[0];
      const n = await usage.download(
        fmt,
        { ...(scope === 'found' && filtered ? current : base), sort: by.id, dir: by.dir },
        {
          columns: chosen,
          preset: kind === 'signin_email' ? 'signin_email' : undefined,
          title: name,
        },
      );
      toast(n === null ? `${name} downloaded.` : `${name} downloaded: ${n.toLocaleString('en-MY')} ${n === 1 ? 'person' : 'people'}.`);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Drawer title="Custom report" sub="The office builds it from every person, not one page of the list." onClose={onClose}>
      <div className="oa-stack cr">
        <fieldset className="cr-group">
          <legend className="label">Report</legend>
          {KINDS.map((k) => (
            <label key={k.id} className="cr-choice" data-on={kind === k.id || undefined}>
              <input type="radio" name="cr-kind" checked={kind === k.id} onChange={() => pick(k.id)} />
              <span>
                <b>{k.label}</b>
                <span className="muted small cr-note">{k.note}</span>
              </span>
            </label>
          ))}
        </fieldset>

        <fieldset className="cr-group">
          <legend className="label">People</legend>
          <label className="cr-choice" data-on={scope === 'everyone' || undefined}>
            <input type="radio" name="cr-scope" checked={scope === 'everyone'} onChange={() => setScope('everyone')} />
            <span>
              <b>Everyone</b> <span className="muted">({everyone.toLocaleString('en-MY')})</span>
            </span>
          </label>
          <label className="cr-choice" data-on={(scope === 'found' && filtered) || undefined} data-off={!filtered || undefined}>
            <input
              type="radio"
              name="cr-scope"
              disabled={!filtered}
              checked={scope === 'found' && filtered}
              onChange={() => setScope('found')}
            />
            <span>
              <b>Only the people the filters find</b>{' '}
              <span className="muted">({filtered ? found.toLocaleString('en-MY') : 'no filter on'})</span>
            </span>
          </label>
          <p className="muted small">Sign-ins and screen time are counted for {periodText}. Change the period at the top of the page.</p>
        </fieldset>

        <fieldset className="cr-group">
          <legend className="label">
            Columns <span className="muted">({chosen.length})</span>
          </legend>
          {kind === 'choose' ? (
            <>
              <div className="cr-row">
                <button type="button" className="btn btn-sm" onClick={() => setPicked(keys)}>
                  Tick all
                </button>
                <button type="button" className="btn btn-sm" onClick={() => setPicked([])}>
                  Clear
                </button>
                <button type="button" className="btn btn-sm" onClick={() => setPicked(preset)}>
                  Sign-in email columns
                </button>
              </div>
              <div className="cr-cols">
                {data.columns.map((c) => (
                  <label key={c.key} className="cr-col">
                    <input type="checkbox" checked={picked.includes(c.key)} onChange={() => flip(c.key)} />
                    <span>{c.label}</span>
                  </label>
                ))}
              </div>
              {chosen.length === 0 && <p className="muted small">Tick at least one column.</p>}
            </>
          ) : (
            <p className="small cr-list">{chosen.map((k) => data.columns.find((c) => c.key === k)?.label ?? k).join(' · ')}</p>
          )}
        </fieldset>

        <label className="field">
          <span className="label">Sort the people by</span>
          <select className="input" value={sort} onChange={(e) => setSort(e.target.value)}>
            {SORTS.map((x) => (
              <option key={x.id} value={x.id}>
                {x.label}
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          <span className="label">Report name (the file's name)</span>
          <input className="input" value={title} maxLength={80} placeholder={defaultTitle} onChange={(e) => setTitle(e.target.value)} />
        </label>

        <div className="cr-row cr-go">
          <button
            type="button"
            className="btn btn-primary"
            disabled={!!busy || chosen.length === 0}
            aria-busy={busy === 'xlsx' || undefined}
            onClick={() => void download('xlsx')}
          >
            {busy === 'xlsx' ? 'Making the Excel file…' : `Download Excel (${people.toLocaleString('en-MY')})`}
          </button>
          <button
            type="button"
            className="btn"
            disabled={!!busy || chosen.length === 0}
            aria-busy={busy === 'csv' || undefined}
            onClick={() => void download('csv')}
          >
            {busy === 'csv' ? 'Making the CSV file…' : 'Download CSV'}
          </button>
        </div>
        <p className="muted small">
          The Excel file also has a Summary (how many signed in with Microsoft, an email code or a password) and a sheet of sign-in email
          domains.
        </p>
      </div>
    </Drawer>
  );
}
