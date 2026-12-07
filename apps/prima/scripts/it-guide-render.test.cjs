const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm'),
  ts = require('typescript');
const root = path.resolve(__dirname, '../apps/web/src');
function fixture(data, allowed = ['jobs', 'tickets', 'assets', 'systems', 'onboarding', 'rental', 'maintenance']) {
  let cursor = 0,
    state = [],
    opened = [],
    reloads = 0;
  const jsx = (type, props) => ({ type, props: props || {} }),
    useState = (v) => {
      const i = cursor++;
      if (!(i in state)) state[i] = v;
      return [state[i], (v) => (state[i] = typeof v === 'function' ? v(state[i]) : v)];
    };
  const catalog = {};
  vm.runInNewContext(
    ts.transpileModule(fs.readFileSync(path.join(root, 'it-guide/catalog.ts'), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    { exports: catalog },
  );
  const exports = {};
  vm.runInNewContext(
    ts.transpileModule(fs.readFileSync(path.join(root, 'views/ItGuide.tsx'), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText,
    {
      exports,
      require: (id) => {
        if (id === 'react') return { useState };
        if (id === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
        if (id === '../App') return { useApp: () => ({ me: { user: { id: 'u1' } } }) };
        if (id === '../api')
          return {
            api: {
              itGuidanceBoard() {
                throw Error('No real reads in render test');
              },
            },
          };
        if (id === '../ui')
          return {
            Chip: 'Chip',
            Loading: 'Loading',
            ErrorNotice: 'ErrorNotice',
            useLoad: () => ({ data, error: null, reload: () => reloads++ }),
          };
        if (id === '../it-guide/catalog') return catalog;
        if (id === '@prima/core')
          return { IT_POLICY_EFFECTIVE: '2026-11-01', IT_POLICY_DOCS: [{ code: 'ITP-T1', title: 'Polisi ujian (test)' }] };
        throw Error(id);
      },
    },
  );
  return {
    render() {
      cursor = 0;
      return exports.ItGuide({ allowedTabs: allowed, onOpen: (t) => opened.push(t) });
    },
    opened,
    get reloads() {
      return reloads;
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
const base = () => ({
  userId: 'u1',
  observedAt: '2026-11-01T03:00:00Z',
  board: {
    role: 'team',
    kpis: {},
    jobs: [
      {
        job: { id: 'j1', title: 'Synthetic assigned job', status: 'doing', dueOn: '2026-11-02', assignee: 'Synthetic IT', proof: [] },
        can: { submit: true },
      },
    ],
  },
});
test('actual guide shows deterministic scope, actual permitted job/due and missing proof without executing', () => {
  const f = fixture(base());
  const t = f.render();
  assert.match(text(t), /Fixed guidance from your own work list/);
  assert.match(text(t), /Synthetic assigned job/);
  assert.match(text(t), /2026-11-02/);
  assert.match(text(t), /proof is missing/);
  assert.match(text(t), /19\s*IT workflows/);
  nodes(t)
    .find((n) => n.type === 'button' && text(n).includes('Open Jobs to review'))
    .props.onClick();
  assert.deepEqual(f.opened, ['jobs']);
});
test('catalog details explain independent roles and pending connector status without Connect/Approve buttons', () => {
  const f = fixture(base());
  let t = f.render();
  nodes(t)
    .find((n) => n.type === 'button' && text(n) === 'Selected SharePoint connection')
    .props.onClick();
  t = f.render();
  assert.match(text(t), /Connection readiness is not read by this guide/);
  assert.match(text(t), /Nothing to do here/);
  assert.equal(
    nodes(t).some((n) => n.type === 'button' && /^(Connect|Approve|Grant|Save)/.test(text(n))),
    false,
  );
});
test('joining guidance reflects two approvals and pending identity implementation, not an identity-link form', () => {
  const f = fixture(base());
  let t = f.render();
  nodes(t)
    .find((n) => n.type === 'button' && text(n) === 'Coordinated HR/IT joining and leaving')
    .props.onClick();
  t = f.render();
  assert.match(text(t), /CoS.*Company Head.*both approve/);
  assert.match(text(t), /HR Admin/);
  assert.match(text(t), /Directory verification and actual application remain unavailable/);
  assert.equal(
    nodes(t).some((n) => ['input', 'textarea', 'select'].includes(n.type)),
    false,
  );
});
test('previous-owner snapshot is hidden immediately on account switch', () => {
  const f = fixture({ ...base(), userId: 'other' });
  const t = f.render();
  assert.equal(t.type, 'Loading');
  assert.doesNotMatch(text(t), /Synthetic assigned job/);
});
test('ordinary staff never receive group job data or imported tabs from stale parent permissions', () => {
  const b = base();
  b.board = { ...b.board, role: 'self', kpis: null };
  const f = fixture(b, ['jobs', 'import', 'mine']);
  const t = f.render();
  assert.doesNotMatch(text(t), /Synthetic assigned job/);
  assert.equal(
    nodes(t).some((n) => n.type === 'button' && text(n).startsWith('Open Jobs')),
    false,
  );
});
test('dismiss details and refresh remain read-only controls', () => {
  const f = fixture(base());
  let t = f.render();
  let button = nodes(t).find((n) => n.type === 'button' && text(n) === 'Rates and rental billing');
  button.props.onClick();
  t = f.render();
  assert.match(text(t), /IT Manager enters actual monthly MYR rates/);
  button = nodes(t).find((n) => n.type === 'button' && text(n) === 'Rates and rental billing');
  button.props.onClick();
  t = f.render();
  assert.doesNotMatch(text(t), /IT Manager enters actual monthly MYR rates/);
  nodes(t)
    .find((n) => n.type === 'button' && text(n) === 'Refresh')
    .props.onClick();
  assert.equal(f.reloads, 1);
  assert.equal(f.opened.length, 0);
});

test('overview counts are shown only as validated scoped numeric snapshot data', () => {
  let b = base();
  b.board.kpis = { jobsOpen: 5, jobsWaitingCheck: 2, jobsLate: 1 };
  assert.match(text(fixture(b).render()), /Your IT board:.*5.*open jobs/);
  b.board.kpis.jobsOpen = { private: 'MALFORMED' };
  const t = fixture(b).render();
  assert.doesNotMatch(text(t), /Your IT board|MALFORMED/);
});

test('IT work guide names no AI tool (staff usability rule 4) and keeps the non-executing boundary', () => {
  const t = fixture(base()).render();
  assert.equal(t.props['aria-label'], 'IT work guide');
  assert.match(text(t), /Step-by-step IT work guide/);
  assert.doesNotMatch(text(t), /\bAI\b|Arisha|Claude/);
  assert.match(text(t), /ask the Project Director/);
  assert.match(text(t), /does not save, approve, provision, send messages or execute payments/);
});
test('Arisha AI panel title and accessible opener explicitly name the AI assistant', () => {
  const s = fs.readFileSync(path.join(root, 'Arisha.tsx'), 'utf8');
  assert.match(s, /title: \{ en: 'Arisha, your AI assistant'/); // P80: the draggable bubble became Prima's one launcher; its item names Arisha as the AI assistant.
  const l = fs.readFileSync(path.join(root, 'Launcher.tsx'), 'utf8');
  assert.match(l, /ask: \{ en: 'Ask Arisha'/);
  assert.match(l, /Your AI assistant: how to do things in Prima/);
  assert.match(s, /Arisha, assistant AI anda/);
  assert.match(s, /Arisha, pembantu AI anda/);
  assert.doesNotMatch(s, /advisor, teacher and helper only/);
});
