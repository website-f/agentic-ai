/**
 * P71: the building blocks of Prima's redesigned screens (Agentic Office look). Screens keep their own data, rules and
 * actions; these only lay them out the same way everywhere:
 *   PageHead     title, one line of what the page is for, actions on the right
 *   Stats/Stat   the numbers that matter, as tiles (the old Kpi tiles render inside)
 *   Toolbar      search, filters and view switches above a list or table
 *   Card         a titled surface with optional actions and footer
 *   Avatar       a person's initials in a tinted square
 *   Steps        where a request or a pay run is in its process
 *   Empty        nothing to show, with what to do next
 *   Split        a list on the left, the chosen item on the right (stacks on phones)
 */
import { Children, isValidElement, useContext, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Ctx } from './App';
import { EmptyHow } from './empty-start';
import { Help } from './help';
import { NAV_INFO } from './nav-catalog';

/**
 * P177b: a ? given to a head as one of its children (or as a card's first child) sits beside the title, not on a row of
 * its own under everything else.
 */
function splitHelp(children: ReactNode, firstOnly = false): [ReactNode[], ReactNode[]] {
  const all = Children.toArray(children);
  const isHelp = (c: ReactNode) => isValidElement(c) && c.type === Help;
  if (firstOnly) return all.length > 1 && isHelp(all[0]) ? [[all[0]], all.slice(1)] : [[], all];
  return [all.filter(isHelp), all.filter((c) => !isHelp(c))];
}

export function PageHead({ title, sub, actions, children }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  const [helps, more] = splitHelp(children);
  // P177b ("let the user know what to do"): a head with no line of its own says what the screen is for, in the menu's
  // own words for that screen (nav-catalog.ts), so every screen opens with one plain line.
  const view = useContext(Ctx)?.route?.view;
  if (!sub && !more.length && view) sub = NAV_INFO[view]?.blurb;
  return (
    <header className="k-head">
      <div className="k-head-text">
        {helps.length ? (
          <div className="k-head-title">
            <h1>{title}</h1>
            {helps}
          </div>
        ) : (
          <h1>{title}</h1>
        )}
        {sub && <HeadSub sub={sub} />}
      </div>
      {actions && <div className="k-head-actions">{actions}</div>}
      {more.length > 0 && <div className="k-head-more">{more}</div>}
    </header>
  );
}

/** P152 (Fitri, 30 Nov 2026: "super mobile friendly"): on a phone a long page introduction shows three lines and a
 * More button, so the screen's own content starts on the first screen; a computer always shows all of it. */
function HeadSub({ sub }: { sub: ReactNode }) {
  const [open, setOpen] = useState(false);
  const long = typeof sub === 'string' && sub.length > 150;
  return (
    <>
      <p className="k-head-sub" data-fold={long && !open ? '' : undefined}>
        {sub}
      </p>
      {long && (
        <button type="button" className="k-head-more-btn" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? 'Less' : 'More'}
        </button>
      )}
    </>
  );
}

/**
 * P151b (Fauzan's f070747d, kpis.tsx, in the kit's one place): a phone shows 4 tiles and a computer 6; the rest wait
 * behind "Show N more" so a page opens calm. The screen's own order decides which are always seen, and nothing is
 * removed: one tap shows them all. Folding away a single tile saves nothing, so only two or more ever wait.
 * The button is the panel's last row, so the tiles stay one hairline panel (P130).
 */
const PHONE = '(max-width: 860px)';

function usePhone(): boolean {
  const q = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(PHONE) : null;
  const [phone, setPhone] = useState(() => !!q?.matches);
  useEffect(() => {
    if (!q) return;
    const on = () => setPhone(q.matches);
    q.addEventListener?.('change', on);
    return () => q.removeEventListener?.('change', on);
  }, [q]);
  return phone;
}

/** Tiles per line for a count, as P130's even split (7 -> 4 + 3, 9 -> 5 + 4); set here once a button joins the row. */
function perLine(count: number): number {
  if (count <= 3) return Math.max(count, 1);
  if (count === 4 || count === 7 || count === 8) return 4;
  if (count === 5 || count === 9 || count === 10) return 5;
  return 6;
}

export function Stats({ children }: { children: ReactNode }) {
  const items = Children.toArray(children);
  const limit = usePhone() ? 4 : 6;
  const [open, setOpen] = useState(false);
  const foldable = items.length > limit + 1;
  if (!foldable) return <div className="k-stats">{children}</div>;
  const shown = open ? items : items.slice(0, limit);
  return (
    <div className="k-stats" data-fold={open ? 'open' : 'folded'} style={{ '--per': perLine(shown.length) } as CSSProperties}>
      {shown}
      <button type="button" className="k-stats-more" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Show fewer' : `Show ${items.length - limit} more`}
      </button>
    </div>
  );
}

export function Stat({ label, value, note, tone, icon, onClick }: {
  label: ReactNode;
  value: ReactNode;
  note?: ReactNode;
  tone?: 'ok' | 'warn' | 'crit' | 'unknown' | 'info' | 'neutral';
  icon?: ReactNode;
  onClick?: () => void;
}) {
  const body = (
    <>
      <span className="k-stat-top">
        {icon && <span className="k-stat-icon" aria-hidden="true">{icon}</span>}
        <span className="k-stat-label">{label}</span>
      </span>
      {/* P80: a word in place of a number (Unknown, Not set) is set smaller so it never breaks inside the word. */}
      <span className="k-stat-value" data-text={isWord(value) || undefined} data-long={((typeof value === 'string' || typeof value === 'number') && String(value).length > 9) || undefined}>{value === 'UNKNOWN' ? 'Unknown' : value}</span>
      {note && <span className="k-stat-note">{note}</span>}
    </>
  );
  return onClick ? (
    <button type="button" className="k-stat" data-tone={tone} onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className="k-stat" data-tone={tone}>
      {body}
    </div>
  );
}

