import { Children, isValidElement, useEffect, useState, type CSSProperties, type ReactNode } from 'react';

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

/**
 * Button research change 10 (Fauzan, 5 Dec 2026): a tile that reads 0 and is not a warning says nothing the person must
 * act on. Two or more of them fold into one green "All clear" line naming them; a tap shows them again. UNKNOWN never
 * folds (unknown is not green).
 */
function isCalmZero(c: unknown): string | null {
  if (!isValidElement(c)) return null;
  const p = c.props as { label?: unknown; value?: unknown; tone?: unknown };
  if (typeof p.label !== 'string') return null;
  if (!(p.value === 0 || p.value === '0')) return null;
  if (p.tone === 'crit' || p.tone === 'warn' || p.tone === 'unknown') return null;
  return p.label;
}

export function Kpis({ children, style, ...rest }: { children?: ReactNode; style?: CSSProperties; [k: string]: unknown }) {
  const all = Children.toArray(children);
  const limit = usePhone() ? 4 : 6;
  const [open, setOpen] = useState(false);
  const [showCalm, setShowCalm] = useState(false);
  const calm = all.map(isCalmZero);
  const calmNames = calm.filter((x): x is string => !!x);
  const fold = calmNames.length >= 2 && !showCalm;
  const items = fold ? all.filter((_, i) => !calm[i]) : all;
  // Folding away a single tile saves nothing; fold only when two or more would wait.
  const foldable = items.length > limit + 1;
  const shown = foldable && !open ? items.slice(0, limit) : items;
  return (
    <>
      {items.length > 0 && (
        <div className="kpis" style={style} {...rest}>
          {shown}
        </div>
      )}
      {foldable && (
        <button type="button" className="kpis-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Show fewer' : `Show ${items.length - limit} more`}
        </button>
      )}
      {calmNames.length >= 2 && (
        <button
          type="button"
          className={fold ? 'kpis-clear' : 'kpis-more'}
          data-kpis-clear=""
          aria-expanded={!fold}
          onClick={() => setShowCalm(!showCalm)}
        >
          {fold ? (
            <>
              <b aria-hidden="true">✓</b>
              <span>{`All clear: ${calmNames.join(' · ')}`}</span>
            </>
          ) : (
            'Fold the zero counts'
          )}
        </button>
      )}
    </>
  );
}
