/**
 * P194 (Fitri, 14 Dec 2026: "for the permission settings ... instead of check boxes, use searchable select like select2
 * and then we just search and select and can remove it"): one searchable multi-pick for the whole app.
 *
 *   <MultiPick label="Screens" value={ids} onChange={setIds} options={[{ value, label, group?, hint?, locked?, disabled? }]} />
 *
 * - What is chosen shows as tags in the field, each with its own remove (x); locked tags stay (for example the screens
 *   everyone keeps). Backspace in an empty search box removes the last tag.
 * - Typing filters the list (any part of the name or hint, English or Malay, accents ignored, the same matcher as the
 *   single pick-list). The list stays open while picking several; chosen rows show a tick and pick again to remove.
 * - Option groups keep their headings, each with "Add all" / "Remove all" for what the search shows.
 * - Keyboard: arrows, Enter (add or remove), Esc (close), Home/End. ARIA combobox + multi-select listbox.
 * - On a phone (640px or narrower) the list opens as a bottom sheet with a big search box and big rows, and a Done
 *   button. It is drawn on top of the page (a portal), so it works inside drawers and dialogs.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CheckIcon, MagnifyingGlassIcon, PlusIcon, XIcon, LockSimpleIcon } from '@phosphor-icons/react';
import { tr, useLang } from './i18n';
import { matches } from './SearchSelect';
import { useBackClose } from './back-close';
import './styles/kit-controls.css';
import './styles/multipick.css';

export type PickOption = {
  value: string;
  label: string;
  group?: string;
  /** A second line in the list (and the tag's tooltip). */
  hint?: string;
  /** Shown chosen and cannot be removed (for example: everyone keeps it). */
  locked?: boolean;
  /** Shown, cannot be added (the reason goes in hint). */
  disabled?: boolean;
};

const PHONE = '(max-width: 640px)';

/** A hint made of parts joined by " · " is translated part by part (each part has its own Malay row). */
const trHint = (hint: string, lang: Parameters<typeof tr>[1]) =>
  hint
    .split(' · ')
    .map((x) => tr(x, lang))
    .join(' · ');

