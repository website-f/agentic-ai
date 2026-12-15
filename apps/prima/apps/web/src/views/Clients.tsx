import { Help } from '../help';
import { Named } from '../named';
import { useState } from 'react';
import { type ProofInput } from '@prima/core';
import { api, type ClientBoard, type ClientShareReport } from '../api';
import { Chip, Drawer, ErrorNotice, Kpi, Loading, dateLabel, dateTimeLabel, useAction, useLoad, type Tone } from '../ui';
import { ProofPicker } from './Proof';
import { CRM_TABS, ClientFile, CrmView, type CrmTab } from './Crm';
import { Kpis } from '../kpis';
import { useApp } from '../App';
import { takeScreenTab } from '../screenTarget';
import { SavedViews } from '../SavedViews';

/**
 * Client board (Fauzan, 26 Oct 2026). Operations Managers, the Operations Director and officers act on clients:
 * onboarding and offboarding, visits, the monthly report, satisfaction. The COO monitors every company and holds a
 * monthly operations meeting with each; the company manager monitors their own clients and records billing.
 */

type Account = ClientBoard['accounts'][number];

const TONE_LABEL: Record<Account['tone'], string> = { crit: 'Needs attention', warn: 'Follow up', unknown: 'Unknown', ok: 'In order' };
const STAGE_LABEL: Record<Account['stage'], string> = {
  onboarding: 'Onboarding',
  active: 'Active',
  offboarding: 'Offboarding',
  ended: 'Ended',
};
const VIA: Record<'meeting' | 'visit' | 'call' | 'email' | 'form', string> = {
  meeting: 'Meeting',
  visit: 'Visit',
  call: 'Call',
  email: 'Email',
  form: 'Feedback form',
};
/** For showing a record: the client's own report link too (client portal A7); staff never choose it. */
const VIA_SHOWN: Record<keyof typeof VIA | 'link' | 'portal', string> = { ...VIA, link: 'Report link', portal: 'Prima Home' };
const MEETING: Record<ClientBoard['opsMeetings'][number]['state'], [Tone, string]> = {
  held: ['ok', 'Held, minutes filed'],
  scheduled: ['warn', 'Scheduled'],
  none: ['crit', 'Not scheduled'],
};

export function ClientsView({ openClientId }: { openClientId?: string } = {}) {
  const { data, error } = useLoad(() => api.clientBoard(), []);
  // Find anything (idea 1, 12 Dec 2026) opens the client's file over the board.
  const [file, setFile] = useState<string | undefined>(openClientId);
  const fileDrawer = file ? <ClientFile id={file} onClose={() => setFile(undefined)} /> : null;
  const [filter, setFilter] = useState<'attention' | 'onboarding' | 'offboarding' | 'all'>('attention');
  const [company, setCompany] = useState('');
  const [adding, setAdding] = useState(false);
  // Tabs other screens may open here (Do today links): 'risk' is At risk.
  const [tab, setTab] = useState<CrmTab | 'board'>(() => {
    const t = takeScreenTab<CrmTab>('clients');
    return t && CRM_TABS.some(([k]) => k === t) ? t : 'board';
  });
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="clients" />;
  // Client CRM (Fauzan, 4 Nov 2026): the lifecycle tabs sit beside the board; the Group tab is for group leadership only.
  const tabs = (
    <div className="tabbar crm-tabs" role="tablist" aria-label="Client CRM">
      {CRM_TABS.filter(([k]) => k !== 'group' || data.leader).map(([k, label]) => (
        <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
          {label}
        </button>
      ))}
    </div>
  );
  if (tab !== 'board')
    return (
      <div className="page">
        <div className="page-head">
          <div>
            <h1>Clients</h1>
          </div>
        </div>
        {tabs}
        <CrmView tab={tab} />
        {fileDrawer}
      </div>
    );
  const act = data.role === 'act';
  const rows = data.accounts.filter(
    (a) =>
      (!company || a.companyId === company) &&
      (filter === 'all' ||
        (filter === 'attention' && (a.tone === 'crit' || a.tone === 'warn')) ||
        (filter === 'onboarding' && a.stage === 'onboarding') ||
        (filter === 'offboarding' && a.stage === 'offboarding')),
  );
  const crit = data.accounts.filter((a) => a.tone === 'crit').length;
  const unknown = data.accounts.filter((a) => a.tone === 'unknown').length;
  return (
    <div className="page">
      {fileDrawer}
      {adding && <NewClientForm options={data.canAdd} onDone={() => setAdding(false)} />}
      <div className="page-head">
        <div>
          <h1>Clients</h1>
          <p className="muted">
            Operations Managers, the Operations Director and officers look after each client. The COO monitors every company; each company
            manager monitors their own. Unknown is never shown as fine.
          </p>
        </div>
        {data.canAdd.length > 0 && (
          <button className="btn btn-primary" onClick={() => setAdding(true)}>
            New client
          </button>
        )}
      </div>
      {tabs}
      <ClientPortalPanel />
      <Kpis>
        <Kpi label="Clients" value={data.accounts.length} />
        <Kpi label="Need attention" value={crit} tone={crit ? 'crit' : 'ok'} />
        <Kpi label="Unknown" value={unknown} tone={unknown ? 'unknown' : 'ok'} note="Never visited, rated or billed on record" />
        <Kpi
          label="Onboarding / offboarding"
          value={`${data.accounts.filter((a) => a.stage === 'onboarding').length} / ${data.accounts.filter((a) => a.stage === 'offboarding').length}`}
        />
      </Kpis>
      {data.opsMeetings.length > 0 && (
        <section className="panel">
          <div className="panel-head">
            <div>
              <h3>Monthly operations meetings</h3>
              <div className="muted small">
                The COO meets each company's operations every month. Schedule and file the minutes in Meetings.
              </div>
            </div>
          </div>
          <div className="list">
            {data.opsMeetings.map((m) => (
              <div key={m.companyId} className="list-item">
                <div>{m.companyName}</div>
                <Chip tone={MEETING[m.state][0]}>{MEETING[m.state][1]}</Chip>
              </div>
            ))}
          </div>
        </section>
      )}
      {data.byCompany.length > 1 && (
        <section className="panel">
          <div className="panel-head">
            <h3>By company</h3>
          </div>
          <div className="list">
            {data.byCompany.map((c) => (
              <button
                key={c.companyId}
                className="list-item"
                style={{ background: 'none', border: 0, width: '100%', textAlign: 'left', color: 'inherit', cursor: 'pointer' }}
                onClick={() => setCompany(company === c.companyId ? '' : c.companyId)}
                aria-pressed={company === c.companyId}
              >
                <div>
                  <div style={{ fontWeight: 600 }}>{c.companyName}</div>
                  <div className="muted small">
                    {c.clients} clients · satisfaction {c.avgScore ?? 'unknown'} of 5 · {c.onboarding} onboarding · {c.offboarding}{' '}
                    offboarding
                  </div>
                </div>
                {c.crit ? <Chip tone="crit">{c.crit} need attention</Chip> : <Chip tone="ok">No urgent issue</Chip>}
              </button>
            ))}
          </div>
        </section>
      )}
      <div className="tabbar" role="tablist" aria-label="Client filter">
        {(
          [
            ['attention', 'Needs attention'],
            ['onboarding', 'Onboarding'],
            ['offboarding', 'Offboarding'],
            ['all', 'All'],
          ] as const
        ).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={filter === k} onClick={() => setFilter(k)}>
            {label}
          </button>
        ))}
      </div>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', margin: '8px 0' }}>
        <SavedViews
          screen="clients"
          value={{ filter, company }}
          defaults={{ filter: 'attention', company: '' }}
          onApply={(v) => {
            setFilter((['attention', 'onboarding', 'offboarding', 'all'] as const).find((k) => k === v.filter) ?? 'attention');
            setCompany(data.byCompany.some((c) => c.companyId === v.company) ? v.company : '');
          }}
        />
      </div>
      <section className="panel">
        <div className="list">
          {rows.length === 0 && <div className="empty">Nothing here.</div>}
          {rows.slice(0, 60).map((a) => (
            <ClientLine key={a.id} a={a} act={act && a.canAct} canBill={a.canBill} />
          ))}
          {rows.length > 60 && <div className="muted small">Showing 60 of {rows.length}. Pick a company above to narrow the list.</div>}
        </div>
      </section>
    </div>
  );
}

