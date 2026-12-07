const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('fs'),
  path = require('path'),
  vm = require('vm'),
  ts = require('typescript');
const source = fs.readFileSync(path.resolve(__dirname, '../apps/web/src/views/ItCorrections.tsx'), 'utf8');
const keys = { asset: ['serial', 'model', 'location', 'warrantyTo'], system: ['name', 'note'], intake: ['on', 'jobTitle', 'personName'] };
const row = (kind = 'asset') => ({
  kind,
  id: 'r1',
  label: 'Synthetic record',
  expectedHash: 'a'.repeat(64),
  version: 0,
  canEdit: true,
  blockedReason: null,
  editableFields: keys[kind],
  fields:
    kind === 'asset'
      ? { serial: 'S1', model: 'Model', location: 'Store', warrantyTo: null }
      : kind === 'system'
        ? { name: 'Existing system', note: 'Old note' }
        : { on: '2026-11-02', jobTitle: 'Technician', personName: 'Linked staff' },
  cleanup: { provenance: 'unknown', archiveEligible: false },
});
const base = (r) => ({
  serviceId: 'it-manual',
  userId: 'u1',
  configuration: 'ready',
  problems: [],
  scopeNotice: 'Existing company scope only',
  rows: [r],
});
function fixture(r = row()) {
  let board = base(r),
    state = [],
    cursor = 0,
    calls = [],
    closed = 0;
  const jsx = (type, props) => ({ type, props }),
    exports = {};
  vm.runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    {
      exports,
      require: (id) => {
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
              itManualAct() {
                throw Error('Unexpected I/O');
              },
            },
          };
        if (id === '../App') return { useApp: () => ({ me: { user: { id: 'u1' } } }) };
        if (id === '../ui')
          return { Loading: 'Loading', ErrorNotice: 'ErrorNotice', useLoad: () => ({ data: board, error: null, reload() {} }) };
        if (id === '../it-corrections/client')
          return {
            correctionFields: keys,
            decodeCorrectionBoard: (x) => x,
            correctionFingerprint: (b, r) => JSON.stringify([b.userId, b.configuration, r]),
            createCorrectionSession: () => ({
              snapshot: () => ({ phase: 'editing', pending: null, message: '' }),
              save: (kind, payload) => calls.push({ kind, payload }),
            }),
          };
        return {};
      },
    },
  );
  return {
    preview: (r) => exports.CleanupPreview({ row: r }),
    calls,
    get closed() {
      return closed;
    },
    setBoard: (b) => (board = b),
    render: (next = r) => {
      cursor = 0;
      return exports.CorrectionEditor({ board, row: next, onClose: () => closed++ });
    },
    panel: () => {
      cursor = 0;
      return exports.ItCorrections({ mode: 'assets' });
    },
  };
}
const nodes = (t) => (Array.isArray(t) ? t.flatMap(nodes) : t && typeof t === 'object' ? [t, ...nodes(t.props?.children)] : []);
const text = (t) => (Array.isArray(t) ? t.map(text).join(' ') : t && typeof t === 'object' ? text(t.props?.children) : (t ?? ''));
function set(t, label, value) {
  const l = nodes(t).find((n) => n.type === 'label' && text(n).startsWith(label));
  assert.ok(l, label);
  nodes(l)
    .find((n) => n.type === 'input')
    .props.onChange({ target: { value } });
}
const confirm = (t) =>
  nodes(t)
    .find((n) => n.type === 'input' && n.props.type === 'checkbox')
    .props.onChange({ target: { checked: true } });
const submit = (t) =>
  nodes(t)
    .find((n) => n.type === 'form')
    .props.onSubmit({ preventDefault() {} });
