/**
 * P154: the Library's smart search in the top bar. While typing: suggestions (GET /api/search/suggest; a file's title
 * opens the file). Enter: results that combine search inside files (GET /api/search: each hit opens the file at its
 * page) and search by meaning in the guidelines (GET /api/library/search), with "Ask AI" to send the question to the
 * AI panel. On a phone the box folds into a button and opens over the top bar.
 */
import { useEffect, useId, useRef, useState, type ReactElement } from 'react';
import { ArrowRightIcon, BooksIcon, ClockIcon, FileTextIcon, MagnifyingGlassIcon, SparkleIcon, XIcon } from '@phosphor-icons/react';
import { library, safeHref, type LibraryPassage, type SearchHit, type SearchSuggestion } from '../../../api/office-library';
import { FileGlyph, Marked } from './browse-common';

export interface SmartSearchProps {
  companyId: string | null;
  ai: boolean;
  onOpenFile: (id: string, page: number | null) => void;
  /** Open one of the Library's tabs (a document, the SOPs, the templates, Search inside files). */
  onTab: (tab: string) => void;
  onAsk: (q: string) => void;
  /** Run a search from elsewhere ("Find similar"). */
  run: { q: string; n: number } | null;
}

interface Results {
  q: string;
  hits: SearchHit[] | null;
  total: number;
  passages: LibraryPassage[] | null;
  hitsError: string | null;
  passError: string | null;
}

