const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm'),
  ts = require('typescript');
const root = path.resolve(__dirname, '../apps/web/src');
const flags = () => ({
  edit: false,
  submit: false,
  cancel: false,
  technical: false,
  collectDetails: false,
  selfDetails: false,
  approveCos: false,
  approveHead: false,
  reviewHandoff: false,
  requestDelegation: false,
});
const request = () => ({
  id: 'r1',
  workflow: 'onboard',
  subject: { kind: 'existing_user', id: 'staff' },
  subjectLabel: 'Synthetic staff',
  targetUserId: 'staff',
  companyId: 'co1',
  createdById: 'hr',
  createdAt: '2026-11-01',
  version: 4,
  hash: 'a'.repeat(64),
  proposedRole: 'guard',
  startOn: '2026-11-02',
  reason: 'Synthetic intake',
  status: 'submitted',
  technical: {
    tenantId: 'tenant',
    oid: 'oid',
    upnLabel: 'synthetic@example.invalid',
    evidenceRef: 'Synthetic evidence',
    recordedById: 'lead',
    delegationId: null,
  },
  selfDetails: null,
  collectedDetails: null,
  technicalVerification: 'unverified',
  setupProblems: [],
  approvals: { cos: false, companyHead: false, dual: false, hrReview: false },
  derivedState: 'awaiting_scope_approvals',
  can: flags(),
  reviews: [],
});
const base = () => ({
  serviceId: 'hr-it-intake',
  userId: 'u1',
  configuration: 'ready',
  problems: [],
  trustedTenantId: '11111111-1111-4111-8111-111111111111',
  bindingEnabled: false,
  directoryVerificationConfigured: false,
  capabilities: { canCreate: true, isHr: true, isLead: false, isManager: false, isCos: false },
  companies: [{ id: 'co1', name: 'Synthetic company' }],
  subjects: [{ kind: 'existing_user', id: 'staff', name: 'Synthetic staff', companyId: 'co1' }],
  executives: [{ id: 'exec', name: 'Synthetic executive' }],
  requests: [],
  delegations: [],
});
function fixture(board = base()) {
  let cursor = 0,
    state = [],
    calls = [],
    closed = 0;
  const jsx = (type, props) => ({ type, props: props || {} }),
    useState = (initial) => {
      const i = cursor++;
      if (!(i in state)) state[i] = typeof initial === 'function' ? initial() : initial;
      return [state[i], (v) => (state[i] = typeof v === 'function' ? v(state[i]) : v)];
    };
  const cache = {};
  function load(p) {
    if (cache[p]) return cache[p];
    const exports = {};
    cache[p] = exports;
    vm.runInNewContext(
      ts.transpileModule(fs.readFileSync(p, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
      }).outputText,
      {
        exports,
        require: (id) => {
          if (id === '../SearchSelect') return { Select: 'select' };
          if (id === 'react') return { useState, useReducer: (_f, v) => useState(v), useMemo: (fn) => useState(fn)[0], useEffect() {} };
          if (id === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
          if (id === '../App') return { useApp: () => ({ me: { user: { id: 'u1' } } }) };
          if (id === '../api')
            return {
              api: {
                hrItAct() {
                  throw Error('No I/O');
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
              ManualSession: class {
                snapshot() {
                  return { phase: 'editing', message: '', pending: null };
                }
                save(kind, payload) {
                  calls.push({ kind, payload });
                }
              },
              validManualId: () => true,
            };
          if (id === '../hr-it/client') {
            const mod = load(path.join(root, 'hr-it/client.ts'));
            return {
              ...mod,
              hrMarker: () => ({}),
              createHrSession: () => ({
                snapshot: () => ({ phase: 'editing', pending: null, message: '' }),
                save: (kind, payload) => calls.push({ kind, payload }),
              }),
            };
          }
          // The office's ? help beside the title (P121) is a .tsx with its own catalogue; nothing to render here.
          if (id === '../sop/SopHelp') return { SopHelp: () => null };
          return load(path.resolve(path.dirname(p), id + '.ts'));
        },
      },
    );
    return exports;
  }
  const mod = load(path.join(root, 'views/HrItIntake.tsx'));
  return {
    calls,
    replaceBoard: (b) => (board = b),
    panel() {
      cursor = 0;
      return mod.HrItIntake();
    },
    editor(selection, r = board.requests[0], d = board.delegations[0]) {
      cursor = 0;
      return mod.HrEditor({ board, selection, request: r, delegation: d, onClose: () => closed++ });
    },
    get closed() {
      return closed;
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
  input.props.onChange({ target: { value } });
}
function confirm(t) {
  nodes(t)
    .find((n) => n.type === 'input' && n.props.type === 'checkbox')
    .props.onChange({ target: { checked: true } });
}
function submit(t) {
  nodes(t)
    .find((n) => n.type === 'form')
    .props.onSubmit({ preventDefault() {} });
}
test('four actors receive only exact server action flags and no linked/applied controls', () => {
  for (const flag of ['selfDetails', 'approveCos', 'approveHead', 'reviewHandoff']) {
    const b = base();
    b.capabilities.canCreate = false;
    const r = request();
    r.can[flag] = true;
    b.requests = [r];
    const t = fixture(b).panel();
    const buttons = nodes(t)
      .filter((n) => n.type === 'button')
      .map(text);
    assert.equal(buttons.length, 1);
    assert.doesNotMatch(buttons.join(' '), /Activate|Apply access|Link account|Grant role/);
    assert.match(text(t), /No Microsoft account is verified/);
  }
});
test('HR creation uses authoritative company-bound subject and ordinary role, never a typed identity', () => {
  const f = fixture();
  let t = f.editor({ kind: 'request' });
  for (const [k, v] of [
    ['Company scope', 'co1'],
    ['Existing authoritative staff / HR person', 'existing_user|staff'],
    ['Proposed ordinary role', 'guard'],
    ['Effective joining / leaving date', '2026-11-02'],
    ['Coordination reason', 'Synthetic hiring'],
  ])
    field(t, k, v);
  t = f.editor({ kind: 'request' });
  confirm(t);
  t = f.editor({ kind: 'request' });
  submit(t);
  assert.equal(f.calls[0].payload.subject.id, 'staff');
  assert.equal(f.calls[0].payload.companyId, 'co1');
  assert.equal('entraOid' in f.calls[0].payload, false);
});
test('confirmation resets on subsequent scope edit, preventing old confirmation approving new input', () => {
  const f = fixture();
  let t = f.editor({ kind: 'request' });
  confirm(t);
  t = f.editor({ kind: 'request' });
  field(t, 'Coordination reason', 'Changed after confirmation');
  t = f.editor({ kind: 'request' });
  submit(t);
  assert.equal(f.calls.length, 0);
  assert.equal(nodes(t).find((n) => n.type === 'input' && n.props.type === 'checkbox').props.checked, false);
});
test('CoS and head review submit exact distinct approval kind/version with comment, never HR activation', () => {
  for (const approvalKind of ['cos', 'company_head']) {
    const b = base(),
      r = request();
    r.can[approvalKind === 'cos' ? 'approveCos' : 'approveHead'] = true;
    b.requests = [r];
    const f = fixture(b),
      sel = { kind: 'scope_review', approvalKind };
    let t = f.editor(sel);
    field(t, 'Scope decision', 'approve');
    field(t, 'Review comment', 'Reviewed exact scope');
    t = f.editor(sel);
    confirm(t);
    t = f.editor(sel);
    submit(t);
    assert.equal(f.calls[0].payload.approvalKind, approvalKind);
    assert.equal(f.calls[0].payload.expectedVersion, 4);
    assert.equal('apply' in f.calls[0].payload, false);
  }
});
test('scope/version refresh blocks old draft instead of silently adopting updated authority', () => {
  const b = base(),
    r = request();
  r.can.edit = true;
  b.requests = [r];
  const f = fixture(b),
    sel = { kind: 'edit' };
  let t = f.editor(sel);
  field(t, 'Coordination reason', 'Original draft');
  f.replaceBoard({ ...b, requests: [{ ...r, version: 5, hash: 'b'.repeat(64) }] });
  t = f.editor(sel);
  assert.match(text(t), /cannot silently adopt a new version/);
  submit(t);
  assert.equal(f.calls.length, 0);
});
test('loss of current request authority hides previous editor details and allows recovery reload', () => {
  const b = base(),
    r = request();
  r.can.edit = true;
  b.requests = [r];
  const f = fixture(b),
    sel = { kind: 'edit' };
  f.editor(sel);
  f.replaceBoard({ ...b, requests: [] });
  const t = f.editor(sel);
  assert.match(text(t), /previous details are hidden/);
  assert.doesNotMatch(text(t), /Synthetic staff|synthetic@example/);
});
test('collection-only executive form cannot enter tenant/object ID or invent another delegation task', () => {
  const b = base(),
    r = request();
  b.capabilities = { ...b.capabilities, canCreate: false, isHr: false };
  r.can.collectDetails = true;
  b.requests = [r];
  b.delegations = [
    {
      id: 'd1',
      requestId: r.id,
      targetKey: 'existing_user:staff',
      delegateId: 'u1',
      task: 'collect_identity_details',
      expiresAt: '2099-01-01T00:00:00Z',
      version: 2,
      status: 'approved',
      authorityCurrent: true,
      canApprove: false,
      canRevoke: false,
    },
  ];
  const f = fixture(b),
    sel = { kind: 'collection' };
  let t = f.editor(sel);
  assert.doesNotMatch(text(t), /Proposed immutable Microsoft object ID/);
  for (const [k, v] of [
    ['Microsoft sign-in label', 'staff@example.invalid'],
    ['Evidence reference', 'Synthetic evidence'],
    ['Current Manager-approved exact task', 'd1'],
  ])
    field(t, k, v);
  t = f.editor(sel);
  confirm(t);
  t = f.editor(sel);
  submit(t);
  assert.equal(f.calls[0].payload.delegationId, 'd1');
  assert.equal('oid' in f.calls[0].payload, false);
  assert.equal('tenantId' in f.calls[0].payload, false);
});
test('expired/revoked delegation refuses submit even when board action flag has not refreshed', () => {
  const b = base(),
    r = request();
  r.can.technical = true;
  b.requests = [r];
  b.capabilities.isHr = false;
  b.delegations = [
    {
      id: 'd1',
      requestId: r.id,
      targetKey: 'existing_user:staff',
      delegateId: 'u1',
      task: 'prepare_link_request',
      expiresAt: '2000-01-01T00:00:00Z',
      version: 2,
      status: 'approved',
      authorityCurrent: true,
    },
  ];
  const f = fixture(b),
    sel = { kind: 'technical' };
  let t = f.editor(sel);
  for (const [k, v] of [
    ['Microsoft sign-in label', 'staff@example.invalid'],
    ['Evidence reference', 'Synthetic evidence'],
    ['Proposed immutable Microsoft object ID', '22222222-2222-4222-8222-222222222222'],
    ['Current Manager-approved exact task', 'd1'],
  ])
    field(t, k, v);
  t = f.editor(sel);
  confirm(t);
  t = f.editor(sel);
  submit(t);
  assert.equal(f.calls.length, 0);
});
test('staff self-details have no role/company/OID field and no external verification claim', () => {
  const b = base(),
    r = request();
  r.can.selfDetails = true;
  b.requests = [r];
  const t = fixture(b).editor({ kind: 'self_details' });
  assert.doesNotMatch(text(t), /Proposed ordinary role|Company scope|Proposed immutable Microsoft object ID/);
  assert.match(text(t), /not directory verification/);
});
test('Manager delegation decision binds delegation version, not request version', () => {
  const b = base(),
    r = request();
  b.requests = [r];
  b.delegations = [
    {
      id: 'd1',
      requestId: 'r1',
      version: 2,
      task: 'collect_identity_details',
      delegateId: 'exec',
      expiresAt: '2099-01-01',
      canApprove: true,
      canRevoke: false,
    },
  ];
  const f = fixture(b),
    sel = { kind: 'delegation_decision', decision: 'approve' };
  let t = f.editor(sel);
  field(t, 'Manager delegation review comment', 'Reviewed bounded task');
  t = f.editor(sel);
  confirm(t);
  t = f.editor(sel);
  submit(t);
  assert.equal(f.calls[0].payload.expectedVersion, 2);
  assert.equal(f.calls[0].payload.delegationId, 'd1');
  assert.equal('id' in f.calls[0].payload, false);
});
test('old-user board hides all records immediately during account switch', () => {
  const b = base();
  b.userId = 'other';
  b.requests = [request()];
  const t = fixture(b).panel();
  assert.equal(t.type, 'Loading');
  assert.doesNotMatch(text(t), /Synthetic staff/);
});
test('cancel unsubmitted draft sends no operation', () => {
  const f = fixture(),
    t = f.editor({ kind: 'request' });
  nodes(t)
    .find((n) => n.type === 'button' && text(n) === 'Cancel draft')
    .props.onClick();
  assert.equal(f.closed, 1);
  assert.equal(f.calls.length, 0);
});
test('authorized repeated subject across two companies is selected only inside the chosen exact company', () => {
  const b = base();
  b.companies.push({ id: 'co2', name: 'Second authorized company' });
  b.subjects.push({ ...b.subjects[0], companyId: 'co2' });
  const f = fixture(b);
  let t = f.editor({ kind: 'request' });
  field(t, 'Company scope', 'co2');
  t = f.editor({ kind: 'request' });
  const labels = nodes(t).filter((n) => n.type === 'label' && text(n).startsWith('Existing authoritative'));
  assert.equal(nodes(labels).filter((n) => n.type === 'option' && n.props.value === 'existing_user|staff').length, 1);
  for (const [k, v] of [
    ['Existing authoritative staff / HR person', 'existing_user|staff'],
    ['Proposed ordinary role', 'guard'],
    ['Effective joining / leaving date', '2026-11-02'],
    ['Coordination reason', 'Authorized second company'],
  ])
    field(t, k, v);
  t = f.editor({ kind: 'request' });
  confirm(t);
  t = f.editor({ kind: 'request' });
  submit(t);
  assert.equal(f.calls[0].payload.companyId, 'co2');
  assert.equal(f.calls[0].payload.subject.id, 'staff');
});
test('every HR select has an exact visible accessible name independent of option text', () => {
  const seen = new Set();
  for (const kind of ['request', 'edit', 'technical', 'collection', 'scope_review', 'delegation_request']) {
    const b = base(),
      r = request();
    for (const k of Object.keys(r.can)) r.can[k] = true;
    b.requests = [r];
    const t = fixture(b).editor({ kind, approvalKind: 'cos' });
    for (const label of nodes(t).filter((n) => n.type === 'label')) {
      const select = nodes(label).find((n) => n.type === 'select');
      if (!select) continue;
      const visible = label.props.children[0];
      assert.equal(typeof visible, 'string');
      assert.equal(select.props['aria-label'], visible);
      seen.add(visible);
    }
  }
  assert.deepEqual(
    [...seen].sort(),
    [
      'Workflow',
      'Company scope',
      'Existing authoritative staff / HR person',
      'Proposed ordinary role',
      'Current Manager-approved exact task',
      'Scope decision',
      'Authorized IT executive',
      'Exact bounded task',
    ].sort(),
  );
});
test('browser scope assertion waits for committed receipt after asynchronous lock/save, not click dispatch', async () => {
  const smoke = fs.readFileSync(path.resolve(__dirname, 'hr-it-browser-smoke.mjs'), 'utf8');
  const start = smoke.indexOf("await page.evaluate(()=>window.__hrMode('cos'));");
  const end = smoke.indexOf("\nawait page.evaluate(()=>window.__hrMode('hr'))", start);
  assert.ok(start >= 0 && end > start);
  const segment = smoke.slice(start, end);
  const records = [{ action: 'hrItCollectDetails', owner: 'lead', input: {} }];
  let dispatched = false,
    completed = false;
  const page = {
    evaluate: async () => {},
    getByLabel: () => ({ selectOption: async () => {}, fill: async () => {} }),
    getByRole: (_role, { name }) => ({
      click: async () => {
        if (name === 'Back to coordination records') assert.equal(completed, true);
      },
      waitFor: async () => {
        assert.equal(dispatched, true);
        records.push({ action: 'hrItReviewScope', owner: 'cos', input: { approvalKind: 'cos', expectedVersion: 1 } });
        completed = true;
      },
    }),
  };
  const run = new Function('page', 'confirm', 'save', 'writes', 'assert', 'w', 'return (async()=>{' + segment + '})()');
  await run(
    page,
    async () => {},
    () => ({
      click: async () => {
        dispatched = true;
      },
    }),
    async () => records.slice(),
    assert,
    records.slice(),
  );
  assert.equal(completed, true);
  assert.equal(records.length, 2);
});
