import { Children, useEffect, useState, type CSSProperties, type ReactNode } from 'react';

/**
 * A row of number tiles that shows only the first few (Fauzan, 28 Nov 2026: "Minimalist it", "Make it more apple style").
 * A phone shows 4 tiles and a desktop 6; the rest wait behind "Show N more" so the page opens calm. The order is the
 * screen's own, so the tiles a screen puts first are the ones always seen. Nothing is removed: one tap shows all.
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

export function Kpis({ children, style, ...rest }: { children?: ReactNode; style?: CSSProperties; [k: string]: unknown }) {
  const items = Children.toArray(children);
  const limit = usePhone() ? 4 : 6;
  const [open, setOpen] = useState(false);
  // Folding away a single tile saves nothing; fold only when two or more would wait.
  const foldable = items.length > limit + 1;
  const shown = foldable && !open ? items.slice(0, limit) : items;
  return (
    <>
      <div className="kpis" style={style} {...rest}>
        {shown}
      </div>
      {foldable && (
        <button type="button" className="kpis-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Show fewer' : `Show ${items.length - limit} more`}
        </button>
      )}
    </>
  );
}