export function SmartSearch({ companyId, ai, onOpenFile, onTab, onAsk, run }: SmartSearchProps) {
  const [q, setQ] = useState('');
  const [focus, setFocus] = useState(false);
  const [open, setOpen] = useState(false); // phone: the box is shown
  const [sugg, setSugg] = useState<SearchSuggestion[]>([]);
  const [at, setAt] = useState(-1);
  const [res, setRes] = useState<Results | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const listId = useId();

  // Suggestions while typing (and recent searches when empty).
  useEffect(() => {
    if (!focus) return;
    let live = true;
    const t = setTimeout(() => {
      library.suggest(q.trim(), companyId || undefined).then(
        (r) => live && setSugg(r.suggestions.slice(0, 7)),
        () => live && setSugg([]),
      );
    }, q.trim() ? 160 : 0);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, focus, companyId]);

  const search = (text: string) => {
    const query = text.trim();
    if (!query) return;
    setQ(query);
    setFocus(false);
    setAt(-1);
    input.current?.blur();
    const r: Results = { q: query, hits: null, total: 0, passages: null, hitsError: null, passError: null };
    setRes(r);
    library.search({ q: query, branch_id: companyId || undefined }, null, 8).then(
      (x) => setRes((s) => (s && s.q === query ? { ...s, hits: x.hits, total: x.total } : s)),
      (e: unknown) => setRes((s) => (s && s.q === query ? { ...s, hits: [], hitsError: e instanceof Error ? e.message : String(e) } : s)),
    );
    library.searchGuidelines(query, 6).then(
      (x) => setRes((s) => (s && s.q === query ? { ...s, passages: x } : s)),
      (e: unknown) => setRes((s) => (s && s.q === query ? { ...s, passages: [], passError: e instanceof Error ? e.message : String(e) } : s)),
    );
  };

  const lastRun = useRef(0);
  useEffect(() => {
    if (run && run.n !== lastRun.current) {
      lastRun.current = run.n;
      setOpen(true);
      search(run.q);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run]);

  // Escape anywhere closes the results (and, on a phone, the search box).
  useEffect(() => {
    if (!res && !open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.activeElement === input.current) return; // the box's own Escape
      if (document.querySelector("[role='dialog'][aria-modal='true']")) return;
      setRes(null);
      if (window.innerWidth < 700) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [res, open]);

  // A click outside closes the suggestions and the results.
  useEffect(() => {
    if (!res && !focus) return;
    const onDown = (e: PointerEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) {
        setFocus(false);
        setRes(null);
        if (window.innerWidth < 700) setOpen(false);
      }
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [res, focus]);

  type Row = { key: string; label: string; icon: ReactElement; sub?: string; act: () => void };
  const query = q.trim();
  const rows: Row[] = [
    ...sugg.map(
      (s, i): Row => ({
        key: `s${i}`,
        label: s.text,
        sub: s.kind === 'recent' ? 'Recent' : s.type === 'file' && s.id ? 'Open the file' : undefined,
        icon: s.kind === 'recent' ? <ClockIcon size={15} /> : s.type === 'file' ? <FileTextIcon size={15} /> : <MagnifyingGlassIcon size={15} />,
        act: () => {
          if (s.kind === 'title' && s.type === 'file' && s.id) {
            setFocus(false);
            onOpenFile(s.id, s.page ?? null);
          } else search(s.text);
        },
      }),
    ),
    ...(query ? [{ key: 'go', label: `Search for “${query}”`, icon: <MagnifyingGlassIcon size={15} />, act: () => search(query) }] : []),
    ...(query && ai
      ? [
          {
            key: 'ai',
            label: `Ask AI: “${query}”`,
            icon: <SparkleIcon size={15} weight="fill" />,
            act: () => {
              setFocus(false);
              onAsk(query);
            },
          },
        ]
      : []),
  ];
  const showSugg = focus && rows.length > 0;

  const openHit = (h: SearchHit) => {
    setRes(null);
    if (h.type === 'file') onOpenFile(h.id, h.page);
    else if (h.type === 'document') onTab(`d:${h.id}`);
    else if (h.type === 'sop') onTab('sops');
    else if (h.type === 'template') onTab('templates');
    else {
      const href = safeHref(h.url);
      if (href) window.open(href, '_blank', 'noopener');
    }
  };
  const openPassage = (p: LibraryPassage) => {
    setRes(null);
    if (p.source_kind === 'file') onOpenFile(p.source_id, p.page);
    else if (p.source_kind === 'sop') onTab('sops');
    else if (p.url && /^https:\/\//i.test(p.url)) window.open(p.url, '_blank', 'noopener');
  };

  return (
    <div ref={wrap} className="libx-ss" data-open={open || undefined}>
      <button
        type="button"
        className="btn btn-ghost libx-ss-toggle"
        aria-label="Search the Library"
        onClick={() => {
          setOpen(true);
          setTimeout(() => input.current?.focus(), 20);
        }}
      >
        <MagnifyingGlassIcon size={19} />
      </button>
      <div className="libx-ss-box">
        <MagnifyingGlassIcon size={16} className="libx-ss-icon" aria-hidden="true" />
        <input
          ref={input}
          type="search"
          value={q}
          placeholder="Search files, words inside them, or ask"
          aria-label="Search the Library"
          role="combobox"
          aria-expanded={showSugg}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showSugg && at >= 0 ? `${listId}-${at}` : undefined}
          onFocus={() => setFocus(true)}
          onChange={(e) => {
            setQ(e.target.value);
            setAt(-1);
            setFocus(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && rows.length) {
              e.preventDefault();
              setAt((a) => (a + 1) % rows.length);
            } else if (e.key === 'ArrowUp' && rows.length) {
              e.preventDefault();
              setAt((a) => (a <= 0 ? rows.length - 1 : a - 1));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              if (showSugg && at >= 0 && rows[at]) rows[at].act();
              else search(q);
            } else if (e.key === 'Escape') {
              e.stopPropagation();
              if (res) setRes(null);
              else if (focus) {
                setFocus(false);
                input.current?.blur();
              }
              if (window.innerWidth < 700) setOpen(false);
            }
          }}
        />
        {(q || open) && (
          <button
            type="button"
            className="libx-ss-clear"
            aria-label="Clear the search"
            onClick={() => {
              setQ('');
              setRes(null);
              // On a phone the cross closes the search box.
              if (window.innerWidth < 700) {
                setOpen(false);
                setFocus(false);
              } else input.current?.focus();
            }}
          >
            <XIcon size={14} />
          </button>
        )}
        <kbd className="libx-ss-kbd" aria-hidden="true">
          /
        </kbd>
      </div>

      {showSugg && !res && (
        <ul id={listId} className="libx-ss-drop" role="listbox" aria-label="Suggestions">
          {rows.map((r, i) => (
            <li key={r.key} id={`${listId}-${i}`} role="option" aria-selected={i === at}>
              <button type="button" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={r.act} data-ai={r.key === 'ai' || undefined}>
                <span className="libx-ss-ico">{r.icon}</span>
                <span className="libx-ss-text" data-no-translate={r.key.startsWith('s') || undefined}>
                  {r.label}
                </span>
                {r.sub && <span className="muted small">{r.sub}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}

      {res && (
        <div className="libx-ss-drop libx-ss-results" role="region" aria-label="Search results">
          <div className="libx-ss-res-head">
            <b>
              Results for “<span data-no-translate>{res.q}</span>”
            </b>
            <span className="libx-grow-x" />
            {ai && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setRes(null);
                  onAsk(res.q);
                }}
              >
                <SparkleIcon size={14} weight="fill" aria-hidden="true" /> Ask AI
              </button>
            )}
            <button type="button" className="btn btn-ghost btn-sm" aria-label="Close the results" onClick={() => setRes(null)}>
              <XIcon size={15} />
            </button>
          </div>
          <section className="libx-ss-sec">
            <h3>
              <MagnifyingGlassIcon size={14} aria-hidden="true" /> Inside files {res.hits ? <span className="muted lib-num">{res.total}</span> : null}
            </h3>
            {res.hitsError ? (
              <p className="small lib-warn-text">{res.hitsError}</p>
            ) : !res.hits ? (
              <div className="lib-skeleton-line libx-ss-skel" aria-busy="true" />
            ) : !res.hits.length ? (
              <p className="muted small">No file has these words.</p>
            ) : (
              <ul className="libx-ss-hits">
                {res.hits.map((h) => (
                  <li key={`${h.type}:${h.id}:${h.page ?? ''}`}>
                    <button type="button" onClick={() => openHit(h)}>
                      <FileGlyph f={{ name: h.title, mime: null }} size={20} />
                      <span className="libx-ss-hit-text">
                        <span className="libx-ss-hit-title" data-no-translate>
                          {h.title}
                        </span>
                        <span className="muted small" data-no-translate>
                          {[h.company, h.folder, h.page ? `page ${h.page}` : null].filter(Boolean).join(' · ')}
                        </span>
                        {h.snippet && <Marked html={h.snippet} className="libx-ss-snip" />}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="libx-ss-sec">
            <h3>
              <BooksIcon size={14} aria-hidden="true" /> By meaning, in the guidelines
            </h3>
            {res.passError ? (
              <p className="small lib-warn-text">{res.passError}</p>
            ) : !res.passages ? (
              <div className="lib-skeleton-line libx-ss-skel" aria-busy="true" />
            ) : !res.passages.length ? (
              <p className="muted small">Nothing close in meaning.</p>
            ) : (
              <ul className="libx-ss-hits">
                {res.passages.map((p) => (
                  <li key={`${p.source_kind}:${p.source_id}:${p.n}`}>
                    <button type="button" onClick={() => openPassage(p)}>
                      <BooksIcon size={18} weight="duotone" className="lib-accent" aria-hidden="true" />
                      <span className="libx-ss-hit-text">
                        <span className="libx-ss-hit-title" data-no-translate>
                          {p.title}
                          {p.page ? ` · page ${p.page}` : ''}
                        </span>
                        {p.heading && (
                          <span className="muted small" data-no-translate>
                            {p.heading}
                          </span>
                        )}
                        <span className="libx-ss-snip" data-no-translate>
                          {p.text.length > 220 ? `${p.text.slice(0, 220)}…` : p.text}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <div className="libx-ss-foot">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setRes(null);
                onTab('search');
              }}
            >
              Open Search inside files <ArrowRightIcon size={13} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
