/**
 * P153: search inside every file of the Library (the office's /search page, P25, in Prima's look). One box with
 * suggestions while typing (recent searches, words and titles from the files the person may open); results grouped by
 * type with the page it is on and the words that matched; a file opens in the file panel, a PDF at that page. SOPs,
 * documents, templates and wiki pages open in the office. "Guidelines" searches the passages agents cite instead.
 * The office decides what each person finds (search.viewer): only what they may open, never a held-back file.
 */
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowSquareOutIcon, BooksIcon, ClockCounterClockwiseIcon, FileTextIcon, MagnifyingGlassIcon, SparkleIcon } from '@phosphor-icons/react';
import { Empty } from '../../../kit';
import { SearchSelect } from '../../../SearchSelect';
import { Chip, ErrorNotice } from '../../../ui';
import {
  HIT_TYPES,
  KINDS,
  library,
  safeHref,
  type HitType,
  type LibraryPassage,
  type SearchFilters,
  type SearchHit,
  type SearchResult,
  type SearchSuggestion,
} from '../../../api/office-library';
import { FileGlyph, Marked, useCompanies, useStored } from './browse-common';
import { FilePanel } from './file-panel';
import '../../../styles/office-library.css';

const GROUP_TITLE: Record<HitType, string> = { file: 'Files', sop: 'SOPs', document: 'Documents', template: 'Templates', page: 'Wiki pages' };
type Mode = 'files' | 'guidelines';

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function LibraryFileSearch() {
  const companies = useCompanies();
  const [mode, setMode] = useState<Mode>('files');
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [companyId, setCompanyId] = useStored<string>('prima.library.search.company', '');
  const [type, setType] = useState<HitType | ''>('');
  const [kind, setKind] = useState('');
  const [open, setOpen] = useState<{ id: string; page: number | null } | null>(null);

  // ---- suggestions while typing
  const [focus, setFocus] = useState(false);
  const [cursor, setCursor] = useState(-1);
  const typed = useDebounced(text.trim(), 150);
  const [sugg, setSugg] = useState<SearchSuggestion[]>([]);
  const [recentTick, setRecentTick] = useState(0);
  useEffect(() => {
    let live = true;
    library.suggest(typed, companyId || undefined).then(
      (r) => live && setSugg(r.suggestions),
      () => live && setSugg([]),
    );
    return () => {
      live = false;
    };
  }, [typed, companyId, recentTick]);
  const recent = !typed ? sugg.filter((s) => s.kind === 'recent') : [];
  const showSugg = focus && sugg.length > 0 && (!!typed || recent.length > 0) && typed !== q;

  const go = (value: string) => {
    const v = value.trim();
    setText(v);
    setQ(v);
    setFocus(false);
    setCursor(-1);
  };
  const pick = (s: SearchSuggestion) => {
    if (s.type === 'file' && s.id) {
      setOpen({ id: s.id, page: s.page ?? null });
      setFocus(false);
      return;
    }
    go(s.text);
  };

  // ---- results
  const filters: SearchFilters = { q, branch_id: companyId || undefined, type: type || undefined, kind: kind || undefined };
  const fKey = JSON.stringify(filters);
  const [res, setRes] = useState<{ key: string; pages: SearchResult[]; loading: boolean; more: boolean; error: string | null }>({ key: '', pages: [], loading: false, more: false, error: null });
  // Counts per type for the chips come from the same search without the type.
  const [groups, setGroups] = useState<{ key: string; groups: SearchResult['groups']; total: number }>({ key: '', groups: {}, total: 0 });
  const allKey = JSON.stringify({ ...filters, type: undefined });
  useEffect(() => {
    if (mode !== 'files' || !q) {
      setRes({ key: fKey, pages: [], loading: false, more: false, error: null });
      return;
    }
    let live = true;
    setRes({ key: fKey, pages: [], loading: true, more: false, error: null });
    library.search(filters).then(
      (r) => {
        if (!live) return;
        setRes({ key: fKey, pages: [r], loading: false, more: false, error: null });
        if (!type) setGroups({ key: allKey, groups: r.groups, total: r.total });
      },
      (e: unknown) => live && setRes({ key: fKey, pages: [], loading: false, more: false, error: e instanceof Error ? e.message : String(e) }),
    );
    if (type && groups.key !== allKey)
      library.search({ ...filters, type: undefined }, null, 1).then(
        (r) => live && setGroups({ key: allKey, groups: r.groups, total: r.total }),
        () => undefined,
      );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fKey, mode]);
  const next = res.pages[res.pages.length - 1]?.next_cursor ?? null;
  const loadMore = () => {
    if (!next || res.more) return;
    const key = res.key;
    setRes((s) => ({ ...s, more: true }));
    library.search(filters, next).then(
      (r) => setRes((s) => (s.key === key ? { ...s, pages: [...s.pages, r], more: false } : s)),
      (e: unknown) => setRes((s) => ({ ...s, more: false, error: e instanceof Error ? e.message : String(e) })),
    );
  };
  const hits = useMemo(() => res.pages.flatMap((p) => p.hits), [res.pages]);
  const first = res.pages[0];
  const shownGroups = groups.key === allKey ? groups.groups : (first?.groups ?? {});
  const total = groups.key === allKey ? groups.total : (first?.total ?? 0);
  // A file shows up to a few of its pages; the first says how many more matched.
  const more = useMemo(() => {
    const shown = new Map<string, number>();
    for (const h of hits) if (h.type === 'file') shown.set(h.id, (shown.get(h.id) ?? 0) + 1);
    const out = new Map<string, number>();
    const seen = new Set<string>();
    for (const h of hits) {
      if (h.type !== 'file' || seen.has(h.id)) continue;
      seen.add(h.id);
      out.set(`${h.id}:${h.page ?? ''}`, Math.max(0, h.pages_matched - (shown.get(h.id) ?? 1)));
    }
    return out;
  }, [hits]);
  const byType = useMemo(() => {
    const m = new Map<HitType, SearchHit[]>();
    for (const h of hits) m.set(h.type, [...(m.get(h.type) ?? []), h]);
    return HIT_TYPES.filter((t) => m.has(t)).map((t) => ({ type: t, hits: m.get(t)! }));
  }, [hits]);
  const fileIds = useMemo(() => [...new Set(hits.filter((h) => h.type === 'file').map((h) => h.id))], [hits]);

  // ---- guidelines (the passages agents cite)
  const [passages, setPassages] = useState<{ q: string; rows: LibraryPassage[] | null; error: string | null }>({ q: '', rows: null, error: null });
  useEffect(() => {
    if (mode !== 'guidelines' || q.length < 2) return;
    let live = true;
    setPassages({ q, rows: null, error: null });
    library.searchGuidelines(q).then(
      (rows) => live && setPassages({ q, rows, error: null }),
      (e: unknown) => live && setPassages({ q, rows: [], error: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      live = false;
    };
  }, [q, mode]);

  const openHit = (h: { type: string; id: string; page: number | null; url?: string | null }) => {
    if (h.type === 'file') setOpen({ id: h.id, page: h.page });
    else {
      const href = safeHref(h.url);
      if (href) window.open(href, '_blank', 'noopener');
    }
  };

  const list = companies.data ?? [];
  const filtered = !!(type || kind);
  const box = useRef<HTMLInputElement>(null);

  return (
    <div className="lib-search-page">
      <form
        className="lib-searchbar"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          if (cursor >= 0 && showSugg && sugg[cursor]) pick(sugg[cursor]);
          else go(text);
        }}
      >
        <div className="lib-searchbox">
          <MagnifyingGlassIcon size={18} aria-hidden="true" />
          <input
            ref={box}
            className="input"
            type="search"
            value={text}
            placeholder={mode === 'files' ? 'A phrase, an amount like RM700, a form name' : 'Ask the guidelines, e.g. annual leave carry forward'}
            aria-label="Search inside files"
            role="combobox"
            aria-expanded={showSugg}
            aria-autocomplete="list"
            aria-controls="lib-sugg"
            onFocus={() => setFocus(true)}
            onBlur={() => setTimeout(() => setFocus(false), 150)}
            onChange={(e) => {
              setText(e.target.value);
              setCursor(-1);
              setFocus(true);
            }}
            onKeyDown={(e) => {
              if (!showSugg) return;
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setCursor((c) => Math.min(sugg.length - 1, c + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setCursor((c) => Math.max(-1, c - 1));
              } else if (e.key === 'Escape') setFocus(false);
            }}
          />
          <button type="submit" className="btn btn-primary">
            Search
          </button>
          {showSugg && (
            <ul id="lib-sugg" className="lib-sugg" role="listbox" aria-label="Suggestions">
              {sugg.map((s, i) => (
                <li key={`${s.kind}:${s.text}:${s.id ?? ''}:${s.page ?? ''}`} role="option" aria-selected={i === cursor}>
                  <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(s)}>
                    {s.kind === 'recent' ? (
                      <ClockCounterClockwiseIcon size={15} aria-hidden="true" />
                    ) : s.type === 'file' ? (
                      <FileTextIcon size={15} aria-hidden="true" />
                    ) : (
                      <MagnifyingGlassIcon size={15} aria-hidden="true" />
                    )}
                    <span className="lib-grow" data-no-translate>
                      {s.text}
                    </span>
                    {s.page ? <span className="muted small">p.{s.page}</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </form>

      <div className="lib-filters">
        <div className="seg" role="group" aria-label="Search in">
          <button type="button" aria-pressed={mode === 'files'} onClick={() => setMode('files')}>
            <MagnifyingGlassIcon size={15} aria-hidden="true" /> Every file
          </button>
          <button type="button" aria-pressed={mode === 'guidelines'} onClick={() => setMode('guidelines')}>
            <BooksIcon size={15} aria-hidden="true" /> Guidelines
          </button>
        </div>
        {mode === 'files' && list.length > 1 && (
          <SearchSelect
            className="select lib-company"
            aria-label="Company"
            value={companyId}
            searchable={list.length > 6}
            options={[{ value: '', label: 'All companies' }, ...list.map((c) => ({ value: c.id, label: c.name }))]}
            onChange={setCompanyId}
          />
        )}
        {mode === 'files' && (
          <select className="input lib-kind" aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">Any kind</option>
            {KINDS.map((k) => (
              <option key={k.key} value={k.key}>
                {k.label}
              </option>
            ))}
          </select>
        )}
        {filtered && mode === 'files' && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setType('');
              setKind('');
            }}
          >
            Clear filters
          </button>
        )}
      </div>

      {mode === 'files' && q && (
        <div className="lib-views-row" role="group" aria-label="Show">
          <button type="button" className="lib-view-chip" aria-pressed={!type} onClick={() => setType('')}>
            All <span className="lib-num">{total}</span>
          </button>
          {HIT_TYPES.map((t) => (
            <button key={t} type="button" className="lib-view-chip" aria-pressed={type === t} onClick={() => setType(t)}>
              {GROUP_TITLE[t]} <span className="lib-num">{shownGroups[t] ?? 0}</span>
            </button>
          ))}
        </div>
      )}

      {!q ? (
        <Empty
          title={mode === 'files' ? 'Search inside every document' : 'Search the guidelines'}
          action={
            recent.length > 0 ? (
              <div className="lib-recent">
                <span className="muted small lib-inline">
                  <ClockCounterClockwiseIcon size={14} aria-hidden="true" /> Recent
                </span>
                {recent.map((r) => (
                  <button key={r.text} type="button" className="lib-tag lib-tag-btn" onClick={() => go(r.text)} data-no-translate>
                    {r.text}
                  </button>
                ))}
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() =>
                    void library
                      .clearRecent()
                      .then(() => setRecentTick((x) => x + 1))
                      .catch(() => undefined)
                  }
                >
                  Clear
                </button>
              </div>
            ) : undefined
          }
        >
          {mode === 'files'
            ? 'A phrase from a handbook page, an amount like RM700, a form name or a job title. Put words in quotes for an exact phrase. You find what you are allowed to open, and nothing held back for review.'
            : 'The passages agents read and cite from the guidelines, with the page they are on.'}
        </Empty>
      ) : mode === 'guidelines' ? (
        <Passages
          state={passages}
          q={q}
          onOpen={(p) => {
            if (p.source_kind === 'file') setOpen({ id: p.source_id, page: p.page });
            // A linked SharePoint or OneDrive file opens at Microsoft (the person's own Microsoft sign-in).
            else if (p.source_kind === 'sharepoint' && p.url && /^https:\/\//i.test(p.url)) window.open(p.url, '_blank', 'noopener');
            else openHit({ type: p.source_kind, id: p.source_id, page: p.page, url: p.url });
          }}
        />
      ) : res.error ? (
        <ErrorNotice error={res.error} />
      ) : res.loading ? (
        <div className="lib-skeleton-line" aria-busy="true" />
      ) : !hits.length ? (
        <Empty
          title={`Nothing matches “${q}”`}
          action={
            filtered ? (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setType('');
                  setKind('');
                }}
              >
                Clear filters
              </button>
            ) : undefined
          }
        >
          {filtered || companyId ? 'Try fewer words, another spelling, or clear the filters and company.' : 'Try fewer words or another spelling. Files still being read show up once they are read.'}
        </Empty>
      ) : (
        <div className="lib-stack">
          <p className="muted small" aria-live="polite">
            {(first?.total ?? hits.length).toLocaleString('en-MY')} results
            {first?.corrected?.length ? <> · also matching “<span data-no-translate>{first.corrected.join(', ')}</span>”</> : null}
          </p>
          {(type ? [{ type, hits }] : byType).map((g) => (
            <section key={g.type} className="lib-stack">
              {!type && (
                <h3 className="lib-sec-title">
                  {GROUP_TITLE[g.type]} <span className="muted lib-num">{shownGroups[g.type] ?? g.hits.length}</span>
                </h3>
              )}
              <ul className="lib-hits">
                {g.hits.map((h) => (
                  <HitRow key={`${h.type}:${h.id}:${h.page ?? ''}`} h={h} more={more.get(`${h.id}:${h.page ?? ''}`) ?? 0} onOpen={() => openHit(h)} />
                ))}
              </ul>
            </section>
          ))}
          {next && (
            <div className="lib-more">
              <button type="button" className="btn" disabled={res.more} onClick={loadMore}>
                {res.more ? 'Loading…' : 'Show more results'}
              </button>
            </div>
          )}
          <p className="muted small">A file opens here at its page; SOPs, documents, templates and wiki pages open in the office.</p>
        </div>
      )}

      {open && <FilePanel id={open.id} page={open.page} ids={fileIds} onStep={(id) => setOpen({ id, page: null })} onClose={() => setOpen(null)} />}
    </div>
  );
}

function HitRow({ h, more, onOpen }: { h: SearchHit; more: number; onOpen: () => void }) {
  const kind = h.type === 'file' && h.kind ? KINDS.find((k) => k.key === h.kind.toLowerCase()) : undefined;
  const meta = [h.company, h.folder, h.department, kind?.label ?? ''].filter(Boolean);
  if (h.type !== 'file' && h.subtitle && !meta.length) meta.push(h.subtitle);
  return (
    <li>
      <button type="button" className="lib-hit" onClick={onOpen}>
        {h.type === 'file' ? (
          <FileGlyph f={{ name: h.title }} size={22} />
        ) : (
          <span className="lib-glyph" data-type="doc" aria-hidden="true">
            <FileTextIcon size={22} weight="duotone" />
          </span>
        )}
        <span className="lib-hit-text">
          <span className="lib-hit-title">
            <b data-no-translate>{h.title}</b>
            {h.page ? <Chip tone="info">p.{h.page}</Chip> : null}
            {h.draft && <Chip tone="warn">Draft</Chip>}
            {more > 0 && <span className="muted small">+{more} more pages</span>}
            {h.type !== 'file' && <ArrowSquareOutIcon size={14} aria-label="Opens in the office" />}
          </span>
          {h.heading && <Marked html={h.heading} className="muted small lib-hit-heading" />}
          {h.snippet && <Marked html={h.snippet} className="lib-hit-snippet" />}
          {meta.length > 0 && (
            <span className="muted small lib-meta">
              {meta.map((m, i) => (
                <Fragment key={i}>
                  <span data-no-translate>{m}</span>
                </Fragment>
              ))}
              {h.via.includes('meaning') && !h.via.some((v) => v === 'and' || v === 'text') && (
                <span className="lib-inline">
                  <SparkleIcon size={12} aria-hidden="true" /> Similar meaning
                </span>
              )}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

function Passages({ state, q, onOpen }: { state: { q: string; rows: LibraryPassage[] | null; error: string | null }; q: string; onOpen: (p: LibraryPassage) => void }) {
  if (q.length < 2) return <Empty title="Type a little more">Two letters or more.</Empty>;
  if (state.error) return <ErrorNotice error={state.error} />;
  if (!state.rows || state.q !== q) return <div className="lib-skeleton-line" aria-busy="true" />;
  if (!state.rows.length) return <Empty title={`Nothing in the guidelines matches “${q}”`}>Try other words. Only files added to the guidelines are searched here.</Empty>;
  return (
    <ul className="lib-hits">
      {state.rows.map((p) => (
        <li key={`${p.source_kind}:${p.source_id}:${p.n}`}>
          <button type="button" className="lib-hit" onClick={() => onOpen(p)}>
            <span className="lib-glyph" data-type="doc" aria-hidden="true">
              <BooksIcon size={22} weight="duotone" />
            </span>
            <span className="lib-hit-text">
              <span className="lib-hit-title">
                <b data-no-translate>{p.title}</b>
                {p.page ? <Chip tone="info">p.{p.page}</Chip> : null}
                {p.strong && <Chip tone="ok">Strong match</Chip>}
                {p.source_kind !== 'file' && <ArrowSquareOutIcon size={14} aria-label="Opens in the office" />}
              </span>
              {p.heading && (
                <span className="muted small" data-no-translate>
                  {p.heading}
                </span>
              )}
              <span className="lib-hit-snippet lib-clamp" data-no-translate>
                {p.text}
              </span>
              {p.path && (
                <span className="muted small" data-no-translate>
                  {p.path}
                </span>
              )}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