test('asset correction sends exact admitted hash, no identity/payment fields and explicit unknown warranty', () => {
  const r = row(),
    f = fixture(r);
  let t = f.render();
  set(t, 'Model', 'Corrected model');
  set(t, 'Correction reason', 'Checked asset label');
  t = f.render();
  confirm(t);
  t = f.render();
  submit(t);
  assert.equal(f.calls[0].payload.expectedHash, r.expectedHash);
  assert.equal(f.calls[0].payload.warrantyTo, null);
  assert.equal(f.calls[0].payload.model, 'Corrected model');
  for (const k of ['ownerId', 'companyId', 'purchaseId', 'payment', 'tag']) assert.equal(k in f.calls[0].payload, false);
});
test('linked person name stays readonly and unchanged in payload', () => {
  const r = row('intake');
  r.editableFields = ['on', 'jobTitle'];
  const f = fixture(r);
  let t = f.render();
  assert.equal(
    nodes(t)
      .filter((n) => n.type === 'input')
      .some((n) => n.props.value === 'Linked staff'),
    false,
  );
  set(t, 'Job title', 'Corrected title');
  set(t, 'Correction reason', 'Recorded title correction');
  t = f.render();
  confirm(t);
  t = f.render();
  submit(t);
  assert.equal(f.calls[0].payload.personName, 'Linked staff');
});
test('reviewed system name stays readonly while permitted note correction remains available', () => {
  const r = row('system');
  r.editableFields = ['note'];
  const f = fixture(r);
  let t = f.render();
  assert.match(text(t), /read-only; separate identity or reviewed-system governance applies/);
  set(t, 'Descriptive system note', 'Correct note');
  set(t, 'Correction reason', 'Descriptive correction');
  t = f.render();
  confirm(t);
  t = f.render();
  submit(t);
  assert.equal(f.calls[0].payload.name, 'Existing system');
  assert.equal(f.calls[0].payload.note, 'Correct note');
});
test('any field edit clears previous explicit confirmation', () => {
  const f = fixture();
  let t = f.render();
  set(t, 'Correction reason', 'Reason');
  t = f.render();
  confirm(t);
  t = f.render();
  set(t, 'Location', 'New location');
  t = f.render();
  submit(t);
  assert.equal(f.calls.length, 0);
});
test('new hash or field authority cannot silently rebase draft', () => {
  const r = row(),
    f = fixture(r);
  let t = f.render();
  set(t, 'Correction reason', 'Original reason');
  t = f.render();
  confirm(t);
  t = f.render({ ...r, expectedHash: 'b'.repeat(64) });
  submit(t);
  assert.equal(f.calls.length, 0);
  assert.match(text(t), /old draft cannot adopt/);
});
test('authority loss and wrong-owner board immediately hide previous descriptive data', () => {
  const r = row(),
    f = fixture(r);
  f.render();
  const denied = f.render({ ...r, canEdit: false });
  assert.doesNotMatch(text(denied), /Synthetic record|S1|Model/);
  const g = fixture();
  g.setBoard({ ...base(r), userId: 'other' });
  assert.equal(g.panel().type, 'Loading');
});
test('cancel before save emits no operation and no archive/delete controls exist', () => {
  const f = fixture(),
    t = f.render();
  nodes(t)
    .find((n) => n.type === 'button' && text(n) === 'Cancel unsaved correction')
    .props.onClick();
  assert.equal(f.closed, 1);
  assert.equal(f.calls.length, 0);
  assert.equal(
    nodes(t).some((n) => n.type === 'button' && /Archive|Delete|Grant|Pay/.test(text(n))),
    false,
  );
});

test('cleanup preview keeps unknown provenance and protected dependencies read-only', () => {
  const r = row();
  r.cleanup = {
    entryOrigin: 'manual',
    provenance: 'unknown',
    archiveEligible: false,
    dependencyCompleteness: 'unknown',
    reasons: ['immutable_request_receipts_present', 'purchase_link'],
  };
  const f = fixture(),
    t = f.preview(r);
  assert.match(text(t), /Provenance: UNKNOWN/);
  assert.match(text(t), /does not establish whether this is real or test data/);
  assert.match(text(t), /independent IT Lead/);
  assert.match(text(t), /Immutable request receipts/);
  assert.equal(
    nodes(t).some((n) => ['button', 'input', 'form'].includes(n.type)),
    false,
  );
  assert.equal(f.calls.length, 0);
});
