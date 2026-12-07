const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm'),
  ts = require('typescript');
const source = fs.readFileSync(path.resolve(__dirname, '../apps/web/src/views/ItManual.tsx'), 'utf8');
const base = {
  serviceId: 'it-manual',
  configuration: 'ready',
  userId: 'u1',
  canCreate: true,
  canCreateAsset: false,
  canCheck: false,
  staff: [{ id: 'u-person', name: 'Verified Synthetic Person' }],
  itStaff: [{ id: 'u-it', name: 'Synthetic IT' }],
  companies: [{ id: 'co1', name: 'Synthetic Company' }],
  jobs: [{ id: 'j1', title: 'Synthetic IT job' }],
  onboarding: [],
  accounts: [],
  connection: 'not_connected',
};
function fixture(board = base) {
  let cursor = 0,
    state = [],
    calls = [],
    closed = 0;
  const jsx = (type, props) => ({ type, props: props || {} }),
    exports = {};
  function useState(initial) {
    const i = cursor++;
    if (!(i in state)) state[i] = typeof initial === 'function' ? initial() : initial;
    return [state[i], (v) => (state[i] = typeof v === 'function' ? v(state[i]) : v)];
  }
  const code = ts.transpileModule(source + '\nexport {ManualEditor as TestEditor,GuidanceUpdate as TestGuidance,Select as TestSelect};', {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(code, {
    exports,
    require: (id) => {
      if (id === '../SearchSelect') return { Select: 'select' };
      if (id === 'react') return { useState, useReducer: (_f, v) => useState(v), useMemo: (fn) => useState(fn)[0], useEffect() {} };
      if (id === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
      if (id === '../it-corrections/client') return { correctionVisible: () => false };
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
        return { Chip: 'Chip', ErrorNotice: 'ErrorNotice', Loading: 'Loading', useLoad: () => ({ data: board, error: null, reload() {} }) };
      if (id === '../it-manual/session')
        return {
          manualMarker: () => ({}),
          ManualSession: class {
            snapshot() {
              return { phase: 'editing', pending: null, receipt: null, message: '' };
            }
            save(kind, payload, id, expectedVersion) {
              calls.push({ kind, payload, id, expectedVersion });
            }
            start() {}
            dispose() {}
          },
        };
      return {};
    },
  });
  return {
    calls,
    get closed() {
      return closed;
    },
    render: (kind) => {
      cursor = 0;
      return exports.TestEditor({ kind, board, onClose: () => closed++ });
    },
    panel: (mode) => {
      cursor = 0;
      return exports.ItManualPanel({ mode });
    },
    guidance: (record, defaultCheck) => {
      cursor = 0;
      return exports.TestGuidance({ record, board, check: true, defaultCheck, onClose: () => closed++ });
    },
    select: exports.TestSelect,
    visible: exports.manualItVisible,
    decode: exports.decodeManualBoard,
  };
}
function nodes(x) {
  if (!x || typeof x !== 'object') return [];
  if (Array.isArray(x)) return x.flatMap(nodes);
  return [x, ...nodes(x.props?.children)];
}
function text(x) {
  if (typeof x === 'string') return x;
  if (Array.isArray(x)) return x.map(text).join('');
  return x && typeof x === 'object' ? text(x.props?.children) : '';
}
function input(tree, label, value) {
  const n = nodes(tree).find((n) => n.type === 'label' && text(n).startsWith(label));
  assert.ok(n, label);
  const el = nodes(n).find((n) => n.type === 'input' || n.type === 'select');
  el.props.onChange({ target: { value } });
}
function choose(tree, label, value) {
  const n = nodes(tree).find((n) => n.props?.label === label);
  assert.ok(n, label);
  n.props.onChange(value);
}
function submit(tree) {
  nodes(tree)
    .find((n) => n.type === 'form')
    .props.onSubmit({ preventDefault() {} });
}
test('intake uses selected stable staff identity rather than freely typed matching names', () => {
  const f = fixture();
  let t = f.render('intake');
  choose(t, 'Existing authorized staff identity (optional)', 'u-person');
  t = f.render('intake');
  input(t, 'Job title', 'Synthetic role');
  input(t, 'Joining / leaving date', '2026-11-02');
  choose(t, 'Responsible IT staff', 'u-it');
  t = f.render('intake');
  submit(t);
  assert.equal(f.calls[0].payload.personUserId, 'u-person');
  assert.equal(f.calls[0].payload.personName, 'Verified Synthetic Person');
  assert.equal(f.calls[0].payload.ownerStaffId, 'u-it');
});
test('unlinked intake is explicitly not a verified staff account and cancel writes nothing', () => {
  const f = fixture();
  const t = f.render('intake');
  assert.match(text(t), /Unlinked person name.*not a verified staff account/);
  nodes(t)
    .find((n) => n.type === 'button' && text(n) === 'Close')
    .props.onClick();
  assert.equal(f.closed, 1);
  assert.equal(f.calls.length, 0);
});
test('SharePoint guidance accepts pending URL with scoped owner and job IDs, no external call', () => {
  const f = fixture();
  let t = f.render('guidance');
  input(t, 'SharePoint guidance record name', 'Synthetic guidance');
  choose(t, 'Responsible IT staff', 'u-it');
  choose(t, 'Site owner (optional authorized staff)', 'u-person');
  choose(t, 'Related existing IT job (optional)', 'j1');
  input(t, 'Record note / setup needed', 'URL will be supplied');
  t = f.render('guidance');
  submit(t);
  assert.equal(f.calls[0].payload.url, null);
  assert.equal(f.calls[0].payload.jobId, 'j1');
  assert.equal(f.calls[0].payload.siteOwnerUserId, 'u-person');
});
test('manual device intake is existing stock, no invented purchase/cost/rental payload', () => {
  const f = fixture();
  let t = f.render('asset');
  assert.match(text(t), /No purchase, cost, payment or rental record/);
  for (const [k, v] of [
    ['Asset tag', 'SYN-1'],
    ['Serial number', 'SYN-SERIAL'],
    ['Model', 'Synthetic device'],
    ['Current location', 'IT store'],
  ])
    input(t, k, v);
  t = f.render('asset');
  submit(t);
  assert.equal(f.calls[0].payload.boughtOn, null);
  for (const k of ['cost', 'purchaseId', 'rentalRate', 'payment']) assert.equal(k in f.calls[0].payload, false);
});
test('server capability controls asset creation and read-only views have no create controls', () => {
  let f = fixture({ ...base, canCreate: false });
  assert.equal(
    nodes(f.panel('systems')).some((n) => n.type === 'button'),
    false,
  );
  f = fixture(base);
  assert.equal(
    nodes(f.panel('assets')).some((n) => n.type === 'button'),
    false,
  );
  f = fixture({ ...base, canCreateAsset: true });
  assert.match(text(f.panel('assets')), /Register existing device/);
});
test('manual board identity and connection capability fail closed', () => {
  const f = fixture();
  assert.throws(() => f.decode({ ...base, userId: 'other' }, 'u1'));
  assert.throws(() => f.decode({ ...base, connection: 'connected' }, 'u1'));
  assert.throws(() => f.decode({ ...base, staff: [{ name: 'No stable identity' }] }, 'u1'));
});

test('previous-user board is hidden immediately while new identity options load', () => {
  const f = fixture({ ...base, userId: 'other', staff: [{ id: 'private', name: 'PRIVATE_OTHER_USER' }] });
  const t = f.panel('intake');
  assert.equal(t.type, 'Loading');
  assert.doesNotMatch(text(t), /PRIVATE_OTHER_USER/);
});

const guidance = (overrides = {}) => ({
  id: 'g1',
  name: 'Synthetic guidance',
  manual: {
    kind: 'guidance',
    version: 4,
    state: 'guidance_given',
    connection: 'not_connected',
    siteOwnerUserId: 'u-person',
    itResponsibleId: 'u-it',
    siteUrl: null,
    nextReviewOn: null,
    jobId: null,
    evidence: 'Synthetic evidence',
    guidanceNote: 'Synthetic',
    guidanceById: 'u-it',
    checkedById: null,
    ...overrides,
  },
});
test('guidance checker cannot check own guidance or own responsible work', () => {
  for (const overrides of [{ guidanceById: 'u1' }, { itResponsibleId: 'u1' }]) {
    const f = fixture({ ...base, canCheck: true, accounts: [guidance(overrides)] });
    assert.doesNotMatch(text(f.panel('systems')), /Independently check evidence/);
  }
  const f = fixture({ ...base, canCheck: true, accounts: [guidance()] });
  assert.match(text(f.panel('systems')), /Independently check evidence/);
});
test('guidance evidence update binds exact record version and explicit check intent', () => {
  const f = fixture({ ...base, canCheck: true });
  let t = f.guidance(guidance(), true);
  input(t, 'Work / review note', 'Independent synthetic review');
  t = f.guidance(guidance(), true);
  submit(t);
  assert.equal(f.calls[0].id, 'g1');
  assert.equal(f.calls[0].expectedVersion, 4);
  assert.equal(f.calls[0].payload.state, 'manually_checked');
  assert.equal(f.calls[0].payload.evidence, 'Synthetic evidence');
});
test('record-guidance intent does not silently default to independent approval', () => {
  const f = fixture({ ...base, canCheck: true });
  let t = f.guidance(guidance(), false);
  input(t, 'Work / review note', 'Recorded more guidance');
  t = f.guidance(guidance(), false);
  submit(t);
  assert.equal(f.calls[0].payload.state, 'guidance_given');
});

test('asset capability and job choices reject malformed server values', () => {
  const f = fixture();
  assert.throws(() => f.decode({ ...base, canCreateAsset: 'yes' }, 'u1'));
  assert.throws(() => f.decode({ ...base, jobs: [{ id: 'j1', title: 4 }] }, 'u1'));
});

test('manual panel does not broaden Finance Director or unlinked staff visibility', () => {
  const f = fixture();
  assert.equal(f.visible({ role: 'pwvsb_officer', department: 'finance' }), false);
  assert.equal(f.visible({ role: 'company_manager', department: null }), false);
  assert.equal(f.visible({ role: 'pwvsb_officer', department: 'it', itRole: 'executive' }), true);
  assert.equal(f.visible({ role: 'pwvsb_officer', department: 'audit' }), true);
  assert.equal(f.visible({ role: 'pwvsb_officer', opsTier: 'ceo' }), true);
  assert.equal(f.visible({ role: 'pwvsb_officer', opsTier: 'coo', integration: true }), false);
});

test('missing database protection is setup-required, not ready or merely read-only', () => {
  const f = fixture({ ...base, configuration: 'setup_required', canCreate: false, canCreateAsset: false, canCheck: false });
  assert.match(text(f.panel('systems')), /Setup required.*No saving or checking/);
  assert.throws(() => f.decode({ ...base, configuration: 'setup_required' }, 'u1'));
});

test('manual select accessible name equals visible label, excluding changing option text', () => {
  const f = fixture();
  for (const label of ['Responsible IT staff', 'Related existing IT job (optional)', 'Existing authorized staff identity (optional)']) {
    const t = f.select({ label, value: 'u-it', onChange() {}, items: [{ id: 'u-it', name: 'Synthetic IT', title: 'Changing title' }] });
    const select = nodes(t).find((n) => n.type === 'select');
    assert.equal(t.type, 'label');
    assert.equal(t.props.children[0], label);
    assert.equal(select.props['aria-label'], label);
    assert.doesNotMatch(select.props['aria-label'], /Synthetic|Changing|Choose/);
  }
});
