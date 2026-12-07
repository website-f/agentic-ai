import { describe, it, expect } from 'vitest';
import { generateDataset, MemoryStore, ItProcurementService, procurementPurchaseHash, procurementSerialize, PrimaService } from '../src';
let n = 0;
const uuid = () => `22222222-2222-4222-8222-${String(++n).padStart(12, '0')}`;
const now = '2026-11-01T16:05:00Z';
function fresh() {
  const ds = generateDataset({ today: '2026-11-02', now }),
    store = new MemoryStore(ds),
    s = new ItProcurementService(store, () => now),
    it = ds.users.find((x) => x.id === 'u-it-ex1')!,
    coo = ds.users.find((x) => x.opsTier === 'coo')!,
    ceo = ds.users.find((x) => x.opsTier === 'ceo')!,
    fin = ds.users.find((x) => x.department === 'finance' && x.financeRole === 'leader')!;
  ds.itPurchaseFinanceAuthorities = [
    { id: 'merdeka', version: 1, financeTeam: fin.financeTeam!, configuredBy: 'synthetic-admin', configuredAt: '2026-10-01T00:00:00Z' },
  ];
  const proof = [{ id: 'proof', name: 'synthetic evidence', mime: 'application/pdf', size: 1 }] as any;
  const p: any = {
    id: 'synthetic-po',
    ref: 'BUY-SYN',
    ownerId: 'merdeka',
    requestedBy: it.name,
    requestedById: it.id,
    at: '2026-10-31T00:00:00Z',
    reason: 'Synthetic equipment',
    items: [{ kind: 'LAPTOP', description: 'Synthetic laptop', qty: 2, unitPrice: 100 }],
    total: 200,
    status: 'finance',
    managerStep: { by: 'Manager', at: now, note: 'Need agreed' },
    cooStep: { by: coo.name, at: now, note: 'Approved', decision: 'approve', via: 'prima' },
    ceoStep: { by: ceo.name, at: now, note: 'Approved', decision: 'approve', via: 'prima' },
    quotes: ['Aaa', 'Bbb', 'Ccc'].map((supplier) => ({ supplier, amount: 200, ref: 'Q', proof, by: it.name, at: now })),
    online: [{ source: 'synthetic', amount: 200, ref: 'https://example.test/listing', proof, by: it.name, at: now }],
    chosen: { index: 0, reason: 'Best' },
    finance: null,
    delivery: null,
    purRequestId: null,
    received: null,
  };
  ds.itPurchases = [p];
  return { ds, store, s, it, coo, ceo, fin, p };
}
async function po(f: ReturnType<typeof fresh>) {
  strictUpdate(f.store);
  const i = {
    requestId: uuid(),
    purchaseId: f.p.id,
    expectedVersion: 0,
    purchaseHash: procurementPurchaseHash(f.p),
    poRef: 'PO-SYN',
    issuedOn: '2026-11-02',
    evidence: 'Synthetic approved PO',
  };
  expect(await f.s.save(f.fin, 'po', i)).toMatchObject({ terminal: 'committed', version: 1 });
  return i;
}
// Mirror PgStore's unchanged immutable-identity update boundary in every lifecycle test.
const strictUpdate = (store: MemoryStore) => {
  const update = store.update.bind(store);
  store.update = async (table, id, patch) => {
    if ('id' in patch || 'companyId' in patch) throw Error('id and companyId cannot be changed');
    return update(table, id, patch);
  };
};
const input = (f: ReturnType<typeof fresh>, extra: object) => ({
  requestId: uuid(),
  purchaseId: f.p.id,
  expectedVersion: f.ds.itProcurementPackets[0].version,
  ...extra,
});
const delivery = (f: ReturnType<typeof fresh>, q = 1, ref = 'DO-ONE') =>
  input(f, { ref, receivedOn: '2026-11-02', qty: [q], location: 'Actual store', evidence: 'Signed delivery evidence' });
