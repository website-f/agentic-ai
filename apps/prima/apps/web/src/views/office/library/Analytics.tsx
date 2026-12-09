/**
 * P183l (Fitri, 9 Dec 2026: "for library, we don't have analytics to see the uploaded files today, week and this month,
 * and by who, who uploaded the most, and see all analytics things in library ... so I can see who uploaded, with filter
 * and search name as well in library side. Add a new page for this."): the Library's analytics.
 *
 * - Cards: uploads today, this week (from Monday) and this month, with their size; a press picks that period.
 * - The period (today, this week, this month, last month, the last 30 days, or two dates), a search (file or uploader
 *   name), and filters: who uploaded (a searchable pick of everyone whose uploads this person sees), the place (a
 *   company or a Library unit), the file type, and a folder (from the Top folders card).
 * - Uploads per day (bars; by week for a long period), the top uploaders (a press lists only theirs), uploads by place,
 *   by file type and by top folder, and the uploads themselves: sortable, paged, each opening the file in the Library.
 *
 * The office works it all out (GET /api/library/analytics, routers/library_analytics.py) from the files this person may
 * already open in the Library; owners and admins see the whole Library. A deleted file is gone for good, so it is not
 * counted. Days are the company's own (Malaysia time), weeks start on Monday.
 *
 * Two places: the Library's "Analytics" tab (#library/analytics) and its own screen in the menu (#libanalytics).
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowDownIcon, ArrowUpIcon, ChartBarIcon, FolderIcon, UploadSimpleIcon, XIcon } from '@phosphor-icons/react';
import { useApp } from '../../../App';
import { Avatar, Card, Empty, PageHead, Search, Stat, Stats } from '../../../kit';
import { SearchSelect, type SelectOption } from '../../../SearchSelect';
import { ErrorNotice, Loading, useLoad } from '../../../ui';
import { countLine, pageButtons, pageRange } from '../../../datatable-model';
import {
  FILE_TYPES,
  libraryAnalytics,
  libraryPlaces,
  type AnalyticsPeriod,
  type AnalyticsSort,
  type FileTypeKey,
  type LibraryAnalytics as Data,
  type PlaceStat,
  type UploadRow,
} from '../../../api/office-library-analytics';
import { FileGlyph } from './browse-common';
import { LibLink, fileSize } from './docs-shared';
import '../../../styles/office-library.css';
import '../../../styles/library-analytics.css';

const PERIODS: { id: AnalyticsPeriod; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'This week' },
  { id: 'month', label: 'This month' },
  { id: 'last_month', label: 'Last month' },
  { id: '30d', label: 'Last 30 days' },
  { id: 'custom', label: 'Custom' },
];

export const TYPE_LABEL: Record<FileTypeKey, string> = {
  pdf: 'PDF',
  word: 'Word documents',
  sheet: 'Excel and CSV',
  slides: 'PowerPoint',
  image: 'Images',
  text: 'Text files',
  archive: 'ZIP and archives',
  media: 'Video and audio',
  email: 'Emails',
  other: 'Other files',
};

const COLUMNS: { id: AnalyticsSort; label: string; num?: boolean }[] = [
  { id: 'name', label: 'File' },
  { id: 'folder', label: 'Where' },
  { id: 'uploader', label: 'Uploaded by' },
  { id: 'size', label: 'Size', num: true },
  { id: 'type', label: 'Type' },
  { id: 'uploaded_at', label: 'Uploaded' },
];
const SIZES = [25, 50, 100];
const REMOVED = 'Removed person';
const WHOLE_GROUP = 'Whole group';

/** A local day (YYYY-MM-DD, already the company's own day) as "9 Dec 2026". */
const fmtDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const fmtWhen = (iso: string, tz: string) =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: tz });
const nf = (n: number) => n.toLocaleString('en-MY');

