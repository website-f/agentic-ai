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
 *
 * P196 (Fitri, 14 Dec 2026: "not just the file uploaded but the page that file uploaded, the page count ... and make sure
 * we can know that person's analytics, library uploads as well"): every count shows its pages too (a PDF's pages, a Word
 * file's saved page count, a PowerPoint's slides, an Excel file's sheets, one for a picture); a "By person" list holds
 * everyone who uploaded in the period (sortable by files, pages or size), and choosing a person opens their own panel:
 * the period's and all-time files, pages and size, first and last upload, and the days they uploaded.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChartBarIcon,
  FileTextIcon,
  FolderIcon,
  UploadSimpleIcon,
  UsersIcon,
  XIcon,
} from '@phosphor-icons/react';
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
  type PersonSummary,
  type PlaceStat,
  type UploaderStat,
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
  { id: 'pages', label: 'Pages', num: true },
  { id: 'type', label: 'Type' },
  { id: 'uploaded_at', label: 'Uploaded' },
];
const SIZES = [25, 50, 100];
const REMOVED = 'Removed person';
const WHOLE_GROUP = 'Whole group';

/** A local day (YYYY-MM-DD, already the company's own day) as "9 Dec 2026". */
const fmtDay = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const fmtWhen = (iso: string, tz: string) =>
  new Date(iso).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: tz,
  });
const nf = (n: number) => n.toLocaleString('en-MY');
/** "1 page", "1,204 pages" (P196). */
const pagesLine = (n: number) => (n === 1 ? '1 page' : `${nf(n)} pages`);

/** Pages and size under a count: "12 pages · 3.4 MB" (each part its own text, so each is translated). */
function PagesSize({ pages, size }: { pages: number; size: number }) {
  return (
    <span className="lan-ps">
      <span>{pagesLine(pages)}</span>
      <span aria-hidden="true"> · </span>
      <span>{fileSize(size)}</span>
    </span>
  );
}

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
      out.push({
        value: p.kind === 'unit' ? `${p.branch_id}|${p.department_id ?? ''}` : `${p.branch_id}|`,
        label: p.label,
        group: p.kind === 'unit' ? 'Library units' : 'Companies',
      });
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
          {d.whole
            ? 'You see uploads across the whole Library.'
            : 'You see uploads in the files you may open: your own, and the Library of your company and units.'}
        </p>
      )}

      <Stats>
        <Stat
          label="Uploaded today"
          value={cards ? nf(cards.today.files) : '…'}
          note={cards ? <PagesSize {...cards.today} /> : undefined}
          icon={<UploadSimpleIcon />}
          onClick={() => pickPeriod('today')}
        />
        <Stat
          label="This week"
          value={cards ? nf(cards.week.files) : '…'}
          note={cards ? <PagesSize {...cards.week} /> : undefined}
          icon={<UploadSimpleIcon />}
          onClick={() => pickPeriod('week')}
        />
        <Stat
          label="This month"
          value={cards ? nf(cards.month.files) : '…'}
          note={cards ? <PagesSize {...cards.month} /> : undefined}
          icon={<UploadSimpleIcon />}
          onClick={() => pickPeriod('month')}
        />
        <Stat label="Pages uploaded" value={cards ? nf(cards.period.pages) : '…'} note={<PeriodLabel d={d} />} icon={<FileTextIcon />} />
        <Stat
          label="People who uploaded"
          value={cards ? nf(cards.period.people) : '…'}
          note={<PeriodLabel d={d} />}
          icon={<ChartBarIcon />}
        />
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
      {period === 'custom' && !customReady && (
        <p className="lan-hint muted">Pick a start and an end date (the end on or after the start).</p>
      )}

      <div className="lan-filters">
        <div className="lan-search">
          <Search value={text} onChange={setText} placeholder="Search a file or uploader name" />
        </div>
        <SearchSelect
          className="lan-pick"
          value={uploader}
          onChange={setUploader}
          options={peopleOptions}
          aria-label="Uploaded by"
          searchable
          placeholder="Everyone"
        />
        <SearchSelect
          className="lan-pick"
          value={place}
          onChange={setPlace}
          options={placeOptions}
          aria-label="Place"
          searchable
          placeholder="Every place"
        />
        <SearchSelect
          className="lan-pick"
          value={type}
          onChange={(v) => setType(v as FileTypeKey | '')}
          options={typeOptions}
          aria-label="File type"
          placeholder="All types"
        />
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
        customReady ? (
          <Loading what="the Library's uploads" />
        ) : null
      ) : (
        <>
          {d.person && <PersonPanel p={d.person} tz={tz} d={d} onClose={() => setUploader('')} />}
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
                            <span className="muted">
                              <PagesSize pages={t.pages} size={t.size} />
                            </span>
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
                rows={d.places.map((p) => ({
                  key: placeValue(p.branch_id, p.department_id),
                  label: placeName(p),
                  files: p.files,
                  size: p.size,
                  pages: p.pages,
                }))}
                picked={place}
                onPick={(k) => setPlace(place === k ? '' : k)}
                none="No uploads in any place in this period."
                names
              />
            </Card>
            <Card title="By file type">
              <Breakdown
                rows={d.types.map((t) => ({
                  key: t.type,
                  label: TYPE_LABEL[t.type] ?? t.type,
                  files: t.files,
                  size: t.size,
                  pages: t.pages,
                }))}
                picked={type}
                onPick={(k) => setType(type === k ? '' : (k as FileTypeKey))}
                none="No uploads of any type in this period."
              />
            </Card>
            <Card title="Top folders">
              <Breakdown
                rows={d.folders.map((f) => ({
                  key: f.folder,
                  label: f.folder || 'Not in a folder',
                  files: f.files,
                  size: f.size,
                  pages: f.pages,
                  plain: !f.folder,
                }))}
                picked={folder}
                onPick={(k) => k && setFolder(folder === k ? '' : k)}
                none="No uploads in any folder in this period."
                names
              />
            </Card>
          </div>

          <ByPerson rows={d.persons} picked={uploader} tz={tz} onPick={(id) => setUploader(uploader === id ? '' : id)} />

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
                        <th
                          key={c.id}
                          scope="col"
                          className={c.num ? 'num' : undefined}
                          aria-sort={sort === c.id ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}
                        >
                          <button type="button" className="lan-sort" data-on={sort === c.id || undefined} onClick={() => sortBy(c.id)}>
                            {c.label}
                            {sort === c.id &&
                              (dir === 'asc' ? (
                                <ArrowUpIcon size={12} aria-hidden="true" />
                              ) : (
                                <ArrowDownIcon size={12} aria-hidden="true" />
                              ))}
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
                Files people upload to the Library show here, with who uploaded them. Pick a longer period, or upload files in the
                Library&apos;s Files tab.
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
            <span
              className="lan-bar-fill"
              data-zero={b.files === 0 || undefined}
              style={{ height: `${Math.max(b.files ? 4 : 1, (b.files / peak) * 100)}%` }}
            />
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
  rows: { key: string; label: string; files: number; size: number; pages: number; plain?: boolean }[];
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
              <strong className="num">{nf(r.files)}</strong>{' '}
              <span className="muted">
                <PagesSize pages={r.pages} size={r.size} />
              </span>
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
      <Cell label="Pages" className="num">
        {r.pages ? nf(r.pages) : '–'}
      </Cell>
      <Cell label="Type">{TYPE_LABEL[r.type] ?? r.type}</Cell>
      <Cell label="Uploaded" className="lan-c-when">
        {fmtWhen(r.uploaded_at, tz)}
      </Cell>
    </tr>
  );
}

