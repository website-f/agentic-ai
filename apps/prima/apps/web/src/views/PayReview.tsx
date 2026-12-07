import { useState } from 'react';
import { Named } from '../named';
import { api, type StaffPayBoard } from '../api';
import { Chip, ErrorNotice, Kpi, Loading, dateTimeLabel, useAction, useLoad, type Tone } from '../ui';
import { Kpis } from '../kpis';
import { rm } from '../money';

/**
 * Flow gap 7 (Fauzan, 28 Nov 2026 "All 9 gaps"): the yearly pay review of one employer. HR sets each office staff
 * member's increment and bonus against the budget, the Chief of Staff or the Deputy approves with a comment (never the
 * person who prepared it), the Vice Chairman's consent is recorded, then HR applies the increments to basic pay from the
 * effective month. The bonus is paid in that month's staff payroll as its own line (EPF and PCB; not SOCSO, EIS or HRD).
 */
const STATUS: Record<string, [Tone, string]> = {
  draft: ['neutral', 'With HR'],
  submitted: ['warn', 'With the HR Director'],
  approved: ['warn', 'Waiting for the Vice Chairman'],
  consented: ['info', 'Ready to apply'],
  applied: ['ok', 'Applied'],
};

export function PayReviewPanel({ data }: { data: StaffPayBoard }) {
  const [companyId, setCompanyId] = useState(data.employers[0]?.companyId ?? '');
  const [year, setYear] = useState(data.period.slice(0, 4));
  if (!data.employers.length) return <div className="empty">No employers to review.</div>;
  return (
    <section className="card">
      <h3>Yearly pay review</h3>
      <p className="muted small">
        HR sets each person's increment and bonus against the budget, the HR Director approves, the Vice Chairman consents, then HR applies
        the increments from the month they start. The bonus is paid in that month's payroll.
      </p>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <Named label="Employer">
          <select className="input" aria-label="Employer" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
            {data.employers.map((e) => (
              <option key={e.companyId} value={e.companyId}>
                {e.companyName}
              </option>
            ))}
          </select>
        </Named>
        <Named label="Year">
          <input
            className="input"
            style={{ maxWidth: 90 }}
            aria-label="Year"
            inputMode="numeric"
            value={year}
            onChange={(e) => setYear(e.target.value.replace(/\D/g, '').slice(0, 4))}
          />
        </Named>
      </div>
      {companyId && year.length === 4 && <Review companyId={companyId} year={year} />}
    </section>
  );
}

