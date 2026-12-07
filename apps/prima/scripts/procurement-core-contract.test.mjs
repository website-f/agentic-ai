import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';
const require = createRequire(import.meta.url),
  core = require(process.env.PRIMA_PROCUREMENT_CORE ?? '../packages/core/dist/index.js');
const compile = (p) =>
    ts.transpileModule(fs.readFileSync(new URL('../apps/web/src/' + p, import.meta.url), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
    }).outputText,
  url = (s) => 'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
const { decodeProcurementBoard, createProcurementSession } = await import(
  url(compile('it-procurement/client.ts').replace("'../it-manual/session'", JSON.stringify(url(compile('it-manual/session.ts')))))
);
let seq = 0;
const uuid = () => `33333333-3333-4333-8333-${String(++seq).padStart(12, '0')}`;
function fixture() {
  const now = '2026-11-01T16:05:00Z',
    ds = core.generateDataset({ today: '2026-11-02', now }),
    store = new core.MemoryStore(ds),
    svc = new core.PrimaService(store, () => now),
    it = ds.users.find((x) => x.id === 'u-it-ex1'),
    coo = ds.users.find((x) => x.opsTier === 'coo'),
    ceo = ds.users.find((x) => x.opsTier === 'ceo'),
    fin = ds.users.find((x) => x.department === 'finance' && x.financeRole === 'leader');
  ds.itPurchaseFinanceAuthorities = [
    { id: 'merdeka', version: 1, financeTeam: fin.financeTeam, configuredBy: 'synthetic-admin', configuredAt: '2026-10-01T00:00:00Z' },
  ];
  const proof = [{ id: 'proof', name: 'synthetic', mime: 'application/pdf', size: 1 }],
    p = {
      id: 'synthetic-purchase',
      ref: 'BUY-SYN',
      ownerId: 'merdeka',
      requestedBy: it.name,
      requestedById: it.id,
      at: now,
      reason: 'Synthetic equipment',
      items: [{ kind: 'LAPTOP', description: 'Synthetic laptop', qty: 2, unitPrice: 100 }],
      total: 200,
      status: 'finance',
      managerStep: { by: 'Manager', at: now, note: 'Need agreed' },
      cooStep: { by: coo.name, at: now, note: 'Approved', decision: 'approve', via: 'prima' },
      ceoStep: { by: ceo.name, at: now, note: 'Approved', decision: 'approve', via: 'prima' },
      quotes: ['Aaa', 'Bbb', 'Ccc'].map((supplier) => ({ supplier, amount: 200, ref: 'Q', proof, by: it.name, at: now })),
      online: [{ source: 'synthetic', amount: 200, ref: 'https://example.test/item', proof, by: it.name, at: now }],
      chosen: { index: 0, reason: 'Best' },
      finance: null,
      delivery: null,
      purRequestId: null,
      received: null,
    };
  ds.itPurchases = [p];
  const board = async (u) => decodeProcurementBoard(await svc.itAct(u, 'procurementBoard', {}), u.id),
    save = async (u, kind, payload) => {
      let pending = null;
      const session = createProcurementSession(
        u.id,
        (a, i) => svc.itAct(u, a, i),
        () => {},
        { read: () => pending, write: (p) => (pending = p), remove: () => (pending = null), claim: (fn) => fn() },
        uuid,
      );
      await session.save(kind, payload);
      return session.snapshot();
    };
  return { ds, svc, it, coo, ceo, fin, p, board, save };
}
const current = (f, u) => f.board(u).then((b) => b.rows[0]);
async function po(f) {
  const r = await current(f, f.fin),
    s = await f.save(f.fin, 'po', {
      purchaseId: r.purchaseId,
      expectedVersion: r.version,
      purchaseHash: r.purchaseHash,
      poRef: 'PO-SYN',
      issuedOn: '2026-11-02',
      evidence: 'Actual synthetic approved PO',
    });
  assert.equal(s.phase, 'done');
}
test('real gateway PO and partial receipt decode exact quote and quantity without fake paid state', async () => {
  const f = fixture(),
    initial = await current(f, f.fin);
  assert.equal(initial.approvedQuote.total, 200);
  await po(f);
  let r = await current(f, f.it);
  assert.equal(r.canRecordReceipt, true);
  assert.equal(
    (
      await f.save(f.it, 'receipt', {
        purchaseId: r.purchaseId,
        expectedVersion: r.version,
        ref: 'DO-ONE',
        receivedOn: '2026-11-02',
        qty: [1],
        location: 'Store',
        evidence: 'Synthetic signed delivery',
      })
    ).phase,
    'done',
  );
  r = await current(f, f.fin);
  assert.deepEqual(r.receivedQty, [1]);
  assert.deepEqual(r.outstandingQty, [1]);
  assert.equal(r.normalPaymentEligible, false);
  assert.equal(r.paidAmount, 0);
});
test('real gateway exact invoice and partial/full payment capabilities change only after evidence', async () => {
  const f = fixture();
  await po(f);
  let r = await current(f, f.it);
  await f.save(f.it, 'receipt', {
    purchaseId: r.purchaseId,
    expectedVersion: r.version,
    ref: 'DO-ALL',
    receivedOn: '2026-11-02',
    qty: [2],
    location: 'Store',
    evidence: 'Synthetic signed delivery',
  });
  r = await current(f, f.fin);
  await f.save(f.fin, 'invoice', {
    purchaseId: r.purchaseId,
    expectedVersion: r.version,
    ref: 'INV-SYN',
    invoiceOn: '2026-11-02',
    supplier: 'Aaa',
    amount: 200,
    qty: [2],
    unitPrices: [100],
    evidence: 'Synthetic invoice',
  });
  r = await current(f, f.fin);
  assert.equal(r.normalPaymentEligible, true);
  assert.equal(
    (
      await f.save(f.fin, 'payment', {
        purchaseId: r.purchaseId,
        expectedVersion: r.version,
        advanceId: null,
        ref: 'BANK-SYN',
        paidOn: '2026-11-02',
        amount: 200,
        evidence: 'Recorded synthetic voucher',
      })
    ).phase,
    'done',
  );
  assert.equal((await current(f, f.fin)).remainingAmount, 0);
});
test('real gateway separate COO then CEO capability IDs, no invented role approvals', async () => {
  const f = fixture();
  await po(f);
  let r = await current(f, f.it);
  await f.save(f.it, 'advance_request', {
    purchaseId: r.purchaseId,
    expectedVersion: r.version,
    amount: 50,
    reason: 'Supplier deposit',
    terms: 'Before dispatch',
  });
  let coo = await current(f, f.coo),
    ceo = await current(f, f.ceo);
  assert.equal(coo.allowedAdvanceDecisionIds.length, 1);
  assert.equal(ceo.allowedAdvanceDecisionIds.length, 0);
  await f.save(f.coo, 'advance_decision', {
    purchaseId: coo.purchaseId,
    expectedVersion: coo.version,
    advanceId: coo.allowedAdvanceDecisionIds[0],
    decision: 'approve',
    comment: 'COO reviewed separate exception',
  });
  ceo = await current(f, f.ceo);
  assert.equal(ceo.allowedAdvanceDecisionIds.length, 1);
  await f.save(f.ceo, 'advance_decision', {
    purchaseId: ceo.purchaseId,
    expectedVersion: ceo.version,
    advanceId: ceo.allowedAdvanceDecisionIds[0],
    decision: 'approve',
    comment: 'CEO reviewed separate exception',
  });
  r = await current(f, f.fin);
  assert.equal(r.payableAdvanceIds.length, 1);
  assert.equal(r.normalPaymentEligible, false);
});
