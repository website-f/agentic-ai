import { describe, expect, it } from 'vitest';
import { invoiceSuggestion, type Contract } from '../src';

// Audit fix A4 (Fauzan, 1 Dec 2026, decision card "All five in order"): Prima fills the client invoice amount.
const contract = (over: Partial<Contract>): Contract =>
  ({
    id: 'ct-1',
    companyId: 'c1',
    clientAccountId: 'ca-1',
    clientName: 'Synthetic Client',
    siteIds: [],
    ref: 'CT-001',
    state: 'active',
    startOn: '2026-01-01',
    endOn: '2027-12-31',
    versions: [
      {
        version: 1,
        effectiveFrom: '2026-01-01',
        billingMethod: 'FIXED',
        posts: [],
        fixedFee: 12000,
        sla: { replaceAbsentMinutes: 60, incidentReportHours: 24, monthlyReportByDay: 10 },
        penalties: '',
        signedRef: 'x',
        reason: 'x',
        by: 'x',
        at: '2026-01-01T00:00:00Z',
      },
    ],
    mobilisation: [],
    rtoCert: null,
    reviews: [],
    history: [],
    ...over,
  }) as Contract;

describe('Invoice amount filled by Prima (audit fix A4)', () => {
  const a = { id: 'ca-1', companyId: 'c1', invoices: [] as { period: string; amount: number }[] };

  it('uses the contract monthly amount when every contract has one', () => {
    const s = invoiceSuggestion(a as never, [contract({}), contract({ id: 'ct-2', ref: 'CT-002' })], '2026-11');
    expect(s).toMatchObject({ amount: 24000, from: 'contract' });
    expect(s?.note).toContain('CT-001, CT-002');
  });

  it('ignores another client’s contract and falls back to the last invoice when hours decide the amount', () => {
    const m1 = contract({
      versions: [
        {
          ...contract({}).versions[0],
          billingMethod: 'M1',
          fixedFee: null,
          posts: [{ postId: null, label: 'Gate', guards: 1, hoursPerDay: 12, armed: false, rate: 10 }],
        },
      ],
    });
    const other = contract({ id: 'ct-9', clientAccountId: 'ca-9' });
    const withLast = {
      ...a,
      invoices: [
        { period: '2026-09', amount: 900 },
        { period: '2026-10', amount: 1000 },
      ],
    };
    expect(invoiceSuggestion(withLast as never, [m1, other], '2026-11')).toMatchObject({ amount: 1000, from: 'last' });
    expect(invoiceSuggestion(a as never, [m1, other], '2026-11')).toBeNull();
  });

  it('gives no contract amount for a part month', () => {
    expect(invoiceSuggestion(a as never, [contract({ startOn: '2026-11-15' })], '2026-11')).toBeNull();
  });
});

describe('Restock all low items in one purchase (audit fix B6)', () => {
  it('fills the last price and marks an item once a purchase for it is open', async () => {
    const { MemoryStore, PrimaService, generateDataset } = await import('../src');
    const ds = generateDataset({ today: '2026-12-01', now: '2026-12-01T02:00:00Z' });
    let t = Date.parse('2026-12-01T02:00:00Z');
    const svc = new PrimaService(new MemoryStore(ds), () => new Date((t += 1000)).toISOString());
    const exec = ds.users.find((u) => u.id === 'u-proc-exec')!;
    const low = (await svc.purBoard(exec)).stock.filter((s) => s.buyMore && !s.buyMore.onOrder);
    expect(low.length).toBeGreaterThan(1);
    const company = low[0].item.companyId;
    const mine = low.filter((s) => s.item.companyId === company);
    await svc.raisePurRequest(exec, company, {
      title: `Restock ${mine.length} store items`,
      category: 'UNIFORM',
      lines: mine.map((s) => ({
        item: s.item.name,
        stockItemId: s.item.id,
        qty: s.buyMore!.qty ?? 5,
        unitPrice: s.buyMore!.lastPrice ?? 10,
      })),
    });
    const after = (await svc.purBoard(exec)).stock.filter((s) => s.item.companyId === company && s.buyMore);
    expect(after.every((s) => !!s.buyMore!.onOrder)).toBe(true);
    // A storekeeper sees the stock but raises nothing.
    const store = ds.users.find((u) => u.id === 'u-proc-store1')!;
    await expect(
      svc.raisePurRequest(store, company, {
        title: 'x',
        category: 'UNIFORM',
        lines: [{ item: 'x', stockItemId: null, qty: 1, unitPrice: 1 }],
      }),
    ).rejects.toThrow();
  });
});

describe('One leaver case (audit fix H5)', () => {
  it('lists each part from its own flow, and only HR, the HR Director and the CEO see it', async () => {
    const { MemoryStore, PrimaService, generateDataset, AccessDenied } = await import('../src');
    const ds = generateDataset({ today: '2026-12-01', now: '2026-12-01T02:00:00Z' });
    const p = ds.people.find((x) => x.role === 'office' && !x.leaving)!;
    p.leaving = {
      kind: 'resigned',
      noticeOn: null,
      lastDayOn: '2026-12-10',
      reason: 'Synthetic leaver',
      by: 'HR',
      at: '2026-11-20T00:00:00Z',
    };
    const svc = new PrimaService(new MemoryStore(ds), () => '2026-12-01T02:00:00Z');
    const hr = ds.users.find((u) => u.id === 'u-pwvsb-hr')!;
    const row = (await svc.leaverCases(hr)).rows.find((r) => r.personId === p.id)!;
    expect(row.parts.map((x) => x.key)).toEqual(expect.arrayContaining(['notice', 'items', 'access', 'it', 'clearance', 'finalPay']));
    expect(row.parts.find((x) => x.key === 'notice')).toMatchObject({ done: false });
    expect(row.parts.find((x) => x.key === 'finalPay')).toMatchObject({ done: false, go: { view: 'hr', anchor: 'hr-joinleave' } });
    expect(JSON.stringify(await svc.alertItems(hr))).toMatch(/leaver.*parts still open/);
    const exec = ds.users.find((u) => u.role === 'admin_exec')!;
    await expect(svc.leaverCases(exec)).rejects.toBeInstanceOf(AccessDenied);
    await expect(svc.leaverCases(ds.users.find((u) => u.id === 'u-fauzan')!)).resolves.toBeTruthy();
  });
});