async function complete(f: ReturnType<typeof fresh>) {
  await f.s.save(f.it, 'receipt', delivery(f, 2));
  await f.s.save(
    f.fin,
    'invoice',
    input(f, {
      ref: 'INV-ONE',
      invoiceOn: '2026-11-02',
      unitPrices: [100],
      supplier: 'Aaa',
      amount: 200,
      qty: [2],
      evidence: 'Supplier invoice',
    }),
  );
}
describe('new reconstructed procurement recording', () => {
  it('canonical serializer retains lexical numeric keys for SQL parity', () => {
    expect(procurementSerialize({ '2': 'b', '10': 'a', A: { z: 1, a: 2 } })).toBe('{\"10\":\"a\",\"2\":\"b\",\"A\":{\"a\":2,\"z\":1}}');
  });
  it('normal sequence: partial delivery stays partial, stock once, match then remaining payment', async () => {
    const f = fresh();
    expect((await f.s.board(f.fin)).rows[0].approvedQuote).toMatchObject({
      supplier: 'Aaa',
      total: 200,
      items: [{ index: 0, qty: 2, unitPrice: 100 }],
    });
    await po(f);
    const d = delivery(f);
    expect(await f.s.save(f.it, 'receipt', d)).toMatchObject({ terminal: 'committed' });
    expect((await f.store.get('itPurchases', f.p.id))?.status).toBe('partially_received');
    const count = f.ds.itAssets.length;
    expect(await f.s.save(f.it, 'receipt', d)).toMatchObject({ replayed: true });
    expect(f.ds.itAssets.length).toBe(count);
    let b = (await f.s.board(f.fin)).rows[0];
    expect(b.receivedQty).toEqual([1]);
    expect(b.outstandingQty).toEqual([1]);
    expect(b.normalPaymentEligible).toBe(false);
    await f.s.save(
      f.fin,
      'invoice',
      input(f, {
        ref: 'INV-ONE',
        invoiceOn: '2026-11-02',
        unitPrices: [100],
        supplier: 'Aaa',
        amount: 200,
        qty: [2],
        evidence: 'Invoice pending receipt',
      }),
    );
    expect(f.ds.itProcurementPackets[0].invoiceChecks[0].matched).toBe(false);
    await f.s.save(f.it, 'receipt', delivery(f, 1, 'DO-TWO'));
    expect((await f.store.get('itPurchases', f.p.id))?.status).toBe('received');
    await f.s.save(
      f.fin,
      'invoice',
      input(f, {
        ref: 'INV-ONE',
        invoiceOn: '2026-11-02',
        unitPrices: [100],
        supplier: 'Aaa',
        amount: 200,
        qty: [2],
        evidence: 'Invoice rechecked receipt',
      }),
    );
    expect((await f.s.board(f.fin)).rows[0].normalPaymentEligible).toBe(true);
    expect(
      await f.s.save(
        f.fin,
        'payment',
        input(f, { advanceId: null, ref: 'BANK-ONE', paidOn: '2026-11-02', amount: 200, evidence: 'Recorded bank evidence' }),
      ),
    ).toMatchObject({ terminal: 'committed' });
    expect((await f.s.board(f.fin)).rows[0].remainingAmount).toBe(0);
  });
  it('separate advance requires fresh distinct COO then director CEO, retains outstanding goods', async () => {
    const f = fresh();
    await po(f);
    const adv = input(f, { amount: 50, reason: 'Supplier advance requirement', terms: 'Deposit before dispatch' });
    await f.s.save(f.it, 'advance_request', adv);
    expect((await f.s.board(f.fin)).rows[0].payableAdvanceIds).toEqual([]);
    expect(
      await f.s.save(f.ceo, 'advance_decision', input(f, { advanceId: adv.requestId, decision: 'approve', comment: 'CEO too early' })),
    ).toMatchObject({ terminal: 'rejected' });
    await f.s.save(
      f.coo,
      'advance_decision',
      input(f, { advanceId: adv.requestId, decision: 'approve', comment: 'COO separate exception' }),
    );
    await f.s.save(
      f.ceo,
      'advance_decision',
      input(f, { advanceId: adv.requestId, decision: 'approve', comment: 'CEO separate exception' }),
    );
    expect((await f.s.board(f.fin)).rows[0].payableAdvanceIds).toEqual([adv.requestId]);
    expect(
      await f.s.save(
        f.fin,
        'payment',
        input(f, { advanceId: adv.requestId, ref: 'ADV-ONE', paidOn: '2026-11-02', amount: 50, evidence: 'Recorded advance evidence' }),
      ),
    ).toMatchObject({ terminal: 'committed' });
    expect((await f.s.board(f.fin)).rows[0]).toMatchObject({ outstandingQty: [2], remainingAmount: 150, normalPaymentEligible: false });
    await complete(f);
    expect(
      await f.s.save(
        f.fin,
        'payment',
        input(f, { advanceId: null, ref: 'FINAL-ONE', paidOn: '2026-11-02', amount: 150, evidence: 'Balance evidence' }),
      ),
    ).toMatchObject({ terminal: 'committed' });
  });
  it('current reviewer role removal invalidates approved advance', async () => {
    const f = fresh();
    await po(f);
    const a = input(f, { amount: 50, reason: 'Supplier terms', terms: 'Before delivery' });
    await f.s.save(f.it, 'advance_request', a);
    await f.s.save(f.coo, 'advance_decision', input(f, { advanceId: a.requestId, decision: 'approve', comment: 'Approved exception' }));
    await f.s.save(f.ceo, 'advance_decision', input(f, { advanceId: a.requestId, decision: 'approve', comment: 'Approved exception' }));
    f.coo.opsTier = undefined;
    expect((await f.s.board(f.fin)).rows[0].payableAdvanceIds).toEqual([]);
  });
  it('CEO cannot act on a prior COO approval after current COO authority is removed', async () => {
    const f = fresh();
    await po(f);
    const a = input(f, { amount: 50, reason: 'Supplier terms', terms: 'Before delivery' });
    await f.s.save(f.it, 'advance_request', a);
    await f.s.save(f.coo, 'advance_decision', input(f, { advanceId: a.requestId, decision: 'approve', comment: 'Approved exception' }));
    f.coo.opsTier = undefined;
    expect((await f.s.board(f.ceo)).rows[0].allowedAdvanceDecisionIds).toEqual([]);
    expect(
      await f.s.save(
        f.ceo,
        'advance_decision',
        input(f, { advanceId: a.requestId, decision: 'approve', comment: 'Prior COO no longer eligible' }),
      ),
    ).toMatchObject({ terminal: 'rejected' });
  });
  it('mapping missing fails closed, no unassigned Finance admission', async () => {
    const f = fresh();
    f.ds.itPurchaseFinanceAuthorities = [];
    expect((await f.s.board(f.it)).configuration).toBe('setup_required');
    await expect(f.s.board(f.fin)).rejects.toThrow();
  });
  it('same-version mapping drift and purchase changes invalidate packet', async () => {
    const f = fresh();
    await po(f);
    f.ds.itPurchaseFinanceAuthorities[0].configuredBy = 'changed';
    expect((await f.s.board(f.fin)).rows[0].canRecordReceipt).toBe(false);
    expect(await f.s.save(f.it, 'receipt', delivery(f))).toMatchObject({ terminal: 'rejected' });
  });
  it('abandon tombstone blocks delayed domain creation and cross-kind reuse', async () => {
    const f = fresh(),
      requestId = uuid();
    await f.s.abandon(f.fin, { requestId, kind: 'po' });
    await expect(
      f.s.save(f.fin, 'po', {
        requestId,
        purchaseId: f.p.id,
        expectedVersion: 0,
        purchaseHash: procurementPurchaseHash(f.p),
        poRef: 'PO-SYN',
        issuedOn: '2026-11-02',
        evidence: 'Synthetic evidence',
      }),
    ).rejects.toThrow(/permanently/);
    expect(f.ds.itProcurementPackets).toHaveLength(0);
  });
  it('changed retry input and stale version cannot duplicate stock', async () => {
    const f = fresh();
    await po(f);
    const d = delivery(f);
    await f.s.save(f.it, 'receipt', d);
    await expect(f.s.save(f.it, 'receipt', { ...d, qty: [2] })).rejects.toThrow(/permanently/);
    expect(await f.s.save(f.it, 'receipt', { ...d, requestId: uuid(), ref: 'OTHER' })).toMatchObject({ terminal: 'rejected' });
  });
  it('strict shapes and malformed nullable payment fields fail before domain writes', async () => {
    const f = fresh();
    await po(f);
    expect(await f.s.save(f.it, 'receipt', { ...delivery(f), unknown: true })).toMatchObject({ terminal: 'rejected' });
    await complete(f);
    expect(
      await f.s.save(
        f.fin,
        'payment',
        input(f, { advanceId: undefined, ref: 'BANK-ONE', paidOn: '2026-11-02', amount: 200, evidence: 'Synthetic evidence' }),
      ),
    ).toMatchObject({ terminal: 'rejected' });
    expect(f.ds.itProcurementPackets[0].payments).toHaveLength(0);
  });
  it('legacy historical paid/received is unverified and never fabricated PO', async () => {
    const f = fresh();
    f.p.status = 'paid';
    expect((await f.s.board(f.fin)).rows[0]).toMatchObject({ source: 'legacy_unverified', canIssuePO: false, packet: null });
  });
  it('core action gateway denies direct old payment and receives new board', async () => {
    const f = fresh(),
      s = new PrimaService(f.store, () => now);
    expect((await s.itAct(f.fin, 'procurementBoard', {})) as any).toMatchObject({ serviceId: 'it-procurement' });
    await expect(s.itBuyStep(f.it, f.p.id, 'finance', { paidRef: 'old' })).rejects.toThrow(/workflow/);
  });
  it('receipt creates no fabricated purchase/warranty/check dates', async () => {
    const f = fresh();
    await po(f);
    await f.s.save(f.it, 'receipt', delivery(f));
    expect(f.ds.itAssets.find((a) => a.purchaseId === f.p.id)).toMatchObject({
      boughtOn: '',
      warrantyTo: null,
      lastCheckedOn: null,
      nextServiceOn: null,
    });
  });
  it('new packet stock skips existing normalized tags and concurrent retries create once', async () => {
    const f = fresh();
    await po(f);
    const reserve = `IT-${String(f.ds.itAssets.length + 1).padStart(5, '0')}`;
    f.ds.itAssets[0].tag = reserve;
    const d = delivery(f),
      before = f.ds.itAssets.length;
    const r = await Promise.all([f.s.save(f.it, 'receipt', d), f.s.save(f.it, 'receipt', d)]);
    expect(r.map((x) => x.replayed)).toEqual([false, true]);
    expect(f.ds.itAssets.length).toBe(before + 1);
    expect(f.ds.itAssets.at(-1)!.tag).not.toBe(reserve);
  });
  it('Merdeka mandate never authorizes pwvsb or another explicitly visible company', async () => {
    for (const owner of ['pwvsb', 'co-other']) {
      const f = fresh();
      f.p.ownerId = owner;
      f.fin.companyIds.push(owner);
      expect((await f.s.board(f.fin)).rows[0].canIssuePO).toBe(false);
      expect(
        await f.s.save(f.fin, 'po', {
          requestId: uuid(),
          purchaseId: f.p.id,
          expectedVersion: 0,
          purchaseHash: procurementPurchaseHash(f.p),
          poRef: 'PO-SYN',
          issuedOn: '2026-11-02',
          evidence: 'Synthetic evidence',
        }),
      ).toMatchObject({ terminal: 'rejected' });
      expect(f.ds.itProcurementPackets).toHaveLength(0);
    }
  });
  it('same-total swapped invoice unit prices do not match PO lines', async () => {
    const f = fresh();
    f.p.items = [
      { kind: 'LAPTOP', description: 'First item', qty: 1, unitPrice: 50 },
      { kind: 'PHONE', description: 'Second item', qty: 1, unitPrice: 150 },
    ];
    await po(f);
    await f.s.save(
      f.it,
      'receipt',
      input(f, { ref: 'DO-ONE', receivedOn: '2026-11-02', qty: [1, 1], location: 'Actual store', evidence: 'Signed receipt' }),
    );
    expect(
      await f.s.save(
        f.fin,
        'invoice',
        input(f, {
          ref: 'INV-SWAP',
          invoiceOn: '2026-11-02',
          supplier: 'Aaa',
          amount: 200,
          qty: [1, 1],
          unitPrices: [150, 50],
          evidence: 'Different unit prices',
        }),
      ),
    ).toMatchObject({ terminal: 'committed' });
    expect(f.ds.itProcurementPackets[0].invoiceChecks[0].matched).toBe(false);
    expect((await f.s.board(f.fin)).rows[0].normalPaymentEligible).toBe(false);
  });
  it('distinct UUID concurrent advance requests cannot overcommit approval packets', async () => {
    const f = fresh();
    await po(f);
    const a = input(f, { amount: 200, reason: 'Supplier deposit terms', terms: 'Before dispatch' }),
      b = { ...a, requestId: uuid() };
    const r = await Promise.all([f.s.save(f.it, 'advance_request', a), f.s.save(f.it, 'advance_request', b)]);
    expect(r.map((x) => x.terminal)).toEqual(['committed', 'rejected']);
    expect(f.ds.itProcurementPackets[0].advances).toHaveLength(1);
    expect((await f.s.board(f.it)).rows[0].canRequestAdvance).toBe(false);
  });
  it('missing catalog verifier blocks mutation', async () => {
    const f = fresh();
    f.store.procurementProblems = async () => ['drift'];
    expect((await f.s.board(f.fin)).configuration).toBe('setup_required');
    await expect(f.s.abandon(f.fin, { requestId: uuid(), kind: 'po' })).rejects.toThrow(/storage/);
  });
});
