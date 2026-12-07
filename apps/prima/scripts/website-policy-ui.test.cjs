const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  vm = require('node:vm'),
  ts = require('typescript');
const source = fs.readFileSync('apps/web/src/views/WebTicketReview.tsx', 'utf8');
function harness() {
  let values = [],
    refs = [],
    cursor = 0,
    rc = 0,
    calls = [];
  const jsx = (type, props) => ({ type, props: props || {} }),
    exports = {};
  vm.runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText,
    {
      exports,
      require: (id) =>
        id === 'react'
          ? {
              useState(v) {
                const i = cursor++;
                if (!(i in values)) values[i] = v;
                return [values[i], (v) => (values[i] = v)];
              },
              useRef(v) {
                const i = rc++;
                return refs[i] ?? (refs[i] = { current: v });
              },
            }
          : id === 'react/jsx-runtime'
            ? { jsx, jsxs: jsx }
            : id === '../ui'
              ? { useAction: () => ({ busy: false, error: null, run: async (fn) => fn() }), ErrorNotice: 'error' }
              : {},
    },
  );
  return {
    calls,
    history: exports.WebTicketHistory,
    legacy(capabilities, submit = async (...args) => calls.push(args)) {
      cursor = rc = 0;
      return exports.LegacyWebsiteActions({ capabilities, submit });
    },
    render(policy, submit = async (...args) => calls.push(args), confirmedAt = null, linkedClosed = false) {
      cursor = rc = 0;
      return exports.WebTicketReview({ policy, submit, confirmedAt, linkedClosed });
    },
  };
}
const nodes = (t) => (!t || typeof t !== 'object' ? [] : Array.isArray(t) ? t.flatMap(nodes) : [t, ...nodes(t.props?.children)]),
  text = (t) =>
    nodes(t)
      .flatMap((n) => (typeof n.props?.children === 'string' ? [n.props.children] : []))
      .join(' '),
  button = (t, s) => nodes(t).find((n) => n.type === 'button' && n.props.children === s),
  input = (t) => nodes(t).find((n) => n.type === 'textarea');
const policy = {
  canConfirm: true,
  canReturn: true,
  canAssign: false,
  canReopen: false,
  expectedResolutionVersion: 2,
  checkerKind: 'requester',
  legacyResolution: false,
};
test('all four actor perspectives use exact server capabilities, not role inference', () => {
  for (const p of [
    policy,
    { ...policy, canConfirm: false, canReturn: false },
    { ...policy, checkerKind: 'it_manager' },
    { ...policy, checkerKind: 'it_lead' },
  ]) {
    const h = harness(),
      t = h.render(p);
    assert.equal(!!button(t, 'Confirm this fix'), p.canConfirm);
    assert.equal(!!button(t, 'Return: not fixed'), p.canReturn);
    assert.equal(!!button(t, 'Reopen with recorded reason'), false);
  }
});
test('confirm and return require bounded trimmed comments and exact version', async () => {
  for (const [label, action] of [
    ['Confirm this fix', 'confirm'],
    ['Return: not fixed', 'return'],
  ]) {
    const h = harness();
    let t = h.render(policy);
    assert.equal(button(t, label).props.disabled, true);
    button(t, label).props.onClick();
    assert.equal(h.calls.length, 0);
    input(t).props.onChange({ target: { value: '  Checked synthetic evidence  ' } });
    t = h.render(policy);
    button(t, label).props.onClick();
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(h.calls, [[action, 'Checked synthetic evidence', 2]]);
  }
});
test('changed resolution never silently rebases old comment; explicit review clears it', async () => {
  const h = harness();
  let t = h.render(policy);
  input(t).props.onChange({ target: { value: 'Old evidence' } });
  const next = { ...policy, expectedResolutionVersion: 3 };
  t = h.render(next);
  assert.equal(button(t, 'Confirm this fix').props.disabled, true);
  button(t, 'Confirm this fix').props.onClick();
  assert.equal(h.calls.length, 0);
  button(t, 'Discard comment and review current fix').props.onClick();
  t = h.render(next);
  assert.equal(input(t).props.value, '');
  input(t).props.onChange({ target: { value: 'New evidence' } });
  button(h.render(next), 'Confirm this fix').props.onClick();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(h.calls[0][2], 3);
});
test('revoked capability blocks handler even with an admitted draft', () => {
  const h = harness();
  input(h.render(policy)).props.onChange({ target: { value: 'Evidence' } });
  const t = h.render({ ...policy, canConfirm: false, canReturn: false });
  assert.equal(input(t), undefined);
  assert.equal(h.calls.length, 0);
});
test('legacy Manager reopening is explicit reasoned and version zero, not confirmation', async () => {
  const h = harness(),
    p = { ...policy, canConfirm: false, canReturn: false, canReopen: true, legacyResolution: true, expectedResolutionVersion: 0 };
  let t = h.render(p);
  assert.match(text(t), /earlier proof is kept/);
  assert.equal(button(t, 'Confirm this fix'), undefined);
  input(t).props.onChange({ target: { value: 'Re-review old evidence' } });
  button(h.render(p), 'Reopen with recorded reason').props.onClick();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(h.calls, [['reopen', 'Re-review old evidence', 0]]);
});
test('repeat click during unknown pending result sends once', async () => {
  const h = harness();
  let resolve,
    count = 0;
  const submit = () => {
    count++;
    return new Promise((r) => (resolve = r));
  };
  let t = h.render(policy, submit);
  input(t).props.onChange({ target: { value: 'Evidence' } });
  t = h.render(policy, submit);
  button(t, 'Confirm this fix').props.onClick();
  button(t, 'Confirm this fix').props.onClick();
  assert.equal(count, 1);
  resolve();
  await new Promise((r) => setTimeout(r, 0));
});
test('actual website and Mine wiring preserves exact policies, versions and record remount keys', () => {
  const web = fs.readFileSync('apps/web/src/views/Websites.tsx', 'utf8'),
    it = fs.readFileSync('apps/web/src/views/It.tsx', 'utf8');
  assert.match(web, /row\.ticketPolicy\?\.canAssign/);
  assert.match(web, /row\.canWork &&/);
  assert.doesNotMatch(web, /\(row\.canWork \|\| data\.role\.itHead\)/);
  assert.match(web, /WebTicketReview key=\{id\}/);
  assert.match(it, /WebTicketReview key=\{t\.id\}/);
  assert.match(it, /!row\.webPolicy && row\.canRecord/);
  assert.match(it, /!t\.webPolicy && t\.confirmNote/);
  assert.match(web, /statusReason:f\.statusReason\.trim\(\)/);
  assert.match(web, /legal holds/);
  assert.match(web, /90 days never automatically deletes/);
});

