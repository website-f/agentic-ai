import { Help } from '../help';
import { Named } from '../named';
import { useState } from 'react';
import { type CorpChangeKind } from '@prima/core';
import { api, type CorpBoard } from '../api';
import { AuditLegalKpis, AuditPanel, LegalPanel } from './AuditLegal';
import { CompanyFilePanel } from './CompanyFile';
import { PanelFirmsPanel } from './PanelFirms';
import { DelegationsPanel } from './Delegations';
import { LegalHoldsPanel } from './LegalHolds';
import { Chip, ErrorNotice, Kpi, Loading, dateLabel, dateTimeLabel, useAction, useLoad } from '../ui';
import { CentralAdminGuide } from './CentralAdminGuide';
import { Kpis } from '../kpis';
import { takeScreenTab } from '../screenTarget';

/**
 * Company secretary (V9). Each company keeps its own licensed secretary, filings and board. Head office Corporate Admin
 * (the Deputy Chief of Staff) records each filing here; the company and the company secretary view them (Central Admin
 * 5A, Fauzan 1 Nov 2026). Any change to a company's corporate structure needs PWVSB approval (the Deputy Chief of Staff,
 * with a reason), citing the signed clause, before the board acts (Fauzan, 24 Oct 2026). Prima never lodges, signs or files.
 */

type Tab = 'filings' | 'changes' | 'audit' | 'legal' | 'companies' | 'files' | 'panel' | 'delegations';
type FilingRow = CorpBoard['filings'][number];
type ChangeRow = CorpBoard['changes'][number];

const CHANGE: Record<CorpChangeKind, string> = {
  DIRECTOR: 'Directors',
  SHARES: 'Shares',
  BENEFICIAL_OWNER: 'Beneficial owners',
  CONSTITUTION: 'Constitution',
  SECRETARY_AUDITOR: 'Secretary or auditor',
  CHARGE: 'Charges',
  KDN_DETAILS: 'KDN licence details',
  BANK_SIGNATORY: 'Bank signatories',
  MERGER_DISSOLUTION: 'Merger or dissolution',
};
const CHANGE_STATUS: Record<ChangeRow['change']['status'], ['warn' | 'info' | 'crit' | 'ok', string]> = {
  awaiting_pwvsb: ['warn', 'Waiting for PWVSB'],
  approved: ['info', 'Approved, board to act'],
  rejected: ['crit', 'Rejected by PWVSB'],
  board_done: ['ok', 'Board resolution recorded'],
};

export function CorporateView() {
  const { data, error } = useLoad(() => api.corpBoard(), []);
  const al = useLoad(() => api.corpAuditLegal().catch(() => null), []);
  const [tab, setTab] = useState<Tab>(() => takeScreenTab<Tab>('corporate') ?? 'filings');
  if (error && al.data) return <AuditLegalOnly data={al.data} />;
  if (error && !al.loading) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="company secretary" />;
  const k = data.kpis;
  return (
    <div className="page">
      <div className="page-head">
        <h1>Company secretary</h1>
        <Help className="muted">
          Each company keeps its own licensed secretary, filings and board. The secretary lodges in MBRS and the company records it here; a
          filing stays awaiting acknowledgement until the SSM receipt is recorded. Any change to a company's structure needs PWVSB approval
          before the board acts.
        </Help>
        <Help className="notice" data-tone="info">
          Prima opens each company's file, its annual return and financial statements 90 days before they are due, and its audit at each
          year end, from the company record. Deadlines follow the Companies Act 2016 and are for the secretaries to confirm.
        </Help>
        {data.cover && (
          <p className="notice" data-tone="warn">
            The Deputy Chief of Staff is on approved leave today, so you stand in for Corporate Admin. Each step you take says so in the
            audit trail.
          </p>
        )}
      </div>
      <Kpis>
        <Kpi label="Filings overdue" value={k.overdue} tone={k.overdue ? 'crit' : 'ok'} />
        <Kpi label={`Due in ${data.rule.warnDays} days`} value={k.dueSoon} tone={k.dueSoon ? 'warn' : 'ok'} />
        <Kpi label="Waiting for SSM receipt" value={k.awaitingReceipt} tone={k.awaitingReceipt ? 'info' : 'ok'} />
        <Kpi
          label="Changes waiting for PWVSB"
          value={k.changesAwaiting}
          tone={k.changesAwaiting ? 'warn' : 'ok'}
          note={k.boardPending ? `${k.boardPending} for the board` : undefined}
        />
      </Kpis>
      <div className="tabbar" role="tablist" aria-label="Company secretary">
        {(
          [
            ['filings', 'Filings'],
            ['changes', 'Corporate changes'],
            ['audit', 'Audit'],
            ['legal', 'Legal matters'],
            ['companies', 'Companies'],
            ['files', 'Company files'],
            ['panel', 'Panel firms'],
            ['delegations', 'Delegations'],
          ] as [Tab, string][]
        )
          .filter(([t]) => (t !== 'audit' && t !== 'legal') || al.data)
          .map(([t, l]) => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
              {l}
            </button>
          ))}
      </div>
      {(tab === 'files' || tab === 'panel' || tab === 'delegations') && <CentralAdminGuide view="corporate" tab={tab} />}
      {tab === 'filings' && <Filings data={data} />}
      {tab === 'changes' && <Changes data={data} />}
      {tab === 'audit' && al.data && <AuditPanel data={al.data} />}
      {tab === 'legal' && al.data && (
        <>
          <LegalPanel data={al.data} />
          <LegalHoldsPanel />
        </>
      )}
      {tab === 'companies' && <Companies data={data} />}
      {tab === 'files' && <CompanyFilePanel />}
      {tab === 'panel' && <PanelFirmsPanel />}
      {tab === 'delegations' && <DelegationsPanel />}
    </div>
  );
}