export function MultiPick({
  value,
  onChange,
  options,
  label,
  placeholder = 'Search and add…',
  disabled,
  empty = 'Nothing chosen yet.',
  groupTags,
  id: givenId,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  options: PickOption[];
  /** The field's name for screen readers (shown by the caller's own <label> or heading). */
  label: string;
  placeholder?: string;
  disabled?: boolean;
  /** Shown in the field when nothing is chosen. */
  empty?: ReactNode;
  /** Group the tags under their option group's name (long lists such as screens by app). */
  groupTags?: boolean;
  id?: string;
}) {
  const { lang } = useLang();
  const autoId = useId();
  const id = givenId ?? autoId;
  const listId = `${id}-list`;
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(PHONE).matches);
  const field = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const sheetInput = useRef<HTMLInputElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<CSSProperties>({});

  const chosen = useMemo(() => new Set(value), [value]);
  const byValue = useMemo(() => new Map(options.map((o) => [o.value, o])), [options]);
  const locked = useMemo(() => options.filter((o) => o.locked).map((o) => o.value), [options]);
  const tags = useMemo(() => {
    const all = [...new Set([...locked, ...value])];
    return all.map((v) => byValue.get(v) ?? { value: v, label: v });
  }, [value, locked, byValue]);

  const shown = useMemo(() => {
    const needle = q.trim();
    return options.filter((o) => !needle || matches({ value: o.value, label: `${o.label} ${o.hint ?? ''} ${o.group ?? ''}` }, needle, lang));
  }, [options, q, lang]);
  const groups = useMemo(() => {
    const out: { name: string; rows: PickOption[] }[] = [];
    for (const o of shown) {
      const g = o.group ?? '';
      const last = out[out.length - 1];
      if (last && last.name === g) last.rows.push(o);
      else {
        const found = out.find((x) => x.name === g);
        if (found) found.rows.push(o);
        else out.push({ name: g, rows: [o] });
      }
    }
    return out;
  }, [shown]);
  const flat = useMemo(() => groups.flatMap((g) => g.rows), [groups]);

  const isOn = (o: PickOption) => !!o.locked || chosen.has(o.value);
  const toggle = (o: PickOption) => {
    if (disabled || o.locked || (o.disabled && !chosen.has(o.value))) return;
    onChange(chosen.has(o.value) ? value.filter((v) => v !== o.value) : [...value, o.value]);
  };
  const remove = (v: string) => {
    if (disabled || byValue.get(v)?.locked) return;
    onChange(value.filter((x) => x !== v));
  };
  const setGroup = (rows: PickOption[], on: boolean) => {
    if (disabled) return;
    const can = rows.filter((o) => !o.locked && (on ? !o.disabled : true)).map((o) => o.value);
    if (on) onChange([...new Set([...value, ...can])]);
    else onChange(value.filter((v) => !can.includes(v)));
  };

  // Phone or computer, followed as the window changes.
  useEffect(() => {
    const mq = window.matchMedia?.(PHONE);
    if (!mq) return;
    const on = () => setPhone(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);

  // The list under (or above) the field on a computer.
  useLayoutEffect(() => {
    if (!open || phone || !field.current) return;
    const place = () => {
      const r = field.current!.getBoundingClientRect();
      const below = window.innerHeight - r.bottom;
      const up = below < 300 && r.top > below;
      const maxH = Math.max(180, Math.min(380, (up ? r.top : below) - 16));
      setPos({
        position: 'fixed',
        left: Math.max(8, Math.min(r.left, window.innerWidth - Math.max(r.width, 280) - 8)),
        width: Math.max(r.width, 280),
        maxHeight: maxH,
        ...(up ? { bottom: window.innerHeight - r.top + 6 } : { top: r.bottom + 6 }),
      });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, phone, value.length]);

  // A click outside the field and the list closes it (computer).
  useEffect(() => {
    if (!open || phone) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (field.current?.contains(t) || pop.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open, phone]);

  useEffect(() => setActive(0), [q, open]);
  useEffect(() => {
    if (open && phone) setTimeout(() => sheetInput.current?.focus(), 30);
  }, [open, phone]);
  useEffect(() => {
    if (!open) return;
    const el = pop.current?.querySelector<HTMLElement>(`[data-i="${active}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);
  // The phone's Back closes the sheet.
  useBackClose(open && phone, () => setOpen(false));

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) setOpen(true);
      else setActive((a) => Math.min(flat.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Home' && open) {
      e.preventDefault();
      setActive(0);
    } else if (e.key === 'End' && open) {
      e.preventDefault();
      setActive(flat.length - 1);
    } else if (e.key === 'Enter') {
      if (!open) return;
      e.preventDefault();
      const o = flat[active];
      if (o) toggle(o);
    } else if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      } else if (q) setQ('');
    } else if (e.key === 'Backspace' && !q && value.length) {
      const last = [...value].reverse().find((v) => !byValue.get(v)?.locked);
      if (last) remove(last);
    }
  };

  const optionRow = (o: PickOption) => {
    const i = flat.indexOf(o);
    const on = isOn(o);
    return (
      <div
        key={o.value}
        id={`${id}-o-${i}`}
        data-i={i}
        role="option"
        aria-selected={on}
        aria-disabled={o.locked || (o.disabled && !on) || undefined}
        className="mpk-opt"
        data-active={i === active || undefined}
        onMouseEnter={() => setActive(i)}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => toggle(o)}
      >
        <span className="mpk-check" aria-hidden="true">
          {o.locked ? <LockSimpleIcon size={13} /> : on ? <CheckIcon size={14} weight="bold" /> : null}
        </span>
        <span className="mpk-opt-text">
          <span>{tr(o.label, lang)}</span>
          {o.hint && <small>{trHint(o.hint, lang)}</small>}
        </span>
      </div>
    );
  };

  const list = (
    <div className="mpk-list" id={listId} role="listbox" aria-multiselectable="true" aria-label={label}>
      {!flat.length && <p className="mpk-none">{q ? 'No match. Try another word.' : 'Nothing to choose.'}</p>}
      {groups.map((g) => {
        const addable = g.rows.filter((o) => !o.locked && !o.disabled && !chosen.has(o.value)).length;
        const removable = g.rows.filter((o) => !o.locked && chosen.has(o.value)).length;
        return (
          <div key={g.name || '-'} role="group" aria-label={g.name || label}>
            {g.name && (
              <div className="mpk-group">
                <span>{tr(g.name, lang)}</span>
                {!disabled && (
                  <span className="mpk-group-acts">
                    {addable > 0 && (
                      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => setGroup(g.rows, true)}>
                        Add all
                      </button>
                    )}
                    {removable > 0 && (
                      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => setGroup(g.rows, false)}>
                        Remove all
                      </button>
                    )}
                  </span>
                )}
              </div>
            )}
            {g.rows.map(optionRow)}
          </div>
        );
      })}
    </div>
  );

  const tag = (t: { value: string; label: string; hint?: string; locked?: boolean }) => (
    <span key={t.value} className="mpk-tag" data-locked={t.locked || undefined} title={t.hint ? trHint(t.hint, lang) : undefined}>
      {t.locked && <LockSimpleIcon size={11} aria-hidden="true" />}
      <span className="mpk-tag-text">{tr(t.label, lang)}</span>
      {!t.locked && !disabled && (
        <button
          type="button"
          className="mpk-tag-x"
          aria-label={`Remove ${t.label}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            e.stopPropagation();
            remove(t.value);
          }}
        >
          <XIcon size={11} weight="bold" />
        </button>
      )}
    </span>
  );

  const tagGroups = useMemo(() => {
    if (!groupTags) return null;
    const m = new Map<string, typeof tags>();
    for (const t of tags) {
      const g = (t as PickOption).group ?? '';
      m.set(g, [...(m.get(g) ?? []), t]);
    }
    return [...m.entries()];
  }, [tags, groupTags]);

  const removable = value.filter((v) => !byValue.get(v)?.locked).length;

  return (
    <div className="mpk" data-disabled={disabled || undefined}>
      <div
        ref={field}
        className="mpk-field"
        data-open={open || undefined}
        onClick={() => {
          if (disabled) return;
          setOpen(true);
          if (!phone) input.current?.focus();
        }}
      >
        {tags.length === 0 && !open && <span className="mpk-empty">{empty}</span>}
        {tagGroups
          ? tagGroups.map(([g, ts]) => (
              <div key={g || '-'} className="mpk-tag-group">
                {g && <span className="mpk-tag-group-name">{tr(g, lang)}</span>}
                <span className="mpk-tags">{ts.map(tag)}</span>
              </div>
            ))
          : tags.map(tag)}
        {!disabled && (
          <span className="mpk-add">
            <PlusIcon size={13} aria-hidden="true" />
            <input
              ref={input}
              id={id}
              type="text"
              role="combobox"
              aria-expanded={open}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-label={label}
              aria-activedescendant={open && flat[active] ? `${id}-o-${active}` : undefined}
              placeholder={tags.length ? 'Add…' : placeholder}
              value={phone ? '' : q}
              readOnly={phone}
              onChange={(e) => {
                setQ(e.target.value);
                setOpen(true);
              }}
              onFocus={() => !phone && setOpen(true)}
              onKeyDown={onKey}
            />
          </span>
        )}
      </div>
      {!disabled && removable > 1 && (
        <div className="mpk-foot">
          <span className="muted small">{`${tags.length} chosen`}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange(value.filter((v) => byValue.get(v)?.locked))}>
            Remove all
          </button>
        </div>
      )}
      {open &&
        createPortal(
          phone ? (
            <div className="mpk-layer" data-sheet>
              <div className="mpk-scrim" onClick={() => setOpen(false)} />
              <div ref={pop} className="mpk-sheet" role="dialog" aria-label={label}>
                <div className="mpk-sheet-head">
                  <strong>{label}</strong>
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => setOpen(false)}>
                    Done
                  </button>
                </div>
                <label className="mpk-search">
                  <MagnifyingGlassIcon size={18} aria-hidden="true" />
                  <input
                    ref={sheetInput}
                    type="text"
                    role="combobox"
                    aria-expanded="true"
                    aria-controls={listId}
                    aria-label={`Search ${label}`}
                    placeholder="Search…"
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    onKeyDown={onKey}
                  />
                </label>
                <div className="mpk-sheet-count small muted">{`${tags.length} chosen`}</div>
                {list}
              </div>
            </div>
          ) : (
            <div ref={pop} className="mpk-pop" style={pos}>
              {list}
            </div>
          ),
          document.body,
        )}
    </div>
  );
}
