import { Select } from '../SearchSelect';
import { useEffect, useMemo, useReducer, useState } from 'react';
import { api } from '../api';
import { useApp } from '../App';
import { Chip, ErrorNotice, Loading, useLoad } from '../ui';
import { createHrSession, decodeHrBoard, effectiveDelegations, reviewFingerprint } from '../hr-it/client';
import { SopHelp } from '../sop/SopHelp';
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
        <header className="k-head">
          <div className="k-head-text">
            <h1>HR / IT coordination</h1>
          </div>
        </header>
        <ErrorNotice error={error} />
        <div className="ix-actions">
          <button className="btn" onClick={reload}>
            Retry my coordination records
          </button>
        </div>
      </div>
    );
  if (!data || data.userId !== owner) return <Loading what="HR/IT coordination for your account" />;
  const close = () => {
    setSelection(null);
    reload();
  };
  const selected = selection?.id ? data.requests.find((r) => r.id === selection.id) : undefined;
  const delegation = selection?.delegationId ? data.delegations.find((d) => d.id === selection.delegationId) : undefined;
  const live = data.requests.filter((r) => r.derivedState !== 'cancelled'),
    mine = data.requests.filter((r) => Object.values(r.can).some(Boolean)).length,
    approvals = data.requests.filter((r) => r.derivedState === 'awaiting_scope_approvals').length,
    directory = data.requests.filter((r) => r.derivedState === 'pending_directory_verification').length;
  return (
    <div className="page ix-page">
      <header className="k-head">
        <div className="k-head-text">
          <h1>HR / IT joining and leaving coordination</h1>
          <p className="k-head-sub">
            HR prepares the authoritative subject and one company scope. CoS and the mapped Company Head must approve the same version as
            two distinct people. A separately mapped HR Administrator reviews the handoff. IT Lead records technical information; executive
            delegation requires independent IT Manager approval.
          </p>
        </div>
        <div className="k-head-actions">
          <SopHelp id="it-hr-it-intake" />
          {!selection && data.capabilities.canCreate && (
            <button className="btn btn-primary" onClick={() => setSelection({ kind: 'request' })}>
              Prepare HR joining / leaving intake
            </button>
          )}
        </div>
      </header>
      <p className="notice" data-tone="warn">
        Intake and review only. No Microsoft account is verified, linked, activated or revoked here, and no Prima role/company grants are
        applied. Do not enter passwords, tokens or recovery codes. Offboarding coordination must not delay separately authorized urgent
        access closure.
      </p>
      {data.configuration === 'setup_required' && (
        <p role="status" className="notice" data-tone="warn">
          Protected storage needs administrative setup. No coordination writes are available.
        </p>
      )}
      {!data.trustedTenantId && (
        <p className="notice" data-tone="unknown">
          Microsoft for the group is not set up yet. Requests can be recorded and are checked once it is.
        </p>
      )}
      <HrRecovery key={owner} owner={owner} refreshToken={data} onReload={reload} />
      <div className="k-stats">
        <div className="k-stat">
          <span className="k-stat-top">
            <span className="k-stat-label">Open requests</span>
          </span>
          <span className="k-stat-value">{live.length}</span>
          <span className="k-stat-note">{data.requests.length - live.length} cancelled</span>
        </div>
        <div className="k-stat" data-tone={mine ? 'warn' : undefined}>
          <span className="k-stat-top">
            <span className="k-stat-label">Waiting for you</span>
          </span>
          <span className="k-stat-value">{mine}</span>
          <span className="k-stat-note">A step your role can take</span>
        </div>
        <div className="k-stat">
          <span className="k-stat-top">
            <span className="k-stat-label">Awaiting two approvals</span>
          </span>
          <span className="k-stat-value">{approvals}</span>
          <span className="k-stat-note">CoS and Company Head</span>
        </div>
        <div className="k-stat" data-tone={directory ? 'unknown' : undefined}>
          <span className="k-stat-top">
            <span className="k-stat-label">Pending directory verification</span>
          </span>
          <span className="k-stat-value">{directory}</span>
          <span className="k-stat-note">Not linked or applied</span>
        </div>
      </div>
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
      <section className="k-card">
        <div className="k-card-head">
          <div className="k-card-title">
            <h2>Coordination requests</h2>
            <p>{data.requests.length} visible to your account</p>
          </div>
        </div>
        <div className="k-card-body k-flush">
          {!data.requests.length && (
            <p className="empty">
              No coordination requests are visible to your current account. This does not grant access to other staff records.
            </p>
          )}
          <ul className="ix-rows">
            {data.requests.map((r) => (
              <li key={r.id}>
                <article className="ix-buy" aria-label={r.subjectLabel}>
                  <div className="ix-buy-head">
                    <div className="ix-buy-title">
                      <h3>
                        {r.subjectLabel} · {r.workflow === 'onboard' ? 'Joining / onboarding' : 'Leaving / offboarding'}
                      </h3>
                      <p className="ix-meta">
                        Company: {r.companyLabel ?? data.companies.find((c) => c.id === r.companyId)?.name ?? r.companyId} · proposed role:{' '}
                        {roleLabels[r.proposedRole]} · effective date: {r.startOn}
                      </p>
                    </div>
                    <Chip tone={r.derivedState === 'cancelled' ? 'unknown' : 'info'}>{states[r.derivedState]}</Chip>
                  </div>
                  {r.derivedState !== 'cancelled' && (
                    <ol className="k-steps ix-steps">
                      {(
                        [
                          ['CoS approval', r.approvals.cos ? 'done' : 'now', r.approvals.cos ? 'Recorded' : 'Pending'],
                          [
                            'Company Head approval',
                            r.approvals.companyHead ? 'done' : 'now',
                            r.approvals.companyHead ? 'Recorded' : 'Pending',
                          ],
                          [
                            'HR handoff review',
                            r.approvals.hrReview ? 'done' : r.approvals.dual ? 'now' : 'todo',
                            r.approvals.hrReview ? 'Recorded' : 'Pending',
                          ],
                          [
                            'Directory verification',
                            r.derivedState === 'pending_directory_verification' ? 'now' : 'todo',
                            'Not linked or applied here',
                          ],
                        ] as [string, string, string][]
                      ).map(([label, st, note], i) => (
                        <li key={label} className="k-step" data-state={st}>
                          <span className="k-step-dot" aria-hidden="true">
                            {st === 'done' ? '✓' : i + 1}
                          </span>
                          <span className="k-step-text">
                            <span className="k-step-label">{label}</span>
                            <span className="k-step-note">{note}</span>
                          </span>
                        </li>
                      ))}
                    </ol>
                  )}
                  <p>{r.reason}</p>
                  <p className="ix-meta">
                    Current-version approvals: CoS {r.approvals.cos ? 'recorded' : 'pending'} · Company Head{' '}
                    {r.approvals.companyHead ? 'recorded' : 'pending'} · two distinct approvals{' '}
                    {r.approvals.dual ? 'present' : 'not present'} · HR handoff review {r.approvals.hrReview ? 'recorded' : 'pending'}.
                  </p>
                  <p className="ix-meta">
                    Authoritative subject: {r.subject.kind} / {r.subject.id}. Scope version {r.version}; hash {r.hash}. Subject and company
                    cannot be changed within this request.
                  </p>
                  {r.setupProblems.length > 0 && (
                    <p className="notice" data-tone="unknown">
                      Setup/reconciliation needed: {r.setupProblems.join(', ')}. No local override is offered.
                    </p>
                  )}
                  <details className="ix-details">
                    <summary>Review unverified technical details and comments</summary>
                    <div className="ix-stack">
                      <p>
                        Tenant: {r.technical.tenantId ?? 'Not recorded'} · Object ID: {r.technical.oid ?? 'Not recorded'} · sign-in label:{' '}
                        {r.technical.upnLabel || 'Not recorded'}
                      </p>
                      <p>
                        Technical evidence: {r.technical.evidenceRef || 'Not recorded'}. These are unverified submitted details, not proof
                        of account ownership.
                      </p>
                      {r.selfDetails && (
                        <p>
                          Staff-supplied label: {r.selfDetails.upnLabel} · evidence: {r.selfDetails.evidenceRef} (unverified).
                        </p>
                      )}
                      {r.collectedDetails && (
                        <p>
                          Collected label: {r.collectedDetails.upnLabel} · evidence: {r.collectedDetails.evidenceRef} (unverified, no
                          tenant/object preparation authority).
                        </p>
                      )}
                      {r.reviews.map((a) => (
                        <p key={a.id}>
                          Version {a.version} · {a.kind} · {a.decision} · {a.actorId} · {a.at}: {a.note}
                        </p>
                      ))}
                    </div>
                  </details>
                  {!selection && (
                    <div className="ix-actions">
                      {r.can.edit && (
                        <button className="btn btn-sm" onClick={() => setSelection({ kind: 'edit', id: r.id })}>
                          Edit HR proposed scope
                        </button>
                      )}
                      {r.can.submit && (
                        <button className="btn btn-sm btn-primary" onClick={() => setSelection({ kind: 'submit', id: r.id })}>
                          Submit exact scope for review
                        </button>
                      )}
                      {r.can.selfDetails && (
                        <button className="btn btn-sm btn-primary" onClick={() => setSelection({ kind: 'self_details', id: r.id })}>
                          Provide my sign-in label
                        </button>
                      )}
                      {r.can.collectDetails && (
                        <button className="btn btn-sm" onClick={() => setSelection({ kind: 'collection', id: r.id })}>
                          Collect unverified sign-in details
                        </button>
                      )}
                      {r.can.technical && (
                        <button className="btn btn-sm" onClick={() => setSelection({ kind: 'technical', id: r.id })}>
                          Prepare unverified tenant / object details
                        </button>
                      )}
                      {r.can.requestDelegation && (
                        <button className="btn btn-sm" onClick={() => setSelection({ kind: 'delegation_request', id: r.id })}>
                          Request scoped executive delegation
                        </button>
                      )}
                      {r.can.approveCos && (
                        <button
                          className="btn btn-sm btn-primary"
                          onClick={() => setSelection({ kind: 'scope_review', id: r.id, approvalKind: 'cos' })}
                        >
                          CoS review exact scope
                        </button>
                      )}
                      {r.can.approveHead && (
                        <button
                          className="btn btn-sm btn-primary"
                          onClick={() => setSelection({ kind: 'scope_review', id: r.id, approvalKind: 'company_head' })}
                        >
                          Company Head review exact scope
                        </button>
                      )}
                      {r.can.reviewHandoff && (
                        <button className="btn btn-sm btn-primary" onClick={() => setSelection({ kind: 'hr_review', id: r.id })}>
                          Review HR handoff, no activation
                        </button>
                      )}
                      {r.can.cancel && (
                        <button data-no-confirm="" className="btn btn-sm" onClick={() => setSelection({ kind: 'cancel', id: r.id })}>
                          Cancel coordination request
                        </button>
                      )}
                    </div>
                  )}
                </article>
              </li>
            ))}
          </ul>
        </div>
      </section>
      {data.delegations.length > 0 && (
        <section className="k-card">
          <div className="k-card-head">
            <div className="k-card-title">
              <h2>Bounded technical delegations</h2>
              <p>{data.delegations.length} recorded</p>
            </div>
          </div>
          <div className="k-card-body k-flush">
            <ul className="ix-rows">
              {data.delegations.map((d) => (
                <li key={d.id}>
                  <article className="ix-buy">
                    <div className="ix-buy-head">
                      <div className="ix-buy-title">
                        <h3>{data.executives.find((e) => e.id === d.delegateId)?.name ?? d.delegateId}</h3>
                        <p className="ix-meta">
                          {d.task === 'collect_identity_details' ? 'Collect identity labels only' : 'Prepare tenant/object proposal'} ·
                          request {d.requestId}
                        </p>
                      </div>
                      <Chip tone={d.authorityCurrent ? 'ok' : 'unknown'}>{d.status}</Chip>
                    </div>
                    <p className="ix-meta">
                      Recorded status: {d.status} · authority currently {d.authorityCurrent ? 'current' : 'not current'} · expires{' '}
                      {d.expiresAt} · version {d.version}. Expiry/revocation and the exact task are rechecked before any save.
                    </p>
                    <p>
                      {d.reason} {d.note}
                    </p>
                    {!selection && (d.canApprove || d.canRevoke) && (
                      <div className="ix-actions">
                        {d.canApprove && (
                          <button
                            className="btn btn-sm btn-primary"
                            onClick={() =>
                              setSelection({ kind: 'delegation_decision', id: d.requestId, delegationId: d.id, decision: 'approve' })
                            }
                          >
                            Manager approve this bounded task
                          </button>
                        )}
                        {d.canRevoke && (
                          <button
                            className="btn btn-sm"
                            onClick={() =>
                              setSelection({ kind: 'delegation_decision', id: d.requestId, delegationId: d.id, decision: 'revoke' })
                            }
                          >
                            Manager revoke this task
                          </button>
                        )}
                      </div>
                    )}
                  </article>
                </li>
              ))}
            </ul>
          </div>
        </section>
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
    <section className="ix-callout" aria-label="HR/IT operation recovery">
      <p role="status">{s.message}</p>
      {s.pending && <p>Pending operation {s.pending.requestId}. This identifier contains no staff details.</p>}
      <div className="ix-actions">
        {s.phase === 'uncertain' && (
          <>
            <button className="btn btn-primary" disabled={!s.pending} onClick={() => void session.recover()}>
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
      </div>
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
      <section className="ix-callout" data-tone="crit">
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
        <Select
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
        </Select>
      </label>
      {field('Effective joining / leaving date', 'startOn', 'date')}
      {field('Coordination reason', 'reason')}
    </>
  );
  return (
    <section className="k-card ix-editor" aria-label="Staged HR IT editor">
      <div className="k-card-head">
        <div className="k-card-title">
          <h2>Review staged {kind.replaceAll('_', ' ')} operation</h2>
          <p>No identity binding, activation, access grant or revocation will occur.</p>
        </div>
      </div>
      <div className="k-card-body ix-stack">
        {request && (
          <p className="ix-meta">
            Exact target: {request.subjectLabel} · company {request.companyLabel ?? request.companyId} ({request.companyId}) ·{' '}
            {roleLabels[request.proposedRole]} · scope version {request.version} · hash {request.hash}.
          </p>
        )}
        {stale && (
          <p role="alert" className="notice" data-tone="crit">
            The scope, authority, delegation or lookup changed. This draft cannot silently adopt a new version. Reload and review again.
          </p>
        )}
        {stale && state.phase === 'editing' && (
          <button className="btn" onClick={onClose}>
            Discard draft and reload current scope
          </button>
        )}
        {state.message && <p role="status">{state.message}</p>}
        {validation && (
          <p role="alert" className="notice" data-tone="crit">
            {validation}
          </p>
        )}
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
            <fieldset disabled={blocked} className="ix-form">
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
                    <Select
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
                    </Select>
                  </label>
                  <label className="field">
                    Existing authoritative staff / HR person
                    <Select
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
                    </Select>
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
                      <Select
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
                      </Select>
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
                    Reviewing as {selection.approvalKind === 'cos' ? 'CoS' : 'mapped Company Head'}. The two approvals must be distinct
                    people and match this exact scope/version.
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
                    Mapped HR Administrator handoff review only, after both current approvals. Actual directory verification and
                    role/company application remain pending.
                  </p>
                  {field('HR handoff review comment', 'note')}
                </>
              )}
              {kind === 'delegation_request' && (
                <>
                  <label className="field">
                    Authorized IT executive
                    <Select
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
                    </Select>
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
              <label className="ix-check">
                <input type="checkbox" required checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />I reviewed this exact
                staged operation and understand it does not apply access.
              </label>
              <div className="ix-form-foot">
                <button type="submit" className="btn btn-primary" disabled={!confirmed || (kind === 'technical' && !board.trustedTenantId)}>
                  Save staged operation
                </button>
                <button data-no-confirm type="button" className="btn" onClick={onClose}>
                  Cancel draft
                </button>
              </div>
            </fieldset>
            {blocked && (
              <p className="ix-meta">
                A submitted operation remains recoverable if you leave. Do not clear storage or create a different attempt to bypass an
                uncertain result.
              </p>
            )}
          </form>
        )}
      </div>
    </section>
  );
}