/** PWVSB legal sees the audit and legal tabs only, not filings or structure changes. */
function AuditLegalOnly({ data }: { data: NonNullable<Awaited<ReturnType<typeof api.corpAuditLegal>>> }) {
  const [tab, setTab] = useState<'legal' | 'audit' | 'panel'>('legal');
  return (
    <div className="page">
      <div className="page-head">
        <h1>Audit and legal</h1>
        <Help className="muted">
          Each company runs its own audit and keeps its own lawyers. PWVSB legal follows every matter with the company.
        </Help>
        <p className="notice" data-tone="info">
          Test data.
        </p>
      </div>
      <AuditLegalKpis data={data} />
      <div className="tabbar" role="tablist" aria-label="Audit and legal">
        <button role="tab" aria-selected={tab === 'legal'} onClick={() => setTab('legal')}>
          Legal matters
        </button>
        <button role="tab" aria-selected={tab === 'audit'} onClick={() => setTab('audit')}>
          Audit
        </button>
        <button role="tab" aria-selected={tab === 'panel'} onClick={() => setTab('panel')}>
          Panel firms
        </button>
      </div>
      {tab === 'legal' ? (
        <>
          <LegalPanel data={data} />
          <LegalHoldsPanel />
        </>
      ) : tab === 'audit' ? (
        <AuditPanel data={data} />
      ) : (
        <PanelFirmsPanel />
      )}
    </div>
  );
}

function Filings({ data }: { data: CorpBoard }) {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState(false);
  const rows = data.filings.filter((f) => all || f.tone !== 'ok');
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>SSM filings</h3>
        <div className="row" style={{ gap: 6 }}>
          {data.canOpenFiling.length > 0 && (
            <button className="btn btn-sm" onClick={() => setOpen(!open)}>
              {open ? 'Close' : 'Open another filing'}
            </button>
          )}
          <button className="btn btn-sm" onClick={() => setAll(!all)}>
            {all ? 'Hide completed' : 'Show completed'}
          </button>
        </div>
      </div>
      {open && <OpenFiling data={data} done={() => setOpen(false)} />}
      <div className="list">
        {!rows.length && <div className="empty">Nothing open.</div>}
        {rows.slice(0, 100).map((f) => (
          <FilingLine key={f.filing.id} f={f} />
        ))}
      </div>
    </section>
  );
}

