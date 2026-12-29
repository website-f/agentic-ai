/**
 * Agentic Office (P219, Fitri 29 Dec 2026): HR's staff clock, "add search function to search staff name ... properly
 * organized, got face if any, can see details, paginate to handle a lot of data and make it user friendly for HR to do
 * works and audit". Glue, not upstream: StaffClock.tsx hands the day's board to this list (lines marked P219 there).
 * What counts as late, early, a long break, unknown location or "Needs a look" is upstream's and the server's; this file
 * only finds, sorts, pages and shows it.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { fromMs, type ExportSheet, type StaffClockFlag, type StaffMonthDay } from '@prima/core';
import { api, type StaffClockBoard, type StaffClockPerson } from '../api';
import { OPEN_TOOL, pagedSheets } from '../ScreenTools';
import { Chip, Drawer, ErrorNotice, Loading, dateLabel, useLoad, type Tone } from '../ui';
import './staff-clock-ux.css';

export type ClockRow = StaffClockBoard['rows'][number];

const time = (t: string | null | undefined) => (t ? t.slice(11, 16) : '');
const dur = (min: number) => (min >= 60 ? `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m` : `${min}m`);
const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
const shift = (day: string, by: number) => new Date(Date.parse(`${day}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);
const longDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

/** Every word of the search somewhere in the person's name, job title, company or department, in any order. */
export function matches(q: string, ...of: (string | null | undefined)[]): boolean {
  const text = plain(of.filter(Boolean).join(' '));
  return plain(q)
    .split(/\s+/)
    .every((w) => text.includes(w));
}

// ---------- Pages ----------

const SIZES = [25, 50, 100];
const SIZE_KEY = 'prima.staffclock.rows';

export function usePages<T>(rows: T[], key: string) {
  const [size, setSizeNow] = useState(() => {
    const n = Number(localStorage.getItem(SIZE_KEY));
    return SIZES.includes(n) ? n : SIZES[0];
  });
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [key, size]);
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const at = Math.min(page, pages);
  const setSize = (n: number) => {
    localStorage.setItem(SIZE_KEY, String(n));
    setSizeNow(n);
  };
  return { shown: rows.slice((at - 1) * size, at * size), at, pages, size, setPage, setSize, total: rows.length };
}

