const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  vm = require('node:vm'),
  ts = require('typescript');
const read = (p) => fs.readFileSync('apps/web/src/' + p, 'utf8'),
  compile = (s) =>
    ts.transpileModule(s, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } })
      .outputText;
const client = {};
vm.runInNewContext(compile(read('it-procurement/client.ts')), { exports: client, require: () => ({}), localStorage: {}, navigator: {} });
const hash = 'a'.repeat(64),
  row = () => ({
    purchaseId: 'p1',
    ref: 'PUR-SYN',
    ownerId: 'merdeka',
    status: 'finance',
    source: 'tracked',
    purchaseHash: hash,
    version: 1,
    approvedQuote: null,
    packet: {
      id: 'p1',
      version: 1,
      po: {
        id: 'po1',
        ref: 'PO1',
        issuedOn: '2026-11-01',
        supplier: 'Synthetic',
        currency: 'MYR',
        total: 200,
        items: [{ index: 0, kind: 'LAPTOP', description: 'Synthetic item', qty: 2, unitPrice: 100 }],
      },
      receipts: [],
      invoiceChecks: [],
      advances: [{ id: 'a1', amount: 50, reason: 'Synthetic', terms: 'Synthetic', coo: null, ceo: null }],
      payments: [],
    },
    canIssuePO: false,
    canRecordReceipt: true,
    canCheckInvoice: true,
    canRequestAdvance: true,
    allowedAdvanceDecisionIds: ['a1'],
    payableAdvanceIds: [],
    normalPaymentEligible: false,
    canRecordPayment: false,
    receivedQty: [0],
    outstandingQty: [2],
    paidAmount: 0,
    remainingAmount: 200,
    problems: [],
  }),
  board = () => ({ serviceId: 'it-procurement', userId: 'u1', configuration: 'ready', problems: [], rows: [row()] });
function harness() {
  let state = [],
    cursor = 0,
    calls = [],
    closed = 0,
    phase = 'editing';
  const exports = {},
    jsx = (type, props) => ({ type, props: props || {} });
  vm.runInNewContext(compile(read('views/ItProcurement.tsx')), {
    exports,
    Intl,
    require: (id) =>
      id === 'react'
        ? {
            useState(v) {
              const i = cursor++;
              if (!(i in state)) state[i] = typeof v === 'function' ? v() : v;
              return [state[i], (v) => (state[i] = typeof v === 'function' ? v(state[i]) : v)];
            },
            useEffect() {},
            useMemo: (fn) => fn(),
            useReducer: () => [0, () => {}],
          }
        : id === 'react/jsx-runtime'
          ? { jsx, jsxs: jsx }
          : id === '../it-procurement/client'
            ? client
            : id === '../ui'
              ? { ErrorNotice: 'ErrorNotice', Loading: 'Loading' }
              : {},
  });
  const session = {
    snapshot: () => ({ phase, pending: phase === 'uncertain' ? { requestId: 'pending' } : null }),
    save: (kind, payload) => calls.push({ kind, payload }),
  };
  return {
    calls,
    payload: exports.procurementPayload,
    setPhase: (p) => (phase = p),
    get closed() {
      return closed;
    },
    render(kind, b = board()) {
      cursor = 0;
      return exports.ProcurementEditor({ board: b, row: b.rows[0], kind, session, onClose: () => closed++ });
    },
  };
}
const nodes = (t) => (!t || typeof t !== 'object' ? [] : Array.isArray(t) ? t.flatMap(nodes) : [t, ...nodes(t.props?.children)]),
  text = (t) =>
    typeof t === 'string' || typeof t === 'number'
      ? String(t)
      : Array.isArray(t)
        ? t.map(text).join(' ')
        : t && typeof t === 'object'
          ? text(t.props?.children)
          : '',
  set = (t, label, value) =>
    nodes(t)
      .find((n) => n.props?.['aria-label'] === label)
      .props.onChange({ target: { value } }),
  confirm = (t) =>
    nodes(t)
      .find((n) => n.type === 'input' && n.props.type === 'checkbox')
      .props.onChange({ target: { checked: true } }),
  submit = (t) =>
    nodes(t)
      .find((n) => n.type === 'form')
      .props.onSubmit({ preventDefault() {} });
