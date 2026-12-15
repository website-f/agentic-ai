import { useEffect, useMemo, useReducer, useState } from 'react';
import { api } from '../api';
import { useApp } from '../App';
import { Chip, ErrorNotice, Loading, useLoad } from '../ui';
import { createHrSession, decodeHrBoard, effectiveDelegations, reviewFingerprint } from '../hr-it/client';
import { roleLabels, type HrBoard, type HrKind, type HrRequest, type HrDelegation } from '../hr-it/contract';
const states = {
  draft: 'Draft coordination request',
  pending_setup: 'Pending trusted setup / authority mapping',
  pending_technical_details: 'Pending unverified technical details',
  awaiting_scope_approvals: 'Awaiting two exact-scope approvals',
  awaiting_hr_review: 'Awaiting mapped HR Administrator review',
  pending_directory_verification: 'Pending directory verification, not linked or applied',
  cancelled: 'Cancelled coordination request',
};
type Selection = {
  kind: HrKind;
  id?: string;
  delegationId?: string;
  approvalKind?: 'cos' | 'company_head';
  decision?: 'approve' | 'revoke';
};
export function HrItIntake() {
  const { me } = useApp();
  const owner = me.user.id;
  const [selection, setSelection] = useState<Selection | null>(null);
  const { data, error, reload } = useLoad(async () => decodeHrBoard(await api.hrItAct(owner, 'hrItBoard', {}), owner), [owner]);
  if (error)
    return (
      <div className="page">
        <h1>HR / IT coordination</h1>
        <ErrorNotice error={error} />
        <button className="btn" onClick={reload}>
          Retry my coordination records
        </button>
      </div>
    );
  if (!data || data.userId !== owner) return <Loading what="HR/IT coordination for your account" />;
  const close = () => {
    setSelection(null);
    reload();
  };
  const selected = selection?.id ? data.requests.find((r) => r.id === selection.id) : undefined;
  const delegation = selection?.delegationId ? data.delegations.find((d) => d.id === selection.delegationId) : undefined;
  return (
    <div className="page">
      <h1>HR / IT joining and leaving coordination</h1>
      <p className="notice" data-tone="warn">
        Intake and review only. No Microsoft account is verified, linked, activated or revoked here, and no Prima role/company grants are
        applied. Do not enter passwords, tokens or recovery codes. Offboarding coordination must not delay separately authorized urgent
        access closure.
      </p>
      <p className="small">
        HR prepares the authoritative subject and one company scope. CoS and the mapped Company Head must approve the same version as two
        distinct people. A separately mapped HR Administrator reviews the handoff. IT Lead records technical information; executive
        delegation requires independent IT Manager approval.
      </p>
      {data.configuration === 'setup_required' && (
        <p role="status">Protected storage needs administrative setup. No coordination writes are available.</p>
      )}
      {!data.trustedTenantId && (
        <p className="notice" data-tone="unknown">
          Microsoft for the group is not set up yet. Requests can be recorded and are checked once it is.
        </p>
      )}
      <HrRecovery key={owner} owner={owner} refreshToken={data} onReload={reload} />
      {!selection && data.capabilities.canCreate && (
        <button className="btn btn-primary" onClick={() => setSelection({ kind: 'request' })}>
          Prepare HR joining / leaving intake
        </button>
      )}
      {!data.requests.length && (
        <p>No coordination requests are visible to your current account. This does not grant access to other staff records.</p>
      )}
      {data.requests.map((r) => (
        <article className="panel" key={r.id}>
          <h3>
            {r.subjectLabel} · {r.workflow === 'onboard' ? 'Joining / onboarding' : 'Leaving / offboarding'}
          </h3>
          <p>
            <Chip tone={r.derivedState === 'cancelled' ? 'unknown' : 'info'}>{states[r.derivedState]}</Chip>
          </p>
          <p>
            Company: {r.companyLabel ?? data.companies.find((c) => c.id === r.companyId)?.name ?? r.companyId} · proposed role:{' '}
            {roleLabels[r.proposedRole]} · effective date: {r.startOn}
          </p>
          <p>{r.reason}</p>
          <p className="small">
            Authoritative subject: {r.subject.kind} / {r.subject.id}. Scope version {r.version}; hash {r.hash}. Subject and company cannot
            be changed within this request.
          </p>
          <p>
            Current-version approvals: CoS {r.approvals.cos ? 'recorded' : 'pending'} · Company Head{' '}
            {r.approvals.companyHead ? 'recorded' : 'pending'} · two distinct approvals {r.approvals.dual ? 'present' : 'not present'} · HR
            handoff review {r.approvals.hrReview ? 'recorded' : 'pending'}.
          </p>
          {r.setupProblems.length > 0 && (
            <p className="notice" data-tone="unknown">
              Setup/reconciliation needed: {r.setupProblems.join(', ')}. No local override is offered.
            </p>
          )}
          <details>
            <summary>Review unverified technical details and comments</summary>
            <p>
              Tenant: {r.technical.tenantId ?? 'Not recorded'} · Object ID: {r.technical.oid ?? 'Not recorded'} · sign-in label:{' '}
              {r.technical.upnLabel || 'Not recorded'}
            </p>
            <p>
              Technical evidence: {r.technical.evidenceRef || 'Not recorded'}. These are unverified submitted details, not proof of account
              ownership.
            </p>
            {r.selfDetails && (
              <p>
                Staff-supplied label: {r.selfDetails.upnLabel} · evidence: {r.selfDetails.evidenceRef} (unverified).
              </p>
            )}
            {r.collectedDetails && (
              <p>
                Collected label: {r.collectedDetails.upnLabel} · evidence: {r.collectedDetails.evidenceRef} (unverified, no tenant/object
                preparation authority).
              </p>
            )}
            {r.reviews.map((a) => (
              <p key={a.id}>
                Version {a.version} · {a.kind} · {a.decision} · {a.actorId} · {a.at}: {a.note}
              </p>
            ))}
          </details>
          {!selection && (
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              {r.can.edit && (
                <button className="btn" onClick={() => setSelection({ kind: 'edit', id: r.id })}>
                  Edit HR proposed scope
                </button>
              )}
              {r.can.submit && (
                <button className="btn" onClick={() => setSelection({ kind: 'submit', id: r.id })}>
                  Submit exact scope for review
                </button>
              )}
              {r.can.selfDetails && (
                <button className="btn" onClick={() => setSelection({ kind: 'self_details', id: r.id })}>
                  Provide my sign-in label
                </button>
              )}
              {r.can.collectDetails && (
                <button className="btn" onClick={() => setSelection({ kind: 'collection', id: r.id })}>
                  Collect unverified sign-in details
                </button>
              )}
              {r.can.technical && (
                <button className="btn" onClick={() => setSelection({ kind: 'technical', id: r.id })}>
                  Prepare unverified tenant / object details
                </button>
              )}
              {r.can.requestDelegation && (
                <button className="btn" onClick={() => setSelection({ kind: 'delegation_request', id: r.id })}>
                  Request scoped executive delegation
                </button>
              )}
              {r.can.approveCos && (
                <button className="btn" onClick={() => setSelection({ kind: 'scope_review', id: r.id, approvalKind: 'cos' })}>
                  CoS review exact scope
                </button>
              )}
              {r.can.approveHead && (
                <button className="btn" onClick={() => setSelection({ kind: 'scope_review', id: r.id, approvalKind: 'company_head' })}>
                  Company Head review exact scope
                </button>
              )}
              {r.can.reviewHandoff && (
                <button className="btn" onClick={() => setSelection({ kind: 'hr_review', id: r.id })}>
                  Review HR handoff, no activation
                </button>
              )}
              {r.can.cancel && (
                <button data-no-confirm="" className="btn" onClick={() => setSelection({ kind: 'cancel', id: r.id })}>
                  Cancel coordination request
                </button>
              )}
            </div>
          )}
        </article>
      ))}
      {data.delegations.length > 0 && (
        <section className="panel">
          <h3>Bounded technical delegations</h3>
          {data.delegations.map((d) => (
            <article className="card" key={d.id}>
              <p>
                {data.executives.find((e) => e.id === d.delegateId)?.name ?? d.delegateId} ·{' '}
                {d.task === 'collect_identity_details' ? 'Collect identity labels only' : 'Prepare tenant/object proposal'} · request{' '}
                {d.requestId}
              </p>
              <p>
                Recorded status: {d.status} · authority currently {d.authorityCurrent ? 'current' : 'not current'} · expires {d.expiresAt} ·
                version {d.version}. Expiry/revocation and the exact task are rechecked before any save.
              </p>
              <p>
                {d.reason} {d.note}
              </p>
              {!selection && (
                <div className="row">
                  {d.canApprove && (
                    <button
                      className="btn"
                      onClick={() =>
                        setSelection({ kind: 'delegation_decision', id: d.requestId, delegationId: d.id, decision: 'approve' })
                      }
                    >
                      Manager approve this bounded task
                    </button>
                  )}
                  {d.canRevoke && (
                    <button
                      className="btn"
                      onClick={() => setSelection({ kind: 'delegation_decision', id: d.requestId, delegationId: d.id, decision: 'revoke' })}
                    >
                      Manager revoke this task
                    </button>
                  )}
                </div>
              )}
            </article>
          ))}
        </section>
      )}
      {selection && data.configuration === 'ready' && (
        <HrEditor
          key={`${owner}:${selection.kind}:${selection.id ?? ''}:${selection.delegationId ?? ''}`}
          board={data}
          selection={selection}
          request={selected}
          delegation={delegation}
          onClose={close}
        />
      )}
    </div>
  );
}
export function HrRecovery({ owner, onReload, refreshToken }: { owner: string; onReload: () => void; refreshToken?: unknown }) {
  const [, render] = useReducer((x) => x + 1, 0);
  const session = useMemo(
    () =>
      createHrSession(
        owner,
        (a, i) => api.hrItAct(owner, a, i),
        () => render(),
      ),
    [owner],
  );
  useEffect(() => {
    session.start();
    return () => session.dispose();
  }, [session, refreshToken]);
  const s = session.snapshot();
  if (s.phase === 'editing' && !s.message) return null;
  return (
    <section className="card" aria-label="HR/IT operation recovery">
      <p role="status">{s.message}</p>
      {s.pending && <p>Pending operation {s.pending.requestId}. This identifier contains no staff details.</p>}
      {s.phase === 'uncertain' && (
        <>
          <button className="btn" disabled={!s.pending} onClick={() => void session.recover()}>
            Check coordination receipt
          </button>
          <button className="btn" disabled={!s.pending} onClick={() => void session.cancelPending()}>
            Resolve or safely close unresolved operation
          </button>
        </>
      )}
      {!s.pending && (
        <button className="btn" onClick={onReload}>
          Reload current coordination records
        </button>
      )}
    </section>
  );
}
const permitted = (b: HrBoard, s: Selection, r?: HrRequest, d?: HrDelegation) =>
  s.kind === 'request'
    ? b.capabilities.canCreate
    : s.kind === 'delegation_decision'
      ? (s.decision === 'approve' ? d?.canApprove : d?.canRevoke) === true
      : !!r &&
        (
          {
            edit: r.can.edit,
            submit: r.can.submit,
            cancel: r.can.cancel,
            technical: r.can.technical,
            collection: r.can.collectDetails,
            self_details: r.can.selfDetails,
            scope_review: s.approvalKind === 'cos' ? r.can.approveCos : r.can.approveHead,
            hr_review: r.can.reviewHandoff,
            delegation_request: r.can.requestDelegation,
          } as Partial<Record<HrKind, boolean>>
        )[s.kind] === true;
