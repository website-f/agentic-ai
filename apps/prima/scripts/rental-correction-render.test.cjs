const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm'),
  ts = require('typescript');
const source = fs.readFileSync(path.resolve(__dirname, '../apps/web/src/views/RentalCorrections.tsx'), 'utf8'),
  hash = 'a'.repeat(64);
const b = () => ({
  serviceId: 'it-rental-correction',
  userId: 'u1',
  configuration: 'ready',
  problems: [],
  scopeNotice: 'Scoped',
  capabilities: { canPropose: true, isManager: false, isFinance: false },
  bills: [
    {
      id: 'b1',
      companyId: 'c1',
      period: '2026-11',
      invoiceRef: 'I1',
      total: 100,
      source: 'configured_rates',
      paid: false,
      expectedHash: hash,
      canPropose: true,
      blockedReason: null,
      replacementId: null,
    },
  ],
  assets: [],
  rates: [],
  requests: [
    {
      request: {
        id: 'q1',
        hash,
        reason: 'Reason',
        requestedById: 'other',
        originalId: 'b1',
        originalSnapshot: { total: 100 },
        proposedBill: { total: 90, invoiceRef: 'I2', lines: [], assetSnapshot: [] },
        rateSnapshot: { id: 'rate1', version: 1 },
      },
      revision: 2,
      state: 'awaiting_manager',
      blockedReason: null,
      reviews: [],
      canManagerReview: true,
      canManagerApprove: true,
      canFinanceReview: false,
      canCancel: false,
    },
  ],
  replacements: [
    {
      replacement: { id: 'r1', originalId: 'b1', bill: { total: 90, invoiceRef: 'I2' }, managerReviewId: 'm1', financeReviewId: 'f1' },
      expectedHash: hash,
      payment: null,
      canRecordPayment: true,
    },
  ],
});
function fixture(phase = 'editing') {
  let state = [],
    cursor = 0,
    board = b(),
    calls = [],
    closed = 0;
  const exports = {},
    jsx = (type, props) => ({ type, props });
  vm.runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    {
      exports,
      require: (id) => {
        if (id === '../SearchSelect') return { Select: 'select' };
        if (id === 'react')
          return {
            useState: (init) => {
              const i = cursor++;
              if (!(i in state)) state[i] = typeof init === 'function' ? init() : init;
              return [state[i], (v) => (state[i] = typeof v === 'function' ? v(state[i]) : v)];
            },
            useReducer: (_f, v) => [v, () => {}],
            useMemo: (fn) => fn(),
            useEffect() {},
          };
        if (id === 'react/jsx-runtime') return { jsx, jsxs: jsx };
        if (id === '../api')
          return {
            api: {
              itFinanceAct() {
                throw Error('Unexpected IO');
              },
            },
          };
        if (id === '../App') return { useApp: () => ({ me: { user: { id: 'u1' } } }) };
        if (id === '../ui')
          return { Loading: 'Loading', ErrorNotice: 'ErrorNotice', useLoad: () => ({ data: board, error: null, reload() {} }) };
        if (id === '../it-operations/display') return { amountSen: (v) => v * 100, ringgit: (n) => 'MYR ' + n / 100 };
        if (id === '../rental-correction/client')
          return {
            decodeRentalCorrectionBoard: (x) => x,
            rentalFingerprint: JSON.stringify,
            replacementEstimate() {
              throw Error('No preview');
            },
            createRentalSession: () => ({
              snapshot: () => ({ phase, pending: null, message: '' }),
              save: (kind, payload) => calls.push({ kind, payload }),
            }),
          };
        return {};
      },
    },
  );
  return {
    calls,
    get closed() {
      return closed;
    },
    setBoard: (x) => (board = x),
    allowed: exports.rentalChoiceAllowed,
    render: (choice, live = board) => {
      cursor = 0;
      return exports.RentalCorrectionEditor({ board: live, choice, onClose: () => closed++ });
    },
    panel: () => {
      cursor = 0;
      return exports.RentalCorrections();
    },
  };
}
const nodes = (t) => (Array.isArray(t) ? t.flatMap(nodes) : t && typeof t === 'object' ? [t, ...nodes(t.props?.children)] : []),
  text = (t) => (Array.isArray(t) ? t.map(text).join(' ') : t && typeof t === 'object' ? text(t.props?.children) : (t ?? ''));
const input = (t, label) =>
  nodes(nodes(t).find((n) => n.type === 'label' && text(n).startsWith(label))).find((n) => n.type === 'input' || n.type === 'select');
const set = (t, label, value) => input(t, label).props.onChange({ target: { value } }),
  confirm = (t) =>
    nodes(t)
      .find((n) => n.type === 'input' && n.props.type === 'checkbox')
      .props.onChange({ target: { checked: true } }),
  submit = (t) =>
    nodes(t)
      .find((n) => n.type === 'form')
      .props.onSubmit({ preventDefault() {} });