/** B7: Corporate Admin opens a filing Prima does not open by itself (a change of address, a new charge, anything else). */
function OpenFiling({ data, done }: { data: CorpBoard; done: () => void }) {
  const act = useAction();
  const choices = data.companies.filter((c) => data.canOpenFiling.includes(c.profile.companyId));
  const [companyId, setCompanyId] = useState(choices[0]?.profile.companyId ?? '');
  const [title, setTitle] = useState('');
  const [dueOn, setDueOn] = useState('');
  const [basis, setBasis] = useState('');
  return (
    <div className="form-grid" style={{ marginBottom: 12 }}>
      <label>
        Company
        <select className="select" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
          {choices.map((c) => (
            <option key={c.profile.companyId} value={c.profile.companyId}>
              {c.companyName}
            </option>
          ))}
        </select>
      </label>
      <label>
        What must be filed
        <input
          className="input"
          value={title}
          placeholder="For example: change of registered address"
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <label>
        Due date
        <input className="input" type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
      </label>
      <label>
        Legal basis or reason for the date
        <input
          className="input"
          value={basis}
          placeholder="For example: Companies Act 2016 s.46, within 14 days"
          onChange={(e) => setBasis(e.target.value)}
        />
      </label>
      <div className="row" style={{ gap: 6 }}>
        <button
          className="btn btn-sm"
          disabled={act.busy || !companyId || title.trim().length < 3 || !dueOn || !basis.trim()}
          onClick={() => act.run(() => api.openCorpFiling({ companyId, title, dueOn, basis }), 'Filing opened.').then((r) => r && done())}
        >
          Open the filing
        </button>
      </div>
      <ErrorNotice error={act.error} />
    </div>
  );
}

function FilingLine({ f: row }: { f: FilingRow }) {
  const act = useAction();
  const [ref, setRef] = useState('');
  const f = row.filing;
  // Corporate Admin and the filing executive record every step; the company secretary firm keys in its lodgement and
  // the SSM receipt (Fauzan, 23 Nov 2026); the company views.
  const works = row.can.prepare || row.can.lodge || row.can.receipt;
  return (
    <div className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 600 }}>
            {row.companyName}: {f.title}
          </div>
          <div className="muted small">
            Due {dateLabel(f.dueOn)} · {f.basis}
            {f.prepared && !f.lodged ? ` · prepared by ${f.prepared.by}` : ''}
            {f.lodged ? ` · lodged ${dateLabel(f.lodged.on)} (${f.lodged.ref})${row.lodgedLate ? ', late' : ''}` : ''}
            {f.receipt ? ` · receipt ${f.receipt.ref}` : ''}
            {f.openedBy ? ` · opened by ${f.openedBy.by}` : ''}
          </div>
        </div>
        <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
          {row.fs && f.status !== 'acknowledged' && f.status !== 'lodged' && (
            <Chip tone={row.fs.auditSigned ? 'ok' : 'neutral'}>
              {row.fs.auditSigned ? `Audit signed ${dateLabel(row.fs.auditSignedOn!)}: ready to circulate` : 'Audit not signed yet'}
            </Chip>
          )}
          <Chip tone={row.tone}>{row.label}</Chip>
        </div>
      </div>
      {works && f.status !== 'acknowledged' && (
        <>
          {(f.status !== 'open' || (row.role === 'secretary' && row.can.lodge)) && (
            <Named label="Reference">
              <input
                className="input"
                aria-label="Reference"
                placeholder={f.status === 'lodged' ? 'SSM receipt number' : 'MBRS lodgement reference from the secretary'}
                value={ref}
                onChange={(e) => setRef(e.target.value)}
              />
            </Named>
          )}
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {row.can.prepare && (
              <button
                className="btn btn-sm"
                disabled={act.busy}
                onClick={() => act.run(() => api.corpFilingStep(f.id, 'prepare', {}), 'Marked prepared.')}
              >
                Papers ready for the secretary
              </button>
            )}
            {row.can.lodge && f.status !== 'lodged' && (row.role === 'secretary' || f.status === 'prepared') && (
              <button
                className="btn btn-sm"
                disabled={act.busy || !ref.trim()}
                onClick={() => act.run(() => api.corpFilingStep(f.id, 'lodge', { ref }), 'Lodgement recorded.')}
              >
                Secretary lodged it
              </button>
            )}
            {row.can.receipt && (
              <button
                className="btn btn-sm"
                disabled={act.busy || !ref.trim()}
                onClick={() => act.run(() => api.corpFilingStep(f.id, 'receipt', { ref }), 'SSM receipt recorded.')}
              >
                Record SSM receipt
              </button>
            )}
          </div>
          <ErrorNotice error={act.error} />
        </>
      )}
    </div>
  );
}

