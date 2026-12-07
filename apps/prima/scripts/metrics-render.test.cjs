const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  vm = require('node:vm'),
  ts = require('typescript');
const read = (p) => fs.readFileSync('apps/web/src/' + p, 'utf8'),
  compile = (s) =>
    ts.transpileModule(s, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } })
      .outputText,
  client = {};
vm.runInNewContext(compile(read('it-metrics/client.ts')), { exports: client, require: () => ({}) });
const hash = 'a'.repeat(64),
  ref = { workflow: 'job', recordId: 'j1', stage: 'work', cycle: 1, coverageSegment: 1, complexity: 'unclassified' },
  quality = {
    firstPassAccepted: null,
    returnCount: null,
    reopenedCount: null,
    requiredEvidenceComplete: null,
    errorCount: null,
    requesterConfirmed: null,
    evidenceRefs: [],
  },
  row = () => ({
    stream: {
      id: 's1',
      ref,
      ownerId: 'u1',
      sourceVersion: hash,
      openedAt: '2026-11-02T01:00:00Z',
      version: 1,
      mode: 'active',
      target: null,
      closedQuality: null,
      boundaryUnknown: false,
      calendar: null,
      events: [],
      coverage: 'prospective_only',
    },
    currentSourceVersion: hash,
    eligibleWaitOwnerIds: ['liaison1'],
    durations: null,
    measurementIssue: 'assignment_boundary_unverified',
    quality,
    canTrackOwn: true,
    allowedActions: ['pause', 'wait', 'submit'],
    canOversee: false,
    canSyncTerminal: false,
    canReconcileBoundary: false,
  }),
  live = () => ({ owner: 'u1', choices: null, board: null, recovery: null, targets: null, errors: [] });
