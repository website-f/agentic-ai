import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';
const require = createRequire(import.meta.url),
  core = require(process.env.PRIMA_METRICS_CORE ?? '../packages/core/dist/index.js');
const compile = (p) =>
    ts.transpileModule(fs.readFileSync(new URL('../apps/web/src/' + p, import.meta.url), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
    }).outputText,
  url = (s) => 'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
const { decodeMetricChoices, decodeMetricBoard, decodeMetricTargets, decodeMetricRecovery, createMetricsSession } = await import(
  url(compile('it-metrics/client.ts').replace("'../it-manual/session'", JSON.stringify(url(compile('it-manual/session.ts')))))
);
let seq = 0;
const uuid = () => `44444444-4444-4444-8444-${String(++seq).padStart(12, '0')}`;
function fixture() {
  let now = '2026-11-02T01:00:00Z';
  const ds = core.generateDataset({ today: '2026-11-02', now }),
    store = new core.MemoryStore(ds),
    svc = new core.PrimaService(store, () => now),
    u = ds.users.find((u) => u.id === 'u-it-ex1'),
    mgr = ds.users.find((u) => u.id === 'u-it-mgr'),
    job = ds.itJobs.find((j) => j.assigneeId === u.id);
  Object.assign(job, { status: 'todo', returns: 0, log: [], submittedAt: null, acceptedAt: null, checkedBy: null });
  const choices = async (user = u) => decodeMetricChoices(await svc.itAct(user, 'metricsChoices', {}), user.id),
    board = async (user = u) => decodeMetricBoard(await svc.itAct(user, 'metricsBoard', {}), user.id),
    save = async (user, kind, payload) => {
      let pending = null;
      const s = createMetricsSession(
        user.id,
        (a, i) => svc.itAct(user, a, i),
        () => {},
        { read: () => pending, write: (p) => (pending = p), remove: () => (pending = null), claim: (fn) => fn() },
        uuid,
      );
      await s.save(kind, payload);
      return s.snapshot();
    };
  return { ds, store, svc, u, mgr, job, choices, board, save, setNow: (x) => (now = x) };
}
async function opened(f) {
  const c = await f.choices(),
    ref = c.refs.find((r) => r.recordId === f.job.id && r.stage === 'work');
  assert.ok(ref);
  assert.equal((await f.save(f.u, 'open', { ref })).phase, 'done');
  return (await f.board()).rows.find((r) => r.stream.ref.recordId === f.job.id);
}
const command = (r) => ({ streamId: r.stream.id, expectedVersion: r.stream.version, sourceVersion: r.currentSourceVersion, waiting: null });
test('real gateway staff interval +ready/handoff/resume never submits underlying job; calendar and quality unknown stay unknown', async () => {
  const f = fixture();
  let r = await opened(f);
  assert.equal(r.stream.coverage, 'prospective_only');
  await f.save(f.u, 'start', command(r));
  f.setNow('2026-11-02T01:10:00Z');
  r = (await f.board()).rows[0];
  assert.equal(r.durations.activeMinutes, 10);
  assert.equal(r.durations.businessElapsedMinutes, null);
  assert.equal(r.quality.firstPassAccepted, null);
  assert.equal((await f.save(f.u, 'submit', command(r))).phase, 'done');
  r = (await f.board()).rows[0];
  assert.deepEqual(r.allowedActions, ['resume']);
  f.setNow('2026-11-02T01:15:00Z');
  r = (await f.board()).rows[0];
  assert.equal(r.durations.handoffWaitMinutes, 5);
  await f.save(f.u, 'resume', command(r));
  assert.equal(f.job.status, 'todo');
  assert.equal(f.job.acceptedAt, null);
});
test('real domain submission makes durations unknown until explicit sync, never fabricated acceptance', async () => {
  const f = fixture();
  let r = await opened(f);
  await f.save(f.u, 'start', command(r));
  f.setNow('2026-11-02T01:12:00Z');
  Object.assign(f.job, {
    status: 'submitted',
    submittedAt: '2026-11-02T01:12:00Z',
    log: [{ at: '2026-11-02T01:12:00Z', by: f.u.name, byId: f.u.id, what: 'submit', note: 'Synthetic actual domain submission' }],
  });
  r = (await f.board()).rows[0];
  assert.equal(r.durations, null);
  assert.equal(r.canSyncTerminal, true);
  assert.equal((await f.save(f.u, 'sync', { ref: r.stream.ref })).phase, 'done');
  const b = await f.board();
  assert.equal(b.rows[0].durations.elapsedMinutes, 12);
  assert.equal(b.rows[0].quality.firstPassAccepted, null);
  assert.equal(b.cohorts[0].firstPass.knownCount, 0);
});
test('real target review Manager-only and versioned snapshot never rewrites an existing timer', async () => {
  const f = fixture();
  const before = await opened(f);
  assert.equal(before.stream.target, null);
  assert.equal((await f.choices()).canReviewTargets, false);
  assert.equal((await f.choices(f.mgr)).canReviewTargets, true);
  const targets = decodeMetricTargets(await f.svc.itAct(f.mgr, 'metricsTargets', {}), f.mgr.id);
  assert.equal(targets.targets.length, 0);
  assert.equal(
    (
      await f.save(f.mgr, 'target', {
        workflow: 'job',
        stage: 'work',
        complexity: 'unclassified',
        expectedVersion: 0,
        workMin: 5,
        workMax: 10,
        businessDueMinutes: null,
        provisional: true,
        reason: 'Synthetic pilot target proposal',
      })
    ).phase,
    'done',
  );
  assert.equal((await f.board()).rows[0].stream.target, null);
  await assert.rejects(f.svc.itAct(f.u, 'metricsTargets', {}));
  assert.equal(decodeMetricTargets(await f.svc.itAct(f.mgr, 'metricsTargets', {}), f.mgr.id).targets[0].version, 1);
});
test('real assignment boundary owner can reconcile unknown and successor opens only server-derived next segment', async () => {
  const f = fixture();
  let r = await opened(f);
  await f.save(f.u, 'start', command(r));
  f.job.assigneeId = 'u-it-ex2';
  const recovery = decodeMetricRecovery(await f.svc.itAct(f.u, 'metricsRecovery', {}), f.u.id);
  assert.equal(recovery.rows[0].canReconcileBoundary, true);
  assert.equal((await f.save(f.u, 'reconcile', { ref: recovery.rows[0].ref })).phase, 'done');
  const nextUser = f.ds.users.find((u) => u.id === 'u-it-ex2'),
    next = (await f.choices(nextUser)).refs.find((x) => x.recordId === f.job.id && x.stage === 'work');
  assert.equal(next.coverageSegment, 2);
  assert.equal((await f.save(nextUser, 'open', { ref: next })).phase, 'done');
  assert.equal(f.ds.itMetricStreams[0].boundaryUnknown, true);
  assert.equal(f.ds.itMetricStreams[0].closedQuality.firstPassAccepted, null);
  assert.equal(f.job.status, 'todo');
});
test('real unsupported stages and HR visibility remain bounded, not universal timing or new HR authority', async () => {
  const f = fixture(),
    c = await f.choices();
  for (const k of ['asset_entry', 'import_review', 'inspection', 'rental_bill', 'procurement', 'onboarding', 'connection_setup'])
    assert.equal(c.coverage.find((x) => x.workflow === k).state, 'not_instrumented');
  const hr = f.ds.users.find((u) => u.department === 'hr');
  assert.equal((await f.choices(hr)).canReviewTargets, false);
  assert.equal((await f.board(hr)).rows.length, 0);
});