/** A value that is words, not a number or an amount. */
export function isWord(v: ReactNode): boolean {
  return typeof v === 'string' && !/\d/.test(v) && v.length > 3;
}

export function Toolbar({ children, end }: { children: ReactNode; end?: ReactNode }) {
  return (
    <div className="k-toolbar">
      <div className="k-toolbar-main">{children}</div>
      {end && <div className="k-toolbar-end">{end}</div>}
    </div>
  );
}

/** A search box with its icon; the screen keeps the value. */
export function Search({ value, onChange, placeholder = 'Search', label }: { value: string; onChange: (v: string) => void; placeholder?: string; label?: string }) {
  return (
    <label className="k-search">
      <svg viewBox="0 0 256 256" aria-hidden="true">
        <path d="M229.66 218.34l-50.07-50.06a88.11 88.11 0 10-11.31 11.31l50.06 50.07a8 8 0 0011.32-11.32zM40 112a72 72 0 1172 72 72.08 72.08 0 01-72-72z" fill="currentColor" />
      </svg>
      <input type="search" value={value} placeholder={placeholder} aria-label={label ?? placeholder} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

export function Card({ title, sub, actions, footer, children, flush, id }: {
  title?: ReactNode;
  sub?: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  /** No inner padding: a list or table runs edge to edge. */
  flush?: boolean;
  id?: string;
}) {
  const [helps, body] = title ? splitHelp(children, true) : [[], children];
  return (
    <section className="k-card" id={id}>
      {(title || actions) && (
        <div className="k-card-head">
          <div className="k-card-title">
            {title && (helps.length ? <div className="k-card-title-row"><h2>{title}</h2>{helps}</div> : <h2>{title}</h2>)}
            {sub && <p>{sub}</p>}
          </div>
          {actions && <div className="k-card-actions">{actions}</div>}
        </div>
      )}
      <div className={flush ? 'k-card-body k-flush' : 'k-card-body'}>{body}</div>
      {footer && <div className="k-card-foot">{footer}</div>}
    </section>
  );
}

const TINTS = 6;
/** A person's initials; the tint follows the name so it is the same everywhere. */
export function Avatar({ name, size = 36 }: { name: string; size?: number }) {
  const words = name.replace(/\(.*?\)/g, '').trim().split(/\s+/).filter((w) => !/^(bin|binti|a\/l|a\/p|b\.|bt\.)$/i.test(w));
  const initials = ((words[0]?.[0] ?? '') + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase() || '?';
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return (
    <span className="k-avatar" data-tint={h % TINTS} style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }} aria-hidden="true">
      {initials}
    </span>
  );
}

/** A person: avatar, name and one line under it. */
export function Person({ name, sub, size }: { name: string; sub?: ReactNode; size?: number }) {
  return (
    <span className="k-person">
      <Avatar name={name} size={size} />
      <span className="k-person-text">
        {/* P80: a long name or line is cut to fit; the full text shows on hover. */}
        <span className="k-person-name" title={name}>{name}</span>
        {sub && <span className="k-person-sub" title={typeof sub === 'string' ? sub : undefined}>{sub}</span>}
      </span>
    </span>
  );
}

export type StepState = 'done' | 'now' | 'todo' | 'stopped';
/** Where something is in its process: done steps ticked, the current one highlighted. */
export function Steps({ steps }: { steps: { label: ReactNode; state: StepState; note?: ReactNode }[] }) {
  return (
    <ol className="k-steps">
      {steps.map((s, i) => (
        <li key={i} className="k-step" data-state={s.state}>
          <span className="k-step-dot" aria-hidden="true">{s.state === 'done' ? '✓' : i + 1}</span>
          <span className="k-step-text">
            <span className="k-step-label">{s.label}</span>
            {s.note && <span className="k-step-note">{s.note}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** P180p: an empty "yet" that already says how, or waits for a module, a feed or the month (no Add/Upload offered). */
export const NOT_KEYED_IN = /installed|switched on|received|finished|scanned|\.\s+\S/i;

export function Empty({ title, children, action }: { title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="k-empty">
      <span className="k-empty-mark" aria-hidden="true" />
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {action}
      {/* P180p: a list that is empty "yet" says how its records get there and who adds them (empty-start.tsx); not one
          that already says so, or that waits for a module, a feed or the month to finish. */}
      {!children && !action && typeof title === 'string' && /\byet\b/i.test(title) && !NOT_KEYED_IN.test(title) && <EmptyHow />}
    </div>
  );
}

export function Split({ list, detail }: { list: ReactNode; detail: ReactNode }) {
  return (
    <div className="k-split">
      <div className="k-split-list">{list}</div>
      <div className="k-split-detail">{detail}</div>
    </div>
  );
}

/** Label: value pairs, two columns on a computer. */
export function Facts({ items }: { items: [ReactNode, ReactNode][] }) {
  return (
    <dl className="k-facts">
      {items.map(([k, v], i) => (
        <div key={i}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}