function Pager({
  page,
  pages,
  line,
  size,
  onPage,
  onSize,
}: {
  page: number;
  pages: number;
  line: string;
  size: number;
  onPage: (n: number) => void;
  onSize: (n: number) => void;
}): ReactNode {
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
            <button
              key={n}
              type="button"
              className="btn btn-sm lan-pn"
              aria-current={n === page ? 'page' : undefined}
              onClick={() => onPage(n)}
            >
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

/** P196: one person's own Library analytics (the uploader picked in the filter, a top uploader or a row). */
function PersonPanel({ p, tz, d, onClose }: { p: PersonSummary; tz: string; d: Data; onClose: () => void }) {
  return (
    <section className="lan-person" aria-label="This person's uploads">
      <div className="lan-person-head">
        <Avatar name={p.name ?? '?'} size={44} />
        <div className="lan-person-title">
          <h3 data-no-translate={p.name ? true : undefined}>{p.name ?? REMOVED}</h3>
          <p className="muted">
            <span>Their Library uploads.</span> <span>{d.whole ? 'Across the whole Library.' : 'In the files you may open.'}</span>
          </p>
        </div>
        <button type="button" className="btn btn-ghost lan-person-x" onClick={onClose}>
          <XIcon size={14} aria-hidden="true" /> Show everyone
        </button>
      </div>
      <dl className="lan-person-grid">
        <div>
          <dt>
            <span>Files</span> · <PeriodLabel d={d} />
          </dt>
          <dd className="num">{nf(p.period.files)}</dd>
          <dd className="muted">
            <PagesSize pages={p.period.pages} size={p.period.size} />
          </dd>
        </div>
        <div>
          <dt>Pages in this period</dt>
          <dd className="num">{nf(p.period.pages)}</dd>
          <dd className="muted">
            <span>Days with uploads</span>: <span className="num">{nf(p.days_active)}</span>
          </dd>
        </div>
        <div>
          <dt>All time</dt>
          <dd className="num">{nf(p.all_time.files)}</dd>
          <dd className="muted">
            <PagesSize pages={p.all_time.pages} size={p.all_time.size} />
          </dd>
        </div>
        <div>
          <dt>First and last upload</dt>
          <dd className="lan-person-when">{p.first_at ? fmtWhen(p.first_at, tz) : '–'}</dd>
          <dd className="muted">{p.last_at ? fmtWhen(p.last_at, tz) : '–'}</dd>
        </div>
      </dl>
    </section>
  );
}

type PersonSort = 'name' | 'files' | 'pages' | 'size' | 'last_at';
const PERSON_COLS: { id: PersonSort; label: string; num?: boolean }[] = [
  { id: 'name', label: 'Person' },
  { id: 'files', label: 'Files', num: true },
  { id: 'pages', label: 'Pages', num: true },
  { id: 'size', label: 'Size', num: true },
  { id: 'last_at', label: 'Last upload' },
];
const PERSON_STEP = 10;

/** P196: everyone who uploaded in the period, with files, pages and size; a press opens that person's analytics. */
function ByPerson({ rows, picked, tz, onPick }: { rows: UploaderStat[]; picked: string; tz: string; onPick: (id: string) => void }) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<PersonSort>('files');
  const [dir, setDir] = useState<'asc' | 'desc'>('desc');
  const [shown, setShown] = useState(PERSON_STEP);
  const list = useMemo(() => {
    const words = q.trim().toLowerCase();
    const hit = words ? rows.filter((r) => (r.name ?? REMOVED).toLowerCase().includes(words)) : rows;
    const key = (r: UploaderStat): string | number =>
      sort === 'name' ? (r.name ?? '~').toLowerCase() : sort === 'last_at' ? r.last_at : r[sort];
    return [...hit].sort((a, b) => {
      const x = key(a);
      const y = key(b);
      const c = x < y ? -1 : x > y ? 1 : 0;
      return dir === 'asc' ? c : -c;
    });
  }, [rows, q, sort, dir]);
  const by = (id: PersonSort) => {
    if (sort === id) setDir(dir === 'asc' ? 'desc' : 'asc');
    else {
      setSort(id);
      setDir(id === 'name' ? 'asc' : 'desc');
    }
  };
  return (
    <Card title="By person" sub="Everyone who uploaded in this period. Press a person to see their own analytics." flush>
      {rows.length ? (
        <>
          <div className="lan-person-search">
            <Search
              value={q}
              onChange={(v) => {
                setQ(v);
                setShown(PERSON_STEP);
              }}
              placeholder="Search a person"
            />
            <span className="muted num">
              <UsersIcon size={14} aria-hidden="true" /> {nf(list.length)}
            </span>
          </div>
          <div className="table-wrap lan-table-wrap">
            <table className="lan-table lan-people">
              <thead>
                <tr>
                  {PERSON_COLS.map((c) => (
                    <th
                      key={c.id}
                      scope="col"
                      className={c.num ? 'num' : undefined}
                      aria-sort={sort === c.id ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}
                    >
                      <button type="button" className="lan-sort" data-on={sort === c.id || undefined} onClick={() => by(c.id)}>
                        {c.label}
                        {sort === c.id &&
                          (dir === 'asc' ? <ArrowUpIcon size={12} aria-hidden="true" /> : <ArrowDownIcon size={12} aria-hidden="true" />)}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {list.slice(0, shown).map((r) => (
                  <tr key={r.user_id} data-on={picked === r.user_id || undefined}>
                    <td className="lan-c-file">
                      <button
                        type="button"
                        className="lan-who lan-person-pick"
                        aria-pressed={picked === r.user_id}
                        onClick={() => onPick(r.user_id)}
                        title="See this person's analytics"
                      >
                        <Avatar name={r.name ?? '?'} size={28} />
                        {r.name ? <span data-no-translate>{r.name}</span> : <span>{REMOVED}</span>}
                      </button>
                    </td>
                    <Cell label="Files" className="num">
                      {nf(r.files)}
                    </Cell>
                    <Cell label="Pages" className="num">
                      {nf(r.pages)}
                    </Cell>
                    <Cell label="Size" className="num">
                      {fileSize(r.size)}
                    </Cell>
                    <Cell label="Last upload" className="lan-c-when">
                      {fmtWhen(r.last_at, tz)}
                    </Cell>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {list.length > shown && (
            <div className="lan-more">
              <button type="button" className="btn" onClick={() => setShown(shown + PERSON_STEP * 5)}>
                Show more people
              </button>
            </div>
          )}
          {!list.length && <p className="muted lan-none">Nobody by that name uploaded in this period.</p>}
        </>
      ) : (
        <p className="muted lan-none">Nobody uploaded in this period.</p>
      )}
    </Card>
  );
}
