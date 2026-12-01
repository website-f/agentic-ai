import { useState } from 'react';
import { CheckCircleIcon, CircleIcon, WarningCircleIcon } from '@phosphor-icons/react';
import type { StaffPayFilingBody } from '@prima/core';
import { api, type StaffPayRunView } from '../../api';
import { Card } from '../../kit';
import { Chip, ErrorNotice, dateLabel, useAction } from '../../ui';
import { rm } from './shared';
import '../../styles/my-hr.css';

type Row = StaffPayRunView['filing']['bodies'][number];

/**
 * My HR (Fitri, 1 Dec 2026), on a staff pay run: the checklist after payday and HR's record of each submission to
 * KWSP, PERKESO and LHDN. Prima never submits or pays: HR submits on each portal and records the portal's reference
 * here; staff then see it under My details, Contributions. Only on Staff payroll (StaffPay.tsx imports it).
 */
export function RunFilings({ data }: { data: StaffPayRunView }) {
  const { run, can, filing } = data;
  const [open, setOpen] = useState<StaffPayFilingBody | null>(null);
  if (run.stage !== 'coo_approved' && run.stage !== 'paid') return null;
  const paid = run.stage === 'paid';
  const late = filing.bodies.filter((b) => b.late).length;
  const done = filing.bodies.filter((b) => b.filed).length;
  return (
    <Card
      title="Submitted to KWSP, PERKESO and LHDN"
      sub={`HR submits on each portal, then records the portal's reference here. Staff see it in My details, under Contributions. Statutory due date: ${dateLabel(filing.dueOn)} (the 15th of the next month). Prima never submits or pays these.`}
      actions={
        filing.bodies.length > 0 ? (
          <Chip tone={late ? 'crit' : done === filing.bodies.length ? 'ok' : 'warn'}>
            {late ? `${late} past due` : `${done} of ${filing.bodies.length} recorded`}
          </Chip>
        ) : undefined
      }
      flush
    >
      <ul className="hr-check">
        <li className="hr-check-row" data-state={paid ? 'done' : 'todo'}>
          <span className="hr-check-mark" aria-hidden="true">
            {paid ? <CheckCircleIcon size={20} weight="fill" /> : <CircleIcon size={20} />}
          </span>
          <span className="hr-check-main">
            <span className="hr-check-title">
              {paid ? `Payslips released to ${filing.released} staff` : 'Payslips released to staff'}
            </span>
            <span className="hr-check-meta">
              {paid
                ? 'Each person sees theirs in My details, under Payslips, and gets a notice.'
                : 'Released automatically when Finance marks the month paid.'}
            </span>
          </span>
        </li>
        {filing.bodies.map((b) => (
          <FilingRow key={b.body} row={b} runId={run.id} canFile={can.file} open={open === b.body} onOpen={(o) => setOpen(o ? b.body : null)} />
        ))}
      </ul>
    </Card>
  );
}

function FilingRow({ row: b, runId, canFile, open, onOpen }: { row: Row; runId: string; canFile: boolean; open: boolean; onOpen: (o: boolean) => void }) {
  const act = useAction();
  const today = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
  const [reference, setReference] = useState('');
  const [date, setDate] = useState(today);
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const correcting = !!b.filed;
  const state = b.filed ? 'done' : b.late ? 'late' : 'todo';
  const save = async () => {
    const ok = await act.run(
      () => api.staffPayFiled(runId, { body: b.body, reference: reference.trim(), date, note: note.trim() || undefined, reason: correcting ? reason.trim() : undefined }),
      correcting ? 'Corrected. The earlier record is kept.' : `Recorded. Staff see ${b.what} as submitted.`,
    );
    if (ok) {
      setReference('');
      setNote('');
      setReason('');
      onOpen(false);
    }
  };
  return (
    <li className="hr-check-row" data-state={state}>
      <span className="hr-check-mark" aria-hidden="true">
        {b.filed ? <CheckCircleIcon size={20} weight="fill" /> : b.late ? <WarningCircleIcon size={20} weight="fill" /> : <CircleIcon size={20} />}
      </span>
      <div className="hr-check-main">
        <span className="hr-check-title">
          {b.what} submitted to {b.to}
        </span>
        <span className="hr-check-meta">
          {b.filed ? (
            <>
              Submitted on {dateLabel(b.filed.date)} · reference <span className="mono">{b.filed.reference}</span> · recorded by {b.filed.by}
              {b.filed.corrections ? ` · corrected ${b.filed.corrections === 1 ? 'once' : `${b.filed.corrections} times`}` : ''}
            </>
          ) : b.late ? (
            `Past the due date (${dateLabel(b.dueOn)}) and not recorded yet.`
          ) : (
            `Due by ${dateLabel(b.dueOn)}. Not recorded yet.`
          )}
          {b.amount > 0 && <span className="pay-fig"> · {rm(b.amount)}</span>}
        </span>
        {open && (
          <div className="hr-file-form">
            <label className="field">
              <span className="label">Portal reference</span>
              <input className="input" maxLength={80} value={reference} onChange={(e) => setReference(e.target.value)} placeholder={`The reference ${b.to} gave`} />
            </label>
            <label className="field">
              <span className="label">Date submitted</span>
              <input className="input" type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
            <label className="field hr-file-wide">
              <span className="label">Note (optional)</span>
              <input className="input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
            {correcting && (
              <label className="field hr-file-wide">
                <span className="label">Why it is corrected</span>
                <input className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
              </label>
            )}
            <ErrorNotice error={act.error} />
            <span className="hr-file-actions">
              <button className="btn btn-primary btn-sm" disabled={act.busy || !reference.trim() || !date || (correcting && reason.trim().length < 5)} onClick={() => void save()}>
                {act.busy ? 'Saving…' : correcting ? 'Save the correction' : 'Record'}
              </button>
              <button className="btn btn-sm" onClick={() => onOpen(false)}>
                Cancel
              </button>
            </span>
          </div>
        )}
      </div>
      {canFile && !open && (
        <span className="hr-check-side">
          <button className="btn btn-sm" onClick={() => onOpen(true)}>
            {correcting ? 'Correct' : 'Record'}
          </button>
        </span>
      )}
    </li>
  );
}
