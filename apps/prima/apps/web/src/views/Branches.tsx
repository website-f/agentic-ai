import { Help } from '../help';
import { Named } from '../named';
import { useState } from 'react';
import {
  BRANCH_APPROVER_LABEL,
  BRANCH_COST_KINDS,
  BRANCH_COST_LABEL,
  TERMINATION_LABEL,
  TERMINATION_STEPS,
  type BranchModel,
} from '@prima/core';
import { api, type BranchBoard, type BranchJv } from '../api';
import { Chip, Drawer, ErrorNotice, Kpi, Loading, dateLabel, dateTimeLabel, useAction, useLoad } from '../ui';
import { Kpis } from '../kpis';
import { rm } from '../money';

/**
 * Branches (V11, V12, V12.1). A branch sits inside its licensed company. The company manager approves each month's
 * settlement under the signed agreement and reviews what the branch did; PWVSB sees anything left unreviewed.
 */

type Row = BranchBoard['rows'][number];

const MODEL: Record<BranchModel, string> = {
  A: 'Model A: company keeps a signed % of billing',
  B: 'Model B: salaried Branch Manager',
  C: 'Model C: company keeps a signed % of net profit',
};

/**
 * Workflow recheck M6 (2 Dec 2026): the same prospect worked by two branches (or a branch and head office), for the
 * company manager to settle. A Branch Manager is not shown other branches' leads.
 */
function LeadClashes({ companyId }: { companyId: string }) {
  const { data } = useLoad(() => api.branchLeadClaims(companyId).catch(() => null), [companyId]);
  if (!data || !data.clashes.length) return null;
  return (
    <div className="notice" data-tone="warn" data-lead-clashes>
      <strong>One client chased by two branches:</strong>
      {data.clashes.map((c) => (
        <div key={c.prospect} className="small">
          {c.prospect}: {c.leads.map((l) => `${l.branch} (${l.ref}, ${l.owner}, ${l.stage})`).join(' and ')}
        </div>
      ))}
    </div>
  );
}

export function BranchesView() {
  const { data, error } = useLoad(() => api.branchBoard(), []);
  const [open, setOpen] = useState<string | null>(null);
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="branches" />;
  const waiting = data.rows.reduce((n, r) => n + r.queue.length, 0);
  const late = data.rows.reduce((n, r) => n + r.queue.filter((q) => q.level).length, 0);
  const held = data.rows.filter((r) => r.settlement?.status === 'draft' && r.holds.length).length;
  const toApprove = data.rows.filter((r) => r.canApprove).length;
  const row = data.rows.find((r) => r.branch.id === open) ?? null;
  const companies = [...new Set(data.rows.map((r) => r.companyName))];
  return (
    <div className="page">
      <div className="page-head">
        <h1>Branches</h1>
        <p className="muted">
          A branch works inside its licensed company: same licence, employer and accounts. The company approves each month's settlement
          under the signed agreement and reviews every branch action. A month prepared from SQL Account lines shows its references; older
          test months are marked as not prepared from SQL. Prima records payments; it never makes them.
        </p>
      </div>
      {data.canAdd.length > 0 && <AddBranch companies={data.canAdd} />}
      <Kpis>
        <Kpi label={`${data.prev} settlements to approve`} value={toApprove} tone={toApprove ? 'warn' : 'ok'} />
        <Kpi label="Settlements held" value={held} tone={held ? 'crit' : 'ok'} note="Agreement, bank, wages or licence" />
        <Kpi label="Branch actions to review" value={waiting} tone={waiting ? 'warn' : 'ok'} />
        <Kpi label={`Not reviewed in ${data.rule.reviewDays} days`} value={late} tone={late ? 'crit' : 'ok'} />
      </Kpis>
      {companies.map((name) => (
        <section key={name} className="panel">
          <div className="panel-head">
            <h3>{name}</h3>
          </div>
          <LeadClashes companyId={data.rows.find((r) => r.companyName === name)!.branch.companyId} />
          <div className="list">
            {data.rows
              .filter((r) => r.companyName === name)
              .map((r) => (
                <button
                  key={r.branch.id}
                  className="list-item"
                  style={{ width: '100%', textAlign: 'left', flexWrap: 'wrap', gap: 6 }}
                  onClick={() => setOpen(r.branch.id)}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600 }}>{r.branch.name}</div>
                    <div className="muted small">
                      {r.agreement ? `Model ${r.agreement.model} · ${r.agreement.managerName}` : 'No signed agreement'} · {r.sites} sites
                      {r.split ? ` · company ${rm(r.split.companyShare)}` : ''}
                      {r.queue.length ? ` · ${r.queue.length} to review` : ''}
                      {r.purchasesAwaiting
                        ? ` · ${r.purchasesAwaiting} request${r.purchasesAwaiting === 1 ? '' : 's'} (purchases or expenses) to decide`
                        : ''}
                    </div>
                  </div>
                  <Chip tone={r.status === 'proposed' ? 'warn' : r.holds.length ? 'crit' : r.canApprove ? 'warn' : 'ok'}>
                    {r.status === 'proposed'
                      ? 'Proposed'
                      : r.status === 'closed'
                        ? 'Closed'
                        : r.status === 'step_in'
                          ? 'Company stepped in'
                          : r.status === 'terminating'
                            ? 'Closing'
                            : r.holds.length
                              ? 'Held'
                              : r.canApprove
                                ? 'To approve'
                                : r.settlement?.status === 'approved'
                                  ? 'Approved'
                                  : 'In order'}
                  </Chip>
                </button>
              ))}
          </div>
        </section>
      ))}
      {row && <BranchDrawer row={row} onClose={() => setOpen(null)} />}
    </div>
  );
}

function BranchDrawer({ row: r, onClose }: { row: Row; onClose: () => void }) {
  const act = useAction();
  void act;
  const [agreementForm, setAgreementForm] = useState(false);
  const [settleNote, setSettleNote] = useState('');
  const s = r.settlement;
  const sp = r.split;
  const manager = r.role === 'manager';
  return (
    <Drawer title={r.branch.name} sub={`${r.companyName} · ${r.sites} sites · ${r.liveContracts} live contracts`} onClose={onClose}>
      <ErrorNotice error={act.error} />
      <SetupPanel row={r} />
      <BusinessCasePanel row={r} />
      {r.treasury && <TreasuryPanel row={r} />}
      {(r.agreement?.model === 'A' || r.agreement?.model === 'C') && <JvPanel row={r} />}
      {r.agreement?.model === 'B' && <SalariedPanel row={r} />}
      <section className="panel">
        <div className="panel-head">
          <h3>Agreement</h3>
          {manager && (
            <button className="btn btn-sm" onClick={() => setAgreementForm(!agreementForm)}>
              New signed version
            </button>
          )}
        </div>
        {r.agreement ? (
          <div className="list">
            <div className="list-item">
              <span>{MODEL[r.agreement.model]}</span>
              <span>
                {r.agreement.model === 'A' &&
                  (r.agreement.companyBillingSharePct != null ? `${r.agreement.companyBillingSharePct}%` : 'No % signed')}
                {r.agreement.model === 'C' &&
                  (r.agreement.companyNetProfitSharePct != null ? `${r.agreement.companyNetProfitSharePct}%` : 'No % signed')}
                {r.agreement.model === 'C' && r.agreement.managerSalary != null && ` + salary ${rm(r.agreement.managerSalary)} a month`}
                {r.agreement.model === 'B' &&
                  (r.agreement.managerSalary != null ? `${rm(r.agreement.managerSalary)} a month` : 'No salary signed')}
              </span>
            </div>
            <div className="muted small">
              v{r.agreement.version} from {dateLabel(r.agreement.effectiveFrom)} · {r.agreement.managerName} (
              {r.agreement.managerKind === 'employee' ? 'employee' : 'partner company'}) · {r.agreement.signedRef}
            </div>
          </div>
        ) : (
          <div className="empty">No signed agreement on record.</div>
        )}
        {agreementForm && <AgreementForm branchId={r.branch.id} current={r.agreement} onDone={() => setAgreementForm(false)} />}
        {r.canSetFee && <FeeForm row={r} />}
        {r.canSetSalary && <SalaryForm row={r} />}
      </section>
      {s && sp && (
        <section className="panel">
          <div className="panel-head">
            <h3>{s.period} settlement</h3>
            <Chip tone={r.holds.length ? 'crit' : s.status === 'draft' ? 'warn' : 'ok'}>
              {r.holds.length ? 'Held' : s.status === 'draft' ? 'To approve' : `Approved by ${s.approvedBy}`}
            </Chip>
          </div>
          <div className="list">
            <div className="list-item">
              <span>Billing</span>
              <span>{rm(s.billing)}</span>
            </div>
            <div className="list-item">
              <span>Wages, statutory and other costs</span>
              <span>({rm(sp.costs)})</span>
            </div>
            <div className="list-item">
              <span>Branch net</span>
              <span>{rm(sp.net)}</span>
            </div>
            {r.margin?.low && (
              <div className="notice" data-tone="warn">
                {r.margin.period}: profit {r.margin.pct == null ? 'with no billing' : `${r.margin.pct}% of billing`}, under {r.lowMarginPct}
                %. Flagged to the CEO.
              </div>
            )}
            <div className="list-item" style={{ fontWeight: 700 }}>
              <span>{sp.model === 'B' ? 'Company keeps the whole result' : `Company keeps${sp.pct != null ? ` (${sp.pct}%)` : ''}`}</span>
              <span>{rm(sp.companyShare)}</span>
            </div>
            {sp.model === 'B' ? (
              <div className="list-item">
                <span>
                  {r.agreement?.managerKind === 'partner_company'
                    ? 'Partner company fixed amount, by its invoice (in the costs above)'
                    : 'Branch Manager salary, paid through payroll (in the costs above)'}
                </span>
                <span>
                  {s.managerSalary ? rm(s.managerSalary.paid) : s.lines?.length ? 'Not on this month' : 'Test figures, no salary line'}
                </span>
              </div>
            ) : (
              <div className="list-item">
                <span>Branch Manager</span>
                <span>{rm(sp.managerShare)}</span>
              </div>
            )}
            {s.managerSalary && s.managerSalary.paid !== s.managerSalary.signed && (
              <div className="notice" data-tone="warn">
                Salary this month {rm(s.managerSalary.paid)} against the signed {rm(s.managerSalary.signed)}: {s.managerSalary.note}
              </div>
            )}
            {sp.shortfall > 0 && (
              <div className="notice" data-tone="warn">
                Shortfall {rm(sp.shortfall)}: costs ran past the manager's part. Wages are paid in full; the company covers it and records
                it against the manager.
              </div>
            )}
          </div>
          {r.holds.map((h) => (
            <div key={h} className="notice" data-tone="crit">
              {h}
            </div>
          ))}
          {r.canApprove && <ApproveSettlement id={s.id} />}
          <p className="muted small">
            {sp.model === 'B'
              ? 'Wages are never held. The manager has no share and the company keeps the result; the Finance Director decides any payout.'
              : 'Wages are never held. A hold stops only the payout of the shares.'}
          </p>
        </section>
      )}
      <MonthsPanel row={r} />
      {(r.role === 'manager' || r.role === 'view') && <ClosePanel row={r} />}
      <section className="panel">
        <div className="panel-head">
          <h3>Branch actions to review</h3>
        </div>
        <div className="list">
          {r.queue.length === 0 && <div className="empty">Nothing waiting.</div>}
          {r.queue.map((q) => (
            <ActionLine key={q.action.id} q={q} canDecide={manager} />
          ))}
          {r.reviewed.map((a) => (
            <div key={a.id} className="muted small">
              {a.title}: {a.status} by {a.reviewedBy}
              {a.note ? ` (${a.note})` : ''}
            </div>
          ))}
        </div>
      </section>
    </Drawer>
  );
}

