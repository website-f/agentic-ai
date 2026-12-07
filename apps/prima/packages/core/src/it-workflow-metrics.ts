import { unknownMetricQuality } from './it-workflow-quality';
import { sha256Hex } from './audit';
import type {
  MetricAction,
  MetricOperation,
  MetricAuthority,
  MetricBoard,
  MetricCalendar,
  MetricCommand,
  MetricDurations,
  MetricEvent,
  MetricReceipt,
  MetricRef,
  MetricStream,
  MetricTarget,
  MetricTargetReview,
  MetricWaiting,
} from './it-workflow-metrics-types';
import { metricWorkflows } from './it-workflow-metrics-types';
const stages = ['request', 'work', 'check', 'approve', 'confirm'],
  actions = ['start', 'pause', 'wait', 'resume', 'submit'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export class MetricInputError extends Error {}
function fail(s: string): never {
  throw new MetricInputError(s);
}
const ms = (s: string) => {
  const n = Date.parse(s);
  return typeof s === 'string' && Number.isFinite(n) ? n : fail('Invalid server clock.');
};
const canonical = (v: unknown): string =>
  Array.isArray(v)
    ? '[' + v.map(canonical).join(',') + ']'
    : v && typeof v === 'object'
      ? '{' +
        Object.keys(v)
          .sort()
          .map((k) => JSON.stringify(k) + ':' + canonical((v as Record<string, unknown>)[k]))
          .join(',') +
        '}'
      : (JSON.stringify(v) ?? 'null');
export const metricHash = (v: unknown) => sha256Hex(canonical(v));
const hash = metricHash;
const exact = (v: object, keys: string[]) => {
  if (Object.keys(v).sort().join(',') !== keys.sort().join(',')) fail('Unexpected timing fields.');
};
const text = (v: unknown, max = 500) => {
  if (typeof v !== 'string' || v !== v.trim() || v.length < 3 || v.length > max || /[\u0000-\u001f\u007f]/.test(v))
    fail('A bounded, trimmed explanation is required.');
  return v as string;
};
export function metricRefId(ref: MetricRef) {
  if (
    !metricWorkflows.includes(ref.workflow) ||
    !stages.includes(ref.stage) ||
    !['routine', 'complex', 'unclassified'].includes(ref.complexity) ||
    typeof ref.recordId !== 'string' ||
    !ref.recordId ||
    ref.recordId.length > 200 ||
    !Number.isSafeInteger(ref.cycle) ||
    ref.cycle < 1 ||
    !Number.isSafeInteger(ref.coverageSegment) ||
    ref.coverageSegment < 1
  )
    fail('Invalid authorized workflow reference.');
  exact(ref, ['workflow', 'recordId', 'stage', 'cycle', 'coverageSegment', 'complexity']);
  return 'metric:' + hash(ref);
}
export function nextMetricSegment(streams: MetricStream[], ref: MetricRef) {
  const base = ({ coverageSegment: _, ...rest }: MetricRef) => hash(rest),
    matches = streams.filter((s) => base(s.ref) === base(ref)).sort((a, b) => b.ref.coverageSegment - a.ref.coverageSegment),
    last = matches[0];
  return !last ? 1 : last.mode === 'closed' && last.boundaryUnknown ? last.ref.coverageSegment + 1 : last.ref.coverageSegment;
}
export function validateMetricCalendar(c: MetricCalendar) {
  if (
    c.timezone !== 'Asia/Kuala_Lumpur' ||
    !Number.isSafeInteger(c.version) ||
    c.version < 1 ||
    !Array.isArray(c.weekdays) ||
    !c.weekdays.length ||
    new Set(c.weekdays).size !== c.weekdays.length ||
    c.weekdays.some((d) => !Number.isInteger(d) || d < 0 || d > 6) ||
    !Array.isArray(c.windows) ||
    !c.windows.length ||
    !Array.isArray(c.holidays)
  )
    fail('Business calendar needs explicit valid configuration.');
  let end = -1;
  for (const w of c.windows) {
    if (
      !Number.isInteger(w.fromMinute) ||
      !Number.isInteger(w.toMinute) ||
      w.fromMinute < 0 ||
      w.toMinute > 1440 ||
      w.fromMinute >= w.toMinute ||
      w.fromMinute < end
    )
      fail('Work windows must be ordered and non-overlapping.');
    end = w.toMinute;
  }
  for (const day of c.holidays) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || new Date(Date.parse(day + 'T00:00:00Z')).toISOString().slice(0, 10) !== day)
      fail('Invalid holiday.');
  }
}
export function businessMinutes(from: string, to: string, c: MetricCalendar): number {
  validateMetricCalendar(c);
  const a = ms(from),
    b = ms(to);
  if (b < a) fail('Clock moved backwards.');
  const day = 86400000,
    offset = 8 * 3600000;
  let total = 0;
  for (let d = Math.floor((a + offset) / day) * day - offset; d < b; d += day) {
    const local = new Date(d + offset),
      label = local.toISOString().slice(0, 10);
    if (!c.weekdays.includes(local.getUTCDay()) || c.holidays.includes(label)) continue;
    for (const w of c.windows) total += Math.max(0, Math.min(b, d + w.toMinute * 60000) - Math.max(a, d + w.fromMinute * 60000));
  }
  return total / 60000;
}
export function metricDurations(s: MetricStream, at: string): MetricDurations {
  const out: MetricDurations = {
    activeMinutes: 0,
    queueMinutes: 0,
    externalWaitMinutes: 0,
    handoffWaitMinutes: 0,
    elapsedMinutes: 0,
    businessElapsedMinutes: null,
    measurement: 'staff_recorded_workflow_intervals',
    asOf: at,
    clockValid: true,
  };
  if (s.boundaryUnknown) fail('Timing boundary unknown; measured duration is unavailable.');
  const end = ms(at);
  if (!s.events.length || s.events[0].action !== 'opened' || s.events[0].at !== s.openedAt) fail('Missing prospective timing origin.');
  let last = ms(s.openedAt),
    effectiveEnd = end;
  for (let i = 0; i < s.events.length; i++) {
    const e = s.events[i],
      start = ms(e.at);
    if (e.sequence !== i + 1 || start < last || e.streamId !== s.id || start > end) fail('Invalid or future event history.');
    last = start;
    if (e.mode === 'closed') {
      if (i !== s.events.length - 1) fail('Closed timing history cannot continue.');
      effectiveEnd = start;
      break;
    }
    const finish = i + 1 < s.events.length ? ms(s.events[i + 1].at) : end;
    if (finish < start) fail('Clock moved backwards.');
    const mins = (finish - start) / 60000;
    if (e.mode === 'active') out.activeMinutes += mins;
    else if (e.mode === 'external_wait') out.externalWaitMinutes += mins;
    else if (e.mode === 'submitted') out.handoffWaitMinutes += mins;
    else if (e.mode === 'queued') out.queueMinutes += mins;
    else fail('Unknown timing mode.');
  }
  out.elapsedMinutes = (effectiveEnd - ms(s.openedAt)) / 60000;
  out.businessElapsedMinutes = s.calendar ? businessMinutes(s.openedAt, new Date(effectiveEnd).toISOString(), s.calendar) : null;
  return out;
}
export function metricPercentiles(values: number[]) {
  if (values.some((x) => !Number.isFinite(x) || x < 0)) fail('Invalid measured cohort.');
  const a = [...values].sort((x, y) => x - y),
    n = a.length;
  return {
    sampleCount: n,
    median: n ? (a[Math.floor((n - 1) / 2)] + a[Math.ceil((n - 1) / 2)]) / 2 : null,
    p90: n ? a[Math.ceil(n * 0.9) - 1] : null,
  };
}
export interface MetricPort {
  problems(): Promise<string[]>;
  /** Atomic transaction with global per-owner timing lock, including receipt/audit writes. */
  transaction<T>(ownerId: string, run: (tx: MetricPort) => Promise<T>): Promise<T>;
  lockRequest(ownerId: string, requestId: string): Promise<void>;
  lockStream(id: string): Promise<void>;
  stream(id: string): Promise<MetricStream | null>;
  streams(): Promise<MetricStream[]>;
  /** Authority-checked scalar; never reveal another owner's private history to derive a segment. */
  nextSegment(ref: MetricRef): Promise<number>;
  receipt(ownerId: string, requestId: string): Promise<MetricReceipt | null>;
  putStream(stream: MetricStream): Promise<void>;
  putReceipt(receipt: MetricReceipt): Promise<void>;
  target(ref: MetricRef): Promise<MetricTarget | null>;
  targets(): Promise<MetricTarget[]>;
  appendTarget(target: MetricTarget): Promise<void>;
  calendar(): Promise<MetricCalendar | null>;
  audit(event: { actorId: string; at: string; action: string; streamId: string; requestId: string; version: number }): Promise<void>;
}
export interface MetricAuthorityResolver {
  /** Reload actor active status and record authorization on every call, including within transaction. */
  resolve(actorId: string, ref: MetricRef, tx: MetricPort): Promise<MetricAuthority>;
  /** Hold current actor and domain-assignment authority locks until the MetricPort transaction commits. */
  lockAndResolve(actorId: string, ref: MetricRef, tx: MetricPort): Promise<MetricAuthority>;
  /** Exact current active IT Manager only; holds actor/target configuration lock until commit. */
  lockTargetReviewer(actorId: string, tx: MetricPort): Promise<boolean>;
  mayReviewTargets(actorId: string, tx: MetricPort): Promise<boolean>;
  lockIdentity(actorId: string, tx: MetricPort): Promise<boolean>;
  lockBoundaryOwner(actorId: string, streamId: string, tx: MetricPort): Promise<boolean>;
  activeIdentity(actorId: string): Promise<boolean>;
}
/** No runtime adapter is implied by this engine. Absent catalog/authorization fails closed. */
export class WorkflowMetricsService {
  constructor(
    private port: MetricPort,
    private authority: MetricAuthorityResolver,
    private clock: () => string,
  ) {}
  private async ready(tx: MetricPort) {
    if ((await tx.problems()).length) fail('Workflow timing storage needs setup.');
  }
  private async auth(actorId: string, ref: MetricRef, tx: MetricPort) {
    const a = await this.authority.resolve(actorId, ref, tx);
    if (a.actorId !== actorId || metricRefId(a.ref) !== metricRefId(ref) || !a.canView || !(await this.authority.activeIdentity(actorId)))
      fail('Current workflow authority unavailable.');
    return a;
  }
  private async locked(actorId: string, ref: MetricRef, tx: MetricPort) {
    const a = await this.authority.lockAndResolve(actorId, ref, tx);
    if (a.actorId !== actorId || metricRefId(a.ref) !== metricRefId(ref) || !a.canView || !(await this.authority.activeIdentity(actorId)))
      fail('Current locked workflow authority unavailable.');
    return a;
  }
  private async unchanged(actorId: string, ref: MetricRef, tx: MetricPort, expected: MetricAuthority) {
    const current = await this.locked(actorId, ref, tx);
    if (hash(current) !== hash(expected)) fail('Workflow authority or source changed during the operation.');
  }
  private receiptValue(
    actorId: string,
    requestId: string,
    s: MetricStream,
    payloadHash: string,
    at: string,
    kind: MetricOperation,
  ): MetricReceipt {
    return {
      kind,
      terminal: 'committed',
      serviceId: 'it-workflow-metrics',
      userId: actorId,
      requestId,
      streamId: s.id,
      version: s.version,
      payloadHash,
      at,
    };
  }
  private async replay(tx: MetricPort, actor: string, id: string, payloadHash: string) {
    if (!UUID.test(id)) fail('Use a stable request UUID.');
    await tx.lockRequest(actor, id);
    const r = await tx.receipt(actor, id);
    if (r && r.payloadHash !== payloadHash) fail('Request identity was already used with different timing details.');
    return r;
  }
  async open(actorId: string, ref: MetricRef, requestId: string) {
    const id = metricRefId(ref),
      payloadHash = hash({ action: 'open', ref });
    return this.port.transaction(actorId, async (tx) => {
      await this.ready(tx);
      await tx.lockRequest(actorId, requestId);
      await tx.lockStream(id);
      const a = await this.locked(actorId, ref, tx);
      if (!a.canTrackOwn || a.ownerId !== actorId || a.domainTerminal || a.boundaryChanged)
        fail('Only the current stage owner can begin prospective timing.');
      const oldReceipt = await this.replay(tx, actorId, requestId, payloadHash);
      if (oldReceipt) return oldReceipt;
      if (ref.coverageSegment !== (await tx.nextSegment(ref))) fail('Coverage segment changed; reload the server choices.');
      if (await tx.stream(id)) fail('This stage already has timing; reload it.');
      const at = this.clock();
      ms(at);
      const calendar = await tx.calendar();
      if (calendar) validateMetricCalendar(calendar);
      const target = await tx.target(ref);
      if (
        target &&
        (target.workflow !== ref.workflow ||
          target.stage !== ref.stage ||
          target.complexity !== ref.complexity ||
          !Number.isSafeInteger(target.version) ||
          target.version < 1)
      )
        fail('Target does not match the authorized stage.');
      const s: MetricStream = {
        id,
        ref: structuredClone(ref),
        ownerId: actorId,
        sourceVersion: a.sourceVersion,
        openedAt: at,
        version: 1,
        mode: 'queued',
        closedQuality: null,
        boundaryUnknown: false,
        target: target ? structuredClone(target) : null,
        calendar: calendar ? structuredClone(calendar) : null,
        coverage: 'prospective_only',
        events: [
          {
            id: requestId,
            streamId: id,
            sequence: 1,
            requestId,
            payloadHash,
            actorId,
            at,
            action: 'opened',
            sourceVersion: a.sourceVersion,
            mode: 'queued',
            waiting: null,
          },
        ],
      };
      const r = this.receiptValue(actorId, requestId, s, payloadHash, at, 'open');
      await this.unchanged(actorId, ref, tx, a);
      await tx.putStream(s);
      await tx.putReceipt(r);
      await tx.audit({ actorId, at, action: 'timing.opened', streamId: id, requestId, version: 1 });
      return r;
    });
  }
  async command(actorId: string, c: MetricCommand) {
    exact(c, ['requestId', 'streamId', 'expectedVersion', 'sourceVersion', 'action', 'waiting']);
    if (!actions.includes(c.action) || !Number.isSafeInteger(c.expectedVersion) || c.expectedVersion < 1)
      fail('Invalid timing transition.');
    const payloadHash = hash(c);
    return this.port.transaction(actorId, async (tx) => {
      await this.ready(tx);
      await tx.lockRequest(actorId, c.requestId);
      await tx.lockStream(c.streamId);
      const s = await tx.stream(c.streamId);
      if (!s) fail('Timing record unavailable.');
      const a = await this.locked(actorId, s.ref, tx);
      const replay = await this.replay(tx, actorId, c.requestId, payloadHash);
      if (replay) return replay;
      if (!a.canTrackOwn || a.ownerId !== actorId || s.ownerId !== actorId || a.domainTerminal || a.boundaryChanged)
        fail('Only the current stage owner may record work intervals.');
      if (s.version !== c.expectedVersion || a.sourceVersion !== c.sourceVersion)
        fail('The stage or source changed; reload before recording time.');
      const at = this.clock(),
        now = ms(at);
      if (now < ms(s.events.at(-1)!.at)) fail('Clock moved backwards.');
      let mode: MetricStream['mode'];
      let waiting: MetricWaiting | null = null;
      if (c.action === 'start' || c.action === 'resume') {
        if (!['queued', 'external_wait', 'submitted'].includes(s.mode) || (s.mode === 'submitted' && c.action !== 'resume'))
          fail('Stage cannot start or resume now.');
        if ((await tx.streams()).some((x) => x.id !== s.id && x.ownerId === actorId && x.mode === 'active'))
          fail('Pause the other active stage first; simultaneous active time cannot be double-counted.');
        mode = 'active';
      } else if (c.action === 'pause') {
        if (s.mode !== 'active') fail('Only active work can be paused.');
        mode = 'queued';
      } else if (c.action === 'wait') {
        if (!['active', 'queued'].includes(s.mode) || !c.waiting) fail('Choose a waiting reason and accountable owner.');
        exact(c.waiting, ['reason', 'ownerId', 'note', 'reviewAt']);
        if (
          !['requester_information', 'supplier', 'provider_permission', 'physical_access', 'other'].includes(c.waiting.reason) ||
          !a.eligibleWaitOwnerIds.includes(c.waiting.ownerId) ||
          ms(c.waiting.reviewAt) <= now
        )
          fail('Waiting needs a current permitted owner and future review time.');
        text(c.waiting.note);
        waiting = structuredClone(c.waiting);
        mode = 'external_wait';
      } else {
        if (s.mode !== 'active') fail('Only an active work interval can be submitted.');
        mode = 'submitted';
      }
      if (c.action !== 'wait' && c.waiting !== null) fail('Unexpected waiting details.');
      const next = structuredClone(s);
      next.version++;
      next.mode = mode;
      next.sourceVersion = a.sourceVersion;
      next.events.push({
        id: c.requestId,
        streamId: s.id,
        sequence: next.version,
        requestId: c.requestId,
        payloadHash,
        actorId,
        at,
        action: c.action,
        sourceVersion: a.sourceVersion,
        mode,
        waiting,
      });
      const r = this.receiptValue(actorId, c.requestId, next, payloadHash, at, c.action);
      await this.unchanged(actorId, s.ref, tx, a);
      await tx.putStream(next);
      await tx.putReceipt(r);
      await tx.audit({ actorId, at, action: 'timing.' + c.action, streamId: s.id, requestId: c.requestId, version: next.version });
      return r;
    });
  }
  async closeFromDomain(actorId: string, ref: MetricRef, requestId: string) {
    const id = metricRefId(ref),
      payloadHash = hash({ action: 'domain_closed', ref });
    return this.port.transaction(actorId, async (tx) => {
      await this.ready(tx);
      await tx.lockRequest(actorId, requestId);
      await tx.lockStream(id);
      const s = await tx.stream(id);
      if (!s) fail('Timing record unavailable.');
      const a = await this.locked(actorId, ref, tx);
      const replay = await this.replay(tx, actorId, requestId, payloadHash);
      if (replay) return replay;
      if (a.boundaryChanged || a.ownerId !== s.ownerId || !a.domainTerminal || !a.domainTerminalAt)
        fail('Only authoritative domain completion can close timing.');
      if (s.mode === 'closed') fail('Timing already closed.');
      const at = a.domainTerminalAt,
        now = ms(this.clock());
      if (ms(at) > now || ms(at) < ms(s.events.at(-1)!.at))
        fail('Domain completion conflicts with timing history; reconciliation required.');
      const next = structuredClone(s);
      next.version++;
      next.mode = 'closed';
      next.closedQuality = structuredClone(a.quality);
      next.sourceVersion = a.sourceVersion;
      next.events.push({
        id: requestId,
        streamId: id,
        sequence: next.version,
        requestId,
        payloadHash,
        actorId,
        at,
        action: 'domain_closed',
        sourceVersion: a.sourceVersion,
        mode: 'closed',
        waiting: null,
      });
      const r = this.receiptValue(actorId, requestId, next, payloadHash, at, 'sync');
      await this.unchanged(actorId, s.ref, tx, a);
      await tx.putStream(next);
      await tx.putReceipt(r);
      await tx.audit({ actorId, at, action: 'timing.domain_closed', streamId: id, requestId, version: next.version });
      return r;
    });
  }
  async reconcileBoundary(actorId: string, ref: MetricRef, requestId: string) {
    const id = metricRefId(ref),
      payloadHash = hash({ action: 'boundary_unknown', ref });
    return this.port.transaction(actorId, async (tx) => {
      await this.ready(tx);
      await tx.lockRequest(actorId, requestId);
      await tx.lockStream(id);
      const s = await tx.stream(id);
      if (!s || s.ownerId !== actorId) fail('Only the original active timer owner may reconcile this boundary.');
      const replay = await this.replay(tx, actorId, requestId, payloadHash);
      if (replay) return replay;
      if (s.mode === 'closed' || !(await this.authority.lockBoundaryOwner(actorId, id, tx)))
        fail('A server-verified assignment, cycle or entitlement change is required.');
      const at = this.clock();
      if (ms(at) < ms(s.events.at(-1)!.at)) fail('Clock moved backwards.');
      const next = structuredClone(s);
      next.version++;
      next.mode = 'closed';
      next.boundaryUnknown = true;
      next.closedQuality = unknownMetricQuality();
      next.events.push({
        id: requestId,
        streamId: id,
        sequence: next.version,
        requestId,
        payloadHash,
        actorId,
        at,
        action: 'boundary_unknown',
        sourceVersion: s.sourceVersion,
        mode: 'closed',
        waiting: null,
      });
      if (!(await this.authority.lockBoundaryOwner(actorId, id, tx))) fail('Boundary authority changed.');
      const r = this.receiptValue(actorId, requestId, next, payloadHash, at, 'reconcile');
      await tx.putStream(next);
      await tx.putReceipt(r);
      await tx.audit({ actorId, at, action: 'timing.boundary_unknown', streamId: id, requestId, version: next.version });
      return r;
    });
  }
  async reviewTarget(actorId: string, i: MetricTargetReview) {
    exact(i, [
      'requestId',
      'workflow',
      'stage',
      'complexity',
      'expectedVersion',
      'workMin',
      'workMax',
      'businessDueMinutes',
      'provisional',
      'reason',
    ]);
    if (
      !metricWorkflows.includes(i.workflow) ||
      !stages.includes(i.stage) ||
      !['routine', 'complex', 'unclassified'].includes(i.complexity) ||
      !Number.isSafeInteger(i.expectedVersion) ||
      i.expectedVersion < 0 ||
      typeof i.provisional !== 'boolean'
    )
      fail('Invalid versioned target review.');
    for (const v of [i.workMin, i.workMax, i.businessDueMinutes])
      if (v !== null && (!Number.isSafeInteger(v) || v < 1 || v > 2147483647))
        fail('Targets must be positive whole minutes or explicitly unknown.');
    if ((i.workMin === null) !== (i.workMax === null) || (i.workMin !== null && i.workMax !== null && i.workMin > i.workMax))
      fail('Give an ordered work target range or leave both unknown.');
    text(i.reason);
    const id = 'target:' + hash({ workflow: i.workflow, stage: i.stage, complexity: i.complexity }),
      payloadHash = hash(i);
    return this.port.transaction('metric-targets', async (tx) => {
      await this.ready(tx);
      await tx.lockRequest(actorId, i.requestId);
      if (!(await this.authority.activeIdentity(actorId)) || !(await this.authority.lockTargetReviewer(actorId, tx)))
        fail('Current IT Manager target review required.');
      const replay = await this.replay(tx, actorId, i.requestId, payloadHash);
      if (replay) return replay;
      const versions = (await tx.targets()).filter((t) => t.id === id),
        latest = Math.max(0, ...versions.map((t) => t.version));
      if (latest !== i.expectedVersion) fail('Target changed; review the latest version.');
      const at = this.clock();
      ms(at);
      const target: MetricTarget = {
        id,
        version: latest + 1,
        requestId: i.requestId,
        payloadHash,
        workflow: i.workflow,
        stage: i.stage,
        complexity: i.complexity,
        workMin: i.workMin,
        workMax: i.workMax,
        businessDueMinutes: i.businessDueMinutes,
        provisional: i.provisional,
        reason: i.reason,
        reviewedById: actorId,
        reviewedAt: at,
      };
      if (!(await this.authority.lockTargetReviewer(actorId, tx)) || !(await this.authority.activeIdentity(actorId)))
        fail('Target reviewer authority changed.');
      await tx.appendTarget(target);
      const receipt: MetricReceipt = {
        kind: 'target',
        terminal: 'committed',
        serviceId: 'it-workflow-metrics',
        userId: actorId,
        requestId: i.requestId,
        streamId: id,
        version: target.version,
        payloadHash,
        at,
      };
      await tx.putReceipt(receipt);
      await tx.audit({ actorId, at, action: 'timing.target_review', streamId: id, requestId: i.requestId, version: target.version });
      return receipt;
    });
  }
  async abandon(actorId: string, requestId: string, kind: MetricOperation) {
    if (
      !UUID.test(requestId) ||
      !['open', ...actions, 'sync', 'target', 'reconcile'].includes(kind) ||
      !(await this.authority.activeIdentity(actorId))
    )
      fail('Current owner and exact operation identity required.');
    return this.port.transaction(actorId, async (tx) => {
      await this.ready(tx);
      await tx.lockRequest(actorId, requestId);
      if (!(await this.authority.lockIdentity(actorId, tx))) fail('Current owner required.');
      const old = await tx.receipt(actorId, requestId);
      if (old) {
        if (old.kind !== kind) fail('Operation identity belongs to another timing action.');
        return old;
      }
      if (!(await this.authority.activeIdentity(actorId))) fail('Owner identity changed.');
      const at = this.clock();
      ms(at);
      const r: MetricReceipt = {
        serviceId: 'it-workflow-metrics',
        userId: actorId,
        requestId,
        kind,
        terminal: 'rejected',
        streamId: null,
        version: null,
        payloadHash: hash({ abandoned: kind, requestId }),
        at,
      };
      await tx.putReceipt(r);
      await tx.audit({ actorId, at, action: 'timing.abandon', streamId: 'receipt:' + requestId, requestId, version: 0 });
      return r;
    });
  }
  async targetBoard(actorId: string) {
    await this.ready(this.port);
    if (!(await this.authority.activeIdentity(actorId)) || !(await this.authority.mayReviewTargets(actorId, this.port)))
      fail('Current IT Manager target review required.');
    return {
      serviceId: 'it-workflow-metrics' as const,
      userId: actorId,
      targets: await this.port.targets(),
      calendar: await this.port.calendar(),
    };
  }
  async boundaryRecovery(actorId: string) {
    if (!(await this.authority.activeIdentity(actorId))) fail('Current owner identity required.');
    return this.port.transaction(actorId, async (tx) => {
      await this.ready(tx);
      const rows: { streamId: string; ref: MetricRef; canReconcileBoundary: boolean; boundaryUnknown: boolean }[] = [];
      for (const s of (await tx.streams()).filter((s) => s.ownerId === actorId).sort((a, b) => a.id.localeCompare(b.id))) {
        if (s.mode === 'closed' && !s.boundaryUnknown) continue;
        rows.push({
          streamId: s.id,
          ref: structuredClone(s.ref),
          canReconcileBoundary: s.mode !== 'closed' && (await this.authority.lockBoundaryOwner(actorId, s.id, tx)),
          boundaryUnknown: s.boundaryUnknown,
        });
      }
      return { serviceId: 'it-workflow-metrics' as const, userId: actorId, rows };
    });
  }
  async receipt(actorId: string, requestId: string) {
    if (!UUID.test(requestId) || !(await this.authority.activeIdentity(actorId))) fail('Current owner identity required.');
    await this.ready(this.port);
    const r = await this.port.receipt(actorId, requestId);
    return r ?? null;
  }
  async board(actorId: string): Promise<MetricBoard> {
    if (!(await this.authority.activeIdentity(actorId))) fail('Active identity required.');
    const problems = await this.port.problems(),
      b: MetricBoard = {
        serviceId: 'it-workflow-metrics',
        userId: actorId,
        configuration: problems.length ? 'setup_required' : 'ready',
        problems,
        rows: [],
      };
    if (problems.length) return b;
    const at = this.clock();
    for (const s of await this.port.streams()) {
      let a: MetricAuthority;
      try {
        a = await this.auth(actorId, s.ref, this.port);
      } catch {
        continue;
      }
      if (actorId !== s.ownerId && !a.canOversee) continue;
      const measurementIssue = s.boundaryUnknown
        ? 'reconciled_unknown_boundary'
        : s.mode !== 'closed' && (a.boundaryChanged || a.ownerId !== s.ownerId)
          ? 'assignment_boundary_unverified'
          : s.mode !== 'closed' && a.domainTerminal
            ? 'domain_completion_needs_sync'
            : null;
      b.rows.push({
        stream: structuredClone(s),
        currentSourceVersion: a.sourceVersion,
        eligibleWaitOwnerIds: [...a.eligibleWaitOwnerIds],
        durations: measurementIssue ? null : metricDurations(s, at),
        measurementIssue,
        quality: structuredClone(s.closedQuality ?? a.quality),
        canTrackOwn:
          !measurementIssue && a.canTrackOwn && a.ownerId === actorId && s.ownerId === actorId && !a.domainTerminal && s.mode !== 'closed',
        allowedActions:
          !measurementIssue && a.canTrackOwn && a.ownerId === actorId && s.ownerId === actorId && !a.domainTerminal
            ? s.mode === 'active'
              ? ['pause', 'wait', 'submit']
              : s.mode === 'queued'
                ? ['start', 'wait']
                : s.mode === 'external_wait' || s.mode === 'submitted'
                  ? ['resume']
                  : []
            : [],
        canOversee: a.canOversee,
        canSyncTerminal: s.mode !== 'closed' && !a.boundaryChanged && a.ownerId === s.ownerId && a.domainTerminal && !!a.domainTerminalAt,
        canReconcileBoundary: s.mode !== 'closed' && (a.boundaryChanged || a.ownerId !== s.ownerId) && actorId === s.ownerId,
      });
    }
    return b;
  }
}

