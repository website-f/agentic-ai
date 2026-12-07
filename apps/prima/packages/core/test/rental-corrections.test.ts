import { describe, it, expect } from 'vitest';
import {
  generateDataset,
  MemoryStore,
  PrimaService,
  ItOperationsService,
  RentalCorrectionService,
  assetBillingVersion,
  rentalCorrectionHash,
  effectiveRentalBills,
} from '../src';
const now = '2026-11-01T03:00:00Z';
let n = 0;
const uuid = () => `10000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
async function fresh() {
  const ds = generateDataset({ today: '2026-11-01', now });
  ds.itRentalBills = [];
  const store = new MemoryStore(ds),
    ops = new ItOperationsService(store, () => now),
    s = new RentalCorrectionService(store, () => now),
    svc = new PrimaService(store, () => now);
  const ex = ds.users.find((u) => u.id === 'u-it-ex1')!,
    mgr = ds.users.find((u) => u.id === 'u-it-mgr')!,
    fd = ds.users.find((u) => u.id === 'u-fd')!;
  const a = ds.itAssets[0];
  a.ownerId = ds.companies[0].id;
  a.status = 'in_use';
  for (const u of [ex, mgr, fd]) u.companyIds = [a.ownerId]; // Explicit synthetic setup, not a runtime grant.
  const rate = await ops.save(mgr, 'rental_rates', {
    requestId: uuid(),
    expectedVersion: 0,
    effectiveOn: '2026-11-01',
    currency: 'MYR',
    monthly: { [a.kind]: 100 },
    evidence: 'Synthetic rate evidence',
    note: 'Actual test rate',
  });
  const bill = await ops.save(ex, 'rental_bill', {
    requestId: uuid(),
    companyId: a.ownerId,
    period: '2026-11',
    invoiceRef: 'ORIGINAL',
    rateId: rate.recordId,
    assetRefs: [{ id: a.id, version: assetBillingVersion(a) }],
    evidence: 'Synthetic original record',
  });
  expect(bill.terminal).toBe('committed');
  const original = ds.itRentalBills[0];
  const input = () => ({
    requestId: uuid(),
    originalId: original.id,
    expectedOriginalHash: rentalCorrectionHash(original),
    rateId: rate.recordId!,
    assetRefs: [{ id: a.id, version: assetBillingVersion(a) }],
    invoiceRef: 'REPLACEMENT',
    reason: 'Wrong original asset facts',
    evidence: 'Synthetic correction evidence',
  });
  return { ds, store, ops, s, svc, ex, mgr, fd, a, original, input };
}
async function proposed() {
  const f = await fresh();
  const p = f.input(),
    r = await f.s.save(f.ex, 'propose', p);
  expect(r, JSON.stringify({ r, scope: f.ex.companyIds, company: f.a.ownerId })).toMatchObject({ terminal: 'committed' });
  return { ...f, p, id: r.recordId! };
}
async function review(f: Awaited<ReturnType<typeof proposed>>, kind: 'manager_review' | 'finance_review', decision = 'approve') {
  const u = kind === 'manager_review' ? f.mgr : f.fd,
    b = await f.s.board(u),
    r = b.requests.find((r) => r.request.id === f.id)!;
  return f.s.save(u, kind, {
    requestId: uuid(),
    id: f.id,
    expectedHash: r.request.hash,
    expectedRevision: r.revision,
    decision,
    note: 'Synthetic independent review',
  });
}
describe('reviewed unpaid rental replacement (no payment execution)', () => {
  it('independent lifecycle keeps original immutable and projects one payable replacement', async () => {
    const f = await proposed(),
      before = JSON.stringify(f.original);
    expect((await review(f, 'manager_review')).terminal).toBe('committed');
    expect((await review(f, 'finance_review')).terminal).toBe('committed');
    expect(JSON.stringify(f.original)).toBe(before);
    const b = await f.s.board(f.fd);
    expect(b.replacements).toHaveLength(1);
    expect(b.bills[0].canPropose).toBe(false);
    const r = b.replacements[0];
    expect(await effectiveRentalBills(f.store, [f.original], f.fd, '2026-11-01')).toMatchObject([
      { id: r.replacement.id, originalBillId: f.original.id, paid: null },
    ]);
    await expect(f.svc.itRentPaid(f.fd, f.original.id, 'OLD-ID-REF')).rejects.toThrow(/superseded/);
    expect(
      (
        await f.s.save(f.fd, 'payment', {
          requestId: uuid(),
          replacementId: r.replacement.id,
          expectedHash: r.expectedHash,
          ref: 'BANK-RECORD-ONLY',
        })
      ).terminal,
    ).toBe('committed');
    expect(JSON.stringify(f.original)).toBe(before);
    expect((await effectiveRentalBills(f.store, [f.original], f.fd, '2026-11-01'))[0].paid?.ref).toBe('BANK-RECORD-ONLY');
  });
  it('Manager preparer cannot selfcheck and Finance cannot bypass Manager', async () => {
    const f = await fresh();
    const r = await f.s.save(f.mgr, 'propose', f.input());
    const b = await f.s.board(f.mgr),
      q = b.requests[0];
    expect(q.canManagerReview).toBe(false);
    for (const [u, kind] of [
      [f.mgr, 'manager_review'],
      [f.fd, 'finance_review'],
    ] as const)
      expect(
        (
          await f.s.save(u, kind, {
            requestId: uuid(),
            id: r.recordId,
            expectedHash: q.request.hash,
            expectedRevision: 0,
            decision: 'approve',
            note: 'Invalid self or order',
          })
        ).terminal,
      ).toBe('rejected');
  });
  it('return closes request, reprepare uses new immutable request; stale revision refused', async () => {
    const f = await proposed();
    const q = (await f.s.board(f.mgr)).requests[0];
    await review(f, 'manager_review', 'return');
    expect(
      (
        await f.s.save(f.mgr, 'manager_review', {
          requestId: uuid(),
          id: f.id,
          expectedHash: q.request.hash,
          expectedRevision: 0,
          decision: 'approve',
          note: 'Stale approval',
        })
      ).terminal,
    ).toBe('rejected');
    expect((await f.s.save(f.ex, 'propose', f.input())).terminal).toBe('committed');
    expect(f.ds.itRentalCorrectionRequests).toHaveLength(2);
  });
  it('same UUID replays once, changed payload denied, user lookup isolated, abandon stops delayed save', async () => {
    const f = await proposed();
    expect((await f.s.save(f.ex, 'propose', f.p)).replayed).toBe(true);
    await expect(f.s.save(f.ex, 'propose', { ...f.p, reason: 'Changed after submit' })).rejects.toThrow(/bound/);
    expect(await f.s.receipt(f.mgr, { requestId: f.p.requestId, kind: 'propose' })).toMatchObject({ found: false });
    const p = f.input();
    await f.s.abandon(f.ex, { requestId: p.requestId, kind: 'propose' });
    await expect(f.s.save(f.ex, 'propose', p)).rejects.toThrow(/bound/);
    expect(f.ds.itRentalCorrectionRequests).toHaveLength(1);
  });
  it('different UUIDs racing proposal or approval retain one winner', async () => {
    const f = await fresh();
    const rr = await Promise.all([f.s.save(f.ex, 'propose', f.input()), f.s.save(f.ex, 'propose', f.input())]);
    expect(rr.map((x) => x.terminal)).toEqual(['committed', 'rejected']);
    const p = { ...f, p: f.input(), id: rr[0].recordId! };
    await review(p, 'manager_review');
    const a = await Promise.all([review(p, 'finance_review'), review(p, 'finance_review')]);
    expect(a.map((x) => x.terminal)).toEqual(['committed', 'rejected']);
    expect(f.ds.itRentalReplacements).toHaveLength(1);
  });
  it('original payment first invalidates pending replacement', async () => {
    const f = await proposed();
    await review(f, 'manager_review');
    await f.svc.itRentPaid(f.fd, f.original.id, 'ACTUAL-RECORDED-REF');
    expect((await review(f, 'finance_review')).terminal).toBe('rejected');
    expect(f.ds.itRentalReplacements).toHaveLength(0);
  });
  it('changed asset and changed applicable rate invalidate fact review', async () => {
    const f = await proposed();
    f.a.model = 'Changed after proposal';
    expect((await review(f, 'manager_review')).terminal).toBe('rejected');
    const g = await proposed();
    await g.ops.save(g.mgr, 'rental_rates', {
      requestId: uuid(),
      expectedVersion: 1,
      effectiveOn: '2026-11-01',
      currency: 'MYR',
      monthly: { [g.a.kind]: 200 },
      evidence: 'Revised test rate',
      note: 'New version',
    });
    expect((await review(g, 'manager_review')).terminal).toBe('rejected');
  });
  it('legacy historical paid and repeated replacement chains remain blocked', async () => {
    for (const source of ['historical_record', 'legacy_unverified']) {
      const f = await fresh();
      f.original.source = source as any;
      expect((await f.s.save(f.ex, 'propose', f.input())).terminal).toBe('rejected');
    }
    const f = await proposed();
    await review(f, 'manager_review');
    await review(f, 'finance_review');
    expect((await f.s.save(f.ex, 'propose', f.input())).terminal).toBe('rejected');
  });
  it('current identity and company scope loss hide records and deny writes', async () => {
    const f = await proposed();
    f.ex.companyIds = [];
    expect((await f.s.board(f.ex)).requests).toEqual([]);
    expect((await review(f, 'manager_review')).terminal).toBe('rejected');
    f.mgr.accessClosedFrom = '2026-11-01';
    await expect(f.s.board(f.mgr)).rejects.toThrow();
  });
  it('HR, ordinary staff, integration and conflicting Finance identity cannot act', async () => {
    const f = await proposed();
    for (const change of [{ department: 'hr' }, { integration: true }, { role: 'site_device' }]) {
      const u = { ...f.fd, ...change };
      Object.assign(f.fd, u);
      await expect(f.s.board(f.fd)).rejects.toThrow();
    }
    const g = await proposed();
    g.fd.department = 'it';
    g.fd.itRole = 'executive';
    expect((await g.s.board(g.fd)).capabilities.isFinance).toBe(false);
  });
  it('unsupported or missing protected store fails closed without returning records', async () => {
    const f = await fresh();
    f.store.rentalCorrectionProblems = undefined as any;
    expect(await f.s.board(f.ex)).toMatchObject({ configuration: 'setup_required', bills: [], requests: [] });
    await expect(f.s.save(f.ex, 'propose', f.input())).rejects.toThrow(/setup/);
    await expect(f.svc.itRentPaid(f.fd, f.original.id, 'REF')).rejects.toThrow(/setup/);
  });
  it('malformed fields and asset duplicates produce terminal rejection without request writes', async () => {
    const f = await fresh(),
      p = f.input();
    for (const q of [
      { ...p, requestId: uuid(), extra: 1 },
      { ...p, requestId: uuid(), assetRefs: [...p.assetRefs, ...p.assetRefs] },
      { ...p, requestId: uuid(), expectedOriginalHash: 'stale' },
      { ...p, requestId: uuid(), invoiceRef: f.original.invoiceRef },
    ])
      expect((await f.s.save(f.ex, 'propose', q)).terminal).toBe('rejected');
    expect(f.ds.itRentalCorrectionRequests).toHaveLength(0);
  });
  it('explicit central employer assignment works, no implicit central grant', async () => {
    const f = await fresh();
    f.a.ownerId = 'pwvsb';
    f.original.companyId = 'pwvsb';
    f.original.assetSnapshot!.forEach((a) => (a.ownerId = 'pwvsb'));
    for (const u of [f.ex, f.mgr, f.fd]) u.companyIds = ['pwvsb'];
    const p = f.input();
    expect((await f.s.save(f.ex, 'propose', p)).terminal).toBe('committed');
    expect((await f.s.board(f.ex)).bills).toHaveLength(1);
    f.ex.companyIds = [];
    expect(await f.s.board(f.ex)).toMatchObject({
      configuration: 'setup_required',
      problems: ['RENTAL_COMPANY_ASSIGNMENT_REQUIRED'],
      bills: [],
    });
  });
  it('payment and replacement final approval race cannot both commit', async () => {
    const f = await proposed();
    await review(f, 'manager_review');
    const results = await Promise.allSettled([review(f, 'finance_review'), f.svc.itRentPaid(f.fd, f.original.id, 'RACE-REF')]);
    expect(f.ds.itRentalReplacements.length + (f.ds.itRentalBills.find((b) => b.id === f.original.id)?.paid ? 1 : 0)).toBe(1);
    expect(results.some((x) => x.status === 'rejected' || (x.status === 'fulfilled' && x.value.terminal === 'rejected'))).toBe(true);
  });
  it('payment requires exact replacement, current Finance company scope and only one reference', async () => {
    const f = await proposed();
    await review(f, 'manager_review');
    await review(f, 'finance_review');
    const r = (await f.s.board(f.fd)).replacements[0],
      p = { requestId: uuid(), replacementId: r.replacement.id, expectedHash: r.expectedHash, ref: 'RECORDED-NOT-EXECUTED' };
    expect((await f.s.save(f.ex, 'payment', p)).terminal).toBe('rejected');
    const freshId = { ...p, requestId: uuid() };
    expect((await f.s.save(f.fd, 'payment', { ...freshId, expectedHash: 'stale' })).terminal).toBe('rejected');
    const q = { ...p, requestId: uuid() };
    expect((await f.s.save(f.fd, 'payment', q)).terminal).toBe('committed');
    expect((await f.s.save(f.fd, 'payment', q)).replayed).toBe(true);
    expect((await f.s.save(f.fd, 'payment', { ...p, requestId: uuid() })).terminal).toBe('rejected');
    expect(f.ds.itRentalReplacementPayments).toHaveLength(1);
  });
  it('storage write-phase failure remains uncertain, never a false terminal rejection', async () => {
    const f = await fresh();
    f.store.audit = async () => {
      throw new Error('synthetic audit failure');
    };
    await expect(f.s.save(f.ex, 'propose', f.input())).rejects.toThrow(/outcome unavailable/);
    expect(f.ds.itRentalCorrectionReceipts.some((r) => r.outcome === 'rejected')).toBe(
      false,
    ); /* MemoryStore does not prove rollback; restricted PostgreSQL test is required. */
  });
  it('Manager authority lost after check blocks Finance approval', async () => {
    const f = await proposed();
    await review(f, 'manager_review');
    f.mgr.itRole = 'executive';
    expect((await f.s.board(f.fd)).requests[0].canFinanceReview).toBe(false);
    expect((await review(f, 'finance_review')).terminal).toBe('rejected');
  });

  it('broad historical reader cannot mistake RLS-hidden replacement for current original', async () => {
    const f = await proposed();
    await review(f, 'manager_review');
    await review(f, 'finance_review');
    const list = f.store.list.bind(f.store);
    f.fd.companyIds = [];
    f.store.list = (async (table: any, filter: any) => (table === 'itRentalReplacements' ? [] : list(table, filter))) as any;
    expect(await effectiveRentalBills(f.store, [f.original], f.fd, '2026-11-01')).toMatchObject([
      { id: f.original.id, rentalCorrectionState: 'unverified' },
    ]);
    expect(await effectiveRentalBills(f.store, [f.original])).toMatchObject([{ rentalCorrectionState: 'unverified' }]);
    await expect(f.svc.itRentPaid(f.fd, f.original.id, 'HIDDEN-OLD')).rejects.toThrow(/scoped/);
  });

  it('untrimmed action text rejects before writes so receipt input hash remains exact', async () => {
    const f = await fresh();
    expect(await f.s.save(f.ex, 'propose', { ...f.input(), reason: ' trailing space ' })).toMatchObject({ terminal: 'rejected' });
    expect(f.ds.itRentalCorrectionRequests).toHaveLength(0);
  });

  it('revoked preparer blocked request can be returned by independent Manager, never approved', async () => {
    const f = await proposed();
    f.ex.accessClosedFrom = '2026-11-01';
    const q = (await f.s.board(f.mgr)).requests[0];
    expect(q).toMatchObject({ state: 'blocked', canManagerReview: true, canManagerApprove: false });
    expect((await review(f, 'manager_review')).terminal).toBe('rejected');
    expect((await review(f, 'manager_review', 'return')).terminal).toBe('committed');
    expect((await f.s.board(f.mgr)).requests[0]).toMatchObject({ state: 'returned', canManagerReview: false });
    const ex2 = f.ds.users.find((u) => u.id === 'u-it-ex2')!;
    ex2.companyIds = [f.a.ownerId];
    expect((await f.s.save(ex2, 'propose', f.input())).terminal).toBe('committed');
  });

  it('monitor board does not take write locks; mutation rechecks locked facts', async () => {
    const f = await proposed();
    const locks: string[] = [];
    f.store.lock = async (table, id) => {
      locks.push(table + ':' + id);
    };
    await f.s.board(f.mgr);
    expect(locks).toEqual([]);
    await review(f, 'manager_review');
    expect(locks.some((x) => x.startsWith('itRentalBills:'))).toBe(true);
    expect(locks.some((x) => x.startsWith('itAssets:'))).toBe(true);
  });

  it('closed current identity cannot infer an RLS-hidden original is current, future closure respects caller date', async () => {
    const f = await proposed();
    await review(f, 'manager_review');
    await review(f, 'finance_review');
    const list = f.store.list.bind(f.store);
    f.store.list = (async (table: any, filter: any) => (table === 'itRentalReplacements' ? [] : list(table, filter))) as any;
    f.fd.accessClosedFrom = '2026-11-01';
    expect(await effectiveRentalBills(f.store, [f.original], f.fd, '2026-11-01')).toMatchObject([{ rentalCorrectionState: 'unverified' }]);
    expect(await effectiveRentalBills(f.store, [f.original], f.fd)).toMatchObject([{ rentalCorrectionState: 'unverified' }]);
    f.fd.accessClosedFrom = '2026-11-02';
    expect(await effectiveRentalBills(f.store, [f.original], f.fd, '2026-11-01')).toMatchObject([{ rentalCorrectionState: 'current' }]);
    expect(await effectiveRentalBills(f.store, [f.original], f.fd, '2026-11-02')).toMatchObject([{ rentalCorrectionState: 'unverified' }]);
  });
});