function ActionLine({ q, canDecide }: { q: Row['queue'][number]; canDecide: boolean }) {
  const act = useAction();
  const [note, setNote] = useState('');
  const a = q.action;
  return (
    <div className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0 }}>
          <div>{a.title}</div>
          <div className="muted small">
            {a.control === 'C' ? 'Needs the company first' : 'Done by the branch, company may reverse'} · {a.by} · {dateTimeLabel(a.at)}
            {a.amount != null ? ` · ${rm(a.amount)}` : ''}
          </div>
        </div>
        <Chip tone={q.level ? 'crit' : 'warn'}>{q.level ? `${q.age} days, with ${q.level}` : `${q.age} day${q.age === 1 ? '' : 's'}`}</Chip>
      </div>
      {canDecide && (
        <>
          <Named label="Note">
            <input
              className="input"
              aria-label="Note"
              placeholder="Comment (needed to accept or reverse)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Named>
          <div className="row" style={{ gap: 6 }}>
            <button
              className="btn btn-sm"
              disabled={act.busy || !note.trim()}
              onClick={() => act.run(() => api.reviewBranchAction(a.id, 'accepted', note), 'Accepted.')}
            >
              {a.control === 'C' ? 'Approve' : 'Accept'}
            </button>
            <button
              className="btn btn-sm"
              disabled={act.busy || !note.trim()}
              onClick={() => act.run(() => api.reviewBranchAction(a.id, 'reversed', note), 'Reversed.')}
            >
              {a.control === 'C' ? 'Refuse' : 'Reverse'}
            </button>
          </div>
          <ErrorNotice error={act.error} />
        </>
      )}
    </div>
  );
}

function AgreementForm({ branchId, current, onDone }: { branchId: string; current: Row['agreement']; onDone: () => void }) {
  const act = useAction();
  const [model, setModel] = useState<BranchModel>(current?.model ?? 'A');
  const [from, setFrom] = useState('');
  const [pct, setPct] = useState('');
  const [salary, setSalary] = useState('');
  const [name, setName] = useState(current?.managerName ?? '');
  const [kind, setKind] = useState<'employee' | 'partner_company'>(current?.managerKind ?? 'partner_company');
  const [ref, setRef] = useState('');
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
      <Named label="Model">
        <select className="select" aria-label="Model" value={model} onChange={(e) => setModel(e.target.value as BranchModel)}>
          {(['A', 'B', 'C'] as const).map((m) => (
            <option key={m} value={m}>
              {MODEL[m]}
            </option>
          ))}
        </select>
      </Named>
      {model === 'B' ? (
        <Named label="Salary">
          <input
            className="input"
            inputMode="decimal"
            aria-label="Salary"
            placeholder="RM a month (empty: from the staff record)"
            value={salary}
            onChange={(e) => setSalary(e.target.value)}
          />
        </Named>
      ) : (
        <Named label="Percentage">
          <input
            className="input"
            inputMode="decimal"
            aria-label="Percentage"
            placeholder="Signed % the company keeps"
            value={pct}
            onChange={(e) => setPct(e.target.value)}
          />
        </Named>
      )}
      <Named label="Branch Manager">
        <input className="input" aria-label="Branch Manager" value={name} onChange={(e) => setName(e.target.value)} />
      </Named>
      <Named label="Manager is">
        <select
          className="select"
          aria-label="Manager is"
          value={kind}
          onChange={(e) => setKind(e.target.value as 'employee' | 'partner_company')}
        >
          <option value="partner_company">Partner company</option>
          <option value="employee">Employee</option>
        </select>
      </Named>
      <label className="small muted" htmlFor="ag-from">
        Starts on the first day of a month, after the last settled month
      </label>
      <input id="ag-from" className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
      <Named label="Signed agreement reference">
        <input
          className="input"
          aria-label="Signed agreement reference"

          value={ref}
          onChange={(e) => setRef(e.target.value)}
        />
      </Named>
      <button
        className="btn btn-primary btn-sm"
        disabled={act.busy || !from || !ref.trim() || !name.trim()}
        onClick={async () => {
          const ok = await act.run(
            () =>
              api.addBranchAgreement(branchId, {
                effectiveFrom: from,
                model,
                managerName: name,
                managerKind: kind,
                pct: model === 'B' ? null : Number(pct),
                managerSalary: model === 'B' ? Number(salary) : null,
                signedRef: ref,
              }),
            'Agreement recorded.',
          );
          if (ok) onDone();
        }}
      >
        Save version
      </button>
      <ErrorNotice error={act.error} />
    </div>
  );
}

function ApproveSettlement({ id }: { id: string }) {
  const act = useAction();
  const [note, setNote] = useState('');
  return (
    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
      <Named label="Approval comment">
        <input
          className="input"
          aria-label="Approval comment"
          placeholder="Comment (needed)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </Named>
      <button
        className="btn btn-primary btn-sm btn-decide-yes"
        disabled={act.busy || note.trim().length < 3}
        onClick={() => act.run(() => api.approveBranchSettlement(id, note), 'Settlement approved.')}
      >
        Approve settlement
      </button>
      <ErrorNotice error={act.error} />
    </div>
  );
}

const STATES = [
  'Johor',
  'Kedah',
  'Kelantan',
  'Melaka',
  'Negeri Sembilan',
  'Pahang',
  'Perak',
  'Perlis',
  'Pulau Pinang',
  'Sabah',
  'Sarawak',
  'Selangor',
  'Terengganu',
  'Kuala Lumpur',
  'Labuan',
  'Putrajaya',
];

function AddBranch({ companies }: { companies: BranchBoard['canAdd'] }) {
  const act = useAction();
  const [show, setShow] = useState(false);
  const [f, setF] = useState({ companyId: companies[0]?.id ?? '', name: '', state: 'Selangor', model: 'A' as BranchModel });
  if (!show)
    return (
      <button className="btn btn-sm" onClick={() => setShow(true)}>
        Propose a new branch
      </button>
    );
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Propose a new branch</h3>
      </div>
      <Help className="muted small">
        It starts as proposed. You activate it once the signed agreement, KDN and council references, insurance, the SQL project code and a
        verified company bank account are on record.
      </Help>
      <div style={{ display: 'grid', gap: 6 }}>
        {companies.length > 1 && (
          <Named label="Company">
            <select className="select" aria-label="Company" value={f.companyId} onChange={(e) => setF({ ...f, companyId: e.target.value })}>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Named>
        )}
        <Named label="Branch name">
          <input className="input" aria-label="Branch name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Named>
        <Named label="State">
          <select className="select" aria-label="State" value={f.state} onChange={(e) => setF({ ...f, state: e.target.value })}>
            {STATES.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </Named>
        <Named label="Model">
          <select
            className="select"
            aria-label="Model"
            value={f.model}
            onChange={(e) => setF({ ...f, model: e.target.value as BranchModel })}
          >
            {(['A', 'B', 'C'] as const).map((m) => (
              <option key={m} value={m}>
                {MODEL[m]}
              </option>
            ))}
          </select>
        </Named>
        <button
          className="btn btn-primary btn-sm"
          disabled={act.busy || f.name.trim().length < 3}
          onClick={async () => {
            if (await act.run(() => api.addBranch(f.companyId, { name: f.name, state: f.state, model: f.model }), 'Branch proposed.'))
              setShow(false);
          }}
        >
          Propose
        </button>
        <ErrorNotice error={act.error} />
      </div>
    </section>
  );
}

const ACCOUNT_KIND: Record<string, string> = {
  company_branch_bank: "Company's own bank account for the branch",
  project_ledger: 'SQL Account project ledger',
  partner_entity: "Partner's own business account (manager's fee only)",
};

