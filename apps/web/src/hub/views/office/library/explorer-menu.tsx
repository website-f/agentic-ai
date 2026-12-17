/**
 * P154: the explorer's menus, as the office's right-click and "…" menus (radix ContextMenu / DropdownMenu there): one
 * list of actions shown at the pointer (right-click), under a button ("…"), or as a sheet from the bottom on a touch
 * screen. Arrow keys, Home/End, Enter and Escape work; a click outside, scrolling or resizing closes it.
 */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as RKeyboardEvent, type ReactNode } from 'react';
import { DotsThreeIcon } from '@phosphor-icons/react';

export interface Act {
  id: string;
  label: string;
  icon: ReactNode;
  run?: () => void;
  /** A link to download (the office's cookie goes with it). */
  href?: string;
  danger?: boolean;
  disabled?: boolean;
  /** The keyboard shortcut, shown at the right. */
  keys?: string;
  /** A line above it. */
  sep?: boolean;
}

export interface MenuAt {
  x: number;
  y: number;
  /** Open upwards/leftwards from a button's corner. */
  anchor?: DOMRect;
}

const coarse = () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches && window.innerWidth < 700;

export function ActionMenu({ at, acts, label, onClose, title }: { at: MenuAt; acts: Act[]; label: string; onClose: () => void; title?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const sheet = coarse();
  const close = useRef(onClose);
  close.current = onClose;

  useLayoutEffect(() => {
    if (sheet) return;
    const el = box.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = at.anchor ? at.anchor.right - w : at.x;
    let top = at.anchor ? at.anchor.bottom + 4 : at.y;
    if (left + w > vw - 8) left = vw - 8 - w;
    if (left < 8) left = 8;
    if (top + h > vh - 8) top = at.anchor ? Math.max(8, at.anchor.top - h - 4) : Math.max(8, vh - 8 - h);
    setPos({ left, top });
  }, [at, sheet]);

  useEffect(() => {
    const first = box.current?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])');
    first?.focus({ preventScroll: true });
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) close.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close.current();
      }
    };
    const onAway = () => close.current();
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onAway);
    if (!sheet) window.addEventListener('wheel', onAway, { passive: true });
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onAway);
      window.removeEventListener('wheel', onAway);
    };
  }, [sheet]);

  const move = (e: RKeyboardEvent) => {
    const items = Array.from(box.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])') ?? []);
    if (!items.length) return;
    const i = items.indexOf(document.activeElement as HTMLElement);
    let j = -1;
    if (e.key === 'ArrowDown') j = (i + 1) % items.length;
    else if (e.key === 'ArrowUp') j = (i - 1 + items.length) % items.length;
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = items.length - 1;
    else if (e.key === 'Tab') {
      e.preventDefault();
      close.current();
      return;
    }
    if (j >= 0) {
      e.preventDefault();
      items[j]!.focus();
    }
  };

  const rows = acts.map((a, i) => (
    <div key={a.id} className="libx-menu-item-wrap">
      {a.sep && i > 0 ? <div className="libx-menu-sep" role="separator" /> : null}
      {a.href && !a.disabled ? (
        <a role="menuitem" tabIndex={-1} className="libx-menu-item" href={a.href} download onClick={() => close.current()}>
          <span className="libx-menu-icon">{a.icon}</span>
          <span className="libx-menu-label">{a.label}</span>
          {a.keys ? <span className="libx-menu-keys">{a.keys}</span> : null}
        </a>
      ) : (
        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          className="libx-menu-item"
          data-danger={a.danger || undefined}
          aria-disabled={a.disabled || undefined}
          disabled={a.disabled}
          onClick={() => {
            close.current();
            a.run?.();
          }}
        >
          <span className="libx-menu-icon">{a.icon}</span>
          <span className="libx-menu-label">{a.label}</span>
          {a.keys ? <span className="libx-menu-keys">{a.keys}</span> : null}
        </button>
      )}
    </div>
  ));

  if (sheet) {
    return (
      <>
        <div className="scrim libx-menu-scrim" onClick={() => close.current()} />
        <div ref={box} className="libx-menu libx-menu-sheet" role="menu" aria-label={label} onKeyDown={move} onContextMenu={(e) => e.preventDefault()}>
          {title ? <div className="libx-menu-title">{title}</div> : null}
          {rows}
        </div>
      </>
    );
  }
  return (
    <div
      ref={box}
      className="libx-menu"
      role="menu"
      aria-label={label}
      style={pos ? { left: pos.left, top: pos.top } : { left: at.x, top: at.y, visibility: 'hidden' }}
      onKeyDown={move}
      onContextMenu={(e) => e.preventDefault()}
    >
      {rows}
    </div>
  );
}

/** The "…" button that opens the same actions as a right-click. */
export function MoreButton({ label, onOpen, className }: { label: string; onOpen: (at: MenuAt) => void; className?: string }) {
  return (
    <button
      type="button"
      className={`libx-more ${className ?? ''}`}
      aria-label={label}
      aria-haspopup="menu"
      tabIndex={-1}
      onClick={(e) => {
        e.stopPropagation();
        const r = e.currentTarget.getBoundingClientRect();
        onOpen({ x: r.left, y: r.bottom, anchor: r });
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <DotsThreeIcon size={18} weight="bold" />
    </button>
  );
}
