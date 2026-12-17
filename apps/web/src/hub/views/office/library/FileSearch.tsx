/**
 * P153/P154: search inside every file of the Library (the office's /search page, P25, in Prima's look), with all that
 * page had. One box with suggestions while typing ("Search for ...", recent searches, words, titles and headings from
 * the files the person may open; arrow keys, Enter, Escape; "/" jumps to the box); filters for company, kind,
 * department and who made it; results grouped by type with counts, the page each match is on and the words that
 * matched; pin any result to the person's workspace; more results page by page. A file opens in the file panel (a PDF
 * at that page), a document in the Library's Documents, an SOP in its drawer here, templates in Templates; only wiki
 * pages still open in the office. "Guidelines" searches the passages agents cite instead.
 *
 * The address keeps the search: #library/search?q=<words>&type=&kind=&dept=&source=&in=guidelines (also read:
 * #library/q:<words>). The office decides what each person finds (search.viewer): only what they may open, never a
 * held-back file.
 */
import { Fragment, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  ArrowElbowDownLeftIcon,
  ArrowSquareOutIcon,
  BookOpenIcon,
  BooksIcon,
  BrainIcon,
  BuildingsIcon,
  CertificateIcon,
  ChartBarIcon,
  CheckSquareIcon,
  ClipboardTextIcon,
  ClockCounterClockwiseIcon,
  CurrencyCircleDollarIcon,
  EnvelopeSimpleIcon,
  FileIcon,
  FileTextIcon,
  FlowArrowIcon,
  HandshakeIcon,
  ListChecksIcon,
  MagnifyingGlassIcon,
  PushPinIcon,
  ScalesIcon,
  SparkleIcon,
  StackIcon,
  TextAlignLeftIcon,
  XIcon,
  type Icon,
} from '@phosphor-icons/react';
import { useApp } from '../../../App';
import { Empty } from '../../../kit';
import { SearchSelect } from '../../../SearchSelect';
import { Chip, ErrorNotice, useToast } from '../../../ui';
import { officeFetch } from '../../../api/office';
import { docsApi, type AiSop } from '../../../api/office-docs';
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
import { FileGlyph, Marked, useCompanies, useLibPowers, useStored } from './browse-common';
import { FilePanel } from './file-panel';
import { SopDrawer } from './Sops';
import '../../../styles/office-library.css';
import '../../../styles/office-docs.css';

const GROUP_TITLE: Record<HitType, string> = { file: 'Files', sop: 'SOPs', document: 'Documents', template: 'Templates', page: 'Wiki pages' };
const TYPE_WORD: Record<HitType, string> = { file: 'File', sop: 'SOP', document: 'Document', template: 'Template', page: 'Wiki page' };
type Mode = 'files' | 'guidelines';
type Source = 'upload' | 'agent' | 'person';
const SOURCES: { value: Source; label: string }[] = [
  { value: 'upload', label: 'Uploaded' },
  { value: 'agent', label: 'Made by AI' },
  { value: 'person', label: 'Made by a person' },
];

// ---------- The address (#library/search?q=...) ----------

interface Asked {
  q: string;
  mode: Mode;
  type: HitType | '';
  kind: string;
  dept: string;
  source: Source | '';
  /** A company id (a shared link names the company it searched). */
  co: string;
}

/** The part of #library/<tab> after the view, as the address has it now. */
function libraryTabNow(): string {
  const h = location.hash;
  if (!h.startsWith('#library/')) return '';
  try {
    return decodeURIComponent(h.slice('#library/'.length));
  } catch {
    return h.slice('#library/'.length);
  }
}
const isSearchTab = (t: string) => t === 'search' || t.startsWith('search?') || t.startsWith('q:');

/** What a #library/<tab> link asks the search for, or null when it says nothing about a search. */
function readAsked(tab: string | undefined): Asked | null {
  if (!tab) return null;
  let p: URLSearchParams;
  if (tab.startsWith('search?')) p = new URLSearchParams(tab.slice(7));
  else if (tab.startsWith('q:')) p = new URLSearchParams({ q: tab.slice(2) });
  else return null;
  const type = p.get('type') ?? '';
  const source = p.get('source') ?? '';
  return {
    q: (p.get('q') ?? '').trim().slice(0, 300),
    mode: p.get('in') === 'guidelines' ? 'guidelines' : 'files',
    type: HIT_TYPES.includes(type as HitType) ? (type as HitType) : '',
    kind: KINDS.some((k) => k.key === p.get('kind')) ? (p.get('kind') as string) : '',
    dept: (p.get('dept') ?? '').slice(0, 40),
    source: SOURCES.some((s) => s.value === source) ? (source as Source) : '',
    co: (p.get('co') ?? '').slice(0, 40),
  };
}