test('malformed policy version and truthy capabilities fail closed', () => {
  for (const p of [
    { ...policy, expectedResolutionVersion: NaN },
    { ...policy, expectedResolutionVersion: -1 },
    { ...policy, canConfirm: 'yes' },
    { ...policy, checkerKind: 'unknown' },
  ]) {
    const h = harness(),
      t = h.render(p);
    assert.equal(button(t, 'Confirm this fix'), undefined);
    assert.match(text(t), /could not check the website review/);
  }
});

test('recorded website decision comments remain visible with exact version and actor', () => {
  const h = harness(),
    t = h.history({
      entries: [
        {
          at: '2026-11-01T00:00:00Z',
          actorId: 'reviewer',
          action: 'confirm',
          note: 'Evidence checked against exact fix',
          resolutionVersion: 2,
        },
      ],
    });
  const all = JSON.stringify(t);
  assert.match(all, /Evidence checked against exact fix/);
  assert.match(all, /reviewer/);
  assert.match(all, /do not show that Microsoft or a website was changed/);
  assert.equal(h.history({ entries: [] }), null);
});

test('actual confirmation and retained legacy proof are shown without inventing resolver identity', () => {
  const h = harness(),
    t = h.render({ ...policy, canConfirm: false, canReturn: false }, undefined, '2026-11-01T00:00:00Z');
  assert.match(JSON.stringify(t), /Fix confirmation recorded at/);
  assert.doesNotMatch(JSON.stringify(t), /not confirmed until/);
  const history = h.history({
    entries: [
      {
        at: '2026-11-01',
        actorId: 'manager',
        action: 'reopen',
        note: 'Review legacy evidence',
        resolutionVersion: 0,
        resolution: 'Original retained proof',
        resolverId: null,
        resolverRole: null,
      },
    ],
  });
  assert.match(JSON.stringify(history), /Original retained proof/);
  assert.match(JSON.stringify(history), /Unknown legacy identity/);
});

test('unlinked legacy lifecycle uses server flags without pretending new linked checker authority', async () => {
  const h = harness(),
    caps = { canAssign: false, canClose: false, canReopen: true };
  let t = h.legacy(caps);
  assert.match(JSON.stringify(t), /not linked to an IT request/);
  assert.equal(button(t, 'Close legacy issue'), undefined);
  assert.equal(button(t, 'Reopen legacy issue with reason').props.disabled, true);
  nodes(t)
    .find((n) => n.type === 'input')
    .props.onChange({ target: { value: 'Legacy work needs review' } });
  t = h.legacy(caps);
  button(t, 'Reopen legacy issue with reason').props.onClick();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(h.calls, [['reopen', 'Legacy work needs review']]);
  const g = harness();
  button(g.legacy({ canAssign: false, canClose: true, canReopen: false }), 'Close legacy issue').props.onClick();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(g.calls, [['close', undefined]]);
});

test('closed linked issue does not claim a pending check or invent timestamp; nonlegacy confirmation omits legacy warning', () => {
  const h = harness(),
    t = h.render({ ...policy, canConfirm: false, canReturn: false }, undefined, null, true);
  assert.match(JSON.stringify(t), /Linked issue recorded closed/);
  assert.doesNotMatch(JSON.stringify(t), /not confirmed until/);
  const q = harness().render({ ...policy, canConfirm: false, canReturn: false }, undefined, '2026-11-01T00:00:00Z');
  assert.doesNotMatch(JSON.stringify(q), /Legacy routing still requires/);
});
