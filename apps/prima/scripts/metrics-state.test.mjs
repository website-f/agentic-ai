import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const compile = (p) =>
    ts.transpileModule(fs.readFileSync(new URL('../apps/web/src/' + p, import.meta.url), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
    }).outputText,
  url = (s) => 'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
const client = await import(
  url(compile('it-metrics/client.ts').replace("'../it-manual/session'", JSON.stringify(url(compile('it-manual/session.ts')))))
);
const {
  decodeMetricChoices,
  decodeMetricBoard,
  decodeMetricTargets,
  decodeMetricRecovery,
  createMetricsSession,
  malaysiaReviewTime,
  minutes,
  knownRate,
  knownFlag,
} = client;
const hash = 'a'.repeat(64),
  uuid = '12345678-1234-4123-8123-123456789abc',
  at = '2026-11-02T01:00:00Z',
  ref = { workflow: 'job', recordId: 'job1', stage: 'work', cycle: 1, coverageSegment: 1, complexity: 'unclassified' },
  quality = {
    firstPassAccepted: null,
    returnCount: null,
    reopenedCount: null,
    requiredEvidenceComplete: null,
    errorCount: null,
    requesterConfirmed: null,
    evidenceRefs: [],
  },
  identity = { serviceId: 'it-workflow-metrics', userId: 'u1' },
  choices = () => ({
    ...identity,
    configuration: 'ready',
    problems: [],
    refs: [ref],
    choices: [{ ref, label: 'Synthetic assigned work' }],
    coverage: [
      { workflow: 'job', stages: ['work', 'check', 'approve'], state: 'adapter_available' },
      { workflow: 'procurement', stages: [], state: 'not_instrumented' },
    ],
    canReviewTargets: false,
  });
const row = () => ({
    stream: {
      id: 'stream1',
      ref,
      ownerId: 'u1',
      sourceVersion: hash,
      openedAt: at,
      version: 1,
      mode: 'queued',
      target: null,
      closedQuality: null,
      boundaryUnknown: false,
      calendar: null,
      events: [
        {
          id: uuid,
          streamId: 'stream1',
          sequence: 1,
          requestId: uuid,
          payloadHash: hash,
          actorId: 'u1',
          at,
          action: 'opened',
          sourceVersion: hash,
          mode: 'queued',
          waiting: null,
        },
      ],
      coverage: 'prospective_only',
    },
    currentSourceVersion: hash,
    eligibleWaitOwnerIds: ['u1'],
    durations: {
      activeMinutes: 0,
      queueMinutes: 0,
      externalWaitMinutes: 0,
      handoffWaitMinutes: 0,
      elapsedMinutes: 0,
      businessElapsedMinutes: null,
      measurement: 'staff_recorded_workflow_intervals',
      asOf: at,
      clockValid: true,
    },
    measurementIssue: null,
    quality,
    canTrackOwn: true,
    allowedActions: ['start', 'wait'],
    canOversee: false,
    canSyncTerminal: false,
    canReconcileBoundary: false,
  }),
  board = () => ({ ...identity, configuration: 'ready', problems: [], rows: [row()], cohorts: [] });