function addressOf(a: Asked): string {
  const p = new URLSearchParams();
  if (a.q) p.set('q', a.q);
  if (a.mode === 'guidelines') p.set('in', 'guidelines');
  if (a.type) p.set('type', a.type);
  if (a.kind) p.set('kind', a.kind);
  if (a.dept) p.set('dept', a.dept);
  if (a.source) p.set('source', a.source);
  if (a.co) p.set('co', a.co);
  const s = p.toString();
  return `#library/${encodeURIComponent(s ? `search?${s}` : 'search')}`;
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---------- Pins on the person's workspace (the office's desk, /api/desk/items) ----------

interface Pin {
  id: string;
  kind: string;
  ref: string;
}

function usePins() {
  const toast = useToast();
  /** null: the office does not answer (pins are hidden). */
  const [pins, setPins] = useState<Pin[] | null>(null);
  const [busy, setBusy] = useState('');
  const load = () =>
    officeFetch<Pin[]>('GET', '/api/desk/items').then(
      (r) => setPins(Array.isArray(r) ? r : []),
      () => setPins(null),
    );
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const toggle = async (h: SearchHit) => {
    const key = `${h.type}:${h.id}`;
    if (busy) return;
    const have = pins?.find((p) => p.kind === h.type && p.ref === h.id);
    setBusy(key);
    try {
      if (have) await officeFetch<void>('DELETE', `/api/desk/items/${encodeURIComponent(have.id)}`, {});
      else await officeFetch<unknown>('POST', '/api/desk/items', { kind: h.type, ref: h.id, title: h.title.slice(0, 200) });
      toast(have ? 'Taken off your workspace.' : 'Pinned to your workspace.');
      await load();
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy('');
    }
  };
  return { pins, busy, toggle };
}

// ---------- The screen ----------

