import { PrimaService } from './service';
import { accessClosed } from './access';
import { dateOf } from './time';
import { metricHash, metricRefId, MetricInputError } from './it-workflow-metrics';
import type { User } from './types';
import type { MetricAuthority, MetricRef, MetricStage } from './it-workflow-metrics-types';
import type { MetricAuthorityResolver, MetricPort } from './it-workflow-metrics';
import { StoreMetricPort } from './it-workflow-metrics-store';
import { jobMetricQuality, ticketMetricQuality, unknownMetricQuality } from './it-workflow-quality';
const deny = (): never => {
  throw new MetricInputError('This workflow stage is not instrumented or is outside current authority.');
};
const active = (u: User | undefined, today: string): u is User =>
  !!u && !u.integration && u.role !== 'site_device' && !accessClosed(u, today);
const itActor = (u: User) =>
  u.role === 'pwvsb_officer' && u.department === 'it' && ['manager', 'lead', 'executive'].includes(u.itRole ?? '');
const actorSnapshot = (u: User) => ({
  id: u.id,
  role: u.role,
  department: u.department ?? null,
  itRole: u.itRole ?? null,
  opsTier: u.opsTier ?? null,
  leadership: u.leadership ?? null,
  companyIds: [...u.companyIds].sort(),
  accessClosedFrom: u.accessClosedFrom ?? null,
  integration: !!u.integration,
});
const overseer = (u: User) =>
  (u.role === 'pwvsb_officer' && u.department === 'it' && u.itRole === 'manager') ||
  (['director', 'pwvsb_officer'].includes(u.role) && u.opsTier === 'ceo') ||
  (u.role === 'pwvsb_officer' && (u.opsTier === 'coo' || u.department === 'audit'));
