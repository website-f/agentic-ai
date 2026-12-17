/**
 * P153 (owner, 30 Nov 2026: "same with form and reports, all in prima"): the reports the office's AI agents wrote up,
 * drawn by Prima as "AI reports" (Prima has its own Reports screen for its monthly reports). The list: newest first,
 * search, filter by company and agent, older ones a page at a time. One report: its summary, each table (sort, filter,
 * CSV download from the office, cards on a phone) and its text, drawn from markdown as plain React elements (no HTML
 * from the report is ever put on the page).
 *
 * Calls the office directly (api/office-forms.ts, routers/reports.py); the office shows each person only the reports
 * their place lets them see.
 *
 * P154 (the office's own Reports page is gone): a search also asks the office when older reports are not loaded yet,
 * new reports appear on top while the screen is open, the phone's Back closes an open report (back to the same place
 * in the list) and the markdown classes carry the or- prefix.
 */
import { Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowLeftIcon, ArrowSquareOutIcon, DownloadSimpleIcon, SparkleIcon, TableIcon } from '@phosphor-icons/react';
import { splitHash } from '../../App';
import { officeReports, type OfficeReport, type ReportTable } from '../../api/office-forms';
import { useBackClose } from '../../back-close';
import { DataTable, useTableState, type DtColumn, type DtFilter } from '../../DataTable';
import { Empty, PageHead } from '../../kit';
import { Chip, ErrorNotice, Loading, RefreshContext, useLoad } from '../../ui';
import { openOffice, when } from './shared';
import '../../styles/office-forms.css';

/** Writes the open report into the address (#aireports/<id>) without a new history step, keeping the Back entry. */
function keepInAddress(reportId: string | null) {
  try {
    const view = splitHash(location.hash).view || 'aireports';
    history.replaceState(history.state, '', reportId ? `#${view}/${encodeURIComponent(reportId)}` : `#${view}`);
  } catch {
    /* a sandboxed frame without history: the report still opens */
  }
}

export function OfficeReportsView(props: { reportId?: string }) {
  const [openId, setOpenId] = useState<string | null>(props.reportId ?? null);
  useEffect(() => setOpenId(props.reportId ?? null), [props.reportId]);
  // P154: a link straight to a report (#aireports/<id>): the entry under it becomes the list, so Back shows the list.
  useEffect(() => {
    if (props.reportId) keepInAddress(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The list's place, so closing a report returns to the same row.
  const listY = useRef(0);
  const close = useCallback(() => {
    setOpenId(null);
    const y = listY.current;
    window.requestAnimationFrame(() => window.scrollTo(0, y));
  }, []);
  // P154: the phone's Back closes the open report (it used to leave AI reports altogether). This comes before the
  // address effect below, so the report's address is written on the Back entry this adds.
  useBackClose(!!openId, close);
  // The address names the open report, so a refresh or a shared link opens it again.
  useEffect(() => keepInAddress(openId), [openId]);
  const open = (rid: string) => {
    listY.current = window.scrollY;
    setOpenId(rid);
  };
  return (
    <section className="of-page">
      {/* The list stays mounted under an open report, so Back returns to the same search, filters and page. */}
      <div hidden={!!openId}>
        <ReportList onOpen={(r) => open(r.id)} />
      </div>
      {openId ? <Reader key={openId} id={openId} onBack={close} /> : null}
    </section>
  );
}

// ---------- The list ----------

const PAGE = 100;

function mergeNew(now: OfficeReport[] | null, found: OfficeReport[], atTop: boolean): OfficeReport[] {
  const list = now ?? [];
  const seen = new Set(list.map((r) => r.id));
  const fresh = found.filter((r) => !seen.has(r.id));
  if (!fresh.length) return list;
  return atTop ? [...fresh, ...list] : [...list, ...fresh];
}

function useReportPages() {
  const { version } = useContext(RefreshContext);
  const [items, setItems] = useState<OfficeReport[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [searching, setSearching] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setLoading(true);
    officeReports.page({ limit: PAGE }).then(
      (p) => {
        if (!live) return;
        setItems(p.items);
        setNext(p.next);
        setTotal(p.total);
        setError(null);
        setLoading(false);
      },
      (e: unknown) => {
        if (!live) return;
        setError(e instanceof Error ? e.message : String(e));
        setLoading(false);
      },
    );
    return () => {
      live = false;
    };
  }, [version, tick]);
  // New reports arrive while the screen is open (the office's page showed them live): look every minute while it is in
  // view and put new ones on top, keeping the older pages already loaded.
  useEffect(() => {
    const t = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      officeReports.page({ limit: 20 }).then(
        (p) => {
          setItems((now) => (now ? mergeNew(now, p.items, true) : now));
          if (p.total != null) setTotal(p.total);
        },
        () => undefined,
      );
    }, 60_000);
    return () => window.clearInterval(t);
  }, []);
  const loadMore = async () => {
    if (!next || more) return;
    setMore(true);
    try {
      const p = await officeReports.page({ limit: PAGE, cursor: next });
      setItems((now) => mergeNew(now, p.items, false));
      setNext(p.next);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setMore(false);
    }
  };
  /** Adds the office's own matches for a search (title, summary, labels, agent) from reports not loaded yet. */
  const searchAll = useCallback(async (q: string) => {
    setSearching(true);
    try {
      const p = await officeReports.page({ limit: PAGE, q });
      setItems((now) => (now ? mergeNew(now, p.items, false) : now));
    } catch {
      /* the search still looks through the reports loaded */
    } finally {
      setSearching(false);
    }
  }, []);
  return { items, next, total, error, loading, more, loadMore, searching, searchAll, reload: () => setTick((t) => t + 1) };
}

