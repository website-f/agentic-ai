/** HR/IT coordination only. This module NEVER modifies users, grants or external identities. */
import type { Store } from './store';
import type { User } from './types';
import type {
  HrItKind,
  HrItRequest,
  HrItPayload,
  HrItRole,
  HrItAuthorityMapping,
  HrItDelegation,
  HrItApproval,
  HrItReceipt,
} from './hr-it-types';
import { AccessDenied, accessClosed, isOwnerAdmin } from './access';
import { BadRequest } from './service';
import { withItRecordLock, realCalendarDate } from './it-manual';
import { sha256Hex } from './audit';
import { dateOf } from './time';
const hr = (u: User) => u.department === 'hr';
/** P78: the owner (master administrator) prepares a request for any company, like HR; the reviews stay with others. */
const preparer = (u: User) => hr(u) || isOwnerAdmin(u);
const scoped = (u: User, companyId: string) => (hr(u) && u.companyIds.includes(companyId)) || isOwnerAdmin(u);
const it = (u: User) => u.role === 'pwvsb_officer' && u.department === 'it' && ['manager', 'lead', 'executive'].includes(u.itRole ?? '');
const lead = (u: User) => it(u) && u.itRole === 'lead';
const manager = (u: User) => it(u) && u.itRole === 'manager';
const cos = (u: User) => u.leadership === 'cos';
const roles: HrItRole[] = ['pwvsb_officer', 'company_manager', 'admin_exec', 'supervisor', 'guard'];
const kinds: HrItKind[] = [
  'collection',
  'request',
  'edit',
  'submit',
  'technical',
  'self_details',
  'scope_review',
  'hr_review',
  'delegation_request',
  'delegation_decision',
  'cancel',
];
const exact = (i: Record<string, unknown>, keys: string[]) => {
  if (Object.keys(i).length !== keys.length || keys.some((k) => !(k in i)))
    throw new BadRequest('Send exactly the fields for this operation.');
};
const txt = (v: unknown, label: string, max = 500, min = 0) => {
  if (
    typeof v !== 'string' ||
    v.trim().length < min ||
    v.length > max ||
    /[\u0000-\u001f\u007f]/.test(v) ||
    /(?:password|secret|access[_ -]?token|api[_ -]?key)\s*[:=]|bearer\s+\S+/i.test(v)
  )
    throw new BadRequest(`Give ${label} without credentials.`);
  return v.trim();
};
const guid = (v: unknown) =>
  typeof v === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) &&
  !/^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(v);
const uuid = (v: unknown) => {
  if (typeof v !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v))
    throw new BadRequest('An operation UUID is required.');
  return v;
};
const canonical = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(canonical)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, v]) => [k, canonical(v)]),
        )
      : v;
