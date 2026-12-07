import type { Store } from './store';
import type { User, ItAsset, ItAccount, ItOnboarding } from './types';
import type {
  CleanupAction,
  CleanupKind,
  CleanupNomination,
  CleanupArchive,
  CleanupReceipt,
  CleanupBoard,
  CleanupReceiptView,
  CleanupEvent,
  CleanupDecision,
} from './it-cleanup-types';
import { AccessDenied, accessClosed, isCentralEmployer } from './access';
import { BadRequest, NotFound } from './service';
import { dateOf } from './time';
import { withItRecordLock } from './it-manual';
import { cleanupHash as itCorrectionHash } from './it-cleanup-hash';
import { CLEANUP_ROOTS } from './it-cleanup-guards';
const clone = <T>(x: T): T => structuredClone(x);
const team = (u: User) =>
  !u.integration && u.role === 'pwvsb_officer' && u.department === 'it' && ['manager', 'lead', 'executive'].includes(u.itRole ?? '');
const lead = (u: User) => team(u) && u.itRole === 'lead';
const marker = (u: User) => ({ serviceId: 'it-cleanup' as const, userId: u.id });
const exact = (i: Record<string, unknown>, keys: string[]) => {
  if (Object.keys(i).length !== keys.length || keys.some((k) => !Object.hasOwn(i, k)))
    throw new BadRequest('Send exactly the cleanup action fields.');
};
const uuid = (x: unknown) => {
  if (typeof x !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x))
    throw new BadRequest('A stable request UUID is required.');
  return x;
};
const txt = (x: unknown, name: string, max: number, min = 3) => {
  if (
    typeof x !== 'string' ||
    x !== x.trim() ||
    x.length < min ||
    x.length > max ||
    /[\u0000-\u001f\u007f]/.test(x) ||
    /(?:password|secret|token|api[_ -]?key)\s*[:=]|bearer\s+\S+/i.test(x)
  )
    throw new BadRequest(`Give ${name} without credentials or leading/trailing spaces.`);
  return x;
};
const kindOf = (x: unknown): CleanupKind => {
  if (typeof x !== 'string' || !['asset', 'system', 'intake'].includes(x)) throw new BadRequest('Choose an eligible IT register.');
  return x as CleanupKind;
};
const actionOf = (x: unknown): CleanupAction => {
  if (typeof x !== 'string' || !['nominate', 'decide', 'restore'].includes(x)) throw new BadRequest('Choose a cleanup action.');
  return x as CleanupAction;
};
type Root = ItAsset | ItAccount | ItOnboarding;
function cleanupLock<T>(store: Store, run: (tx: Store) => Promise<T>) {
  return withItRecordLock(store, 'create', (tx) => (tx.cleanupTransaction ? tx.cleanupTransaction(run) : run(tx)));
}
export class ItCleanupService {
  constructor(
    private store: Store,
    private clock: () => string,
  ) {}
  private at() {
    return new Date(this.clock()).toISOString();
  }
  private async actor(user: User, tx = this.store, recovery = false) {
    const u = await tx.get('users', user.id);
    if (!u || u.integration || u.role === 'site_device' || (!recovery && !team(u)) || accessClosed(u, dateOf(this.clock())))
      throw new AccessDenied('view', '(current IT staff only)');
    return u;
  }
  private async problems(tx = this.store) {
    return tx.itCleanupProblems ? tx.itCleanupProblems() : ['cleanup_storage_unavailable'];
  }
  private async ready(tx = this.store) {
    if ((await this.problems(tx)).length) throw new BadRequest('Controlled cleanup storage or dependency protections need setup.');
  }
  private company(kind: CleanupKind, row: Root) {
    return kind === 'asset' ? (row as ItAsset).ownerId : row.manual?.companyId;
  }
  private async visible(u: User, kind: CleanupKind, row: Root, tx = this.store) {
    const c = this.company(kind, row);
    return typeof c === 'string' && u.companyIds.includes(c) && (isCentralEmployer(c) || !!(await tx.get('companies', c)));
  }
  private baseReasons(u: User, kind: CleanupKind, row: Root) {
    const reasons: string[] = [];
    const allowed =
      kind === 'asset'
        ? [
            'id',
            'tag',
            'kind',
            'model',
            'serial',
            'ownerId',
            'assignedTo',
            'location',
            'boughtOn',
            'warrantyTo',
            'status',
            'lastCheckedOn',
            'purchaseId',
            'maintenance',
            'nextServiceOn',
            'disposal',
            'manual',
            'correction',
          ]
        : kind === 'system'
          ? ['id', 'name', 'kind', 'ownerId', 'owner', 'masterKeptAt', 'mfa', 'access', 'reviewedOn', 'note', 'manual', 'correction']
          : ['id', 'kind', 'personName', 'jobTitle', 'ownerId', 'on', 'steps', 'ownerStaffId', 'manual', 'correction'];
    if (Object.keys(row).some((k) => !allowed.includes(k))) reasons.push('unknown_record_fields');
    if (row.manual?.kind !== kind) reasons.push('verified_manual_origin_required');
    if (row.manual?.connection !== 'not_connected') reasons.push('connected_record_protected');
    if (!row.manual?.createdById) reasons.push('creator_provenance_missing');
    if (row.manual?.jobId) reasons.push('linked_job');
    if ((kind === 'intake' || kind === 'asset') && (row as ItOnboarding).ownerId !== row.manual?.companyId)
      reasons.push('company_identity_mismatch');
    if (kind === 'asset') {
      const r = row as ItAsset;
      if (r.status !== 'spare' || r.assignedTo) reasons.push('asset_in_operational_use');
      if (r.purchaseId || (r.maintenance?.length ?? 0) || r.lastCheckedOn || r.disposal) reasons.push('asset_history_protected');
    }
    if (kind === 'system') {
      const r = row as ItAccount;
      if (r.access.length || r.reviewedOn || r.masterKeptAt !== '' || r.mfa !== null) reasons.push('system_access_history_protected');
      if (u.itRole === 'executive' && row.manual?.createdById !== u.id) reasons.push('record_authority_required');
    }
    if (kind === 'intake') {
      const r = row as ItOnboarding;
      if (r.manual?.personUserId) reasons.push('linked_identity_protected');
      if (
        r.steps.some(
          (s) =>
            s.doneAt !== null || s.by || s.byId || s.evidenceRef || s.reopenReason || s.changedAt || s.changedById || (s.version ?? 0) > 0,
        )
      )
        reasons.push('completed_intake_evidence');
      if (u.itRole === 'executive' && r.ownerStaffId !== u.id) reasons.push('record_authority_required');
    }
    return reasons;
  }
  private hardReasons(reasons: string[]) {
    return reasons.filter((r) =>
      [
        'verified_manual_origin_required',
        'creator_provenance_missing',
        'unknown_record_fields',
        'record_authority_required',
        'company_identity_mismatch',
        'already_archived',
        'nomination_pending',
        'real_or_mixed_classification_protected',
        'dependency_coverage_missing',
        'connected_record_protected',
        'archive_snapshot_changed',
      ].includes(r),
    );
  }
  private async dependencies(tx: Store, kind: CleanupKind, id: string) {
    const row = await tx.get(CLEANUP_ROOTS[kind], id);
    if (!row?.manual?.createdById || !(await tx.get('users', row.manual.createdById)))
      return { complete: false, reasons: ['creator_provenance_missing'] };
    return tx.itCleanupDependencies ? tx.itCleanupDependencies(kind, id) : { complete: false, reasons: ['dependency_coverage_missing'] };
  }
  private async record(tx: Store, u: User, kind: CleanupKind, id: unknown) {
    if (typeof id !== 'string') throw new BadRequest('Choose an IT record.');
    const row = await tx.get(CLEANUP_ROOTS[kind], id);
    if (!row || !(await this.visible(u, kind, row, tx))) throw new NotFound('Available scoped IT record');
    return row;
  }
  private reply(u: User, r: CleanupReceipt, replayed = true): CleanupReceiptView {
    return {
      ...marker(u),
      requestId: r.requestId,
      kind: r.kind,
      found: true,
      terminal: r.outcome,
      recordId: r.recordId,
      version: r.version,
      message: r.message,
      replayed,
    };
  }
  async receipt(user: User, i: Record<string, unknown>) {
    user = await this.actor(user, this.store, true);
    exact(i, ['requestId', 'kind']);
    const requestId = uuid(i.requestId),
      kind = actionOf(i.kind);
    await this.ready();
    const r = await this.store.get('itCleanupReceipts', `${user.id}:${requestId}`);
    if (r && r.kind !== kind) throw new BadRequest('This request UUID belongs to a different action.');
    return r
      ? this.reply(user, r)
      : ({
          ...marker(user),
          requestId,
          kind,
          found: false,
          terminal: null,
          recordId: null,
          version: null,
          message: null,
          replayed: false,
        } satisfies CleanupReceiptView);
  }
  async abandon(user: User, i: Record<string, unknown>) {
    exact(i, ['requestId', 'kind']);
    const requestId = uuid(i.requestId),
      kind = actionOf(i.kind);
    return cleanupLock(this.store, async (tx) => {
      user = await this.actor(user, tx, true);
      await this.ready(tx);
      const id = `${user.id}:${requestId}`,
        old = await tx.get('itCleanupReceipts', id);
      if (old) {
        if (old.kind !== kind) throw new BadRequest('This UUID belongs to another action.');
        return this.reply(user, old);
      }
      const r: CleanupReceipt = {
        id,
        userId: user.id,
        requestId,
        kind,
        hash: 'abandoned',
        outcome: 'rejected',
        recordId: null,
        version: null,
        message: 'Request safely cancelled before any committed cleanup outcome.',
        at: this.at(),
      };
      await tx.insert('itCleanupReceipts', r);
      await tx.audit({
        at: r.at,
        actor: user.name,
        companyId: null,
        action: 'it.cleanup.abandon',
        entity: 'itCleanupReceipts',
        entityId: id,
        summary: 'Own unresolved cleanup operation permanently cancelled.',
      });
      return this.reply(user, r, false);
    });
  }
  async board(user: User): Promise<CleanupBoard> {
    user = await this.actor(user);
    const problems = await this.problems();
    const board: CleanupBoard = {
      ...marker(user),
      configuration: problems.length ? 'setup_required' : 'ready',
      problems,
      scopeNotice:
        'Specific existing company assignment and verified creator provenance are required. Unlinked, real, mixed or unknown-origin records remain held; seed labels are not proof.',
      records: [],
      nominations: [],
    };
    if (problems.length) return board;
    const ns = await this.store.list('itCleanupNominations', {}),
      archives = await this.store.list('itCleanupArchives', {});
    for (const kind of ['asset', 'system', 'intake'] as const)
      for (const row of await this.store.list(CLEANUP_ROOTS[kind], {})) {
        if (kind !== 'asset' && row.manual?.kind !== kind) continue;
        if (!(await this.visible(user, kind, row))) continue;
        const a = archives.find((a) => a.kind === kind && a.recordId === row.id),
          d = await this.dependencies(this.store, kind, row.id),
          reasons = this.baseReasons(user, kind, row);
        if (!d.complete) reasons.push('dependency_coverage_missing');
        reasons.push(...d.reasons);
        if (a?.archived) reasons.push('already_archived');
        if (a && a.recordHash !== itCorrectionHash(row)) reasons.push('archive_snapshot_changed');
        const related = ns.filter((n) => n.kind === kind && n.recordId === row.id);
        if (related.some((n) => ['real', 'mixed'].includes(n.classification))) reasons.push('real_or_mixed_classification_protected');
        if (related.some((n) => n.status === 'pending')) reasons.push('nomination_pending');
        board.records.push({
          kind,
          id: row.id,
          label: kind === 'asset' ? (row as ItAsset).tag : kind === 'system' ? (row as ItAccount).name : (row as ItOnboarding).personName,
          recordHash: itCorrectionHash(row),
          archived: !!a?.archived,
          archiveVersion: a?.version ?? 0,
          provenance:
            related.find((n) => ['real', 'mixed'].includes(n.classification))?.classification ??
            (a?.archived ? 'verified_demo' : 'unknown'),
          canNominate: !this.hardReasons(reasons).length,
          blockedReasons: reasons,
          dependencyCompleteness: d.complete ? 'complete' : 'unknown',
        });
      }
    for (const n of ns) {
      const record = board.records.find((r) => r.kind === n.kind && r.id === n.recordId);
      if (!record) continue;
      const a = archives.find((a) => a.kind === n.kind && a.recordId === n.recordId),
        independent = lead(user) && n.nominatedById !== user.id && n.creatorId !== user.id;
      const otherActive = ns.some(
        (x) => x.id !== n.id && x.kind === n.kind && x.recordId === n.recordId && ['pending', 'archived'].includes(x.status),
      );
      let restoreConflict = false;
      if (n.kind === 'asset') {
        const row = await this.store.get('itAssets', n.recordId),
          norm = (v: string) => v.normalize('NFKC').replace(/\s/g, '').toUpperCase();
        restoreConflict =
          !!row &&
          (await this.store.list('itAssets', {})).some(
            (x) =>
              x.id !== row.id && (norm(x.tag) === norm(row.tag) || (!!row.serial && !!x.serial && norm(x.serial) === norm(row.serial))),
          );
      }
      board.nominations.push({
        ...clone(n),
        canDecide: independent && n.recordHash === record.recordHash && ['pending', 'held'].includes(n.status),
        canArchive:
          !otherActive &&
          !['real', 'mixed'].includes(n.classification) &&
          independent &&
          ['pending', 'held'].includes(n.status) &&
          n.recordHash === record.recordHash &&
          !record.blockedReasons.filter((r) => r !== 'nomination_pending').length,
        canRestore:
          !restoreConflict &&
          independent &&
          n.status === 'archived' &&
          !!a?.archived &&
          a.nominationId === n.id &&
          a.recordHash === record.recordHash &&
          !record.blockedReasons.filter((r) => r !== 'already_archived').length,
        blockedReasons: [
          ...record.blockedReasons,
          ...(otherActive ? ['another_nomination_active'] : []),
          ...(restoreConflict ? ['identifier_reservation_conflict'] : []),
          ...(n.recordHash !== record.recordHash ? ['record_changed'] : []),
        ],
        activeArchive: a?.archived ? { nominationId: a.nominationId, version: a.version, recordHash: a.recordHash } : null,
      });
    }
    return board;
  }
  async save(user: User, kind: CleanupAction, input: Record<string, unknown>) {
    const requestId = uuid(input.requestId);
    kind = actionOf(kind);
    const i = clone(input),
      hash = itCorrectionHash({ kind, input: i });
    return cleanupLock(this.store, async (tx) => {
      user = await this.actor(user, tx);
      await this.ready(tx);
      const rid = `${user.id}:${requestId}`,
        old = await tx.get('itCleanupReceipts', rid);
      if (old) {
        if (old.kind !== kind || (old.hash !== 'abandoned' && old.hash !== hash))
          throw new BadRequest('Request UUID is permanently bound to another action or payload.');
        return this.reply(user, old);
      }
      let writing = false;
      try {
        return await tx.transaction(async (inner) => {
          const at = this.at();
          let n: CleanupNomination, a: CleanupArchive | undefined;
          const event: CleanupEvent = { requestId, kind, hash, byId: user.id, at, input: i as unknown as CleanupEvent['input'] };
          if (kind === 'nominate') {
            exact(i, ['requestId', 'kind', 'recordId', 'expectedHash', 'originSummary', 'originProof']);
            const rk = kindOf(i.kind),
              row = await this.record(inner, user, rk, i.recordId);
            const reasons = this.hardReasons(this.baseReasons(user, rk, row));
            if (reasons.length) throw new BadRequest(`Cleanup held: ${reasons.join(', ')}.`);
            if (i.expectedHash !== itCorrectionHash(row))
              throw new BadRequest('Record changed; review the current record before nominating.');
            const priorArchive = await inner.get('itCleanupArchives', `${rk}:${row.id}`);
            if (priorArchive && priorArchive.recordHash !== itCorrectionHash(row))
              throw new BadRequest('The preserved archive snapshot differs; separate history reconciliation is required.');
            const previous = (await inner.list('itCleanupNominations', {})).filter((n) => n.kind === rk && n.recordId === row.id);
            if (previous.some((n) => n.status === 'pending' || n.status === 'archived' || ['real', 'mixed'].includes(n.classification)))
              throw new BadRequest('This record has a pending, archived, real or mixed cleanup decision.');
            const deps = await this.dependencies(inner, rk, row.id);
            if (!deps.complete) throw new BadRequest('Record dependency coverage requires review; nomination is held.');
            n = {
              id: `cleanup:${globalThis.crypto.randomUUID()}`,
              kind: rk,
              recordId: row.id,
              companyId: this.company(rk, row)!,
              recordHash: itCorrectionHash(row),
              creatorId: row.manual!.createdById,
              originSummary: txt(i.originSummary, 'documentary origin summary', 500, 20),
              originProof: txt(i.originProof, 'documentary origin proof reference', 1000, 12),
              nominatedById: user.id,
              at,
              version: 1,
              status: 'pending',
              classification: 'unknown',
              decision: null,
              history: [event],
            };
          } else {
            exact(
              i,
              kind === 'decide'
                ? ['requestId', 'nominationId', 'expectedVersion', 'classification', 'decision', 'reason', 'evidenceReviewed']
                : ['requestId', 'nominationId', 'expectedVersion', 'expectedArchiveVersion', 'expectedHash', 'reason'],
            );
            if (typeof i.nominationId !== 'string') throw new BadRequest('Choose a nomination.');
            const oldN = await inner.get('itCleanupNominations', i.nominationId);
            if (!oldN) throw new NotFound('Available cleanup nomination');
            n = clone(oldN);
            const row = await this.record(inner, user, n.kind, n.recordId);
            if (!lead(user) || n.nominatedById === user.id || n.creatorId === user.id)
              throw new AccessDenied('view', '(an independent current IT Lead must decide)');
            if (!Number.isSafeInteger(i.expectedVersion) || i.expectedVersion !== n.version)
              throw new BadRequest('Nomination changed; reload before deciding.');
            if (itCorrectionHash(row) !== n.recordHash)
              throw new BadRequest('Record changed; a new nomination and documentary review are required.');
            a = await inner.get('itCleanupArchives', `${n.kind}:${n.recordId}`);
            const reason = txt(i.reason, 'the review reason', 500);
            if (kind === 'decide') {
              if (
                !['pending', 'held'].includes(n.status) ||
                typeof i.classification !== 'string' ||
                !['unknown', 'verified_demo', 'real', 'mixed'].includes(i.classification) ||
                typeof i.decision !== 'string' ||
                !['hold', 'archive'].includes(i.decision) ||
                typeof i.evidenceReviewed !== 'boolean'
              )
                throw new BadRequest('Give an explicit classification and review outcome.');
              if (['real', 'mixed'].includes(n.classification) && i.classification !== n.classification)
                throw new BadRequest('Real or mixed classification cannot be silently changed to demo.');
              if (i.decision === 'archive' && (i.classification !== 'verified_demo' || i.evidenceReviewed !== true))
                throw new BadRequest('Archive requires explicit reviewed demo-origin attestation.');
              if (i.decision === 'archive') {
                if (
                  (await inner.list('itCleanupNominations', {})).some(
                    (x) => x.id !== n.id && x.kind === n.kind && x.recordId === n.recordId && ['pending', 'archived'].includes(x.status),
                  )
                )
                  throw new BadRequest('Another current nomination must be resolved before this archive.');
                const reasons = this.baseReasons(user, n.kind, row),
                  deps = await this.dependencies(inner, n.kind, n.recordId);
                if (reasons.length || !deps.complete || deps.reasons.length || a?.archived || (a && a.recordHash !== n.recordHash))
                  throw new BadRequest('Record protection or dependency review prevents archive.');
                a = {
                  id: `${n.kind}:${n.recordId}`,
                  kind: n.kind,
                  recordId: n.recordId,
                  companyId: n.companyId,
                  nominationId: n.id,
                  recordHash: n.recordHash,
                  version: (a?.version ?? 0) + 1,
                  archived: true,
                  snapshot: clone(row),
                  history: [...(a?.history ?? []), event],
                };
              }
              n.decision = {
                classification: i.classification,
                decision: i.decision,
                reason,
                evidenceReviewed: i.evidenceReviewed,
                byId: user.id,
                at,
              } as CleanupDecision;
              n.classification = n.decision.classification;
              n.status = i.decision === 'archive' ? 'archived' : 'held';
              if (i.decision === 'hold') a = undefined;
            } else {
              if (
                n.status !== 'archived' ||
                !a?.archived ||
                a.nominationId !== n.id ||
                a.version !== i.expectedArchiveVersion ||
                a.recordHash !== i.expectedHash ||
                a.recordHash !== itCorrectionHash(row)
              )
                throw new BadRequest('Active archive marker changed; review the current record and marker.');
              const deps = await this.dependencies(inner, n.kind, n.recordId);
              if (!deps.complete || deps.reasons.length) throw new BadRequest('Restore requires complete dependency review.');
              if (n.kind === 'asset') {
                const r = row as ItAsset,
                  norm = (v: string) => v.normalize('NFKC').replace(/\s/g, '').toUpperCase();
                if (
                  (await inner.list('itAssets', {})).some(
                    (x) =>
                      x.id !== r.id && (norm(x.tag) === norm(r.tag) || (!!r.serial && !!x.serial && norm(x.serial) === norm(r.serial))),
                  )
                )
                  throw new BadRequest('Restore identifier reservation conflicts need reconciliation.');
              }
              a = { ...a, version: a.version + 1, archived: false, history: [...a.history, event] };
              n.status = 'restored';
            }
            n.version++;
            if (!Number.isSafeInteger(n.version) || (a && !Number.isSafeInteger(a.version)))
              throw new BadRequest('Cleanup version history requires review.');
            n.history.push(event);
          }
          user = await this.actor(user, inner);
          await this.record(inner, user, n.kind, n.recordId);
          if (kind !== 'nominate' && (!lead(user) || user.id === n.nominatedById || user.id === n.creatorId))
            throw new AccessDenied('view', '(current independent Lead required)');
          writing = true;
          if (kind === 'nominate') await inner.insert('itCleanupNominations', n);
          else {
            const { id: _id, companyId: _company, ...patch } = n;
            await inner.update('itCleanupNominations', n.id, patch);
          }
          if (a) {
            const existing = await inner.get('itCleanupArchives', a.id);
            if (existing) {
              const { id: _id, companyId: _company, ...patch } = a;
              await inner.update('itCleanupArchives', a.id, patch);
            } else await inner.insert('itCleanupArchives', a);
          }
          await inner.audit({
            at,
            actor: user.name,
            companyId: isCentralEmployer(n.companyId) ? null : n.companyId,
            action: `it.cleanup.${kind}`,
            entity: 'itCleanupNominations',
            entityId: n.id,
            summary: JSON.stringify({
              kind: n.kind,
              recordId: n.recordId,
              version: n.version,
              status: n.status,
              classification: n.classification,
              recordHash: n.recordHash,
            }),
          });
          const r: CleanupReceipt = {
            id: rid,
            userId: user.id,
            requestId,
            kind,
            hash,
            outcome: 'committed',
            recordId: n.id,
            version: n.version,
            message: null,
            at,
          };
          await inner.insert('itCleanupReceipts', r);
          return this.reply(user, r, false);
        });
      } catch (e) {
        if (writing) throw Error('Cleanup outcome unavailable; reconcile the saved request before any retry.');
        if (!(e instanceof BadRequest) && !(e instanceof NotFound) && !(e instanceof AccessDenied)) throw e;
        const r: CleanupReceipt = {
          id: rid,
          userId: user.id,
          requestId,
          kind,
          hash,
          outcome: 'rejected',
          recordId: null,
          version: null,
          message: e.message,
          at: this.at(),
        };
        await tx.insert('itCleanupReceipts', r);
        await tx.audit({
          at: r.at,
          actor: user.name,
          companyId: null,
          action: 'it.cleanup.rejected',
          entity: 'itCleanupReceipts',
          entityId: rid,
          summary: 'Cleanup action rejected without modifying a register or archive.',
        });
        return this.reply(user, r, false);
      }
    });
  }
}
