/**
 * Agentic Office (P209, Fitri 19 Dec 2026): Staff posts look and names, display only.
 * "for goodwill just name it government and then foreign worker management just name it like that so the key is remove
 * the bracket same like we did before so the staff posts will be cleaner" and "enhance the staff posts UI (just enhance
 * the UI only, don't change the logic)".
 * Nothing here changes what Prima saves, sends or checks: post keys, labels sent to the server and every rule stay as
 * upstream. It only changes how names are shown and adds layout helpers. When upstream changes StaffPosts.tsx, copy
 * upstream and re-apply the lines marked "Agentic Office (P209)" there; this file and staff-posts-ux.css stay as they are.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { activateDrawer } from '../drawer-focus';
import { Drawer } from '../ui';
import './staff-posts-ux.css';

/** Whole names shown another way. */
const RENAME: Record<string, string> = {
  'Goodwill Empire (government operations)': 'Government',
  'Government (Goodwill Empire)': 'Government',
  'Goodwill Empire': 'Government',
};

/**
 * A post, unit or job title without its bracket: "Operations Manager (OM)" shows as "Operations Manager", Goodwill's
 * unit as "Government" and "FWM ..." as "Foreign Worker Management ...". A custom post's unit "Unit · Company" is
 * cleaned part by part. Only a bracket at the end is taken off, so a company name such as "Xing Securitas (M) Sdn Bhd"
 * is never touched.
 */
export function clean(text: string | null | undefined): string {
  if (!text) return text ?? '';
  return text
    .split(' · ')
    .map((part) => {
      const t = part.trim();
      if (RENAME[t]) return RENAME[t];
      let out = t.replace(/^FWM\b/, 'Foreign Worker Management');
      for (let i = 0; i < 2; i++) out = out.replace(/\s*\([^()]*\)\s*$/, '');
      return out || t;
    })
    .join(' · ');
}

/**
 * "Name · Post · Job title" (no brackets). A part that says the same as one before it is left out, so "Operations
 * Manager · Operations Manager (OM)" shows once.
 */
export function personLine(name: string, title?: string | null, post?: string | null): string {
  const parts: string[] = [];
  for (const part of [name, clean(post), clean(title)]) {
    if (part && !parts.some((x) => x.toLowerCase() === part.toLowerCase())) parts.push(part);
  }
  return parts.join(' · ');
}

/** Initials for the small round badge before a person's name. */
function initials(name: string): string {
  const words = name
    .replace(/\b(bin|binti|bt|bte|a\/l|a\/p)\b\.?/gi, ' ')
    .split(/\s+/)
    .filter((w) => /[A-Za-z]/.test(w));
  return ((words[0]?.[0] ?? '') + (words[1]?.[0] ?? '')).toUpperCase() || '?';
}

/** A person as a small badge: initials, name and (muted) job title. */
export function Person({ name, title, children }: { name: string; title?: string | null; children?: ReactNode }) {
  const t = clean(title);
  return (
    <div className="sp-person">
      <span className="sp-avatar" aria-hidden="true">
        {initials(name)}
      </span>
      <span className="sp-person-text">
        <span className="sp-person-name">{name}</span>
        {t && <span className="sp-person-title">{t}</span>}
        {children}
      </span>
    </div>
  );
}

/**
 * P212 (Fitri, 22 Dec 2026: "when click show offcanvas wide width to see all details" and "do a button at the top then
 * opens a modal nicely"): the wide side panel for one post, and a centred window for a form.
 */
export function WidePanel(props: { title: ReactNode; sub?: ReactNode; onClose: () => void; children: ReactNode }) {
  return (
    <div className="sp-wide">
      <Drawer {...props} />
    </div>
  );
}

export function Modal({ title, onClose, children }: { title: ReactNode; onClose: () => void; children: ReactNode }) {
  const id = useId();
  const box = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  // A click outside closes it only while nothing was filled in, so a half-done form is not lost by a slip.
  const touched = useRef(false);
  useEffect(() => (box.current ? activateDrawer(box.current, () => close.current()) : undefined), []);
  return (
    <div className="sp-modal-wrap" onMouseDown={(e) => e.target === e.currentTarget && !touched.current && onClose()}>
      <section
        ref={box}
        className="sp-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        tabIndex={-1}
        onChangeCapture={() => (touched.current = true)}
      >
        <div className="drawer-head">
          <h2 id={id}>{title}</h2>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Close
          </button>
        </div>
        <div className="sp-modal-body">{children}</div>
      </section>
    </div>
  );
}

/** A form that stays folded behind its own button until it is wanted. */
export function Fold({ label, primary, children }: { label: string; primary?: boolean; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="sp-fold" data-open={open || undefined}>
      <button
        type="button"
        className={`btn btn-sm${primary && !open ? ' btn-primary' : ''}`}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? 'Cancel' : label}
      </button>
      {open && children(() => setOpen(false))}
    </div>
  );
}

export type SectionLink = { id: string; label: string };

/**
 * A bar of the screen's parts that stays at the top while scrolling: one tap goes to a part. Parts this person cannot
 * see are not offered (the bar shows only parts that are on the screen).
 */
export function SectionNav({ items }: { items: SectionLink[] }) {
  const [shown, setShown] = useState<SectionLink[]>([]);
  const [active, setActive] = useState('');
  const key = items.map((i) => i.id).join('|');
  useEffect(() => {
    const find = () => setShown(items.filter((i) => document.getElementById(i.id)));
    find();
    const t = window.setTimeout(find, 300);
    return () => window.clearTimeout(t);
  }, [key]);
  useEffect(() => {
    if (!('IntersectionObserver' in window) || !shown.length) return;
    const seen = new Map<string, boolean>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) seen.set(e.target.id, e.isIntersecting);
        const first = shown.find((s) => seen.get(s.id));
        if (first) setActive(first.id);
      },
      { rootMargin: '-80px 0px -55% 0px' },
    );
    for (const s of shown) {
      const el = document.getElementById(s.id);
      if (el) io.observe(el);
    }
    return () => io.disconnect();
  }, [shown]);
  if (shown.length < 2) return null;
  return (
    <nav className="sp-nav" aria-label="Parts of this screen">
      {shown.map((s) => (
        <button
          key={s.id}
          type="button"
          aria-current={active === s.id ? 'true' : undefined}
          onClick={() => {
            setActive(s.id);
            document.getElementById(s.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}
        >
          {s.label}
        </button>
      ))}
    </nav>
  );
}