/** Server-derived adapter. Unsupported workflows never fall back to role-only generic tracking. */
export class ItMetricAuthorityResolver implements MetricAuthorityResolver {
  constructor(
    private root: StoreMetricPort,
    private clock: () => string,
  ) {}
  private port(tx: MetricPort) {
    if (!(tx instanceof StoreMetricPort)) return deny();
    return tx;
  }
  async activeIdentity(id: string) {
    return active(await this.root.domain.get('users', id), dateOf(this.clock()));
  }
  private async lockAuthority(ref: MetricRef | null, tx: MetricPort) {
    const store = this.port(tx).domain;
    if (!store.workflowMetricLock) throw Error('Workflow authority lock adapter unavailable.');
    await store.workflowMetricLock(ref);
  }
  async lockBoundaryOwner(id: string, streamId: string, tx: MetricPort) {
    const store = this.port(tx).domain;
    if (!store.workflowMetricBoundary) throw Error('Boundary reconciliation adapter unavailable.');
    return store.workflowMetricBoundary(streamId, id, dateOf(this.clock()));
  }
  async lockIdentity(id: string, tx: MetricPort) {
    await this.lockAuthority(null, tx);
    return active(await this.port(tx).domain.get('users', id), dateOf(this.clock()));
  }
  async mayReviewTargets(id: string, tx: MetricPort) {
    const u = await this.port(tx).domain.get('users', id);
    return active(u, dateOf(this.clock())) && u.role === 'pwvsb_officer' && u.department === 'it' && u.itRole === 'manager';
  }
  async lockTargetReviewer(id: string, tx: MetricPort) {
    await this.lockAuthority(null, tx);
    const u = await this.port(tx).domain.get('users', id);
    return active(u, dateOf(this.clock())) && u.role === 'pwvsb_officer' && u.department === 'it' && u.itRole === 'manager';
  }
  async lockAndResolve(id: string, ref: MetricRef, tx: MetricPort) {
    await this.lockAuthority(ref, tx);
    return this.resolve(id, ref, tx);
  }
  async resolve(id: string, ref: MetricRef, tx: MetricPort): Promise<MetricAuthority> {
    return this.resolveLocked(id, ref, tx);
  }
  private async resolveLocked(id: string, ref: MetricRef, tx: MetricPort, lockedUsers?: Set<string>): Promise<MetricAuthority> {
    const store = this.port(tx).domain,
      u = await store.get('users', id);
    if (!active(u, dateOf(this.clock())) || ref.complexity !== 'unclassified') return deny();
    const existing = await store.get('itMetricStreams', metricRefId(ref)),
      trackingOwner = existing?.ownerId ?? id;
    const board = await new PrimaService(store, this.clock).itBoard(u),
      canOversee = overseer(u),
      base = {
        actorId: id,
        ref,
        canOversee,
        eligibleWaitOwnerIds:
          itActor(u) || canOversee
            ? (await store.list('users', {}))
                .filter((x) => active(x, dateOf(this.clock())) && itActor(x) && (!lockedUsers || lockedUsers.has(x.id)))
                .map((x) => x.id)
                .sort()
            : [id],
      };
    if (ref.workflow === 'job') {
      const row = (board.jobs ?? []).find((r) => r.job.id === ref.recordId);
      if (!row) return deny();
      const j = row.job;
      if (ref.cycle > j.returns + 1 || ref.cycle < 1 || !['work', 'check', 'approve'].includes(ref.stage)) return deny();
      const own = j.assigneeId === id,
        log = j.log.filter((e) => e.what === ({ work: 'submit', check: 'check', approve: 'accept' } as Record<string, string>)[ref.stage]),
        last = log.at(-1),
        terminal =
          ref.stage === 'work'
            ? !!j.submittedAt && ['submitted', 'checked', 'accepted'].includes(j.status)
            : ref.stage === 'check'
              ? !!j.checkedBy && ['checked', 'accepted'].includes(j.status)
              : j.status === 'accepted';
      const ownerUser = await store.get('users', trackingOwner),
        ownerBoard =
          trackingOwner === id
            ? board
            : active(ownerUser, dateOf(this.clock()))
              ? await new PrimaService(store, this.clock).itBoard(ownerUser)
              : null,
        ownerRow = ownerBoard?.jobs?.find((r) => r.job.id === j.id);
      const eligible =
        !!ownerUser &&
        active(ownerUser, dateOf(this.clock())) &&
        (ref.stage === 'work'
          ? itActor(ownerUser) && j.assigneeId === trackingOwner && !!ownerRow?.can.submit
          : ref.stage === 'check'
            ? itActor(ownerUser) && !!ownerRow?.can.check
            : !!ownerRow?.can.accept &&
              (itActor(ownerUser) || (overseer(ownerUser) && (ownerUser.opsTier === 'coo' || ownerUser.opsTier === 'ceo'))));
      const boundaryChanged = ref.cycle !== j.returns + 1 || j.status === 'cancelled' || (!terminal && !eligible);
      const can = !boundaryChanged && id === trackingOwner && eligible;
      // Historical review metadata does not let a new reviewer take ownership of old timing.
      const ownerId = ref.stage === 'work' ? (terminal ? (last?.byId ?? '') : j.assigneeId) : terminal ? (last?.byId ?? '') : trackingOwner;
      if (!canOversee && !own && !can && last?.byId !== id && trackingOwner !== id) return deny();
      const sourceVersion = metricHash({
        record: { id: j.id, assigneeId: j.assigneeId, status: j.status, returns: j.returns, technical: j.technical, dueOn: j.dueOn },
        actor: actorSnapshot(u),
        ref,
      });
      return {
        ...base,
        sourceVersion,
        ownerId,
        canView: true,
        canTrackOwn: can,
        boundaryChanged,
        domainTerminal: !boundaryChanged && terminal,
        domainTerminalAt: terminal
          ? ref.stage === 'work'
            ? j.submittedAt
            : ref.stage === 'approve'
              ? j.acceptedAt
              : (last?.at ?? null)
          : null,
        quality: boundaryChanged ? unknownMetricQuality() : jobMetricQuality(j),
      };
    }
    if (ref.workflow === 'ticket' || ref.workflow === 'website') {
      const row = (board.tickets ?? []).find((r) => r.ticket.id === ref.recordId),
        mine = board.mine.find((r) => r.id === ref.recordId),
        t = row?.ticket ?? mine;
      if (!t) return deny();
      const web = !!t.sourceRef?.startsWith('web:');
      if (
        web !== (ref.workflow === 'website') ||
        ref.cycle > (t.reopened ?? 0) + 1 ||
        ref.cycle < 1 ||
        !['work', 'confirm'].includes(ref.stage)
      )
        return deny();
      const own = t.assignedToId === id,
        policy = row?.webPolicy ?? mine?.webPolicy;
      if (web) {
        const issue = await store.get('webIssues', t.sourceRef!.slice(4));
        if (!issue || issue.itTicketId !== t.id) return deny();
        const { WebsiteService } = await import('./websites');
        if (
          !((await new WebsiteService(store, this.clock).board(u)).issues ?? []).some((r) => r.issue.id === issue.id) &&
          !(itActor(u) && own)
        )
          return deny();
      }
      const terminal = ref.stage === 'work' ? t.status === 'resolved' : !!t.confirmedAt,
        ownerUser = await store.get('users', trackingOwner),
        ownerBoard =
          trackingOwner === id
            ? board
            : active(ownerUser, dateOf(this.clock()))
              ? await new PrimaService(store, this.clock).itBoard(ownerUser)
              : null,
        ownerRow = ownerBoard?.tickets?.find((r) => r.ticket.id === t.id),
        ownerMine = ownerBoard?.mine.find((r) => r.id === t.id);
      const eligible =
        !!ownerUser &&
        active(ownerUser, dateOf(this.clock())) &&
        (ref.stage === 'work'
          ? itActor(ownerUser) && t.assignedToId === trackingOwner && !!ownerRow?.canWork
          : !!(ownerRow?.webPolicy?.canConfirm ?? ownerMine?.webPolicy?.canConfirm ?? ownerMine?.canConfirm));
      const boundaryChanged = ref.cycle !== (t.reopened ?? 0) + 1 || (!terminal && !eligible);
      const can = !boundaryChanged && id === trackingOwner && eligible;
      const ownerId =
        ref.stage === 'work'
          ? terminal
            ? (t.resolvedById ?? '')
            : (t.assignedToId ?? '')
          : web
            ? terminal
              ? ((t.webHistory ?? []).filter((e) => e.action === 'confirm').at(-1)?.actorId ?? '')
              : trackingOwner
            : t.raisedById;
      if (!canOversee && !own && t.raisedById !== id && !can && trackingOwner !== id) return deny();
      return {
        ...base,
        sourceVersion: metricHash({
          record: {
            id: t.id,
            status: t.status,
            assignedToId: t.assignedToId ?? null,
            webResolutionVersion: t.webResolutionVersion ?? null,
            confirmedAt: t.confirmedAt ?? null,
            reopened: t.reopened ?? 0,
            sourceRef: t.sourceRef ?? null,
          },
          actor: actorSnapshot(u),
          ref,
        }),
        ownerId,
        canView: true,
        canTrackOwn: can,
        boundaryChanged,
        domainTerminal: !boundaryChanged && terminal,
        domainTerminalAt: terminal ? (ref.stage === 'work' ? t.resolvedAt : (t.confirmedAt ?? null)) : null,
        quality: boundaryChanged ? unknownMetricQuality() : ticketMetricQuality(t),
      };
    }
    return deny();
  }
  async choices(id: string) {
    const store = this.root.domain,
      u = await store.get('users', id);
    if (!active(u, dateOf(this.clock()))) return deny();
    const b = await new PrimaService(store, this.clock).itBoard(u),
      refs: MetricRef[] = [];
    for (const r of b.jobs ?? [])
      for (const stage of ['work', 'check', 'approve'] as MetricStage[]) {
        const eligible = stage === 'work' ? r.job.assigneeId === id && r.can.submit : stage === 'check' ? r.can.check : r.can.accept;
        if (eligible)
          refs.push({
            workflow: 'job',
            recordId: r.job.id,
            stage,
            cycle: r.job.returns + 1,
            coverageSegment: 1,
            complexity: 'unclassified',
          });
      }
    for (const r of b.tickets ?? []) {
      const workflow = r.ticket.sourceRef?.startsWith('web:') ? 'website' : 'ticket';
      if (r.ticket.assignedToId === id && r.canWork)
        refs.push({
          workflow,
          recordId: r.ticket.id,
          stage: 'work',
          cycle: (r.ticket.reopened ?? 0) + 1,
          coverageSegment: 1,
          complexity: 'unclassified',
        });
      if (r.webPolicy?.canConfirm)
        refs.push({
          workflow,
          recordId: r.ticket.id,
          stage: 'confirm',
          cycle: (r.ticket.reopened ?? 0) + 1,
          coverageSegment: 1,
          complexity: 'unclassified',
        });
    }
    for (const t of b.mine)
      if (t.canConfirm && !refs.some((r) => r.recordId === t.id && r.stage === 'confirm'))
        refs.push({
          workflow: t.sourceRef?.startsWith('web:') ? 'website' : 'ticket',
          recordId: t.id,
          stage: 'confirm',
          cycle: (t.reopened ?? 0) + 1,
          coverageSegment: 1,
          complexity: 'unclassified',
        });
    const admitted: MetricRef[] = [];
    const streams = await this.root.streams();
    for (const initial of refs) {
      try {
        const ref = { ...initial, coverageSegment: await this.root.nextSegment(initial) };
        if (!streams.some((s) => s.id === metricRefId(ref)) && (await this.resolve(id, ref, this.root)).canTrackOwn) admitted.push(ref);
      } catch {}
    }
    return {
      serviceId: 'it-workflow-metrics' as const,
      userId: id,
      refs: admitted,
      choices: admitted.map((ref) => ({
        ref,
        label:
          ref.workflow === 'job'
            ? ((b.jobs ?? []).find((r) => r.job.id === ref.recordId)?.job.title ?? ref.recordId)
            : ((b.tickets ?? []).find((r) => r.ticket.id === ref.recordId)?.ticket.title ??
              b.mine.find((t) => t.id === ref.recordId)?.title ??
              ref.recordId),
      })),
      coverage: [
        { workflow: 'job', stages: ['work', 'check', 'approve'], state: 'adapter_available' },
        { workflow: 'ticket', stages: ['work', 'confirm'], state: 'adapter_available' },
        { workflow: 'website', stages: ['work', 'confirm'], state: 'linked_ticket_only' },
        ...['asset_entry', 'import_review', 'inspection', 'rental_bill', 'procurement', 'onboarding', 'connection_setup'].map(
          (workflow) => ({ workflow, stages: [], state: 'not_instrumented' }),
        ),
      ],
      canReviewTargets: await this.mayReviewTargets(id, this.root),
    };
  }
}