export function Pager({ p }: { p: Omit<ReturnType<typeof usePages>, 'shown'> }) {
  if (p.total <= SIZES[0]) return null;
  const from = (p.at - 1) * p.size + 1;
  const near = [...new Set([1, p.at - 1, p.at, p.at + 1, p.pages])].filter((n) => n >= 1 && n <= p.pages);
  return (
    <nav className="sc-pager" aria-label="Pages" data-no-export="">
      <span className="muted small" data-no-translate>
        {`${from}–${Math.min(p.at * p.size, p.total)} / ${p.total}`}
      </span>
      <span className="sc-pages">
        <button className="btn btn-sm" disabled={p.at === 1} onClick={() => p.setPage(p.at - 1)}>
          Previous
        </button>
        {near.map((n, i) => (
          <span key={n} className="sc-page-no" data-no-translate>
            {i > 0 && n - near[i - 1] > 1 && <span className="muted">…</span>}
            <button className="btn btn-sm" aria-current={n === p.at ? 'page' : undefined} onClick={() => p.setPage(n)}>
              {n}
            </button>
          </span>
        ))}
        <button className="btn btn-sm" disabled={p.at === p.pages} onClick={() => p.setPage(p.at + 1)}>
          Next
        </button>
      </span>
      <label className="small sc-size">
        <span className="muted">Rows on a page</span>
        <select className="select" data-native-select value={p.size} onChange={(e) => p.setSize(Number(e.target.value))}>
          {SIZES.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
    </nav>
  );
}

export function SearchBox({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="sc-find">
      <input
        className="input"
        type="search"
        aria-label="Find a staff member"
        placeholder="Find a name, job title or company"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {value && (
        <button type="button" className="sc-find-clear" aria-label="Clear the search" onClick={() => onChange('')}>
          ×
        </button>
      )}
    </div>
  );
}

export function PickOne({
  label,
  all,
  value,
  of,
  onChange,
}: {
  label: string;
  all: string;
  value: string;
  of: string[];
  onChange: (v: string) => void;
}) {
  return (
    <select className="select" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{all}</option>
      {of.map((x) => (
        <option key={x} value={x} data-no-translate>
          {x}
        </option>
      ))}
    </select>
  );
}

export const kinds = (rows: { [k: string]: unknown }[], key: string) =>
  [...new Set(rows.map((r) => r[key]).filter((x): x is string => typeof x === 'string' && !!x))].sort((a, b) => a.localeCompare(b));

// ---------- Faces ----------

function initials(name: string): string {
  const words = name
    .replace(/\b(bin|binti|bt|bte|b|a\/l|a\/p)\b\.?/gi, ' ')
    .split(/\s+/)
    .filter((w) => /[A-Za-z]/.test(w));
  return ((words[0]?.[0] ?? '') + (words[1]?.[0] ?? '')).toUpperCase() || '?';
}

const kept = new Map<string, string | null>();

/** Small photos of the people on this page, asked for once each. */
function useFaces(ids: string[]): Map<string, string | null> {
  const [, seen] = useState(0);
  const need = ids.filter((id) => !kept.has(id));
  const key = need.join(',');
  useEffect(() => {
    if (!key) return;
    let on = true;
    const asked = key.split(',');
    api.staffClockFaces(asked).then(
      (got) => {
        for (const id of asked) kept.set(id, got[id] ?? null);
        if (on) seen((n) => n + 1);
      },
      () => undefined, // no photos this time: the initials stay
    );
    return () => {
      on = false;
    };
  }, [key]);
  return kept;
}

export function Face({ name, src, big }: { name: string; src?: string | null; big?: boolean }) {
  return src ? (
    <img className="sc-face" data-big={big || undefined} src={src} alt="" />
  ) : (
    <span className="sc-face" data-big={big || undefined} aria-hidden="true" data-no-translate>
      {initials(name)}
    </span>
  );
}

// ---------- The day ----------

type View = 'all' | 'in' | 'out' | 'not_in' | 'late' | 'problem' | 'unknown' | 'away' | 'leave' | 'never' | 'break' | 'left';

export function StaffClockDay({
  data,
  day,
  setDay,
  problem,
  flagLabel,
  flagTone,
  location,
  ClockRecord,
}: {
  data: StaffClockBoard;
  day: string;
  setDay: (d: string) => void;
  problem: (r: ClockRow) => boolean;
  flagLabel: Record<StaffClockFlag, string>;
  flagTone: Partial<Record<StaffClockFlag, Tone>>;
  location: Record<ClockRow['location'], { label: string; tone: Tone }>;
  ClockRecord: (p: { id: string }) => ReactNode;
}) {
  const [view, setView] = useState<View>('all');
  const [q, setQ] = useState('');
  const [company, setCompany] = useState('');
  const [dept, setDept] = useState('');
  const [sort, setSort] = useState<'status' | 'name' | 'company' | 'first' | 'late'>('status');
  const [open, setOpen] = useState<ClockRow | null>(null);
  const today = fromMs(Date.now()).slice(0, 10);

  const is: Record<View, (r: ClockRow) => boolean> = {
    all: () => true,
    in: (r) => r.status === 'in',
    out: (r) => r.status === 'out',
    not_in: (r) => r.status === 'not_in',
    late: (r) => !!r.hours?.late,
    problem,
    unknown: (r) => r.location === 'unknown',
    away: (r) => r.location === 'away',
    leave: (r) => r.status === 'not_in' && !!r.leave,
    never: (r) => !r.lastClock,
    break: (r) => !!r.hours?.longBreak,
    left: (r) => r.status === 'in' && r.door.left,
  };
  const tiles: { id: View; label: string; tone?: Tone; always?: boolean }[] = [
    { id: 'all', label: 'All staff', always: true },
    { id: 'in', label: day ? 'Clocked in at day end' : 'Clocked in now', tone: 'ok', always: true },
    { id: 'out', label: 'Clocked out', always: true },
    { id: 'not_in', label: 'Not clocked in', tone: 'neutral', always: true },
    { id: 'late', label: 'Late in', tone: 'warn', always: true },
    { id: 'problem', label: 'Needs a look', tone: 'warn', always: true },
    { id: 'unknown', label: 'Location unknown', tone: 'unknown' },
    { id: 'away', label: 'Away from base', tone: 'warn' },
    { id: 'break', label: 'Break over 1 hour', tone: 'warn' },
    { id: 'left', label: 'Left the office, still signed in', tone: 'warn' },
    { id: 'leave', label: 'On approved leave', tone: 'info' },
    { id: 'never', label: 'Never clocked in', tone: 'crit' },
  ];
  // The tiles count what the search, company and department leave, so they always add up to the list under them.
  const some = useMemo(
    () =>
      data.rows.filter(
        (r) =>
          (!company || r.company === company) &&
          (!dept || r.department === dept) &&
          (!q.trim() || matches(q, r.name, r.title, r.company, r.department)),
      ),
    [data.rows, company, dept, q],
  );
  const rows = useMemo(() => {
    const list = some.filter(is[view]);
    const by: Record<typeof sort, (a: ClockRow, b: ClockRow) => number> = {
      status: () => 0, // the server's order: clocked in, clocked out, not in
      name: (a, b) => a.name.localeCompare(b.name),
      company: (a, b) => a.company.localeCompare(b.company) || a.name.localeCompare(b.name),
      first: (a, b) => (a.hours?.firstIn ?? '9').localeCompare(b.hours?.firstIn ?? '9'),
      late: (a, b) => (b.hours?.lateMin ?? 0) - (a.hours?.lateMin ?? 0),
    };
    return sort === 'status' ? list : [...list].sort(by[sort]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [some, view, sort]);
  const p = usePages(rows, [day, view, q, company, dept, sort].join('|'));
  const faces = useFaces(p.shown.map((r) => r.userId));
  const flagsOf = (r: ClockRow) => (r.clock?.flags ?? []).filter((f) => f !== 'PHOTO_ONLY');
  const statusOf = (r: ClockRow): { text: string; tone: Tone } =>
    r.status === 'in'
      ? { text: 'Clocked in', tone: 'ok' }
      : r.status === 'out'
        ? { text: 'Clocked out', tone: 'neutral' }
        : r.leave
          ? { text: 'On leave', tone: 'info' }
          : !r.lastClock
            ? { text: 'Never clocked in', tone: 'crit' }
            : { text: 'Not in', tone: 'neutral' };

  // Download (the screen's own tool: logged, with a reason) takes every row found, not the page on the screen.
  useEffect(() => {
    const sheet = (): ExportSheet[] => [
      {
        name: `Staff clock ${data.date}`,
        header: [
          'Name',
          'Job title',
          'Company',
          'Department',
          'Status',
          'First in',
          'Last out',
          'Worked',
          'Break',
          'Late (minutes)',
          'Left early',
          'Break over 1 hour',
          'Location',
          'Checks',
          'Last clock-in',
          'Days clocked in so far',
        ],
        rows: rows.map((r) => [
          r.name,
          r.title ?? '',
          r.company,
          r.department ?? '',
          statusOf(r).text,
          time(r.hours?.firstIn),
          r.status === 'out' ? time(r.hours?.lastOut) : '',
          r.hours ? dur(r.hours.workedMin) : '',
          r.hours ? dur(r.hours.breakMin) : '',
          r.hours?.late ? String(r.hours.lateMin) : '',
          r.hours?.early && r.status === 'out' ? 'Yes' : '',
          r.hours?.longBreak ? 'Yes' : '',
          r.status === 'in' ? location[r.location].label : '',
          flagsOf(r)
            .map((f) => flagLabel[f] ?? f)
            .join(', '),
          r.lastClock ? r.lastClock.slice(0, 16).replace('T', ' ') : 'Never',
          String(r.daysClocked),
        ]),
      },
    ];
    pagedSheets.current = sheet;
    return () => {
      if (pagedSheets.current === sheet) pagedSheets.current = null;
    };
  });

  const narrowed = view !== 'all' || !!q || !!company || !!dept;
  return (
    <div className="sc" data-staff-clock-list="">
      <div className="sc-bar">
        <div className="sc-day">
          <button className="btn btn-sm" aria-label="Previous day" onClick={() => setDay(shift(day || data.date, -1))}>
            ‹
          </button>
          <input
            type="date"
            className="input"
            aria-label="Day"
            value={day || data.date}
            max={today}
            onChange={(e) => e.target.value && setDay(e.target.value)}
          />
          <button
            className="btn btn-sm"
            aria-label="Next day"
            disabled={(day || data.date) >= today}
            onClick={() => setDay(shift(day || data.date, 1) >= today ? '' : shift(day || data.date, 1))}
          >
            ›
          </button>
          <b data-no-translate>{longDay(day || data.date)}</b>
          {day && (
            <button className="btn-link" onClick={() => setDay('')}>
              Back to today
            </button>
          )}
        </div>
        <button className="btn btn-sm" onClick={() => window.dispatchEvent(new CustomEvent(OPEN_TOOL, { detail: 'download' }))}>
          Download the list
        </button>
      </div>

      <div className="sc-tiles" role="group" aria-label="Show">
        {tiles.map((t) => {
          const n = some.filter(is[t.id]).length;
          if (!t.always && !n && view !== t.id) return null;
          return (
            <button
              key={t.id}
              type="button"
              className="sc-tile"
              data-tone={n ? t.tone : undefined}
              aria-pressed={view === t.id}
              onClick={() => setView(view === t.id ? 'all' : t.id)}
            >
              <span className="sc-tile-no" data-no-translate>
                {n}
              </span>
              <span className="sc-tile-name">{t.label}</span>
            </button>
          );
        })}
      </div>
      {!data.doorFeed && (
        <p className="muted small sc-note">No office door readings for this day: the door check is unknown, not passed.</p>
      )}

      <section className="panel sc-panel">
        <div className="sc-tools" data-no-export="">
          <SearchBox value={q} onChange={setQ} />
          <PickOne label="Company" all="All companies" value={company} of={kinds(data.rows, 'company')} onChange={setCompany} />
          <PickOne label="Department" all="All departments" value={dept} of={kinds(data.rows, 'department')} onChange={setDept} />
          <select className="select" aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
            <option value="status">Clocked in first</option>
            <option value="name">Name, A to Z</option>
            <option value="company">Company</option>
            <option value="first">Earliest in first</option>
            <option value="late">Latest in first</option>
          </select>
          {narrowed && (
            <button
              className="btn-link"
              onClick={() => {
                setView('all');
                setQ('');
                setCompany('');
                setDept('');
              }}
            >
              Clear the filters
            </button>
          )}
        </div>
        {rows.length === 0 ? (
          <div className="empty">Nobody here.</div>
        ) : (
          <table className="table sc-table" data-keep="all">
            <thead>
              <tr>
                <th>Staff</th>
                <th>Company</th>
                <th>In</th>
                <th>Out</th>
                <th>Worked</th>
                <th>Status</th>
                <th>To check</th>
              </tr>
            </thead>
            <tbody>
              {p.shown.map((r) => {
                const s = statusOf(r);
                return (
                  <tr key={r.userId} onClick={() => setOpen(r)}>
                    <td className="sc-first">
                      <div className="sc-who">
                        <Face name={r.name} src={faces.get(r.userId)} />
                        <span>
                          <button
                            type="button"
                            className="sc-name"
                            data-no-translate
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpen(r);
                            }}
                          >
                            {r.name}
                          </button>
                          <span className="muted small" data-no-translate>
                            {r.title}
                          </span>
                        </span>
                      </div>
                    </td>
                    <td className="sc-co">
                      <span data-no-translate>{r.company}</span>
                      {r.department && <span className="muted small">{r.department}</span>}
                    </td>
                    <td className="sc-num" data-l="In">
                      {r.hours ? time(r.hours.firstIn) : <span className="muted">–</span>}
                    </td>
                    <td className="sc-num" data-l="Out">
                      {r.status === 'out' && r.hours?.lastOut ? time(r.hours.lastOut) : <span className="muted">–</span>}
                    </td>
                    <td className="sc-num" data-l="Worked">
                      {r.hours ? (
                        <>
                          {dur(r.hours.workedMin)}
                          {r.hours.breakMin > 0 && (
                            <span className="muted small">
                              break <span data-no-translate>{dur(r.hours.breakMin)}</span>
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="muted">–</span>
                      )}
                    </td>
                    <td className="sc-status">
                      <Chip tone={s.tone}>{s.text}</Chip>
                      {r.status === 'in' && <span className="muted small">{location[r.location].label}</span>}
                      {r.status === 'not_in' && r.lastClock && (
                        <span className="muted small">
                          last in <span data-no-translate>{dateLabel(r.lastClock.slice(0, 10))}</span>
                        </span>
                      )}
                    </td>
                    <td className="sc-flags">
                      {r.hours?.late && <Chip tone="warn">Late {dur(r.hours.lateMin)}</Chip>}
                      {r.hours?.early && r.status === 'out' && <Chip tone="warn">Left early</Chip>}
                      {r.hours?.longBreak && <Chip tone="warn">Break over 1 hour</Chip>}
                      {r.status === 'in' && r.door.left && <Chip tone="warn">Left the office, still signed in</Chip>}
                      {flagsOf(r).map((f) => (
                        <Chip key={f} tone={flagTone[f] ?? 'crit'}>
                          {flagLabel[f]}
                        </Chip>
                      ))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <Pager p={p} />
      </section>
      {open && (
        <PersonDrawer
          userId={open.userId}
          name={open.name}
          month={(day || data.date).slice(0, 7)}
          clockId={open.clock?.id ?? null}
          face={faces.get(open.userId)}
          flagLabel={flagLabel}
          ClockRecord={ClockRecord}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

// ---------- One person ----------

const MARK: Record<StaffMonthDay['mark'], { text: string; tone: string }> = {
  clocked: { text: 'Clocked in', tone: 'ok' },
  leave: { text: 'On leave', tone: 'info' },
  home: { text: 'Working from home', tone: 'info' },
  holiday: { text: 'Public holiday', tone: 'off' },
  rest: { text: 'Rest day', tone: 'off' },
  no_record: { text: 'No record', tone: 'none' },
  today: { text: 'Today', tone: 'today' },
  future: { text: '', tone: 'off' },
};

/** Their month at a glance, then each clock; one clock opens with its photos and places (upstream's own record). */
export function PersonDrawer({
  userId,
  name,
  month: startMonth,
  clockId,
  face,
  flagLabel,
  ClockRecord,
  onClose,
}: {
  userId: string;
  name: string;
  month: string;
  clockId: string | null;
  face?: string | null;
  flagLabel: Record<StaffClockFlag, string>;
  ClockRecord: (p: { id: string }) => ReactNode;
  onClose: () => void;
}) {
  const [month, setMonth] = useState(startMonth);
  const [record, setRecord] = useState<string | null>(clockId);
  const { data, error } = useLoad<StaffClockPerson>(() => api.staffClockPerson(userId, month), [userId, month]);
  const thisMonth = fromMs(Date.now()).slice(0, 7);
  const step = (by: number) => {
    const [y, m] = month.split('-').map(Number);
    setMonth(new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7));
    setRecord(null);
  };
  const lead = data ? (new Date(`${data.month}-01T00:00:00Z`).getUTCDay() + 6) % 7 : 0;
  const t = data?.totals;
  return (
    <Drawer
      title={<span data-no-translate>{name}</span>}
      sub={data && <span data-no-translate>{[data.person.title, data.person.company].filter(Boolean).join(' · ')}</span>}
      onClose={onClose}
    >
      <div className="sc-person">
        {error && <ErrorNotice error={error} />}
        {!data && !error && <Loading what="this person" />}
        {data && (
          <>
            <div className="sc-id">
              <Face name={name} src={data.face?.photo || face} big />
              <dl>
                {data.person.department && (
                  <div>
                    <dt>Department</dt>
                    <dd>{data.person.department}</dd>
                  </div>
                )}
                <div>
                  <dt>First clock-in</dt>
                  <dd data-no-translate>{data.ever ? dateLabel(data.ever.first.slice(0, 10)) : '–'}</dd>
                </div>
                <div>
                  <dt>Last clock-in</dt>
                  <dd data-no-translate>{data.ever ? `${dateLabel(data.ever.last.slice(0, 10))}, ${time(data.ever.last)}` : '–'}</dd>
                </div>
                <div>
                  <dt>Days clocked in so far</dt>
                  <dd data-no-translate>{data.ever?.days ?? 0}</dd>
                </div>
                {data.reviewsFaces && (
                  <div>
                    <dt>Face for clock-in</dt>
                    <dd>
                      {data.face?.status === 'approved'
                        ? 'Registered'
                        : data.face?.status === 'pending'
                          ? 'Waiting for HR'
                          : 'Not registered'}
                    </dd>
                  </div>
                )}
              </dl>
            </div>
            {!data.ever && (
              <p className="notice" data-tone="warn">
                This person has never clocked in. The clock starts by itself when they sign in and open Prima.
              </p>
            )}
            <div className="sc-month">
              <button className="btn btn-sm" aria-label="Previous month" onClick={() => step(-1)}>
                ‹
              </button>
              <b data-no-translate>
                {new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}
              </b>
              <button className="btn btn-sm" aria-label="Next month" disabled={month >= thisMonth} onClick={() => step(1)}>
                ›
              </button>
            </div>
            {t && (
              <div className="sc-totals">
                {(
                  [
                    ['Days in', t.clockedDays],
                    ['Late', t.late],
                    ['Left early', t.early],
                    ['Leave', t.leaveDays],
                    ['No record', t.noRecordDays],
                    ['Hours', Math.round((t.workedMin / 60) * 10) / 10],
                  ] as const
                ).map(([l, v]) => (
                  <div key={l}>
                    <b data-no-translate>{v}</b>
                    <span>{l}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="sc-cal" data-no-export="">
              {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
                <span key={i} className="sc-cal-head" data-no-translate>
                  {d}
                </span>
              ))}
              {Array.from({ length: lead }, (_, i) => (
                <span key={`x${i}`} />
              ))}
              {data.days.map((d) => {
                const c = data.clocks.find((x) => x.in.receivedAt.slice(0, 10) === d.date);
                const bad = d.mark === 'clocked' && (d.late || d.early || d.longBreak);
                const said = [d.date, MARK[d.mark].text, d.late ? `late ${d.lateMin} min` : '', d.early ? 'left early' : '']
                  .filter(Boolean)
                  .join(', ');
                return (
                  <button
                    key={d.date}
                    type="button"
                    className="sc-cal-day"
                    data-tone={bad ? 'warn' : c && d.mark !== 'clocked' ? 'ok' : MARK[d.mark].tone}
                    data-on={(!!c && c.id === record) || undefined}
                    disabled={!c}
                    title={said}
                    aria-label={said}
                    data-no-translate
                    onClick={() => c && setRecord(c.id)}
                  >
                    {Number(d.date.slice(8))}
                  </button>
                );
              })}
            </div>
            <p className="muted small">
              Green: clocked in. Orange: late, left early or a long break. Purple: no record. Blue: leave or home.
            </p>
            {data.clocks.length > 0 && (
              <div className="list sc-clocks">
                {data.clocks.map((c) => (
                  <div key={c.id}>
                    <button
                      type="button"
                      className="list-item list-button"
                      aria-expanded={record === c.id}
                      onClick={() => setRecord(record === c.id ? null : c.id)}
                    >
                      <span>
                        <b data-no-translate>{longDay(c.in.receivedAt.slice(0, 10))}</b>
                        <span className="muted small" data-no-translate>
                          {`${time(c.in.receivedAt)} – ${c.out ? time(c.out.receivedAt) : '…'}`}
                        </span>
                      </span>
                      <span className="sc-flags">
                        {c.flags
                          .filter((f) => f !== 'PHOTO_ONLY')
                          .map((f) => (
                            <Chip key={f} tone="warn">
                              {flagLabel[f]}
                            </Chip>
                          ))}
                      </span>
                    </button>
                    {record === c.id && (
                      <div className="sc-record">
                        <ClockRecord id={c.id} />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </Drawer>
  );
}
