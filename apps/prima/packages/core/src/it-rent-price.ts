import { RULES } from './rules';
import type { ItAssetKind } from './types';

/**
 * IT device rent from the buying price (Fauzan, 2 Dec 2026, rule IT-RENT-PRICE): buying price / 36 a month for 36 billed
 * months, the last month taking the remaining sen; an old device with no buying price RM300 a month for 36 months. The
 * database module it-rent-price-v1 recomputes exactly these sums before a bill is kept.
 */
export type ItRentBasis = 'buying_price' | 'no_price';

/** The device's buying price: its kind's unit price on the received IT purchase it came from (lowest when several), else null. */
export function itBuyingPrice(
  asset: { kind: string; purchaseId?: string | null },
  purchases: { id: string; status: string; items: { kind: string; unitPrice: number }[] }[],
): number | null {
  if (!asset.purchaseId) return null;
  const p = purchases.find((x) => x.id === asset.purchaseId);
  if (!p || (p.status !== 'received' && p.status !== 'partially_received')) return null;
  const prices = p.items.filter((i) => i.kind === asset.kind && Number.isFinite(i.unitPrice) && i.unitPrice > 0).map((i) => i.unitPrice);
  return prices.length ? Math.min(...prices) : null;
}

/** How many earlier months already charged this device from its buying price. */
export function itRentBilledMonths(
  bills: { source?: string; period: string; assetSnapshot?: { id: string }[] }[],
  assetId: string,
  period: string,
): number {
  return bills.filter((b) => b.source === 'buying_price' && b.period < period && (b.assetSnapshot ?? []).some((x) => x.id === assetId))
    .length;
}

/** This month's rent, or null when the device is already paid in full. */
export function itRentMonth(price: number | null, billedMonths: number): { basis: ItRentBasis; monthly: number; monthNo: number } | null {
  const { months, noPriceMonthly } = RULES.itRentPrice.value;
  if (billedMonths >= months) return null;
  const monthNo = billedMonths + 1;
  if (price == null) return { basis: 'no_price', monthly: noPriceMonthly, monthNo };
  const cents = Math.round(price * 100);
  const per = Math.round(cents / months);
  const monthly = monthNo === months ? cents - per * (months - 1) : per;
  return { basis: 'buying_price', monthly: Math.max(0, monthly) / 100, monthNo };
}

/** Bill lines: one per kind, basis and monthly rent, in that order. */
export function itRentLines(rows: { kind: ItAssetKind; basis: ItRentBasis; monthly: number }[]) {
  const groups = new Map<string, { kind: ItAssetKind; basis: ItRentBasis; rate: number; count: number }>();
  for (const r of rows) {
    const k = `${r.kind}|${r.basis}|${r.monthly.toFixed(2)}`;
    const g = groups.get(k) ?? { kind: r.kind, basis: r.basis, rate: r.monthly, count: 0 };
    g.count += 1;
    groups.set(k, g);
  }
  const lines = [...groups.values()]
    .sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : a.basis < b.basis ? -1 : a.basis > b.basis ? 1 : a.rate - b.rate))
    .map((g) => ({ kind: g.kind, basis: g.basis, count: g.count, rate: g.rate, amount: (Math.round(g.rate * 100) * g.count) / 100 }));
  const cents = lines.reduce((n, l) => n + Math.round(l.amount * 100), 0);
  return { lines, total: cents / 100 };
}