function harness() {
  let state = [],
    cursor = 0,
    calls = [],
    closed = 0,
    phase = 'editing';
  const exports = {},
    jsx = (type, props) => ({ type, props: props || {} });
  vm.runInNewContext(compile(read('views/ItMetrics.tsx')), {
    exports,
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
          : id === '../it-metrics/client'
            ? client
            : id === '../ui'
              ? { Loading: 'Loading' }
              : {},
  });
  const session = {
    snapshot: () => ({ phase, pending: phase === 'uncertain' ? { requestId: 'pending' } : null }),
    save: (kind, payload) => calls.push({ kind, payload }),
  };
  return {
    calls,
    exports,
    setPhase: (p) => (phase = p),
    get closed() {
      return closed;
    },
    render(kind, selected = { type: 'row', row: row() }, b = live()) {
      cursor = 0;
      return exports.MetricsEditor({ live: b, selected, kind, session, onClose: () => closed++ });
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
test('duration/quality unknown remains unknown; handoff waiting is never presented as reviewer queue', () => {
  const h = harness(),
    t = h.exports.MetricMeasurement({ row: row() });
  assert.match(text(t), /Duration unknown/);
  assert.match(text(t), /not zero elapsed/);
  assert.match(text(t), /First-pass acceptance:\s+Unknown/);
  assert.match(text(t), /Validated errors:\s+Unknown/);
  assert.match(text(h.render('submit')), /only marks your timer as ready to hand over/);
  assert.doesNotMatch(text(t), /100%|0 min/);
});
test('ready-for-handoff requires confirmation, binds exact stream/source, never submits actual job', () => {
  const h = harness();
  let t = h.render('submit');
  assert.match(text(t), /does not send or approve the job/);
  submit(t);
  assert.equal(h.calls.length, 0);
  confirm(t);
  submit(h.render('submit'));
  assert.equal(h.calls[0].kind, 'submit');
  assert.equal(h.calls[0].payload.streamId, 's1');
  assert.equal(h.calls[0].payload.expectedVersion, 1);
  assert.equal(h.calls[0].payload.sourceVersion, hash);
  assert.equal(h.calls[0].payload.waiting, null);
});
test('waiting selects permitted liaison ID and explicit Malaysia review time', () => {
  const h = harness();
  let t = h.render('wait');
  set(t, 'Waiting for', 'supplier');
  set(t, 'Prima staff who follows up', 'liaison1');
  set(t, 'Note (no passwords)', 'Await synthetic delivery');
  set(t, 'Check again on (Malaysia time)', '2026-11-03T10:30');
  t = h.render('wait');
  confirm(t);
  submit(h.render('wait'));
  assert.equal(h.calls[0].payload.waiting.ownerId, 'liaison1');
  assert.equal(h.calls[0].payload.waiting.reviewAt, '2026-11-03T02:30:00.000Z');
  assert.throws(() =>
    h.exports.metricsPayload(
      'wait',
      { type: 'row', row: row() },
      { reason: 'supplier', ownerId: 'free-typed', note: 'Waiting', reviewAt: '2026-11-03T10:30' },
    ),
  );
});
test('background board refresh never rebases source/version under an old draft; owner switch hides it', () => {
  const h = harness();
  h.render('wait');
  let t = h.render('wait', { type: 'row', row: row() }, { ...live(), errors: ['new snapshot'] });
  assert.equal(nodes(t).find((n) => n.type === 'fieldset').props.disabled, true);
  assert.match(text(t), /Something changed since you opened this/);
  t = h.render('wait', { type: 'row', row: row() }, { ...live(), owner: 'other' });
  assert.match(text(t), /unsaved step is hidden/);
  assert(!nodes(t).some((n) => n.type === 'input'));
});
test('target form uses latest explicit series version and records only a new provisional revision', () => {
  const h = harness(),
    selected = {
      type: 'target',
      targets: {
        serviceId: 'it-workflow-metrics',
        userId: 'u1',
        calendar: null,
        targets: [
          {
            id: 't1',
            version: 4,
            workflow: 'job',
            stage: 'work',
            complexity: 'unclassified',
            workMin: 5,
            workMax: 10,
            businessDueMinutes: null,
            reason: 'Prior provisional evidence',
          },
        ],
      },
    };
  let t = h.render('target', selected);
  for (const [label, value] of [
    ['Target workflow', 'job'],
    ['Target stage', 'work'],
    ['Target complexity', 'unclassified'],
    ['Provisional active minimum minutes, blank means unknown', '8'],
    ['Provisional active maximum minutes, blank means unknown', '15'],
    ['Reason for this provisional target review', 'Observed pilot workload'],
  ])
    set(t, label, value);
  t = h.render('target', selected);
  assert.match(text(t), /Latest exact series version 4/);
  confirm(t);
  submit(h.render('target', selected));
  assert.equal(h.calls[0].payload.expectedVersion, 4);
  assert.equal(h.calls[0].payload.provisional, true);
  assert.equal(h.calls[0].payload.businessDueMinutes, null);
  assert.equal(selected.targets.targets[0].version, 4);
});
test('reconcile records only original server ref and explicitly unknown evidence, not fake completion', () => {
  const h = harness(),
    selected = { type: 'recovery', row: { streamId: 'old', ref, canReconcileBoundary: true, boundaryUnknown: false } };
  let t = h.render('reconcile', selected);
  assert.match(text(t), /marks this part's time as unknown/);
  confirm(t);
  submit(h.render('reconcile', selected));
  assert.equal(h.calls[0].payload.ref.coverageSegment, 1);
  assert.equal(h.calls[0].payload.completedAt, undefined);
  assert.equal(h.calls[0].payload.quality, undefined);
});
test('pre-submit cancel sends no write and pending close preserves identity', () => {
  const h = harness();
  let t = h.render('submit');
  nodes(t)
    .find((n) => n.type === 'button' && text(n) === 'Cancel this step')
    .props.onClick();
  assert.equal(h.closed, 1);
  assert.equal(h.calls.length, 0);
  h.setPhase('uncertain');
  t = h.render('submit');
  assert.match(text(t), /your last step is kept/);
  assert.equal(nodes(t).find((n) => n.type === 'fieldset').props.disabled, true);
});
test('standalone navigation does not fetch generic IT board or grant HR KPI authority', () => {
  const app = read('App.tsx'),
    view = read('views/ItMetrics.tsx');
  assert.match(app, /case 'it-metrics':/);
  assert.match(view, /HR reviews KPIs on the Work KPIs screen, not here/);
  assert.doesNotMatch(view, /api.itBoard\(|api.itAct\(/);
  assert.match(view, /metricsRecovery/);
  assert.match(view, /Not instrumented/);
});

test('closed stage quality disclosure does not imply downstream outcomes update old snapshots', () => {
  const h = harness(),
    r = row();
  r.stream.mode = 'closed';
  const t = h.exports.MetricMeasurement({ row: r });
  assert.match(text(t), /Quality is fixed when this step closed/);
  assert.match(text(t), /may still say Unknown here/);
});
