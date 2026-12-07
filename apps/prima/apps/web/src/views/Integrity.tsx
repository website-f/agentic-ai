import { Help } from '../help';
import { useState } from 'react';
import type { ProofInput } from '@prima/core';
import { api } from '../api';
import { Chip, ErrorNotice, Kpi, Loading, dateLabel, dateTimeLabel, useAction, useLoad } from '../ui';
import { ProofPicker } from './Proof';

/**
 * Integrity checks (recheck, Fauzan 28 Nov 2026: "find the way anyone to try fool the sistem"). One screen for the checks
 * that stop the common tricks: what the bank really paid against the approved pay, a "real person" check before a new
 * staff member's first salary, the proof-of-life sample, client slip callbacks by the company manager, clock photo spot
 * checks, the office code for the day, money posts that wait for a second person, exit clearance, overpayment recovery,
 * client price revisions after a wage change, the 90-day access review and the weekly list of what was done as the CEO.
 * Samples are picked by Prima and stay the same however often the screen is opened.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
type Board = Record<string, any> & { installed: boolean; missing: string | null; roles: string[]; lastMonth: string };
const load = () => api.integrityAct('board', {}) as Promise<Board>;

function Note({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <input
      className="input"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder ?? 'Comment (required)'}
      style={{ minWidth: 220 }}
    />
  );
}

function NotInstalled({ data }: { data: Board }) {
  if (data.installed) return null;
  return (
    <div className="panel" style={{ padding: 12 }}>
      <Chip tone="unknown">Not installed yet</Chip> <span className="muted">{data.missing}</span>
    </div>
  );
}

function BankPanel({ data }: { data: Board }) {
  const act = useAction();
  const [runKey, setRunKey] = useState('');
  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState('');
  const [note, setNote] = useState('');
  const due = (data.bank?.due ?? []) as { runKind: string; runId: string; companyId: string; period: string; paidBy: string }[];
  const results = (data.bank?.results ?? []) as any[];
  // Plain CSV lines: account, amount, staff number, name. A header line has no digits in the account column and is skipped.
  const rows = () =>
    csv
      .split(/\r?\n/)
      .map((l) => l.split(',').map((x) => x.trim().replace(/^"|"$/g, '')))
      .filter((r) => r.length >= 2 && /\d/.test(r[0] ?? ''))
      .map((r) => ({ account: r[0], amount: r[1], staffNo: r[2] ?? '', name: r[3] ?? '' }));
  return (
    <div className="panel">
      <h3>What the bank paid</h3>
      <Help className="muted small">
        After a pay month is paid, another Finance person loads the bank's result file. Prima matches every line with the approved pay by
        account number and amount. Lines that differ go to the Finance Director, and ACT sees them.
      </Help>
      {due.length > 0 && (
        <div className="item">
          <select className="input" aria-label="Paid month" value={runKey} onChange={(e) => setRunKey(e.target.value)}>
            <option value="">Choose a paid month</option>
            {due.map((d) => (
              <option key={d.runId} value={`${d.runKind}|${d.runId}`}>
                {d.runKind === 'staff_pay' ? 'Staff' : 'Guard'} pay {d.period} ({d.companyId}), paid by {d.paidBy}
              </option>
            ))}
          </select>
          <input
            className="input"
            aria-label="Bank result file (CSV)"
            type="file"
            accept=".csv,text/csv"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) {
                setFileName(f.name);
                setCsv(await f.text());
              }
            }}
          />
          <div className="muted small">CSV columns: account number, amount, staff number (optional), name (optional).</div>
          <button
            className="btn btn-sm"
            disabled={act.busy || !runKey || !csv}
            onClick={() => {
              const [runKind, runId] = runKey.split('|');
              void act.run(() => api.integrityAct('bank_result', { runKind, runId, rows: rows(), fileName }), 'Bank result loaded.');
            }}
          >
            Load and match
          </button>
        </div>
      )}
      {results.map((r) => (
        <div className="item" key={r.id}>
          <Chip tone={r.problems ? 'crit' : 'ok'}>{r.problems ? `${r.problems} differ` : 'All match'}</Chip>{' '}
          <strong>
            {r.runKind === 'staff_pay' ? 'Staff' : 'Guard'} pay {r.period}
          </strong>{' '}
          <span className="muted small">
            {r.fileName}, loaded by {r.createdBy}
          </span>
          {r.problems > 0 && (
            <ul className="small">
              {r.lines
                .filter((l: any) => l.problem)
                .slice(0, 30)
                .map((l: any, k: number) => (
                  <li key={k}>
                    {l.name || l.staffNo}:{' '}
                    {l.problem === 'missing'
                      ? 'not paid by the bank'
                      : l.problem === 'extra'
                        ? `paid but not in the approved pay (RM${l.bankAmount ?? '?'}, account …${l.bankAccount4 ?? '?'})`
                        : l.problem === 'amount'
                          ? `RM${l.bankAmount} paid, RM${l.runAmount} approved`
                          : `paid to account …${l.bankAccount4 ?? '?'}, approved …${l.runAccount4 ?? '?'}`}
                  </li>
                ))}
            </ul>
          )}
          {r.review && (
            <div className="muted small">
              Reviewed by {r.review.by}: {r.review.outcome === 'refer_act' ? 'sent to ACT' : 'explained'}. {r.review.note}
            </div>
          )}
          {r.problems > 0 && !r.review && data.bank?.canReview && (
            <div>
              <Note value={note} onChange={setNote} />{' '}
              <button
                className="btn btn-sm"
                disabled={act.busy}
                onClick={() => void act.run(() => api.integrityAct('bank_review', { id: r.id, outcome: 'explained', note }), 'Recorded.')}
              >
                Explained
              </button>{' '}
              <button
                className="btn btn-sm"
                disabled={act.busy}
                onClick={() =>
                  void act.run(() => api.integrityAct('bank_review', { id: r.id, outcome: 'refer_act', note }), 'Sent to ACT.')
                }
              >
                Send to ACT
              </button>
            </div>
          )}
        </div>
      ))}
      {!due.length && !results.length && <div className="muted">No paid month waits for its bank result.</div>}
      <ErrorNotice error={act.error} />
    </div>
  );
}

function HrPanel({ data }: { data: Board }) {
  const act = useAction();
  const [note, setNote] = useState('');
  const [proof, setProof] = useState<ProofInput[]>([]);
  const [applicant, setApplicant] = useState('');
  const [op, setOp] = useState({ personId: '', amount: '', cause: '', foundOn: '' });
  const [plan, setPlan] = useState({ monthly: '', fromMonth: '', agreedOn: '' });
  const [repay, setRepay] = useState({ amount: '', ref: '', on: '' });
  const first = (data.firstPay ?? []) as any[];
  const exits = (data.exits ?? []) as any[];
  const overpays = (data.overpays ?? []) as any[];
  const hired = (data.hiredApplicants ?? []) as any[];
  return (
    <>
      <div className="panel">
        <h3>Real person before the first salary</h3>
        <Help className="muted small">
          A new office staff member's first salary waits until the HR Director confirms the person is the hired applicant of a CEO-approved
          vacancy, or has seen them in person with a photo.
        </Help>
        {first.map((p) => (
          <div className="item" key={p.personId}>
            <strong>{p.name}</strong>{' '}
            <span className="muted small">
              {p.staffNo}, joined {dateLabel(p.hiredOn)}
            </span>
            {data.canHrDirector && (
              <div>
                <select
                  className="input"
                  aria-label="How the person was checked"
                  value={applicant}
                  onChange={(e) => setApplicant(e.target.value)}
                >
                  <option value="">Seen in person (attach a photo)</option>
                  {hired
                    .filter((a) => a.companyId === p.companyId)
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        Hired applicant: {a.name}
                      </option>
                    ))}
                </select>
                {!applicant && (
                  <ProofPicker site={null} refText={`First pay ${p.staffNo}`} items={proof} onChange={setProof} documentsOnly />
                )}
                <Note value={note} onChange={setNote} />{' '}
                <button
                  className="btn btn-sm"
                  disabled={act.busy}
                  onClick={() =>
                    void act.run(
                      () =>
                        api.integrityAct(
                          'first_pay',
                          applicant
                            ? { personId: p.personId, how: 'applicant', applicantId: applicant, note }
                            : { personId: p.personId, how: 'in_person', proof, note },
                        ),
                      'Confirmed.',
                    )
                  }
                >
                  Confirm real person
                </button>
              </div>
            )}
          </div>
        ))}
        {!first.length && <div className="muted">Nobody waits.</div>}
      </div>
      <div className="panel">
        <h3>Exit clearance</h3>
        <Help className="muted small">
          Final pay waits until the leaver's Prima account is closed, devices and store items are back, and cash advances and overpayments
          are settled. The HR Director may release it earlier with a reason.
        </Help>
        {exits.map((x) => (
          <div className="item" key={x.personId}>
            <Chip tone={x.released || !x.items.length ? 'ok' : 'warn'}>
              {x.released ? 'Released' : x.items.length ? `${x.items.length} open` : 'Clear'}
            </Chip>{' '}
            <strong>{x.name}</strong> <span className="muted small">last day {dateLabel(x.lastDay)}</span>
            {x.items.length > 0 && (
              <ul className="small">
                {x.items.map((t: string) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            )}
            {!x.released && x.items.length > 0 && data.canHrDirector && (
              <div>
                <Note value={note} onChange={setNote} placeholder="Why final pay goes before the exit is clear" />{' '}
                <button
                  className="btn btn-sm"
                  disabled={act.busy}
                  onClick={() =>
                    void act.run(() => api.integrityAct('exit.release', { personId: x.personId, note }), 'Final pay released.')
                  }
                >
                  Release final pay
                </button>
              </div>
            )}
          </div>
        ))}
        {!exits.length && <div className="muted">No recent leavers.</div>}
      </div>
      <div className="panel">
        <h3>Overpayments</h3>
        <Help className="muted small">
          Pay given by mistake is recorded, agreed in writing with the staff member and repaid, or written off by the HR Director with a
          reason.
        </Help>
        <div className="item">
          <select
            className="input"
            aria-label="Staff member"
            value={op.personId}
            onChange={(e) => setOp({ ...op, personId: e.target.value })}
          >
            <option value="">Staff member</option>
            {(data.staff ?? []).map((p: any) => (
              <option key={p.personId} value={p.personId}>
                {p.name} ({p.staffNo})
              </option>
            ))}
          </select>
          <input
            className="input"
            placeholder="RM"
            value={op.amount}
            onChange={(e) => setOp({ ...op, amount: e.target.value })}
            style={{ width: 90 }}
          />
          <input className="input" type="date" value={op.foundOn} onChange={(e) => setOp({ ...op, foundOn: e.target.value })} />
          <input
            className="input"
            placeholder="What went wrong"
            value={op.cause}
            onChange={(e) => setOp({ ...op, cause: e.target.value })}
          />{' '}
          <button
            className="btn btn-sm"
            disabled={act.busy || !op.personId}
            onClick={() => void act.run(() => api.integrityAct('overpay.add', { ...op, proof }), 'Overpayment recorded.')}
          >
            Record
          </button>
        </div>
        {overpays.map((r) => {
          const paid = r.repaid.reduce((n: number, x: any) => n + x.amount, 0);
          return (
            <div className="item" key={r.id}>
              <Chip tone={r.status === 'repaid' || r.status === 'written_off' ? 'ok' : 'warn'}>{r.status}</Chip> <strong>{r.name}</strong>{' '}
              RM{r.amount.toFixed(2)}{' '}
              <span className="muted small">
                repaid RM{paid.toFixed(2)}. {r.cause}
              </span>
              {r.status === 'open' && (
                <div>
                  <input
                    className="input"
                    placeholder="RM a month"
                    value={plan.monthly}
                    onChange={(e) => setPlan({ ...plan, monthly: e.target.value })}
                    style={{ width: 100 }}
                  />
                  <input
                    className="input"
                    placeholder="From month (YYYY-MM)"
                    value={plan.fromMonth}
                    onChange={(e) => setPlan({ ...plan, fromMonth: e.target.value })}
                    style={{ width: 150 }}
                  />
                  <input
                    className="input"
                    type="date"
                    value={plan.agreedOn}
                    onChange={(e) => setPlan({ ...plan, agreedOn: e.target.value })}
                  />
                  <ProofPicker site={null} refText={`Overpayment ${r.staffNo}`} items={proof} onChange={setProof} documentsOnly />
                  <Note value={note} onChange={setNote} />{' '}
                  <button
                    className="btn btn-sm btn-decide-yes"
                    disabled={act.busy}
                    onClick={() => void act.run(() => api.integrityAct('overpay.plan', { id: r.id, ...plan, proof, note }), 'Plan agreed.')}
                  >
                    Agree the plan
                  </button>
                </div>
              )}
              {(r.status === 'open' || r.status === 'agreed') && (
                <div>
                  <input
                    className="input"
                    placeholder="RM repaid"
                    value={repay.amount}
                    onChange={(e) => setRepay({ ...repay, amount: e.target.value })}
                    style={{ width: 100 }}
                  />
                  <input
                    className="input"
                    placeholder="Payslip or receipt ref"
                    value={repay.ref}
                    onChange={(e) => setRepay({ ...repay, ref: e.target.value })}
                  />
                  <input className="input" type="date" value={repay.on} onChange={(e) => setRepay({ ...repay, on: e.target.value })} />{' '}
                  <button
                    className="btn btn-sm"
                    disabled={act.busy}
                    onClick={() => void act.run(() => api.integrityAct('overpay.repay', { id: r.id, ...repay }), 'Repayment recorded.')}
                  >
                    Record repayment
                  </button>{' '}
                  {data.canHrDirector && (
                    <button
                      data-step="final"
                      className="btn btn-sm"
                      disabled={act.busy}
                      onClick={() => void act.run(() => api.integrityAct('overpay.write_off', { id: r.id, note }), 'Written off.')}
                    >
                      Write off
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <ErrorNotice error={act.error} />
    </>
  );
}

function CompanyPanel({ data }: { data: Board }) {
  const act = useAction();
  const [note, setNote] = useState('');
  const [spokeTo, setSpokeTo] = useState('');
  const [proof, setProof] = useState<ProofInput[]>([]);
  const [rev, setRev] = useState({ accountId: '', oldRate: '', newRate: '', effectiveOn: '', cause: 'min_wage' });
  const [ref, setRef] = useState('');
  const callbacks = (data.callbacks ?? []) as any[];
  const faces = (data.faceSpots ?? []) as any[];
  const heads = (data.headcounts ?? []) as any[];
  const revs = (data.priceRevs ?? []) as any[];
  return (
    <>
      <div className="panel">
        <h3>Client slips to confirm ({data.lastMonth})</h3>
        <Help className="muted small">
          Prima picks some of last month's client slips. The company manager calls or meets the client and records who confirmed it. If you
          uploaded the slip yourself, the COO confirms it.
        </Help>
        {callbacks.map((c) => (
          <div className="item" key={c.slipKey}>
            {c.done ? (
              <Chip tone={c.done.confirmed ? 'ok' : 'crit'}>{c.done.confirmed ? 'Confirmed' : 'Not confirmed'}</Chip>
            ) : (
              <Chip tone="warn">To call</Chip>
            )}{' '}
            {c.label} <span className="muted small">uploaded by {c.uploadedBy}</span>
            {!c.done && (
              <div>
                <input
                  className="input"
                  placeholder="Who you spoke to, and their post"
                  value={spokeTo}
                  onChange={(e) => setSpokeTo(e.target.value)}
                />
                <Note value={note} onChange={setNote} />{' '}
                <button
                  className="btn btn-sm"
                  disabled={act.busy}
                  onClick={() =>
                    void act.run(
                      () =>
                        api.integrityAct('callback', {
                          companyId: c.companyId,
                          month: c.month,
                          slipKey: c.slipKey,
                          spokeTo,
                          confirmed: true,
                          note,
                        }),
                      'Confirmed.',
                    )
                  }
                >
                  Client confirmed
                </button>{' '}
                <button
                  className="btn btn-sm"
                  disabled={act.busy}
                  onClick={() =>
                    void act.run(
                      () =>
                        api.integrityAct('callback', {
                          companyId: c.companyId,
                          month: c.month,
                          slipKey: c.slipKey,
                          spokeTo,
                          confirmed: false,
                          note,
                        }),
                      'Recorded for ACT.',
                    )
                  }
                >
                  Client did not confirm
                </button>
              </div>
            )}
          </div>
        ))}
        {!callbacks.length && <div className="muted">No client slips last month.</div>}
      </div>
      <div className="panel">
        <h3>Clock photo spot check ({data.lastMonth})</h3>
        {faces.map((f) => (
          <div className="item" key={f.clockId}>
            {f.image && <img src={f.image} alt="" style={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 6 }} />}{' '}
            <strong>{f.name}</strong> <span className="muted small">{dateTimeLabel(f.at)}</span>{' '}
            {f.done ? (
              <Chip tone={f.done.same ? 'ok' : 'crit'}>{f.done.same ? 'Same person' : 'Not the same'}</Chip>
            ) : (
              <span>
                <Note value={note} onChange={setNote} />{' '}
                <button
                  className="btn btn-sm"
                  disabled={act.busy}
                  onClick={() =>
                    void act.run(
                      () => api.integrityAct('face_spot', { companyId: f.companyId, month: f.month, clockId: f.clockId, same: true, note }),
                      'Checked.',
                    )
                  }
                >
                  Same person
                </button>{' '}
                <button
                  className="btn btn-sm"
                  disabled={act.busy}
                  onClick={() =>
                    void act.run(
                      () =>
                        api.integrityAct('face_spot', { companyId: f.companyId, month: f.month, clockId: f.clockId, same: false, note }),
                      'Recorded for ACT.',
                    )
                  }
                >
                  Not the same
                </button>
              </span>
            )}
          </div>
        ))}
        {!faces.length && <div className="muted">No clock photos last month.</div>}
      </div>
      {heads.map((h) => (
        <div className="panel" key={h.id}>
          <h3>
            Proof-of-life sample {h.quarter} ({h.companyId})
          </h3>
          {h.rows.map((r: any) => (
            <div className="item" key={r.personId}>
              {r.seen ? (
                <Chip tone={r.seen.seen ? 'ok' : 'crit'}>{r.seen.seen ? 'Seen' : 'Not seen'}</Chip>
              ) : (
                <Chip tone="warn">To see</Chip>
              )}{' '}
              <strong>{r.name}</strong> <span className="muted small">{r.staffNo}</span>
              {!r.seen && (
                <div>
                  <ProofPicker site={null} refText={`Headcount ${r.staffNo}`} items={proof} onChange={setProof} documentsOnly />
                  <Note value={note} onChange={setNote} />{' '}
                  <button
                    className="btn btn-sm"
                    disabled={act.busy}
                    onClick={() =>
                      void act.run(
                        () => api.integrityAct('headcount.seen', { id: h.id, personId: r.personId, seen: true, proof, note }),
                        'Recorded.',
                      )
                    }
                  >
                    Seen today
                  </button>{' '}
                  <button
                    className="btn btn-sm"
                    disabled={act.busy}
                    onClick={() =>
                      void act.run(
                        () => api.integrityAct('headcount.seen', { id: h.id, personId: r.personId, seen: false, note }),
                        'Recorded for ACT.',
                      )
                    }
                  >
                    Not found
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      ))}
      <div className="panel">
        <h3>Client price revisions</h3>
        <Help className="muted small">
          When the minimum wage or a statutory rate goes up, record the new rate for each client, the letter sent and the client's answer.
        </Help>
        <div className="item">
          <select
            className="input"
            aria-label="Client"
            value={rev.accountId}
            onChange={(e) => setRev({ ...rev, accountId: e.target.value })}
          >
            <option value="">Client</option>
            {(data.clients ?? []).map((c: any) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            className="input"
            aria-label="Why the price changes"
            value={rev.cause}
            onChange={(e) => setRev({ ...rev, cause: e.target.value })}
          >
            <option value="min_wage">Minimum wage</option>
            <option value="statutory">Statutory rate</option>
            <option value="other">Other</option>
          </select>
          <input
            className="input"
            placeholder="Old RM"
            value={rev.oldRate}
            onChange={(e) => setRev({ ...rev, oldRate: e.target.value })}
            style={{ width: 90 }}
          />
          <input
            className="input"
            placeholder="New RM"
            value={rev.newRate}
            onChange={(e) => setRev({ ...rev, newRate: e.target.value })}
            style={{ width: 90 }}
          />
          <input className="input" type="date" value={rev.effectiveOn} onChange={(e) => setRev({ ...rev, effectiveOn: e.target.value })} />
          <Note value={note} onChange={setNote} />{' '}
          <button
            className="btn btn-sm"
            disabled={act.busy || !rev.accountId}
            onClick={() => void act.run(() => api.integrityAct('price_rev.add', { ...rev, note }), 'Price revision recorded.')}
          >
            Record
          </button>
        </div>
        {revs.map((r) => (
          <div className="item" key={r.id}>
            <Chip tone={r.status === 'accepted' ? 'ok' : r.status === 'refused' ? 'crit' : 'warn'}>{r.status}</Chip>{' '}
            <strong>{r.clientName}</strong> RM{r.oldRate.toFixed(2)} to RM{r.newRate.toFixed(2)} from {dateLabel(r.effectiveOn)}
            {r.status === 'open' && (
              <div>
                <input className="input" placeholder="Letter reference" value={ref} onChange={(e) => setRef(e.target.value)} />
                <ProofPicker site={null} refText={`Price letter ${r.clientName}`} items={proof} onChange={setProof} documentsOnly />{' '}
                <button
                  className="btn btn-sm"
                  disabled={act.busy}
                  onClick={() => void act.run(() => api.integrityAct('price_rev.sent', { id: r.id, ref, proof }), 'Letter recorded.')}
                >
                  Letter sent
                </button>
              </div>
            )}
            {(r.status === 'sent' || r.status === 'negotiating') && (
              <div>
                <ProofPicker site={null} refText={`Client answer ${r.clientName}`} items={proof} onChange={setProof} documentsOnly />
                <Note value={note} onChange={setNote} />{' '}
                {(['accepted', 'negotiating', 'refused'] as const).map((x) => (
                  <button
                    key={x}
                    className="btn btn-sm"
                    disabled={act.busy}
                    onClick={() =>
                      void act.run(() => api.integrityAct('price_rev.answer', { id: r.id, result: x, proof, note }), 'Answer recorded.')
                    }
                  >
                    {x}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
      <ErrorNotice error={act.error} />
    </>
  );
}

function OfficeCodePanel() {
  const act = useAction();
  const [code, setCode] = useState<{ day: string; code: string } | null>(null);
  return (
    <div className="panel">
      <h3>Office code for today</h3>
      <Help className="muted small">
        Show this code in the office (on a screen or paper at the door). Staff type it after clocking in, so a clock from home with a fake
        location is flagged.
      </Help>
      {code ? (
        <div style={{ fontSize: 32, letterSpacing: 6, fontWeight: 700 }}>{code.code}</div>
      ) : (
        <button
          className="btn btn-sm"
          disabled={act.busy}
          onClick={async () =>
            setCode((await act.run(() => api.integrityAct('place_code', {}) as Promise<{ day: string; code: string }>)) ?? null)
          }
        >
          Show today's code
        </button>
      )}
      <ErrorNotice error={act.error} />
    </div>
  );
}

function ActPanel({ data }: { data: Board }) {
  const act = useAction();
  const [companyId, setCompanyId] = useState('');
  const all = (data.headcountsAll ?? []) as any[];
  return (
    <div className="panel">
      <h3>Proof-of-life samples</h3>
      <Help className="muted small">
        Each quarter ACT has Prima pick a few staff and guards of a company. The company manager or the OM sees each one in person with a
        photo. Anyone not found is followed up by ACT. The other patterns are on the ACT screen.
      </Help>
      <select className="input" aria-label="Company" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
        <option value="">Company</option>
        {(data.companies ?? []).map((c: any) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>{' '}
      <button
        className="btn btn-sm"
        disabled={act.busy || !companyId}
        onClick={() => void act.run(() => api.integrityAct('headcount.start', { companyId }), 'Sample drawn.')}
      >
        Draw this quarter's sample
      </button>
      {all.map((h) => {
        const seen = h.rows.filter((r: any) => r.seen?.seen).length;
        const missing = h.rows.filter((r: any) => r.seen && !r.seen.seen).length;
        return (
          <div className="item" key={h.id}>
            <strong>
              {h.companyId} {h.quarter}
            </strong>{' '}
            <span className="muted small">
              {seen} seen, {missing} not found, {h.rows.length - seen - missing} to see
            </span>
          </div>
        );
      })}
      <ErrorNotice error={act.error} />
    </div>
  );
}

function PostsPanel({ data }: { data: Board }) {
  const act = useAction();
  const [note, setNote] = useState('');
  const asks = (data.postAsks ?? []) as any[];
  return (
    <div className="panel">
      <h3>Money posts waiting for a second person</h3>
      <Help className="muted small">
        A post that handles money, pay, stock or controlled items is set only when another of the CoS, DCoS or CEO confirms it. Confirm it
        on the Staff posts screen with the same post; refuse it here.
      </Help>
      {asks.map((r) => (
        <div className="item" key={r.id}>
          <Chip tone={r.status === 'waiting' ? 'warn' : r.status === 'done' ? 'ok' : 'neutral'}>{r.status}</Chip>{' '}
          <strong>{r.userName}</strong> to {r.postLabel}{' '}
          <span className="muted small">
            asked by {r.createdBy}: {r.reason}
          </span>
          {r.status === 'waiting' && (
            <div>
              <Note value={note} onChange={setNote} />{' '}
              <button
                className="btn btn-sm"
                disabled={act.busy}
                onClick={() =>
                  void act.run(() => api.orgPostsAct('set', { userId: r.userId, post: r.post, askId: r.id, reason: note }), 'Post set.')
                }
              >
                Confirm and set
              </button>{' '}
              <button
                className="btn btn-sm btn-decide-no"
                disabled={act.busy}
                onClick={() => void act.run(() => api.integrityAct('post_ask.step', { id: r.id, action: 'refuse', note }), 'Refused.')}
              >
                Reject
              </button>{' '}
              <button
                data-step="final"
                className="btn btn-sm"
                disabled={act.busy}
                onClick={() => void act.run(() => api.integrityAct('post_ask.step', { id: r.id, action: 'withdraw', note }), 'Withdrawn.')}
              >
                Withdraw (asker)
              </button>
            </div>
          )}
        </div>
      ))}
      {!asks.length && <div className="muted">Nothing waits.</div>}
      <ErrorNotice error={act.error} />
    </div>
  );
}

function AccessPanel({ data }: { data: Board }) {
  const act = useAction();
  const [note, setNote] = useState('');
  const list = (data.access ?? []) as any[];
  const due = list.filter((u) => u.due);
  return (
    <div className="panel">
      <h3>Prima access review (every 90 days)</h3>
      <Kpi label="Due" value={due.length} tone={due.length ? 'warn' : 'ok'} />
      {due.slice(0, 60).map((u) => (
        <div className="item" key={u.userId}>
          <strong>{u.name}</strong>{' '}
          <span className="muted small">
            {u.title}
            {u.last ? `, last reviewed ${dateLabel(u.last.slice(0, 10))}` : ', never reviewed'}
          </span>
          <div>
            <Note value={note} onChange={setNote} />{' '}
            <button
              className="btn btn-sm"
              disabled={act.busy}
              onClick={() =>
                void act.run(() => api.integrityAct('access_review', { userId: u.userId, outcome: 'keep', note }), 'Reviewed.')
              }
            >
              Keep
            </button>{' '}
            <button
              className="btn btn-sm"
              disabled={act.busy}
              onClick={() =>
                void act.run(
                  () => api.integrityAct('access_review', { userId: u.userId, outcome: 'change', note }),
                  'Recorded. Raise the change in Accounts and Access.',
                )
              }
            >
              Needs a change
            </button>
          </div>
        </div>
      ))}
      <ErrorNotice error={act.error} />
    </div>
  );
}

function CeoWeekPanel() {
  const { data, error } = useLoad(
    () =>
      api.integrityAct('ceo_week', {}) as Promise<{
        from: string;
        to: string;
        total: number;
        byKind: { kind: string; count: number }[];
        rows: { at: string; action: string; summary: string }[];
      }>,
    [],
  );
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="the CEO account's week" />;
  return (
    <div className="panel">
      <h3>Done as the CEO this week</h3>
      <Help className="muted small">
        Everything the CEO account did from {dateLabel(data.from)} to {dateLabel(data.to)}, for the Chairman, the Vice Chairman and the ACT
        Director. If something here was not done by the CEO, the account may be in someone else's hands.
      </Help>
      <Kpi label="Actions" value={data.total} />
      <div className="small">
        {data.byKind
          .slice(0, 12)
          .map((k) => `${k.kind} ${k.count}`)
          .join(', ')}
      </div>
      {data.rows.slice(0, 80).map((r, k) => (
        <div className="item small" key={k}>
          <span className="muted">{dateTimeLabel(r.at)}</span> {r.summary}
        </div>
      ))}
    </div>
  );
}

export function IntegrityView() {
  const { data, error } = useLoad(load, []);
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="the integrity checks" />;
  const has = (r: string) => data.roles.includes(r);
  return (
    <div>
      <h2>Integrity checks</h2>
      <Help className="muted">
        Checks that stop the common ways to fool Prima. Nothing here punishes anyone: a line that does not match is looked at by a person.
      </Help>
      <NotInstalled data={data} />
      {has('finance') && <BankPanel data={data} />}
      {has('hr') && <HrPanel data={data} />}
      {has('company') && <CompanyPanel data={data} />}
      {has('office_code') && <OfficeCodePanel />}
      {has('act') && <ActPanel data={data} />}
      {has('posts') && <PostsPanel data={data} />}
      {has('access') && <AccessPanel data={data} />}
      {has('ceo_week') && <CeoWeekPanel />}
      {!data.roles.length && <div className="muted">There is nothing for your post here.</div>}
    </div>
  );
}

export default IntegrityView;
