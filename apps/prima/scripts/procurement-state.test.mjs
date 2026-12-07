import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const compile = (p) =>
    ts.transpileModule(fs.readFileSync(new URL('../apps/web/src/' + p, import.meta.url), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
    }).outputText,
  url = (s) => 'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
const { decodeProcurementBoard, createProcurementSession, exactMoney, procurementAllowed } = await import(
  url(compile('it-procurement/client.ts').replace("'../it-manual/session'", JSON.stringify(url(compile('it-manual/session.ts')))))
);
const hash = 'a'.repeat(64),
  uuid = '12345678-1234-4123-8123-123456789abc',
  items = [{ index: 0, kind: 'LAPTOP', description: 'Synthetic item', qty: 2, unitPrice: 100 }],
  row = () => ({
    purchaseId: 'p1',
    ref: 'PUR-SYN',
    ownerId: 'merdeka',
    status: 'finance',
    source: 'approved_untracked',
    purchaseHash: hash,
    version: 0,
    packet: null,
    approvedQuote: { supplier: 'Synthetic supplier', total: 200, items },
    canIssuePO: true,
    canRecordReceipt: false,
    canCheckInvoice: false,
    canRequestAdvance: false,
    allowedAdvanceDecisionIds: [],
    payableAdvanceIds: [],
    normalPaymentEligible: false,
    canRecordPayment: false,
    receivedQty: null,
    outstandingQty: null,
    paidAmount: null,
    remainingAmount: null,
    problems: [],
  }),
  board = () => ({ serviceId: 'it-procurement', userId: 'u1', configuration: 'ready', problems: [], rows: [row()] });
test('owner/readiness/capability malformed and foreign boards fail closed', () => {
  assert.equal(decodeProcurementBoard(board(), 'u1').rows.length, 1);
  for (const p of [{ userId: 'u2' }, { configuration: 'setup_required' }])
    assert.throws(() => decodeProcurementBoard({ ...board(), ...p }, 'u1'));
  for (const p of [
    { canIssuePO: 'yes' },
    { approvedQuote: null },
    { canCheckInvoice: true },
    { allowedAdvanceDecisionIds: ['missing'] },
    { purchaseHash: 'bad' },
  ]) {
    const b = board();
    Object.assign(b.rows[0], p);
    assert.throws(() => decodeProcurementBoard(b, 'u1'));
  }
});
test('duplicate record IDs and impossible money never render as real records', () => {
  const b = board();
  b.rows.push(row());
  assert.throws(() => decodeProcurementBoard(b, 'u1'));
  for (const total of [NaN, Infinity, -1, 1.001]) {
    const b = board();
    b.rows[0].approvedQuote.total = total;
    assert.throws(() => decodeProcurementBoard(b, 'u1'));
  }
});
test('legacy nullable quantities and amounts stay unknown rather than false zero', () => {
  const b = board();
  Object.assign(b.rows[0], {
    source: 'legacy_unverified',
    approvedQuote: null,
    canIssuePO: false,
    receivedQty: null,
    outstandingQty: null,
    paidAmount: null,
    remainingAmount: null,
  });
  assert.equal(decodeProcurementBoard(b, 'u1').rows[0].paidAmount, null);
  b.rows[0].paidAmount = 0;
  assert.throws(() => decodeProcurementBoard(b, 'u1'));
});
test('money parser preserves cents and bounded maximum without missing-to-zero', () => {
  for (const [v, n] of [
    ['0', 0],
    ['12.34', 12.34],
    ['100000000.00', 100000000],
  ])
    assert.equal(exactMoney(v), n);
  for (const v of ['', '1e2', '1.001', '-1', '100000000.01', 'NaN']) assert.throws(() => exactMoney(v));
});
function fixture(reply) {
  let pending = null;
  const calls = [],
    marker = { read: () => pending, write: (p) => (pending = p), remove: () => (pending = null), claim: (fn) => fn() },
    call = async (a, i) => {
      calls.push({ a, i });
      return reply(a, i);
    },
    session = createProcurementSession(
      'u1',
      call,
      () => {},
      marker,
      () => uuid,
    );
  return { calls, marker, session, call };
}
const receipt = (i, kind = 'po', extra = {}) => ({
  serviceId: 'it-procurement',
  userId: 'u1',
  requestId: i.requestId,
  kind,
  terminal: 'committed',
  recordId: 'p1',
  version: 1,
  ...extra,
});
test('save binds exact action/version and retires only matching committed receipt', async () => {
  const f = fixture((a, i) => receipt(i));
  await f.session.save('po', {
    purchaseId: 'p1',
    expectedVersion: 0,
    purchaseHash: hash,
    poRef: 'SYN',
    issuedOn: '2026-11-01',
    evidence: 'Synthetic',
  });
  assert.equal(f.calls[0].a, 'issuePurchaseOrder');
  assert.equal(f.calls[0].i.requestId, uuid);
  assert.equal(f.calls[0].i.expectedVersion, 0);
  assert.equal(f.marker.read(), null);
});
test('wrong owner/service/kind receipt preserves unresolved UUID', async () => {
  for (const patch of [{ userId: 'u2' }, { serviceId: 'other' }, { kind: 'payment' }, { requestId: 'other' }]) {
    const f = fixture((a, i) => receipt(i, 'po', patch));
    await f.session.save('po', {});
    assert.equal(f.session.snapshot().phase, 'uncertain');
    assert.equal(f.marker.read().requestId, uuid);
  }
});
test('lost response reload uses original receipt identity, never resends new action', async () => {
  const f = fixture((a, i) => {
    if (a === 'issuePurchaseOrder') throw Error('Lost');
    return receipt(i);
  });
  await f.session.save('po', {});
  f.session.dispose();
  const session = createProcurementSession('u1', f.call, () => {}, f.marker);
  session.start();
  await session.recover();
  assert.deepEqual(
    f.calls.map((x) => x.a),
    ['issuePurchaseOrder', 'procurementReceipt'],
  );
  assert.equal(f.calls[1].i.requestId, uuid);
  assert.equal(session.snapshot().phase, 'done');
});
test('absent receipt stays uncertain until explicit durable abandon tombstone', async () => {
  const f = fixture((a, i) =>
    a === 'issuePurchaseOrder'
      ? Promise.reject(Error('Lost'))
      : a === 'procurementReceipt'
        ? { serviceId: 'it-procurement', userId: 'u1', requestId: i.requestId, kind: 'po', found: false }
        : receipt(i, 'po', { terminal: 'rejected', recordId: null, version: null, message: 'Cancelled unresolved attempt' }),
  );
  await f.session.save('po', {});
  await f.session.recover();
  assert.equal(f.session.snapshot().phase, 'uncertain');
  await f.session.cancelPending();
  assert.equal(f.calls[2].a, 'procurementAbandon');
  assert.equal(f.marker.read(), null);
  assert.equal(f.session.snapshot().phase, 'editing');
});
test('same-page repeat and cross-session pending cannot dispatch another purchase mutation', async () => {
  let finish;
  const f = fixture((a, i) => new Promise((r) => (finish = () => r(receipt(i)))));
  const first = f.session.save('po', {});
  await f.session.save('po', {});
  const other = createProcurementSession('u1', f.call, () => {}, f.marker);
  await other.save('po', {});
  assert.equal(f.calls.length, 1);
  finish();
  await first;
});
test('delayed claim after disposal cannot send', async () => {
  let claim;
  const f = fixture((a, i) => receipt(i));
  f.marker.claim = (fn) => new Promise((r) => (claim = () => r(fn())));
  const p = f.session.save('po', {});
  f.session.dispose();
  claim();
  await p;
  assert.equal(f.calls.length, 0);
});
import { HttpApi } from './http-test-loader.mjs';
test('procurement transport pins owner before POST and rejects changed account after result', async () => {
  const old = global.fetch,
    a = new HttpApi('https://synthetic.invalid');
  let id = 'a',
    calls = [];
  a.ready = async () => ({ ms: { account: () => ({ homeAccountId: id, tenantId: 't', localAccountId: id }) } });
  a.bearer = async () => 'synthetic';
  global.fetch = async (u) => {
    calls.push(u);
    return {
      ok: true,
      json: async () => (u.endsWith('/me') ? { user: { id: 'u1' } } : ((id = 'b'), { serviceId: 'it-procurement', userId: 'u1' })),
    };
  };
  try {
    await assert.rejects(a.itProcurementAct('u1', 'procurementBoard', {}), /Sign-in changed/);
    assert.equal(calls.length, 2);
    await assert.rejects(a.itProcurementAct('u1', 'sendMail', {}));
    assert.equal(calls.length, 2);
  } finally {
    global.fetch = old;
  }
});