test('invoice payload carries actual date, each quantity/unit price and trimmed evidence', () => {
  const h = harness(),
    r = row(),
    p = h.payload(r, 'invoice', {
      ref: ' INV ',
      date: '2026-11-01',
      supplier: ' Synthetic ',
      amount: '200',
      qty0: '2',
      unitPrice0: '100',
      evidence: ' Doc-1 ',
    });
  assert.equal(p.invoiceOn, '2026-11-01');
  assert.deepEqual(JSON.parse(JSON.stringify(p.unitPrices)), [100]);
  assert.equal(p.evidence, 'Doc-1');
  assert.equal(p.expectedVersion, 1);
  assert.throws(() => h.payload(r, 'invoice', { ref: 'I', date: '2026-11-01', supplier: 'S', amount: '200', qty0: '2', evidence: 'E' }));
});
test('advance decisions require exact current allowed ID, not a guessed displayed role', () => {
  const h = harness(),
    r = row();
  assert.equal(h.payload(r, 'advance_decision', { advanceId: 'a1', decision: 'approve', comment: ' Reviewed ' }).comment, 'Reviewed');
  for (const v of [
    { advanceId: 'other', decision: 'approve', comment: 'yes' },
    { advanceId: 'a1', decision: 'other', comment: 'yes' },
  ])
    assert.throws(() => h.payload(r, 'advance_decision', v));
  r.allowedAdvanceDecisionIds = [];
  assert.throws(() => h.payload(r, 'advance_decision', { advanceId: 'a1', decision: 'approve', comment: 'yes' }));
});
test('normal and advance payment controls require separate server capabilities', () => {
  const h = harness(),
    r = row(),
    v = { advanceId: 'normal', ref: 'PAY', date: '2026-11-01', amount: '200', evidence: 'Recorded voucher' };
  assert.throws(() => h.payload(r, 'payment', v));
  r.canRecordPayment = true;
  r.normalPaymentEligible = true;
  assert.equal(h.payload(r, 'payment', v).advanceId, null);
  r.normalPaymentEligible = false;
  r.payableAdvanceIds = ['a1'];
  assert.equal(h.payload(r, 'payment', { ...v, advanceId: 'a1', amount: '50' }).advanceId, 'a1');
  assert.throws(() => h.payload(r, 'payment', v));
});
test('actual receipt editor freezes version, requires review, does not adopt newer board', () => {
  const h = harness();
  let t = h.render('receipt');
  for (const [l, v] of [
    ['Actual delivery reference', 'DO1'],
    ['Actual receipt date', '2026-11-01'],
    ['Evidence reference', 'Document1'],
    ['Actual goods location', 'Store1'],
    ['Actual quantity for item 1', '1'],
  ])
    set(t, l, v);
  t = h.render('receipt');
  submit(t);
  assert.equal(h.calls.length, 0);
  confirm(t);
  t = h.render('receipt');
  const changed = board();
  changed.rows[0].version = 2;
  submit(h.render('receipt', changed));
  assert.equal(h.calls.length, 0);
  assert.match(text(h.render('receipt', changed)), /The purchase changed since you opened this/);
});
test('actual receipt submission preserves partial quantity and no invented dates', () => {
  const h = harness();
  let t = h.render('receipt');
  assert.equal(nodes(t).find((n) => n.props?.['aria-label'] === 'Actual receipt date').props.value, '');
  for (const [l, v] of [
    ['Actual delivery reference', ' DO1 '],
    ['Actual receipt date', '2026-11-01'],
    ['Evidence reference', ' Document1 '],
    ['Actual goods location', ' Store1 '],
    ['Actual quantity for item 1', '1'],
  ])
    set(t, l, v);
  t = h.render('receipt');
  confirm(t);
  submit(h.render('receipt'));
  assert.equal(h.calls[0].payload.qty[0], 1);
  assert.equal(h.calls[0].payload.location, 'Store1');
  assert.equal(h.calls[0].payload.expectedVersion, 1);
});
test('account switch hides draft; uncertain close preserves pending operation', () => {
  const h = harness();
  h.render('receipt');
  const b = board();
  b.userId = 'other';
  assert.match(text(h.render('receipt', b)), /Open the purchase again/);
  const g = harness();
  g.setPhase('uncertain');
  const t = g.render('receipt');
  nodes(t)
    .find((n) => n.type === 'button' && text(n) === 'Close editor and preserve pending identity')
    .props.onClick();
  assert.equal(g.closed, 1);
  assert.equal(g.calls.length, 0);
});
test('dedicated navigation does not fetch generic IT board; legacy paid/receive shortcuts removed', () => {
  const app = read('App.tsx'),
    view = read('views/ItProcurement.tsx'),
    old = read('views/ItPilot.tsx');
  assert.match(app, /case 'it-procurement':/);
  assert.match(app, /n\.view === 'it-procurement'/);
  assert.match(view, /api\.itProcurementAct\(owner,'procurementBoard'/);
  assert.doesNotMatch(view, /api\.itBoard\(/);
  assert.doesNotMatch(old, /step\('finance', \{ paidRef|step\('receive'/);
  assert.match(old, /Open IT purchase fulfilment/);
});