test('choices are exact owner-bound stage/segment references, not arbitrary complexity or injected role fields', () => {
  assert.equal(decodeMetricChoices(choices(), 'u1').refs.length, 1);
  for (const patch of [{ userId: 'u2' }, { configuration: ['ready'] }, { configuration: 'setup_required' }])
    assert.throws(() => decodeMetricChoices({ ...choices(), ...patch }, 'u1'));
  for (const change of [(r) => (r.coverageSegment = 0), (r) => (r.approve = true), (r) => (r.workflow = 'unregistered')]) {
    const b = choices();
    b.refs = [{ ...ref }];
    b.choices = [{ ref: b.refs[0], label: 'Synthetic' }];
    change(b.refs[0]);
    assert.throws(() => decodeMetricChoices(b, 'u1'));
  }
});
test('unknown qualities and absent calendar/targets are retained rather than converted to zero/pass', () => {
  const b = decodeMetricBoard(board(), 'u1');
  assert.equal(b.rows[0].quality.firstPassAccepted, null);
  assert.equal(b.rows[0].durations.businessElapsedMinutes, null);
  assert.equal(knownFlag(null), 'Unknown');
  assert.equal(minutes(null), 'Unknown');
  assert.match(knownRate(0, 0), /Unknown/);
  assert.equal(knownRate(1, 2), '50% (1/2 known outcomes)');
});
test('incoherent current actor, event sequence, actions and boundary measurement fail closed', () => {
  for (const mutate of [
    (r) => (r.stream.ownerId = 'other'),
    (r) => (r.allowedActions = ['pause']),
    (r) => (r.allowedActions = ['start', 'start']),
    (r) => (r.stream.version = 2),
    (r) => (r.stream.events[0].streamId = 'other'),
    (r) => (r.stream.boundaryUnknown = true),
    (r) => (r.measurementIssue = 'assignment_boundary_unverified'),
    (r) => (r.durations.clockValid = false),
    (r) => (r.durations.activeMinutes = NaN),
  ]) {
    const b = board();
    mutate(b.rows[0]);
    assert.throws(() => decodeMetricBoard(b, 'u1'));
  }
});
test('cohort denominators and sample size must be explicit; no unknown values treated as success', () => {
  const percentile = { sampleCount: 0, median: null, p90: null },
    c = {
      cohort: 'job:work:unclassified:unknown:unknown',
      completedCount: 0,
      openCount: 1,
      unknownMeasurementCount: 0,
      active: percentile,
      elapsed: percentile,
      openAge: percentile,
      firstPass: { knownCount: 0, passedCount: 0 },
      requesterConfirmation: { knownCount: 0, confirmedCount: 0 },
      onTime: { knownCount: 0, passedCount: 0 },
    };
  const b = board();
  b.cohorts = [c];
  decodeMetricBoard(b, 'u1');
  c.onTime.passedCount = 1;
  assert.throws(() => decodeMetricBoard(b, 'u1'));
  c.onTime.passedCount = 0;
  c.active = { sampleCount: 0, median: 0, p90: 0 };
  assert.throws(() => decodeMetricBoard(b, 'u1'));
});
test('owner-only boundary recovery and Manager target revisions validate independently of domain board', () => {
  const recovery = { ...identity, rows: [{ streamId: 's1', ref, canReconcileBoundary: true, boundaryUnknown: false }] };
  assert.equal(decodeMetricRecovery(recovery, 'u1').rows.length, 1);
  assert.throws(() => decodeMetricRecovery(recovery, 'u2'));
  recovery.rows[0].boundaryUnknown = true;
  assert.throws(() => decodeMetricRecovery(recovery, 'u1'));
  assert.equal(decodeMetricTargets({ ...identity, targets: [], calendar: null }, 'u1').calendar, null);
});
test('Malaysia next review parser validates real dates without browser local-zone inference', () => {
  assert.equal(malaysiaReviewTime('2026-11-02T10:30'), '2026-11-02T02:30:00.000Z');
  for (const v of ['2026-02-30T10:30', '2026-11-02T24:30', '', '2026-11-02']) assert.throws(() => malaysiaReviewTime(v));
});
function fixture(reply) {
  let pending = null;
  const calls = [],
    marker = { read: () => pending, write: (p) => (pending = p), remove: () => (pending = null), claim: (fn) => fn() },
    call = async (a, i) => {
      calls.push({ a, i });
      return reply(a, i);
    },
    session = createMetricsSession(
      'u1',
      call,
      () => {},
      marker,
      () => uuid,
    );
  return { calls, marker, call, session };
}
const receipt = (i, kind = 'open', extra = {}) => ({
  ...identity,
  requestId: i.requestId,
  kind,
  found: true,
  terminal: 'committed',
  streamId: 'stream1',
  recordId: 'stream1',
  version: 1,
  ...extra,
});
test('exact action/owner UUID receipts are required; stream ID cannot contradict record ID', async () => {
  for (const patch of [{ userId: 'u2' }, { serviceId: 'it-manual' }, { kind: 'target' }, { recordId: 'other' }]) {
    const f = fixture((a, i) => receipt(i, 'open', patch));
    await f.session.save('open', { ref });
    assert.equal(f.session.snapshot().phase, 'uncertain');
    assert.equal(f.marker.read().requestId, uuid);
  }
});
test('lost response reload reconciles original UUID and absent result remains uncertain until explicit tombstone', async () => {
  const f = fixture((a, i) =>
    a === 'metricsOpen'
      ? Promise.reject(Error('Lost'))
      : a === 'metricsReceipt'
        ? receipt(i, 'open', { found: false, terminal: null, recordId: null, streamId: null, version: null })
        : receipt(i, 'open', { terminal: 'rejected', recordId: null, streamId: null, version: null }),
  );
  await f.session.save('open', { ref });
  f.session.dispose();
  const s = createMetricsSession('u1', f.call, () => {}, f.marker);
  s.start();
  await s.recover();
  assert.equal(s.snapshot().phase, 'uncertain');
  await s.cancelPending();
  assert.equal(f.calls[2].a, 'metricsAbandon');
  assert.equal(f.marker.read(), null);
});
test('timer ready for handoff uses metricsCommand only and never submits actual work', async () => {
  const f = fixture((a, i) => receipt(i, 'submit'));
  await f.session.save('submit', { streamId: 'stream1', expectedVersion: 1, sourceVersion: hash, waiting: null });
  assert.equal(f.calls[0].a, 'metricsCommand');
  assert.equal(f.calls[0].i.action, 'submit');
  assert.equal(f.calls[0].i.expectedVersion, 1);
  assert.equal(f.session.snapshot().phase, 'done');
});
test('repeat actions and delayed disposed claim cannot send duplicate timing work', async () => {
  let finish;
  const f = fixture((a, i) => new Promise((r) => (finish = () => r(receipt(i)))));
  const p = f.session.save('open', { ref });
  await f.session.save('open', { ref });
  assert.equal(f.calls.length, 1);
  finish();
  await p;
  let release;
  const g = fixture((a, i) => receipt(i));
  g.marker.claim = (fn) => new Promise((r) => (release = () => r(fn())));
  const q = g.session.save('open', { ref });
  g.session.dispose();
  release();
  await q;
  assert.equal(g.calls.length, 0);
});
import { HttpApi } from './http-test-loader.mjs';
test('transport pins identity and account before and after POST; no domain operation whitelist', async () => {
  const old = global.fetch,
    a = new HttpApi('https://synthetic.invalid');
  let account = 'a',
    calls = [];
  a.ready = async () => ({ ms: { account: () => ({ homeAccountId: account, tenantId: 't', localAccountId: account }) } });
  a.bearer = async () => 'synthetic';
  global.fetch = async (u) => {
    calls.push(u);
    return { ok: true, json: async () => (u.endsWith('/me') ? { user: { id: 'u1' } } : ((account = 'b'), identity)) };
  };
  try {
    await assert.rejects(a.itMetricsAct('u1', 'metricsOpen', { ref }), /Sign-in changed/);
    assert.equal(calls.length, 2);
    await assert.rejects(a.itMetricsAct('u1', 'jobStep', {}));
    assert.equal(calls.length, 2);
  } finally {
    global.fetch = old;
  }
});
