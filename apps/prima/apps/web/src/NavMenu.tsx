import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { CaretDownIcon, MagnifyingGlassIcon, XIcon } from '@phosphor-icons/react';
import type { ViewName } from './App';
import { ViewIcon } from './icons';
import { tr, useLang } from './i18n';
import { layoutNav, matchSpan, saveSectionState, searchNav, sectionState, whereIs, type NavLayout } from './nav-catalog';
import './styles/nav.css';
import { EVERYDAY_WORDS } from './nav-words';
import { WORKFLOW_WORDS } from './nav-workflow-words';

export interface MenuItem {
  view: ViewName;
  label: string;
  icon: string;
}

/** A menu longer than this gets a search box and sections that open and close. */
const SHORT = 8;
/** Up to this many screens every section starts open; above it only Today and the open screen's section. */
const ALL_OPEN = 24;

/** "Search the menu" pressed from anywhere: `/` or Ctrl+K (Cmd+K on a Mac), unless the person is typing. */
export function isMenuHotkey(e: KeyboardEvent): boolean {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') return true;
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return false;
  const t = e.target as HTMLElement | null;
  return !(t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)));
}

/** A label as shown in the chosen language, with the part that matches the search marked. */
export function Marked({ text, query }: { text: string; query: string }) {
  const { lang } = useLang();
  const shown = tr(text, lang);
  const m = matchSpan(shown, query);
  return (
    <span className="navm-label" data-no-translate>
      {m ? (
        <>
          {m[0]}
          <mark>{m[1]}</mark>
          {m[2]}
        </>
      ) : (
        shown
      )}
    </span>
  );
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Other words people use for a screen (Fauzan, 12 Dec 2026: "Why the planner for cleaner are lost after we do guard
 * planner?"). The cleaning planner was still on its screen, named "Cleaning plans", but typing "cleaner" or "planner"
 * in the menu search found nothing, so it looked lost beside the guard planner. These words only help search find a
 * screen; who sees which screen is unchanged.
 */
export const SEARCH_WORDS: Partial<Record<ViewName, string[]>> = {
  cleaning: ['cleaner', 'cleaner planner', 'planner', 'tukang cuci', 'pencuci', 'perancang', 'jadual pembersihan'],
  duty: ['guard planner', 'planner', 'perancang', 'tugas pengawal'],
  guardroster: ['planner', 'perancang', 'roster'],
};

/** Whether a menu item matches the typed words, by its label in either language, its own words, or its screen name. */
export function navMatches(n: { view: ViewName; label: string }, w: string, lang: Parameters<typeof tr>[1]): boolean {
  return (
    fold(n.label).includes(w) ||
    fold(tr(n.label, lang)).includes(w) ||
    n.view.includes(w) ||
    (SEARCH_WORDS[n.view] ?? []).some((x) => fold(x).includes(w)) ||
    // Lost-features fix F2 (Fauzan, 12 Dec 2026): everyday BM/English words and the names of the workflows run on the
    // screen, matched from the start of a word so "kes" does not find "takes".
    [...(EVERYDAY_WORDS[n.view] ?? []), ...(WORKFLOW_WORDS[n.view] ?? [])].some((x) => wordStart(fold(x), w))
  );
}

/** Whether the typed words start a word in the text (letters and digits only; "e-invoice" matches "e invoice"). */
function wordStart(text: string, w: string): boolean {
  const flat = (s: string) => ' ' + s.replace(/[^a-z0-9]+/g, ' ').trim();
  const t = flat(w).trim();
  return t !== '' && flat(text).includes(' ' + t);
}

/**
 * P90: the side menu and the phone's More sheet. A search box on top (label in any language, section, or everyday
 * words such as "gaji" or "cuti"), then the sections, each opening and closing, remembered per person in this browser.
 * The section holding the open screen opens when that screen opens, and the open screen is scrolled into view.
 */
export function NavMenu({
  items,
  searchItems = items,
  current,
  onOpen,
  userId,
  variant,
  focusSearch,
  onHotkeyHidden,
  layout = 'sections',
  after,
  sections: given,
  records,
}: {
  items: MenuItem[];
  /** What the search looks through (the More sheet shows only the rest of the menu but searches all of it). */
  searchItems?: MenuItem[];
  current: ViewName;
  onOpen: (view: ViewName) => void;
  userId: string;
  variant: 'rail' | 'sheet';
  /** Put the cursor in the search box when shown (the sheet opened by the keyboard shortcut). */
  focusSearch?: boolean;
  /** The shortcut was pressed while this menu is hidden (the side menu on a phone). */
  onHotkeyHidden?: () => void;
  /** P91: 'groups' = one app's (or the Home space's) screens, its small groups always open, no section heads. */
  layout?: 'sections' | 'groups';
  /** P91: shown under the screens when no search is typed (the Apps button on the home menu). */
  after?: ReactNode;
  /** P129: the sections to draw (Prima's own sidebar sections); else the catalogue's. */
  sections?: NavLayout<MenuItem>[];
  /** Find anything (idea 1, 12 Dec 2026): records matching the search, shown under the screens. close clears the box. */
  records?: (q: string, close: () => void) => ReactNode;
}) {
  const { lang } = useLang();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const listId = useId();
  const long = searchItems.length > SHORT;
  const sections = useMemo(() => given ?? layoutNav(items), [given, items]);
  const here = given ? given.find((s) => s.groups.some((g) => g.items.some((i) => i.view === current)))?.id : whereIs(current)?.section.id;
  // P129: which section a search result sits in, as this menu shows it.
  const sectionTitle = useMemo(
    () => new Map(sections.flatMap((s) => s.groups.flatMap((g) => g.items.map((i) => [i.view, s.title] as const)))),
    [sections],
  );

  const [open, setOpen] = useState<Record<string, boolean>>(() => sectionState(userId));
  const isOpen = (id: string) => open[id] ?? (items.length <= ALL_OPEN || id === 'home' || id === 'main' || id === here || id === 'more');
  const toggle = (id: string) => {
    const was = isOpen(id);
    // From the latest state, so quick clicks on several sections all count.
    setOpen((o) => {
      const next = { ...o, [id]: !(o[id] ?? was) };
      saveSectionState(userId, next);
      return next;
    });
  };
  // The open screen's section is always opened when that screen opens.
  useEffect(() => {
    if (!here) return;
    setOpen((o) => {
      if (o[here] !== false) return o;
      const next = { ...o, [here]: true };
      saveSectionState(userId, next);
      return next;
    });
  }, [here, userId]);

  // Keep the open screen in view (a long menu scrolls).
  useEffect(() => {
    if (query) return;
    const el = root.current?.querySelector<HTMLElement>('[aria-current="page"]');
    if (el && el.offsetParent !== null) el.scrollIntoView({ block: 'nearest' });
  }, [current, query, open]);

  // Upstream 12 Dec 2026 (lost features F2): also everyday words, workflow names and the screens' other words.
  const hits = useMemo(() => {
    if (!query.trim()) return [];
    const found = searchNav(searchItems, query).map((h) => h.item);
    const w = fold(query.trim());
    const more = searchItems.filter((n) => !found.includes(n) && navMatches(n, w, lang));
    return [...found, ...more];
  }, [searchItems, query, lang]);
  useEffect(() => setActive(0), [query]);

  useEffect(() => {
    if (focusSearch) input.current?.focus();
  }, [focusSearch]);

  // `/` or Ctrl+K: the side menu's search, or (on a phone, where it is hidden) the More sheet's.
  useEffect(() => {
    if (variant !== 'rail' || !long) return;
    const onKey = (e: KeyboardEvent) => {
      if (!isMenuHotkey(e)) return;
      const box = input.current;
      e.preventDefault();
      if (box && box.offsetParent !== null) {
        box.focus();
        box.select();
      } else onHotkeyHidden?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [variant, long, onHotkeyHidden]);

  const pick = (view: ViewName) => {
    setQuery('');
    onOpen(view);
  };

  const onKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' && hits.length) {
      e.preventDefault();
      setActive((a) => (a + 1) % hits.length);
    } else if (e.key === 'ArrowUp' && hits.length) {
      e.preventDefault();
      setActive((a) => (a - 1 + hits.length) % hits.length);
    } else if (e.key === 'Enter' && hits[active]) {
      e.preventDefault();
      pick(hits[active].view);
      input.current?.blur();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (query) setQuery('');
      else input.current?.blur();
    }
  };

  // Keep the chosen search result in view while moving with the arrows.
  useEffect(() => {
    root.current?.querySelector<HTMLElement>('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const button = (n: MenuItem) => (
    <button
      key={n.view}
      type="button"
      data-nav-view={n.view}
      className={variant === 'sheet' ? 'sheet-item' : undefined}
      aria-current={current === n.view ? 'page' : undefined}
      onClick={() => pick(n.view)}
    >
      <ViewIcon view={n.view} fallback={n.icon} />
      {n.label}
    </button>
  );

  return (
    <div className={`navm navm-${variant}`} ref={root}>
      {long && (
        <div className="navm-search">
          <MagnifyingGlassIcon size={16} aria-hidden="true" className="navm-search-icon" />
          <input
            ref={input}
            type="text"
            inputMode="search"
            enterKeyHint="go"
            autoComplete="off"
            spellCheck={false}
            className="input"
            placeholder={records ? 'Search the menu or a record' : 'Search the menu'}
            aria-label={records ? 'Search the menu or a record' : 'Search the menu'}
            role="combobox"
            aria-expanded={!!query.trim()}
            aria-controls={listId}
            aria-activedescendant={hits[active] ? `${listId}-${hits[active].view}` : undefined}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKey}
          />
          {query ? (
            <button
              type="button"
              className="navm-clear"
              aria-label="Clear the search"
              onClick={() => (setQuery(''), input.current?.focus())}
            >
              <XIcon size={14} aria-hidden="true" />
            </button>
          ) : (
            variant === 'rail' && (
              <kbd className="navm-kbd" aria-hidden="true" title="Press / or Ctrl+K to search">
                /
              </kbd>
            )
          )}
        </div>
      )}
      {query.trim() ? (
        <div className="navm-results" id={listId} role="listbox" aria-label="Search results">
          {hits.length === 0 ? (
            <div className="navm-empty">
              <p>No screen in your menu matches this.</p>
              <p className="muted small">Try another word, such as pay, leave or site.</p>
            </div>
          ) : (
            hits.map((n, i) => {
              const where = whereIs(n.view);
              const inSection = given ? sectionTitle.get(n.view) : undefined;
              return (
                <button
                  key={n.view}
                  id={`${listId}-${n.view}`}
                  type="button"
                  role="option"
                  aria-selected={i === active}
                  data-active={i === active}
                  className={`navm-hit${variant === 'sheet' ? ' sheet-item' : ''}`}
                  aria-current={current === n.view ? 'page' : undefined}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pick(n.view)}
                >
                  <ViewIcon view={n.view} fallback={n.icon} />
                  <span className="navm-hit-text">
                    <Marked text={n.label} query={query} />
                    {given
                      ? inSection && (
                          <span className="navm-hit-where" data-no-translate>
                            {tr(inSection, lang)}
                          </span>
                        )
                      : where && (
                          <span className="navm-hit-where" data-no-translate>
                            {tr(where.section.title, lang)} · {tr(where.group.title, lang)}
                          </span>
                        )}
                  </span>
                </button>
              );
            })
          )}
          {/* Find anything (upstream idea 1, 12 Dec 2026): records matching the search, under the screens. */}
          {records?.(query, () => setQuery(''))}
        </div>
      ) : layout === 'groups' ? (
        <>
          {sections.map((sec) =>
            sec.groups.map((g) => (
              <div className="nav-section navm-group navm-flat" key={`${sec.id}-${g.title || 'all'}`}>
                {(sec.groups.length > 1 || sections.length > 1) && g.title && <div className="navm-group-title">{g.title}</div>}
                {g.items.map(button)}
              </div>
            )),
          )}
          {after}
        </>
      ) : items.length <= SHORT ? (
        <div className="nav-section">{items.map(button)}</div>
      ) : (
        sections.map((sec) => {
          const opened = isOpen(sec.id);
          const bodyId = `${listId}-${sec.id}`;
          const showGroups = sec.count > 6 && sec.groups.length > 1;
          return (
            <div className="nav-section navm-section" key={sec.id} data-open={opened}>
              <button type="button" className="navm-head" aria-expanded={opened} aria-controls={bodyId} onClick={() => toggle(sec.id)}>
                <span className="navm-head-title">{sec.title}</span>
                <span className="navm-count" aria-hidden="true">
                  {sec.count}
                </span>
                <CaretDownIcon size={12} weight="bold" aria-hidden="true" className="navm-caret" />
              </button>
              {opened && (
                <div className="navm-body" id={bodyId}>
                  {sec.groups.map((g) => (
                    <div className="navm-group" key={g.title || 'all'}>
                      {showGroups && g.title && <div className="navm-group-title">{g.title}</div>}
                      {g.items.map(button)}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}
