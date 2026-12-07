import { useEffect, useMemo, useReducer, useState } from 'react';
import { api } from '../api';
import { useApp } from '../App';
import { Drawer, ErrorNotice, Loading, useLoad } from '../ui';
import { DataTable } from '../DataTable';
import {
  correctionFields,
  correctionFingerprint,
  createCorrectionSession,
  decodeCorrectionBoard,
  type CorrectionBoard,
  type CorrectionRow,
} from '../it-corrections/client';
const reasons: Record<string, string> = {
  setup_required: 'Protected storage needs setup.',
  disposed_record: 'Disposed asset: separate review is required.',
  not_manual_record: 'This record is not admitted through the manual correction workflow.',
  assigned_to_other_staff: 'Only its responsible IT staff or IT Manager/Lead can correct this intake.',
  created_by_other_staff: 'Only its creator or IT Manager/Lead can correct this system.',
  completed_evidence_requires_reopen_review:
    'Recorded checklist evidence exists. Review and reopen through the checklist workflow before correcting intake details.',
};
export function ItCorrections({ mode }: { mode: 'intake' | 'systems' | 'assets' }) {
  const { me } = useApp(),
    owner = me.user.id;
  const [selected, setSelected] = useState<string | null>(null);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const { data, error, reload } = useLoad(
    async () => decodeCorrectionBoard(await api.itManualAct(owner, 'correctionBoard', {}), owner),
    [owner],
  );
  if (error)
    return (
      <section className="panel ix-sub-panel">
        <ErrorNotice error={error} />
        <button className="btn" onClick={reload}>
          Retry descriptive correction options
        </button>
      </section>
    );
  if (!data || data.userId !== owner) return <Loading what="correction options for your account" />;
  const kind = mode === 'systems' ? 'system' : mode === 'assets' ? 'asset' : 'intake',
    rows = data.rows.filter((r) => r.kind === kind),
    row = selected ? rows.find((r) => r.id === selected) : undefined;
  const close = () => {
    setSelected(null);
    reload();
  };
  return (
    <section className="panel ix-sub-panel" aria-label="Descriptive record corrections">
      <h3>Correct recorded details</h3>
      <p>
        Only the descriptive fields shown here can change, with an audit reason. Identity, company ownership, assignments, permissions,
        payments and historical receipts remain unchanged. No deletion or archive is performed. Never enter credentials.
      </p>
      <p className="small">{data.scopeNotice}</p>
      <CorrectionRecovery owner={owner} refreshToken={data} reload={reload} />
      {data.configuration !== 'ready' && <p role="status">Protected storage needs setup. Corrections are unavailable.</p>}
      {rows.length === 0 && <p>No records are available for correction in your current scope.</p>}
      {/* P107: the records as a data table; a row opens its preview and the correction button. */}
      <DataTable
        label="Records available for correction"
        stateKey="it.corrections"
        empty={<></>}
        rows={rows}
        rowKey={(r) => r.id}
        columns={[
          {
            id: 'label',
            label: 'Record',
            value: (r) => r.label || r.id,
            render: (r) => <strong>{r.label || r.id}</strong>,
            phone: 'title',
          },
          { id: 'id', label: 'Record ID', value: (r) => r.id, phone: 'sub' },
          { id: 'version', label: 'Correction version', value: (r) => r.version, sort: 'number' },
          { id: 'edit', label: 'Correction', value: (r) => (r.canEdit ? 'Available' : 'Blocked'), translate: true },
        ]}
        filters={[{ id: 'edit', label: 'Correction', value: (r) => (r.canEdit ? 'Available' : 'Blocked') }]}
        searchPlaceholder="Record or ID"
        onView={(r) => setOpenRow(r.id)}
        rowEnd={(r) =>
          !selected && r.canEdit ? (
            <button
              className="btn btn-sm"
              onClick={() => {
                setOpenRow(null);
                setSelected(r.id);
              }}
            >
              Review descriptive correction
            </button>
          ) : null
        }
      />
      {(() => {
        const r = rows.find((x) => x.id === openRow);
        return r ? (
          <Drawer title={r.label || r.id} onClose={() => setOpenRow(null)}>
            <article className="ix-item" key={r.id}>
              <strong>{r.label || r.id}</strong>
              <p>
                Record {r.id} · correction version {r.version}
              </p>
              {!r.canEdit && (
                <p>{reasons[r.blockedReason ?? ''] ?? 'Correction is blocked by current server authority or record state.'}</p>
              )}
              <CleanupPreview row={r} />
              {!selected && r.canEdit && (
                <button
                  className="btn"
                  onClick={() => {
                    setOpenRow(null);
                    setSelected(r.id);
                  }}
                >
                  Review descriptive correction
                </button>
              )}
            </article>
          </Drawer>
        ) : null;
      })()}
      {selected && row?.canEdit && data.configuration === 'ready' ? (
        <CorrectionEditor key={`${owner}:${kind}:${row.id}`} board={data} row={row} onClose={close} />
      ) : (
        selected && (
          <div>
            <p role="alert">
              This record is no longer available for correction. Previous draft details are hidden; reconcile any pending operation first.
            </p>
            <button className="btn" onClick={close}>
              Reload correction records
            </button>
          </div>
        )
      )}
    </section>
  );
}
export function CorrectionRecovery({ owner, refreshToken, reload }: { owner: string; refreshToken?: unknown; reload: () => void }) {
  const [, render] = useReducer((x) => x + 1, 0);
  const session = useMemo(
    () =>
      createCorrectionSession(
        owner,
        (a, i) => api.itManualAct(owner, a, i),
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
    <section className="ix-callout" aria-label="Pending record recovery">
      <p role="status">{s.message}</p>
      {s.pending && <p>Pending request {s.pending.requestId}. No descriptive payload is stored in this recovery marker.</p>}
      {s.phase === 'uncertain' && (
        <>
          <button className="btn" disabled={!s.pending} onClick={() => void session.recover()}>
            Check correction receipt
          </button>
          <button className="btn" disabled={!s.pending} onClick={() => void session.cancelPending()}>
            Resolve or safely close pending attempt
          </button>
        </>
      )}
      {!s.pending && (
        <button className="btn" onClick={reload}>
          Reload corrected records
        </button>
      )}
    </section>
  );
}
const labels: Record<string, string> = {
  serial: 'Serial number (empty means unknown)',
  model: 'Model (empty means unknown)',
  location: 'Location (empty means unknown)',
  warrantyTo: 'Warranty end date (optional; empty means unknown)',
  name: 'System name',
  note: 'Descriptive system note',
  on: 'Joining / leaving date',
  jobTitle: 'Job title',
  personName: 'Unlinked person display name',
};
export function CorrectionEditor({
  board: liveBoard,
  row: liveRow,
  onClose,
}: {
  board: CorrectionBoard;
  row: CorrectionRow;
  onClose: () => void;
}) {
  const [admitted] = useState(() => ({ board: liveBoard, row: liveRow, hash: correctionFingerprint(liveBoard, liveRow) })),
    { board, row } = admitted;
  const [values, setValues] = useState<Record<string, string>>(() =>
      Object.fromEntries(Object.entries(row.fields).map(([k, v]) => [k, v ?? ''])),
    ),
    [reason, setReason] = useState(''),
    [confirmed, setConfirmed] = useState(false),
    [validation, setValidation] = useState('');
  const [, render] = useReducer((x) => x + 1, 0);
  const session = useMemo(
    () =>
      createCorrectionSession(
        board.userId,
        (a, i) => api.itManualAct(board.userId, a, i),
        () => render(),
      ),
    [board.userId],
  );
  useEffect(() => {
    session.start();
    return () => session.dispose();
  }, [session]);
  const s = session.snapshot(),
    stale = admitted.hash !== correctionFingerprint(liveBoard, liveRow),
    blocked = stale || s.phase !== 'editing';
  if (liveBoard.userId !== board.userId || !liveRow.canEdit || liveBoard.configuration !== 'ready')
    return (
      <section>
        <p role="alert">Correction authority changed. Previous draft details are hidden.</p>
        <button className="btn" onClick={onClose}>
          Reload records and pending recovery
        </button>
      </section>
    );
  function submit(e: React.FormEvent) {
    e.preventDefault();
    setValidation('');
    if (blocked) return;
    try {
      if (!confirmed || reason.trim().length < 3) throw Error('Review the exact changes and enter a correction reason.');
      const fields: Record<string, string | null> = {};
      for (const key of correctionFields[row.kind])
        fields[key] = row.editableFields.includes(key) ? (key === 'warrantyTo' ? values[key] || null : values[key]) : row.fields[key];
      void session.save(row.kind, { id: row.id, expectedHash: row.expectedHash, reason: reason.trim(), ...fields });
    } catch (e) {
      setValidation(e instanceof Error ? e.message : 'Review this correction.');
    }
  }
  return (
    <section className="ix-callout" aria-label="Audited descriptive correction">
      <h4>Correct {row.label || row.id}</h4>
      <p>
        Exact record {row.id} · version {row.version}. This does not alter identity, company, access, payments or prove external work.
      </p>
      {stale && (
        <>
          <p role="alert">This record or its editable fields changed. The old draft cannot adopt the newer version.</p>
          <button className="btn" disabled={s.phase !== 'editing'} onClick={onClose}>
            Discard draft and review current record
          </button>
        </>
      )}
      {s.message && <p role="status">{s.message}</p>}
      {validation && <p role="alert">{validation}</p>}
      {s.phase === 'uncertain' && (
        <>
          <button className="btn" disabled={!s.pending} onClick={() => void session.recover()}>
            Check correction receipt
          </button>
          <button className="btn" disabled={!s.pending} onClick={() => void session.cancelPending()}>
            Resolve or safely close pending attempt
          </button>
        </>
      )}
      {s.phase === 'done' ? (
        <>
          <p>Descriptive correction saved in Prima only. Reload before another action.</p>
          <button className="btn" onClick={onClose}>
            Back to corrected records
          </button>
        </>
      ) : (
        <form onSubmit={submit}>
          <fieldset disabled={blocked} className="ix-form">
            {correctionFields[row.kind].map((key) =>
              row.editableFields.includes(key) ? (
                <label className="field" key={key}>
                  {labels[key]}
                  <input
                    type={key === 'on' || key === 'warrantyTo' ? 'date' : 'text'}
                    value={values[key]}
                    maxLength={key === 'note' ? 500 : key === 'location' ? 160 : 120}
                    required={['name', 'on', 'jobTitle', 'personName'].includes(key)}
                    onChange={(e) => {
                      setConfirmed(false);
                      setValues((v) => ({ ...v, [key]: e.target.value }));
                    }}
                  />
                </label>
              ) : (
                <p key={key}>
                  {labels[key]}: {row.fields[key] || 'Not recorded'}, read-only; separate identity or reviewed-system governance applies.
                </p>
              ),
            )}
            <label className="field">
              Correction reason / evidence comment
              <input
                value={reason}
                minLength={3}
                maxLength={500}
                required
                onChange={(e) => {
                  setConfirmed(false);
                  setReason(e.target.value);
                }}
              />
            </label>
            <label className="ix-check">
              <input type="checkbox" required checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />I reviewed these exact
              descriptive changes, including any values intentionally cleared as unknown.
            </label>
            <button className="btn btn-primary" disabled={!confirmed || reason.trim().length < 3}>
              Save audited correction
            </button>
            <button data-no-confirm type="button" className="btn" onClick={onClose}>
              Cancel unsaved correction
            </button>
          </fieldset>
          {blocked && (
            <p>Submitted operations remain recoverable. Do not clear storage or create another attempt to bypass an uncertain result.</p>
          )}
        </form>
      )}
    </section>
  );
}

const cleanupReasonLabels: Record<string, string> = {
  requires_verified_provenance_and_separate_archive_workflow:
    'Demo provenance must be verified through the separate reviewed archive workflow.',
  purchase_link: 'A purchase record is linked and must remain protected.',
  financial_and_inspection_dependencies_not_cleared: 'Financial and inspection dependencies have not been cleared.',
  access_records_present: 'Access records are linked and remain protected.',
  completed_evidence_present: 'Recorded checklist evidence remains protected.',
  immutable_request_receipts_present: 'Immutable request receipts and their history must be preserved.',
};
export function CleanupPreview({ row }: { row: CorrectionRow }) {
  return (
    <details className="ix-item ix-details">
      <summary>Data cleanup preview, read-only</summary>
      <p>
        Provenance: UNKNOWN.{' '}
        {row.cleanup.entryOrigin === 'manual'
          ? 'Manual entry is recorded, but that does not establish whether this is real or test data.'
          : 'Legacy or imported origin does not establish whether this is real or test data.'}
      </p>
      <p>
        Dependency review is incomplete. This record is not eligible for archive or deletion. Existing IDs, account permissions, company
        records, audit history and receipts remain protected.
      </p>
      <ul>
        {row.cleanup.reasons.map((reason) => (
          <li key={reason}>{cleanupReasonLabels[reason] ?? 'A protected dependency needs review.'}</li>
        ))}
      </ul>
      <p>
        Staff may prepare evidence for independent IT Lead review when the separate archive workflow is available. This preview does not
        classify, archive, delete or send any data.
      </p>
    </details>
  );
}
