import { useRef, useState } from 'react';
import { ErrorNotice, useAction } from '../ui';
export interface WebsiteTicketPolicy {
  canConfirm: boolean;
  canReturn: boolean;
  canAssign: boolean;
  canReopen: boolean;
  expectedResolutionVersion: number;
  checkerKind: 'requester' | 'it_manager' | 'it_lead';
  legacyResolution: boolean;
}
/** An explicit comment is bound to the displayed resolution version, never silently rebased. */
export function WebTicketReview({
  policy,
  submit,
  confirmedAt,
  linkedClosed = false,
}: {
  policy: WebsiteTicketPolicy;
  confirmedAt?: string | null;
  linkedClosed?: boolean;
  submit: (action: 'confirm' | 'return' | 'reopen', note: string, version: number) => Promise<unknown>;
}) {
  const act = useAction(),
    [note, setNote] = useState(''),
    [version, setVersion] = useState(policy.expectedResolutionVersion);
  const lock = useRef(false);
  const policyValid =
    Number.isSafeInteger(policy.expectedResolutionVersion) &&
    policy.expectedResolutionVersion >= 0 &&
    ['requester', 'it_manager', 'it_lead'].includes(policy.checkerKind) &&
    [policy.canConfirm, policy.canReturn, policy.canAssign, policy.canReopen, policy.legacyResolution].every((v) => typeof v === 'boolean');
  const stale = version !== policy.expectedResolutionVersion,
    valid = note.trim().length >= 3 && note.trim().length <= 500;
  const run = (action: 'confirm' | 'return' | 'reopen') => {
    if (
      !policyValid ||
      lock.current ||
      stale ||
      act.busy ||
      !valid ||
      !(action === 'confirm' ? policy.canConfirm : action === 'return' ? policy.canReturn : policy.canReopen)
    )
      return;
    lock.current = true;
    void act
      .run(() => submit(action, note.trim(), version), 'Website ticket decision recorded.')
      .finally(() => {
        lock.current = false;
      });
  };
  if (!policyValid)
    return <p role="alert">Prima could not check the website review just now. Refresh to try again; no decision can be made until then.</p>;
  return (
    <section aria-label="Website fix review">
      <p>
        Confirmation:{' '}
        {policy.checkerKind === 'requester'
          ? 'the outside-IT requester'
          : policy.checkerKind === 'it_manager'
            ? 'an independent current IT Manager'
            : 'an independent current IT Lead because the Manager resolved it'}
        . No self-confirmation.
      </p>
      {confirmedAt ? (
        <p role="status">
          Fix confirmation recorded at {confirmedAt}. This is a stored decision, not proof of external execution.{' '}
          {policy.legacyResolution && ' Legacy routing still requires the review described below.'}
        </p>
      ) : linkedClosed ? (
        <p role="status">Linked issue recorded closed; see the linked request history. No confirmation timestamp is inferred.</p>
      ) : (
        <p>A recorded fix is not confirmed until the required check is recorded.</p>
      )}
      {policy.legacyResolution && (
        <p>This old request has no record of who resolved it. The IT Manager reopens it with a reason; the earlier proof is kept.</p>
      )}
      {stale && <p role="alert">This resolution changed. Review the current fix before recording a decision.</p>}
      {stale && (
        <button
          className="btn btn-sm"
          disabled={act.busy}
          onClick={() => {
            setNote('');
            setVersion(policy.expectedResolutionVersion);
          }}
        >
          Discard comment and review current fix
        </button>
      )}
      {(policy.canConfirm || policy.canReturn || policy.canReopen) && (
        <>
          <label className="field">
            <span>Review comment or reopening reason (required)</span>
            <textarea
              className="input"
              aria-label="Review comment or reopening reason (required)"
              maxLength={500}
              value={note}
              disabled={act.busy || stale}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {policy.canConfirm && (
              <button className="btn btn-sm" disabled={act.busy || stale || !valid} onClick={() => run('confirm')}>
                Confirm this fix
              </button>
            )}
            {policy.canReturn && (
              <button className="btn btn-sm btn-decide-no" disabled={act.busy || stale || !valid} onClick={() => run('return')}>
                Return: not fixed
              </button>
            )}
            {policy.canReopen && (
              <button className="btn btn-sm" disabled={act.busy || stale || !valid} onClick={() => run('reopen')}>
                Reopen with recorded reason
              </button>
            )}
          </div>
        </>
      )}
      <ErrorNotice error={act.error} />
    </section>
  );
}
export function WebTicketHistory({
  entries,
}: {
  entries?: {
    at: string;
    actorId: string;
    action: string;
    note: string;
    resolutionVersion: number;
    resolution?: string;
    resolverId?: string | null;
    resolverRole?: string | null;
  }[];
}) {
  if (!entries?.length) return null;
  return (
    <details>
      <summary>Recorded website decision history</summary>
      <ul>
        {entries.map((entry, i) => (
          <li key={i}>
            {entry.action} · resolution version {entry.resolutionVersion} · {entry.actorId} · {entry.at}: {entry.note}
            {entry.resolution && (
              <p>
                Retained prior resolution/evidence: {entry.resolution}. Recorded resolver: {entry.resolverId ?? 'Unknown legacy identity'};
                role snapshot: {entry.resolverRole ?? 'Unknown legacy role'}.
              </p>
            )}
          </li>
        ))}
      </ul>
      <p>These are decisions recorded in Prima. They do not show that Microsoft or a website was changed.</p>
    </details>
  );
}
/** Unlinked legacy issues retain only the pre-existing server-derived lifecycle authority. */
export function LegacyWebsiteActions({
  capabilities,
  submit,
}: {
  capabilities: { canAssign: boolean; canClose: boolean; canReopen: boolean };
  submit: (action: 'close' | 'reopen', note?: string) => Promise<unknown>;
}) {
  const act = useAction(),
    [reason, setReason] = useState(''),
    lock = useRef(false);
  const valid = [capabilities.canAssign, capabilities.canClose, capabilities.canReopen].every((v) => typeof v === 'boolean'),
    run = (action: 'close' | 'reopen') => {
      if (
        !valid ||
        lock.current ||
        act.busy ||
        !(action === 'close' ? capabilities.canClose : capabilities.canReopen) ||
        (action === 'reopen' && (reason.trim().length < 3 || reason.trim().length > 500))
      )
        return;
      lock.current = true;
      void act
        .run(() => submit(action, action === 'reopen' ? reason.trim() : undefined), 'Legacy website lifecycle recorded.')
        .finally(() => (lock.current = false));
    };
  return (
    <section aria-label="Legacy website lifecycle">
      <p>Old website issue, not linked to an IT request. It follows the old steps, not the new checking.</p>
      {valid && capabilities.canClose && (
        <button className="btn btn-sm" disabled={act.busy} onClick={() => run('close')}>
          Close legacy issue
        </button>
      )}
      {valid && capabilities.canReopen && (
        <>
          <label className="field">
            Why reopen this legacy issue
            <input
              aria-label="Why reopen this legacy issue"
              maxLength={500}
              value={reason}
              disabled={act.busy}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <button
            className="btn btn-sm"
            disabled={act.busy || reason.trim().length < 3 || reason.trim().length > 500}
            onClick={() => run('reopen')}
          >
            Reopen legacy issue with reason
          </button>
        </>
      )}
      <ErrorNotice error={act.error} />
    </section>
  );
}