export function HrEditor({
  board: liveBoard,
  selection,
  request: liveRequest,
  delegation: liveDelegation,
  onClose,
}: {
  board: HrBoard;
  selection: Selection;
  request?: HrRequest;
  delegation?: HrDelegation;
  onClose: () => void;
}) {
  const [admitted] = useState(() => ({
    board: liveBoard,
    request: liveRequest,
    delegation: liveDelegation,
    fingerprint: reviewFingerprint(liveBoard, liveRequest, liveDelegation),
  }));
  const { board, request, delegation } = admitted;
  const stale =
    admitted.fingerprint !== reviewFingerprint(liveBoard, liveRequest, liveDelegation) ||
    !permitted(liveBoard, selection, liveRequest, liveDelegation);
  const [form, setForm] = useState<Record<string, string>>({
    workflow: 'onboard',
    proposedRole: request?.proposedRole ?? '',
    startOn: request?.startOn ?? '',
    reason: request?.reason ?? '',
    decision: '',
    task: 'collect_identity_details',
  });
  const [confirmed, setConfirmed] = useState(false);
  const [validation, setValidation] = useState('');
  const [, render] = useReducer((x) => x + 1, 0);
  const put = (key: string, value: string) => {
    setConfirmed(false);
    setForm((v) => ({ ...v, [key]: value }));
  };
  const session = useMemo(
    () =>
      createHrSession(
        board.userId,
        (a, i) => api.hrItAct(board.userId, a, i),
        () => render(),
      ),
    [board.userId],
  );
  useEffect(() => {
    session.start();
    return () => session.dispose();
  }, [session]);
  const state = session.snapshot(),
    blocked = stale || state.phase !== 'editing';
  const kind = selection.kind;
  if (!permitted(liveBoard, selection, liveRequest, liveDelegation))
    return (
      <section className="panel">
        <p role="alert">This operation is no longer available to your current authority. Its previous details are hidden.</p>
        <button className="btn" onClick={onClose}>
          Reload records and any pending recovery
        </button>
      </section>
    );
  const choices = request
    ? effectiveDelegations(board, request).filter(
        (d) => d.task === (kind === 'collection' ? 'collect_identity_details' : 'prepare_link_request'),
      )
    : [];
  const field = (label: string, key: string, type = 'text', required = true) => (
    <label className="field">
      {label}
      <input required={required} type={type} value={form[key] ?? ''} maxLength={500} onChange={(e) => put(key, e.target.value)} />
    </label>
  );
  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (blocked) return;
    setValidation('');
    try {
      if (!confirmed) throw Error('Review and confirm this exact staged operation.');
      let p: Record<string, unknown> = { id: request?.id, expectedVersion: request?.version };
      if (kind === 'request') {
        const subject = board.subjects.find((x) => `${x.kind}|${x.id}` === form.subject && x.companyId === form.companyId);
        if (!subject) throw Error('Choose an authoritative subject within the selected company.');
        p = {
          workflow: form.workflow,
          subject: { kind: subject.kind, id: subject.id },
          companyId: form.companyId,
          proposedRole: form.proposedRole,
          startOn: form.startOn,
          reason: form.reason,
        };
      } else if (!request) throw Error('Request is no longer available.');
      else if (kind === 'edit') p = { ...p, proposedRole: form.proposedRole, startOn: form.startOn, reason: form.reason };
      else if (kind === 'cancel') p = { ...p, reason: form.reason };
      else if (kind === 'technical' || kind === 'collection') {
        let delegationId: string | null = null;
        if (!board.capabilities.isLead) {
          const d = effectiveDelegations(liveBoard, liveRequest!).find(
            (x) => x.id === form.delegationId && x.task === (kind === 'collection' ? 'collect_identity_details' : 'prepare_link_request'),
          );
          if (!d) throw Error('A current approved delegation for this exact task is required.');
          delegationId = d.id;
        }
        p = { ...p, upnLabel: form.upnLabel, evidenceRef: form.evidenceRef, delegationId };
        if (kind === 'technical') {
          if (!board.trustedTenantId) throw Error('Trusted tenant setup is required.');
          p = { ...p, tenantId: board.trustedTenantId, oid: form.oid };
        }
      } else if (kind === 'self_details') p = { ...p, upnLabel: form.upnLabel, evidenceRef: form.evidenceRef };
      else if (kind === 'scope_review') p = { ...p, approvalKind: selection.approvalKind, decision: form.decision, note: form.note };
      else if (kind === 'hr_review') p = { ...p, note: form.note };
      else if (kind === 'delegation_request') {
        if (!board.executives.some((x) => x.id === form.delegateId)) throw Error('Choose an authorized executive.');
        const expiry = new Date(form.expiresAt);
        if (!Number.isFinite(expiry.getTime())) throw Error('Enter a real delegation expiry.');
        p = { ...p, delegateId: form.delegateId, task: form.task, expiresAt: expiry.toISOString(), reason: form.reason };
      } else if (kind === 'delegation_decision') {
        if (!delegation) throw Error('Delegation is no longer available.');
        p = { delegationId: delegation.id, expectedVersion: delegation.version, decision: selection.decision, note: form.note };
      }
      void session.save(kind, p);
    } catch (e) {
      setValidation(e instanceof Error ? e.message : 'Review the staged operation.');
    }
  }
  const scopeFields = (
    <>
      <label className="field">
        Proposed ordinary role
        <select
          aria-label="Proposed ordinary role"
          required
          value={form.proposedRole}
          onChange={(e) => put('proposedRole', e.target.value)}
        >
          <option value="">Choose the exact ordinary role</option>
          {Object.entries(roleLabels).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {field('Effective joining / leaving date', 'startOn', 'date')}
      {field('Coordination reason', 'reason')}
    </>
  );
  return (
    <section className="panel" aria-label="Staged HR IT editor">
      <h3>Review staged {kind.replaceAll('_', ' ')} operation</h3>
      <p>No identity binding, activation, access grant or revocation will occur.</p>
      {request && (
        <p>
          Exact target: {request.subjectLabel} · company {request.companyLabel ?? request.companyId} ({request.companyId}) ·{' '}
          {roleLabels[request.proposedRole]} · scope version {request.version} · hash {request.hash}.
        </p>
      )}
      {stale && (
        <p role="alert">
          The scope, authority, delegation or lookup changed. This draft cannot silently adopt a new version. Reload and review again.
        </p>
      )}
      {stale && state.phase === 'editing' && (
        <button className="btn" onClick={onClose}>
          Discard draft and reload current scope
        </button>
      )}
      {state.message && <p role="status">{state.message}</p>}
      {validation && <p role="alert">{validation}</p>}
      {state.phase === 'uncertain' && (
        <>
          <button className="btn" disabled={!state.pending} onClick={() => void session.recover()}>
            Check coordination receipt
          </button>
          <button className="btn" disabled={!state.pending} onClick={() => void session.cancelPending()}>
            Resolve or safely close unresolved operation
          </button>
        </>
      )}
      {state.phase === 'done' ? (
        <>
          <p>Staged record saved only. Reload before the next step; all later verification and actual access work remain separate.</p>
          <button className="btn" onClick={onClose}>
            Back to coordination records
          </button>
        </>
      ) : (
        <form onSubmit={submit}>
          <fieldset disabled={blocked} style={{ border: 0, padding: 0 }}>
            {kind === 'request' && (
              <>
                <label className="field">
                  Workflow
                  <select aria-label="Workflow" value={form.workflow} onChange={(e) => put('workflow', e.target.value)}>
                    <option value="onboard">Joining / onboarding</option>
                    <option value="offboard">Leaving / offboarding</option>
                  </select>
                </label>
                <label className="field">
                  Company scope
                  <select
                    aria-label="Company scope"
                    required
                    value={form.companyId ?? ''}
                    onChange={(e) => {
                      put('companyId', e.target.value);
                      put('subject', '');
                    }}
                  >
                    <option value="">Choose a company you work for</option>
                    {board.companies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Existing authoritative staff / HR person
                  <select
                    aria-label="Existing authoritative staff / HR person"
                    required
                    value={form.subject ?? ''}
                    onChange={(e) => put('subject', e.target.value)}
                  >
                    <option value="">Choose existing record, not a typed name</option>
                    {board.subjects
                      .filter((x) => x.companyId === form.companyId)
                      .map((x) => (
                        <option key={`${x.kind}|${x.id}`} value={`${x.kind}|${x.id}`}>
                          {x.name} ({x.kind})
                        </option>
                      ))}
                  </select>
                </label>
                {scopeFields}
              </>
            )}
            {kind === 'edit' && (
              <>
                <p>Subject and company stay immutable. Changes invalidate previous scope/HR reviews.</p>
                {scopeFields}
              </>
            )}
            {kind === 'cancel' && field('Cancellation reason', 'reason')}
            {['technical', 'collection', 'self_details'].includes(kind) && (
              <>
                {field('Microsoft sign-in label (unverified)', 'upnLabel', 'email')}
                {field('Evidence reference, not a password or token', 'evidenceRef')}
                {kind === 'technical' && (
                  <>
                    <p>Configured tenant: {board.trustedTenantId ?? 'Missing trusted tenant setup'}</p>
                    {field('Proposed immutable Microsoft object ID (unverified)', 'oid')}
                  </>
                )}
                {(kind === 'technical' || kind === 'collection') && !board.capabilities.isLead && (
                  <label className="field">
                    Current Manager-approved exact task
                    <select
                      aria-label="Current Manager-approved exact task"
                      required
                      value={form.delegationId ?? ''}
                      onChange={(e) => put('delegationId', e.target.value)}
                    >
                      <option value="">Choose current task delegation</option>
                      {choices.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.task} · expires {d.expiresAt}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <p>
                  Labels and submitted object IDs are not directory verification. Collection-only delegation cannot prepare tenant/object
                  details.
                </p>
              </>
            )}
            {kind === 'scope_review' && (
              <>
                <p>
                  Reviewing as {selection.approvalKind === 'cos' ? 'CoS' : 'mapped Company Head'}. The two approvals must be distinct people
                  and match this exact scope/version.
                </p>
                <label className="field">
                  Scope decision
                  <select aria-label="Scope decision" required value={form.decision} onChange={(e) => put('decision', e.target.value)}>
                    <option value="">Choose approve or return</option>
                    <option value="approve">Approve exact proposed scope only</option>
                    <option value="return">Return with comment</option>
                  </select>
                </label>
                {field('Review comment', 'note')}
              </>
            )}
            {kind === 'hr_review' && (
              <>
                <p>
                  Mapped HR Administrator handoff review only, after both current approvals. Actual directory verification and role/company
                  application remain pending.
                </p>
                {field('HR handoff review comment', 'note')}
              </>
            )}
            {kind === 'delegation_request' && (
              <>
                <label className="field">
                  Authorized IT executive
                  <select
                    aria-label="Authorized IT executive"
                    required
                    value={form.delegateId ?? ''}
                    onChange={(e) => put('delegateId', e.target.value)}
                  >
                    <option value="">Choose an executive</option>
                    {board.executives.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Exact bounded task
                  <select aria-label="Exact bounded task" value={form.task} onChange={(e) => put('task', e.target.value)}>
                    <option value="collect_identity_details">Collect identity label/evidence only</option>
                    <option value="prepare_link_request">Prepare unverified tenant/object proposal</option>
                  </select>
                </label>
                {field('Expiry (your device local time; at most seven days)', 'expiresAt', 'datetime-local')}
                {field('Delegation reason', 'reason')}
                <p>
                  Requesting delegation is not approval. Manager approval is required; no scope approvals or account binding can be
                  delegated here.
                </p>
              </>
            )}
            {kind === 'delegation_decision' && (
              <>
                <p>
                  Manager {selection.decision} · task {delegation?.task} · executive {delegation?.delegateId} · expiry{' '}
                  {delegation?.expiresAt} · delegation version {delegation?.version}.
                </p>
                {field('Manager delegation review comment', 'note')}
              </>
            )}
            <label className="field">
              <input type="checkbox" required checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />I reviewed this exact
              staged operation and understand it does not apply access.
            </label>
            <div className="row">
              <button type="submit" className="btn btn-primary" disabled={!confirmed || (kind === 'technical' && !board.trustedTenantId)}>
                Save staged operation
              </button>
              <button data-no-confirm type="button" className="btn" onClick={onClose}>
                Cancel draft
              </button>
            </div>
          </fieldset>
          {blocked && (
            <p>
              A submitted operation remains recoverable if you leave. Do not clear storage or create a different attempt to bypass an
              uncertain result.
            </p>
          )}
        </form>
      )}
    </section>
  );
}