/** Cohorts never mix different target/calendar revisions or rank individual employees. */
export function metricCohorts(rows: MetricBoard['rows']) {
  const groups = new Map<string, MetricBoard['rows']>();
  for (const r of rows) {
    const s = r.stream,
      key = [s.ref.workflow, s.ref.stage, s.ref.complexity, s.target?.version ?? 'unknown', s.calendar?.version ?? 'unknown'].join(':');
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups].map(([cohort, rs]) => {
    const closed = rs.filter((r) => r.stream.mode === 'closed' && r.durations !== null),
      knownFirst = closed.filter((r) => r.quality.firstPassAccepted !== null),
      knownConfirm = closed.filter((r) => r.quality.requesterConfirmed !== null),
      timed = closed.filter((r) => r.stream.target?.businessDueMinutes != null && r.durations!.businessElapsedMinutes !== null),
      open = rs.filter((r) => r.stream.mode !== 'closed' && r.durations !== null);
    return {
      cohort,
      completedCount: closed.length,
      openCount: rs.filter((r) => r.stream.mode !== 'closed').length,
      unknownMeasurementCount: rs.filter((r) => r.durations === null).length,
      active: metricPercentiles(closed.map((r) => r.durations!.activeMinutes)),
      elapsed: metricPercentiles(closed.map((r) => r.durations!.elapsedMinutes)),
      openAge: metricPercentiles(open.map((r) => r.durations!.elapsedMinutes)),
      firstPass: { knownCount: knownFirst.length, passedCount: knownFirst.filter((r) => r.quality.firstPassAccepted).length },
      requesterConfirmation: {
        knownCount: knownConfirm.length,
        confirmedCount: knownConfirm.filter((r) => r.quality.requesterConfirmed).length,
      },
      onTime: {
        knownCount: timed.length,
        passedCount: timed.filter((r) => r.durations!.businessElapsedMinutes! <= r.stream.target!.businessDueMinutes!).length,
      },
      label: 'Prospective workflow intervals; provisional estimates are not proven performance standards.',
    };
  });
}