function Changes({ data }: { data: CorpBoard }) {
  const mine = data.companies.filter((c) => c.role === 'manager' || c.role === 'owner');
  const [form, setForm] = useState(false);
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Corporate changes</h3>
        {mine.length > 0 && (
          <button className="btn btn-sm" onClick={() => setForm(!form)}>
            Ask PWVSB to approve a change
          </button>
        )}
      </div>
      <p className="muted small">
        The company manager asks, the Deputy Chief of Staff approves for PWVSB with a reason and the signed clause (the Chief of Staff
        monitors), then the board acts and head office Corporate Admin files with SSM within {data.rule.changeFileDays} days. Statutory
        deadlines are never held back.
      </p>
      {form && <ChangeForm companies={mine} onDone={() => setForm(false)} />}
      <div className="list">
        {!data.changes.length && <div className="empty">No corporate changes.</div>}
        {data.changes.map((c) => (
          <ChangeLine key={c.change.id} c={c} />
        ))}
      </div>
    </section>
  );
}

function ChangeLine({ c: row }: { c: ChangeRow }) {
  const act = useAction();
  const [note, setNote] = useState('');
  const [clause, setClause] = useState('');
  const [ref, setRef] = useState('');
  const [on, setOn] = useState('');
  const c = row.change;
  const [tone, label] = CHANGE_STATUS[c.status];
  return (
    <div className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 600 }}>
            {row.companyName}: {c.title}
          </div>
          <div className="muted small">
            {CHANGE[c.kind]} · asked by {c.raisedBy} {dateTimeLabel(c.at)}
            {c.pwvsb ? ` · PWVSB: ${c.pwvsb.by} under ${c.pwvsb.clauseRef}${c.pwvsb.note ? ` (${c.pwvsb.note})` : ''}` : ''}
            {c.board ? ` · board ${c.board.resolutionRef}, effective ${dateLabel(c.board.effectiveOn)}` : ''}
            {row.filing ? ` · SSM filing due ${dateLabel(row.filing.dueOn)}, ${row.filing.status}` : ''}
          </div>
        </div>
        <Chip tone={tone}>{label}</Chip>
      </div>
      {row.canDecide && (
        <>
          <Named label="Clause">
            <input
              className="input"
              aria-label="Clause"
              placeholder="Signed clause giving PWVSB this approval"
              value={clause}
              onChange={(e) => setClause(e.target.value)}
            />
          </Named>
          <Named label="Reason">
            <input
              className="input"
              aria-label="Reason"
              placeholder="Reason (always required)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Named>
          <div className="row" style={{ gap: 6 }}>
            <button
              className="btn btn-primary btn-sm btn-decide-yes"
              disabled={act.busy || !clause.trim() || !note.trim()}
              onClick={() => act.run(() => api.decideCorpChange(c.id, 'approve', note, clause), 'Approved for PWVSB.')}
            >
              Approve
            </button>
            <button
              className="btn btn-sm btn-decide-no"
              disabled={act.busy || !clause.trim() || !note.trim()}
              onClick={() => act.run(() => api.decideCorpChange(c.id, 'reject', note, clause), 'Rejected.')}
            >
              Reject
            </button>
          </div>
        </>
      )}
      {row.canRecordBoard && (
        <>
          <Named label="Resolution">
            <input
              className="input"
              aria-label="Resolution"
              placeholder="Board resolution reference"
              value={ref}
              onChange={(e) => setRef(e.target.value)}
            />
          </Named>
          <Named label="Effective date">
            <input className="input" type="date" aria-label="Effective date" value={on} onChange={(e) => setOn(e.target.value)} />
          </Named>
          <button
            className="btn btn-primary btn-sm"
            disabled={act.busy || !ref.trim() || !on}
            onClick={() => act.run(() => api.recordCorpBoard(c.id, ref, on), 'Board resolution recorded; SSM filing opened.')}
          >
            Record board resolution
          </button>
        </>
      )}
      <ErrorNotice error={act.error} />
    </div>
  );
}