export function LibraryFileSearch() {
  const { route, go: goApp } = useApp();
  const toast = useToast();
  const companies = useCompanies();
  const powers = useLibPowers();
  const routeTab = route?.view === 'library' ? route.tab : undefined;
  const [first] = useState(() => readAsked(routeTab));

  const [mode, setMode] = useState<Mode>(first?.mode ?? 'files');
  const [text, setText] = useState(first?.q ?? '');
  const [q, setQ] = useState(first?.q ?? '');
  const [companyId, setCompanyId] = useStored<string>('prima.library.search.company', '');
  const [type, setType] = useState<HitType | ''>(first?.type ?? '');
  const [kind, setKind] = useState(first?.kind ?? '');
  const [dept, setDept] = useState(first?.dept ?? '');
  const [source, setSource] = useState<Source | ''>(first?.source ?? '');
  const [open, setOpen] = useState<{ id: string; page: number | null } | null>(null);
  const [sop, setSop] = useState<AiSop | null>(null);
  const [tick, setTick] = useState(0);
  const [recentTick, setRecentTick] = useState(0);
  const pins = usePins();

  // A new link to this search while it is open (#library/search?q=...) takes over.
  const seenTab = useRef(routeTab);
  useEffect(() => {
    if (seenTab.current === routeTab) return;
    seenTab.current = routeTab;
    const a = readAsked(routeTab);
    if (!a) return;
    setMode(a.mode);
    setText(a.q);
    setQ(a.q);
    setType(a.type);
    setKind(a.kind);
    setDept(a.dept);
    setSource(a.source);
    if (a.co) setCompanyId(a.co);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeTab]);
  useEffect(() => {
    if (first?.co) setCompanyId(first.co);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- companies and departments
  const list = companies.data ?? [];
  // A company remembered on this device that the person no longer sees is ignored.
  const coId = companyId && companies.data && !list.some((c) => c.id === companyId) ? '' : companyId;
  const branch = coId ? list.find((c) => c.id === coId) : list.length === 1 ? list[0] : undefined;
  const departments = branch?.departments ?? [];
  // A department narrows one company: none picked (or one the company does not have) is no department filter.
  const deptId = !branch ? '' : dept === 'none' || departments.some((d) => d.id === dept) ? dept : '';
  // The first search waits for the companies (a remembered company or department may not hold any more).
  const ready = !!companies.data || !!companies.error;

  // The address follows the search (a link to it can be copied; Back is not filled with every search).
  useEffect(() => {
    // Only while the address is this search's (never over a folder or a file the Library shows elsewhere).
    if (!ready || !isSearchTab(libraryTabNow())) return;
    const want = addressOf({ q, mode, type, kind, dept: deptId, source, co: coId });
    if (location.hash === want) return;
    try {
      history.replaceState(history.state, '', want);
    } catch {
      /* ignore */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, mode, type, kind, deptId, source, coId, ready]);

  // ---- the box and its suggestions (a tap on one on a phone can blur the box just before its click: the list closes
  // a moment after the box loses focus)
  const box = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();
  const [focus, setFocus] = useState(false);
  const typed = text.trim();
  const debounced = useDebounced(typed, 150);
  const [sugg, setSugg] = useState<SearchSuggestion[]>([]);
  useEffect(() => {
    if (!focus) return;
    let live = true;
    library.suggest(debounced, coId || undefined).then(
      (r) => live && setSugg(r.suggestions),
      () => live && setSugg([]),
    );
    return () => {
      live = false;
    };
  }, [debounced, coId, focus, recentTick]);

  // Recent searches under the empty page.
  const [recent, setRecent] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    library.suggest('', coId || undefined).then(
      (r) => live && setRecent(r.suggestions.filter((s) => s.kind === 'recent').map((s) => s.text)),
      () => live && setRecent([]),
    );
    return () => {
      live = false;
    };
  }, [coId, recentTick, q]);

  const search = (value: string) => {
    const v = value.trim().slice(0, 300);
    setText(v);
    setQ(v);
    setFocus(false);
    if (v === q) setTick((x) => x + 1);
  };
  const clearRecent = () =>
    void library
      .clearRecent()
      .then(() => {
        setSugg((s) => s.filter((x) => x.kind !== 'recent'));
        setRecentTick((x) => x + 1);
        toast('Recent searches cleared.');
      })
      .catch((e: unknown) => toast(errText(e)));

  const openSop = async (id: string) => {
    try {
      const found = (await docsApi.sops()).find((s) => s.id === id);
      if (found) setSop(found);
      else toast('That SOP is not there any more, or you cannot open it.');
    } catch (e) {
      toast(errText(e));
    }
  };

  /** Leave for another Library tab; the phone's or browser's Back comes back to this search. */
  const leaveTo = (tab: string) => {
    try {
      history.pushState(null, '', location.hash);
    } catch {
      /* ignore */
    }
    goApp({ view: 'library', tab });
  };

  /** Open a result or a suggestion where it is read in Prima. */
  const openTarget = (t: { type: string | null | undefined; id: string | null | undefined; page?: number | null; url?: string | null }) => {
    const id = t.id ?? '';
    if (t.type === 'file' && id) setOpen({ id, page: t.page ?? null });
    else if (t.type === 'document' && id) leaveTo(`d:${id}`);
    else if (t.type === 'sop' && id) void openSop(id);
    else if (t.type === 'template') leaveTo('templates');
    else {
      // A wiki page lives in the office's Brain, still an office page.
      const href = safeHref(t.url);
      if (href) window.open(href, '_blank', 'noopener');
    }
  };

  interface Row {
    key: string;
    icon: Icon;
    label: string;
    hint?: string;
    page?: number | null;
    run: () => void;
  }
  // While the words are still being typed, the words found for the older text are left out.
  const shown = typed && debounced !== typed ? sugg.filter((s) => s.kind !== 'term') : sugg;
  const rows: Row[] = [];
  if (typed) rows.push({ key: 'all', icon: MagnifyingGlassIcon, label: `Search for “${typed}”`, run: () => search(typed) });
  for (const s of shown) {
    rows.push({
      key: `${s.kind}:${s.id ?? ''}:${s.page ?? ''}:${s.text}`,
      icon: s.kind === 'recent' ? ClockCounterClockwiseIcon : s.kind === 'term' ? MagnifyingGlassIcon : s.kind === 'heading' ? TextAlignLeftIcon : s.type === 'file' ? FileTextIcon : s.type === 'page' ? BrainIcon : s.type === 'template' ? StackIcon : s.type === 'sop' ? ListChecksIcon : FileIcon,
      label: s.text,
      hint: s.kind === 'recent' ? 'Recent' : s.kind === 'term' ? 'Word' : s.kind === 'heading' ? 'Heading' : TYPE_WORD[s.type ?? 'file'],
      page: s.kind === 'heading' ? s.page : null,
      run: () => {
        if (s.kind === 'recent' || s.kind === 'term') search(s.text);
        else {
          setFocus(false);
          openTarget({ type: s.type ?? 'file', id: s.id, page: s.page, url: s.url });
        }
      },
    });
  }
  const hasRecent = sugg.some((s) => s.kind === 'recent');
  const showSugg = focus && rows.length > 0;
  // New suggestions start the highlight at the top (adjusted while rendering).
  const [active, setActive] = useState(0);
  const [activeFor, setActiveFor] = useState(`${debounced}|${focus}`);
  if (activeFor !== `${debounced}|${focus}`) {
    setActiveFor(`${debounced}|${focus}`);
    setActive(0);
  }
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-row="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      if (showSugg) setFocus(false);
      else if (text) setText('');
      else box.current?.blur();
      return;
    }
    if (!showSugg) {
      if (e.key === 'ArrowDown') setFocus(true);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => (rows.length ? (i + 1) % rows.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (rows.length ? (i - 1 + rows.length) % rows.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const r = rows[active] ?? rows[0];
      if (r) r.run();
      else if (typed) search(typed);
    }
  };

  // Computers: the box is ready to type in, and "/" jumps back to it. Phones: no keyboard over the page.
  useEffect(() => {
    try {
      if (!first?.q && window.matchMedia('(pointer: fine) and (min-width: 861px)').matches) box.current?.focus({ preventScroll: true });
    } catch {
      /* old browser */
    }
    const onKey = (e: globalThis.KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) return;
      if (document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      box.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- results
  const filters: SearchFilters = {
    q,
    branch_id: coId || undefined,
    type: type || undefined,
    kind: kind || undefined,
    department_id: deptId || undefined,
    source: source || undefined,
  };
  const fKey = JSON.stringify(filters);
  const allKey = JSON.stringify({ ...filters, type: undefined });
  const [res, setRes] = useState<{ key: string; pages: SearchResult[]; loading: boolean; more: boolean; error: string | null }>({ key: '', pages: [], loading: false, more: false, error: null });
  // Counts per type for the chips come from the same search without the type.
  const [groups, setGroups] = useState<{ key: string; groups: SearchResult['groups']; total: number }>({ key: '', groups: {}, total: 0 });
  useEffect(() => {
    if (mode !== 'files' || !q) {
      setRes({ key: fKey, pages: [], loading: false, more: false, error: null });
      return;
    }
    if (!ready) return;
    let live = true;
    setRes({ key: fKey, pages: [], loading: true, more: false, error: null });
    library.search(filters).then(
      (r) => {
        if (!live) return;
        setRes({ key: fKey, pages: [r], loading: false, more: false, error: null });
        if (!type) setGroups({ key: allKey, groups: r.groups, total: r.total });
      },
      (e: unknown) => live && setRes({ key: fKey, pages: [], loading: false, more: false, error: errText(e) }),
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
  }, [fKey, mode, tick, ready]);
  const next = res.pages[res.pages.length - 1]?.next_cursor ?? null;
  const loadMore = () => {
    if (!next || res.more) return;
    const key = res.key;
    setRes((s) => ({ ...s, more: true }));
    library.search(filters, next).then(
      (r) => setRes((s) => (s.key === key ? { ...s, pages: [...s.pages, r], more: false } : s)),
      (e: unknown) => {
        setRes((s) => (s.key === key ? { ...s, more: false } : s));
        toast(errText(e));
      },
    );
  };
  const hits = useMemo(() => {
    // Pages can overlap when the index changed between them: each result once.
    const seen = new Set<string>();
    return res.pages
      .flatMap((p) => p.hits)
      .filter((h) => {
        const k = `${h.type}:${h.id}:${h.page ?? ''}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
  }, [res.pages]);
  const firstPage = res.pages[0];
  const shownGroups = groups.key === allKey ? groups.groups : (firstPage?.groups ?? {});
  const total = groups.key === allKey ? groups.total : (firstPage?.total ?? 0);
  // A file shows up to a few of its pages; the first says how many more matched.
  const more = useMemo(() => {
    const count = new Map<string, number>();
    for (const h of hits) if (h.type === 'file') count.set(h.id, (count.get(h.id) ?? 0) + 1);
    const out = new Map<string, number>();
    const seen = new Set<string>();
    for (const h of hits) {
      if (h.type !== 'file' || seen.has(h.id)) continue;
      seen.add(h.id);
      out.set(`${h.id}:${h.page ?? ''}`, Math.max(0, h.pages_matched - (count.get(h.id) ?? 1)));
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
      (e: unknown) => live && setPassages({ q, rows: [], error: errText(e) }),
    );
    return () => {
      live = false;
    };
  }, [q, mode, tick]);

  const filtered = !!(type || kind || deptId || source);
  const clearFilters = () => {
    setType('');
    setKind('');
    setDept('');
    setSource('');
  };
  const pinOf = (h: SearchHit) => (pins.pins ? !!pins.pins.find((p) => p.kind === h.type && p.ref === h.id) : null);
  const canManageSops = !!powers.me?.permissions.includes('org.manage');
  const half = { flex: '1 1 150px', minWidth: 0 } as const;

  return (
    <div className="lib-search-page">
      <form
        className="lib-searchbar"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          search(text);
        }}
      >
        <div className="lib-searchbox">
          <MagnifyingGlassIcon size={18} aria-hidden="true" />
          <span style={{ position: 'relative', display: 'flex', flex: '1 1 auto', minWidth: 0 }}>
            <input
              ref={box}
              className="input"
              type="text"
              inputMode="search"
              enterKeyHint="search"
              autoComplete="off"
              spellCheck={false}
              maxLength={300}
              value={text}
              style={{ paddingRight: text ? 44 : undefined }}
              placeholder={mode === 'files' ? 'A phrase, an amount like RM700, a form name' : 'Ask the guidelines, e.g. annual leave carry forward'}
              aria-label={mode === 'files' ? 'Search inside files' : 'Search the guidelines'}
              role="combobox"
              aria-expanded={showSugg}
              aria-autocomplete="list"
              aria-controls={listId}
              aria-activedescendant={showSugg && rows[active] ? `${listId}-${active}` : undefined}
              onFocus={() => setFocus(true)}
              onBlur={() => setTimeout(() => document.activeElement !== box.current && setFocus(false), 120)}
              onChange={(e) => {
                setText(e.target.value);
                setFocus(true);
              }}
              onKeyDown={onKeyDown}
            />
            {text && (
              <button
                type="button"
                aria-label="Clear search"
                title="Clear search"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setText('');
                  box.current?.focus();
                }}
                style={{
                  position: 'absolute',
                  right: 3,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  width: 40,
                  height: 40,
                  display: 'grid',
                  placeItems: 'center',
                  border: 0,
                  borderRadius: 999,
                  background: 'none',
                  color: 'var(--muted)',
                  cursor: 'pointer',
                }}
              >
                <XIcon size={16} aria-hidden="true" />
              </button>
            )}
          </span>
          <button type="submit" className="btn btn-primary" disabled={!typed}>
            Search
          </button>
          {showSugg && (
            <div className="lib-sugg" onMouseDown={(e) => e.preventDefault()}>
              <ul ref={listRef} id={listId} role="listbox" aria-label="Suggestions" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {rows.map((r, i) => {
                  const RowIcon = r.icon;
                  return (
                    <li key={r.key} id={`${listId}-${i}`} data-row={i} role="option" aria-selected={i === active} onMouseMove={() => i !== active && setActive(i)}>
                      <button type="button" tabIndex={-1} onClick={r.run}>
                        <RowIcon size={15} aria-hidden="true" />
                        <span className="lib-grow" data-no-translate={r.key === 'all' ? undefined : true} style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {r.label}
                        </span>
                        {r.page ? <span className="muted small lib-num">p.{r.page}</span> : null}
                        {r.hint && (
                          <span className="muted small" style={{ flex: 'none' }}>
                            {r.hint}
                          </span>
                        )}
                        <ArrowElbowDownLeftIcon size={14} aria-hidden="true" className="lib-desk-only" style={{ flex: 'none', visibility: i === active ? 'visible' : 'hidden' }} />
                      </button>
                    </li>
                  );
                })}
              </ul>
              <div className="muted small" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '2px 14px', marginTop: 4, padding: '4px 8px 0', borderTop: '1px solid var(--line)' }}>
                <span className="lib-desk-only">↑ ↓ to move · Enter to open · Esc to close</span>
                {hasRecent && (
                  <button type="button" onClick={clearRecent} style={{ width: 'auto', marginLeft: 'auto', padding: '6px 8px', color: 'var(--muted)' }}>
                    Clear recent searches
                  </button>
                )}
              </div>
            </div>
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
      </div>
      {mode === 'files' && (
        <div className="lib-filters" role="group" aria-label="Filters">
          {list.length > 1 && (
            <SearchSelect
              className="select lib-company"
              style={{ flex: '1 1 220px' }}
              aria-label="Company"
              value={coId}
              searchable={list.length > 6}
              options={[{ value: '', label: 'All companies' }, ...list.map((c) => ({ value: c.id, label: c.name }))]}
              onChange={(v) => {
                setCompanyId(v);
                if (dept !== 'none') setDept('');
              }}
            />
          )}
          <select className="input lib-kind" style={half} aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">Any kind</option>
            {KINDS.map((k) => (
              <option key={k.key} value={k.key}>
                {k.label}
              </option>
            ))}
          </select>
          <select
            className="input lib-kind"
            style={half}
            aria-label="Department"
            title={branch ? undefined : 'Pick a company first'}
            disabled={!branch}
            value={branch ? deptId : ''}
            onChange={(e) => setDept(e.target.value)}
          >
            <option value="">Any department</option>
            <option value="none">No department</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id} data-no-translate>
                {d.name}
              </option>
            ))}
          </select>
          <select className="input lib-kind" style={half} aria-label="Made or uploaded" value={source} onChange={(e) => setSource(e.target.value as Source | '')}>
            <option value="">Made or uploaded</option>
            {SOURCES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
          {filtered && (
            <button type="button" className="btn btn-ghost btn-sm" style={{ minHeight: 40 }} onClick={clearFilters}>
              Clear filters
            </button>
          )}
        </div>
      )}

      {mode === 'files' && q && (
        <div className="lib-views-row" role="group" aria-label="Show">
          <button type="button" className="lib-view-chip" aria-pressed={!type} onClick={() => setType('')}>
            All <span className="lib-num">{total.toLocaleString('en-MY')}</span>
          </button>
          {HIT_TYPES.map((t) => (
            <button key={t} type="button" className="lib-view-chip" aria-pressed={type === t} onClick={() => setType(t)}>
              {GROUP_TITLE[t]} <span className="lib-num">{(shownGroups[t] ?? 0).toLocaleString('en-MY')}</span>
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
                  <button key={r} type="button" className="lib-tag lib-tag-btn" style={{ minHeight: 40 }} onClick={() => search(r)} data-no-translate>
                    {r}
                  </button>
                ))}
                <button type="button" className="btn btn-ghost btn-sm" style={{ minHeight: 40 }} onClick={clearRecent}>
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
            else if (p.source_kind === 'sop') void openSop(p.source_id);
            // A linked SharePoint or OneDrive file opens at Microsoft (the person's own Microsoft sign-in).
            else if (p.source_kind === 'sharepoint' && p.url && /^https:\/\//i.test(p.url)) window.open(p.url, '_blank', 'noopener');
          }}
        />
      ) : res.error ? (
        <div className="lib-stack">
          <ErrorNotice error={res.error} />
          <button type="button" className="btn lib-self-start" onClick={() => setTick((x) => x + 1)}>
            Try again
          </button>
        </div>
      ) : res.loading || res.key !== fKey ? (
        <div className="lib-stack" aria-busy="true" aria-label="Searching">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="lib-skeleton-line" style={{ height: 84 }} />
          ))}
        </div>
      ) : !hits.length ? (
        <Empty
          title={`Nothing matches “${q}”`}
          action={
            filtered ? (
              <button type="button" className="btn" onClick={clearFilters}>
                Clear filters
              </button>
            ) : undefined
          }
        >
          {filtered || coId ? 'Try fewer words, another spelling, or clear the filters and company.' : 'Try fewer words or another spelling. Files still being read show up once they are read.'}
        </Empty>
      ) : (
        <div className="lib-stack" style={{ gap: 18 }}>
          <p className="muted small lib-meta" aria-live="polite" style={{ margin: 0 }}>
            <span>{`${(firstPage?.total ?? hits.length).toLocaleString('en-MY')} ${(firstPage?.total ?? hits.length) === 1 ? 'result' : 'results'}`}</span>
            {branch && coId ? (
              <span className="lib-inline">
                <BuildingsIcon size={13} aria-hidden="true" /> <span data-no-translate>{branch.name}</span>
              </span>
            ) : null}
            {firstPage?.corrected?.length ? (
              <span>
                Also matching “<span data-no-translate>{firstPage.corrected.join(', ')}</span>”
              </span>
            ) : null}
          </p>
          {(type ? [{ type, hits }] : byType).map((g) => (
            <section key={g.type} className="lib-stack" style={{ gap: 8 }}>
              {!type && (
                <h3 className="lib-sec-title">
                  {GROUP_TITLE[g.type]} <span className="muted lib-num">{(shownGroups[g.type] ?? g.hits.length).toLocaleString('en-MY')}</span>
                </h3>
              )}
              <ul className="lib-hits">
                {g.hits.map((h) => (
                  <HitRow
                    key={`${h.type}:${h.id}:${h.page ?? ''}`}
                    h={h}
                    more={more.get(`${h.id}:${h.page ?? ''}`) ?? 0}
                    pinned={pinOf(h)}
                    pinBusy={pins.busy === `${h.type}:${h.id}`}
                    onPin={() => void pins.toggle(h)}
                    onOpen={() => openTarget(h)}
                  />
                ))}
              </ul>
            </section>
          ))}
          {next && (
            <div className="lib-more">
              <button type="button" className="btn" style={{ minHeight: 44 }} disabled={res.more} onClick={loadMore}>
                {res.more ? 'Loading…' : 'Show more results'}
              </button>
            </div>
          )}
          <p className="muted small" style={{ margin: 0 }}>
            A file opens here at its page. Documents, SOPs and templates open in the Library; wiki pages open in the office.
          </p>
        </div>
      )}

      {open && <FilePanel id={open.id} page={open.page} ids={fileIds} onStep={(id) => setOpen({ id, page: null })} onClose={() => setOpen(null)} />}
      {sop && (
        <SopDrawer
          key={`${sop.id}:${sop.version}`}
          sop={sop}
          canManage={canManageSops}
          onClose={() => setSop(null)}
          onSaved={() => setTick((x) => x + 1)}
        />
      )}
    </div>
  );
}

// ---------- One result ----------

const KIND_ICON: Record<string, Icon> = {
  sop: ListChecksIcon,
  guide: BookOpenIcon,
  checklist: CheckSquareIcon,
  flowchart: FlowArrowIcon,
  form: ClipboardTextIcon,
  template: StackIcon,
  policy: ScalesIcon,
  contract: HandshakeIcon,
  certificate: CertificateIcon,
  letter: EnvelopeSimpleIcon,
  report: ChartBarIcon,
  financial: CurrencyCircleDollarIcon,
};
const TYPE_ICON: Record<Exclude<HitType, 'file'>, Icon> = { sop: ListChecksIcon, document: FileTextIcon, template: StackIcon, page: BrainIcon };

function HitGlyph({ h }: { h: SearchHit }) {
  // A file's title often has its name with the type (.pdf, .xlsx): that icon; else the icon of what the file is.
  if (h.type === 'file' && /\.[a-z0-9]{2,5}$/i.test(h.title)) return <FileGlyph f={{ name: h.title }} size={22} />;
  const I = h.type === 'file' ? (KIND_ICON[(h.kind ?? '').toLowerCase()] ?? FileIcon) : TYPE_ICON[h.type];
  return (
    <span className="lib-glyph" data-type={h.type === 'page' ? 'slides' : 'doc'} aria-hidden="true">
      <I size={22} weight="duotone" />
    </span>
  );
}

function HitRow({ h, more, pinned, pinBusy, onPin, onOpen }: { h: SearchHit; more: number; pinned: boolean | null; pinBusy: boolean; onPin: () => void; onOpen: () => void }) {
  const kind = h.type === 'file' && h.kind ? KINDS.find((k) => k.key === h.kind.toLowerCase()) : undefined;
  const meta = [h.company, h.folder, h.department, kind?.label ?? ''].filter(Boolean);
  if (h.type !== 'file' && h.subtitle && !meta.length) meta.push(h.subtitle);
  const pinLabel = pinned ? 'On my workspace (unpin)' : 'Pin to my workspace';
  return (
    <li style={{ display: 'flex', alignItems: 'flex-start', minWidth: 0 }}>
      <button type="button" className="lib-hit" style={{ flex: '1 1 auto', minWidth: 0 }} onClick={onOpen}>
        <HitGlyph h={h} />
        <span className="lib-hit-text">
          <span className="lib-hit-title">
            <b data-no-translate>{h.title}</b>
            {h.page ? <Chip tone="info">p.{h.page}</Chip> : null}
            {h.draft && <Chip tone="warn">Draft</Chip>}
            {more > 0 && <span className="muted small">{more === 1 ? '+1 more page' : `+${more} more pages`}</span>}
            {h.type === 'page' && <ArrowSquareOutIcon size={14} aria-label="Opens in the office" />}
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
      {pinned !== null && (
        <button
          type="button"
          className="btn btn-ghost od-icon-btn"
          style={{ flex: 'none', minHeight: 40, minWidth: 40, margin: '8px 6px 0 0', color: pinned ? 'var(--accent)' : undefined }}
          aria-label={`${pinLabel}: ${h.title}`}
          title={pinLabel}
          aria-pressed={pinned}
          disabled={pinBusy}
          onClick={onPin}
        >
          <PushPinIcon size={16} weight={pinned ? 'fill' : 'regular'} aria-hidden="true" />
        </button>
      )}
    </li>
  );
}

function Passages({ state, q, onOpen }: { state: { q: string; rows: LibraryPassage[] | null; error: string | null }; q: string; onOpen: (p: LibraryPassage) => void }) {
  if (q.length < 2) return <Empty title="Type a little more">Two letters or more.</Empty>;
  if (state.error) return <ErrorNotice error={state.error} />;
  if (!state.rows || state.q !== q)
    return (
      <div className="lib-stack" aria-busy="true" aria-label="Searching">
        {[0, 1, 2].map((i) => (
          <div key={i} className="lib-skeleton-line" style={{ height: 96 }} />
        ))}
      </div>
    );
  if (!state.rows.length) return <Empty title={`Nothing in the guidelines matches “${q}”`}>Try other words. Only files added to the guidelines are searched here.</Empty>;
  return (
    <ul className="lib-hits">
      {state.rows.map((p) => {
        const opens = p.source_kind === 'file' || p.source_kind === 'sop' || (p.source_kind === 'sharepoint' && !!p.url && /^https:\/\//i.test(p.url));
        return (
          <li key={`${p.source_kind}:${p.source_id}:${p.n}`}>
            <button type="button" className="lib-hit" disabled={!opens} onClick={() => onOpen(p)}>
              <span className="lib-glyph" data-type="doc" aria-hidden="true">
                {p.source_kind === 'sop' ? <ListChecksIcon size={22} weight="duotone" /> : <BooksIcon size={22} weight="duotone" />}
              </span>
              <span className="lib-hit-text">
                <span className="lib-hit-title">
                  <b data-no-translate>{p.title}</b>
                  {p.page ? <Chip tone="info">p.{p.page}</Chip> : null}
                  {p.strong && <Chip tone="ok">Strong match</Chip>}
                  {p.source_kind === 'sharepoint' && <ArrowSquareOutIcon size={14} aria-label="Opens at Microsoft" />}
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
        );
      })}
    </ul>
  );
}