function ClientLine({ a, act, canBill }: { a: Account; act: boolean; canBill: boolean }) {
  const [open, setOpen] = useState(false);
  const tone: Tone = a.tone;
  const rating = [...a.ratings].sort((x, y) => x.at.localeCompare(y.at)).at(-1);
  return (
    <div className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
        <div>
          <div style={{ fontWeight: 600 }}>{a.name}</div>
          <div className="muted small">
            {a.companyName} · {STAGE_LABEL[a.stage]} · satisfaction {rating ? `${rating.score} of 5` : 'unknown'}
            {a.contractEndsOn ? ` · contract to ${dateLabel(a.contractEndsOn)}` : ''}
          </div>
        </div>
        <div className="row" style={{ gap: 6 }}>
          {a.risk.level === 'high' && (
            <Chip tone="crit" title="Clients at risk: see the At risk tab">
              At risk
            </Chip>
          )}
          <Chip tone={tone}>{TONE_LABEL[a.tone]}</Chip>
          <button className="btn btn-ghost btn-sm" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Hide' : act ? 'Act' : 'Details'}
          </button>
        </div>
      </div>
      {a.issues.length > 0 && <div className="small">{a.issues.map((i) => i.what).join(' · ')}</div>}
      {open && <ClientDetail a={a} act={act} canBill={canBill} />}
    </div>
  );
}

