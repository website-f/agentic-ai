import { Select } from '../SearchSelect';
import { useEffect, useMemo, useReducer, useState } from 'react';
import { api } from '../api';
import { useApp } from '../App';
import { Chip, Drawer, ErrorNotice, Loading, useLoad } from '../ui';
import { DataTable } from '../DataTable';
import { ManualSession, manualMarker } from '../it-manual/session';
import { billingSelection, decodeOperationalBoard, priceBillingSelection, priceRent } from '../it-operations/client';
import { assetKindLabels, parseRinggit, ringgit, amountSen } from '../it-operations/display';
import type { AssetKind, OperationKind, OperationalBoard } from '../it-operations/contract';
const action: Record<OperationKind, string> = {
  rental_rates: 'setRentalRates',
  rental_bill: 'prepareRentalBill',
  rental_history: 'recordRentalHistory',
  asset_inspection: 'recordAssetInspection',
};
export function ItOperations({ mode, assetId }: { mode: 'billing' | 'inspection'; assetId?: string }) {
  const { me } = useApp();
  const owner = me.user.id;
  const { data, error, reload } = useLoad(
    async () => decodeOperationalBoard(await api.itManualAct(owner, 'operationalBoard', {}), owner),
    [owner],
  );
  const [open, setOpen] = useState<OperationKind | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [billId, setBillId] = useState<string | null>(null);
  const [assetOpen, setAssetOpen] = useState<string | null>(null);
  if (error)
    return (
      <section className="panel it-sheet">
        <ErrorNotice error={error} />
        <button className="btn" onClick={reload}>
          Retry operational IT records
        </button>
      </section>
    );
  if (!data || data.userId !== owner) return <Loading what="operational IT records for your account" />;
  const close = () => {
    setOpen(null);
    setSelected(null);
    reload();
  };
  const company = (id: string) => data.companies.find((c) => c.id === id)?.name ?? 'Unlinked / unavailable company';
  const billAmount = (b: (typeof data.bills)[number]) =>
    b.rentalCorrectionState === 'unverified'
      ? `Historical stored amount ${b.total.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}, effective/current payable amount unverified`
      : b.source === 'legacy_unverified'
        ? `Stored amount ${b.total.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (currency/provenance unverified)`
        : ringgit(amountSen(b.total));
  const billSource = (b: (typeof data.bills)[number]) =>
    b.source === 'legacy_unverified'
      ? 'Legacy unverified record'
      : b.source === 'historical_record'
        ? 'Historical amount'
        : 'Configured rates';
  const billArticle = (b: (typeof data.bills)[number]) => (
    <article className="card" key={b.id}>
      <strong>
        {b.invoiceRef} · {company(b.companyId)} · {b.period} ·{' '}
        {b.rentalCorrectionState === 'unverified'
          ? `Historical stored amount ${b.total.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}, effective/current payable amount unverified`
          : b.source === 'legacy_unverified'
            ? `Stored amount ${b.total.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (currency/provenance unverified)`
            : ringgit(amountSen(b.total))}
      </strong>
      <p>
        {b.source === 'legacy_unverified'
          ? 'Legacy unverified record. Currency, rates, ownership and payment evidence must be checked against original records; no new verified invoice is implied.'
          : b.source === 'historical_record'
            ? 'Historical amount entered with evidence; no rate calculation inferred.'
            : `Configured-rate snapshot: version ${b.rateVersion}, effective ${b.rateEffectiveOn}.`}
      </p>
      {b.rentalCorrectionState === 'unverified' && (
        <p role="status">
          Replacement/payment state is unverified because protected state or current company assignment is unavailable. This is a historical
          stored amount, not a verified effective or currently payable amount.
        </p>
      )}
      {b.correctionReplacementId && (
        <p>
          Approved replacement {b.correctionReplacementId}; original {b.originalBillId ?? 'recorded in correction history'} is retained and
          superseded, not deleted. Payment references must target the exact replacement.
        </p>
      )}
      <p>
        {b.source === 'legacy_unverified'
          ? 'Legacy payment fields are unverified; no payment is inferred.'
          : b.paid
            ? `Separate payment record: ${b.paid.ref} (${b.paid.at}). This screen does not execute payments.`
            : 'No payment recorded, this is not proof of payment or collection.'}
      </p>
      <p className="small">
        Created by {b.createdById || 'Legacy recorder not verified'} · {b.issuedAt}. Evidence: {b.evidence}. {b.note}
      </p>
      {b.source !== 'legacy_unverified' &&
        b.lines.map((l, i) => (
          <p className="small" key={i}>
            {l.count} × {assetKindLabels[l.kind]} at {ringgit(amountSen(l.rate))} = {ringgit(amountSen(l.amount))}
          </p>
        ))}
      {b.assetSnapshot.length > 0 && <p className="small">Asset snapshot: {b.assetSnapshot.map((a) => a.tag).join(', ')}</p>}
    </article>
  );
  const inspText = (a: (typeof data.assets)[number]) =>
    a.status === 'disposed'
      ? 'Disposed, history retained; no inspection action'
      : a.inspectionState === 'initial_check_needed'
        ? 'Initial inspection needed, history unknown'
        : a.inspectionState === 'due'
          ? 'Inspection due'
          : 'Next inspection scheduled';
  const assetArticle = (a: (typeof data.assets)[number]) => (
    <article className="card" key={a.id}>
      <strong>
        {a.tag} · {a.model}
      </strong>
      <p>
        <Chip tone={a.inspectionState === 'scheduled' ? 'info' : 'warn'}>
          {a.status === 'disposed'
            ? 'Disposed, history retained; no inspection action'
            : a.inspectionState === 'initial_check_needed'
              ? 'Initial inspection needed, history unknown'
              : a.inspectionState === 'due'
                ? 'Inspection due'
                : 'Next inspection scheduled'}
        </Chip>
      </p>
      {a.lastCondition === 'unsafe' && (
        <p className="notice" data-tone="crit">
          Unsafe condition recorded, follow up promptly through the linked IT job. A scheduled date does not mean safe to use.
        </p>
      )}
      {a.lastCondition === 'attention' && (
        <p className="notice" data-tone="warn">
          Condition needs attention, review findings and follow-up work. Scheduled is not the same as healthy or accepted.
        </p>
      )}
      <p>
        Last inspection: {a.lastInspectionOn ?? 'Unknown'} · Next due: {a.nextInspectionOn ?? 'Initial check needed'} · Last recorded
        condition: {a.lastCondition ?? 'Unknown'}
      </p>
      <p>
        Review:{' '}
        {a.inspectionReviewStatus === 'linked_job_accepted'
          ? 'Linked IT job accepted; observation is not condition certification'
          : a.inspectionReviewStatus === 'returned'
            ? 'Returned by checker, follow up in the linked IT job'
            : a.inspectionReviewStatus === 'recorded_unreviewed'
              ? 'Recorded, independent job check pending'
              : 'No recorded inspection to review'}
        . A next-due date is a schedule, not certification.
      </p>
      {a.status === 'disposed' && <p className="small">Disposed asset, retained history; no new inspection entry.</p>}
      {data.canInspect && a.status !== 'disposed' && !open && (
        <button
          className="btn"
          onClick={() => {
            setAssetOpen(null);
            setSelected(a.id);
            setOpen('asset_inspection');
          }}
        >
          Record inspection for {a.tag}
        </button>
      )}
      {data.inspections
        .filter((i) => i.assetId === a.id)
        .map((i) => (
          <div className="small" key={i.id}>
            <p>
              {i.inspectedOn}: {i.condition} · recorded by {i.byId} · next due {i.nextDueOn}
            </p>
            <p>
              Findings: {i.findings}. Evidence: {i.evidence}. Follow-up: {i.followUp || 'None recorded'}. Review:{' '}
              {i.reviewStatus === 'linked_job_accepted'
                ? 'Linked IT job accepted; not condition certification'
                : i.reviewStatus === 'returned'
                  ? 'Returned for follow-up'
                  : 'Pending independent IT job check'}{' '}
              · Job {i.jobId}.
            </p>
          </div>
        ))}
    </article>
  );
  return (
    <section className="panel it-sheet" aria-label={mode === 'billing' ? 'Operational rental billing' : 'Six-month asset inspections'}>
      <h3>{mode === 'billing' ? 'Rental rates and billing records' : 'Asset health and condition, every six calendar months'}</h3>
      {data.configuration !== 'ready' && (
        <p className="notice" data-tone="warn">
          Setup required. Protected operational storage is not ready; records are read-only.
        </p>
      )}
      {mode === 'billing' ? (
        <>
          <p className="notice" data-tone="info">
            Monthly MYR billing uses rates recorded by the IT Manager and explicitly selected, eligible company-linked assets. Recording a
            bill does not send an invoice, collect money, or mark it paid. No test rates or assumed charges are used.
          </p>
          {!open && (
            <div className="row it-actions">
              {data.canSetRates && (
                <button className="btn" onClick={() => setOpen('rental_rates')}>
                  Set Manager rental rates
                </button>
              )}
              {data.canPrepareBill && (
                <button className="btn" onClick={() => setOpen('rental_bill')}>
                  Prepare rental bill
                </button>
              )}
              {data.canRecordHistory && (
                <button className="btn" onClick={() => setOpen('rental_history')}>
                  Record existing billing amount
                </button>
              )}
            </div>
          )}
          {!data.canSetRates && (
            <p className="small">Only the IT Manager can set rental rates. Other roles can view the recorded versions.</p>
          )}
          <h4>Rate versions</h4>
          {!data.rateVersions.length && <p>No rates configured. Billing cannot use a missing rate as zero.</p>}
          {data.rateVersions.map((r) => (
            <article className="card" key={r.id}>
              <strong>
                Version {r.version} · effective {r.effectiveOn} · monthly MYR
              </strong>
              <p>
                {Object.entries(r.monthly)
                  .map(([kind, n]) => `${assetKindLabels[kind as AssetKind]}: ${ringgit(amountSen(Number(n)))}`)
                  .join(' · ')}
              </p>
              <p className="small">
                Recorded by {r.byId} at {r.at}. Evidence: {r.evidence}. {r.note}
              </p>
            </article>
          ))}
          <h4>Immutable billing records</h4>
          {!data.bills.length && <p>No billing records.</p>}
          {/* P107: billing records as a data table (company, period, source filters); a row opens the full record. */}
          <DataTable
            label="Immutable billing records"
            stateKey="it.ops.bills"
            rows={data.bills}
            rowKey={(b) => b.id}
            columns={[
              {
                id: 'ref',
                label: 'Invoice reference',
                value: (b) => b.invoiceRef,
                render: (b) => <strong>{b.invoiceRef}</strong>,
                phone: 'title',
              },
              { id: 'company', label: 'Company', value: (b) => company(b.companyId), phone: 'sub' },
              { id: 'period', label: 'Period', value: (b) => b.period, sort: 'date' },
              { id: 'amount', label: 'Amount', value: (b) => b.total, sort: 'number', align: 'right', render: (b) => billAmount(b) },
              { id: 'source', label: 'Source', value: (b) => billSource(b), translate: true, hideBelow: 1100 },
              {
                id: 'paid',
                label: 'Payment record',
                value: (b) => (b.source === 'legacy_unverified' ? 'Unverified' : b.paid ? b.paid.ref : 'None recorded'),
                hideBelow: 1200,
              },
            ]}
            filters={[
              { id: 'company', label: 'Company', value: (b) => company(b.companyId) },
              { id: 'period', label: 'Period', value: (b) => b.period },
              { id: 'source', label: 'Source', value: (b) => billSource(b) },
            ]}
            searchPlaceholder="Invoice reference, company or period"
            searchText={(b) => `${b.evidence} ${b.note} ${b.assetSnapshot.map((a) => a.tag).join(' ')}`}
            onView={(b) => setBillId(b.id)}
            rowTone={(b) => (b.source === 'legacy_unverified' || b.rentalCorrectionState === 'unverified' ? 'warn' : undefined)}
          />
          {(() => {
            const b = data.bills.find((x) => x.id === billId);
            return b ? (
              <Drawer title={b.invoiceRef} sub={`${company(b.companyId)} · ${b.period}`} onClose={() => setBillId(null)}>
                {billArticle(b)}
              </Drawer>
            ) : null;
          })()}
        </>
      ) : (
        <>
          <p className="notice" data-tone="info">
            Every asset needs a recorded health and condition inspection every six calendar months. Unknown inspection history needs an
            initial check. Service/repair entries do not replace this inspection evidence. Record against your assigned IT job, then submit
            the job with evidence for the existing independent checker. Recording alone is not acceptance or security certification.
          </p>
          {assetId ? (
            data.assets.filter((a) => a.id === assetId).map((a) => assetArticle(a))
          ) : (
            <>
              {/* P107: the six-month inspections as a data table; a row opens the asset's inspection record. */}
              <DataTable
                label="Six-month asset inspections"
                stateKey="it.ops.inspections"
                rows={data.assets}
                rowKey={(a) => a.id}
                columns={[
                  {
                    id: 'tag',
                    label: 'Asset',
                    value: (a) => `${a.tag} ${a.model}`,
                    render: (a) => (
                      <strong>
                        {a.tag} · {a.model}
                      </strong>
                    ),
                    phone: 'title',
                  },
                  {
                    id: 'state',
                    label: 'Inspection',
                    value: (a) => inspText(a),
                    translate: true,
                    render: (a) => <Chip tone={a.inspectionState === 'scheduled' ? 'info' : 'warn'}>{inspText(a)}</Chip>,
                  },
                  {
                    id: 'last',
                    label: 'Last inspection',
                    value: (a) => a.lastInspectionOn ?? '',
                    sort: 'date',
                    render: (a) => a.lastInspectionOn ?? 'Unknown',
                  },
                  {
                    id: 'next',
                    label: 'Next due',
                    value: (a) => a.nextInspectionOn ?? '',
                    sort: 'date',
                    render: (a) => a.nextInspectionOn ?? 'Initial check needed',
                  },
                  {
                    id: 'condition',
                    label: 'Last recorded condition',
                    value: (a) => a.lastCondition ?? 'Unknown',
                    translate: true,
                    hideBelow: 1100,
                  },
                  { id: 'status', label: 'Status', value: (a) => a.status, translate: true, hideBelow: 1200 },
                ]}
                filters={[
                  { id: 'state', label: 'Inspection', value: (a) => inspText(a) },
                  { id: 'condition', label: 'Last recorded condition', value: (a) => a.lastCondition ?? 'Unknown' },
                  { id: 'status', label: 'Status', value: (a) => a.status },
                ]}
                searchPlaceholder="Asset tag or model"
                onView={(a) => setAssetOpen(a.id)}
                rowTone={(a) =>
                  a.lastCondition === 'unsafe'
                    ? 'crit'
                    : a.lastCondition === 'attention' || a.inspectionState !== 'scheduled'
                      ? 'warn'
                      : undefined
                }
                rowEnd={(a) =>
                  data.canInspect && a.status !== 'disposed' && !open ? (
                    <button
                      className="btn btn-sm"
                      onClick={() => {
                        setSelected(a.id);
                        setOpen('asset_inspection');
                      }}
                    >
                      Record inspection for {a.tag}
                    </button>
                  ) : null
                }
              />
              {(() => {
                const a = data.assets.find((x) => x.id === assetOpen);
                return a ? (
                  <Drawer title={`${a.tag} · ${a.model}`} onClose={() => setAssetOpen(null)}>
                    {assetArticle(a)}
                  </Drawer>
                ) : null;
              })()}
            </>
          )}
        </>
      )}
      {open &&
        data.configuration === 'ready' &&
        ((open === 'rental_rates' && data.canSetRates) ||
          (open === 'rental_bill' && data.canPrepareBill) ||
          (open === 'rental_history' && data.canRecordHistory) ||
          (open === 'asset_inspection' && data.canInspect)) && (
          <OperationEditor
            key={`${owner}:${open}:${selected ?? ''}`}
            kind={open}
            board={data}
            assetId={selected ?? assetId}
            onClose={close}
          />
        )}
    </section>
  );
}
export function OperationEditor({
  kind,
  board: liveBoard,
  assetId,
  onClose,
}: {
  kind: OperationKind;
  board: OperationalBoard;
  assetId?: string;
  onClose: () => void;
}) {
  const [board] = useState(() => liveBoard);
  const snapshot = (b: OperationalBoard) =>
    JSON.stringify({
      userId: b.userId,
      configuration: b.configuration,
      capabilities: [b.canSetRates, b.canPrepareBill, b.canRecordHistory, b.canInspect],
      ratesVersion: b.ratesVersion,
      rates: b.rateVersions,
      assets: b.assets.map((a) => [a.id, a.billingVersion, a.inspectionVersion, a.status, a.billingEligible]),
      jobs: b.jobs,
    });
  const stale = snapshot(board) !== snapshot(liveBoard);
  const [, render] = useReducer((x) => x + 1, 0);
  const [values, setValues] = useState<Record<string, string>>({});
  const [ids, setIds] = useState<string[]>([]);
  const [validation, setValidation] = useState('');
  const put = (key: string, value: string) => setValues((v) => ({ ...v, [key]: value }));
  const session = useMemo(
    () =>
      new ManualSession(
        {
          save: (input) =>
            api.itManualAct(board.userId, action[kind], { ...(input.payload as Record<string, unknown>), requestId: input.requestId }),
          receipt: (requestId, receiptKind) => api.itManualAct(board.userId, 'operationalReceipt', { requestId, kind: receiptKind }),
          abandon: (requestId, receiptKind) => api.itManualAct(board.userId, 'operationalAbandon', { requestId, kind: receiptKind }),
        },
        manualMarker(board.userId, 'it-operations'),
        () => render(),
      ),
    [board.userId, kind],
  );
  useEffect(() => {
    session.start();
    return () => session.dispose();
  }, [session]);
  const s = session.snapshot(),
    blocked = s.phase !== 'editing' || stale;
  const field = (label: string, key: string, type = 'text', required = true) => (
    <label className="field">
      {label}
      <input
        type={type}
        required={required}
        value={values[key] ?? ''}
        maxLength={1000}
        onChange={(e) => put(key, e.target.value)}
        step={type === 'number' ? '0.01' : undefined}
        min={type === 'number' ? '0' : undefined}
      />
    </label>
  );
  const byPrice = (values.basis ?? 'buying_price') === 'buying_price';
  let estimate: { totalCents: number; rate?: { version: number; effectiveOn: string } } | null = null,
    estimateError = '';
  if (kind === 'rental_bill')
    try {
      estimate = byPrice
        ? priceBillingSelection(board, values.companyId ?? '', values.period ?? '', ids)
        : billingSelection(board, values.companyId ?? '', values.period ?? '', ids);
    } catch (e) {
      estimateError = (e as Error).message;
    }
  const asset = board.assets.find((a) => a.id === assetId);
  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (blocked) return;
    setValidation('');
    try {
      let payload: Record<string, unknown>;
      if (kind === 'rental_rates') {
        const monthly: Partial<Record<AssetKind, number>> = {};
        for (const k of Object.keys(assetKindLabels) as AssetKind[]) if (values[k]?.trim()) monthly[k] = parseRinggit(values[k]) / 100;
        if (!Object.keys(monthly).length) throw Error('Enter at least one actual rate. Blank device kinds remain unconfigured.');
        payload = {
          expectedVersion: board.ratesVersion,
          effectiveOn: values.effectiveOn,
          currency: 'MYR',
          monthly,
          evidence: values.evidence,
          note: values.note,
        };
      } else if (kind === 'rental_bill') {
        if (byPrice) {
          const p = priceBillingSelection(board, values.companyId ?? '', values.period ?? '', ids);
          payload = {
            companyId: values.companyId,
            period: values.period,
            invoiceRef: values.invoiceRef,
            basis: 'buying_price',
            assetRefs: p.assetRefs,
            evidence: values.evidence,
          };
        } else {
          const p = billingSelection(board, values.companyId ?? '', values.period ?? '', ids);
          payload = {
            companyId: values.companyId,
            period: values.period,
            invoiceRef: values.invoiceRef,
            rateId: p.rate.id,
            assetRefs: p.assetRefs,
            evidence: values.evidence,
          };
        }
      } else if (kind === 'rental_history')
        payload = {
          companyId: values.companyId,
          period: values.period,
          invoiceRef: values.invoiceRef,
          amount: parseRinggit(values.amount ?? '') / 100,
          currency: 'MYR',
          evidence: values.evidence,
          note: values.note,
        };
      else {
        if (!asset) throw Error('Asset is no longer available.');
        payload = {
          assetId: asset.id,
          jobId: values.jobId,
          expectedVersion: asset.inspectionVersion,
          inspectedOn: values.inspectedOn,
          condition: values.condition,
          findings: values.findings,
          evidence: values.evidence,
          followUp: values.followUp ?? '',
        };
      }
      void session.save(kind, payload);
    } catch (e) {
      setValidation(e instanceof Error ? e.message : 'Check the entered details.');
    }
  }
  return (
    <div className="card" aria-label="Operational IT editor">
      <h4>
        {kind === 'rental_rates'
          ? 'Set a new rate version'
          : kind === 'rental_bill'
            ? 'Prepare a bill from selected assets'
            : kind === 'rental_history'
              ? 'Capture an actual existing billing amount'
              : 'Record asset health and condition'}
      </h4>
      {stale && (
        <p role="alert">
          The rates, asset, job or permissions changed while this form was open. This draft keeps its original version; reload and review
          current records before saving.
        </p>
      )}
      {stale && s.phase === 'editing' && (
        <button type="button" className="btn" onClick={onClose}>
          Discard draft and reload current records
        </button>
      )}
      {s.message && <p role="status">{s.message}</p>}
      {validation && <p role="alert">{validation}</p>}
      {s.pending && (
        <p className="small">
          Recovery request: <code>{s.pending.requestId}</code>
        </p>
      )}
      {s.phase === 'uncertain' && (
        <div className="row">
          <button className="btn" disabled={!s.pending} onClick={() => void session.recover()}>
            Check operational receipt
          </button>
          <button className="btn" disabled={!s.pending} onClick={() => void session.cancelPending()}>
            Resolve or cancel pending operation safely
          </button>
        </div>
      )}
      {s.phase === 'done' ? (
        <button className="btn" onClick={onClose}>
          Back to operational register
        </button>
      ) : (
        <form onSubmit={submit}>
          <fieldset disabled={blocked} className="it-fieldset">
            {kind === 'rental_rates' ? (
              <>
                <p>
                  Ringgit a month, from the first day of a month. Bills already made keep their old rate. A blank box means not set, not
                  free; type 0 only for a real zero rate.
                </p>
                {field('Effective date (first day of month)', 'effectiveOn', 'date')}
                {(Object.keys(assetKindLabels) as AssetKind[]).map((k) => (
                  <div key={k}>{field(`${assetKindLabels[k]} monthly rate (MYR)`, k, 'text', false)}</div>
                ))}
                {field('Reason / rate note', 'note')}
              </>
            ) : kind === 'asset_inspection' ? (
              <>
                <p>
                  Asset: {asset?.tag ?? 'Unavailable'} · expected inspection version {asset?.inspectionVersion ?? 'unknown'}
                </p>
                <label className="field">
                  Assigned IT job for independent checking
                  <Select required value={values.jobId ?? ''} onChange={(e) => put('jobId', e.target.value)}>
                    <option value="">Choose your eligible assigned job</option>
                    {board.jobs.map((j) => (
                      <option key={j.id} value={j.id}>
                        {j.title}
                      </option>
                    ))}
                  </Select>
                </label>
                {!board.jobs.length && <p>No eligible assigned job. Ask the IT Manager to assign the inspection job first.</p>}
                {field('Inspection date', 'inspectedOn', 'date')}
                <label className="field">
                  Observed condition
                  <select required value={values.condition ?? ''} onChange={(e) => put('condition', e.target.value)}>
                    <option value="">Choose observed condition</option>
                    <option value="healthy">Healthy</option>
                    <option value="attention">Needs attention</option>
                    <option value="unsafe">Unsafe</option>
                  </select>
                </label>
                {field('Health and condition findings', 'findings')}
                {field(
                  'Follow-up action / repair reference',
                  'followUp',
                  'text',
                  values.condition === 'attention' || values.condition === 'unsafe',
                )}
              </>
            ) : (
              <>
                <label className="field">
                  Verified company
                  <Select
                    required
                    value={values.companyId ?? ''}
                    onChange={(e) => {
                      put('companyId', e.target.value);
                      setIds([]);
                    }}
                  >
                    <option value="">Choose a company</option>
                    {board.companies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                </label>
                {field('Billing month', 'period', 'month')}
                {field('Billing / invoice reference', 'invoiceRef')}
                {kind === 'rental_history' ? (
                  <>
                    {field('Actual existing bill amount (MYR)', 'amount')}
                    {field('Historical record note', 'note')}
                    <p>This old amount sets no rate and records no payment.</p>
                  </>
                ) : (
                  <>
                    <label className="field">
                      Rent from
                      <select
                        value={values.basis ?? 'buying_price'}
                        onChange={(e) => put('basis', e.target.value)}
                        data-testid="rent-basis"
                      >
                        <option value="buying_price">
                          Buying price ÷ {board.rentRule.months} months (old devices with no price: RM{board.rentRule.noPriceMonthly} a
                          month)
                        </option>
                        <option value="rates">IT Manager's rates by device kind</option>
                      </select>
                    </label>
                    <p>Select actual devices to include. Unlinked stock and ineligible devices are not offered.</p>
                    {board.assets
                      .filter((a) => a.ownerId === values.companyId && a.billingEligible && ['in_use', 'repair'].includes(a.status))
                      .map((a) => (
                        <label className="field" key={a.id}>
                          <input
                            type="checkbox"
                            checked={ids.includes(a.id)}
                            onChange={(e) => setIds((old) => (e.target.checked ? [...old, a.id] : old.filter((id) => id !== a.id)))}
                          />
                          {a.tag} · {a.model} ({assetKindLabels[a.kind]})
                          {byPrice &&
                            (() => {
                              const r = priceRent(board, a.id, a.buyingPrice, values.period ?? '');
                              return r
                                ? ` · ${ringgit(r.cents)} a month, month ${r.monthNo} of ${board.rentRule.months}${r.basis === 'no_price' ? ' (no buying price)' : ''}`
                                : ' · paid in full';
                            })()}
                        </label>
                      ))}
                    {estimate ? (
                      <p className="notice" data-tone="info">
                        Calculated preview: {ringgit(estimate.totalCents)}
                        {estimate.rate
                          ? ` · rate version ${estimate.rate.version}, effective ${estimate.rate.effectiveOn}`
                          : " · from each device's buying price"}
                        . Server rechecks the exact assets and amounts before recording.
                      </p>
                    ) : (
                      <p className="notice" data-tone="unknown">
                        {estimateError}
                      </p>
                    )}
                  </>
                )}
              </>
            )}
            {field('Evidence reference / source document', 'evidence')}
            <div className="row it-actions">
              <button
                type="submit"
                className="btn btn-primary"
                disabled={(kind === 'rental_bill' && !estimate) || (kind === 'asset_inspection' && !board.jobs.length)}
              >
                {kind === 'rental_bill'
                  ? 'Record billing snapshot'
                  : kind === 'asset_inspection'
                    ? 'Record inspection evidence'
                    : 'Save operational record'}
              </button>
              <button type="button" className="btn" onClick={onClose}>
                Close
              </button>
            </div>
          </fieldset>
          {blocked && (
            <p>The pending identity is preserved if you leave or reload. Closing this screen does not undo a submitted record.</p>
          )}
        </form>
      )}
    </div>
  );
}
