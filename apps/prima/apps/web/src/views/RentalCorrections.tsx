import { useEffect, useMemo, useReducer, useState } from 'react';
import { api } from '../api';
import { useApp } from '../App';
import { ErrorNotice, Loading, useLoad } from '../ui';
import { createRentalSession, decodeRentalCorrectionBoard, rentalFingerprint, replacementEstimate } from '../rental-correction/client';
import type { RentalCorrectionBoard, RentalCorrectionKind } from '../rental-correction/contract';
import { ringgit, amountSen } from '../it-operations/display';
type Choice = { kind: RentalCorrectionKind; id: string };
export function rentalChoiceAllowed(b: RentalCorrectionBoard, c: Choice) {
  if (b.configuration !== 'ready') return false;
  if (c.kind === 'propose') return b.capabilities.canPropose && b.bills.some((x) => x.id === c.id && x.canPropose);
  if (c.kind === 'payment') return b.replacements.some((x) => x.replacement.id === c.id && x.canRecordPayment);
  const r = b.requests.find((x) => x.request.id === c.id);
  return !!r && (c.kind === 'manager_review' ? r.canManagerReview : c.kind === 'finance_review' ? r.canFinanceReview : r.canCancel);
}
export function RentalCorrections() {
  const { me } = useApp(),
    owner = me.user.id;
  const { data, error, reload } = useLoad(
    async () => decodeRentalCorrectionBoard(await api.itFinanceAct(owner, 'rentalCorrectionBoard', {}), owner),
    [owner],
  );
  const [choice, setChoice] = useState<Choice | null>(null);
  if (error)
    return (
      <section>
        <ErrorNotice error={error} />
        <button className="btn" onClick={reload}>
          Retry rental review records
        </button>
      </section>
    );
  if (!data || data.userId !== owner) return <Loading what="rental review records for your account" />;
  const close = () => {
    setChoice(null);
    reload();
  };
  return (
    <section className="panel" aria-label="Rental correction review">
      <h3>Reviewed rental bill replacement</h3>
      <p>
        IT requests a correction; a different IT Manager checks the facts; Finance approves an immutable linked replacement. The original
        stays in history and cannot be paid once superseded. This does not execute a payment, refund or send an invoice.
      </p>
      <p>{data.scopeNotice}</p>
      {data.configuration !== 'ready' && <p role="status">Protected rental review storage needs setup. No action is available.</p>}
      <RentalRecovery key={owner} owner={owner} refreshToken={data} reload={reload} />
      <h4>Original billing records</h4>
      {data.bills.map((b) => (
        <article className="card" key={b.id}>
          <strong>
            {b.invoiceRef} · {b.period} ·{' '}
            {!['configured_rates', 'historical_record'].includes(b.source)
              ? `Stored amount ${b.total}, currency/provenance unverified`
              : ringgit(amountSen(b.total))}
          </strong>
          <p>
            ID {b.id} · company {b.companyId} · {b.source}.{' '}
            {b.replacementId
              ? `Superseded by replacement ${b.replacementId}; original is not payable.`
              : b.paid
                ? 'Payment recorded; adjustment workflow unavailable.'
                : 'Unpaid recorded bill.'}
          </p>
          {!b.canPropose && (
            <p>Correction unavailable: {b.blockedReason || 'Current authority or bill state does not permit replacement.'}</p>
          )}
          {b.canPropose && !choice && (
            <button className="btn" onClick={() => setChoice({ kind: 'propose', id: b.id })}>
              Request correction for {b.invoiceRef}
            </button>
          )}
        </article>
      ))}
      <h4>Review requests</h4>
      {data.requests.map((r) => (
        <article className="card" key={r.request.id}>
          <strong>
            Request {r.request.id} · {r.state} · revision {r.revision}
          </strong>
          <p>
            Requested by {r.request.requestedById}. Reason: {r.request.reason}
          </p>
          <p>
            Original {r.request.originalId}: {ringgit(amountSen(r.request.originalSnapshot.total))} → proposed{' '}
            {r.request.proposedBill.invoiceRef}: {ringgit(amountSen(r.request.proposedBill.total))}
          </p>
          <p>
            Recorded rate {r.request.rateSnapshot.id} version {r.request.rateSnapshot.version}. Evidence: {r.request.proposedBill.evidence}
          </p>
          <p>Assets: {r.request.proposedBill.assetSnapshot?.map((a) => a.tag).join(', ')}</p>
          {r.request.proposedBill.lines.map((l, i) => (
            <p key={i}>
              {l.count} × {l.kind} at {ringgit(amountSen(l.rate))} = {ringgit(amountSen(l.amount))}
            </p>
          ))}
          {r.blockedReason && <p>{r.blockedReason}</p>}
          {r.reviews.map((v) => (
            <p className="small" key={v.id}>
              {v.kind}: {v.decision} by {v.actorId} at {v.at}, {v.note}
            </p>
          ))}
          {!choice &&
            (['manager_review', 'finance_review', 'cancel'] as const)
              .filter((kind) => rentalChoiceAllowed(data, { kind, id: r.request.id }))
              .map((kind) => (
                <button data-no-confirm className="btn" key={kind} onClick={() => setChoice({ kind, id: r.request.id })}>
                  {kind === 'manager_review'
                    ? 'IT Manager fact review'
                    : kind === 'finance_review'
                      ? 'Finance replacement review'
                      : 'Cancel correction request'}
                </button>
              ))}
        </article>
      ))}
      <h4>Approved replacements</h4>
      {data.replacements.map((r) => (
        <article className="card" key={r.replacement.id}>
          <strong>
            {r.replacement.bill.invoiceRef} · {ringgit(amountSen(r.replacement.bill.total))}
          </strong>
          <p>
            Replacement ID {r.replacement.id}; original {r.replacement.originalId} retained. Manager review {r.replacement.managerReviewId};
            Finance review {r.replacement.financeReviewId}.
          </p>
          <p>
            {r.payment
              ? `Payment reference recorded: ${r.payment.ref} by ${r.payment.byId}. This is a record, not bank execution.`
              : 'No payment reference recorded.'}
          </p>
          {r.canRecordPayment && !choice && (
            <button className="btn" onClick={() => setChoice({ kind: 'payment', id: r.replacement.id })}>
              Record reference for replacement {r.replacement.id}
            </button>
          )}
        </article>
      ))}
      {choice &&
        (rentalChoiceAllowed(data, choice) ? (
          <RentalCorrectionEditor key={`${owner}:${choice.kind}:${choice.id}`} board={data} choice={choice} onClose={close} />
        ) : (
          <>
            <p role="alert">Review authority changed. Previous draft details are hidden.</p>
            <button className="btn" onClick={close}>
              Reload review records
            </button>
          </>
        ))}
    </section>
  );
}
function RentalRecovery({ owner, reload, refreshToken }: { owner: string; reload: () => void; refreshToken: unknown }) {
  const [, render] = useReducer((x) => x + 1, 0),
    session = useMemo(
      () =>
        createRentalSession(
          owner,
          (a, i) => api.itFinanceAct(owner, a, i),
          () => render(),
        ),
      [owner, refreshToken],
    );
  useEffect(() => {
    session.start();
    return () => session.dispose();
  }, [session]);
  const s = session.snapshot();
  if (s.phase === 'editing' && !s.message) return null;
  return (
    <section className="card">
      <p role="status">{s.message}</p>
      {s.pending && <p>Pending identity {s.pending.requestId}; no financial payload is stored in this marker.</p>}
      {s.phase === 'uncertain' && (
        <>
          <button className="btn" disabled={!s.pending} onClick={() => void session.recover()}>
            Check rental receipt
          </button>
          <button className="btn" disabled={!s.pending} onClick={() => void session.cancelPending()}>
            Resolve or safely close rental attempt
          </button>
        </>
      )}
      {!s.pending && (
        <button className="btn" onClick={reload}>
          Reload rental records
        </button>
      )}
    </section>
  );
}
export function RentalCorrectionEditor({
  board: live,
  choice,
  onClose,
}: {
  board: RentalCorrectionBoard;
  choice: Choice;
  onClose: () => void;
}) {
  const [board] = useState(() => live),
    [values, setValues] = useState<Record<string, string>>({}),
    [ids, setIds] = useState<string[]>([]),
    [confirmed, setConfirmed] = useState(false),
    [error, setError] = useState('');
  const [, render] = useReducer((x) => x + 1, 0),
    session = useMemo(
      () =>
        createRentalSession(
          board.userId,
          (a, i) => api.itFinanceAct(board.userId, a, i),
          () => render(),
        ),
      [board.userId],
    );
  useEffect(() => {
    session.start();
    return () => session.dispose();
  }, [session]);
  const state = session.snapshot(),
    stale = rentalFingerprint(board) !== rentalFingerprint(live),
    blocked = stale || state.phase !== 'editing';
  const original = board.bills.find((x) => x.id === choice.id),
    request = board.requests.find((x) => x.request.id === choice.id),
    replacement = board.replacements.find((x) => x.replacement.id === choice.id);
  const put = (k: string, v: string) => {
    setConfirmed(false);
    setValues((x) => ({ ...x, [k]: v }));
  };
  if (live.userId !== board.userId || !rentalChoiceAllowed(live, choice))
    return <p role="alert">Authority changed. Reopen the current record; draft details are hidden.</p>;
  let estimate: ReturnType<typeof replacementEstimate> | null = null,
    estimateError = '';
  if (choice.kind === 'propose')
    try {
      estimate = replacementEstimate(board, choice.id, values.rateId ?? '', ids);
    } catch (e) {
      estimateError = (e as Error).message;
    }
  const field = (label: string, key: string) => (
    <label className="field">
      {label}
      <input required value={values[key] ?? ''} maxLength={1000} onChange={(e) => put(key, e.target.value)} />
    </label>
  );
  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (blocked || !confirmed) return;
    try {
      let payload: Record<string, unknown>;
      if (choice.kind === 'propose') {
        const p = replacementEstimate(board, choice.id, values.rateId ?? '', ids);
        payload = {
          originalId: p.original.id,
          expectedOriginalHash: p.original.expectedHash,
          rateId: p.rate.id,
          assetRefs: p.refs,
          invoiceRef: (values.invoiceRef ?? '').trim(),
          reason: (values.reason ?? '').trim(),
          evidence: (values.evidence ?? '').trim(),
        };
      } else if (choice.kind === 'payment') {
        if (!replacement) throw Error('Replacement unavailable');
        payload = { replacementId: replacement.replacement.id, expectedHash: replacement.expectedHash, ref: (values.ref ?? '').trim() };
      } else {
        if (!request) throw Error('Request unavailable');
        if (choice.kind === 'manager_review' && values.decision === 'approve' && !request.canManagerApprove)
          throw Error('This blocked or changed request may only be returned, not approved.');
        payload = {
          id: request.request.id,
          expectedHash: request.request.hash,
          expectedRevision: request.revision,
          note: (values.note ?? '').trim(),
          ...(choice.kind === 'cancel' ? {} : { decision: values.decision }),
        };
      }
      void session.save(choice.kind, payload);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <section className="card" aria-label="Rental review editor">
      <h4>
        {choice.kind === 'propose'
          ? 'Propose exact bill replacement'
          : choice.kind === 'payment'
            ? 'Record actual replacement payment reference'
            : choice.kind === 'manager_review'
              ? 'Manager fact check'
              : choice.kind === 'finance_review'
                ? 'Finance approval / return'
                : 'Cancel review request'}
      </h4>
      <p>Exact target {choice.id}. No original bill is overwritten and no bank/payment action is executed.</p>
      {stale && <p role="alert">The bill, rate, assets or authority changed. This draft cannot adopt the new version.</p>}
      {state.message && <p role="status">{state.message}</p>}
      {error && <p role="alert">{error}</p>}
      {state.phase === 'uncertain' && (
        <>
          <button className="btn" onClick={() => void session.recover()}>
            Check rental receipt
          </button>
          <button className="btn" onClick={() => void session.cancelPending()}>
            Resolve or safely close rental attempt
          </button>
        </>
      )}
      {state.phase === 'uncertain' && (
        <button className="btn" onClick={onClose}>
          Close editor and preserve pending identity
        </button>
      )}
      {state.phase === 'done' ? (
        <button className="btn" onClick={onClose}>
          Back to rental review records
        </button>
      ) : (
        <form onSubmit={submit}>
          <fieldset disabled={blocked} style={{ border: 0, padding: 0 }}>
            {choice.kind === 'propose' ? (
              <>
                <p>
                  Original {original?.invoiceRef}, {original?.period}; company {original?.companyId}. Select current eligible assets, not a
                  typed replacement amount.
                </p>
                <label className="field">
                  Recorded rate version
                  <select
                    aria-label="Recorded rate version"
                    required
                    value={values.rateId ?? ''}
                    onChange={(e) => put('rateId', e.target.value)}
                  >
                    <option value="">Choose effective rate</option>
                    {board.rates.map((r) => (
                      <option key={r.id} value={r.id}>
                        Version {r.version}, effective {r.effectiveOn}
                      </option>
                    ))}
                  </select>
                </label>
                {board.assets
                  .filter((a) => a.companyId === original?.companyId && ['in_use', 'repair'].includes(a.status))
                  .map((a) => (
                    <label className="field" key={a.id}>
                      <input
                        type="checkbox"
                        checked={ids.includes(a.id)}
                        onChange={(e) => {
                          setConfirmed(false);
                          setIds((x) => (e.target.checked ? [...x, a.id] : x.filter((id) => id !== a.id)));
                        }}
                      />
                      {a.tag} · {a.kind}
                    </label>
                  ))}
                {estimate ? (
                  <p>Calculated proposed amount: {ringgit(estimate.cents)}. Server rechecks the exact snapshots.</p>
                ) : (
                  <p>{estimateError}</p>
                )}
                {field('Replacement invoice reference', 'invoiceRef')}
                {field('Correction reason', 'reason')}
                {field('Correction evidence reference', 'evidence')}
              </>
            ) : choice.kind === 'payment' ? (
              <>
                <p>
                  This records a real payment reference against replacement {replacement?.replacement.id},{' '}
                  {replacement && ringgit(amountSen(replacement.replacement.bill.total))}. It does not initiate payment or accept the
                  superseded original ID.
                </p>
                {field('Actual payment reference', 'ref')}
              </>
            ) : (
              <>
                {choice.kind !== 'cancel' && (
                  <label className="field">
                    Review decision
                    <select
                      aria-label="Review decision"
                      required
                      value={values.decision ?? ''}
                      onChange={(e) => put('decision', e.target.value)}
                    >
                      <option value="">Choose decision</option>
                      {(choice.kind !== 'manager_review' || request?.canManagerApprove) && (
                        <option value="approve">Approve this purchase as shown</option>
                      )}
                      <option value="return">Return with reason</option>
                    </select>
                  </label>
                )}
                {field('Review reason / evidence note', 'note')}
              </>
            )}
            <label className="field">
              <input type="checkbox" required checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />I reviewed this exact
              record, evidence and intended action.
            </label>
            <button className="btn btn-primary" disabled={!confirmed || (choice.kind === 'propose' && !estimate)}>
              Save rental review action
            </button>
            <button data-no-confirm type="button" className="btn" onClick={onClose}>
              Cancel unsaved rental action
            </button>
          </fieldset>
          {stale && state.phase === 'editing' && (
            <button type="button" className="btn" onClick={onClose}>
              Discard stale draft and reload
            </button>
          )}
        </form>
      )}
    </section>
  );
}