function ClientDetail({ a, act, canBill }: { a: Account; act: boolean; canBill: boolean }) {
  const [note, setNote] = useState('');
  const [proof, setProof] = useState<ProofInput[]>([]);
  const [score, setScore] = useState(0);
  const [kind, setKind] = useState<'visit' | 'meeting' | 'call'>('visit');
  const [from, setFrom] = useState('');
  const [via, setVia] = useState<keyof typeof VIA>('meeting');
  const ratings = [...a.ratings].sort((x, y) => y.at.localeCompare(x.at));
  const complaints = [...(a.complaints ?? [])].sort((x, y) => Number(!!x.resolvedAt) - Number(!!y.resolvedAt) || y.at.localeCompare(x.at));
  const prev = new Date(Date.now() + 8 * 3_600_000);
  prev.setUTCDate(0);
  const [period, setPeriod] = useState(prev.toISOString().slice(0, 7));
  const [bill, setBill] = useState({
    invoicedTo: a.billing?.invoicedTo ?? '',
    overdueAmount: a.billing?.overdueAmount ?? 0,
    overdueDays: a.billing?.overdueDays ?? 0,
  });
  const action = useAction();
  const clear = (r: unknown) => {
    if (r) {
      setNote('');
      setProof([]);
    }
  };
  const phases: ['onboarding' | 'offboarding', Account['onboarding']][] = [['onboarding', a.onboarding]];
  if (a.offboarding) phases.push(['offboarding', a.offboarding]);
  return (
    <div className="small" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <InfoPack clientId={a.id} siteIds={a.siteIds} />
      {phases.map(([phase, steps]) => (
        <div key={phase}>
          <div style={{ fontWeight: 600 }}>
            {phase === 'onboarding' ? 'Onboarding' : `Offboarding${a.offboardReason ? `: ${a.offboardReason}` : ''}`}
          </div>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {steps.map((s) => (
              <li key={s.key}>
                {s.label}:{' '}
                {s.doneAt ? (
                  `${s.by}, ${dateTimeLabel(s.doneAt)}`
                ) : phase === 'onboarding' && s.key === 'pdpa' ? (
                  <span className="muted">waiting for the PDPA officer (PDPA screen)</span>
                ) : act ? (
                  <button
                    className="btn btn-ghost btn-sm"
                    disabled={action.busy}
                    onClick={() => action.run(() => api.clientStep(a.id, phase, s.key, note, proof), 'Done.').then(clear)}
                  >
                    Mark done
                  </button>
                ) : (
                  <span className="muted">not done</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
      <div>
        <div style={{ fontWeight: 600 }}>Relationship</div>
        {a.contacts.length === 0 && <div className="muted">No visit or meeting logged.</div>}
        {a.contacts.slice(-3).map((c, i) => (
          <div key={i}>
            {c.kind} · {c.by}, {dateTimeLabel(c.at)} · {c.note}
          </div>
        ))}
        <div>Reports sent: {a.reports.length ? a.reports.map((r) => r.period).join(', ') : 'none on record'}</div>
        <div>
          Billing:{' '}
          {a.billing
            ? `invoiced to ${a.billing.invoicedTo ?? '-'}, RM${a.billing.overdueAmount.toFixed(2)} overdue (${a.billing.overdueDays} days), as of ${dateLabel(a.billing.asOf)}`
            : 'unknown (SQL Account not connected)'}
        </div>
        <div>
          Invoices (by hand and by email{a.invoicePortal ? `, and in ${a.invoicePortal}` : ''}):{' '}
          {(a.invoices ?? []).length
            ? (a.invoices ?? [])
                .map(
                  (v) =>
                    `${v.period} RM${v.amount.toFixed(2)} ${[v.hand ? 'hand ✓' : 'hand ✗', v.email ? 'email ✓' : 'email ✗', ...(a.invoicePortal ? [v.portal ? 'system ✓' : 'system ✗'] : [])].join(' ')}`,
                )
                .join(' · ')
            : 'none on record'}
        </div>
        <div>Client's signed acknowledgement and comment on the work: {(a.workAcks ?? []).length ? '' : 'none on record'}</div>
        {[...(a.workAcks ?? [])]
          .sort((x, y) => y.period.localeCompare(x.period))
          .slice(0, 6)
          .map((w) => (
            <div key={w.period} style={{ paddingLeft: 10 }}>
              <Chip tone={w.outcome === 'satisfied' ? 'ok' : 'warn'}>{w.outcome === 'satisfied' ? 'Satisfied' : 'Complaints'}</Chip>{' '}
              {w.period}, signed by {w.signer} on {dateLabel(w.signedOn)}: “{w.comment}”{w.action ? ` · Action: ${w.action}` : ''}{' '}
              <span className="muted">(uploaded by {w.by})</span>
            </div>
          ))}
      </div>
      <div>
        <div style={{ fontWeight: 600 }}>Satisfaction and complaints</div>
        {ratings.length === 0 && <div className="muted">Never rated.</div>}
        {ratings.slice(0, 3).map((r) => (
          <div key={r.at}>
            {r.score} of 5 · {r.from ? `from ${r.from}${r.via ? ` (${VIA_SHOWN[r.via]})` : ''}` : 'who at the client not recorded'} · {r.by}
            , {dateLabel(r.at.slice(0, 10))}
            {r.comment ? ` · ${r.comment}` : ''}
          </div>
        ))}
        {complaints.length === 0 && <div className="muted">No complaints on record.</div>}
        {complaints.slice(0, 5).map((c) => (
          <div key={c.id} className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <Chip tone={c.resolvedAt ? 'ok' : 'warn'}>{c.resolvedAt ? 'Closed' : 'Open'}</Chip>
            <span>
              {dateLabel(c.at.slice(0, 10))} · {c.from} ({VIA_SHOWN[c.via]}): {c.what}
              {c.resolvedAt ? ` · done: ${c.resolution} (${c.resolvedBy}, ${dateLabel(c.resolvedAt.slice(0, 10))})` : ''}
            </span>
            {act && !c.resolvedAt && (
              <button
                className="btn btn-ghost btn-sm"
                disabled={action.busy || note.trim().length < 3}
                title="Write what was done in the note"
                onClick={() => action.run(() => api.resolveClientComplaint(a.id, c.id, note, proof), 'Complaint closed.').then(clear)}
              >
                Close (what was done in the note)
              </button>
            )}
            {act && c.resolvedAt && (
              <button
                className="btn btn-ghost btn-sm"
                disabled={action.busy || note.trim().length < 5}
                title="The client says it is not fixed: write what is still wrong in the note, and pick how they said it"
                onClick={() => action.run(() => api.reopenClientComplaint(a.id, c.id, via, note), 'Complaint opened again.').then(clear)}
              >
                Client says not fixed: open again
              </button>
            )}
            {(c.reopened ?? []).length > 0 && <span className="muted small">opened again {c.reopened!.length}×</span>}
          </div>
        ))}
      </div>
      <div>
        <div style={{ fontWeight: 600 }}>Satisfaction and complaints</div>
        {ratings.length === 0 && <div className="muted">Never rated.</div>}
        {ratings.slice(0, 3).map((r) => (
          <div key={r.at}>
            {r.score} of 5 · {r.from ? `from ${r.from}${r.via ? ` (${VIA_SHOWN[r.via]})` : ''}` : 'who at the client not recorded'} · {r.by}
            , {dateLabel(r.at.slice(0, 10))}
            {r.comment ? ` · ${r.comment}` : ''}
          </div>
        ))}
        {complaints.length === 0 && <div className="muted">No complaints on record.</div>}
        {complaints.slice(0, 5).map((c) => (
          <div key={c.id} className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <Chip tone={c.resolvedAt ? 'ok' : 'warn'}>{c.resolvedAt ? 'Closed' : 'Open'}</Chip>
            <span>
              {dateLabel(c.at.slice(0, 10))} · {c.from} ({VIA_SHOWN[c.via]}): {c.what}
              {c.resolvedAt ? ` · done: ${c.resolution} (${c.resolvedBy}, ${dateLabel(c.resolvedAt.slice(0, 10))})` : ''}
            </span>
            {act && !c.resolvedAt && (
              <button
                className="btn btn-ghost btn-sm"
                disabled={action.busy || note.trim().length < 3}
                title="Write what was done in the note"
                onClick={() => action.run(() => api.resolveClientComplaint(a.id, c.id, note, proof), 'Complaint closed.').then(clear)}
              >
                Close (what was done in the note)
              </button>
            )}
            {act && c.resolvedAt && (
              <button
                className="btn btn-ghost btn-sm"
                disabled={action.busy || note.trim().length < 5}
                title="The client says it is not fixed: write what is still wrong in the note, and pick how they said it"
                onClick={() => action.run(() => api.reopenClientComplaint(a.id, c.id, via, note), 'Complaint opened again.').then(clear)}
              >
                Client says not fixed: open again
              </button>
            )}
            {(c.reopened ?? []).length > 0 && <span className="muted small">opened again {c.reopened!.length}×</span>}
          </div>
        ))}
      </div>
      {act && (
        <>
          <ProofPicker site={null} refText={a.name.slice(0, 20)} items={proof} onChange={setProof} documentsOnly />
          <Named label="Note">
            <input className="input" aria-label="Note" value={note} onChange={(e) => setNote(e.target.value)} />
          </Named>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <Named label="Contact">
              <select className="select" aria-label="Contact" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
                <option value="visit">Visit</option>
                <option value="meeting">Meeting</option>
                <option value="call">Call</option>
              </select>
            </Named>
            <button
              className="btn btn-sm"
              disabled={action.busy || note.trim().length < 3}
              onClick={() => action.run(() => api.clientContact(a.id, kind, note), 'Logged.').then(clear)}
            >
              Log contact
            </button>
            <Named label="Report month">
              <input className="input" type="month" aria-label="Report month" value={period} onChange={(e) => setPeriod(e.target.value)} />
            </Named>
            <button
              className="btn btn-sm"
              disabled={action.busy || !proof.length}
              onClick={() => action.run(() => api.clientReport(a.id, period, proof), 'Report recorded.').then(clear)}
            >
              Report sent
            </button>
          </div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <Named label="Who at the client">
              <input
                className="input"
                aria-label="Who at the client"
                placeholder="Who at the client (name, position)"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            </Named>
            <Named label="How they said it">
              <select
                className="select"
                aria-label="How they said it"
                value={via}
                onChange={(e) => setVia(e.target.value as keyof typeof VIA)}
              >
                {(Object.keys(VIA) as (keyof typeof VIA)[]).map((k) => (
                  <option key={k} value={k}>
                    {VIA[k]}
                  </option>
                ))}
              </select>
            </Named>
            <button
              className="btn btn-sm"
              disabled={action.busy || from.trim().length < 2 || note.trim().length < 3}
              title="Write the complaint in the note"
              onClick={() => action.run(() => api.clientComplaint(a.id, { from, via, what: note, proof }), 'Complaint logged.').then(clear)}
            >
              Log complaint (in the note)
            </button>
          </div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <span>Satisfaction</span>
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                className={`btn btn-sm${score === n ? ' btn-primary' : ''}`}
                aria-pressed={score === n}
                onClick={() => setScore(n)}
              >
                {n}
              </button>
            ))}
            <button
              className="btn btn-sm"
              disabled={action.busy || !score || from.trim().length < 2}
              title="Fill in who at the client gave it and how"
              onClick={() => action.run(() => api.clientRating(a.id, score, note, { from, via, proof }), 'Rating saved.').then(clear)}
            >
              Save rating
            </button>
          </div>
          {a.stage !== 'offboarding' && a.stage !== 'ended' && (
            <div>
              <button
                className="btn btn-ghost btn-sm"
                disabled={action.busy || note.trim().length < 3}
                title="Write the reason in the note"
                onClick={() => action.run(() => api.startOffboarding(a.id, note), 'Offboarding started.').then(clear)}
              >
                Start offboarding (reason in the note)
              </button>
            </div>
          )}
        </>
      )}
      {canBill && <InvoiceForm a={a} />}
      <SlipWaiver a={a} />
      {canBill && a.stage !== 'ended' && <ShareLinks a={a} />}
      {canBill && <WorkAckForm a={a} />}
      {canBill && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <span>Billing</span>
          <input
            className="input"
            type="month"
            aria-label="Invoiced to"
            value={bill.invoicedTo}
            onChange={(e) => setBill({ ...bill, invoicedTo: e.target.value })}
          />
          <Named label="Overdue RM">
            <input
              className="input"
              type="number"
              min={0}
              aria-label="Overdue RM"

              value={bill.overdueAmount || ''}
              onChange={(e) => setBill({ ...bill, overdueAmount: Number(e.target.value) || 0 })}
            />
          </Named>
          <Named label="Overdue days">
            <input
              className="input"
              type="number"
              min={0}
              aria-label="Overdue days"
              placeholder="Days overdue"
              value={bill.overdueDays || ''}
              onChange={(e) => setBill({ ...bill, overdueDays: Number(e.target.value) || 0 })}
            />
          </Named>
          <button
            className="btn btn-sm"
            disabled={action.busy}
            onClick={() => action.run(() => api.clientBilling(a.id, { ...bill, invoicedTo: bill.invoicedTo || null }), 'Billing updated.')}
          >
            Update billing
          </button>
        </div>
      )}
      <ErrorNotice error={action.error} />
    </div>
  );
}

/** Audit fix 2 (Fauzan, 1 Dec 2026, OPS-7): only the COO lets last month's invoice go before the client's signed slip, with a reason. */
function SlipWaiver({ a }: { a: Account }) {
  const { me } = useApp();
  const prev = new Date(Date.now() + 8 * 3_600_000);
  prev.setUTCDate(0);
  const [period, setPeriod] = useState(prev.toISOString().slice(0, 7));
  const [reason, setReason] = useState('');
  const act = useAction();
  if (me.user.opsTier !== 'coo') return null;
  const slip = (a.workAcks ?? []).some((w) => w.period === period);
  const waived = (a.slipWaivers ?? []).find((w) => w.period === period);
  const invoiced = (a.invoices ?? []).some((v) => v.period === period);
  return (
    <div className="small" style={{ display: 'flex', flexDirection: 'column', gap: 6 }} data-slip-waiver>
      <div style={{ fontWeight: 600 }}>Let an invoice go before the client's slip (COO)</div>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <Named label="Slip month">
          <input className="input" type="month" aria-label="Slip month" value={period} onChange={(e) => setPeriod(e.target.value)} />
        </Named>
        {slip ? (
          <Chip tone="ok">Slip uploaded</Chip>
        ) : waived ? (
          <Chip tone="warn">
            Let go by {waived.by}: {waived.reason}
          </Chip>
        ) : invoiced ? (
          <Chip tone="neutral">Invoice already recorded</Chip>
        ) : (
          <>
            <Named label="Reason">
              <input
                className="input"
                aria-label="Reason"
                placeholder="Reason (at least 10 characters)"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </Named>
            <button
              className="btn btn-sm btn-decide-yes"
              disabled={act.busy || reason.trim().length < 10}
              onClick={() =>
                act
                  .run(() => api.waiveClientSlip(a.id, period, reason), 'The invoice may go; the slip is still owed.')
                  .then((r) => r && setReason(''))
              }
            >
              Let it go
            </button>
          </>
        )}
      </div>
      <ErrorNotice error={act.error} />
    </div>
  );
}

/** Record each way an invoice was sent, with proof: by hand, by email, and in the client's system when needed. */
function InvoiceForm({ a }: { a: Account }) {
  const prev = new Date(Date.now() + 8 * 3_600_000);
  prev.setUTCDate(0);
  const [period, setPeriod] = useState(prev.toISOString().slice(0, 7));
  const [channel, setChannel] = useState<'hand' | 'email' | 'portal'>('hand');
  // Item 12 (Fauzan, 3 Dec 2026): when Finance already invoiced the month in SQL Account, that amount is filled in.
  const [amount, setAmount] = useState(
    a.invoiceSuggest?.from === 'finance' && a.invoiceSuggest.period === period ? a.invoiceSuggest.amount : 0,
  );
  const [portal, setPortal] = useState(a.invoicePortal ?? '');
  const [proof, setProof] = useState<ProofInput[]>([]);
  const act = useAction();
  const existing = (a.invoices ?? []).find((v) => v.period === period);
  // Audit fix A4 (Fauzan, 1 Dec 2026): last month's amount from the contracts, or the last invoice, to check and use.
  const sug = a.invoiceSuggest ?? null;
  const waits =
    !existing && !(a.workAcks ?? []).some((w) => w.period === period) && !(a.slipWaivers ?? []).some((w) => w.period === period);
  return (
    <div className="small" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ fontWeight: 600 }}>Record an invoice sent</div>
      {waits && (
        <div className="notice" data-tone="warn">
          The {period} invoice waits for the client's signed slip. Upload the slip below first, or ask the COO to let it go with a reason.
        </div>
      )}
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <Named label="Invoice month">
          <input className="input" type="month" aria-label="Invoice month" value={period} onChange={(e) => setPeriod(e.target.value)} />
        </Named>
        <Named label="Sent">
          <select className="select" aria-label="Sent" value={channel} onChange={(e) => setChannel(e.target.value as typeof channel)}>
            <option value="hand">By hand (client's received copy)</option>
            <option value="email">By email</option>
            {a.invoicePortal && <option value="portal">In {a.invoicePortal}</option>}
          </select>
        </Named>
        {!existing && sug && sug.period === period && amount !== sug.amount && (
          <button className="btn btn-sm" title={sug.note} onClick={() => setAmount(sug.amount)}>
            Use RM{sug.amount.toFixed(2)}
          </button>
        )}
        {!existing && (
          <Named label="Invoice RM">
            <input
              className="input"
              type="number"
              min={0}
              aria-label="Invoice RM"

              value={amount || ''}
              onChange={(e) => setAmount(Number(e.target.value) || 0)}
            />
          </Named>
        )}
      </div>
      {!existing && sug && sug.period === period && (
        <div className="muted small">
          Prima's amount: RM{sug.amount.toFixed(2)}. {sug.note}.
        </div>
      )}
      <ProofPicker site={null} refText="Invoice" items={proof} onChange={setProof} documentsOnly required />
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <button
          className="btn btn-primary btn-sm"
          disabled={act.busy || !proof.length || (!existing && !amount)}
          onClick={() =>
            act
              .run(() => api.clientInvoice(a.id, period, channel, existing ? null : amount, proof), 'Recorded.')
              .then((r) => r && setProof([]))
          }
        >
          Record
        </button>
        <Named label="Client system">
          <input
            className="input"
            aria-label="Client system"
            placeholder="Client's invoicing system, if any"
            value={portal}
            onChange={(e) => setPortal(e.target.value)}
          />
        </Named>
        <button
          className="btn btn-ghost btn-sm"
          disabled={act.busy}
          onClick={() => act.run(() => api.setInvoicePortal(a.id, portal || null), 'Saved.')}
        >
          Save system
        </button>
      </div>
      <ErrorNotice error={act.error} />
    </div>
  );
}

/**
 * Client report links (Fauzan, 3 Nov 2026: "Shared report links first"). The company manager makes a read-only link
 * for one period that expires; the client opens it without a Prima sign-in and sees only its own sites. No staff or
 * guard names, no case descriptions, no money owed. Any link can be revoked with a reason.
 */
function ShareLinks({ a }: { a: Account }) {
  const today = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
  // Default: last calendar month, so its invoice and report are on the page (only whole months inside the period are).
  const lastEnd = new Date(Date.now() + 8 * 3_600_000);
  lastEnd.setUTCDate(0);
  const prevTo = lastEnd.toISOString().slice(0, 10);
  const prevFrom = `${prevTo.slice(0, 7)}-01`;
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ recipient: '', from: prevFrom, to: prevTo, days: 7 });
  const [made, setMade] = useState<{ url: string | null } | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<ClientShareReport | null>(null);
  const act = useAction();
  const view = useLoad(() => (open ? api.clientShareLinks(a.id) : Promise.resolve(null)), [a.id, open]);
  const full = (u: string) => (u.startsWith('/') ? `${window.location.origin}${u}` : u);
  if (!open)
    return (
      <div>
        <button className="btn btn-ghost btn-sm" onClick={() => setOpen(true)}>
          Client report links
        </button>
      </div>
    );
  const d = view.data;
  return (
    <div className="small" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ fontWeight: 600 }}>Client report links</div>
      <div className="muted">
        Read-only page for this client: its own sites, patrol scans, supervisor visits, incidents, emergency alerts, complaints and invoices
        sent. No staff names, no case details, no amounts owed. Invoices show as sent, never as paid. Invoices and monthly reports appear
        only for months wholly inside the period.
      </div>
      {view.error && <ErrorNotice error={{ message: view.error, findings: [] }} />}
      {!d && !view.error && <Loading what="links" />}
      {d && !d.linksOn && (
        <div className="muted">Report links are switched off on this server until the link key and public address are set.</div>
      )}
      {d?.canCreate && d.linksOn && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <Named label="Link for">
            <input
              className="input"
              aria-label="Link for"
              placeholder="Who receives it (name or role)"
              value={form.recipient}
              onChange={(e) => setForm({ ...form, recipient: e.target.value })}
            />
          </Named>
          <Named label="Report from">
            <input
              className="input"
              type="date"
              aria-label="Report from"
              value={form.from}
              max={today}
              onChange={(e) => setForm({ ...form, from: e.target.value })}
            />
          </Named>
          <Named label="Report to">
            <input
              className="input"
              type="date"
              aria-label="Report to"
              value={form.to}
              max={today}
              onChange={(e) => setForm({ ...form, to: e.target.value })}
            />
          </Named>
          <Named label="Link open for">
            <select
              className="select"
              aria-label="Link open for"
              value={form.days}
              onChange={(e) => setForm({ ...form, days: Number(e.target.value) })}
            >
              {[1, 3, 7, 14, 30].map((n) => (
                <option key={n} value={n}>
                  Open {n} day{n > 1 ? 's' : ''}
                </option>
              ))}
            </select>
          </Named>
          <button
            className="btn btn-primary btn-sm"
            disabled={act.busy || form.recipient.trim().length < 3}
            onClick={() => act.run(() => api.createClientShareLink(a.id, form), 'Link made.').then((r) => r && setMade({ url: r.url }))}
          >
            Make link
          </button>
        </div>
      )}
      {made && (
        <div className="card" style={{ padding: 8 }}>
          {made.url ? (
            <>
              <div>Send this link to the client by your usual email. It is shown once here; make a new one if it is lost.</div>
              <code style={{ wordBreak: 'break-all' }}>{full(made.url)}</code>
              <div>
                <button className="btn btn-ghost btn-sm" onClick={() => void navigator.clipboard?.writeText(full(made.url!))}>
                  Copy link
                </button>
              </div>
            </>
          ) : (
            <div>
              Link made. This test build has no server, so the link cannot be opened from outside: use Preview to see the client page.
            </div>
          )}
        </div>
      )}
      {d && d.links.length > 0 && (
        <div className="table-wrap" tabIndex={0}>
          <table className="small">
            <thead>
              <tr>
                <th>For</th>
                <th>Period</th>
                <th>Open until</th>
                <th>Opened</th>
                <th>State</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {[...d.links].reverse().map((l) => (
                <tr key={l.id}>
                  <td>{l.recipient}</td>
                  <td>
                    {dateLabel(l.from)} to {dateLabel(l.to)}
                  </td>
                  <td>{dateLabel(l.expiresOn)}</td>
                  <td>{l.views ? `${l.views}x, last ${dateTimeLabel(l.lastViewAt!)}` : 'Not yet'}</td>
                  <td>
                    {l.revokedAt ? (
                      <Chip tone="neutral">Revoked</Chip>
                    ) : l.live ? (
                      <Chip tone="ok">Open</Chip>
                    ) : (
                      <Chip tone="neutral">Expired</Chip>
                    )}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button
                      className="btn btn-ghost btn-sm"
                      disabled={act.busy}
                      onClick={() => act.run(() => api.previewClientShareLink(a.id, l.id)).then((r) => r && setPreview(r))}
                    >
                      Preview
                    </button>
                    {l.live && d.canRevoke !== false && (
                      <button
                        data-no-confirm
                        className="btn btn-ghost btn-sm"
                        onClick={() => {
                          setRevoking(l.id);
                          setReason('');
                        }}
                      >
                        Revoke
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {revoking && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <Named label="Why revoke">
            <input
              className="input"
              aria-label="Why revoke"
              placeholder="Why (required)"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Named>
          <button
            data-step="final"
            className="btn btn-sm"
            disabled={act.busy || reason.trim().length < 5}
            onClick={() =>
              act
                .run(() => api.revokeClientShareLink(a.id, revoking, reason), 'Link revoked.')
                .then((r) => r !== undefined && setRevoking(null))
            }
          >
            Revoke link
          </button>
          <button className="btn btn-ghost btn-sm" onClick={() => setRevoking(null)}>
            Close
          </button>
        </div>
      )}
      {d?.fromLink && (d.fromLink.ratings.length > 0 || d.fromLink.requests.length > 0) && (
        <div className="card" style={{ padding: 8 }}>
          <div style={{ fontWeight: 600 }}>Sent by the client through the link</div>
          {d.fromLink.ratings.map((r) => (
            <div key={r.at}>
              {dateTimeLabel(r.at)}: score {r.score} of 5 from {r.from ?? 'the client'}
              {r.comment ? `: ${r.comment}` : ''}
            </div>
          ))}
          {d.fromLink.requests.map((q) => (
            <div key={q.id}>
              {dateTimeLabel(q.at)}: request from {q.from}: {q.what}
              {q.neededBy ? ` (needed by ${dateLabel(q.neededBy)})` : ''}{' '}
              <Chip tone={q.status === 'open' ? 'warn' : 'neutral'}>{q.status === 'open' ? 'Open' : 'Closed'}</Chip>
            </div>
          ))}
          <div className="muted">The Operations Manager in the area closes requests under Requests on this client.</div>
        </div>
      )}
      <ErrorNotice error={act.error} />
      {preview && <SharePreview r={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}

/** Client portal board (A7): the OM manages links and what clients send, the company manager monitors, the COO oversees. */
export function ClientPortalPanel() {
  const [open, setOpen] = useState(false);
  const view = useLoad(() => (open ? api.clientPortalBoard() : Promise.resolve(null)), [open]);
  if (!open)
    return (
      <div>
        <button className="btn btn-ghost btn-sm" onClick={() => setOpen(true)}>
          Client portal: links and what clients sent
        </button>
      </div>
    );
  const d = view.data;
  return (
    <div className="card small" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ fontWeight: 600 }}>Client portal</div>
      {view.error && <ErrorNotice error={{ message: view.error, findings: [] }} />}
      {!d && !view.error && <Loading what="client portal" />}
      {d && (
        <>
          <div className="muted">
            {d.role === 'om'
              ? 'You make the links and handle what clients send.'
              : d.role === 'company'
                ? "You monitor your clients' links and what they send."
                : 'You oversee every client portal.'}{' '}
            {d.openRequests} open request{d.openRequests === 1 ? '' : 's'} from clients.
          </div>
          {d.rows.length === 0 ? (
            <div className="muted">No clients in your view.</div>
          ) : (
            <div className="table-wrap" tabIndex={0}>
              <table className="small">
                <thead>
                  <tr>
                    <th>Client</th>
                    <th>Company</th>
                    <th>Open links</th>
                    <th>Opened</th>
                    <th>Last score</th>
                    <th>Open requests</th>
                  </tr>
                </thead>
                <tbody>
                  {d.rows.map((r) => (
                    <tr key={r.clientId}>
                      <td>{r.client}</td>
                      <td>{r.companyName}</td>
                      <td>{r.liveLinks}</td>
                      <td>{r.views ? `${r.views}x${r.lastViewAt ? `, last ${dateTimeLabel(r.lastViewAt)}` : ''}` : 'Not yet'}</td>
                      <td>
                        {r.lastScore ?? 'None yet'}
                        {r.lowScores ? <Chip tone="warn">{r.lowScores} low</Chip> : null}
                      </td>
                      <td>
                        {r.openRequests}
                        {r.lateRequests ? <Chip tone="crit">{r.lateRequests} late</Chip> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** What the client sees on the link, shown to staff inside Prima. Opening it here is not counted as a client view. */
function SharePreview({ r, onClose }: { r: ClientShareReport; onClose: () => void }) {
  return (
    <Drawer
      title={`Client page: ${r.clientName}`}
      sub={`Period ${dateLabel(r.from)} to ${dateLabel(r.to)}. Open until ${dateLabel(r.expiresOn)}. Preview only.`}
      onClose={onClose}
    >
      <div className="small" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ fontWeight: 600 }}>Sites</div>
        <div className="table-wrap" tabIndex={0}>
          <table className="small">
            <thead>
              <tr>
                <th>Site</th>
                <th>Patrol checkpoints scanned</th>
                <th>Supervisor visits</th>
              </tr>
            </thead>
            <tbody>
              {r.sites.map((s) => (
                <tr key={s.name}>
                  <td>{s.name}</td>
                  <td>{s.patrolScans}</td>
                  <td>{s.visits}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div style={{ fontWeight: 600 }}>Incidents at the client's sites</div>
        {r.incidents.length ? (
          <div className="table-wrap" tabIndex={0}>
            <table className="small">
              <thead>
                <tr>
                  <th>Ref</th>
                  <th>Date</th>
                  <th>Site</th>
                  <th>Kind</th>
                  <th>Severity</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {r.incidents.map((c) => (
                  <tr key={c.ref}>
                    <td>{c.ref}</td>
                    <td>{dateLabel(c.on)}</td>
                    <td>{c.site}</td>
                    <td>{c.kind}</td>
                    <td>{c.severity}</td>
                    <td>{c.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="muted">None in this period.</div>
        )}
        <div style={{ fontWeight: 600 }}>Invoices sent</div>
        {r.invoices.length ? (
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {r.invoices.map((x) => (
              <li key={x.period}>
                {x.period}: RM {x.amount.toLocaleString('en-MY', { minimumFractionDigits: 2 })},{' '}
                {x.sentOn ? `sent ${dateLabel(x.sentOn)}` : 'not yet sent'}
              </li>
            ))}
          </ul>
        ) : (
          <div className="muted">None recorded for this period.</div>
        )}
        <div className="muted">The client page lists invoices sent. It is not a statement of account and does not show payments.</div>
        <div style={{ fontWeight: 600 }}>Monthly reports</div>
        <div>{r.reports.length ? r.reports.join(', ') : 'None recorded for this period.'}</div>
      </div>
    </Drawer>
  );
}

/**
 * The client's signed acknowledgement of a month's work (Fauzan, 4 Nov 2026): for all operations the OM uploads the
 * acknowledgement slip or signed paper by the 10th after the month closes and puts down the client's comment on the work.
 */
function WorkAckForm({ a }: { a: Account }) {
  const prev = new Date(Date.now() + 8 * 3_600_000);
  prev.setUTCDate(0);
  const [period, setPeriod] = useState(prev.toISOString().slice(0, 7));
  const [signedOn, setSignedOn] = useState(new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10));
  const [signer, setSigner] = useState('');
  const [outcome, setOutcome] = useState<'satisfied' | 'complaints'>('satisfied');
  const [comment, setComment] = useState('');
  const [action, setAction] = useState('');
  const [proof, setProof] = useState<ProofInput[]>([]);
  const act = useAction();
  const done = (a.workAcks ?? []).some((w) => w.period === period);
  const ready =
    proof.length > 0 &&
    signer.trim().length >= 2 &&
    comment.trim().length >= 2 &&
    (outcome === 'satisfied' || action.trim().length >= 3) &&
    !done;
  return (
    <div className="small" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ fontWeight: 600 }}>Client's acknowledgement of the month's work (due by the 10th)</div>
      <div className="muted">
        Upload the slip or the signed paper, and copy what the client wrote about the work. If the slip has no comment, write "No comment
        written".
      </div>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <Named label="Month of work">
          <input className="input" type="month" aria-label="Month of work" value={period} onChange={(e) => setPeriod(e.target.value)} />
        </Named>
        <Named label="Date signed">
          <input className="input" type="date" aria-label="Date signed" value={signedOn} onChange={(e) => setSignedOn(e.target.value)} />
        </Named>
        <Named label="Signed by">
          <input
            className="input"
            aria-label="Signed by"
            placeholder="Signed by (name and post)"
            value={signer}
            onChange={(e) => setSigner(e.target.value)}
          />
        </Named>
        <Named label="Client's view">
          <select
            className="select"
            aria-label="Client's view"
            value={outcome}
            onChange={(e) => setOutcome(e.target.value as typeof outcome)}
          >
            <option value="satisfied">Satisfied</option>
            <option value="complaints">Complaints about the work</option>
          </select>
        </Named>
      </div>
      <Named label="Client's comment">
        <textarea
          className="input"
          aria-label="Client's comment"
          placeholder="Client's comment on the work, as written"
          rows={2}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
        />
      </Named>
      {outcome === 'complaints' && (
        <Named label="What will be done">
          <input
            className="input"
            aria-label="What will be done"
            placeholder="What will be done about it (e.g. redo by a date)"
            value={action}
            onChange={(e) => setAction(e.target.value)}
          />
        </Named>
      )}
      <ProofPicker site={null} refText="Acknowledgement" items={proof} onChange={setProof} documentsOnly required />
      {done && <div className="muted">{period} is already recorded.</div>}
      <div>
        <button
          className="btn btn-primary btn-sm"
          disabled={act.busy || !ready}
          onClick={() =>
            act
              .run(
                () => api.clientWorkAck(a.id, { period, signedOn, signer, outcome, comment, action, proof }),
                'Acknowledgement recorded.',
              )
              .then((r) => {
                if (r) {
                  setProof([]);
                  setComment('');
                  setAction('');
                }
              })
          }
        >
          Record acknowledgement
        </button>
      </div>
      <ErrorNotice error={act.error} />
    </div>
  );
}

/** Open a new client: onboarding starts with every step open (company manager or Operations Manager and up). */
function NewClientForm({ options, onDone }: { options: ClientBoard['canAdd']; onDone: () => void }) {
  const act = useAction();
  const [companyId, setCompanyId] = useState(options[0]?.companyId ?? '');
  const co = options.find((o) => o.companyId === companyId) ?? options[0];
  const [name, setName] = useState('');
  const [siteIds, setSiteIds] = useState<string[]>([]);
  const [ends, setEnds] = useState('');
  return (
    <Drawer
      title="New client"
      sub="Onboarding starts with every step open: contract, survey, award, deployment, billing and PDPA."
      onClose={onDone}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {options.length > 1 && (
          <Named label="Company">
            <select
              className="select"
              aria-label="Company"
              value={companyId}
              onChange={(e) => {
                setCompanyId(e.target.value);
                setSiteIds([]);
              }}
            >
              {options.map((o) => (
                <option key={o.companyId} value={o.companyId}>
                  {o.companyName}
                </option>
              ))}
            </select>
          </Named>
        )}
        <Named label="Client name">
          <input className="input" aria-label="Client name" value={name} onChange={(e) => setName(e.target.value)} />
        </Named>
        <div className="muted small">Sites for this client (add a new site first under Sites if it is not listed)</div>
        <div className="row" style={{ flexWrap: 'wrap', gap: 6, maxHeight: 160, overflow: 'auto' }}>
          {co?.sites.length === 0 && <span className="muted small">No sites yet.</span>}
          {co?.sites.map((x) => (
            <label key={x.id} className="row small" style={{ gap: 4 }}>
              <input
                type="checkbox"
                checked={siteIds.includes(x.id)}
                onChange={(e) => setSiteIds(e.target.checked ? [...siteIds, x.id] : siteIds.filter((id) => id !== x.id))}
              />
              {x.name}
            </label>
          ))}
        </div>
        <label className="small muted" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          Contract ends (if known)
          <input className="input" type="date" aria-label="Contract ends on" value={ends} onChange={(e) => setEnds(e.target.value)} />
        </label>
        <button
          className="btn btn-primary btn-sm"
          disabled={act.busy || name.trim().length < 3}
          onClick={async () => {
            const ok = await act.run(
              () => api.addClientAccount({ companyId: co!.companyId, name, siteIds, contractEndsOn: ends || null }),
              'Client added. Onboarding has started.',
            );
            if (ok) onDone();
          }}
        >
          Save client
        </button>
        <ErrorNotice error={act.error} />
      </div>
    </Drawer>
  );
}

/** E9 (PIKM): the client information pack from Prima records, and the site risk briefing before a guard's first shift. */
function InfoPack({ clientId, siteIds }: { clientId: string; siteIds: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary style={{ fontWeight: 600 }}>Client information pack and risk briefings</summary>
      {open && <InfoPackBody clientId={clientId} siteIds={siteIds} />}
    </details>
  );
}

function InfoPackBody({ clientId, siteIds }: { clientId: string; siteIds: string[] }) {
  const { data, error } = useLoad(() => api.clientInfoPack(clientId), [clientId]);
  const [brief, setBrief] = useState({ personId: '', siteId: siteIds[0] ?? '', on: '', note: '' });
  const act = useAction();
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="pack" />;
  const tone = (st: string): Tone => (st === 'valid' || st === 'set' ? 'ok' : st === 'expired' ? 'crit' : 'unknown');
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div>
        {data.company?.name ?? 'Company unknown'} · {data.sites.map((x) => x.name).join(', ') || 'No site'}
        {data.unknown > 0 && <Chip tone="unknown">{data.unknown} unknown</Chip>}
      </div>
      <ul style={{ margin: 0, paddingLeft: 18 }}>
        {data.papers.map((p) => (
          <li key={p.what}>
            {p.what}: {p.reference ?? 'no record'} {p.expiresOn ? `(to ${dateLabel(p.expiresOn)})` : ''}{' '}
            <Chip tone={tone(p.state)}>{p.state}</Chip>
          </li>
        ))}
        {data.insurance.map((p, i) => (
          <li key={i}>
            Insurance {p.what}: {p.insurer ?? 'no record'} {p.policyNo ?? ''} <Chip tone={tone(p.state)}>{p.state}</Chip>
          </li>
        ))}
      </ul>
      <div style={{ fontWeight: 600 }}>Who to call</div>
      <ol style={{ margin: 0, paddingLeft: 18 }}>
        {data.contacts.map((c) => (
          <li key={c.step}>
            {c.step}: {c.name ?? <Chip tone="unknown">not set</Chip>}
          </li>
        ))}
      </ol>
      <div style={{ fontWeight: 600 }}>Complaints</div>
      <ol style={{ margin: 0, paddingLeft: 18 }}>
        {data.complaints.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ol>
      <div style={{ fontWeight: 600 }}>Record a site risk briefing (before a guard's first shift here)</div>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <Named label="Site">
          <select value={brief.siteId} onChange={(e) => setBrief({ ...brief, siteId: e.target.value })} aria-label="Site">
            {data.sites.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </Named>
        <Named label="Guard record ID">
          <input value={brief.personId} onChange={(e) => setBrief({ ...brief, personId: e.target.value })} aria-label="Guard record ID" />
        </Named>
        <Named label="Briefing date">
          <input type="date" value={brief.on} onChange={(e) => setBrief({ ...brief, on: e.target.value })} aria-label="Briefing date" />
        </Named>
        <Named label="What it covered">
          <input value={brief.note} onChange={(e) => setBrief({ ...brief, note: e.target.value })} aria-label="What it covered" />
        </Named>
        <button
          className="btn btn-sm"
          disabled={act.busy || !brief.personId || !brief.siteId || !brief.on}
          onClick={() => act.run(() => api.recordRiskBriefing({ ...brief, personId: brief.personId.trim() }), 'Briefing recorded')}
        >
          Record
        </button>
      </div>
      {act.error && <ErrorNotice error={act.error} />}
    </div>
  );
}
