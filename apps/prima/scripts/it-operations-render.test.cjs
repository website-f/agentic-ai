const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm'),
  ts = require('typescript');
const root = path.resolve(__dirname, '../apps/web/src');
const base = () => ({
  serviceId: 'it-manual',
  userId: 'u1',
  configuration: 'ready',
  problems: [],
  canSetRates: false,
  canPrepareBill: true,
  canRecordHistory: true,
  canInspect: true,
  ratesVersion: 3,
  rentRule: { months: 36, noPriceMonthly: 300 },
  rateVersions: [
    {
      id: 'rate-3',
      version: 3,
      effectiveOn: '2026-11-01',
      currency: 'MYR',
      monthly: { LAPTOP: 15.15 },
      evidence: 'Synthetic approval',
      note: 'Synthetic',
      byId: 'manager',
      at: '2026-11-01',
    },
  ],
  companies: [{ id: 'c1', name: 'Synthetic Company' }],
  jobs: [{ id: 'j1', title: 'Assigned inspection job' }],
  assets: [
    {
      id: 'a1',
      tag: 'SYN-1',
      model: 'Synthetic laptop',
      kind: 'LAPTOP',
      ownerId: 'c1',
      status: 'in_use',
      billingVersion: 'hash-a1',
      billingEligible: true,
      buyingPrice: 3600,
      inspectionVersion: 4,
      inspectionReviewStatus: null,
      lastInspectionOn: null,
      nextInspectionOn: null,
      inspectionState: 'initial_check_needed',
      lastCondition: null,
    },
  ],
  bills: [],
  inspections: [],
});
function fixture(board = base()) {
  let cursor = 0,
    state = [],
    calls = [],
    closed = 0;
  // The office lists these records in its DataTable (P107): the stub below draws each row's cells and row end in place.
  const jsx = (type, props) => (type && type.inline ? type(props || {}) : { type, props: props || {} });
  const useState = (initial) => {
    const i = cursor++;
    if (!(i in state)) state[i] = typeof initial === 'function' ? initial() : initial;
    return [state[i], (v) => (state[i] = typeof v === 'function' ? v(state[i]) : v)];
  };
  const cache = {};
  function load(p) {
    if (cache[p]) return cache[p];
    const exports = {};
    cache[p] = exports;
    const code = ts.transpileModule(fs.readFileSync(p, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    vm.runInNewContext(code, {
      exports,
      require: (id) => {
        if (id === '../SearchSelect') return { Select: 'select' };
        if (id === '../DataTable')
          return {
            DataTable: Object.assign(
              (t) => ({
                type: 'div',
                props: {
                  children: [
                    t.label,
                    ...(t.rows.length
                      ? t.rows.map((r) => ({
                          type: 'div',
                          props: { children: [...t.columns.map((col) => (col.render ? col.render(r) : col.value ? col.value(r) : null)), t.rowEnd ? t.rowEnd(r) : null] },
                        }))
                      : [t.empty ?? null]),
                  ],
                },
              }),
              { inline: true },
            ),
          };
        if (id === 'react') return { useState, useReducer: (_f, v) => useState(v), useMemo: (fn) => useState(fn)[0], useEffect() {} };
        if (id === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
        if (id === '../App') return { useApp: () => ({ me: { user: { id: 'u1' } } }) };
        if (id === '../api')
          return {
            api: {
              itManualAct() {
                throw Error('Unexpected I/O');
              },
            },
          };
        if (id === '../ui')
          return {
            Chip: 'Chip',
            ErrorNotice: 'ErrorNotice',
            Loading: 'Loading',
            useLoad: () => ({ data: board, error: null, reload() {} }),
          };
        if (id === '../it-manual/session')
          return {
            manualMarker: () => ({}),
            ManualSession: class {
              snapshot() {
                return { phase: 'editing', pending: null, message: '' };
              }
              save(kind, payload) {
                calls.push({ kind, payload });
              }
            },
          };
        return load(path.resolve(path.dirname(p), id + '.ts'));
      },
    });
    return exports;
  }
  const mod = load(path.join(root, 'views/ItOperations.tsx'));
  return {
    calls,
    replaceBoard(value) {
      board = value;
    },
    get closed() {
      return closed;
    },
    editor(kind, assetId) {
      cursor = 0;
      return mod.OperationEditor({ kind, board, assetId, onClose: () => closed++ });
    },
    panel(mode) {
      cursor = 0;
      return mod.ItOperations({ mode });
    },
  };
}
const nodes = (x) => (Array.isArray(x) ? x.flatMap(nodes) : !x || typeof x !== 'object' ? [] : [x, ...nodes(x.props?.children)]);
const text = (x) =>
  Array.isArray(x)
    ? x.map(text).join(' ')
    : x == null || typeof x === 'boolean'
      ? ''
      : typeof x === 'object'
        ? text(x.props?.children)
        : String(x);
function field(t, label, value) {
  const l = nodes(t).find((n) => n.type === 'label' && text(n).startsWith(label));
  assert.ok(l, label);
  const input = nodes(l).find((n) => ['input', 'select'].includes(n.type));
  assert.ok(input, label);
  input.props.onChange({ target: { value } });
}
function submit(t) {
  nodes(t)
    .find((n) => n.type === 'form')
    .props.onSubmit({ preventDefault() {} });
}
test('Manager capability alone exposes rates; doers prepare bills and overseers stay read-only', () => {
  let f = fixture();
  assert.doesNotMatch(text(f.panel('billing')), /Set Manager rental rates/);
  assert.match(text(f.panel('billing')), /Prepare rental bill/);
  f = fixture({ ...base(), canSetRates: true });
  assert.match(text(f.panel('billing')), /Set Manager rental rates/);
  for (const role of ['monitor', 'approver', 'overseer']) {
    f = fixture({ ...base(), canSetRates: false, canPrepareBill: false, canRecordHistory: false, canInspect: false });
    assert.equal(nodes(f.panel('billing')).filter((n) => n.type === 'button').length, 0, role);
  }
});
test('unknown prior inspections show initial-check need, not a fabricated date or approval', () => {
  const f = fixture();
  const t = f.panel('inspection');
  assert.match(text(t), /Initial inspection needed.*history unknown/);
  assert.match(text(t), /Last inspection:\s+Unknown/);
  assert.match(text(t), /Recording alone is not acceptance/);
  assert.doesNotMatch(text(t), /healthy.*approved/i);
});
test('rates save exact version and explicit actual decimals; blank device rates omitted', () => {
  const f = fixture({ ...base(), canSetRates: true });
  let t = f.editor('rental_rates');
  for (const [k, v] of [
    ['Effective date', '2026-11-01'],
    ['Laptop monthly rate', '15.15'],
    ['Reason / rate note', 'Actual approved rate'],
    ['Evidence reference', 'Synthetic rate document'],
  ])
    field(t, k, v);
  t = f.editor('rental_rates');
  submit(t);
  assert.equal(f.calls[0].kind, 'rental_rates');
  assert.equal(f.calls[0].payload.expectedVersion, 3);
  assert.equal(f.calls[0].payload.monthly.LAPTOP, 15.15);
  assert.equal(Object.keys(f.calls[0].payload.monthly).length, 1);
});
test('bill form requires explicit selected asset and pins rate/hash; never marks paid', () => {
  const f = fixture();
  let t = f.editor('rental_bill');
  field(t, 'Verified company', 'c1');
  field(t, 'Billing month', '2026-11');
  field(t, 'Billing / invoice reference', 'SYN-INV');
  field(t, 'Evidence reference', 'Synthetic bill');
  field(t, 'Rent from', 'rates');
  t = f.editor('rental_bill');
  const c = nodes(t).find((n) => n.type === 'input' && n.props.type === 'checkbox');
  assert.ok(c);
  c.props.onChange({ target: { checked: true } });
  t = f.editor('rental_bill');
  assert.match(text(t), /Calculated preview:\s+RM 15.15/);
  submit(t);
  const p = f.calls[0].payload;
  assert.equal(p.rateId, 'rate-3');
  assert.equal(p.assetRefs[0].version, 'hash-a1');
  assert.equal('paid' in p, false);
  assert.equal('amount' in p, false);
});
test('historical amounts remain separately evidenced rather than guessed rates or paid amounts', () => {
  const f = fixture();
  let t = f.editor('rental_history');
  for (const [k, v] of [
    ['Verified company', 'c1'],
    ['Billing month', '2026-10'],
    ['Billing / invoice reference', 'OLD-1'],
    ['Actual existing bill amount', '123.45'],
    ['Historical record note', 'Manual source record'],
    ['Evidence reference', 'Synthetic old invoice'],
  ])
    field(t, k, v);
  t = f.editor('rental_history');
  submit(t);
  assert.equal(f.calls[0].payload.amount, 123.45);
  assert.equal('rateId' in f.calls[0].payload, false);
  assert.equal('paid' in f.calls[0].payload, false);
  assert.match(text(t), /sets no rate and records no payment/);
});
test('inspection captures exact asset version, condition, evidence and follow-up, not approval', () => {
  const f = fixture();
  let t = f.editor('asset_inspection', 'a1');
  for (const [k, v] of [
    ['Assigned IT job for independent checking', 'j1'],
    ['Inspection date', '2026-11-01'],
    ['Observed condition', 'attention'],
    ['Health and condition findings', 'Fan noisy'],
    ['Follow-up action', 'Repair job J-1'],
    ['Evidence reference', 'Synthetic inspection note'],
  ])
    field(t, k, v);
  t = f.editor('asset_inspection', 'a1');
  submit(t);
  const p = f.calls[0].payload;
  assert.equal(p.expectedVersion, 4);
  assert.equal(p.jobId, 'j1');
  assert.equal(p.condition, 'attention');
  assert.equal(p.followUp, 'Repair job J-1');
  assert.equal('approved' in p, false);
});
test('previous-owner operational records are hidden immediately during new account reload', () => {
  const f = fixture({ ...base(), userId: 'other', companies: [{ id: 'private', name: 'PRIVATE' }] });
  const t = f.panel('billing');
  assert.equal(t.type, 'Loading');
  assert.doesNotMatch(text(t), /PRIVATE/);
});
test('pre-submit Cancel does not save financial or inspection records', () => {
  for (const kind of ['rental_rates', 'rental_bill', 'rental_history', 'asset_inspection']) {
    const f = fixture();
    const t = f.editor(kind, 'a1');
    nodes(t)
      .find((n) => n.type === 'button' && text(n) === 'Close')
      .props.onClick();
    assert.equal(f.closed, 1);
    assert.equal(f.calls.length, 0);
  }
});
test('historical and configured bill snapshots are read without payment controls or rate recomputation', () => {
  const b = base();
  b.bills = [
    {
      id: 'b1',
      companyId: 'c1',
      period: '2026-10',
      invoiceRef: 'OLD-1',
      total: 500,
      source: 'historical_record',
      currency: 'MYR',
      rateId: null,
      rateVersion: null,
      rateEffectiveOn: null,
      lines: [],
      assetSnapshot: [],
      evidence: 'Actual original invoice',
      note: 'Captured',
      issuedAt: '2026-11-01',
      createdById: 'it',
      paid: null,
    },
  ];
  const f = fixture(b);
  const t = f.panel('billing');
  assert.match(text(t), /RM 500.00/);
  assert.match(text(t), /No payment recorded/);
  assert.doesNotMatch(text(t), /Record payment|Issue the bill/);
});
test('unsafe/attention conditions remain explicit risks despite scheduled date; disposed history is non-actionable', () => {
  for (const condition of ['unsafe', 'attention']) {
    const b = base();
    b.assets[0] = {
      ...b.assets[0],
      lastCondition: condition,
      inspectionState: 'scheduled',
      nextInspectionOn: '2027-05-01',
      inspectionReviewStatus: 'recorded_unreviewed',
    };
    const t = fixture(b).panel('inspection');
    assert.match(text(t), condition === 'unsafe' ? /Unsafe condition recorded/ : /Condition needs attention/);
    assert.match(text(t), /independent job check pending/);
  }
  const b = base();
  b.assets[0].status = 'disposed';
  const t = fixture(b).panel('inspection');
  assert.match(text(t), /Disposed, history retained; no inspection action/);
  assert.equal(nodes(t).filter((n) => n.type === 'button').length, 0);
});
test('no eligible assigned job blocks inspection submission; checker acceptance is distinct from recorded evidence', () => {
  const b = base();
  b.jobs = [];
  let t = fixture(b).editor('asset_inspection', 'a1');
  assert.match(text(t), /Ask the IT Manager to assign/);
  assert.equal(nodes(t).find((n) => n.type === 'button' && n.props.type === 'submit').props.disabled, true);
  b.assets[0].inspectionReviewStatus = 'linked_job_accepted';
  t = fixture(b).panel('inspection');
  assert.match(text(t), /Linked IT job accepted; observation is not condition certification/);
});
test('maximum legacy amount is displayed as unverified with no assumed currency/payment', () => {
  const b = base();
  b.bills = [
    {
      id: 'legacy',
      companyId: 'c1',
      period: '2026-10',
      invoiceRef: 'LEGACY',
      total: 100000000,
      source: 'legacy_unverified',
      currency: null,
      rateId: null,
      rateVersion: null,
      lines: [],
      assetSnapshot: [],
      paid: { ref: 'old', at: '2026-10-01' },
    },
  ];
  const t = fixture(b).panel('billing');
  assert.match(text(t), /100,000,000.00/);
  assert.match(text(t), /currency\/provenance unverified/);
  assert.match(text(t), /Legacy payment fields are unverified/);
  assert.doesNotMatch(text(t), /RM 100,000,000/);
});

test('background rate/asset refresh cannot silently rebase an old draft version', () => {
  for (const kind of ['rental_rates', 'asset_inspection', 'rental_bill']) {
    const initial = base(),
      f = fixture(initial);
    let t = f.editor(kind, 'a1');
    if (kind === 'rental_rates') field(t, 'Laptop monthly rate', '20');
    const changed = {
      ...initial,
      ratesVersion: 4,
      assets: initial.assets.map((a) => ({ ...a, inspectionVersion: 5, billingVersion: 'new-hash' })),
    };
    f.replaceBoard(changed);
    t = f.editor(kind, 'a1');
    assert.match(text(t), /draft keeps its original version/);
    submit(t);
    assert.equal(f.calls.length, 0);
    assert.equal(nodes(t).find((n) => n.type === 'fieldset').props.disabled, true);
    nodes(t)
      .find((n) => n.type === 'button' && text(n) === 'Discard draft and reload current records')
      .props.onClick();
    assert.equal(f.closed, 1);
  }
});

test('staff work-plan label follows six-month health inspections, not yearly checks', () => {
  const s = fs.readFileSync(path.join(root, 'views/ItPlan.tsx'), 'utf8');
  assert.match(s, /check: 'Six-month health inspection'/);
  assert.doesNotMatch(s, /Yearly check|annual check/i);
});
test('unverified replacement state displays historical amount, never effective payable balance', () => {
  const b = base();
  b.bills = [
    {
      id: 'old',
      companyId: 'c1',
      period: '2026-11',
      invoiceRef: 'OLD',
      total: 100,
      source: 'configured_rates',
      currency: 'MYR',
      rateId: 'r1',
      rateVersion: 1,
      rateEffectiveOn: '2026-11-01',
      lines: [],
      assetSnapshot: [],
      paid: null,
      rentalCorrectionState: 'unverified',
    },
  ];
  const t = fixture(b).panel('billing');
  assert.match(text(t), /Historical stored amount 100.00/);
  assert.match(text(t), /protected state or current company assignment is unavailable/);
  assert.match(text(t), /not a verified effective or currently payable amount/);
});
test('bill from the buying price: price over 36 months, no rate id; no price is RM300; paid in full is not offered', () => {
  const f = fixture();
  let t = f.editor('rental_bill');
  field(t, 'Verified company', 'c1');
  field(t, 'Billing month', '2026-11');
  field(t, 'Billing / invoice reference', 'SYN-INV');
  field(t, 'Evidence reference', 'Synthetic bill');
  t = f.editor('rental_bill');
  nodes(t)
    .find((n) => n.type === 'input' && n.props.type === 'checkbox')
    .props.onChange({ target: { checked: true } });
  t = f.editor('rental_bill');
  assert.match(text(t), /RM 100.00 a month, month 1 of 36/);
  assert.match(text(t), /Calculated preview:\s+RM 100.00/);
  submit(t);
  const p = f.calls[0].payload;
  assert.equal(p.basis, 'buying_price');
  assert.equal('rateId' in p, false);
  assert.equal(p.assetRefs[0].version, 'hash-a1');
  const old = base();
  old.assets[0].buyingPrice = null;
  let g = fixture(old);
  t = g.editor('rental_bill');
  field(t, 'Verified company', 'c1');
  field(t, 'Billing month', '2026-11');
  t = g.editor('rental_bill');
  assert.match(text(t), /RM 300.00 a month, month 1 of 36 \(no buying price\)/);
  const full = base();
  full.bills = Array.from({ length: 36 }, (_, i) => ({
    id: 'b' + i,
    companyId: 'c1',
    period: `${2023 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`,
    invoiceRef: 'OLD' + i,
    total: 100,
    currency: 'MYR',
    source: 'buying_price',
    lines: [],
    assetSnapshot: [{ id: 'a1', tag: 'SYN-1', kind: 'LAPTOP', ownerId: 'c1', status: 'in_use', version: 'x' }],
    rateId: null,
    rateVersion: null,
  }));
  g = fixture(full);
  t = g.editor('rental_bill');
  field(t, 'Verified company', 'c1');
  field(t, 'Billing month', '2026-11');
  t = g.editor('rental_bill');
  assert.match(text(t), /paid in full/);
});