function tracked() {
  const b = board(),
    r = b.rows[0];
  Object.assign(r, {
    source: 'tracked',
    version: 1,
    approvedQuote: null,
    canIssuePO: false,
    receivedQty: [0],
    outstandingQty: [2],
    paidAmount: 0,
    remainingAmount: 200,
    packet: {
      id: 'p1',
      version: 1,
      po: {
        id: 'po1',
        revision: 1,
        issuedOn: '2026-11-01',
        ref: 'PO1',
        supplier: 'Synthetic supplier',
        currency: 'MYR',
        total: 200,
        items,
        evidence: 'Synthetic evidence',
        byId: 'fin',
        at: '2026-11-01T00:00:00Z',
      },
      receipts: [],
      invoiceChecks: [],
      advances: [
        {
          id: 'adv1',
          poId: 'po1',
          poRevision: 1,
          supplier: 'Synthetic supplier',
          amount: 50,
          reason: 'Deposit',
          terms: 'Before delivery',
          byId: 'it',
          at: '2026-11-01T00:00:00Z',
          coo: null,
          ceo: null,
        },
      ],
      payments: [],
    },
  });
  return b;
}
test('exact packet/PO/date/advance binding is validated before approval display', () => {
  assert.equal(decodeProcurementBoard(tracked(), 'u1').rows.length, 1);
  for (const mutate of [
    (r) => (r.packet.id = 'other'),
    (r) => (r.canIssuePO = true),
    (r) => (r.packet.po.issuedOn = '2026-02-30'),
    (r) => (r.packet.po.revision = 2),
    (r) => (r.packet.po.evidence = ''),
    (r) => (r.packet.advances[0].poId = 'other'),
    (r) => (r.packet.advances[0].poRevision = 2),
    (r) => (r.packet.advances[0].supplier = 'other'),
  ]) {
    const b = tracked();
    mutate(b.rows[0]);
    assert.throws(() => decodeProcurementBoard(b, 'u1'));
  }
});
test('duplicate advance IDs and inconsistent payment flags are refused', () => {
  for (const mutate of [
    (r) => r.packet.advances.push({ ...r.packet.advances[0] }),
    (r) => (r.allowedAdvanceDecisionIds = ['adv1', 'adv1']),
    (r) => (r.payableAdvanceIds = ['adv1', 'adv1']),
    (r) => (r.canRecordPayment = true),
    (r) => (r.normalPaymentEligible = true),
  ]) {
    const b = tracked();
    mutate(b.rows[0]);
    assert.throws(() => decodeProcurementBoard(b, 'u1'));
  }
});
