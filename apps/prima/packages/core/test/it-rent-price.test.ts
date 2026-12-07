import { describe, expect, it } from 'vitest';
import { ItOperationsService, MemoryStore, RULES, assetBillingVersion, generateDataset, itRentLines, itRentMonth } from '../src';

// IT device rent from the buying price (Fauzan, 2 Dec 2026: "Ok. Just read buying price. For what old item, we charge
// 300 per month for 36 month."; rule IT-RENT-PRICE). Synthetic devices and prices only.
const now = '2026-11-01T03:00:00Z';
let n = 50000;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const fresh = () => {
  const ds = generateDataset({ today: '2026-11-01', now });
  ds.itRentalBills = [];
  const store = new MemoryStore(ds);
  const s = new ItOperationsService(store, () => now);
  const ex = ds.users.find((u) => u.id === 'u-it-ex1')!;
  const co = ds.companies[0].id;
  const [a, b] = ds.itAssets;
  Object.assign(a, { ownerId: co, status: 'in_use', kind: 'LAPTOP', purchaseId: 'pur-syn' });
  Object.assign(b, { ownerId: co, status: 'in_use', kind: 'PHONE', purchaseId: null });
  ds.itPurchases.push({
    ...ds.itPurchases[0],
    id: 'pur-syn',
    ownerId: co,
    status: 'received',
    items: [
      { kind: 'LAPTOP', description: 'Synthetic laptop', qty: 2, unitPrice: 3600 },
      { kind: 'LAPTOP', description: 'Synthetic laptop dearer', qty: 1, unitPrice: 4000 },
    ],
  } as (typeof ds.itPurchases)[number]);
  return { ds, s, ex, co, a, b };
};
const bill = (f: ReturnType<typeof fresh>, period = '2026-11', ids = [f.a, f.b]) => ({
  requestId: uuid(),
  companyId: f.co,
  period,
  invoiceRef: `SYN-${period}`,
  basis: 'buying_price',
  assetRefs: ids.map((x) => ({ id: x.id, version: assetBillingVersion(x) })),
  evidence: 'Synthetic rental assignment',
});

describe('IT device rent from the buying price', () => {
  it('is the price over 36 months, the last month taking the remaining sen; old devices RM300 a month', () => {
    expect(RULES.itRentPrice.label).toBe('Policy');
    expect(itRentMonth(1000, 0)).toEqual({ basis: 'buying_price', monthly: 27.78, monthNo: 1 });
    expect(itRentMonth(1000, 35)).toEqual({ basis: 'buying_price', monthly: 27.7, monthNo: 36 });
    expect(27.78 * 35 + 27.7).toBeCloseTo(1000, 6);
    expect(itRentMonth(1000, 36)).toBeNull();
    expect(itRentMonth(null, 0)).toEqual({ basis: 'no_price', monthly: 300, monthNo: 1 });
    expect(itRentMonth(null, 36)).toBeNull();
    expect(
      itRentLines([
        { kind: 'PHONE', basis: 'no_price', monthly: 300 },
        { kind: 'LAPTOP', basis: 'buying_price', monthly: 100 },
        { kind: 'LAPTOP', basis: 'buying_price', monthly: 100 },
      ]),
    ).toEqual({
      lines: [
        { kind: 'LAPTOP', basis: 'buying_price', count: 2, rate: 100, amount: 200 },
        { kind: 'PHONE', basis: 'no_price', count: 1, rate: 300, amount: 300 },
      ],
      total: 500,
    });
  });

  it('IT prepares a bill from the buying prices with no Manager rate; the board shows each price', async () => {
    const f = fresh();
    const board = await f.s.board(f.ex);
    expect(board.rentRule).toEqual({ months: 36, noPriceMonthly: 300 });
    expect(board.assets.find((x) => x.id === f.a.id)!.buyingPrice).toBe(3600); // the lowest laptop price on the purchase
    expect(board.assets.find((x) => x.id === f.b.id)!.buyingPrice).toBeNull();
    const r = await f.s.save(f.ex, 'rental_bill', bill(f));
    expect(r.terminal).toBe('committed');
    expect(f.ds.itRentalBills[0]).toMatchObject({
      source: 'buying_price',
      rateId: null,
      total: 400,
      lines: [
        { kind: 'LAPTOP', basis: 'buying_price', count: 1, rate: 100, amount: 100 },
        { kind: 'PHONE', basis: 'no_price', count: 1, rate: 300, amount: 300 },
      ],
    });
  });

  it('stops billing a device after 36 billed months', async () => {
    const f = fresh();
    for (let i = 0; i < 36; i++) {
      const y = 2023 + Math.floor(i / 12);
      const m = String((i % 12) + 1).padStart(2, '0');
      f.ds.itRentalBills.push({
        id: `old-${i}`,
        companyId: f.co,
        period: `${y}-${m}`,
        lines: [],
        total: 0,
        invoiceRef: `OLD-${i}`,
        issuedBy: 'Synthetic',
        issuedAt: now,
        paid: null,
        source: 'buying_price',
        currency: 'MYR',
        rateId: null,
        rateVersion: null,
        rateEffectiveOn: null,
        assetSnapshot: [{ id: f.b.id, tag: f.b.tag, kind: f.b.kind, ownerId: f.co, status: 'in_use', version: 'x' }],
      });
    }
    const r = await f.s.save(f.ex, 'rental_bill', bill(f, '2026-11', [f.b]));
    expect(r.terminal).toBe('rejected');
    expect(r.message).toMatch(/paid in full/);
    expect((await f.s.save(f.ex, 'rental_bill', bill(f, '2026-11', [f.a]))).terminal).toBe('committed');
  });
});