function ReportList({ onOpen }: { onOpen: (r: OfficeReport) => void }) {
  const pages = useReportPages();
  const rows = pages.items;
  const control = useTableState('office.ai-reports', { sort: 'created', dir: 'desc' });
  const q = control.state.q.trim();
  // P154: with older reports still on the office (more than one page), a search also asks the office, so it finds every
  // report as the office's own page did, not only the newest ones loaded.
  const { next, searchAll } = pages;
  const asked = useRef(new Set<string>());
  useEffect(() => {
    const key = q.toLowerCase();
    if (!next || key.length < 2 || asked.current.has(key)) return;
    const t = window.setTimeout(() => {
      asked.current.add(key);
      void searchAll(q);
    }, 450);
    return () => window.clearTimeout(t);
  }, [q, next, searchAll]);

  const columns: DtColumn<OfficeReport>[] = [
    {
      id: 'title',
      label: 'Report',
      value: (r) => r.title,
      phone: 'title',
      render: (r) => (
        <span className="or-title-cell">
          <b data-no-translate>{r.title}</b>
          {r.summary ? (
            <span className="or-summary-line" data-no-translate>
              {r.summary}
            </span>
          ) : null}
          {r.labels.length ? (
            <span className="or-labels">
              {r.labels.slice(0, 3).map((l) => (
                <span key={l} className="or-label" data-no-translate>
                  {l}
                </span>
              ))}
            </span>
          ) : null}
        </span>
      ),
    },
    {
      id: 'agent',
      label: 'Agent',
      value: (r) => r.agent_name,
      render: (r) => (r.agent_name ? <AgentName name={r.agent_name} color={r.agent_color} /> : <span className="muted">–</span>),
    },
    { id: 'summary', label: 'Summary', value: (r) => r.summary || null, phone: 'hidden', hideBelow: 100_000, sort: false },
    {
      id: 'company',
      label: 'Company',
      value: (r) => r.branch_name ?? 'Office',
      hideBelow: 1000,
      render: (r) => (r.branch_name ? <span data-no-translate>{r.branch_name}</span> : <span className="muted">Office</span>),
    },
    {
      id: 'rows',
      label: 'Rows',
      value: (r) => r.row_count || null,
      sort: 'number',
      hideBelow: 1200,
    },
    {
      id: 'created',
      label: 'Published',
      value: (r) => r.created_at,
      sort: 'date',
      exportValue: (r) => r.created_at,
      render: (r) => (
        <time dateTime={r.created_at} className="muted" data-no-translate>
          {when(r.created_at)}
        </time>
      ),
    },
  ];
  const filters: DtFilter<OfficeReport>[] = [
    { id: 'company', label: 'Company', value: (r) => r.branch_name ?? 'Office', allLabel: 'All companies' },
    { id: 'agent', label: 'Agent', value: (r) => r.agent_name, allLabel: 'Any agent' },
    { id: 'label', label: 'Label', value: (r) => r.labels, allLabel: 'Any label' },
  ];

  const shown = rows?.length ?? 0;
  return (
    <div className="of-stack">
      <PageHead title="AI reports" sub="What the office's AI agents wrote up for you: a summary first, then tables you can sort, filter and download as CSV." />
      <DataTable
        label="AI reports"
        control={control}
        rows={rows}
        rowKey={(r) => r.id}
        columns={columns}
        filters={filters}
        searchText={(r) => `${r.summary} ${r.labels.join(' ')} ${r.task_title ?? ''}`}
        searchPlaceholder="Search reports"
        onRowClick={onOpen}
        loading={pages.loading && !rows}
        loadingWhat="reports"
        error={rows ? null : pages.error}
        exportName="ai-reports"
        empty={<Empty title="No reports yet">Ask an agent in the office for a report (for example, a summary of an inbox) and it shows here.</Empty>}
      />
      {rows && pages.error ? <ErrorNotice error={pages.error} /> : null}
      {pages.searching ? (
        <p className="muted small" role="status">
          Looking through older reports too…
        </p>
      ) : null}
      {rows && pages.next ? (
        <div className="or-more">
          <span className="muted small">
            Showing <b>{shown}</b>
            {pages.total != null ? (
              <>
                {' '}
                of <b>{pages.total}</b>
              </>
            ) : null}
            . A search also looks through the older ones.
          </span>
          <button type="button" className="btn" disabled={pages.more} aria-busy={pages.more || undefined} onClick={() => void pages.loadMore()}>
            {pages.more ? 'Loading…' : 'Load older reports'}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function AgentName({ name, color }: { name: string; color: string | null }) {
  return (
    <span className="or-agent">
      <span className="or-agent-dot" style={{ background: color && /^#[0-9a-f]{3,8}$/i.test(color) ? color : 'var(--muted)' }} aria-hidden="true" />
      <span data-no-translate>{name}</span>
    </span>
  );
}

// ---------- One report ----------

function Reader({ id, onBack }: { id: string; onBack: () => void }) {
  const report = useLoad(() => officeReports.get(id), [id]);
  const r = report.data;
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [id]);
  return (
    <div className="of-stack">
      <button type="button" className="btn btn-ghost of-back" onClick={onBack}>
        <ArrowLeftIcon size={16} aria-hidden="true" /> All reports
      </button>
      {!r ? (
        report.error ? (
          <ErrorNotice error={report.error} />
        ) : (
          <Loading what="the report" />
        )
      ) : (
        <article className="or-article">
          <header className="or-head">
            <h1 data-no-translate>{r.title}</h1>
            <p className="or-meta">
              {r.agent_name ? <AgentName name={r.agent_name} color={r.agent_color} /> : null}
              {r.branch_name ? <span data-no-translate>{r.branch_name}</span> : null}
              <time dateTime={r.created_at} data-no-translate>
                {when(r.created_at)}
              </time>
              {r.task_id ? (
                <button type="button" className="of-link" onClick={() => openOffice(`/tasks?task=${encodeURIComponent(r.task_id ?? '')}`)}>
                  <ArrowSquareOutIcon size={14} aria-hidden="true" />
                  <span data-no-translate>{r.task_title ?? 'The task'}</span>
                </button>
              ) : null}
            </p>
            {r.labels.length ? (
              <div className="or-labels">
                {r.labels.map((l) => (
                  <Chip key={l} tone="neutral">
                    <span data-no-translate>{l}</span>
                  </Chip>
                ))}
              </div>
            ) : null}
          </header>
          {r.summary ? (
            <section className="or-summary" aria-label="Summary">
              <SparkleIcon size={20} weight="duotone" aria-hidden="true" />
              <div>
                <p className="or-summary-label">Summary</p>
                <p data-no-translate>{r.summary}</p>
              </div>
            </section>
          ) : null}
          {(r.tables ?? []).map((tb, n) => (
            <ReportTableView key={n} reportId={r.id} table={tb} n={n} />
          ))}
          {r.body ? (
            <div className="or-body" data-no-translate>
              <Markdown text={r.body} />
            </div>
          ) : null}
          {!r.summary && !r.body && !(r.tables ?? []).length ? <Empty title="This report is empty" /> : null}
        </article>
      )}
    </div>
  );
}

// ---------- A report's table ----------

type Cell = string | number | null;
interface TRow {
  i: number;
  c: Cell[];
}

function ReportTableView({ reportId, table, n }: { reportId: string; table: ReportTable; n: number }) {
  const name = table.title || `Table ${n + 1}`;
  const rows = useMemo<TRow[]>(() => (table.rows ?? []).map((c, i) => ({ i, c })), [table.rows]);
  const numeric = useMemo(
    () => table.columns.map((_, ci) => rows.length > 0 && rows.every((r) => typeof r.c[ci] === 'number' || r.c[ci] === '' || r.c[ci] == null) && rows.some((r) => typeof r.c[ci] === 'number')),
    [table.columns, rows],
  );
  const columns: DtColumn<TRow>[] = table.columns.map((label, ci) => ({
    id: `c${ci}`,
    label: label || `Column ${ci + 1}`,
    value: (r) => {
      const v = r.c[ci];
      return v === '' ? null : (v ?? null);
    },
    sort: numeric[ci] ? 'number' : 'text',
    phone: ci === 0 ? 'title' : 'fact',
    render: (r) => {
      const v = r.c[ci];
      if (v == null || v === '') return <span className="muted">–</span>;
      return <span data-no-translate>{typeof v === 'number' ? v.toLocaleString('en-MY') : String(v)}</span>;
    },
  }));
  // A column with a few repeated values (a status, a company) gets a filter; at most three.
  const filters: DtFilter<TRow>[] = useMemo(() => {
    if (rows.length < 6) return [];
    const out: DtFilter<TRow>[] = [];
    table.columns.forEach((label, ci) => {
      if (out.length >= 3 || numeric[ci]) return;
      const seen = new Set(rows.map((r) => String(r.c[ci] ?? '')).filter(Boolean));
      if (seen.size >= 2 && seen.size <= 12 && seen.size < rows.length) {
        out.push({ id: `c${ci}`, label: label || `Column ${ci + 1}`, value: (r) => (r.c[ci] == null || r.c[ci] === '' ? null : String(r.c[ci])), allLabel: 'All' });
      }
    });
    return out;
  }, [rows, table.columns, numeric]);

  return (
    <section className="or-table" aria-label={name}>
      <div className="or-table-head">
        <h2>
          <TableIcon size={17} weight="duotone" aria-hidden="true" />
          <span data-no-translate>{name}</span>
          <span className="muted small">
            · {rows.length} {rows.length === 1 ? 'row' : 'rows'}
          </span>
        </h2>
        <a className="btn btn-sm" href={officeReports.csvUrl(reportId, n)} download>
          <DownloadSimpleIcon size={15} aria-hidden="true" /> CSV
        </a>
      </div>
      <DataTable
        label={name}
        rows={rows}
        rowKey={(r) => String(r.i)}
        columns={columns}
        filters={filters}
        noSearch={rows.length <= 8}
        searchPlaceholder="Filter rows"
        exportable={false}
        phoneFacts={Math.max(table.columns.length - 1, 1)}
        pageSizes={[25, 50, 100]}
        defaults={{ size: 25 }}
        empty={<Empty title="No rows" />}
      />
    </section>
  );
}

// ---------- Markdown, safely ----------

/**
 * A small markdown reader for agents' report text: headings, paragraphs, lists (nested), quotes, code, rules, tables,
 * bold, italic, strike-through, inline code and links. Everything is drawn as React elements, so any HTML in the text
 * shows as plain text; links open only http(s), mailto and tel addresses (or this site's own paths).
 */
export function Markdown({ text }: { text: string }) {
  const blocks = useMemo(() => renderBlocks(text.replace(/\r\n?/g, '\n').split('\n'), 'm'), [text]);
  return <div className="or-md">{blocks}</div>;
}

const FENCE = /^\s*(```|~~~)/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>\s?/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function startsBlock(line: string, nextLine: string | undefined): boolean {
  return FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || ITEM.test(line) || (line.includes('|') && !!nextLine && TABLE_SEP.test(nextLine));
}

function cellsOf(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
}

function renderBlocks(lines: string[], key: string): ReactNode[] {
  const out: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const k = `${key}-${i}`;
    if (!line.trim()) {
      i += 1;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++]);
      i += 1;
      out.push(
        <pre key={k}>
          <code>{body.join('\n')}</code>
        </pre>,
      );
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      const level = Math.min(h[1].length + 1, 6);
      const Tag = `h${level}` as 'h2';
      out.push(<Tag key={k}>{inline(h[2], k)}</Tag>);
      i += 1;
      continue;
    }
    if (RULE.test(line)) {
      out.push(<hr key={k} />);
      i += 1;
      continue;
    }
    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (i < lines.length && lines[i].trim() && QUOTE.test(lines[i])) body.push(lines[i++].replace(QUOTE, ''));
      out.push(<blockquote key={k}>{renderBlocks(body, k)}</blockquote>);
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1])) {
      const head = cellsOf(line);
      const aligns = cellsOf(lines[i + 1]).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : undefined));
      i += 2;
      const body: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) body.push(cellsOf(lines[i++]));
      out.push(
        <div key={k} className="or-md-table">
          <table>
            <thead>
              <tr>
                {head.map((c, ci) => (
                  <th key={ci} style={aligns[ci] ? { textAlign: aligns[ci] } : undefined}>
                    {inline(c, `${k}-h${ci}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {body.map((row, ri) => (
                <tr key={ri}>
                  {head.map((_, ci) => (
                    <td key={ci} style={aligns[ci] ? { textAlign: aligns[ci] } : undefined}>
                      {inline(row[ci] ?? '', `${k}-${ri}-${ci}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    const item = ITEM.exec(line);
    if (item) {
      const indent = item[1].length;
      const ordered = /\d/.test(item[2]);
      const items: string[][] = [];
      while (i < lines.length) {
        const l = lines[i];
        const m = ITEM.exec(l);
        if (m && m[1].length <= indent + 1 && /\d/.test(m[2]) === ordered && m[1].length >= indent - 1) {
          items.push([m[3]]);
          i += 1;
          continue;
        }
        if (!l.trim()) {
          // A blank line ends the list unless the next line still belongs to it (indented, or another item).
          const nl = lines[i + 1];
          if (nl !== undefined && (/^\s{2,}\S/.test(nl) || (ITEM.test(nl) && (ITEM.exec(nl)?.[1].length ?? 0) <= indent + 1))) {
            i += 1;
            continue;
          }
          break;
        }
        if (/^\s+\S/.test(l) && items.length && (l.length - l.trimStart().length) > indent) {
          // A nested list or the item's next line: kept with the item, less its indent.
          items[items.length - 1].push(l.slice(Math.min(indent + 2, l.length - l.trimStart().length)));
          i += 1;
          continue;
        }
        if (items.length && !startsBlock(l, lines[i + 1])) {
          items[items.length - 1].push(l.trim());
          i += 1;
          continue;
        }
        break;
      }
      const start = ordered ? Number.parseInt(item[2], 10) : 1;
      const lis = items.map((it, ii) => {
            const [first, ...rest] = it;
            const nested = rest.some((x) => ITEM.test(x) || startsBlock(x, undefined));
            return (
              <li key={ii}>
                {nested ? (
                  <>
                    {inline(first, `${k}-${ii}`)}
                    {renderBlocks(rest, `${k}-${ii}`)}
                  </>
                ) : (
                  inline([first, ...rest].join('\n'), `${k}-${ii}`)
                )}
              </li>
            );
          });
      out.push(
        ordered ? (
          <ol key={k} start={start !== 1 ? start : undefined}>
            {lis}
          </ol>
        ) : (
          <ul key={k}>{lis}</ul>
        ),
      );
      continue;
    }
    // A paragraph: lines up to a blank line or the start of another block.
    const para: string[] = [line.trim()];
    i += 1;
    while (i < lines.length && lines[i].trim() && !startsBlock(lines[i], lines[i + 1])) para.push(lines[i++].trim());
    out.push(<p key={k}>{inline(para.join('\n'), k)}</p>);
  }
  return out;
}

function safeHref(url: string): string | null {
  const u = url.trim();
  if (/^(https?:|mailto:|tel:)/i.test(u)) return u;
  if (/^\/(?!\/)/.test(u) || u.startsWith('#')) return u;
  return null;
}

const INLINE =
  /(`+)([\s\S]+?)\1|\*\*([\s\S]+?)\*\*|__([\s\S]+?)__|~~([\s\S]+?)~~|\[([^\]\n]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])|\*(?!\s)([^*\n]+?)\*|(?<![\w])_(?!\s)([^_\n]+?)_(?![\w])/g;

/** Inline marks inside a block, as React elements; plain text stays text (React escapes it). */
function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let n = 0;
  const push = (s: string) => {
    // Line breaks the agent wrote stay line breaks.
    const parts = s.split('\n');
    parts.forEach((p, pi) => {
      if (pi > 0) out.push(<br key={`${key}-br${n++}`} />);
      if (p) out.push(<Fragment key={`${key}-t${n++}`}>{p}</Fragment>);
    });
  };
  const re = new RegExp(INLINE.source, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) push(text.slice(last, m.index));
    const k = `${key}-i${n++}`;
    if (m[2] !== undefined) out.push(<code key={k}>{m[2]}</code>);
    else if (m[3] !== undefined || m[4] !== undefined) out.push(<strong key={k}>{inline(m[3] ?? m[4] ?? '', k)}</strong>);
    else if (m[5] !== undefined) out.push(<del key={k}>{inline(m[5], k)}</del>);
    else if (m[6] !== undefined) {
      const href = safeHref(m[7] ?? '');
      out.push(
        href ? (
          <a key={k} href={href} target={href.startsWith('#') || href.startsWith('/') ? undefined : '_blank'} rel="noopener noreferrer">
            {inline(m[6], k)}
          </a>
        ) : (
          <Fragment key={k}>{m[6]}</Fragment>
        ),
      );
    } else if (m[8] !== undefined) {
      out.push(
        <a key={k} href={m[8]} target="_blank" rel="noopener noreferrer">
          {m[8]}
        </a>,
      );
    } else if (m[9] !== undefined || m[10] !== undefined) out.push(<em key={k}>{inline(m[9] ?? m[10] ?? '', k)}</em>);
    last = m.index + m[0].length;
  }
  if (last < text.length) push(text.slice(last));
  return out;
}
