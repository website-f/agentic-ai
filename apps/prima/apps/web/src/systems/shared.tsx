import { useCallback, useEffect, useState } from 'react';
import {
  BooksIcon,
  BriefcaseIcon,
  CoinsIcon,
  DesktopTowerIcon,
  DotsThreeOutlineIcon,
  GlobeHemisphereEastIcon,
  HandshakeIcon,
  MapPinAreaIcon,
  PackageIcon,
  SealCheckIcon,
  SecurityCameraIcon,
  ShoppingCartSimpleIcon,
  UserCircleIcon,
  UsersThreeIcon,
  WalletIcon,
  type Icon as PhosphorIcon,
} from '@phosphor-icons/react';
import type { AlertItem } from '@prima/core';
import { api } from '../api';
import { useLang } from '../i18n';
import { say, type Words } from './catalog';

/** One phrase in the person's language (English, or Malay for BM and BM + English). */
export function useL(): (en: string, ms: string) => string {
  const { lang } = useLang();
  return useCallback((en: string, ms: string) => (lang === 'en' ? en : ms), [lang]);
}

export function useSay(): (w: Words) => string {
  const { lang } = useLang();
  return useCallback((w: Words) => say(w, lang), [lang]);
}

const ICONS: Record<string, PhosphorIcon> = {
  my: UserCircleIcon,
  hr: UsersThreeIcon,
  pay: WalletIcon,
  fw: GlobeHemisphereEastIcon,
  ops: MapPinAreaIcon,
  security: SecurityCameraIcon,
  stock: PackageIcon,
  buy: ShoppingCartSimpleIcon,
  finance: CoinsIcon,
  sales: HandshakeIcon,
  gov: SealCheckIcon,
  board: BriefcaseIcon,
  it: DesktopTowerIcon,
  docs: BooksIcon,
  more: DotsThreeOutlineIcon,
};

/** A system's mark: one icon in a soft square, the same weight everywhere. */
export function SystemIcon({ icon, size = 'md' }: { icon: string; size?: 'sm' | 'md' | 'lg' }) {
  const I = ICONS[icon] ?? DotsThreeOutlineIcon;
  const px = size === 'sm' ? 16 : size === 'lg' ? 24 : 20;
  return (
    <span className="sx-icon" data-size={size} data-system={icon} aria-hidden="true">
      <I size={px} weight="duotone" />
    </span>
  );
}

/**
 * The person's waiting work: the same alert list as the bell (one light call, read again every two minutes while the
 * tab is shown). Used to count waiting items per system; nothing new is asked of the server.
 */
let cache: { at: number; items: AlertItem[] } | null = null;
let inFlight: Promise<AlertItem[]> | null = null;
const FRESH_MS = 60_000;

function readAlerts(force = false): Promise<AlertItem[]> {
  if (!force && cache && Date.now() - cache.at < FRESH_MS) return Promise.resolve(cache.items);
  if (inFlight) return inFlight;
  inFlight = api
    .myAlerts()
    .then((r) => {
      cache = { at: Date.now(), items: r.items ?? [] };
      return cache.items;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

export function useAlerts(): { items: AlertItem[] | null; error: boolean } {
  const [items, setItems] = useState<AlertItem[] | null>(cache?.items ?? null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let live = true;
    const load = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      readAlerts().then(
        (x) => live && (setItems(x), setError(false)),
        () => live && setError(true),
      );
    };
    load();
    const t = window.setInterval(load, 120_000);
    document.addEventListener('visibilitychange', load);
    return () => {
      live = false;
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', load);
    };
  }, []);
  return { items, error };
}

export const TONE_RANK: Record<string, number> = { crit: 0, warn: 1, info: 2, neutral: 3, ok: 4 };

/** Rows of grey bars while a list loads, the same shape as the list. */
export function Skeleton({ rows = 3, tall }: { rows?: number; tall?: boolean }) {
  return (
    <div className="sx-skel" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <span key={i} data-tall={tall || undefined} style={{ ['--i' as string]: i }} />
      ))}
    </div>
  );
}
