const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const root = process.env.PRIMA_WEB_ROOT || path.resolve(__dirname, '..');
const local = createRequire(path.join(root, 'package.json'));
const ts = local('typescript');
const source = fs.readFileSync(process.env.PRIMA_WEBSITE_SOURCE || path.join(root, 'apps/web/src/views/Websites.tsx'), 'utf8');
function harness() {
  let state = [],
    cursor = 0,
    calls = [],
    busy = false,
    messages = [];
  const jsx = (type, props) => ({ type, props: props || {} });
  const api = {
    websiteAction: async (action, input) => {
      calls.push({ action, input });
      return { ok: true };
    },
    websiteSync: async () => ({ ran: ['cloudflare'], issues: [], notices: 0, delivered: 0 }),
  };
  const exports = {};
  const code = ts.transpileModule(
    source +
      '\nexport { Email as TestEmail, Connectors as TestConnectors, reportCsvCell as TestCsvCell, SocialDrawer as TestSocialDrawer, SocialForm as TestSocialForm };',
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } },
  ).outputText;
  vm.runInNewContext(code, {
    exports,
    require: (id) => {
      if (id === 'react')
        return {
          useState(initial) {
            const i = cursor++;
            if (!(i in state)) state[i] = typeof initial === 'function' ? initial() : initial;
            return [
              state[i],
              (v) => {
                state[i] = typeof v === 'function' ? v(state[i]) : v;
              },
            ];
          },
          useEffect() {},
          useRef: (v) => ({ current: v }),
        };
      if (id === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
      if (id === '../api') return { api };
      if (id === '../ui')
        return {
          useAction: () => ({
            busy,
            error: null,
            run: async (fn, ok) => {
              const r = await fn();
              messages.push(typeof ok === 'function' ? ok(r) : ok);
              return r;
            },
          }),
          Chip: 'Chip',
          ErrorNotice: 'ErrorNotice',
          dateTimeLabel: (x) => x,
          dateLabel: (x) => x,
          dataNotice: (x) => String(x),
        };
      if (id === '../App') return { useApp: () => ({ me: { dataMode: 'live' } }) };
      return {};
    },
    Blob,
    console,
  });
  return {
    calls,
    messages,
    csvCell: exports.TestCsvCell,
    setBusy: (v) => (busy = v),
    render: (name, data, props = {}) => {
      cursor = 0;
      return exports[name]({ data, go() {}, ...props });
    },
  };
}
function nodes(tree) {
  if (!tree || typeof tree !== 'object') return [];
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  return [tree, ...nodes(tree.props?.children)];
}
function label(n) {
  const c = n?.props?.children;
  return Array.isArray(c) ? c.filter((x) => typeof x === 'string').join('') : typeof c === 'string' ? c : '';
}
function button(tree, text) {
  const n = nodes(tree).find((n) => n.type === 'button' && label(n).trim() === text);
  assert.ok(n, `button ${text}`);
  return n;
}
function field(tree, text) {
  const n = nodes(tree).find((n) => n.props?.label === text);
  assert.ok(n, `field ${text}`);
  return n;
}
const data = (value = true) => ({
  mail: [
    {
      domainId: 'd1',
      name: 'synthetic.invalid',
      canEdit: true,
      flags: [],
      health: { spf: 'pass', dkim: 'on', dmarc: 'reject', mx: 'm365', dmarcReports: value, source: 'manual' },
    },
  ],
  mailboxes: [{ companyId: 'c1', companyName: 'Synthetic', canEdit: true, flags: [], mailboxes: null }],
});
test('domain email and company mailbox editors cannot overwrite each other', async () => {
  const h = harness(),
    d = data();
  let t = h.render('TestEmail', d);
  button(t, 'Record by hand').props.onClick();
  t = h.render('TestEmail', d);
  field(t, 'Comment (needed: where you checked it)').props.onChange('DNS synthetic evidence');
  button(t, 'Record review').props.onClick();
  t = h.render('TestEmail', d);
  field(t, 'Licensed mailboxes').props.onChange('5');
  field(t, 'Comment (needed: what you checked)').props.onChange('Mailbox synthetic evidence');
  t = h.render('TestEmail', d);
  const save = nodes(t).filter((n) => n.type === 'button' && label(n).trim() === 'Save');
  assert.equal(save.length, 2);
  await save[0].props.onClick();
  await save[1].props.onClick();
  assert.deepEqual(JSON.parse(JSON.stringify(h.calls)), [
    {
      action: 'saveMailHealth',
      input: { domainId: 'd1', spf: 'pass', dkim: 'on', dmarc: 'reject', mx: 'm365', dmarcReports: true, note: 'DNS synthetic evidence' },
    },
    { action: 'saveMailboxes', input: { companyId: 'c1', licensed: '5', note: 'Mailbox synthetic evidence' } },
  ]);
});
test('unchanged DMARC report true false and unknown values survive editing', async () => {
  for (const value of [true, false, null]) {
    const h = harness(),
      d = data(value);
    button(h.render('TestEmail', d), 'Record by hand').props.onClick();
    const t = h.render('TestEmail', d);
    const select = nodes(t).find((n) => n.props?.['aria-label'] === 'DMARC reports collected');
    assert.equal(select.props.value, value === null ? 'unknown' : value ? 'yes' : 'no');
    await button(t, 'Save').props.onClick();
    assert.equal(h.calls[0].input.dmarcReports, value);
  }
});
test('busy records cannot be replaced and cancel does not write', () => {
  const h = harness(),
    d = data();
  h.setBusy(true);
  let t = h.render('TestEmail', d);
  assert.equal(button(t, 'Record by hand').props.disabled, true);
  assert.equal(button(t, 'Record review').props.disabled, true);
  h.setBusy(false);
  button(h.render('TestEmail', d), 'Record by hand').props.onClick();
  button(h.render('TestEmail', d), 'Close').props.onClick();
  assert.equal(h.calls.length, 0);
  assert.ok(!nodes(h.render('TestEmail', d)).some((n) => n.type === 'button' && label(n).trim() === 'Save'));
});
test('scoped connector hides read state truthfully and sync does not claim all providers succeeded', async () => {
  const h = harness();
  let t = h.render('TestConnectors', {
    integrations: [{ key: 'cloudflare', name: 'DNS', on: true, state: null, reads: 'Read-only' }],
    canConnect: false,
    canSync: false,
  });
  assert.ok(nodes(t).some((n) => label(n) === 'Enabled; read status unavailable here'));
  t = h.render('TestConnectors', {
    integrations: [{ key: 'cloudflare', name: 'DNS', on: true, state: null }],
    canConnect: false,
    canSync: true,
  });
  await button(t, 'Read connectors now').props.onClick();
  assert.match(h.messages[0], /attempt finished.*check each connection status/i);
  assert.doesNotMatch(h.messages[0], /sent to Microsoft/);
});
test('view and export use authenticated provenance; DNS baseline is not a human approval claim', () => {
  assert.equal((source.match(/dataNotice\(me.dataMode\)/g) || []).length, 2);
  assert.doesNotMatch(source, /\(sample data,|As accepted|Changed outside an approved change/);
  assert.match(source, /baseline recorded by/);
  assert.match(source, /Different from recorded baseline/);
});

test('spreadsheet export neutralizes formula-like strings after whitespace/control prefixes without changing numbers', () => {
  const h = harness();
  for (const v of ['=SUM(1,1)', '+1+1', '-1+1', '@SUM(A1)', ' \t=SUM(1,1)', '\r\n+cmd', '\u0000=1', '\u200b=1'])
    assert.equal(h.csvCell(v), '"\'' + v + '"');
  assert.equal(h.csvCell(-10), '"-10"');
  assert.equal(h.csvCell(0), '"0"');
  assert.equal(h.csvCell('ordinary "quoted", text'), '"ordinary ""quoted"", text"');
  assert.match(source, /const esc = reportCsvCell/);
});
test('M365 activation is unavailable and cannot dispatch; legacy flag can only switch off', async () => {
  for (const on of [false, true]) {
    const h = harness(),
      d = {
        integrations: [{ key: 'm365', name: 'Microsoft 365', on, state: null, reads: 'Legacy delivery', manual: 'Manual work' }],
        canConnect: true,
        canSync: false,
      };
    let t = h.render('TestConnectors', d);
    field(t, 'Comment (needed)').props.onChange('Remove legacy enabled flag');
    t = h.render('TestConnectors', d);
    const b = button(t, on ? 'Switch off' : 'Unavailable in this pilot');
    assert.equal(b.props.disabled, !on);
    await b.props.onClick();
    assert.equal(h.calls.length, on ? 1 : 0);
    if (on)
      assert.deepEqual(JSON.parse(JSON.stringify(h.calls[0])), {
        action: 'setConnector',
        input: { key: 'm365', on: false, note: 'Remove legacy enabled flag' },
      });
    assert.ok(nodes(t).some((n) => label(n).includes('Microsoft 365 delivery is disabled')));
  }
});

test('social edit and review controls follow server canEdit, never inferred from IT status', () => {
  for (const canEdit of [false, true]) {
    const h = harness(),
      d = {
        social: [
          {
            canEdit,
            account: {
              id: 'social',
              name: 'Synthetic',
              ownership: 'unknown',
              holder: '',
              recoveryEmail: '',
              lastPostOn: null,
              itAdminId: null,
              vault: null,
              accessReview: null,
              admins: [],
            },
            flags: [],
            platform: 'Facebook',
            companyName: 'Synthetic',
          },
        ],
      };
    const t = h.render('TestSocialDrawer', d, { id: 'social', onClose() {} });
    const names = nodes(t)
      .filter((n) => n.type === 'button')
      .map(label);
    assert.equal(names.includes('Edit'), canEdit);
    assert.equal(names.includes('Record access review'), canEdit);
  }
});

test('new dormant social entry requires reason and sends trimmed explicit reason', async () => {
  const h = harness(),
    d = { companies: [], platforms: { facebook: 'Facebook' } };
  let t = h.render('TestSocialForm', d, { onDone() {} });
  let select = nodes(t).find((n) => n.type === 'select' && n.props.value === 'active');
  select.props.onChange({ target: { value: 'dormant' } });
  t = h.render('TestSocialForm', d, { onDone() {} });
  assert.equal(button(t, 'Save').props.disabled, true);
  await button(t, 'Save').props.onClick();
  assert.equal(h.calls.length, 0);
  field(t, 'Reason for dormant or closed status (required)').props.onChange('  Account consolidated under new company page  ');
  t = h.render('TestSocialForm', d, { onDone() {} });
  assert.equal(button(t, 'Save').props.disabled, false);
  await button(t, 'Save').props.onClick();
  assert.equal(h.calls[0].input.statusReason, 'Account consolidated under new company page');
  assert.equal(h.calls[0].input.status, 'dormant');
});

test('legacy dormant same-status edit needs missing reason; existing valid reason is retained', async () => {
  for (const statusReason of [undefined, 'Valid previously recorded reason']) {
    const h = harness(),
      d = { companies: [], platforms: { facebook: 'Facebook' } },
      account = { id: 'legacy', status: 'dormant', companyId: 'c', platform: 'facebook', name: 'Synthetic', admins: [], statusReason };
    let t = h.render('TestSocialForm', d, { account, onDone() {} });
    assert.equal(button(t, 'Save').props.disabled, !statusReason);
    if (!statusReason) {
      await button(t, 'Save').props.onClick();
      assert.equal(h.calls.length, 0);
      field(t, 'Reason for dormant or closed status (required)').props.onChange('Recovered documentary reason');
      t = h.render('TestSocialForm', d, { account, onDone() {} });
    }
    await button(t, 'Save').props.onClick();
    assert.equal(h.calls[0].input.status, 'dormant');
    assert.equal(h.calls[0].input.statusReason, statusReason || 'Recovered documentary reason');
  }
});