test('review action capability comes from exact server flag, not displayed role', () => {
  const f = fixture(),
    board = b();
  assert.equal(f.allowed(board, { kind: 'manager_review', id: 'q1' }), true);
  assert.equal(f.allowed(board, { kind: 'finance_review', id: 'q1' }), false);
  board.requests[0].canManagerReview = false;
  board.capabilities.isManager = true;
  assert.equal(f.allowed(board, { kind: 'manager_review', id: 'q1' }), false);
  board.configuration = 'setup_required';
  assert.equal(f.allowed(board, { kind: 'payment', id: 'r1' }), false);
});
test('Manager review submits exact immutable request revision/hash and explicit decision/note', () => {
  const f = fixture(),
    c = { kind: 'manager_review', id: 'q1' };
  let t = f.render(c);
  set(t, 'Review decision', 'approve');
  set(t, 'Review reason', 'Facts checked');
  t = f.render(c);
  confirm(t);
  t = f.render(c);
  submit(t);
  assert.equal(f.calls[0].kind, 'manager_review');
  assert.equal(f.calls[0].payload.id, 'q1');
  assert.equal(f.calls[0].payload.expectedHash, hash);
  assert.equal(f.calls[0].payload.expectedRevision, 2);
  assert.equal(f.calls[0].payload.decision, 'approve');
});
test('payment form uses replacement identity, not original bill ID, and no monetary execution', () => {
  const f = fixture(),
    c = { kind: 'payment', id: 'r1' };
  let t = f.render(c);
  assert.match(text(t), /does not initiate payment/);
  set(t, 'Actual payment reference', '  Recorded reference  ');
  t = f.render(c);
  confirm(t);
  t = f.render(c);
  submit(t);
  assert.equal(f.calls[0].payload.ref, 'Recorded reference');
  assert.equal(f.calls[0].payload.replacementId, 'r1');
  assert.equal(f.calls[0].payload.expectedHash, hash);
  assert.equal('originalId' in f.calls[0].payload, false);
  assert.equal('amount' in f.calls[0].payload, false);
});
test('editing review note clears confirmation; stale board cannot silently advance revision', () => {
  const f = fixture(),
    c = { kind: 'manager_review', id: 'q1' };
  let t = f.render(c);
  set(t, 'Review decision', 'approve');
  set(t, 'Review reason', 'First note');
  t = f.render(c);
  confirm(t);
  t = f.render(c);
  set(t, 'Review reason', 'Second note');
  t = f.render(c);
  submit(t);
  assert.equal(f.calls.length, 0);
  confirm(t);
  const next = b();
  next.requests[0].revision = 3;
  t = f.render(c, next);
  submit(t);
  assert.equal(f.calls.length, 0);
  assert.match(text(t), /cannot adopt the new version/);
});
test('wrong owner or withdrawn authority hides draft; cancel unsaved emits no mutation', () => {
  const f = fixture(),
    c = { kind: 'payment', id: 'r1' };
  f.render(c);
  const next = b();
  next.userId = 'u2';
  assert.match(text(f.render(c, next)), /draft details are hidden/);
  const g = fixture(),
    t = g.render(c);
  nodes(t)
    .find((n) => n.type === 'button' && text(n) === 'Cancel unsaved rental action')
    .props.onClick();
  assert.equal(g.closed, 1);
  assert.equal(g.calls.length, 0);
  const h = fixture();
  h.setBoard({ ...b(), userId: 'u2' });
  assert.equal(h.panel().type, 'Loading');
});
test('original and replacement display distinguish supersession from deletion or paid state', () => {
  const f = fixture(),
    board = b();
  board.bills[0].replacementId = 'r1';
  board.bills[0].canPropose = false;
  f.setBoard(board);
  const t = f.panel();
  assert.match(text(t), /Superseded by replacement r1; original is not payable/);
  assert.match(text(t), /original\s+b1\s+retained/);
  assert.match(text(t), /No payment reference recorded/);
});

test('uncertain editor can close without clearing or retrying its operation', () => {
  const f = fixture('uncertain'),
    t = f.render({ kind: 'payment', id: 'r1' });
  nodes(t)
    .find((n) => n.type === 'button' && text(n) === 'Close editor and preserve pending identity')
    .props.onClick();
  assert.equal(f.closed, 1);
  assert.equal(f.calls.length, 0);
});

test('blocked request allows Manager return but never approval', () => {
  const f = fixture(),
    board = b();
  board.requests[0].state = 'blocked';
  board.requests[0].canManagerApprove = false;
  f.setBoard(board);
  let t = f.render({ kind: 'manager_review', id: 'q1' });
  assert.equal(
    nodes(input(t, 'Review decision')).some((n) => n.type === 'option' && n.props.value === 'approve'),
    false,
  );
  set(t, 'Review decision', 'approve');
  set(t, 'Review reason', 'Forbidden stale approval');
  t = f.render({ kind: 'manager_review', id: 'q1' });
  confirm(t);
  t = f.render({ kind: 'manager_review', id: 'q1' });
  submit(t);
  assert.equal(f.calls.length, 0);
  set(t, 'Review decision', 'return');
  t = f.render({ kind: 'manager_review', id: 'q1' });
  confirm(t);
  t = f.render({ kind: 'manager_review', id: 'q1' });
  submit(t);
  assert.equal(f.calls[0].payload.decision, 'return');
});
