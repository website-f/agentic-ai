import { it, expect } from 'vitest';
import { generateDataset } from '../src/seed';
import { MemoryStore } from '../src/store';
import { StoreMetricPort } from '../src/it-workflow-metrics-store';
import { ItMetricAuthorityResolver } from '../src/it-workflow-metrics-adapters';
import { WorkflowMetricsService } from '../src/it-workflow-metrics';
import type { MetricRef, MetricCommand } from '../src/it-workflow-metrics-types';
let seq = 1000;
const uuid = () => `22222222-2222-4222-8222-${String(++seq).padStart(12, '0')}`;
class StrictUpdateStore extends MemoryStore {
  override async update(table: any, id: any, patch: any): Promise<any> {
    if ('id' in patch || 'companyId' in patch) throw Error('Immutable PgStore keys in update');
    return super.update(table, id, patch);
  }
}
function f() {
  let now = '2026-11-02T01:00:00Z';
  const ds = generateDataset({ today: '2026-11-02', now }),
    u = ds.users.find((u) => u.id === 'u-it-ex1')!,
    store = new StrictUpdateStore(ds),
    port = new StoreMetricPort(store),
    authority = new ItMetricAuthorityResolver(port, () => now),
    svc = new WorkflowMetricsService(port, authority, () => now),
    job = ds.itJobs.find((j) => j.assigneeId === u.id)!;
  Object.assign(job, { status: 'todo', returns: 0, log: [], submittedAt: null, acceptedAt: null, checkedBy: null });
  const ref: MetricRef = { workflow: 'job', recordId: job.id, stage: 'work', cycle: 1, coverageSegment: 1, complexity: 'unclassified' };
  return { ds, u, store, port, authority, svc, job, ref, setNow: (v: string) => (now = v) };
}
it('actual current job assignment admits own tracker without starting or accepting domain work', async () => {
  const x = f(),
    c = await x.authority.choices(x.u.id);
  expect(c.refs.some((r) => r.recordId === x.job.id && r.stage === 'work')).toBe(true);
  const a = await x.authority.resolve(x.u.id, x.ref, x.port),
    r = await x.svc.open(x.u.id, x.ref, uuid());
  await x.svc.command(x.u.id, {
    requestId: uuid(),
    streamId: r.streamId,
    expectedVersion: 1,
    sourceVersion: a.sourceVersion,
    action: 'start',
    waiting: null,
  });
  expect(x.job.status).toBe('todo');
  x.setNow('2026-11-02T01:10:00Z');
  const row = (await x.svc.board(x.u.id)).rows[0];
  expect(row.durations!.activeMinutes).toBe(10);
  expect(row.durations!.businessElapsedMinutes).toBeNull();
  expect(row.quality.firstPassAccepted).toBeNull();
});
it('unassigned staff, invented cycle/classification and unsupported workflow cannot mint timing records', async () => {
  const x = f();
  await expect(x.svc.open('u-it-ex2', x.ref, uuid())).rejects.toThrow();
  for (const ref of [
    { ...x.ref, cycle: 99 },
    { ...x.ref, complexity: 'routine' as const },
    { ...x.ref, workflow: 'rental_bill' as const },
  ])
    await expect(x.svc.open(x.u.id, ref, uuid())).rejects.toThrow();
  expect(x.ds.itMetricStreams).toHaveLength(0);
});
it('current role loss and reassignment block further interval writes; no fake historical time', async () => {
  const x = f(),
    a = await x.authority.resolve(x.u.id, x.ref, x.port),
    r = await x.svc.open(x.u.id, x.ref, uuid()),
    cmd: MetricCommand = {
      requestId: uuid(),
      streamId: r.streamId,
      expectedVersion: 1,
      sourceVersion: a.sourceVersion,
      action: 'start',
      waiting: null,
    };
  x.job.assigneeId = 'u-it-ex2';
  await expect(x.svc.command(x.u.id, cmd)).rejects.toThrow();
  expect(x.ds.itMetricStreams[0].events).toHaveLength(1);
  x.u.accessClosedFrom = '2026-11-02';
  x.u.accessClosed = { at: '2026-11-02T01:00:00Z', byId: 'manager', reason: 'Synthetic closure' } as any;
  await expect(x.svc.receipt(x.u.id, r.requestId)).rejects.toThrow();
});
it('authoritative submitted evidence closes work stage only, never implies final acceptance', async () => {
  const x = f(),
    a = await x.authority.resolve(x.u.id, x.ref, x.port),
    r = await x.svc.open(x.u.id, x.ref, uuid());
  await x.svc.command(x.u.id, {
    requestId: uuid(),
    streamId: r.streamId,
    expectedVersion: 1,
    sourceVersion: a.sourceVersion,
    action: 'start',
    waiting: null,
  });
  x.setNow('2026-11-02T01:12:00Z');
  Object.assign(x.job, {
    status: 'submitted',
    submittedAt: '2026-11-02T01:12:00Z',
    log: [{ at: '2026-11-02T01:12:00Z', by: x.u.name, byId: x.u.id, what: 'submit', note: 'Actual domain submission' }],
  });
  const pending = (await x.svc.board(x.u.id)).rows[0];
  expect(pending.durations).toBeNull();
  expect(pending.canSyncTerminal).toBe(true);
  await x.svc.closeFromDomain(x.u.id, x.ref, uuid());
  const row = (await x.svc.board(x.u.id)).rows[0];
  expect(row.durations!.elapsedMinutes).toBe(12);
  expect(row.quality.firstPassAccepted).toBeNull();
  expect(x.job.status).toBe('submitted');
});
it('Manager owns target review, Lead/HR/Finance do not gain that permission', async () => {
  const x = f();
  for (const id of ['u-it-ex1', 'u-it-lead']) expect(await x.authority.lockTargetReviewer(id, x.port)).toBe(false);
  expect(await x.authority.lockTargetReviewer('u-it-mgr', x.port)).toBe(true);
});
it('ordinary requester gets only own confirmation timing without IT team discovery', async () => {
  const x = f(),
    u = x.ds.users.find((u) => u.role === 'company_manager') ?? x.ds.users.find((u) => u.role === 'employee');
  expect(u).toBeTruthy();
  const t = x.ds.itTickets[0];
  Object.assign(t, {
    raisedById: u!.id,
    raisedBy: u!.name,
    raisedFor: null,
    status: 'resolved',
    resolvedAt: '2026-11-02T01:00:00Z',
    confirmedAt: null,
    resolvedById: x.u.id,
    assignedToId: x.u.id,
    sourceRef: null,
    reopened: 0,
  });
  const choices = await x.authority.choices(u!.id);
  expect(choices.refs.some((r) => r.recordId === t.id && r.stage === 'confirm')).toBe(true);
  expect(choices.refs.every((r) => r.stage === 'confirm')).toBe(true);
  await x.svc.open(
    u!.id,
    { workflow: 'ticket', recordId: t.id, stage: 'confirm', cycle: 1, coverageSegment: 1, complexity: 'unclassified' },
    uuid(),
  );
  expect((await x.svc.board(u!.id)).rows).toHaveLength(1);
});
it('HR with stale Lead tag cannot gain technical timer authority from broad legacy board flags', async () => {
  const x = f();
  x.u.department = 'hr';
  x.u.itRole = 'lead';
  x.job.assigneeId = 'u-it-ex2';
  x.job.technical = true;
  x.job.status = 'submitted';
  const ref = { ...x.ref, stage: 'check' as const };
  const a = await x.authority.resolve(x.u.id, ref, x.port).catch(() => null);
  expect(a?.canTrackOwn ?? false).toBe(false);
  await expect(x.svc.open(x.u.id, ref, uuid())).rejects.toThrow();
});
it('old owner can retire a genuinely reassigned active interval as permanently unknown, never completion credit', async () => {
  const x = f(),
    a = await x.authority.resolve(x.u.id, x.ref, x.port),
    r = await x.svc.open(x.u.id, x.ref, uuid());
  await x.svc.command(x.u.id, {
    requestId: uuid(),
    streamId: r.streamId!,
    expectedVersion: 1,
    sourceVersion: a.sourceVersion,
    action: 'start',
    waiting: null,
  });
  await expect(x.svc.reconcileBoundary(x.u.id, x.ref, uuid())).rejects.toThrow('server-verified');
  x.job.assigneeId = 'u-it-ex2';
  await expect(x.svc.reconcileBoundary('u-it-mgr', x.ref, uuid())).rejects.toThrow('original');
  x.setNow('2026-11-02T03:00:00Z');
  await x.svc.reconcileBoundary(x.u.id, x.ref, uuid());
  expect(x.ds.itMetricStreams[0]).toMatchObject({ mode: 'closed', boundaryUnknown: true, closedQuality: { firstPassAccepted: null } });
  expect(x.ds.itMetricStreams[0].events.at(-1)!.action).toBe('boundary_unknown');
  expect(x.job.status).toBe('todo');
});
import { PrimaService } from '../src/service';
it('actual service gateway preserves kind-bound recovery and never treats missing receipt as safe cancellation', async () => {
  const x = f(),
    svc = new PrimaService(x.store, () => '2026-11-02T01:00:00Z'),
    id = uuid(),
    missing = (await svc.itAct(x.u, 'metricsReceipt', { requestId: id, kind: 'open' })) as any;
  expect(missing).toMatchObject({ found: false, terminal: null });
  const cancelled = (await svc.itAct(x.u, 'metricsAbandon', { requestId: id, kind: 'open' })) as any;
  expect(cancelled).toMatchObject({ terminal: 'rejected', recordId: null, version: null });
  await expect(svc.itAct(x.u, 'metricsOpen', { requestId: id, ref: x.ref })).rejects.toThrow();
  const saved = (await svc.itAct(x.u, 'metricsOpen', { requestId: uuid(), ref: x.ref })) as any;
  expect(saved).toMatchObject({ serviceId: 'it-workflow-metrics', kind: 'open', terminal: 'committed', found: true, version: 1 });
  await expect(svc.itAct(x.u, 'metricsReceipt', { requestId: saved.requestId, kind: 'target' })).rejects.toThrow('another');
  expect(x.job.status).toBe('todo');
});
it('gateway rejects injected role/quality fields and reports unsupported stages explicitly', async () => {
  const x = f(),
    svc = new PrimaService(x.store, () => '2026-11-02T01:00:00Z');
  await expect(svc.itAct(x.u, 'metricsOpen', { requestId: uuid(), ref: x.ref, approved: true })).rejects.toThrow('exactly');
  const b = (await svc.itAct(x.u, 'metricsChoices', {})) as any;
  expect(b.coverage.find((r: any) => r.workflow === 'procurement').state).toBe('not_instrumented');
  expect(b.configuration).toBe('ready');
  expect(x.ds.itMetricStreams).toHaveLength(0);
});
it('another actor finishing the assigned work cannot credit the original timer owner', async () => {
  const x = f(),
    a = await x.authority.resolve(x.u.id, x.ref, x.port),
    r = await x.svc.open(x.u.id, x.ref, uuid());
  await x.svc.command(x.u.id, {
    requestId: uuid(),
    streamId: r.streamId!,
    expectedVersion: 1,
    sourceVersion: a.sourceVersion,
    action: 'start',
    waiting: null,
  });
  x.setNow('2026-11-02T01:20:00Z');
  Object.assign(x.job, {
    status: 'submitted',
    submittedAt: '2026-11-02T01:20:00Z',
    log: [{ at: '2026-11-02T01:20:00Z', by: 'Other doer', byId: 'u-it-ex2', what: 'submit', note: 'Other actor finished' }],
  });
  await expect(x.svc.closeFromDomain(x.u.id, x.ref, uuid())).rejects.toThrow('authoritative');
  expect((await x.svc.board(x.u.id)).rows[0].canSyncTerminal).toBe(false);
  await x.svc.reconcileBoundary(x.u.id, x.ref, uuid());
  expect(x.ds.itMetricStreams[0].boundaryUnknown).toBe(true);
});
it('same-cycle reassignment opens only next server-derived coverage segment after unknown retirement', async () => {
  const x = f(),
    r = await x.svc.open(x.u.id, x.ref, uuid());
  x.job.assigneeId = 'u-it-ex2';
  await expect(x.svc.open('u-it-ex2', { ...x.ref, coverageSegment: 2 }, uuid())).rejects.toThrow();
  await x.svc.reconcileBoundary(x.u.id, x.ref, uuid());
  const choices = await x.authority.choices('u-it-ex2'),
    next = choices.refs.find((q) => q.recordId === x.job.id && q.stage === 'work')!;
  expect(next).toMatchObject({ cycle: 1, coverageSegment: 2 });
  await x.svc.open('u-it-ex2', next, uuid());
  expect(x.ds.itMetricStreams).toHaveLength(2);
  expect(x.ds.itMetricStreams[0].ownerId).toBe(x.u.id);
  expect(x.ds.itMetricStreams[0].boundaryUnknown).toBe(true);
});
it('choices and target read-model do not take authority write locks', async () => {
  const x = f();
  x.store.workflowMetricLock = async () => {
    throw Error('Read called mutation lock');
  };
  await expect(x.authority.choices(x.u.id)).resolves.toBeTruthy();
  await expect(x.svc.targetBoard('u-it-mgr')).resolves.toBeTruthy();
});
// The requester's confirmation never expires (reminders day 3 and 5, then the IT Manager chases: IT confirmReminderDays), so a late
// requester cannot retire the timer; a reopened ticket (new cycle) can, as unknown, never as inferred satisfaction.
it('requester confirmation stays open after the reminders; a reopened ticket permits unknown-boundary recovery, never inferred satisfaction', async () => {
  const x = f(),
    u = x.ds.users.find((u) => u.role === 'company_manager')!,
    t = x.ds.itTickets[0];
  Object.assign(t, {
    raisedById: u.id,
    raisedBy: u.name,
    raisedFor: null,
    status: 'resolved',
    resolvedAt: '2026-11-02T01:00:00Z',
    confirmedAt: null,
    resolvedById: x.u.id,
    assignedToId: x.u.id,
    sourceRef: null,
    reopened: 0,
  });
  const ref: MetricRef = { workflow: 'ticket', recordId: t.id, stage: 'confirm', cycle: 1, coverageSegment: 1, complexity: 'unclassified' };
  await x.svc.open(u.id, ref, uuid());
  x.setNow('2026-11-06T01:00:00Z');
  await expect(x.svc.reconcileBoundary(u.id, ref, uuid())).rejects.toThrow('server-verified');
  Object.assign(t, { status: 'in_progress', reopened: 1 });
  await x.svc.reconcileBoundary(u.id, ref, uuid());
  expect(x.ds.itMetricStreams[0].closedQuality!.requesterConfirmed).toBeNull();
  expect(x.ds.itMetricStreams[0].boundaryUnknown).toBe(true);
});
it('Manager observer keeps existing Lead-owned review timer ownership instead of becoming its owner', async () => {
  const x = f(),
    lead = x.ds.users.find((u) => u.id === 'u-it-lead')!;
  Object.assign(x.job, { status: 'submitted', technical: true, submittedAt: '2026-11-02T01:00:00Z' });
  const ref: MetricRef = { ...x.ref, stage: 'check' };
  const r = await x.svc.open(lead.id, ref, uuid()),
    a = await x.authority.resolve(lead.id, ref, x.port);
  await x.svc.command(lead.id, {
    requestId: uuid(),
    streamId: r.streamId!,
    expectedVersion: 1,
    sourceVersion: a.sourceVersion,
    action: 'start',
    waiting: null,
  });
  const row = (await x.svc.board('u-it-mgr')).rows.find((row) => row.stream.id === r.streamId)!;
  expect(row.stream.ownerId).toBe(lead.id);
  expect(row.measurementIssue).toBeNull();
  expect(row.canTrackOwn).toBe(false);
  expect(row.allowedActions).toEqual([]);
});
it('linked website timer cannot bypass missing bidirectional website issue admission', async () => {
  const x = f(),
    t = x.ds.itTickets[0];
  Object.assign(t, { assignedToId: x.u.id, status: 'in_progress', reopened: 0, sourceRef: 'web:missing-issue' });
  const ref: MetricRef = { workflow: 'website', recordId: t.id, stage: 'work', cycle: 1, coverageSegment: 1, complexity: 'unclassified' };
  await expect(x.svc.open(x.u.id, ref, uuid())).rejects.toThrow();
  expect(x.ds.itMetricStreams).toHaveLength(0);
});
it('RLS-hidden prior owner history does not reset the authoritative next coverage segment', async () => {
  const x = f();
  await x.svc.open(x.u.id, x.ref, uuid());
  x.job.assigneeId = 'u-it-ex2';
  await x.svc.reconcileBoundary(x.u.id, x.ref, uuid());
  const list = x.store.list.bind(x.store),
    get = x.store.get.bind(x.store);
  x.store.list = (async (table: any, filter: any) => {
    const rows = await list(table, filter);
    return table === 'itMetricStreams' ? rows.filter((s: any) => s.ownerId === 'u-it-ex2') : rows;
  }) as any;
  x.store.get = (async (table: any, id: any) => {
    const row = await get(table, id);
    return table === 'itMetricStreams' && row && (row as any).ownerId !== 'u-it-ex2' ? null : row;
  }) as any;
  const choices = await x.authority.choices('u-it-ex2'),
    next = choices.refs.find((q) => q.recordId === x.job.id && q.stage === 'work')!;
  expect(next.coverageSegment).toBe(2);
  expect(await x.port.streams()).toEqual([]);
  await x.svc.open('u-it-ex2', next, uuid());
  expect(x.ds.itMetricStreams).toHaveLength(2);
  expect(x.ds.itMetricStreams[0].ownerId).toBe(x.u.id);
});
it('missing or malformed authoritative segment adapter fails closed without list-derived fallback', async () => {
  const x = f();
  (x.store as any).workflowMetricNextSegment = undefined;
  await expect(x.svc.open(x.u.id, x.ref, uuid())).rejects.toThrow('adapter unavailable');
  expect((await x.authority.choices(x.u.id)).refs).toEqual([]);
  x.store.workflowMetricNextSegment = async () => NaN;
  await expect(x.svc.open(x.u.id, x.ref, uuid())).rejects.toThrow('Invalid workflow coverage segment');
  expect(x.ds.itMetricStreams).toHaveLength(0);
});