function SetupPanel({ row: r }: { row: Row }) {
  const act = useAction();
  const b = r.branch;
  const staff = r.role === 'manager' || r.role === 'staff';
  const [refs, setRefs] = useState({
    kdnRef: b.setup?.kdnRef ?? '',
    premisesRef: b.setup?.premisesRef ?? '',
    insuranceRef: b.setup?.insuranceRef ?? '',
  });
  const [code, setCode] = useState(b.setup?.sqlProjectCode ?? '');
  const [acct, setAcct] = useState({
    kind: 'company_branch_bank',
    holder: r.companyName,
    bank: '',
    last4: '',
    ssmRegNo: '',
    signatories: '',
  });
  const [verifyNote, setVerifyNote] = useState('');
  const [activateNote, setActivateNote] = useState('');
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Papers and accounts</h3>
        <Chip tone={r.status === 'proposed' ? 'warn' : 'ok'}>{r.status === 'proposed' ? 'Proposed' : r.status}</Chip>
      </div>
      {r.activationGaps.length > 0 && (
        <div className="notice" data-tone="warn">
          Before activation: {r.activationGaps.join('; ')}.
        </div>
      )}
      <div className="list">
        <div className="list-item">
          <span>KDN approval</span>
          <span>{b.setup?.kdnRef ?? 'Not recorded'}</span>
        </div>
        <div className="list-item">
          <span>Premises or council licence</span>
          <span>{b.setup?.premisesRef ?? 'Not recorded'}</span>
        </div>
        <div className="list-item">
          <span>Insurance</span>
          <span>{b.setup?.insuranceRef ?? 'Not recorded'}</span>
        </div>
        <div className="list-item">
          <span>SQL Account project code</span>
          <span>{b.setup?.sqlProjectCode ? `${b.setup.sqlProjectCode} (${b.setup.sqlProjectCodeBy})` : 'Finance to set'}</span>
        </div>
        <div className="list-item">
          <span>Legal employer</span>
          <span>{b.setup?.legalEmployer ?? 'Not confirmed'}</span>
        </div>
        {(b.accounts ?? []).map((a) => (
          <div key={a.id} className="list-item" style={{ flexWrap: 'wrap', gap: 6 }}>
            <span>
              {ACCOUNT_KIND[a.kind]}: {a.holder}
              {a.last4 ? ` · ${a.bank} …${a.last4}` : ''}
            </span>
            {a.verifiedBy ? (
              <Chip tone="ok">Verified by {a.verifiedBy}</Chip>
            ) : r.finance ? (
              <span className="row" style={{ gap: 4 }}>
                <Named label="Checked against">
                  <input
                    className="input"
                    aria-label="Checked against"
                    placeholder="Checked against (bank letter)"
                    value={verifyNote}
                    onChange={(e) => setVerifyNote(e.target.value)}
                  />
                </Named>
                <button
                  className="btn btn-sm"
                  disabled={act.busy || verifyNote.trim().length < 3}
                  onClick={() =>
                    act.run(() => api.branchAct(b.id, 'verify_account', { accountId: a.id, note: verifyNote }), 'Account verified.')
                  }
                >
                  Verify
                </button>
              </span>
            ) : (
              <Chip tone="warn">Finance to verify</Chip>
            )}
          </div>
        ))}
      </div>
      {staff && r.status !== 'closed' && (
        <details>
          <summary className="small">Record papers</summary>
          <div style={{ display: 'grid', gap: 6, marginTop: 6 }}>
            <Named label="KDN reference">
              <input
                className="input"
                aria-label="KDN reference"
                placeholder="KDN branch or operating-area approval reference"
                value={refs.kdnRef}
                onChange={(e) => setRefs({ ...refs, kdnRef: e.target.value })}
              />
            </Named>
            <Named label="Premises reference">
              <input
                className="input"
                aria-label="Premises reference"
                placeholder="Premises or council licence reference"
                value={refs.premisesRef}
                onChange={(e) => setRefs({ ...refs, premisesRef: e.target.value })}
              />
            </Named>
            <Named label="Insurance reference">
              <input
                className="input"
                aria-label="Insurance reference"
                placeholder="Insurance policy reference"
                value={refs.insuranceRef}
                onChange={(e) => setRefs({ ...refs, insuranceRef: e.target.value })}
              />
            </Named>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <button
                className="btn btn-sm"
                disabled={act.busy}
                onClick={() => act.run(() => api.branchAct(b.id, 'setup', refs), 'Papers saved.')}
              >
                Save papers
              </button>
              {r.role === 'manager' && (
                <button
                  className="btn btn-sm"
                  disabled={act.busy}
                  onClick={() => act.run(() => api.branchAct(b.id, 'setup', { legalEmployerConfirmed: true }), 'Employer confirmed.')}
                >
                  Confirm {r.companyName} is the employer
                </button>
              )}
            </div>
          </div>
        </details>
      )}
      {staff && r.status !== 'closed' && (
        <details>
          <summary className="small">Add an account</summary>
          <div style={{ display: 'grid', gap: 6, marginTop: 6 }}>
            <Named label="Account type">
              <select
                className="select"
                aria-label="Account type"
                value={acct.kind}
                onChange={(e) => setAcct({ ...acct, kind: e.target.value })}
              >
                {Object.entries(ACCOUNT_KIND).map(([k, t]) => (
                  <option key={k} value={k}>
                    {t}
                  </option>
                ))}
              </select>
            </Named>
            <Named label="Account holder">
              <input
                className="input"
                aria-label="Account holder"
                placeholder="Account holder (exact name)"
                value={acct.holder}
                onChange={(e) => setAcct({ ...acct, holder: e.target.value })}
              />
            </Named>
            {acct.kind !== 'project_ledger' && (
              <>
                <Named label="Bank">
                  <input
                    className="input"
                    aria-label="Bank"
                    value={acct.bank}
                    onChange={(e) => setAcct({ ...acct, bank: e.target.value })}
                  />
                </Named>
                <Named label="Last 4 digits">
                  <input
                    className="input"
                    aria-label="Last 4 digits"
                    placeholder="Last 4 digits only"
                    inputMode="numeric"
                    maxLength={4}
                    value={acct.last4}
                    onChange={(e) => setAcct({ ...acct, last4: e.target.value })}
                  />
                </Named>
                <Named label="Signatories">
                  <input
                    className="input"
                    aria-label="Signatories"
                    placeholder="Named signatories"
                    value={acct.signatories}
                    onChange={(e) => setAcct({ ...acct, signatories: e.target.value })}
                  />
                </Named>
              </>
            )}
            {acct.kind === 'partner_entity' && (
              <Named label="SSM number">
                <input
                  className="input"
                  aria-label="SSM number"
                  placeholder="Partner's SSM registration number"
                  value={acct.ssmRegNo}
                  onChange={(e) => setAcct({ ...acct, ssmRegNo: e.target.value })}
                />
              </Named>
            )}
            <button
              className="btn btn-sm"
              disabled={act.busy}
              onClick={() => act.run(() => api.branchAct(b.id, 'add_account', acct), 'Account added; Finance verifies it.')}
            >
              Add account
            </button>
          </div>
        </details>
      )}
      {r.finance && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
          <Named label="SQL Account project code">
            <input className="input" aria-label="SQL Account project code" value={code} onChange={(e) => setCode(e.target.value)} />
          </Named>
          <button
            className="btn btn-sm"
            disabled={act.busy || code.trim().length < 2}
            onClick={() => act.run(() => api.branchAct(b.id, 'project_code', { code }), 'Project code set.')}
          >
            Set project code
          </button>
        </div>
      )}
      {r.role === 'manager' && r.status === 'proposed' && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
          <Named label="Activation comment">
            <input
              className="input"
              aria-label="Activation comment"
              placeholder="Comment (needed)"
              value={activateNote}
              onChange={(e) => setActivateNote(e.target.value)}
            />
          </Named>
          <button
            className="btn btn-primary btn-sm"
            disabled={act.busy || r.activationGaps.length > 0 || activateNote.trim().length < 3}
            onClick={() => act.run(() => api.branchAct(b.id, 'activate', { note: activateNote }), 'Branch activated.')}
          >
            Activate branch
          </button>
        </div>
      )}
      <ErrorNotice error={act.error} />
    </section>
  );
}

const STATUS_LABEL: Record<string, string> = {
  draft: 'Prepared, to approve',
  returned: 'Returned for correction',
  approved: 'Approved, Finance to validate',
  validated: 'Validated, Finance to pay',
  paid: 'Paid',
};

/** Model B months: the Finance Director determines and approves the payout after validation (Fauzan, 5 Nov 2026). */
const SALARIED_STATUS_LABEL: Record<string, string> = { validated: 'Validated, Finance Director to decide the payout' };

const LINE_KINDS = ['billing', 'credit_note', 'true_up', ...BRANCH_COST_KINDS] as const;
const LINE_LABEL: Record<string, string> = {
  billing: 'Invoice billed (excl. SST)',
  credit_note: 'Credit note (negative)',
  true_up: 'True-up for an earlier month',
  ...BRANCH_COST_LABEL,
};

function MonthsPanel({ row: r }: { row: Row }) {
  const [prep, setPrep] = useState<string | null>(null);
  const canPrepare = (r.role === 'manager' || r.role === 'staff' || r.finance) && ['active', 'step_in', 'terminating'].includes(r.status);
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Months</h3>
        {canPrepare && (
          <button className="btn btn-sm" onClick={() => setPrep(prep ? null : '')}>
            Prepare a month
          </button>
        )}
      </div>
      {prep !== null && <PrepareMonth row={r} period={prep} onDone={() => setPrep(null)} />}
      <div className="list">
        {r.months.length === 0 && <div className="empty">No months yet.</div>}
        {r.months.map((m) => (
          <MonthLine key={m.id} row={r} m={m} onCorrect={() => setPrep(m.period)} />
        ))}
      </div>
    </section>
  );
}

