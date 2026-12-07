import { describe, it, expect } from 'vitest';
import {
  WorkflowMetricsService,
  nextMetricSegment,
  businessMinutes,
  metricDurations,
  metricPercentiles,
  type MetricPort,
  type MetricAuthorityResolver,
} from '../src/it-workflow-metrics';
import type {
  MetricRef,
  MetricStream,
  MetricReceipt,
  MetricCalendar,
  MetricAuthority,
  MetricCommand,
} from '../src/it-workflow-metrics-types';
const cal: MetricCalendar = {
  version: 1,
  timezone: 'Asia/Kuala_Lumpur',
  weekdays: [1, 2, 3, 4, 5],
  windows: [
    { fromMinute: 540, toMinute: 780 },
    { fromMinute: 840, toMinute: 1080 },
  ],
  holidays: [],
};
const ref: MetricRef = { workflow: 'job', recordId: 'job1', stage: 'work', cycle: 1, coverageSegment: 1, complexity: 'routine' };
let seq = 0;
const uuid = () => `11111111-1111-4111-8111-${String(++seq).padStart(12, '0')}`;
function fixture() {
  let now = '2026-11-02T01:00:00Z',
    problem = false,
    active = true;
  const targets: any[] = [];
  const rows = new Map<string, MetricStream>(),
    receipts = new Map<string, MetricReceipt>(),
    audits: unknown[] = [];
  let tail = Promise.resolve();
  let authority: MetricAuthority = {
    actorId: 'staff',
    ref,
    sourceVersion: '1',
    ownerId: 'staff',
    canView: true,
    canTrackOwn: true,
    canOversee: false,
    eligibleWaitOwnerIds: ['manager'],
    domainTerminal: false,
    domainTerminalAt: null,
    boundaryChanged: false,
    quality: {
      firstPassAccepted: null,
      returnCount: null,
      reopenedCount: null,
      requiredEvidenceComplete: null,
      errorCount: null,
      requesterConfirmed: null,
      evidenceRefs: [],
    },
  };
  const port: MetricPort = {
    problems: async () => (problem ? ['missing'] : []),
    transaction: async (_owner, fn) => {
      const previous = tail;
      let release!: () => void;
      tail = new Promise((r) => (release = r));
      await previous;
      const before = structuredClone([...rows]),
        rec = structuredClone([...receipts]),
        n = audits.length;
      try {
        return await fn(port);
      } catch (e) {
        rows.clear();
        for (const [k, v] of before) rows.set(k, v);
        receipts.clear();
        for (const [k, v] of rec) receipts.set(k, v);
        audits.length = n;
        throw e;
      } finally {
        release();
      }
    },
    lockRequest: async () => {},
    lockStream: async () => {},
    stream: async (id) => structuredClone(rows.get(id) ?? null),
    streams: async () => structuredClone([...rows.values()]),
    nextSegment: async (r) => nextMetricSegment([...rows.values()], r),
    receipt: async (o, id) => structuredClone(receipts.get(o + ':' + id) ?? null),
    putStream: async (s) => {
      rows.set(s.id, structuredClone(s));
    },
    putReceipt: async (r) => {
      receipts.set(r.userId + ':' + r.requestId, structuredClone(r));
    },
    target: async (r) =>
      targets.filter((t) => t.workflow === r.workflow && t.stage === r.stage && t.complexity === r.complexity).at(-1) ?? null,
    targets: async () => structuredClone(targets),
    appendTarget: async (t) => {
      targets.push(structuredClone(t));
    },
    calendar: async () => cal,
    audit: async (a) => {
      audits.push(a);
    },
  };
  const resolver: MetricAuthorityResolver = {
    lockBoundaryOwner: async (id) => active && (authority.boundaryChanged || authority.ownerId !== id),
    lockIdentity: async () => active,
    mayReviewTargets: async (id) => id === 'manager',
    lockTargetReviewer: async (id) => id === 'manager',
    activeIdentity: async () => active,
    resolve: async (id, r) => ({ ...structuredClone(authority), actorId: id, ref: r }),
    lockAndResolve: async (id, r) => ({ ...structuredClone(authority), actorId: id, ref: r }),
  };
  const svc = new WorkflowMetricsService(port, resolver, () => now);
  return {
    svc,
    port,
    rows,
    receipts,
    audits,
    setNow: (v: string) => (now = v),
    setAuthority: (v: Partial<MetricAuthority>) => Object.assign(authority, v),
    setActive: (v: boolean) => (active = v),
    setProblem: (v: boolean) => (problem = v),
    open: () => svc.open('staff', ref, uuid()),
    cmd: (s: MetricReceipt, action: MetricCommand['action'], waiting: MetricCommand['waiting'] = null) =>
      svc.command('staff', {
        requestId: uuid(),
        streamId: s.streamId,
        expectedVersion: s.version,
        sourceVersion: authority.sourceVersion,
        action,
        waiting,
      }),
  };
}
describe('prospective workflow timing core — synthetic port, no runtime/PG assertion', () => {
  it('separates active queue waiting and review; submission never approves domain work', async () => {
    const f = fixture();
    let r = await f.open();
    f.setNow('2026-11-02T01:05:00Z');
    r = await f.cmd(r, 'start');
    f.setNow('2026-11-02T01:15:00Z');
    r = await f.cmd(r, 'wait', {
      reason: 'supplier',
      ownerId: 'manager',
      note: 'Await signed delivery reference',
      reviewAt: '2026-11-02T03:00:00Z',
    });
    f.setNow('2026-11-02T01:35:00Z');
    r = await f.cmd(r, 'resume');
    f.setNow('2026-11-02T01:40:00Z');
    r = await f.cmd(r, 'submit');
    f.setNow('2026-11-02T01:50:00Z');
    const b = await f.svc.board('staff'),
      d = b.rows[0].durations;
    expect(d).toMatchObject({
      activeMinutes: 15,
      queueMinutes: 5,
      externalWaitMinutes: 20,
      handoffWaitMinutes: 10,
      elapsedMinutes: 50,
      businessElapsedMinutes: 50,
    });
    expect(b.rows[0].quality.firstPassAccepted).toBeNull();
    expect(b.rows[0].stream.mode).toBe('submitted');
    await expect(f.svc.closeFromDomain('staff', ref, uuid())).rejects.toThrow('authoritative');
  });
  it('domain-backed completion stops elapsed clock and keeps source quality distinct', async () => {
    const f = fixture();
    let r = await f.open();
    r = await f.cmd(r, 'start');
    f.setNow('2026-11-02T01:10:00Z');
    f.setAuthority({ domainTerminal: true, domainTerminalAt: '2026-11-02T01:10:00Z' });
    await f.svc.closeFromDomain('staff', ref, uuid());
    f.setNow('2026-11-03T01:00:00Z');
    expect((await f.svc.board('staff')).rows[0].durations!.elapsedMinutes).toBe(10);
    await expect(f.cmd(r, 'pause')).rejects.toThrow();
  });
  it('owner UUID retry is idempotent; different payload and stale versions fail', async () => {
    const f = fixture(),
      r = await f.open(),
      c: MetricCommand = {
        requestId: uuid(),
        streamId: r.streamId,
        expectedVersion: 1,
        sourceVersion: '1',
        action: 'start',
        waiting: null,
      };
    const a = await f.svc.command('staff', c);
    expect(await f.svc.command('staff', c)).toEqual(a);
    expect(f.rows.get(r.streamId)!.events).toHaveLength(2);
    await expect(f.svc.command('staff', { ...c, action: 'pause' })).rejects.toThrow('different');
    await expect(f.svc.command('staff', { ...c, requestId: uuid() })).rejects.toThrow('changed');
  });
  it('concurrent start cannot double count another active stage', async () => {
    const f = fixture(),
      a = await f.open(),
      b = await f.svc.open('staff', { ...ref, recordId: 'job2' }, uuid());
    const out = await Promise.allSettled([f.cmd(a, 'start'), f.cmd(b, 'start')]);
    expect(out.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect([...f.rows.values()].filter((x) => x.mode === 'active')).toHaveLength(1);
  });
  it('scope loss, source drift, closed actor, missing storage and another owner fail closed', async () => {
    for (const mutate of [
      (f: ReturnType<typeof fixture>) => f.setAuthority({ canView: false }),
      (f) => f.setAuthority({ sourceVersion: '2' }),
      (f) => f.setActive(false),
      (f) => f.setProblem(true),
      (f) => f.setAuthority({ ownerId: 'other' }),
    ]) {
      const f = fixture(),
        r = await f.open();
      mutate(f);
      await expect(
        f.svc.command('staff', {
          requestId: uuid(),
          streamId: r.streamId,
          expectedVersion: 1,
          sourceVersion: '1',
          action: 'start',
          waiting: null,
        }),
      ).rejects.toThrow();
      expect(f.rows.get(r.streamId)!.events).toHaveLength(1);
    }
  });
  it('authority drift during target lookup or active-stream scan prevents a write', async () => {
    let f = fixture();
    f.port.calendar = async () => {
      f.setAuthority({ canTrackOwn: false });
      return cal;
    };
    await expect(f.open()).rejects.toThrow('changed');
    expect(f.rows.size).toBe(0);
    f = fixture();
    const r = await f.open();
    f.port.streams = async () => {
      f.setAuthority({ ownerId: 'other' });
      return [...f.rows.values()];
    };
    await expect(f.cmd(r, 'start')).rejects.toThrow('changed');
    expect(f.rows.get(r.streamId)!.events).toHaveLength(1);
  });
  it('reassigned stage never advertises tracking against another stored owner', async () => {
    const f = fixture();
    await f.open();
    f.setAuthority({ ownerId: 'other', canOversee: true });
    const row = (await f.svc.board('other')).rows[0];
    expect(row.canTrackOwn).toBe(false);
    expect(row.durations).toBeNull();
    expect(row.measurementIssue).toBe('assignment_boundary_unverified');
  });
  it('only current Manager reviews immutable target versions, existing stage retains its old snapshot', async () => {
    const f = fixture(),
      input = {
        requestId: uuid(),
        workflow: 'job' as const,
        stage: 'work' as const,
        complexity: 'routine' as const,
        expectedVersion: 0,
        workMin: 5,
        workMax: 10,
        businessDueMinutes: 60,
        provisional: true,
        reason: 'Pilot estimate; calibrate measured comparable cases',
      };
    await expect(f.svc.reviewTarget('staff', input)).rejects.toThrow('Manager');
    await f.svc.reviewTarget('manager', input);
    const r = await f.open();
    await f.svc.reviewTarget('manager', { ...input, requestId: uuid(), expectedVersion: 1, workMax: 15 });
    expect(f.rows.get(r.streamId)!.target!.workMax).toBe(10);
    expect(await f.port.targets()).toHaveLength(2);
    await expect(f.svc.reviewTarget('manager', { ...input, requestId: uuid(), expectedVersion: 1 })).rejects.toThrow('changed');
  });
  it('wait requires accountable permitted owner, actual reason and future review', async () => {
    const f = fixture(),
      r = await f.open();
    for (const waiting of [
      null,
      { reason: 'supplier', ownerId: 'stranger', note: 'Waiting for supplier', reviewAt: '2026-11-02T03:00:00Z' },
      { reason: 'supplier', ownerId: 'manager', note: 'Waiting for supplier', reviewAt: '2026-11-02T00:00:00Z' },
    ])
      await expect(f.cmd(r, 'wait', waiting as any)).rejects.toThrow();
  });
  it('clock rollback refuses write and preserves evidence; future event history rejected', async () => {
    const f = fixture(),
      r = await f.open();
    f.setNow('2026-11-02T00:59:59Z');
    await expect(f.cmd(r, 'start')).rejects.toThrow('backwards');
    expect(f.rows.get(r.streamId)!.events).toHaveLength(1);
    expect(() => metricDurations(f.rows.get(r.streamId)!, '2026-11-01T00:00:00Z')).toThrow();
  });
  it('receipt remains owner-bound and does not reveal another staff receipt', async () => {
    const f = fixture(),
      r = await f.open();
    expect(await f.svc.receipt('other', r.requestId)).toBeNull();
    expect(await f.svc.receipt('staff', r.requestId)).toEqual(r);
    f.setActive(false);
    await expect(f.svc.receipt('staff', r.requestId)).rejects.toThrow();
  });
  it('audit failure rolls back interval and receipt in transactional port', async () => {
    const f = fixture(),
      r = await f.open();
    f.port.audit = async () => {
      throw Error('Synthetic storage failure');
    };
    await expect(f.cmd(r, 'start')).rejects.toThrow();
    expect(f.rows.get(r.streamId)!.version).toBe(1);
    expect(f.receipts.size).toBe(1);
  });
  it('Malaysia business calendar excludes lunch, weekends and explicit holidays', () => {
    expect(businessMinutes('2026-11-02T04:30:00Z', '2026-11-02T06:30:00Z', cal)).toBe(60);
    expect(businessMinutes('2026-11-06T09:00:00Z', '2026-11-09T02:00:00Z', cal)).toBe(120);
    expect(businessMinutes('2026-11-02T01:00:00Z', '2026-11-02T10:00:00Z', { ...cal, holidays: ['2026-11-02'] })).toBe(0);
    expect(() =>
      businessMinutes('2026-11-02', '2026-11-03', {
        ...cal,
        windows: [
          { fromMinute: 10, toMinute: 30 },
          { fromMinute: 20, toMinute: 40 },
        ],
      }),
    ).toThrow();
  });
  it('median and nearest-rank p90 carry sample count, empty is unknown not zero', () => {
    expect(metricPercentiles([])).toEqual({ sampleCount: 0, median: null, p90: null });
    expect(metricPercentiles([10, 20, 30, 40])).toEqual({ sampleCount: 4, median: 25, p90: 40 });
    expect(() => metricPercentiles([NaN])).toThrow();
  });
});

import { generateDataset } from '../src/seed';
import { jobMetricQuality, ticketMetricQuality } from '../src/it-workflow-quality';
it('quality never equates timeout, legacy status or proxy confirmation with requester success', () => {
  const ds = generateDataset({ today: '2026-11-02', now: '2026-11-02T01:00:00Z' }),
    t = structuredClone(ds.itTickets[0]);
  Object.assign(t, { status: 'resolved', confirmedAt: null, reopened: 0 });
  expect(ticketMetricQuality(t).requesterConfirmed).toBeNull();
  Object.assign(t, { confirmedAt: '2026-11-02T01:00:00Z', raisedFor: 'External caller' });
  expect(ticketMetricQuality(t).requesterConfirmed).toBeNull();
  const j = structuredClone(ds.itJobs[0]);
  Object.assign(j, { status: 'accepted', returns: 0, log: [] });
  expect(jobMetricQuality(j).firstPassAccepted).toBeNull();
});
it('quality distinguishes actual requester confirmation from linked IT checker decision', () => {
  const ds = generateDataset({ today: '2026-11-02', now: '2026-11-02T01:00:00Z' }),
    t = structuredClone(ds.itTickets[0]);
  Object.assign(t, {
    sourceRef: 'web:issue1',
    confirmedAt: '2026-11-02T01:00:00Z',
    raisedFor: null,
    reopened: 1,
    webHistory: [{ action: 'confirm', actorId: 'different-checker', at: '2026-11-02T01:00:00Z' }],
  });
  expect(ticketMetricQuality(t).requesterConfirmed).toBeNull();
  t.webHistory![0].actorId = t.raisedById;
  expect(ticketMetricQuality(t)).toMatchObject({ requesterConfirmed: true, firstPassAccepted: false, reopenedCount: 1, errorCount: null });
});
import { metricCohorts } from '../src/it-workflow-metrics';
it('open work is backlog not completed percentile; unknown quality is not counted as success', async () => {
  const f = fixture();
  await f.open();
  f.setNow('2026-11-02T01:10:00Z');
  const rows = (await f.svc.board('staff')).rows;
  expect(metricCohorts(rows)[0]).toMatchObject({
    completedCount: 0,
    openCount: 1,
    active: { sampleCount: 0, median: null, p90: null },
    firstPass: { knownCount: 0, passedCount: 0 },
    onTime: { knownCount: 0, passedCount: 0 },
  });
});
it('explicit owner cancellation tombstones never-arrived UUID and never replaces committed evidence', async () => {
  const f = fixture(),
    id = uuid();
  const rejected = await f.svc.abandon('staff', id, 'open');
  expect(rejected).toMatchObject({ terminal: 'rejected', streamId: null, version: null });
  await expect(f.svc.open('staff', ref, id)).rejects.toThrow('different');
  expect(f.rows.size).toBe(0);
  const r = await f.open();
  expect(await f.svc.abandon('staff', r.requestId, 'open')).toEqual(r);
  await expect(f.svc.abandon('staff', r.requestId, 'wait')).rejects.toThrow('another');
});
it('ready-for-handoff is self-reported, may resume, and is not a domain review-queue claim', async () => {
  const f = fixture();
  let r = await f.open();
  r = await f.cmd(r, 'start');
  r = await f.cmd(r, 'submit');
  f.setNow('2026-11-02T01:05:00Z');
  let b = await f.svc.board('staff');
  expect(b.rows[0].allowedActions).toEqual(['resume']);
  expect(b.rows[0].durations!.handoffWaitMinutes).toBe(5);
  r = await f.cmd(r, 'resume');
  expect((await f.svc.board('staff')).rows[0].stream.mode).toBe('active');
});
