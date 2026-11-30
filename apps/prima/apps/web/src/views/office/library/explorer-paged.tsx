/**
 * P154 (from P153's Browse.tsx): a list the office pages (X-Next-Cursor): the first page for a key, again after every
 * change in Prima (RefreshContext), "Show more", and a quiet look again every few seconds while files are being read.
 */
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { RefreshContext } from '../../../ui';
import type { LibFile, Paged } from '../../../api/office-library';

export interface PagedState<T> {
  items: T[];
  next: string | null;
  total: number | null;
  loading: boolean;
  more: boolean;
  error: string | null;
}

/** null `key`: nothing to load. */
export function usePaged<T>(key: string | null, load: (cursor: string | null) => Promise<Paged<T>>, poll?: (items: T[]) => boolean): PagedState<T> & { loadMore: () => void } {
  const { version } = useContext(RefreshContext);
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<PagedState<T>>({ items: [], next: null, total: null, loading: !!key, more: false, error: null });
  const loadRef = useRef(load);
  loadRef.current = load;
  const shownKey = useRef<string | null>(null);
  useEffect(() => {
    if (!key) {
      shownKey.current = null;
      setState({ items: [], next: null, total: null, loading: false, more: false, error: null });
      return;
    }
    let live = true;
    const same = shownKey.current === key;
    setState((s) => ({ ...s, items: same ? s.items : [], loading: true, error: null }));
    loadRef.current(null).then(
      (p) => {
        if (!live) return;
        shownKey.current = key;
        setState({ items: p.items, next: p.next, total: p.total, loading: false, more: false, error: null });
      },
      (e: unknown) => live && setState((s) => ({ ...s, loading: false, error: e instanceof Error ? e.message : String(e) })),
    );
    return () => {
      live = false;
    };
  }, [key, version, tick]);
  const reading = !!poll && poll(state.items);
  useEffect(() => {
    if (!reading) return;
    const t = setTimeout(() => setTick((x) => x + 1), 2500);
    return () => clearTimeout(t);
  }, [reading, state.items]);
  const loadMore = useCallback(() => {
    if (!state.next || state.more) return;
    const at = key;
    setState((s) => ({ ...s, more: true }));
    loadRef.current(state.next).then(
      (p) => at === shownKey.current && setState((s) => ({ ...s, items: [...s.items, ...p.items], next: p.next, more: false })),
      (e: unknown) => setState((s) => ({ ...s, more: false, error: e instanceof Error ? e.message : String(e) })),
    );
  }, [key, state.next, state.more]);
  return { ...state, loadMore };
}

export const anyReading = (rows: LibFile[]) => rows.some((f) => f.status === 'reading');

export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}