function MonthLine({ row: r, m, onCorrect }: { row: Row; m: Row['months'][number]; onCorrect: () => void }) {
  const act = useAction();
  const [note, setNote] = useState('');
  const [bankRef, setBankRef] = useState('');
  const manager = r.role === 'manager';
  const salaried = !!m.noPayout || !!m.payout || r.agreement?.model === 'B';
  const [amount, setAmount] = useState('0');
  const label =
    (salaried && m.status === 'paid'
      ? m.payout && m.payout.amount > 0
        ? `Payout ${rm(m.payout.amount)} approved by the Finance Director`
        : 'Closed, nothing paid out'
      : undefined) ??
    (salaried ? SALARIED_STATUS_LABEL[m.status] : undefined) ??
    STATUS_LABEL[m.status] ??
    m.status;
  return (
    <div className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
        <span>
          {m.period} · billing {rm(m.billing)}
          {m.preparedBy ? ` · prepared by ${m.preparedBy}` : ''}
        </span>
        <Chip tone={m.status === 'paid' ? 'ok' : m.status === 'returned' ? 'crit' : 'warn'}>{label}</Chip>
      </div>
      {m.legacy && <div className="muted small">Test figures: not prepared from SQL Account lines.</div>}
      {(m.lines ?? []).length > 0 && (
        <details>
          <summary className="small">
            {m.lines!.length} lines · payroll {m.payrollRef}
          </summary>
          {m.lines!.map((l, i) => (
            <div key={i} className="muted small">
              {LINE_LABEL[l.kind] ?? l.kind}: {l.ref} {rm(l.amount)}
              {l.note ? ` (${l.note})` : ''}
            </div>
          ))}
        </details>
      )}
      {(m.steps ?? []).map((st, i) => (
        <div key={i} className="muted small">
          {dateTimeLabel(st.at)} {st.by}: {st.what}
          {st.note ? `. ${st.note}` : ''}
        </div>
      ))}
      {m.status === 'returned' && (r.role === 'manager' || r.role === 'staff' || r.finance) && (
        <button className="btn btn-sm" onClick={onCorrect}>
          Correct and resubmit
        </button>
      )}
      {((m.status === 'draft' && manager) ||
        (m.status === 'approved' && r.finance) ||
        (m.status === 'validated' && (salaried ? r.canDecidePayout : r.finance))) && (
        <div style={{ display: 'grid', gap: 4 }}>
          {m.status === 'validated' && salaried && (
            <Named label="Payout amount">
              <input
                className="input"
                aria-label="Payout amount"
                placeholder="Payout (RM), 0 when nothing is paid out"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </Named>
          )}
          {m.status === 'validated' && (!salaried || Number(amount) > 0) && (
            <Named label="Bank reference">
              <input
                className="input"
                aria-label="Bank reference"
                placeholder="Bank reference of the payment"
                value={bankRef}
                onChange={(e) => setBankRef(e.target.value)}
              />
            </Named>
          )}
          <Named label="Comment">
            <input
              className="input"
              aria-label="Comment"
              placeholder="Comment or reason (needed)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Named>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {m.status === 'approved' && !m.legacy && (
              <button
                className="btn btn-sm btn-primary"
                disabled={act.busy || note.trim().length < 5}
                onClick={() => act.run(() => api.branchSettlementAct(m.id, 'validate', { note }), 'Validated.')}
              >
                Agreed to SQL Account
              </button>
            )}
            {m.status === 'validated' && !salaried && (
              <button
                data-step="money"
                className="btn btn-sm btn-primary"
                disabled={act.busy || note.trim().length < 3 || bankRef.trim().length < 3}
                onClick={() => act.run(() => api.branchSettlementAct(m.id, 'paid', { bankRef, note }), 'Payment recorded.')}
              >
                Record payment
              </button>
            )}
            {m.status === 'validated' && salaried && (
              <button
                data-step="money"
                className="btn btn-sm btn-primary btn-decide-yes"
                disabled={act.busy || note.trim().length < 3 || amount.trim() === '' || (Number(amount) > 0 && bankRef.trim().length < 3)}
                onClick={() =>
                  act.run(() => api.branchSettlementAct(m.id, 'paid', { note, bankRef, amount: Number(amount) }), 'Payout decided.')
                }
              >
                {Number(amount) > 0 ? 'Approve payout' : 'Close month (nothing paid out)'}
              </button>
            )}
            {(m.status === 'draft' || m.status === 'approved') && (
              <button
                className="btn btn-sm btn-decide-no"
                disabled={act.busy || note.trim().length < 5}
                onClick={() => act.run(() => api.branchSettlementAct(m.id, 'return', { reason: note }), 'Returned.')}
              >
                Return for correction
              </button>
            )}
          </div>
        </div>
      )}
      <ErrorNotice error={act.error} />
    </div>
  );
}

type LineDraft = { kind: string; ref: string; siteId: string; amount: string; note: string };

function PrepareMonth({ row: r, period: initial, onDone }: { row: Row; period: string; onDone: () => void }) {
  const act = useAction();
  const existing = r.months.find((m) => m.period === initial);
  const [period, setPeriod] = useState(initial);
  const [payrollRef, setPayrollRef] = useState(existing?.payrollRef ?? '');
  const salaried = r.agreement?.model === 'B';
  const [salaryNote, setSalaryNote] = useState(existing?.managerSalary?.note ?? '');
  const [lines, setLines] = useState<LineDraft[]>(
    existing?.lines?.map((l) => ({ kind: l.kind, ref: l.ref, siteId: l.siteId ?? '', amount: String(l.amount), note: l.note })) ?? [
      { kind: 'billing', ref: '', siteId: '', amount: '', note: '' },
      { kind: 'wages', ref: '', siteId: '', amount: '', note: '' },
    ],
  );
  const set = (i: number, k: keyof LineDraft, v: string) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  return (
    <div style={{ display: 'grid', gap: 6, marginBottom: 8 }}>
      <Help className="muted small">
        Every line cites its SQL Account document (invoice, credit note, bill or journal) or payroll reference. Billing lines name a site of
        this branch with a signed contract; one invoice belongs to one branch month.
      </Help>
      <label className="small" htmlFor="bm-period">
        Month
      </label>
      <input id="bm-period" className="input" type="month" value={period} onChange={(e) => setPeriod(e.target.value)} />
      <Named label="Payroll reference">
        <input
          className="input"
          aria-label="Payroll reference"
          placeholder="Payroll run or JA pay summary reference"
          value={payrollRef}
          onChange={(e) => setPayrollRef(e.target.value)}
        />
      </Named>
      {salaried && (
        <>
          <Help className="muted small">
            Salaried branch: the month carries the Branch Manager's salary on its own line
            {r.agreement?.managerSalary != null ? ` (signed: ${rm(r.agreement.managerSalary)} a month)` : ''}. It comes from the approved
            staff pay run, or add a &quot;Branch Manager salary&quot; line citing the payroll. Approved purchases that were bought are added
            by themselves.
          </Help>
          <Named label="Why the salary differs">
            <input
              className="input"
              aria-label="Why the salary differs"
              placeholder="If the salary differs from the signed amount, say why"
              value={salaryNote}
              onChange={(e) => setSalaryNote(e.target.value)}
            />
          </Named>
        </>
      )}
      {lines.map((l, i) => (
        <div key={i} className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
          <Named label={`Line ${i + 1} kind`}>
            <select className="select" aria-label={`Line ${i + 1} kind`} value={l.kind} onChange={(e) => set(i, 'kind', e.target.value)}>
              {LINE_KINDS.filter((k) => salaried || k !== 'manager_salary').map((k) => (
                <option key={k} value={k}>
                  {LINE_LABEL[k]}
                </option>
              ))}
            </select>
          </Named>
          <Named label={`Line ${i + 1} reference`}>
            <input
              className="input"
              aria-label={`Line ${i + 1} reference`}
              placeholder="SQL doc / payroll ref"
              value={l.ref}
              onChange={(e) => set(i, 'ref', e.target.value)}
            />
          </Named>
          {l.kind === 'billing' && (
            <Named label={`Line ${i + 1} site`}>
              <select
                className="input"
                aria-label={`Line ${i + 1} site`}
                value={l.siteId}
                onChange={(e) => set(i, 'siteId', e.target.value)}
              >
                <option value="">Choose the site</option>
                {r.siteOptions.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </Named>
          )}
          <Named label={`Line ${i + 1} amount`}>
            <input
              className="input"
              aria-label={`Line ${i + 1} amount`}
              placeholder="RM"
              inputMode="decimal"
              value={l.amount}
              onChange={(e) => set(i, 'amount', e.target.value)}
            />
          </Named>
          <button className="btn btn-sm" aria-label={`Remove line ${i + 1}`} onClick={() => setLines(lines.filter((_, j) => j !== i))}>
            Remove
          </button>
        </div>
      ))}
      <button className="btn btn-sm" onClick={() => setLines([...lines, { kind: 'other', ref: '', siteId: '', amount: '', note: '' }])}>
        Add line
      </button>
      <button
        className="btn btn-primary btn-sm"
        disabled={act.busy || !period}
        onClick={async () => {
          const ok = await act.run(
            () =>
              api.branchAct(r.branch.id, 'prepare', {
                period,
                payrollRef,
                lines: lines.map((l) => ({ kind: l.kind, ref: l.ref, siteId: l.siteId || null, amount: Number(l.amount), note: l.note })),
                ...(salaried ? { salaryNote } : {}),
              }),
            existing ? 'Corrected and resubmitted.' : 'Month prepared.',
          );
          if (ok) onDone();
        }}
      >
        {existing ? 'Resubmit' : 'Submit for approval'}
      </button>
      <ErrorNotice error={act.error} />
    </div>
  );
}

function ClosePanel({ row: r }: { row: Row }) {
  const act = useAction();
  const [note, setNote] = useState('');
  const b = r.branch;
  const done = b.termination ?? [];
  const next = TERMINATION_STEPS[done.length];
  if (r.status === 'proposed') return null;
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Step-in and closing</h3>
      </div>
      {b.stepIn && (
        <div className="muted small">
          Company stepped in {dateTimeLabel(b.stepIn.at)} by {b.stepIn.by}: {b.stepIn.reason}
          {b.stepIn.endedAt ? ` · ended ${dateTimeLabel(b.stepIn.endedAt)} by ${b.stepIn.endedBy}` : ''}
        </div>
      )}
      {done.map((d) => (
        <div key={d.step} className="muted small">
          ✓ {TERMINATION_LABEL[d.step]} · {d.by}, {dateTimeLabel(d.at)}: {d.note}
        </div>
      ))}
      {r.role === 'manager' && r.status !== 'closed' && (
        <div style={{ display: 'grid', gap: 4, marginTop: 6 }}>
          <Named label="Reason or note">
            <input
              className="input"
              aria-label="Reason or note"
              placeholder="Reason or note (needed)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Named>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {(r.status === 'active' || r.status === 'step_in') && (
              <button
                className="btn btn-sm"
                disabled={act.busy || note.trim().length < 5}
                onClick={() =>
                  act.run(() => api.branchAct(b.id, r.status === 'step_in' ? 'step_out' : 'step_in', { reason: note }), 'Saved.')
                }
              >
                {r.status === 'step_in' ? 'Hand back to the branch' : 'Company steps in'}
              </button>
            )}
            {next && (
              <button
                className="btn btn-sm"
                disabled={act.busy || note.trim().length < 3}
                onClick={() => act.run(() => api.branchAct(b.id, 'terminate', { step: next, note }), 'Step recorded.')}
              >
                {done.length ? `Next: ${TERMINATION_LABEL[next]}` : 'Start closing: notice given'}
              </button>
            )}
          </div>
        </div>
      )}
      <ErrorNotice error={act.error} />
    </section>
  );
}