/** Where a file sits: its company and unit (or the whole group). */
function placeName(p: Pick<PlaceStat, 'branch_name' | 'department_name' | 'branch_id'>): string {
  const company = p.branch_id ? (p.branch_name ?? 'Removed company') : WHOLE_GROUP;
  return p.department_name ? `${p.department_name} · ${company}` : company;
}

/** The place filter's value: "<company id | none | >|<unit id | none | >" (empty: any). */
const placeValue = (b: string | null, d: string | null) => `${b ?? 'none'}|${d ?? 'none'}`;
function splitPlace(v: string): { branch_id?: string; department_id?: string } {
  if (!v) return {};
  const [b, d] = v.split('|');
  return { ...(b ? { branch_id: b } : {}), ...(d ? { department_id: d } : {}) };
}

function useDebounced<T>(v: T, ms: number): T {
  const [out, setOut] = useState(v);
  useEffect(() => {
    const t = window.setTimeout(() => setOut(v), ms);
    return () => window.clearTimeout(t);
  }, [v, ms]);
  return out;
}

/** The Library analytics as its own screen in Prima's menu (#libanalytics). */
export function LibraryAnalyticsView() {
  const { go } = useApp();
  return (
    <div className="page lan-page">
      <PageHead
        title="Library analytics"
        sub="Who uploaded what to the Library, and when: today, this week, this month or any period."
        actions={
          <button type="button" className="btn" onClick={() => go({ view: 'library' })}>
            <FolderIcon size={16} aria-hidden="true" /> Open the Library
          </button>
        }
      />
      <LibraryAnalytics />
    </div>
  );
}

