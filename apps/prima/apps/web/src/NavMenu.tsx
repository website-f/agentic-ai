import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ViewName } from './App';
import { Icon } from './ui';
import { tr, useLang } from './i18n';
import { EVERYDAY_WORDS } from './nav-words';
import { WORKFLOW_WORDS } from './nav-workflow-words';

/**
 * Minimal menu (Fauzan, 29 Nov 2026: "the interface need grouping. To minimize as minimalist as possible"): the
 * person's main screens stay open; every other section is one closed line with its count, and opening one closes the
 * others. The section holding the open screen opens by itself. Search still finds any screen.
 *
 * Menu with a search box and section headings (whole-app review, 23 Nov 2026). Some people have 60 or more screens;
 * a flat list of that length was hard to scan on the desktop rail and on the phone's More sheet. Their own first screens
 * stay on top as "Main screens"; the rest fall under plain sections; typing a few letters (English or Malay) finds a
 * screen and Enter opens the first match. Who sees which screen is unchanged: the list it gets is already filtered.
 */
export type NavItem = { view: ViewName; label: string; icon: string };

const SECTIONS: { id: string; label: string; views: ViewName[] }[] = [
  { id: 'me', label: 'My work', views: ['mine', 'clock', 'work', 'claims', 'memos', 'meetings', 'handovers'] },
  {
    id: 'ops',
    label: 'Operations',
    views: [
      'home',
      'overview',
      'company',
      'office',
      'sites',
      'roster',
      'guardroster',
      'area',
      'duty',
      'cleaning',
      'sitestock',
      'people',
      'attendance',
      'cases',
      'ops',
      'surveys',
      'clients',
      'contracts',
      'requests',
      'branches',
      'branchwork',
      'fleet',
      'ja',
      'jaswitch',
      'sitehours',
      'salarycalc',
      'quality',
      'device',
      'arms',
      'cms',
      'cmsready',
    ],
  },
  {
    id: 'people',
    label: 'People and HR',
    views: [
      'hr',
      'staffclock',
      'socso',
      'fwm',
      'fwcost',
      'fwstat',
      'hostels',
      'staff-directory',
      'orgchart',
      'posts',
      'postings',
      'training',
      'hr-it-intake',
      'staffpay',
      'guardpay',
      'advances',
      'arrivalcash',
      'loans',
      'statutory',
      'payformulas',
    ],
  },
  { id: 'money', label: 'Money and buying', views: ['finance', 'payreq', 'credit', 'purchasing', 'items', 'assets'] },
  {
    id: 'company',
    label: 'Company and governance',
    views: [
      'compliance',
      'selfaudit',
      'rba',
      'commercial',
      'marketing',
      'doa',
      'corporate',
      'renewals',
      'governance',
      'registers',
      'insurance',
      'pdpa',
      'grc',
      'act',
      'integrity',
      'audit',
      'reports',
    ],
  },
  {
    id: 'tools',
    label: 'IT and tools',
    views: [
      'it',
      'it-metrics',
      'work-kpi',
      'it-procurement',
      'accounts',
      'shared-logins',
      'connections',
      'continuity',
      'websites',
      'archive',
      'data-cleanup',
      'assistant',
      'it-extraction',
    ],
  },
];

export function sectionOf(view: ViewName): string {
  return SECTIONS.find((s) => s.views.includes(view))?.id ?? 'tools';
}

/** Groups a filtered menu: the person's first screens, then the sections in a fixed order, each keeping menu order. */
export function groupMenu(items: NavItem[], mainCount: number): { id: string; label: string; items: NavItem[] }[] {
  const main = items.slice(0, mainCount);
  const rest = items.slice(mainCount);
  const out: { id: string; label: string; items: NavItem[] }[] = [];
  if (main.length) out.push({ id: 'main', label: 'Main screens', items: main });
  for (const s of SECTIONS) {
    const its = rest.filter((n) => sectionOf(n.view) === s.id);
    if (its.length) out.push({ id: s.id, label: s.label, items: its });
  }
  return out;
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
export function navMatches(n: NavItem, w: string, lang: Parameters<typeof tr>[1]): boolean {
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

export function NavMenu({
  items,
  mainCount,
  current,
  onPick,
  variant,
  records,
}: {
  items: NavItem[];
  /** How many items at the top are the person's own first screens. */
  mainCount: number;
  current: ViewName;
  onPick: (v: ViewName) => void;
  variant: 'rail' | 'sheet';
  /** Find anything (idea 1, 12 Dec 2026): records matching the search, shown under the screens. close clears the box. */
  records?: (q: string, close: () => void) => ReactNode;
}) {
  const { lang } = useLang();
  const [q, setQ] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const searchable = items.length > 10;
  const grouped = items.length > 12;
  const found = useMemo(() => {
    const w = fold(q.trim());
    if (!w) return null;
    return items.filter((n) => navMatches(n, w, lang));
  }, [q, items, lang]);
  const pick = (v: ViewName) => {
    setQ('');
    onPick(v);
  };
  const btn = (n: NavItem) => (
    <button
      key={n.view}
      data-nav-view={n.view}
      className={variant === 'sheet' ? 'sheet-item' : undefined}
      aria-current={current === n.view ? 'page' : undefined}
      onClick={() => pick(n.view)}
    >
      <Icon name={n.icon} />
      {n.label}
    </button>
  );
  const groups = useMemo(() => (grouped ? groupMenu(items, mainCount) : []), [grouped, items, mainCount]);
  const home = groups.find((g) => g.id !== 'main' && g.items.some((n) => n.view === current))?.id ?? null;
  // null: follow the open screen; '' : the person closed every section.
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => setOpen(null), [current]);
  const shown = open ?? home;
  return (
    <>
      {searchable && (
        <div className={variant === 'sheet' ? 'nav-search nav-search-sheet' : 'nav-search'}>
          <input
            ref={input}
            type="search"
            className="input"
            placeholder={records ? 'Find a screen or record' : 'Find a screen'}
            aria-label={records ? 'Find a screen or record' : 'Find a screen'}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && found && found[0]) pick(found[0].view);
              if (e.key === 'Escape') setQ('');
            }}
          />
        </div>
      )}
      {found ? (
        <>
          {found.length ? found.map(btn) : <p className="muted small nav-empty">No screen matches. Try another word.</p>}
          {records?.(q, () => setQ(''))}
        </>
      ) : grouped ? (
        groups.map((g) =>
          g.id === 'main' ? (
            <div key={g.id} className="nav-group" role="group" aria-label={g.label}>
              {g.items.map(btn)}
            </div>
          ) : (
            <div key={g.id} className="nav-group" role="group" aria-label={g.label}>
              <button
                type="button"
                className={`nav-section${variant === 'sheet' ? ' sheet-item' : ''}`}
                data-nav-section={g.id}
                aria-expanded={shown === g.id}
                onClick={() => setOpen(shown === g.id ? '' : g.id)}
              >
                <span>{tr(g.label, lang)}</span>
                <span className="nav-count">{g.items.length}</span>
                <span className="nav-chevron" aria-hidden="true">
                  {shown === g.id ? '−' : '+'}
                </span>
              </button>
              {shown === g.id && <div className="nav-section-items">{g.items.map(btn)}</div>}
            </div>
          ),
        )
      ) : (
        items.map(btn)
      )}
    </>
  );
}