/** Masterplan 145: the business case and 13-week cash forecast. Company staff enter it; Finance reviews it. */
function BusinessCasePanel({ row: r }: { row: Row }) {
  const act = useAction();
  const b = r.branch;
  const bc = r.businessCase;
  const staff = r.role === 'manager' || r.role === 'staff';
  const [show, setShow] = useState(false);
  const [note, setNote] = useState('');
  const blankWeeks = () => Array.from({ length: 13 }, (_, i) => ({ week: i + 1, inflow: '', outflow: '' }));
  const [f, setF] = useState({
    sites: '',
    guards: '',
    monthlyBilling: '',
    monthlyCosts: '',
    startupCost: '',
    openingCash: '',
    fundingSource: '',
    assumptions: '',
  });
  const [weeks, setWeeks] = useState(blankWeeks);
  const num = (v: string) => (v.trim() === '' ? NaN : Number(v));
  const field = (k: keyof typeof f, label: string) => (
    <Named label={label}>
      <input
        className="input"
        aria-label={label}
        placeholder={label}
        inputMode="decimal"
        value={f[k]}
        onChange={(e) => setF({ ...f, [k]: e.target.value })}
      />
    </Named>
  );
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Business case and 13-week cash</h3>
        {bc ? (
          <Chip tone={bc.reviewedBy ? 'ok' : 'warn'}>{bc.reviewedBy ? `v${bc.version} reviewed` : `v${bc.version} to review`}</Chip>
        ) : (
          <Chip tone="warn">None</Chip>
        )}
      </div>
      <p className="small muted">The company&apos;s own estimates. They are not payments or approvals of spending.</p>
      {bc && (
        <>
          <div className="list">
            <div className="list-item">
              <span>Sites and guards expected</span>
              <span>
                {bc.sites} sites · {bc.guards} guards
              </span>
            </div>
            <div className="list-item">
              <span>Monthly billing / costs</span>
              <span>
                {rm(bc.monthlyBilling)} / {rm(bc.monthlyCosts)}
              </span>
            </div>
            <div className="list-item">
              <span>Start-up cost and funding</span>
              <span>
                {rm(bc.startupCost)} · {bc.fundingSource}
              </span>
            </div>
            <div className="list-item">
              <span>Entered by</span>
              <span>
                {bc.by} · {dateTimeLabel(bc.at)}
              </span>
            </div>
            {bc.reviewedBy && (
              <div className="list-item">
                <span>Finance review</span>
                <span>
                  {bc.reviewedBy}: {bc.reviewNote}
                </span>
              </div>
            )}
          </div>
          <p className="small">{bc.assumptions}</p>
          <div className="table-wrap" tabIndex={0}>
            <table className="small">
              <thead>
                <tr>
                  <th>Week</th>
                  <th>In</th>
                  <th>Out</th>
                  <th>Cash at end</th>
                </tr>
              </thead>
              <tbody>
                {bc.summary.weeks.map((w) => (
                  <tr key={w.week}>
                    <td>{w.week}</td>
                    <td>{rm(w.inflow)}</td>
                    <td>{rm(w.outflow)}</td>
                    <td style={{ color: w.closing < 0 ? 'var(--crit)' : undefined }}>{rm(w.closing)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {bc.summary.firstShortWeek && (
            <div className="notice" data-tone="warn">
              Cash runs short from week {bc.summary.firstShortWeek} (lowest {rm(bc.summary.lowest)}). The Finance review must say how it is
              covered.
            </div>
          )}
          {r.finance && !bc.reviewedBy && (
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <Named label="Business case review comment">
                <input
                  className="input"
                  aria-label="Business case review comment"
                  placeholder="Review comment (what you checked)"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </Named>
              <button
                className="btn btn-sm"
                disabled={act.busy || note.trim().length < 3}
                onClick={() => act.run(() => api.branchAct(b.id, 'review_business_case', { note }), 'Business case reviewed.')}
              >
                Mark reviewed
              </button>
            </div>
          )}
        </>
      )}
      {staff && r.status !== 'closed' && r.status !== 'terminating' && (
        <details open={show} onToggle={(e) => setShow((e.target as HTMLDetailsElement).open)}>
          <summary className="small">{bc ? 'Enter a new version' : 'Enter the business case'}</summary>
          <div className="list" style={{ gap: 6 }}>
            {field('sites', 'Sites expected')}
            {field('guards', 'Guards expected')}
            {field('monthlyBilling', 'Monthly billing (RM, excl. SST)')}
            {field('monthlyCosts', 'Monthly costs (RM)')}
            {field('startupCost', 'Start-up cost (RM)')}
            {field('openingCash', 'Opening cash (RM)')}
            <Named label="Funding source">
              <input
                className="input"
                aria-label="Funding source"
                placeholder="Where start-up money comes from"
                value={f.fundingSource}
                onChange={(e) => setF({ ...f, fundingSource: e.target.value })}
              />
            </Named>
            <Named label="Assumptions">
              <textarea
                className="input"
                aria-label="Assumptions"
                placeholder="Main assumptions: clients, rates, start date"
                value={f.assumptions}
                onChange={(e) => setF({ ...f, assumptions: e.target.value })}
              />
            </Named>
            <div className="table-wrap" tabIndex={0}>
              <table className="small">
                <thead>
                  <tr>
                    <th>Week</th>
                    <th>Money in (RM)</th>
                    <th>Money out (RM)</th>
                  </tr>
                </thead>
                <tbody>
                  {weeks.map((w, i) => (
                    <tr key={w.week}>
                      <td>{w.week}</td>
                      <td>
                        <input
                          className="input"
                          aria-label={`Week ${w.week} in`}
                          inputMode="decimal"
                          value={w.inflow}
                          onChange={(e) => setWeeks(weeks.map((x, j) => (j === i ? { ...x, inflow: e.target.value } : x)))}
                        />
                      </td>
                      <td>
                        <input
                          className="input"
                          aria-label={`Week ${w.week} out`}
                          inputMode="decimal"
                          value={w.outflow}
                          onChange={(e) => setWeeks(weeks.map((x, j) => (j === i ? { ...x, outflow: e.target.value } : x)))}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <button
              className="btn btn-primary btn-sm"
              disabled={act.busy}
              onClick={async () => {
                const ok = await act.run(
                  () =>
                    api.branchAct(b.id, 'business_case', {
                      sites: num(f.sites),
                      guards: num(f.guards),
                      monthlyBilling: num(f.monthlyBilling),
                      monthlyCosts: num(f.monthlyCosts),
                      startupCost: num(f.startupCost),
                      openingCash: num(f.openingCash),
                      fundingSource: f.fundingSource,
                      assumptions: f.assumptions,
                      cash13: weeks.map((w) => ({ week: w.week, inflow: num(w.inflow || '0'), outflow: num(w.outflow || '0') })),
                    }),
                  'Business case saved. Finance reviews it next.',
                );
                if (ok) {
                  setShow(false);
                  setWeeks(blankWeeks());
                }
              }}
            >
              Save business case
            </button>
          </div>
        </details>
      )}
      <ErrorNotice error={act.error} />
    </section>
  );
}

/** Branch treasury: figures Finance records from the bank statement. Unknown when nothing recent is recorded. */
function TreasuryPanel({ row: r }: { row: Row }) {
  const act = useAction();
  const b = r.branch;
  const t = r.treasury!;
  const [f, setF] = useState({
    on: '',
    bankBalance: '',
    statementRef: '',
    floatHeld: '',
    payrollDueOn: '',
    payrollDueAmount: '',
    payrollRef: '',
    paymentsDue7d: '',
  });
  const [limit, setLimit] = useState({ amount: '', reason: '' });
  const tone = t.state === 'ok' ? 'ok' : t.state === 'attention' ? 'warn' : 'neutral';
  const label = t.state === 'ok' ? 'Fine' : t.state === 'attention' ? 'Needs attention' : 'Unknown';
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Branch cash</h3>
        <Chip tone={tone}>{label}</Chip>
      </div>
      <Help className="small muted">Recorded by Finance from the bank statement. Prima does not read the bank or make payments.</Help>
      {t.flags.length > 0 && (
        <div className="notice" data-tone={t.state === 'attention' ? 'warn' : undefined}>
          {t.flags.join('; ')}.
        </div>
      )}
      {t.latest && (
        <div className="list">
          <div className="list-item">
            <span>Bank balance</span>
            <span>
              {rm(t.latest.bankBalance)} on {dateLabel(t.latest.on)} ({t.latest.statementRef})
            </span>
          </div>
          <div className="list-item">
            <span>Cash float held</span>
            <span>
              {rm(t.latest.floatHeld)}
              {r.floatLimit ? ` of ${rm(r.floatLimit.amount)} limit` : ''}
            </span>
          </div>
          <div className="list-item">
            <span>Next payroll</span>
            <span>
              {t.latest.payrollDueOn
                ? `${rm(t.latest.payrollDueAmount ?? 0)} on ${dateLabel(t.latest.payrollDueOn)} (${t.latest.payrollRef})`
                : 'Not recorded'}
            </span>
          </div>
          <div className="list-item">
            <span>Other payments due in 7 days</span>
            <span>{rm(t.latest.paymentsDue7d)}</span>
          </div>
        </div>
      )}
      {r.finance && r.status !== 'closed' && (
        <details>
          <summary className="small">Record today&apos;s figures</summary>
          <div className="list" style={{ gap: 6 }}>
            <Named label="Statement date">
              <input
                className="input"
                type="date"
                aria-label="Statement date"
                value={f.on}
                onChange={(e) => setF({ ...f, on: e.target.value })}
              />
            </Named>
            <Named label="Bank balance">
              <input
                className="input"
                aria-label="Bank balance"
                placeholder="Bank balance (RM)"
                inputMode="decimal"
                value={f.bankBalance}
                onChange={(e) => setF({ ...f, bankBalance: e.target.value })}
              />
            </Named>
            <Named label="Statement reference">
              <input
                className="input"
                aria-label="Statement reference"
                placeholder="Bank statement reference"
                value={f.statementRef}
                onChange={(e) => setF({ ...f, statementRef: e.target.value })}
              />
            </Named>
            <Named label="Cash float held">
              <input
                className="input"
                aria-label="Cash float held"
                placeholder="Cash float held (RM)"
                inputMode="decimal"
                value={f.floatHeld}
                onChange={(e) => setF({ ...f, floatHeld: e.target.value })}
              />
            </Named>
            <Named label="Next payroll date">
              <input
                className="input"
                type="date"
                aria-label="Next payroll date"
                value={f.payrollDueOn}
                onChange={(e) => setF({ ...f, payrollDueOn: e.target.value })}
              />
            </Named>
            <Named label="Payroll amount">
              <input
                className="input"
                aria-label="Payroll amount"
                placeholder="Payroll amount due (RM)"
                inputMode="decimal"
                value={f.payrollDueAmount}
                onChange={(e) => setF({ ...f, payrollDueAmount: e.target.value })}
              />
            </Named>
            <Named label="Payroll reference">
              <input
                className="input"
                aria-label="Payroll reference"
                placeholder="Payroll run or JA pay summary ref"
                value={f.payrollRef}
                onChange={(e) => setF({ ...f, payrollRef: e.target.value })}
              />
            </Named>
            <Named label="Payments due in 7 days">
              <input
                className="input"
                aria-label="Payments due in 7 days"
                placeholder="Other payments due in 7 days (RM)"
                inputMode="decimal"
                value={f.paymentsDue7d}
                onChange={(e) => setF({ ...f, paymentsDue7d: e.target.value })}
              />
            </Named>
            <button
              className="btn btn-primary btn-sm"
              disabled={act.busy}
              onClick={() =>
                act.run(
                  () =>
                    api.branchAct(b.id, 'treasury', {
                      on: f.on,
                      bankBalance: f.bankBalance.trim() === '' ? NaN : Number(f.bankBalance),
                      statementRef: f.statementRef,
                      floatHeld: Number(f.floatHeld || '0'),
                      payrollDueOn: f.payrollDueOn || null,
                      payrollDueAmount: f.payrollDueAmount.trim() === '' ? null : Number(f.payrollDueAmount),
                      payrollRef: f.payrollRef || null,
                      paymentsDue7d: Number(f.paymentsDue7d || '0'),
                    }),
                  'Figures recorded.',
                )
              }
            >
              Record figures
            </button>
          </div>
        </details>
      )}
      {r.role === 'manager' && r.status !== 'closed' && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
          <Named label="Float limit">
            <input
              className="input"
              aria-label="Float limit"
              placeholder={r.floatLimit ? `Float limit (now ${rm(r.floatLimit.amount)})` : 'Cash float limit (RM)'}
              inputMode="decimal"
              value={limit.amount}
              onChange={(e) => setLimit({ ...limit, amount: e.target.value })}
            />
          </Named>
          <Named label="Float limit reason">
            <input
              className="input"
              aria-label="Float limit reason"
              placeholder="Reason"
              value={limit.reason}
              onChange={(e) => setLimit({ ...limit, reason: e.target.value })}
            />
          </Named>
          <button
            className="btn btn-sm"
            disabled={act.busy || !limit.amount.trim() || limit.reason.trim().length < 3}
            onClick={() =>
              act.run(() => api.branchAct(b.id, 'float_limit', { amount: Number(limit.amount), reason: limit.reason }), 'Float limit set.')
            }
          >
            Set float limit
          </button>
        </div>
      )}
      <ErrorNotice error={act.error} />
    </section>
  );
}

/** The CEO sets the company's management fee for a JV branch from a month (Fauzan, 4 Nov 2026). */
/** The Finance Director sets a Model B or C Branch Manager's monthly salary (Fauzan, 5 Nov 2026). */
function SalaryForm({ row: r }: { row: Row }) {
  const act = useAction();
  const [f, setF] = useState({ effectiveFrom: '', amount: '', reason: '' });
  const now = r.agreement?.managerSalary;
  return (
    <details style={{ marginTop: 8 }}>
      <summary>Set the Branch Manager salary (Finance Director){now != null ? `: now ${rm(now)} a month` : ''}</summary>
      <div className="stack" style={{ gap: 6, marginTop: 6 }}>
        <Named label="Salary from month">
          <input
            className="input"
            type="month"
            aria-label="Salary from month"
            value={f.effectiveFrom.slice(0, 7)}
            onChange={(e) => setF({ ...f, effectiveFrom: e.target.value ? `${e.target.value}-01` : '' })}
          />
        </Named>
        <Named label="Monthly salary">
          <input
            className="input"
            aria-label="Monthly salary"
            placeholder="Monthly salary (RM)"
            inputMode="decimal"
            value={f.amount}
            onChange={(e) => setF({ ...f, amount: e.target.value })}
          />
        </Named>
        <Named label="Salary reason">
          <input
            className="input"
            aria-label="Salary reason"
            placeholder="Reason"
            value={f.reason}
            onChange={(e) => setF({ ...f, reason: e.target.value })}
          />
        </Named>
        <p className="muted small">
          {r.agreement?.model === 'C' ? 'Model C: the salary is a branch cost before the profit split. 0 ends it. ' : ''}Starts on the first
          day of the month, never in a settled month. Update the signed agreement to match.
        </p>
        <button
          className="btn btn-primary btn-sm"
          disabled={act.busy || !f.effectiveFrom || f.amount.trim() === '' || f.reason.trim().length < 5}
          onClick={() =>
            act.run(
              () =>
                api.branchAct(r.branch.id, 'manager_salary', {
                  effectiveFrom: f.effectiveFrom,
                  amount: Number(f.amount),
                  reason: f.reason,
                }),
              'Salary set.',
            )
          }
        >
          Set salary
        </button>
        <ErrorNotice error={act.error} />
      </div>
    </details>
  );
}

function FeeForm({ row: r }: { row: Row }) {
  const act = useAction();
  const [f, setF] = useState({ effectiveFrom: '', pct: '', reason: '' });
  const of = r.agreement?.model === 'A' ? 'billing' : 'net profit';
  return (
    <details style={{ marginTop: 8 }}>
      <summary>Set the management fee (CEO){r.feePct != null ? `: now ${r.feePct}% of ${of}` : ''}</summary>
      <div className="stack" style={{ gap: 6, marginTop: 6 }}>
        <Named label="From month">
          <input
            className="input"
            type="month"
            aria-label="From month"
            value={f.effectiveFrom.slice(0, 7)}
            onChange={(e) => setF({ ...f, effectiveFrom: e.target.value ? `${e.target.value}-01` : '' })}
          />
        </Named>
        <Named label="Fee percentage">
          <input
            className="input"
            aria-label="Fee percentage"
            placeholder={`Company fee, % of ${of}`}
            inputMode="decimal"
            value={f.pct}
            onChange={(e) => setF({ ...f, pct: e.target.value })}
          />
        </Named>
        <Named label="Reason">
          <input className="input" aria-label="Reason" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} />
        </Named>
        <p className="muted small">
          Starts on the first day of the month, never in a settled month. Update the signed agreement with the Branch Manager to match.
        </p>
        <button
          className="btn btn-primary btn-sm"
          disabled={act.busy || !f.effectiveFrom || f.pct.trim() === '' || f.reason.trim().length < 5}
          onClick={() =>
            act.run(
              () => api.branchAct(r.branch.id, 'fee', { effectiveFrom: f.effectiveFrom, pct: Number(f.pct), reason: f.reason }),
              'Management fee set.',
            )
          }
        >
          Set fee
        </button>
        <ErrorNotice error={act.error} />
      </div>
    </details>
  );
}

/**
 * A JV branch (Model A or C): its staff, their pay from the company's staff payroll, and what the Branch Manager bought
 * (Fauzan, 4 Nov 2026). The Branch Manager buys from any supplier; the company sees every purchase and may ask about
 * it but does not block it. Firearms and ammunition go through Arms Control.
 */
function JvPanel({ row: r }: { row: Row }) {
  const { data, error } = useLoad(() => api.branchJv(r.branch.id), [r.branch.id]);
  const act = useAction();
  const [f, setF] = useState({ on: '', supplier: '', item: '', kind: 'equipment', amount: '', invoiceRef: '' });
  const [ask, setAsk] = useState<Record<string, string>>({});
  const [pf, setPf] = useState({ personId: '', to: '', effectiveOn: '', reason: '' });
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="branch staff and purchases" />;
  const d: BranchJv = data;
  const pay = d.pay[0] ?? null;
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>JV branch: staff, pay and purchases</h3>
        {d.openQueries > 0 && (
          <Chip tone="warn">
            {d.openQueries} question{d.openQueries === 1 ? '' : 's'} open
          </Chip>
        )}
      </div>
      <Help className="muted small">
        The Branch Manager runs this branch: buys from any supplier, sets branch staff pay and decides their leave. The company and HR see
        the records and may ask questions. Staff stay employed by the licensed company. Firearms and ammunition go through Arms Control.
      </Help>
      <h4>Staff ({d.staff.length})</h4>
      {d.staff.length ? (
        <div className="list">
          {d.staff.slice(0, 50).map((p) => (
            <div key={p.id} className="list-item">
              <span>
                {p.name} <span className="muted small">{p.staffNo}</span>
              </span>
              <span className="muted small">
                {p.role} · {p.status}
                {p.basicPay != null ? ` · ${rm(p.basicPay)}` : ''}
              </span>
            </div>
          ))}
          {d.staff.length > 50 && <div className="muted small">and {d.staff.length - 50} more</div>}
        </div>
      ) : (
        <div className="empty">No staff are tagged to this branch.</div>
      )}
      {d.canSetPay && d.staff.some((p) => p.role === 'office' && p.status === 'active') && (
        <details style={{ marginTop: 8 }}>
          <summary>Set a staff member's basic pay</summary>
          <div className="stack" style={{ gap: 6, marginTop: 6 }}>
            <Named label="Staff member">
              <select
                className="input"
                aria-label="Staff member"
                value={pf.personId}
                onChange={(e) => setPf({ ...pf, personId: e.target.value })}
              >
                <option value="">Choose staff</option>
                {d.staff
                  .filter((p) => p.role === 'office' && p.status === 'active')
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </select>
            </Named>
            <Named label="New basic pay">
              <input
                className="input"
                aria-label="New basic pay"
                placeholder="New basic pay (RM)"
                inputMode="decimal"
                value={pf.to}
                onChange={(e) => setPf({ ...pf, to: e.target.value })}
              />
            </Named>
            <Named label="Pay starts on">
              <input
                className="input"
                type="date"
                aria-label="Pay starts on"
                value={pf.effectiveOn}
                onChange={(e) => setPf({ ...pf, effectiveOn: e.target.value })}
              />
            </Named>
            <Named label="Pay reason">
              <input
                className="input"
                aria-label="Pay reason"
                placeholder="Reason"
                value={pf.reason}
                onChange={(e) => setPf({ ...pf, reason: e.target.value })}
              />
            </Named>
            <Help className="muted small">
              Applies without company approval; the company and HR see it. Guard pay stays in the JA app; your own pay goes through the
              company.
            </Help>
            <button
              className="btn btn-primary btn-sm"
              disabled={act.busy || !pf.personId || !pf.to.trim() || !pf.effectiveOn || pf.reason.trim().length < 3}
              onClick={() => act.run(() => api.branchAct(r.branch.id, 'staff_pay', { ...pf, to: Number(pf.to) }), 'Pay set.')}
            >
              Set pay
            </button>
          </div>
        </details>
      )}
      <h4>Staff pay</h4>
      {pay && pay.people ? (
        <div className="list">
          <div className="list-item">
            <span>
              {pay.period} ({pay.stage}), {pay.people} staff
            </span>
            <span>
              {rm(pay.wages)} + employer {rm(pay.statutory)}
            </span>
          </div>
          {pay.lines.map((l) => (
            <div key={l.personId} className="list-item muted small">
              <span>{l.name}</span>
              <span>{rm(l.gross)}</span>
            </div>
          ))}
          <div className="muted small">Approved pay is added to the month's P&amp;L when it is prepared.</div>
        </div>
      ) : (
        <div className="empty">No branch staff in the latest staff pay run.</div>
      )}
      <h4>Purchases</h4>
      {d.purchaseMonths.length > 0 && (
        <div className="muted small">
          {d.purchaseMonths
            .slice(0, 3)
            .map((m) => `${m.period}: ${rm(m.total)}`)
            .join(' · ')}
        </div>
      )}
      {d.purchases.length ? (
        <div className="list">
          {d.purchases.slice(0, 30).map((p) => {
            const open = p.queries.find((q) => !q.answer);
            return (
              <div key={p.id} className="list-item" style={{ flexWrap: 'wrap', gap: 6 }}>
                <div style={{ minWidth: 0 }}>
                  <div>
                    {p.item} <span className="muted small">({p.kind})</span>
                  </div>
                  <div className="muted small">
                    {dateLabel(p.on)} · {p.supplier} · {p.invoiceRef} · {p.by}
                  </div>
                  {p.queries.map((q, i) => (
                    <div key={i} className="muted small">
                      Asked by {q.by}: {q.text}
                      {q.answer ? ` · Answer: ${q.answer.text}` : ' · waiting for the Branch Manager'}
                    </div>
                  ))}
                  {((d.canQuery && !open) || (d.canAnswer && open)) && (
                    <div className="row" style={{ gap: 6, marginTop: 4 }}>
                      <Named label={d.canAnswer ? 'Answer' : 'Question'}>
                        <input
                          className="input"
                          aria-label={d.canAnswer ? 'Answer' : 'Question'}
                          placeholder={d.canAnswer ? 'Your answer' : 'Ask about this purchase'}
                          value={ask[p.id] ?? ''}
                          onChange={(e) => setAsk({ ...ask, [p.id]: e.target.value })}
                        />
                      </Named>
                      <button
                        className="btn btn-sm"
                        disabled={act.busy || (ask[p.id] ?? '').trim().length < 3}
                        onClick={() =>
                          act.run(
                            () =>
                              api.branchAct(r.branch.id, d.canAnswer ? 'purchase_answer' : 'purchase_query', {
                                purchaseId: p.id,
                                text: ask[p.id],
                              }),
                            d.canAnswer ? 'Answer sent.' : 'Question sent.',
                          )
                        }
                      >
                        {d.canAnswer ? 'Answer' : 'Ask'}
                      </button>
                    </div>
                  )}
                </div>
                <span>{rm(p.amount)}</span>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="empty">No purchases recorded.</div>
      )}
      {d.canBuy && (
        <details style={{ marginTop: 8 }}>
          <summary>Record a purchase</summary>
          <div className="stack" style={{ gap: 6, marginTop: 6 }}>
            <Named label="Invoice date">
              <input
                className="input"
                type="date"
                aria-label="Invoice date"
                value={f.on}
                onChange={(e) => setF({ ...f, on: e.target.value })}
              />
            </Named>
            <Named label="Supplier">
              <input
                className="input"
                aria-label="Supplier"
                value={f.supplier}
                onChange={(e) => setF({ ...f, supplier: e.target.value })}
              />
            </Named>
            <Named label="Item">
              <input
                className="input"
                aria-label="Item"
                placeholder="What was bought"
                value={f.item}
                onChange={(e) => setF({ ...f, item: e.target.value })}
              />
            </Named>
            <Named label="Kind">
              <select className="input" aria-label="Kind" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
                {d.kinds.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </Named>
            <Named label="Amount">
              <input
                className="input"
                aria-label="Amount"
                placeholder="Amount (RM)"
                inputMode="decimal"
                value={f.amount}
                onChange={(e) => setF({ ...f, amount: e.target.value })}
              />
            </Named>
            <Named label="Invoice reference">
              <input
                className="input"
                aria-label="Invoice reference"
                placeholder="Supplier invoice number"
                value={f.invoiceRef}
                onChange={(e) => setF({ ...f, invoiceRef: e.target.value })}
              />
            </Named>
            <button
              className="btn btn-primary btn-sm"
              disabled={act.busy || !f.on || !f.supplier.trim() || !f.item.trim() || !f.amount.trim() || !f.invoiceRef.trim()}
              onClick={() =>
                act.run(() => api.branchAct(r.branch.id, 'purchase', { ...f, amount: Number(f.amount) }), 'Purchase recorded.')
              }
            >
              Record purchase
            </button>
          </div>
        </details>
      )}
      <ErrorNotice error={act.error} />
    </section>
  );
}

/**
 * A Model B branch (salaried Branch Manager, V12): the company runs it. The manager is the company's employee on the
 * signed salary, and every purchase is approved by the company manager first. Approved purchases count in the month only
 * once the supplier invoice is recorded. Firearms and ammunition go through Arms Control.
 */
function SalariedPanel({ row: r }: { row: Row }) {
  const { data, error } = useLoad(() => api.branchJv(r.branch.id), [r.branch.id]);
  const act = useAction();
  const [f, setF] = useState({ category: 'purchase', supplier: '', item: '', kind: 'equipment', amount: '', quoteRef: '' });
  const exp = f.category === 'expense';
  const [note, setNote] = useState<Record<string, string>>({});
  const [inv, setInv] = useState<Record<string, { on: string; amount: string; invoiceRef: string }>>({});
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="branch purchases" />;
  const d: BranchJv = data;
  const requests = d.purchases.filter((p) => p.approval);
  const STATE: Record<string, string> = {
    awaiting: "Waiting for the company manager's consent",
    consented: 'Consented, waiting for the Finance Director or CEO',
    approved: 'Approved, to buy',
    refused: 'Refused',
    bought: 'Bought',
  };
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Salaried branch: manager, purchases and expenses</h3>
        {d.awaiting > 0 && <Chip tone="warn">{d.awaiting} to decide</Chip>}
      </div>
      <Help className="muted small">
        The company runs this branch. The Branch Manager is paid a fixed amount
        {d.managerSalary != null ? ` of ${rm(d.managerSalary)} a month` : ''} (an employee through payroll, a partner company by its
        invoice), with no share of the result. Purchases and expenses follow the approval style below, which the Finance Director sets.
        Staff pay and leave follow the company&apos;s usual approvals. Firearms and ammunition go through Arms Control.
      </Help>
      <h4>Purchase and expense requests</h4>
      {requests.length ? (
        <div className="list">
          {requests.slice(0, 30).map((p) => {
            const a = p.approval!;
            const i = inv[p.id] ?? { on: '', amount: String(a.quotedAmount), invoiceRef: '' };
            return (
              <div key={p.id} className="list-item" style={{ flexWrap: 'wrap', gap: 6 }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div>
                    {p.category === 'expense' ? 'Expense: ' : ''}
                    {p.item} <span className="muted small">({p.kind})</span>
                  </div>
                  <div className="muted small">
                    {p.supplier} · {p.category === 'expense' ? 'estimate' : 'quotation'} {a.quoteRef} · asked by {a.requestedBy}{' '}
                    {dateLabel(a.requestedAt.slice(0, 10))}
                  </div>
                  <div className="muted small">
                    {a.status === 'consented' && a.rule
                      ? `Waiting for the ${BRANCH_APPROVER_LABEL[a.rule.approver]}`
                      : (STATE[a.status] ?? a.status)}
                    {a.consentBy ? ` · consent ${a.consentBy}: ${a.consentNote}` : ''}
                    {a.decidedBy && a.decidedById !== a.consentById ? ` · ${a.decidedBy}: ${a.decisionNote}` : ''}
                    {a.status === 'bought' ? ` · invoice ${p.invoiceRef} on ${dateLabel(p.on)}` : ''}
                  </div>
                  {d.actionFor[p.id] && (
                    <div className="row" style={{ gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
                      <Named label="Decision comment">
                        <input
                          className="input"
                          aria-label="Decision comment"
                          placeholder="Comment or reason (needed)"
                          value={note[p.id] ?? ''}
                          onChange={(e) => setNote({ ...note, [p.id]: e.target.value })}
                        />
                      </Named>
                      <button
                        className="btn btn-sm btn-primary"
                        disabled={act.busy || (note[p.id] ?? '').trim().length < 3}
                        onClick={() =>
                          act.run(
                            () =>
                              a.status === 'awaiting'
                                ? api.branchAct(r.branch.id, 'purchase_consent', { purchaseId: p.id, consent: true, note: note[p.id] })
                                : api.branchAct(r.branch.id, 'purchase_decide', { purchaseId: p.id, approve: true, note: note[p.id] }),
                            a.status === 'awaiting' ? 'Consent given.' : 'Approved.',
                          )
                        }
                      >
                        {a.status === 'awaiting' ? 'Consent' : 'Approve'}
                      </button>
                      <button
                        className="btn btn-sm"
                        disabled={act.busy || (note[p.id] ?? '').trim().length < 3}
                        onClick={() =>
                          act.run(
                            () =>
                              a.status === 'awaiting'
                                ? api.branchAct(r.branch.id, 'purchase_consent', { purchaseId: p.id, consent: false, note: note[p.id] })
                                : api.branchAct(r.branch.id, 'purchase_decide', { purchaseId: p.id, approve: false, note: note[p.id] }),
                            a.status === 'awaiting' ? 'Declined.' : 'Refused.',
                          )
                        }
                      >
                        {a.status === 'awaiting' ? 'Decline' : 'Refuse'}
                      </button>
                    </div>
                  )}
                  {a.status === 'approved' && d.canRecordBought && (
                    <div className="row" style={{ gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
                      <Named label="Invoice date">
                        <input
                          className="input"
                          type="date"
                          aria-label="Invoice date"
                          value={i.on}
                          onChange={(e) => setInv({ ...inv, [p.id]: { ...i, on: e.target.value } })}
                        />
                      </Named>
                      <Named label="Invoiced amount">
                        <input
                          className="input"
                          aria-label="Invoiced amount"
                          inputMode="decimal"
                          placeholder="Invoiced amount (RM)"
                          value={i.amount}
                          onChange={(e) => setInv({ ...inv, [p.id]: { ...i, amount: e.target.value } })}
                        />
                      </Named>
                      <Named label="Invoice number">
                        <input
                          className="input"
                          aria-label="Invoice number"
                          placeholder={p.category === 'expense' ? 'Invoice or receipt number' : 'Supplier invoice number'}
                          value={i.invoiceRef}
                          onChange={(e) => setInv({ ...inv, [p.id]: { ...i, invoiceRef: e.target.value } })}
                        />
                      </Named>
                      <button
                        className="btn btn-sm btn-primary"
                        disabled={act.busy || !i.on || !i.amount.trim() || i.invoiceRef.trim().length < 2}
                        onClick={() =>
                          act.run(
                            () =>
                              api.branchAct(r.branch.id, 'purchase_bought', {
                                purchaseId: p.id,
                                on: i.on,
                                amount: Number(i.amount),
                                invoiceRef: i.invoiceRef,
                              }),
                            'Invoice recorded.',
                          )
                        }
                      >
                        Record invoice
                      </button>
                    </div>
                  )}
                </div>
                <span>{rm(a.status === 'bought' ? p.amount : a.quotedAmount)}</span>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="empty">No purchase or expense requests.</div>
      )}
      <ApprovalStyle row={r} d={d} />
      {d.canRequest && (
        <details style={{ marginTop: 8 }}>
          <summary>Ask the company for a purchase or an expense</summary>
          <div className="stack" style={{ gap: 6, marginTop: 6 }}>
            <Named label="Purchase or expense">
              <select
                className="input"
                aria-label="Purchase or expense"
                value={f.category}
                onChange={(e) => setF({ ...f, category: e.target.value })}
              >
                <option value="purchase">Purchase (goods to buy)</option>
                <option value="expense">Expense (a service or cost to pay)</option>
              </select>
            </Named>
            <Named label="Supplier">
              <input
                className="input"
                aria-label="Supplier"
                placeholder={exp ? 'Who is to be paid' : 'Supplier'}
                value={f.supplier}
                onChange={(e) => setF({ ...f, supplier: e.target.value })}
              />
            </Named>
            <Named label="Item">
              <input
                className="input"
                aria-label="Item"
                placeholder={exp ? 'What the expense is for' : 'What is to be bought'}
                value={f.item}
                onChange={(e) => setF({ ...f, item: e.target.value })}
              />
            </Named>
            <Named label="Kind">
              <select className="input" aria-label="Kind" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
                {d.kinds.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </Named>
            <Named label="Quoted amount">
              <input
                className="input"
                aria-label="Quoted amount"
                placeholder={exp ? 'Estimated amount (RM)' : 'Quoted amount (RM)'}
                inputMode="decimal"
                value={f.amount}
                onChange={(e) => setF({ ...f, amount: e.target.value })}
              />
            </Named>
            <Named label="Quotation number">
              <input
                className="input"
                aria-label="Quotation number"
                placeholder={exp ? 'Quotation or estimate reference' : 'Supplier quotation number'}
                value={f.quoteRef}
                onChange={(e) => setF({ ...f, quoteRef: e.target.value })}
              />
            </Named>
            <button
              className="btn btn-primary btn-sm"
              disabled={act.busy || !f.supplier.trim() || !f.item.trim() || !f.amount.trim() || !f.quoteRef.trim()}
              onClick={() =>
                act.run(
                  () => api.branchAct(r.branch.id, 'purchase_request', { ...f, amount: Number(f.amount) }),
                  'Request sent to the company manager.',
                )
              }
            >
              Send request
            </button>
          </div>
        </details>
      )}
      <ErrorNotice error={act.error} />
    </section>
  );
}

/** The Model B approval style in force, and the Finance Director's form to change it (Fauzan, 5 Nov 2026). */
function ApprovalStyle({ row: r, d }: { row: Row; d: BranchJv }) {
  const act = useAction();
  const p = d.approvalPolicy;
  const [f, setF] = useState({
    purchase: { ...p.purchase, noApprovalUpTo: String(p.purchase.noApprovalUpTo) },
    expense: { ...p.expense, noApprovalUpTo: String(p.expense.noApprovalUpTo) },
    payout: p.payout as string,
    reason: '',
  });
  const say = (x: typeof p.purchase) =>
    `${x.consent === 'company_manager' ? 'company manager consents, then ' : ''}${BRANCH_APPROVER_LABEL[x.approver]} approves${x.noApprovalUpTo > 0 ? `; no approval needed up to ${rm(x.noApprovalUpTo)}` : ''}`;
  const rule = (k: 'purchase' | 'expense', label: string) => (
    <div className="stack" style={{ gap: 4 }}>
      <strong className="small">{label}</strong>
      <Named label={`${label} consent step`}>
        <select
          className="input"
          aria-label={`${label} consent step`}
          value={f[k].consent}
          onChange={(e) => setF({ ...f, [k]: { ...f[k], consent: e.target.value } })}
        >
          <option value="company_manager">Company manager consents first</option>
          <option value="none">No consent step</option>
        </select>
      </Named>
      <Named label={`${label} approver`}>
        <select
          className="input"
          aria-label={`${label} approver`}
          value={f[k].approver}
          onChange={(e) => setF({ ...f, [k]: { ...f[k], approver: e.target.value } })}
        >
          {Object.entries(BRANCH_APPROVER_LABEL).map(([v, l]) => (
            <option key={v} value={v}>
              {l} approves
            </option>
          ))}
        </select>
      </Named>
      <Named label={`${label} no-approval limit`}>
        <input
          className="input"
          aria-label={`${label} no-approval limit`}
          inputMode="decimal"
          placeholder="No approval needed up to (RM), 0 for none"
          value={f[k].noApprovalUpTo}
          onChange={(e) => setF({ ...f, [k]: { ...f[k], noApprovalUpTo: e.target.value } })}
        />
      </Named>
    </div>
  );
  return (
    <div style={{ marginTop: 8 }}>
      <h4>Approval style</h4>
      <div className="muted small">Purchases: {say(p.purchase)}.</div>
      <div className="muted small">Expenses: {say(p.expense)}.</div>
      <div className="muted small">Payout decided by the {p.payout === 'fd' ? 'Finance Director' : 'Finance Director or CEO'}.</div>
      <div className="muted small">
        {d.approvalPolicySet
          ? `Set by ${d.approvalPolicySet.by}: ${d.approvalPolicySet.reason}`
          : 'Default style; the Finance Director can change it.'}
      </div>
      {d.canSetApproval && (
        <details style={{ marginTop: 6 }}>
          <summary>Change the approval style (Finance Director)</summary>
          <div className="stack" style={{ gap: 8, marginTop: 6 }}>
            {rule('purchase', 'Purchases')}
            {rule('expense', 'Expenses')}
            <Named label="Payout decided by">
              <select
                className="input"
                aria-label="Payout decided by"
                value={f.payout}
                onChange={(e) => setF({ ...f, payout: e.target.value })}
              >
                <option value="fd">Finance Director decides the payout</option>
                <option value="fd_or_ceo">Finance Director or CEO decides the payout</option>
              </select>
            </Named>
            <Named label="Approval style reason">
              <input
                className="input"
                aria-label="Approval style reason"
                placeholder="Reason"
                value={f.reason}
                onChange={(e) => setF({ ...f, reason: e.target.value })}
              />
            </Named>
            <Help className="muted small">
              Applies to new requests. Requests already sent keep the style they were sent with. Nobody approves their own request.
            </Help>
            <button
              className="btn btn-primary btn-sm"
              disabled={act.busy || f.reason.trim().length < 5}
              onClick={() =>
                act.run(
                  () =>
                    api.branchAct(r.branch.id, 'approval_style', {
                      purchase: { ...f.purchase, noApprovalUpTo: Number(f.purchase.noApprovalUpTo || 0) },
                      expense: { ...f.expense, noApprovalUpTo: Number(f.expense.noApprovalUpTo || 0) },
                      payout: f.payout,
                      reason: f.reason,
                    }),
                  'Approval style set.',
                )
              }
            >
              Save approval style
            </button>
            <ErrorNotice error={act.error} />
          </div>
        </details>
      )}
    </div>
  );
}