const hash = (v: unknown) => sha256Hex(JSON.stringify(canonical(v)));
const marker = (u: User) => ({ serviceId: 'hr-it-intake' as const, userId: u.id });
const privileged = (u: User) => u.role === 'director' || !!u.leadership || ['ceo', 'coo'].includes(u.opsTier ?? '') || it(u);
const payload = (r: HrItPayload): HrItPayload => ({
  proposedRole: r.proposedRole,
  startOn: r.startOn,
  reason: r.reason,
  technical: r.technical,
  collectedDetails: r.collectedDetails,
  selfDetails: r.selfDetails,
  status: r.status,
});
export class HrItIntakeService {
  constructor(
    private store: Store,
    private clock: () => string,
  ) {}
  private active(u: User) {
    return !u.integration && u.role !== 'site_device' && !accessClosed(u, dateOf(this.clock()));
  }
  private async actor(user: User, tx = this.store) {
    const u = await tx.get('users', user.id);
    if (!u || !this.active(u)) throw new AccessDenied('view', '(active staff coordination)');
    return u;
  }
  private async ready(tx: Store) {
    if (((await tx.hrItProblems?.()) ?? []).length)
      throw new BadRequest('HR/IT intake storage protections need setup. Preserve uncertain requests.');
  }
  private tenant(tx: Store) {
    const t = tx.hrItTrustedTenant?.();
    return guid(t) ? t!.toLowerCase() : null;
  }
  private mapped(rows: HrItAuthorityMapping[], u: User, kind: HrItAuthorityMapping['kind'], companyId: string) {
    const today = dateOf(this.clock());
    const matches = rows.filter(
      (m) =>
        m.kind === kind &&
        m.userId === u.id &&
        m.companyId === companyId &&
        m.active &&
        realCalendarDate(m.validFrom) &&
        m.validFrom <= today &&
        (m.validUntil === null || (realCalendarDate(m.validUntil) && m.validUntil >= today)),
    );
    return matches.length === 1 ? matches[0] : undefined;
  }
  private authorityTarget(u: User, rows: HrItAuthorityMapping[]) {
    const today = dateOf(this.clock());
    return rows.some(
      (m) =>
        m.userId === u.id &&
        m.active &&
        realCalendarDate(m.validFrom) &&
        m.validFrom <= today &&
        (m.validUntil === null || (realCalendarDate(m.validUntil) && m.validUntil >= today)),
    );
  }
  private owns(u: User, r: HrItRequest) {
    return r.targetUserId === u.id || (r.subject.kind === 'hr_person' && u.personId === r.subject.id);
  }
  private visible(u: User, r: HrItRequest, m: HrItAuthorityMapping[], delegations: HrItDelegation[] = []) {
    return (
      this.owns(u, r) ||
      lead(u) ||
      manager(u) ||
      delegations.some((d) => this.validDelegation(d, u, r)) ||
      cos(u) ||
      scoped(u, r.companyId) ||
      !!this.mapped(m, u, 'company_head', r.companyId) ||
      !!this.mapped(m, u, 'hr_administrator', r.companyId)
    );
  }
  private async delegations(tx: Store) {
    const rows = await tx.list('hrItDelegations', {});
    return Promise.all(
      rows.map(async (d) => {
        if (d.status !== 'approved') return { ...d, authorityCurrent: false };
        const a = d.approvedById ? await tx.get('users', d.approvedById) : undefined,
          b = await tx.get('users', d.requestedById);
        return { ...d, authorityCurrent: !!a && this.active(a) && manager(a) && !!b && this.active(b) && lead(b) };
      }),
    );
  }
  private async getRequest(tx: Store, u: User, i: Record<string, unknown>) {
    if (typeof i.id !== 'string') throw new BadRequest('Choose a request.');
    const r = await tx.get('hrItRequests', i.id),
      maps = await tx.list('hrItAuthorityMappings', {});
    if (!r || !this.visible(u, r, maps, await this.delegations(tx))) throw new BadRequest('Request unavailable.');
    if (i.expectedVersion !== r.version) throw new BadRequest('Request changed. Reload and review the exact current scope.');
    if (r.status === 'cancelled') throw new BadRequest('Request is cancelled.');
    return r;
  }
  private async subject(tx: Store, kind: string, id: string, companyId: string, workflow: string) {
    let target: User | undefined, label: string;
    if (kind === 'existing_user') {
      target = await tx.get('users', id);
      if (!target || !target.companyIds.includes(companyId)) throw new BadRequest('Choose an authoritative subject in this company.');
      label = target.name;
    } else if (kind === 'hr_person') {
      const p = await tx.get('people', id);
      if (!p || p.companyId !== companyId) throw new BadRequest('Choose an authoritative HR person in this company.');
      label = p.name;
      const users = (await tx.list('users', {})).filter((u) => u.personId === id);
      if (users.length > 1) throw new BadRequest('Subject mapping needs administrative reconciliation.');
      target = users[0];
    } else throw new BadRequest('Choose an authoritative staff or HR person record.');
    if (target && !target.companyIds.includes(companyId))
      throw new BadRequest('Existing account/company mapping needs administrative reconciliation.');
    const authorityRows = await tx.list('hrItAuthorityMappings', {});
    const mappedPrivileged = target && this.authorityTarget(target, authorityRows);
    if (
      target &&
      (mappedPrivileged ||
        target.integration ||
        target.role === 'site_device' ||
        privileged(target) ||
        (workflow === 'onboard' && !this.active(target)))
    )
      throw new BadRequest('This subject requires a separate privileged or recovery process.');
    return { targetUserId: target?.id ?? null, subjectLabel: label };
  }
  private async assertSubject(tx: Store, r: HrItRequest) {
    const s = await this.subject(tx, r.subject.kind, r.subject.id, r.companyId, r.workflow);
    if (s.targetUserId !== r.targetUserId)
      throw new BadRequest('Authoritative subject mapping changed. Cancel and prepare a new reviewed request.');
    return s;
  }
  private async approvals(tx: Store, r: HrItRequest, maps: HrItAuthorityMapping[]) {
    try {
      await this.assertSubject(tx, r);
    } catch {
      return { cos: null, companyHead: null, dual: false, hrReview: null };
    }
    const all = (await tx.list('hrItApprovals', {}))
      .filter((a) => a.requestId === r.id && a.version === r.version && a.hash === r.hash)
      .sort((a, b) => b.sequence - a.sequence);
    const valid = async (kind: HrItApproval['kind']) => {
      const a = all.find((a) => a.kind === kind);
      if (!a || a.decision !== 'approve' || a.actorId === r.createdById || a.actorId === r.targetUserId) return null;
      const u = await tx.get('users', a.actorId);
      if (!u || !this.active(u) || this.owns(u, r)) return null;
      if (kind === 'cos') return cos(u) ? a : null;
      const m = this.mapped(maps, u, kind === 'hr_review' ? 'hr_administrator' : 'company_head', r.companyId);
      return m && m.id === a.mappingId && m.version === a.mappingVersion ? a : null;
    };
    const a = await valid('cos'),
      b = await valid('company_head');
    const dual = !!a && !!b && a.actorId !== b.actorId;
    const handoff = dual ? await valid('hr_review') : null;
    return {
      cos: a,
      companyHead: b,
      dual,
      hrReview: handoff && a && b && handoff.sequence > a.sequence && handoff.sequence > b.sequence ? handoff : null,
    };
  }
  private async setup(tx: Store, r: HrItRequest, maps: HrItAuthorityMapping[]) {
    const p: string[] = [];
    if (!this.tenant(tx)) p.push('trusted_tenant_not_configured');
    const users = await tx.list('users', {});
    const independent = users.filter((u) => this.active(u) && !this.owns(u, r) && u.id !== r.createdById),
      cosActors = independent.filter(cos),
      headActors = independent.filter((u) => this.mapped(maps, u, 'company_head', r.companyId));
    if (!cosActors.length) p.push('cos_authority_unavailable');
    if (cosActors.length && headActors.length && !cosActors.some((a) => headActors.some((b) => a.id !== b.id)))
      p.push('distinct_scope_approvers_required');
    for (const kind of ['company_head', 'hr_administrator'] as const)
      if (
        !users.some((u) => this.active(u) && u.id !== r.targetUserId && u.id !== r.createdById && this.mapped(maps, u, kind, r.companyId))
      )
        p.push(`${kind}_mapping_required`);
    return p;
  }
  private result(u: User, r: HrItReceipt, replayed: boolean) {
    return {
      ...marker(u),
      operationId: r.operationId,
      kind: r.kind,
      terminal: r.outcome,
      recordId: r.recordId,
      version: r.version,
      message: r.message,
      replayed,
    };
  }
  async board(user: User) {
    user = await this.actor(user);
    const problems = (await this.store.hrItProblems?.()) ?? [];
    const base = {
      ...marker(user),
      configuration: problems.length ? ('setup_required' as const) : ('ready' as const),
      problems,
      trustedTenantId: this.tenant(this.store),
      bindingEnabled: false as const,
      directoryVerificationConfigured: false as const,
      capabilities: {
        canCreate: !problems.length && preparer(user),
        isHr: hr(user),
        isLead: lead(user),
        isManager: manager(user),
        isCos: cos(user),
      },
    };
    if (problems.length) return { ...base, companies: [], subjects: [], executives: [], requests: [], delegations: [] };
    const maps = await this.store.list('hrItAuthorityMappings', {}),
      delegations = await this.delegations(this.store),
      rows = (await this.store.list('hrItRequests', {})).filter((r) => this.visible(user, r, maps, delegations)),
      users = await this.store.list('users', {}),
      allCompanies = await this.store.list('companies', {}),
      companies = allCompanies.filter((c) => scoped(user, c.id));
    const reviewRows = await this.store.list('hrItApprovals', {});
    const requests = await Promise.all(
      rows.map(async (r) => {
        const approvals = await this.approvals(this.store, r, maps),
          setupProblems = await this.setup(this.store, r, maps);
        let subjectCurrent = true;
        try {
          await this.assertSubject(this.store, r);
        } catch {
          subjectCurrent = false;
          setupProblems.push('subject_mapping_changed');
        }
        const independent = user.id !== r.createdById && !this.owns(user, r),
          open = r.status !== 'cancelled',
          scope = scoped(user, r.companyId),
          head = this.mapped(maps, user, 'company_head', r.companyId),
          admin = this.mapped(maps, user, 'hr_administrator', r.companyId),
          technicalReady = !!r.technical.oid && r.technical.tenantId === this.tenant(this.store);
        const delegated = delegations.some((d) => this.validDelegation(d, user, r) && d.task === 'prepare_link_request'),
          collector = delegations.some((d) => this.validDelegation(d, user, r) && d.task === 'collect_identity_details');
        return {
          ...r,
          companyLabel: allCompanies.find((c) => c.id === r.companyId)?.name ?? null,
          technicalVerification: 'unverified' as const,
          setupProblems,
          reviews: reviewRows
            .filter((a) => a.requestId === r.id)
            .map((a) => ({
              id: a.id,
              version: a.version,
              hash: a.hash,
              kind: a.kind,
              actorId: a.actorId,
              at: a.at,
              decision: a.decision,
              note: a.note,
            })),
          approvals: { cos: !!approvals.cos, companyHead: !!approvals.companyHead, dual: approvals.dual, hrReview: !!approvals.hrReview },
          derivedState:
            r.status === 'cancelled'
              ? 'cancelled'
              : setupProblems.length
                ? 'pending_setup'
                : r.status === 'draft'
                  ? 'draft'
                  : !technicalReady
                    ? 'pending_technical_details'
                    : !approvals.dual
                      ? 'awaiting_scope_approvals'
                      : !approvals.hrReview
                        ? 'awaiting_hr_review'
                        : 'pending_directory_verification',
          can: {
            edit: open && subjectCurrent && scope,
            submit: open && subjectCurrent && scope,
            cancel: open && scope,
            technical: open && subjectCurrent && (lead(user) || delegated),
            collectDetails: open && subjectCurrent && (lead(user) || collector),
            selfDetails: open && subjectCurrent && this.owns(user, r),
            approveCos:
              open &&
              subjectCurrent &&
              technicalReady &&
              r.status === 'submitted' &&
              independent &&
              cos(user) &&
              approvals.companyHead?.actorId !== user.id &&
              !setupProblems.length,
            approveHead:
              open &&
              subjectCurrent &&
              technicalReady &&
              r.status === 'submitted' &&
              independent &&
              !!head &&
              approvals.cos?.actorId !== user.id &&
              !setupProblems.length,
            reviewHandoff: open && subjectCurrent && independent && !!admin && approvals.dual && technicalReady && !setupProblems.length,
            requestDelegation: open && lead(user),
          },
        };
      }),
    );
    return {
      ...base,
      companies: companies.map((c) => ({ id: c.id, name: c.name })),
      subjects: preparer(user)
        ? [
            ...users
              .filter(
                (u) =>
                  !privileged(u) &&
                  !this.authorityTarget(u, maps) &&
                  this.active(u) &&
                  u.companyIds.some((c) => companies.some((x) => x.id === c)),
              )
              .flatMap((u) =>
                [...new Set(u.companyIds)]
                  .filter((c) => companies.some((x) => x.id === c))
                  .map((companyId) => ({ kind: 'existing_user' as const, id: u.id, name: u.name, companyId })),
              ),
            ...(await this.store.list('people', {}))
              .filter((p) => companies.some((c) => c.id === p.companyId))
              .map((p) => ({ kind: 'hr_person' as const, id: p.id, name: p.name, companyId: p.companyId })),
          ]
        : [],
      executives:
        lead(user) || manager(user)
          ? users.filter((u) => this.active(u) && it(u) && u.itRole === 'executive').map((u) => ({ id: u.id, name: u.name }))
          : [],
      requests,
      delegations: delegations
        .filter((d) => rows.some((r) => r.id === d.requestId) && (lead(user) || manager(user) || d.delegateId === user.id))
        .map((d) => ({
          ...d,
          canApprove:
            manager(user) &&
            d.status === 'requested' &&
            Date.parse(d.expiresAt) > Date.parse(this.clock()) &&
            rows.some((r) => r.id === d.requestId && r.status !== 'cancelled') &&
            users.some((u) => u.id === d.delegateId && this.active(u) && it(u) && u.itRole === 'executive') &&
            users.some((u) => u.id === d.requestedById && this.active(u) && lead(u)),
          canRevoke: manager(user) && d.status !== 'revoked',
        })),
    };
  }
  private validDelegation(d: HrItDelegation & { authorityCurrent?: boolean }, u: User, r: HrItRequest) {
    return (
      d.authorityCurrent !== false &&
      it(u) &&
      u.itRole === 'executive' &&
      d.delegateId === u.id &&
      d.requestId === r.id &&
      d.targetKey === `${r.subject.kind}:${r.subject.id}` &&
      d.status === 'approved' &&
      Date.parse(d.expiresAt) > Date.parse(this.clock())
    );
  }
  async receipt(user: User, i: Record<string, unknown>) {
    exact(i, ['operationId', 'kind']);
    user = await this.actor(user);
    const operationId = uuid(i.operationId);
    if (!kinds.includes(i.kind as HrItKind)) throw new BadRequest('Unknown operation.');
    await this.ready(this.store);
    const r = await this.store.get('hrItReceipts', `${user.id}:${operationId}`);
    return r && r.kind === i.kind
      ? { ...this.result(user, r, true), found: true as const }
      : { ...marker(user), operationId, kind: i.kind, found: false as const };
  }
  async abandon(user: User, i: Record<string, unknown>) {
    exact(i, ['operationId', 'kind']);
    const operationId = uuid(i.operationId);
    if (!kinds.includes(i.kind as HrItKind)) throw new BadRequest('Unknown operation.');
    return withItRecordLock(this.store, 'hr-it', async (tx) => {
      user = await this.actor(user, tx);
      await this.ready(tx);
      const id = `${user.id}:${operationId}`,
        old = await tx.get('hrItReceipts', id);
      if (old) {
        if (old.kind !== i.kind) throw new BadRequest('ID belongs to another operation.');
        return { ...this.result(user, old, true), found: true as const };
      }
      const r: HrItReceipt = {
        id,
        userId: user.id,
        operationId,
        kind: i.kind as HrItKind,
        hash: hash(['abandoned', operationId]),
        outcome: 'rejected',
        recordId: null,
        version: null,
        message: 'Cancelled before a commit was recorded; delayed attempts using this ID cannot commit.',
        at: this.clock(),
      };
      await tx.insert('hrItReceipts', r);
      await tx.audit({
        at: r.at,
        actor: user.name,
        companyId: null,
        action: 'hr_it.abandon',
        entity: 'hrItReceipts',
        entityId: r.id,
        summary: JSON.stringify({ kind: r.kind }),
      });
      return { ...this.result(user, r, false), found: true as const };
    });
  }
  async save(user: User, kind: HrItKind, i: Record<string, unknown>) {
    const operationId = uuid(i.operationId),
      inputHash = hash({ kind, i });
    return withItRecordLock(this.store, 'hr-it', async (tx) => {
      user = await this.actor(user, tx);
      await this.ready(tx);
      const id = `${user.id}:${operationId}`,
        old = await tx.get('hrItReceipts', id);
      if (old) {
        if (old.kind !== kind || old.hash !== inputHash)
          throw new BadRequest('This operation ID is permanently bound to another attempt. Reconcile it.');
        return this.result(user, old, true);
      }
      let writing = false,
        recordId: string | null = null,
        version: number | null = null,
        message: string | null = null,
        outcome: 'committed' | 'rejected' = 'committed';
      try {
        const r = await tx.transaction((inner) =>
          this.apply(inner, user, kind, i, () => {
            writing = true;
          }),
        );
        recordId = r.id;
        version = r.version;
      } catch (e) {
        if (writing) throw new Error('HR/IT operation could not confirm completion; reconcile its operation ID.');
        if (!(e instanceof BadRequest) && !(e instanceof AccessDenied)) throw e;
        outcome = 'rejected';
        message = e.message;
      }
      const r: HrItReceipt = {
        id,
        userId: user.id,
        operationId,
        kind,
        hash: inputHash,
        outcome,
        recordId,
        version,
        message,
        at: this.clock(),
      };
      await tx.insert('hrItReceipts', r);
      await tx.audit({
        at: r.at,
        actor: user.name,
        companyId: null,
        action: `hr_it.${kind}.${outcome}`,
        entity: 'hrItReceipts',
        entityId: id,
        summary: JSON.stringify({ kind, outcome, recordId, version }),
      });
      return this.result(user, r, false);
    });
  }
  private scope(i: Record<string, unknown>) {
    if (!roles.includes(i.proposedRole as HrItRole) || !realCalendarDate(i.startOn))
      throw new BadRequest('Choose an ordinary role and a real effective date.');
    return { proposedRole: i.proposedRole as HrItRole, startOn: i.startOn, reason: txt(i.reason, 'the coordination reason', 500, 3) };
  }
  private async revise(tx: Store, u: User, r: HrItRequest, p: HrItPayload, kind: HrItKind, writing: () => void) {
    const version = r.version + 1,
      h = hash({ workflow: r.workflow, subject: r.subject, targetUserId: r.targetUserId, companyId: r.companyId, version, payload: p }),
      at = this.clock();
    writing();
    await tx.update('hrItRequests', r.id, {
      ...p,
      version,
      hash: h,
      history: [...r.history, { version, hash: h, byId: u.id, at, action: kind, payload: p }],
    });
    return { id: r.id, version };
  }
  private async apply(
    tx: Store,
    u: User,
    kind: HrItKind,
    i: Record<string, unknown>,
    writing: () => void,
  ): Promise<{ id: string; version: number }> {
    const at = this.clock();
    if (kind === 'request') {
      exact(i, ['operationId', 'workflow', 'subject', 'companyId', 'proposedRole', 'startOn', 'reason']);
      if (typeof i.companyId !== 'string' || !scoped(u, i.companyId) || !(await tx.get('companies', i.companyId)))
        throw new BadRequest('HR prepares intake only for its current company scope.');
      if (!['onboard', 'offboard'].includes(String(i.workflow)) || !i.subject || typeof i.subject !== 'object' || Array.isArray(i.subject))
        throw new BadRequest('Choose a workflow and authoritative subject.');
      const s = i.subject as Record<string, unknown>;
      exact(s, ['kind', 'id']);
      if (typeof s.kind !== 'string' || typeof s.id !== 'string') throw new BadRequest('Choose an authoritative subject.');
      const subject = await this.subject(tx, s.kind, s.id, i.companyId, String(i.workflow));
      if (subject.targetUserId === u.id) throw new BadRequest('HR cannot prepare its own access scope.');
      if (
        (await tx.list('hrItRequests', {})).some(
          (r) =>
            ((r.subject.kind === s.kind && r.subject.id === s.id) ||
              (subject.targetUserId !== null && r.targetUserId === subject.targetUserId)) &&
            r.companyId === i.companyId &&
            r.status !== 'cancelled',
        )
      )
        throw new BadRequest('An active coordination request already exists for this subject/company.');
      const p: HrItPayload = {
        ...this.scope(i),
        technical: { tenantId: null, oid: null, upnLabel: '', evidenceRef: '', recordedById: null, delegationId: null },
        collectedDetails: null,
        selfDetails: null,
        status: 'draft',
      };
      const row: HrItRequest = {
        id: `hr-it:${i.operationId}`,
        workflow: i.workflow as 'onboard' | 'offboard',
        subject: { kind: s.kind as 'existing_user' | 'hr_person', id: s.id },
        ...subject,
        companyId: i.companyId,
        createdById: u.id,
        createdAt: at,
        version: 1,
        hash: '',
        history: [],
        ...p,
      };
      row.hash = hash({
        workflow: row.workflow,
        subject: row.subject,
        targetUserId: row.targetUserId,
        companyId: row.companyId,
        version: 1,
        payload: p,
      });
      row.history = [{ version: 1, hash: row.hash, byId: u.id, at, action: kind, payload: p }];
      writing();
      await tx.insert('hrItRequests', row);
      return { id: row.id, version: 1 };
    }
    if (kind === 'delegation_decision') {
      exact(i, ['operationId', 'delegationId', 'expectedVersion', 'decision', 'note']);
      const d = typeof i.delegationId === 'string' ? await tx.get('hrItDelegations', i.delegationId) : undefined;
      if (!d || i.expectedVersion !== d.version || !manager(u) || !['approve', 'revoke'].includes(String(i.decision)))
        throw new BadRequest('Manager must review the current delegation.');
      const r = await tx.get('hrItRequests', d.requestId);
      if (!r || (i.decision === 'approve' && r.status === 'cancelled')) throw new BadRequest('Request unavailable.');
      if (i.decision === 'approve') await this.assertSubject(tx, r);
      const delegate = await tx.get('users', d.delegateId),
        requester = await tx.get('users', d.requestedById);
      if (
        i.decision === 'approve' &&
        (!delegate ||
          !this.active(delegate) ||
          !it(delegate) ||
          delegate.itRole !== 'executive' ||
          !requester ||
          !this.active(requester) ||
          !lead(requester))
      )
        throw new BadRequest('Delegation participants are no longer entitled.');
      if (
        i.decision === 'approve' &&
        (d.status !== 'requested' || Date.parse(d.expiresAt) <= Date.parse(at) || u.id === d.requestedById || u.id === d.delegateId)
      )
        throw new BadRequest('Only a current independent, unexpired delegation request can be approved.');
      if (d.status === 'revoked') throw new BadRequest('Delegation is already revoked.');
      const note = txt(i.note, 'the delegation review', 500, 3);
      writing();
      await tx.update('hrItDelegations', d.id, {
        version: d.version + 1,
        status: i.decision === 'approve' ? 'approved' : 'revoked',
        ...(i.decision === 'approve' ? { approvedById: u.id, approvedAt: at } : { revokedById: u.id, revokedAt: at }),
        note,
      });
      await this.revise(tx, u, r, payload(r), kind, writing);
      return { id: d.id, version: d.version + 1 };
    }
    const r = await this.getRequest(tx, u, i);
    if (kind !== 'cancel') await this.assertSubject(tx, r);
    const maps = await tx.list('hrItAuthorityMappings', {}),
      scope = scoped(u, r.companyId),
      p = payload(r);
    if (kind === 'edit') {
      exact(i, ['operationId', 'id', 'expectedVersion', 'proposedRole', 'startOn', 'reason']);
      if (!scope) throw new BadRequest('Only scoped HR prepares role/company scope.');
      return this.revise(tx, u, r, { ...p, ...this.scope(i), status: 'draft' }, kind, writing);
    }
    if (kind === 'submit' || kind === 'cancel') {
      exact(i, kind === 'submit' ? ['operationId', 'id', 'expectedVersion'] : ['operationId', 'id', 'expectedVersion', 'reason']);
      if (!scope) throw new BadRequest('Only scoped HR submits or cancels this intake.');
      if (kind === 'cancel') txt(i.reason, 'the cancellation reason', 500, 3);
      return this.revise(
        tx,
        u,
        r,
        { ...p, status: kind === 'submit' ? 'submitted' : 'cancelled', reason: kind === 'cancel' ? String(i.reason).trim() : p.reason },
        kind,
        writing,
      );
    }
    if (kind === 'technical' || kind === 'self_details' || kind === 'collection') {
      exact(
        i,
        kind === 'technical'
          ? ['operationId', 'id', 'expectedVersion', 'tenantId', 'oid', 'upnLabel', 'evidenceRef', 'delegationId']
          : kind === 'collection'
            ? ['operationId', 'id', 'expectedVersion', 'upnLabel', 'evidenceRef', 'delegationId']
            : ['operationId', 'id', 'expectedVersion', 'upnLabel', 'evidenceRef'],
      );
      const label = txt(i.upnLabel, 'the Microsoft sign-in label', 254, 3),
        evidence = txt(i.evidenceRef, 'the evidence reference (not a credential)', 500, 3);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(label)) throw new BadRequest('Enter a sign-in label; this does not prove identity.');
      if (kind === 'self_details') {
        if (!this.owns(u, r)) throw new BadRequest('Staff can provide details only for their own request.');
        return this.revise(tx, u, r, { ...p, selfDetails: { upnLabel: label, evidenceRef: evidence, byId: u.id, at } }, kind, writing);
      }
      if (!lead(u)) {
        const d = typeof i.delegationId === 'string' ? await tx.get('hrItDelegations', i.delegationId) : undefined;
        if (
          !d ||
          !this.validDelegation(d, u, r) ||
          d.task !== (kind === 'collection' ? 'collect_identity_details' : 'prepare_link_request')
        )
          throw new BadRequest('An exact current Manager-approved task delegation is required.');
        const approver = d.approvedById ? await tx.get('users', d.approvedById) : undefined,
          requester = await tx.get('users', d.requestedById);
        if (!approver || !this.active(approver) || !manager(approver) || !requester || !this.active(requester) || !lead(requester))
          throw new BadRequest('Delegation authority is no longer current.');
      } else if (i.delegationId !== null) throw new BadRequest('Lead prepares directly without impersonating a delegation.');
      if (kind === 'collection') {
        if (this.owns(u, r)) throw new BadRequest('Use staff self-details for your own request.');
        return this.revise(
          tx,
          u,
          r,
          {
            ...p,
            collectedDetails: { upnLabel: label, evidenceRef: evidence, byId: u.id, at, delegationId: i.delegationId as string | null },
          },
          kind,
          writing,
        );
      }
      if (this.owns(u, r) || !guid(i.tenantId) || !guid(i.oid))
        throw new BadRequest('Use a different subject and valid immutable tenant/object identifiers.');
      const tenant = this.tenant(tx);
      if (!tenant) throw new BadRequest('Trusted tenant configuration is missing; keep the request pending setup.');
      if (String(i.tenantId).toLowerCase() !== tenant)
        throw new BadRequest('The proposed tenant does not match configured organization tenant.');
      const oid = String(i.oid).toLowerCase(),
        target = r.targetUserId ? await tx.get('users', r.targetUserId) : undefined;
      if (target?.entraOid && target.entraOid.toLowerCase() !== oid)
        throw new BadRequest('Existing identity relinking requires a separate verified recovery process.');
      if (
        (await tx.list('users', {})).some((x) => x.entraOid?.toLowerCase() === oid && x.id !== r.targetUserId) ||
        (await tx.list('hrItRequests', {})).some(
          (x) =>
            x.id !== r.id &&
            x.status !== 'cancelled' &&
            x.technical.oid === oid &&
            `${x.subject.kind}:${x.subject.id}` !== `${r.subject.kind}:${r.subject.id}`,
        )
      )
        throw new BadRequest('This identity requires administrative reconciliation.');
      return this.revise(
        tx,
        u,
        r,
        {
          ...p,
          technical: {
            tenantId: tenant,
            oid,
            upnLabel: label,
            evidenceRef: evidence,
            recordedById: u.id,
            delegationId: i.delegationId as string | null,
          },
        },
        kind,
        writing,
      );
    }
    if (kind === 'delegation_request') {
      exact(i, ['operationId', 'id', 'expectedVersion', 'delegateId', 'task', 'expiresAt', 'reason']);
      if (!lead(u) || !['collect_identity_details', 'prepare_link_request'].includes(String(i.task)))
        throw new BadRequest('Only Lead requests these bounded technical tasks.');
      const delegate = typeof i.delegateId === 'string' ? await tx.get('users', i.delegateId) : undefined;
      if (!delegate || !this.active(delegate) || !it(delegate) || delegate.itRole !== 'executive' || this.owns(delegate, r))
        throw new BadRequest('Choose a current IT Executive other than the subject.');
      const expiry = typeof i.expiresAt === 'string' ? Date.parse(i.expiresAt) : NaN;
      if (!Number.isFinite(expiry) || expiry <= Date.parse(at) || expiry > Date.parse(at) + 7 * 86400000)
        throw new BadRequest('Delegation expiry must be within seven days.');
      const row: HrItDelegation = {
        id: `delegation:${i.operationId}`,
        requestId: r.id,
        targetKey: `${r.subject.kind}:${r.subject.id}`,
        delegateId: delegate.id,
        task: i.task as HrItDelegation['task'],
        expiresAt: new Date(expiry).toISOString(),
        version: 1,
        status: 'requested',
        requestedById: u.id,
        requestedAt: at,
        approvedById: null,
        approvedAt: null,
        revokedById: null,
        revokedAt: null,
        reason: txt(i.reason, 'the delegation reason', 500, 3),
        note: '',
      };
      writing();
      await tx.insert('hrItDelegations', row);
      await this.revise(tx, u, r, payload(r), kind, writing);
      return { id: row.id, version: 1 };
    }
    if (kind === 'scope_review' || kind === 'hr_review') {
      exact(
        i,
        kind === 'scope_review'
          ? ['operationId', 'id', 'expectedVersion', 'approvalKind', 'decision', 'note']
          : ['operationId', 'id', 'expectedVersion', 'note'],
      );
      if (r.status !== 'submitted' || this.owns(u, r) || u.id === r.createdById)
        throw new BadRequest('A distinct authorized actor reviews the submitted exact scope.');
      const note = txt(i.note, 'the review comment', 500, 3);
      const approvalKind = kind === 'hr_review' ? 'hr_review' : i.approvalKind;
      if (
        !['cos', 'company_head', 'hr_review'].includes(String(approvalKind)) ||
        (kind === 'scope_review' &&
          (!['cos', 'company_head'].includes(String(approvalKind)) || !['approve', 'return'].includes(String(i.decision))))
      )
        throw new BadRequest('Choose the current review action.');
      const map =
        approvalKind === 'cos'
          ? null
          : this.mapped(maps, u, approvalKind === 'company_head' ? 'company_head' : 'hr_administrator', r.companyId);
      if (approvalKind === 'cos' ? !cos(u) : !map) throw new BadRequest('Current authoritative reviewer mapping is required.');
      const approvals = await this.approvals(tx, r, maps);
      if (
        (approvalKind === 'cos' && approvals.companyHead?.actorId === u.id) ||
        (approvalKind === 'company_head' && approvals.cos?.actorId === u.id)
      )
        throw new BadRequest('CoS and Company Head approvals must be two distinct people.');
      if (kind === 'hr_review' && !approvals.dual)
        throw new BadRequest('Two current distinct approvals are required before HR handoff review.');
      if ((await this.setup(tx, r, maps)).length || !r.technical.oid || r.technical.tenantId !== this.tenant(tx))
        throw new BadRequest('Authority setup and unverified technical intake must be present before reviewing scope.');
      const rows = (await tx.list('hrItApprovals', {})).filter((a) => a.requestId === r.id);
      const row: HrItApproval = {
        id: `approval:${i.operationId}`,
        requestId: r.id,
        version: r.version,
        hash: r.hash,
        kind: approvalKind as HrItApproval['kind'],
        actorId: u.id,
        at,
        decision: kind === 'hr_review' ? 'approve' : (i.decision as 'approve' | 'return'),
        note,
        sequence: Math.max(0, ...rows.map((a) => a.sequence)) + 1,
        mappingId: map?.id ?? null,
        mappingVersion: map?.version ?? null,
      };
      writing();
      await tx.insert('hrItApprovals', row);
      return { id: r.id, version: r.version };
    }
    throw new BadRequest('Unknown coordination action.');
  }
}

/** Shared decoded UI contract; capabilities are server-derived, never an authority source. */
export type HrItBoardView = Awaited<ReturnType<HrItIntakeService['board']>>;