function ChangeForm({ companies, onDone }: { companies: CorpBoard['companies']; onDone: () => void }) {
  const act = useAction();
  const [companyId, setCompanyId] = useState(companies[0].profile.companyId);
  const [kind, setKind] = useState<CorpChangeKind>('DIRECTOR');
  const [title, setTitle] = useState('');
  const [detail, setDetail] = useState('');
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 8 }}>
      {companies.length > 1 && (
        <Named label="Company">
          <select className="select" aria-label="Company" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
            {companies.map((c) => (
              <option key={c.profile.companyId} value={c.profile.companyId}>
                {c.companyName}
              </option>
            ))}
          </select>
        </Named>
      )}
      <Named label="What changes">
        <select className="select" aria-label="What changes" value={kind} onChange={(e) => setKind(e.target.value as CorpChangeKind)}>
          {(Object.keys(CHANGE) as CorpChangeKind[]).map((x) => (
            <option key={x} value={x}>
              {CHANGE[x]}
            </option>
          ))}
        </select>
      </Named>
      <Named label="Change">
        <input
          className="input"
          aria-label="Change"
          placeholder="What the change is"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </Named>
      <Named label="Details">
        <textarea
          className="input"
          aria-label="Details"
          placeholder="Details (optional)"
          value={detail}
          onChange={(e) => setDetail(e.target.value)}
        />
      </Named>
      <button
        className="btn btn-primary btn-sm"
        disabled={act.busy || !title.trim()}
        onClick={() => act.run(() => api.raiseCorpChange(companyId, { kind, title, detail }), 'Sent to PWVSB.').then((r) => r && onDone())}
      >
        Send to PWVSB
      </button>
      <ErrorNotice error={act.error} />
    </div>
  );
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function Companies({ data }: { data: CorpBoard }) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Companies</h3>
      </div>
      {data.canNameFiler && <FilingExecForm data={data} />}
      <div className="list">
        {data.companies.map((c) => (
          <div key={c.profile.id} className="list-item" style={{ flexWrap: 'wrap', gap: 6 }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 600 }}>{c.companyName}</div>
              <div className="muted small">
                {c.profile.regNo || 'SSM number not keyed in'} ·{' '}
                {c.profile.incorporatedOn
                  ? `incorporated ${dateLabel(c.profile.incorporatedOn)}`
                  : 'incorporation date not keyed in (no annual return can be opened)'}{' '}
                · year ends {MONTHS[(c.profile.fyeMonth || 12) - 1]} · {c.profile.secretaryFirm || 'secretary firm not keyed in'} ·{' '}
                {c.profile.auditor || 'auditor not keyed in'} · {c.profile.directors.length} directors
                {c.filingExec ? ` · filing executive ${c.filingExec.name}` : ''}
              </div>
            </div>
            <Chip tone={c.worst}>{c.open ? `${c.open} open` : 'In order'}</Chip>
          </div>
        ))}
      </div>
    </section>
  );
}

/** D1 (Fauzan, 23 Nov 2026): the Deputy Chief of Staff names a Chief of Staff office executive to record filing steps. */
function FilingExecForm({ data }: { data: CorpBoard }) {
  const people = useLoad(() => api.corpFilingExecChoices(), []);
  const act = useAction();
  const [companyId, setCompanyId] = useState('all');
  const [userId, setUserId] = useState('');
  const [reason, setReason] = useState('');
  return (
    <div className="form-grid" style={{ marginBottom: 12 }}>
      <p className="muted small" style={{ gridColumn: '1 / -1' }}>
        Name one Chief of Staff office executive to record filing steps (papers ready, lodged, SSM receipt). They never approve a change or
        check a company file, and they need a company access line for each company.
      </p>
      <label>
        Company
        <select className="select" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
          <option value="all">Every company</option>
          {data.companies.map((c) => (
            <option key={c.profile.companyId} value={c.profile.companyId}>
              {c.companyName}
            </option>
          ))}
        </select>
      </label>
      <label>
        Filing executive
        <select className="select" value={userId} onChange={(e) => setUserId(e.target.value)}>
          <option value="">Nobody (take the name off)</option>
          {(people.data ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.title ? `, ${p.title}` : ''}
            </option>
          ))}
        </select>
      </label>
      <label>
        Reason
        <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="row">
        <button
          className="btn btn-sm"
          disabled={act.busy || !reason.trim()}
          onClick={() => act.run(() => api.setCorpFilingExec({ companyId, userId: userId || null, reason }), 'Saved.')}
        >
          Save
        </button>
      </div>
      <ErrorNotice error={act.error ?? people.error} />
    </div>
  );
}