/** The analytics themselves (the Library's Analytics tab, and the screen above). */
export function LibraryAnalytics({ inLibrary = false }: { inLibrary?: boolean }) {
  const { go } = useApp();
  const [period, setPeriod] = useState<AnalyticsPeriod>('month');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [text, setText] = useState('');
  const q = useDebounced(text.trim(), 300);
  const [uploader, setUploader] = useState('');
  const [place, setPlace] = useState('');
  const [type, setType] = useState<FileTypeKey | ''>('');
  const [folder, setFolder] = useState('');
  const [sort, setSort] = useState<AnalyticsSort>('uploaded_at');
  const [dir, setDir] = useState<'asc' | 'desc'>('desc');
  const [size, setSize] = useState(25);

  const customReady = period !== 'custom' || (!!from && !!to && from <= to);
  const filterKey = [period, from, to, q, uploader, place, type, folder].join('\u0001');
  // A new period, search or filter starts again on page 1 (in the same render: no second request).
  const [pg, setPg] = useState({ key: filterKey, n: 1 });
  const page = pg.key === filterKey ? pg.n : 1;
  const setPage = (n: number) => setPg({ key: filterKey, n });

  const data = useLoad<Data | null>(
    () =>
      customReady
        ? libraryAnalytics({
            period,
            ...(period === 'custom' ? { from, to } : {}),
            q,
            uploader,
            ...splitPlace(place),
            folder,
            type,
            sort,
            dir,
            page,
            size,
          })
        : Promise.resolve(null),
    [filterKey, sort, dir, page, size, customReady],
  );
  const places = useLoad(() => libraryPlaces(), []);
  const d = data.data;
  const tz = d?.period.timezone ?? 'Asia/Kuala_Lumpur';

  const filtered = !!(q || uploader || place || type || folder);
  const clear = () => {
    setText('');
    setUploader('');
    setPlace('');
    setType('');
    setFolder('');
  };
  const pickPeriod = (p: AnalyticsPeriod) => {
    if (p === 'custom' && !from && d) {
      setFrom(d.period.start);
      setTo(d.period.end);
    }
    setPeriod(p);
  };
  const sortBy = (id: AnalyticsSort) => {
    if (sort === id) setDir(dir === 'asc' ? 'desc' : 'asc');
    else {
      setSort(id);
      setDir(id === 'uploaded_at' || id === 'size' ? 'desc' : 'asc');
    }
  };

  const peopleOptions: SelectOption[] = useMemo(
    () => [{ value: '', label: 'Everyone' }, ...(d?.people ?? []).map((p) => ({ value: p.user_id, label: p.name ?? REMOVED }))],
    [d?.people],
  );
  const placeOptions: SelectOption[] = useMemo(() => {
    const out: SelectOption[] = [{ value: '', label: 'Every place' }];
    for (const p of places.data ?? [])
      out.push({ value: p.kind === 'unit' ? `${p.branch_id}|${p.department_id ?? ''}` : `${p.branch_id}|`, label: p.label, group: p.kind === 'unit' ? 'Library units' : 'Companies' });
    out.push({ value: 'none|', label: 'Whole group (no company)', group: 'Companies' });
    // A place picked from the "By place" card that the list above does not hold (a company with no unit, say).
    if (place && !out.some((o) => o.value === place)) {
      const hit = d?.places.find((p) => placeValue(p.branch_id, p.department_id) === place);
      out.push({ value: place, label: hit ? placeName(hit) : 'This place' });
    }
    return out;
  }, [places.data, place, d?.places]);
  const typeOptions: SelectOption[] = [{ value: '', label: 'All types' }, ...FILE_TYPES.map((t) => ({ value: t, label: TYPE_LABEL[t] }))];

  const head = inLibrary ? (
    <div className="od-tab-head">
      <p className="muted od-tab-sub">Who uploaded what to the Library, and when: today, this week, this month or any period.</p>
    </div>
  ) : null;

  if (!d && data.error) {
    return (
      <div className="lan">
        {head}
        <ErrorNotice error={data.error} />
        <button type="button" className="btn lan-fit" onClick={data.reload}>
          Try again
        </button>
      </div>
    );
  }

  const cards = d?.cards;
  const range = pageRange(d?.uploads.page ?? page, d?.uploads.size ?? size, d?.uploads.total ?? 0);

  return (
    <div className="lan" aria-busy={data.loading || undefined}>
      {head}
      {d && (
        <p className="lan-scope muted">
          {d.whole ? 'You see uploads across the whole Library.' : 'You see uploads in the files you may open: your own, and the Library of your company and units.'}
        </p>
      )}

      <Stats>
        <Stat label="Uploaded today" value={cards ? nf(cards.today.files) : '…'} note={cards ? fileSize(cards.today.size) : undefined} icon={<UploadSimpleIcon />} onClick={() => pickPeriod('today')} />
        <Stat label="This week" value={cards ? nf(cards.week.files) : '…'} note={cards ? fileSize(cards.week.size) : undefined} icon={<UploadSimpleIcon />} onClick={() => pickPeriod('week')} />
        <Stat label="This month" value={cards ? nf(cards.month.files) : '…'} note={cards ? fileSize(cards.month.size) : undefined} icon={<UploadSimpleIcon />} onClick={() => pickPeriod('month')} />
        <Stat label="People who uploaded" value={cards ? nf(cards.period.people) : '…'} note={<PeriodLabel d={d} />} icon={<ChartBarIcon />} />
      </Stats>

      <div className="lan-bar">
        <div className="od-seg lan-periods" role="group" aria-label="Period">
          {PERIODS.map((p) => (
            <button key={p.id} type="button" aria-pressed={period === p.id} onClick={() => pickPeriod(p.id)}>
              <span>{p.label}</span>
            </button>
          ))}
        </div>
        {period === 'custom' && (
          <div className="lan-dates">
            <label className="lan-field">
              <span>From</span>
              <input className="input" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label className="lan-field">
              <span>To</span>
              <input className="input" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
            </label>
          </div>
        )}
      </div>
      {period === 'custom' && !customReady && <p className="lan-hint muted">Pick a start and an end date (the end on or after the start).</p>}

      <div className="lan-filters">
        <div className="lan-search">
          <Search value={text} onChange={setText} placeholder="Search a file or uploader name" />
        </div>
        <SearchSelect className="lan-pick" value={uploader} onChange={setUploader} options={peopleOptions} aria-label="Uploaded by" searchable placeholder="Everyone" />
        <SearchSelect className="lan-pick" value={place} onChange={setPlace} options={placeOptions} aria-label="Place" searchable placeholder="Every place" />
        <SearchSelect className="lan-pick" value={type} onChange={(v) => setType(v as FileTypeKey | '')} options={typeOptions} aria-label="File type" placeholder="All types" />
        {filtered && (
          <button type="button" className="btn btn-ghost lan-clear" onClick={clear}>
            <XIcon size={14} aria-hidden="true" /> Clear filters
          </button>
        )}
      </div>
      {folder && (
        <div className="lan-chips">
          <span className="lan-chip">
            <FolderIcon size={14} aria-hidden="true" /> <span>Folder</span>: <span data-no-translate>{folder}</span>
            <button type="button" className="lan-chip-x" onClick={() => setFolder('')} aria-label="Remove the folder filter">
              <XIcon size={12} aria-hidden="true" />
            </button>
          </span>
        </div>
      )}

      {!d ? (
        customReady ? <Loading what="the Library's uploads" /> : null
      ) : (
        <>
          <div className="lan-grid">
            <Card title="Uploads per day" sub={d.period.days > 62 ? 'By week, for a long period.' : undefined}>
              <DayBars d={d} />
            </Card>
            <Card title="Top uploaders" sub="Press a person to list only their uploads.">
              {d.top.length ? (
                <ol className="lan-top">
                  {d.top.map((t, i) => {
                    const on = uploader === t.user_id;
                    return (
                      <li key={t.user_id}>
                        <button type="button" className="lan-top-row" aria-pressed={on} onClick={() => setUploader(on ? '' : t.user_id)}>
                          <span className="lan-rank num">{i + 1}</span>
                          <Avatar name={t.name ?? '?'} size={32} />
                          <span className="lan-top-text">
                            <span className="lan-top-name" data-no-translate={t.name ? true : undefined}>
                              {t.name ?? REMOVED}
                            </span>
                            <span className="lan-top-sub muted">
                              <span>Last upload</span> <span>{fmtWhen(t.last_at, tz)}</span>
                            </span>
                          </span>
                          <span className="lan-top-n">
                            <strong className="num">{nf(t.files)}</strong>
                            <span className="muted">{fileSize(t.size)}</span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <p className="muted lan-none">Nobody uploaded in this period.</p>
              )}
            </Card>
          </div>

          <div className="lan-grid lan-grid-3">
            <Card title="By place" sub="Companies and Library units.">
              <Breakdown
                rows={d.places.map((p) => ({ key: placeValue(p.branch_id, p.department_id), label: placeName(p), files: p.files, size: p.size }))}
                picked={place}
                onPick={(k) => setPlace(place === k ? '' : k)}
                none="No uploads in any place in this period."
                names
              />
            </Card>
            <Card title="By file type">
              <Breakdown
                rows={d.types.map((t) => ({ key: t.type, label: TYPE_LABEL[t.type] ?? t.type, files: t.files, size: t.size }))}
                picked={type}
                onPick={(k) => setType(type === k ? '' : (k as FileTypeKey))}
                none="No uploads of any type in this period."
              />
            </Card>
            <Card title="Top folders">
              <Breakdown
                rows={d.folders.map((f) => ({ key: f.folder, label: f.folder || 'Not in a folder', files: f.files, size: f.size, plain: !f.folder }))}
                picked={folder}
                onPick={(k) => k && setFolder(folder === k ? '' : k)}
                none="No uploads in any folder in this period."
                names
              />
            </Card>
          </div>

          <Card
            title="Uploads"
            sub={<PeriodLabel d={d} />}
            flush
            footer={
              d.uploads.total > 0 ? (
                <Pager
                  page={range.page}
                  pages={range.pages}
                  line={countLine(range.from, range.to, d.uploads.total)}
                  size={size}
                  onPage={setPage}
                  onSize={(n) => {
                    setSize(n);
                    setPage(1);
                  }}
                />
              ) : undefined
            }
          >
            {d.uploads.rows.length ? (
              <div className="table-wrap lan-table-wrap">
                <table className="lan-table">
                  <thead>
                    <tr>
                      {COLUMNS.map((c) => (
                        <th key={c.id} scope="col" className={c.num ? 'num' : undefined} aria-sort={sort === c.id ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                          <button type="button" className="lan-sort" data-on={sort === c.id || undefined} onClick={() => sortBy(c.id)}>
                            {c.label}
                            {sort === c.id && (dir === 'asc' ? <ArrowUpIcon size={12} aria-hidden="true" /> : <ArrowDownIcon size={12} aria-hidden="true" />)}
                          </button>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {d.uploads.rows.map((r) => (
                      <UploadLine key={r.id} r={r} tz={tz} onUploader={(id) => setUploader(id)} />
                    ))}
                  </tbody>
                </table>
              </div>
            ) : filtered ? (
              <Empty
                title="Nothing matches these filters"
                action={
                  <button type="button" className="btn" onClick={clear}>
                    Clear filters
                  </button>
                }
              >
                Clear the search or a filter, or pick a longer period, to see more uploads.
              </Empty>
            ) : (
              <Empty
                title="No uploads in this period"
                action={
                  <button type="button" className="btn" onClick={() => go({ view: 'library' })}>
                    <UploadSimpleIcon size={16} aria-hidden="true" /> Upload in the Library
                  </button>
                }
              >
                Files people upload to the Library show here, with who uploaded them. Pick a longer period, or upload files in the Library&apos;s Files tab.
              </Empty>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

function PeriodLabel({ d }: { d: Data | null }) {
  if (!d) return null;
  return d.period.start === d.period.end ? (
    <span>{fmtDay(d.period.start)}</span>
  ) : (
    <span>
      {fmtDay(d.period.start)} – {fmtDay(d.period.end)}
    </span>
  );
}

/** Uploads per day as bars (by week, from Monday, when the period is longer than two months). */
function DayBars({ d }: { d: Data }) {
  const bars = useMemo(() => {
    if (d.daily.length <= 62) return d.daily.map((x) => ({ key: x.day, label: fmtDay(x.day), files: x.files, size: x.size }));
    const weeks: { key: string; label: string; files: number; size: number }[] = [];
    for (const x of d.daily) {
      const day = new Date(`${x.day}T12:00:00Z`);
      const monday = new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
      const last = weeks[weeks.length - 1];
      if (last && last.key === monday) {
        last.files += x.files;
        last.size += x.size;
      } else weeks.push({ key: monday, label: fmtDay(monday), files: x.files, size: x.size });
    }
    return weeks;
  }, [d.daily]);
  const peak = Math.max(1, ...bars.map((b) => b.files));
  const total = bars.reduce((n, b) => n + b.files, 0);
  if (!total) return <p className="muted lan-none">No uploads in this period yet.</p>;
  const ticks = bars.length > 1 ? [bars[0], bars[Math.floor((bars.length - 1) / 2)], bars[bars.length - 1]] : bars;
  return (
    <div className="lan-chart">
      <div className="lan-bars" role="img" aria-label="Uploads per day" data-many={bars.length > 31 || undefined}>
        {bars.map((b) => (
          <span key={b.key} className="lan-bar-col" title={`${b.label}: ${nf(b.files)} · ${fileSize(b.size)}`}>
            <span className="lan-bar-fill" data-zero={b.files === 0 || undefined} style={{ height: `${Math.max(b.files ? 4 : 1, (b.files / peak) * 100)}%` }} />
          </span>
        ))}
      </div>
      <div className="lan-ticks muted" aria-hidden="true">
        {ticks.map((t, i) => (
          <span key={`${t.key}-${i}`}>{t.label}</span>
        ))}
      </div>
      <p className="lan-peak muted">
        <span>Busiest</span> <span className="num">{nf(peak)}</span>
      </p>
    </div>
  );
}

/** A short ranked list with bars: places, types, folders. A press filters to that row (again: undo). */
function Breakdown({
  rows,
  picked,
  onPick,
  none,
  names,
}: {
  rows: { key: string; label: string; files: number; size: number; plain?: boolean }[];
  picked: string;
  onPick: (key: string) => void;
  none: string;
  /** The labels are names (companies, folders): kept as they are on a Malay screen. */
  names?: boolean;
}) {
  if (!rows.length) return <p className="muted lan-none">{none}</p>;
  const peak = Math.max(1, ...rows.map((r) => r.files));
  return (
    <ul className="lan-break">
      {rows.map((r) => (
        <li key={r.key}>
          <button type="button" className="lan-break-row" aria-pressed={picked === r.key && !!r.key} onClick={() => onPick(r.key)}>
            <span className="lan-break-label" data-no-translate={names && !r.plain ? true : undefined} title={r.label}>
              {r.label}
            </span>
            <span className="lan-break-n">
              <strong className="num">{nf(r.files)}</strong> <span className="muted">{fileSize(r.size)}</span>
            </span>
            <span className="lan-track" aria-hidden="true">
              <span className="lan-track-fill" style={{ width: `${(r.files / peak) * 100}%` }} />
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** A table cell whose column name shows inside it on a phone (where the table becomes cards). */
function Cell({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <td className={className}>
      <span className="lan-cl" aria-hidden="true">
        {label}
      </span>
      <span className="lan-cv">{children}</span>
    </td>
  );
}

function UploadLine({ r, tz, onUploader }: { r: UploadRow; tz: string; onUploader: (id: string) => void }) {
  return (
    <tr>
      <td className="lan-c-file">
        <LibLink kind="f" id={r.id} className="lan-file" title="Open the file in the Library">
          <FileGlyph f={r} size={20} />
          <span className="lan-file-name" data-no-translate>
            {r.name}
          </span>
        </LibLink>
      </td>
      <Cell label="Where" className="lan-c-where">
        <span className="lan-where" data-no-translate>
          {placeName(r)}
        </span>
        {r.folder && (
          <span className="lan-folder muted" data-no-translate title={r.folder}>
            {r.folder}
          </span>
        )}
      </Cell>
      <Cell label="Uploaded by">
        <button type="button" className="lan-who" onClick={() => onUploader(r.uploader_id)} title="List only this person's uploads">
          {r.uploader_name ? <span data-no-translate>{r.uploader_name}</span> : REMOVED}
        </button>
      </Cell>
      <Cell label="Size" className="num">
        {fileSize(r.size)}
      </Cell>
      <Cell label="Type">{TYPE_LABEL[r.type] ?? r.type}</Cell>
      <Cell label="Uploaded" className="lan-c-when">
        {fmtWhen(r.uploaded_at, tz)}
      </Cell>
    </tr>
  );
}

function Pager({ page, pages, line, size, onPage, onSize }: { page: number; pages: number; line: string; size: number; onPage: (n: number) => void; onSize: (n: number) => void }): ReactNode {
  return (
    <div className="lan-pager">
      <span className="muted num">{line}</span>
      <div className="lan-pages" role="group" aria-label="Pages">
        <button type="button" className="btn btn-sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Previous
        </button>
        {pageButtons(page, pages).map((n, i) =>
          n === '…' ? (
            <span key={`gap-${i}`} className="muted">
              …
            </span>
          ) : (
            <button key={n} type="button" className="btn btn-sm lan-pn" aria-current={n === page ? 'page' : undefined} onClick={() => onPage(n)}>
              {n}
            </button>
          ),
        )}
        <button type="button" className="btn btn-sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          Next
        </button>
      </div>
      <label className="lan-size">
        <span className="muted">Rows per page</span>
        <select className="select" value={size} onChange={(e) => onSize(Number(e.target.value))}>
          {SIZES.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