function Review({ companyId, year }: { companyId: string; year: string }) {
  const { data, error } = useLoad(() => api.payReview(companyId, year), [companyId, year]);
  const act = useAction();
  const [period, setPeriod] = useState(`${Number(year) + 1}-01`);
  const [budgetInc, setBudgetInc] = useState('');
  const [budgetBonus, setBudgetBonus] = useState('');
  const [over, setOver] = useState('');
  const [note, setNote] = useState('');
  const [how, setHow] = useState('meeting');
  const [givenOn, setGivenOn] = useState('');
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="the pay review" />;
  if (!data.installed) return <div className="empty">The yearly pay review is not switched on yet. Ask IT.</div>;
  const r = data.review;
  const can = data.can!;
  const step = (action: Parameters<typeof api.payReviewAct>[2], body: Record<string, unknown>, done: string) =>
    act
      .run(() => api.payReviewAct(companyId, year, action, body), done)
      .then((x) => {
        if (x) setNote('');
      });
  if (!r)
    return (
      <div style={{ marginTop: 8 }}>
        <div className="muted small">No {year} review yet.</div>
        {can.open && (
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
            <Named label="Increments start (YYYY-MM)">
              <input
                className="input"
                style={{ maxWidth: 110 }}
                aria-label="Increments start"
                value={period}
                onChange={(e) => setPeriod(e.target.value)}
              />
            </Named>
            <Named label="Increments budget a month, RM">
              <input
                className="input"
                style={{ maxWidth: 140 }}
                inputMode="decimal"
                aria-label="Increments budget a month"
                value={budgetInc}
                onChange={(e) => setBudgetInc(e.target.value)}
              />
            </Named>
            <Named label="Bonus budget, RM">
              <input
                className="input"
                style={{ maxWidth: 140 }}
                inputMode="decimal"
                aria-label="Bonus budget"
                value={budgetBonus}
                onChange={(e) => setBudgetBonus(e.target.value)}
              />
            </Named>
            <button
              className="btn btn-primary btn-sm"
              disabled={act.busy}
              onClick={() =>
                step(
                  'open',
                  { effectivePeriod: period, budgetIncrement: budgetInc, budgetBonus },
                  'Pay review opened with every office staff member.',
                )
              }
            >
              Open the review
            </button>
          </div>
        )}
        <ErrorNotice error={act.error} />
      </div>
    );
  const t = data.totals!;
  return (
    <div style={{ marginTop: 8 }}>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <Chip tone={STATUS[r.status][0]}>{STATUS[r.status][1]}</Chip>
        <span className="muted small">
          Increments start {r.effectivePeriod}. Prepared by {r.prepared.by}.
        </span>
      </div>
      <Kpis>
        <Kpi
          label="Increments a month"
          value={rm(t.increment)}
          note={`budget ${rm(r.budgetIncrement)}`}
          tone={t.overIncrement ? 'crit' : 'ok'}
        />
        <Kpi label="Bonus" value={rm(t.bonus)} note={`budget ${rm(r.budgetBonus)}`} tone={t.overBonus ? 'crit' : 'ok'} />
        <Kpi label="Staff with a change" value={t.people} note={`of ${r.lines.length}`} />
      </Kpis>
      {r.overBudgetReason && <div className="muted small">Over budget because: {r.overBudgetReason}</div>}
      {r.returns.map((x, i) => (
        <div key={i} className="muted small">
          Sent back by {x.by} ({dateTimeLabel(x.at)}): {x.note}
        </div>
      ))}
      {r.approved && (
        <div className="muted small">
          Approved by {r.approved.by}: {r.approved.note}
        </div>
      )}
      {r.vc && (
        <div className="muted small">
          Vice Chairman consent ({r.vc.how}, {r.vc.givenOn}), recorded by {r.vc.by}: {r.vc.note}
        </div>
      )}
      <div className="list">
        {r.lines.map((l) => (
          <Line
            key={l.personId}
            line={l}
            edit={can.edit}
            onSave={(increment, bonus, n) => step('line', { personId: l.personId, increment, bonus, note: n }, `${l.staffNo} saved.`)}
            busy={act.busy}
          />
        ))}
      </div>
      <ErrorNotice error={act.error} />
      {can.submit && (
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          {(t.overIncrement || t.overBonus) && (
            <Named label="Why it is over the budget">
              <input className="input" aria-label="Why it is over the budget" value={over} onChange={(e) => setOver(e.target.value)} />
            </Named>
          )}
          <button
            className="btn btn-primary btn-sm"
            disabled={act.busy}
            onClick={() => step('submit', { overBudgetReason: over }, 'Sent to the HR Director.')}
          >
            Send to the HR Director
          </button>
        </div>
      )}
      {can.decide && (
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <Named label="Comment">
            <input className="input" aria-label="Comment" value={note} onChange={(e) => setNote(e.target.value)} />
          </Named>
          <button
            className="btn btn-primary btn-sm"
            disabled={act.busy || note.trim().length < 3}
            onClick={() => step('approve', { note }, 'Approved. The Vice Chairman consents next.')}
          >
            Approve
          </button>
          <button
            className="btn btn-sm"
            disabled={act.busy || note.trim().length < 3}
            onClick={() => step('return', { note }, 'Sent back to HR.')}
          >
            Send back to HR
          </button>
        </div>
      )}
      {can.consent && (
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <Named label="How the Vice Chairman consented">
            <select className="input" aria-label="How the Vice Chairman consented" value={how} onChange={(e) => setHow(e.target.value)}>
              <option value="app">In the app</option>
              <option value="call">By call</option>
              <option value="meeting">In a meeting</option>
              <option value="letter">By letter</option>
            </select>
          </Named>
          <Named label="Day of the consent">
            <input
              className="input"
              type="date"
              aria-label="Day of the consent"
              value={givenOn}
              onChange={(e) => setGivenOn(e.target.value)}
            />
          </Named>
          <Named label="What the Vice Chairman said">
            <input className="input" aria-label="What the Vice Chairman said" value={note} onChange={(e) => setNote(e.target.value)} />
          </Named>
          <button
            className="btn btn-primary btn-sm"
            disabled={act.busy || note.trim().length < 3 || !givenOn}
            onClick={() => step('consent', { how, givenOn, note }, 'Consent recorded. HR applies the increments from the start month.')}
          >
            Record consent
          </button>
        </div>
      )}
      {can.apply && (
        <button
          className="btn btn-primary btn-sm"
          disabled={act.busy}
          onClick={() => step('apply', {}, "Increments applied to basic pay. The bonus is paid in that month's payroll.")}
        >
          Apply the increments
        </button>
      )}
    </div>
  );
}

function Line({
  line,
  edit,
  busy,
  onSave,
}: {
  line: {
    personId: string;
    staffNo: string;
    name: string;
    score: number | null;
    basic: number;
    increment: number;
    bonus: number;
    note: string;
  };
  edit: boolean;
  busy: boolean;
  onSave: (increment: string, bonus: string, note: string) => void;
}) {
  const [inc, setInc] = useState(String(line.increment || ''));
  const [bonus, setBonus] = useState(String(line.bonus || ''));
  const [note, setNote] = useState(line.note);
  return (
    <div className="list-item" style={{ flexWrap: 'wrap', gap: 6 }}>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ fontWeight: 600 }}>
          {line.staffNo} · {line.name}
        </div>
        <div className="muted small">
          Basic {rm(line.basic)} · appraisal {line.score == null ? 'not closed' : line.score}
          {!edit && ` · increment ${rm(line.increment)} a month · bonus ${rm(line.bonus)}`}
          {line.note ? ` · ${line.note}` : ''}
        </div>
      </div>
      {edit && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <input
            className="input"
            style={{ maxWidth: 110 }}
            inputMode="decimal"
            aria-label={`Increment for ${line.name}`}
            placeholder="Increment, RM"
            value={inc}
            onChange={(e) => setInc(e.target.value)}
          />
          <input
            className="input"
            style={{ maxWidth: 110 }}
            inputMode="decimal"
            aria-label={`Bonus for ${line.name}`}
            placeholder="Bonus, RM"
            value={bonus}
            onChange={(e) => setBonus(e.target.value)}
          />
          <input
            className="input"
            style={{ maxWidth: 160 }}
            aria-label={`Note for ${line.name}`}
            placeholder="Note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <button className="btn btn-sm" disabled={busy} onClick={() => onSave(inc || '0', bonus || '0', note)}>
            Save
          </button>
        </div>
      )}
    </div>
  );
}
