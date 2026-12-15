import { Help } from '../help';
import { Named } from '../named';
import { useEffect, useState } from 'react';
import type { ProofInput } from '@prima/core';
import { api, type PdpaBoard, type PdpaCaseInput, type PdpaStepName } from '../api';
import { Chip, ErrorNotice, Kpi, Loading, dateLabel, dateTimeLabel, useAction, useLoad, type Tone } from '../ui';
import { DocList, ProofPicker } from './Proof';
import { ProductsPanel, ProposalPanel } from './Products';
import { DpoPanel, RequestsPanel } from './PdpaRights';
import { BreachRegisterPanel, ConsentsPanel, RegisterPanel } from './PdpaRegister';
import { ClientStepsPanel, DownloadsPanel, InboxPanel, KeepPanel, PdpaTodayPanel } from './PdpaOfficer';
import { Kpis } from '../kpis';

/**
 * PDPA (Fauzan, 26 Oct 2026). The PDPA officer manages every personal data matter and is monitored by the Operations
 * Director. Breaches: the PDP Commissioner within 72 hours, and the affected people within 7 days of that when the
 * harm is significant. The officer advises clients and gets their consent before a product that needs it is used,
 * and monitors the group's social media.
 */

type Case = PdpaBoard['cases'][number];
type Extra =
  'INBOX' | 'REGISTER' | 'CONSENTS' | 'BREACH_REGISTER' | 'PRODUCTS' | 'PROPOSAL' | 'REQUESTS' | 'DPO' | 'DOWNLOADS' | 'KEEP' | 'SETTINGS';

const EXTRA_LABEL: Record<Extra, string> = {
  INBOX: 'Inbox',
  REGISTER: 'Data register',
  CONSENTS: 'Consents',
  BREACH_REGISTER: 'Breach register',
  PRODUCTS: 'Products',
  PROPOSAL: 'Proposal check',
  REQUESTS: 'Data requests',
  DPO: 'DPO register',
  DOWNLOADS: 'Personal data downloads',
  KEEP: 'Keep periods',
  SETTINGS: 'Settings',
};

/** The time now, moving every 30 seconds, so the 72-hour clock counts down on screen without a reload. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** Hours and minutes left (or late) to a deadline, for the breach clock. */
function countdown(due: string, now: number): { late: boolean; text: string } {
  const ms = Date.parse(due) - now;
  const mins = Math.floor(Math.abs(ms) / 60_000);
  const text = `${Math.floor(mins / 60)} h ${mins % 60} min`;
  return ms < 0 ? { late: true, text: `${text} late` } : { late: false, text: `${text} left` };
}
type Kind = Case['kind'];

const TAB_LABEL: Record<Kind, string> = { BREACH: 'Breaches', CLIENT_CONSENT: 'Client consent', SOCIAL: 'Social media' };

export function PdpaView() {
  const { data, error } = useLoad(() => api.pdpaBoard(), []);
  const [tab, setTab] = useState<Kind | Extra>('BREACH');
  const [adding, setAdding] = useState(false);
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="PDPA" />;
  const officer = data.role === 'officer';
  // D3: the Chief of Staff acts on breaches while the PDPA officer is away.
  const covering = data.acts === 'cover';
  const rows = data.cases.filter((c) => c.kind === tab);
  const caseTab = tab === 'BREACH' || tab === 'CLIENT_CONSENT' || tab === 'SOCIAL';
  return (
    <div className="page">
      <div className="page-head">
        <h1>PDPA</h1>
        <Help className="muted">
          The PDPA officer handles every personal data matter. The Operations Director, the Chief of Staff and the CEO monitor. A breach
          goes to the PDP Commissioner within 72 hours, and to the affected people within 7 days after that when the harm is significant.
        </Help>
      </div>
      {!data.settings.enabled && (
        <div className="notice" data-tone="warn" role="status" style={{ marginBottom: 12 }}>
          PDPA is switched off by the Chief of Staff: PDPA alerts do not show on the leaders' screens. Records are kept and the legal duties
          still apply.
        </div>
      )}
      {covering && (
        <div className="notice" data-tone="warn" role="status" style={{ marginBottom: 12 }}>
          The PDPA officer is away today. You act on breaches, data requests and the inbox until the officer is back; every step you take is
          marked as cover and shown to the officer.
        </div>
      )}
      <PdpaTodayPanel />
      {data.counts.late > 0 && (
        <div className="notice" data-tone="crit" role="alert" style={{ marginBottom: 12 }}>
          {data.counts.late} breach{data.counts.late === 1 ? '' : 'es'} past the legal notice time.
        </div>
      )}
      <Kpis>
        <Kpi label="Open breaches" value={data.counts.breachesOpen} tone={data.counts.breachesOpen ? 'warn' : 'ok'} />
        <Kpi label="Late notices" value={data.counts.late} tone={data.counts.late ? 'crit' : 'ok'} />
        <Kpi label="Client consent pending" value={data.counts.consentPending} tone={data.counts.consentPending ? 'warn' : 'ok'} />
        <Kpi label="Social media open" value={data.counts.socialOpen} tone={data.counts.socialOpen ? 'warn' : 'ok'} />
      </Kpis>
      <div className="tabbar" role="tablist" aria-label="PDPA sections">
        {(Object.keys(TAB_LABEL) as Kind[]).map((k) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
            {TAB_LABEL[k]}
          </button>
        ))}
        {(Object.keys(EXTRA_LABEL) as Extra[]).map((k) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
            {EXTRA_LABEL[k]}
          </button>
        ))}
      </div>
      {tab === 'REGISTER' && <RegisterPanel />}
      {tab === 'CONSENTS' && <ConsentsPanel />}
      {tab === 'BREACH_REGISTER' && <BreachRegisterPanel data={data} />}
      {tab === 'PRODUCTS' && <ProductsPanel />}
      {tab === 'PROPOSAL' && <ProposalPanel />}
      {tab === 'REQUESTS' && <RequestsPanel />}
      {tab === 'DPO' && <DpoPanel />}
      {tab === 'INBOX' && <InboxPanel />}
      {tab === 'DOWNLOADS' && <DownloadsPanel />}
      {tab === 'KEEP' && <KeepPanel />}
      {tab === 'SETTINGS' && <SettingsPanel s={data.settings} />}
      {caseTab && (
        <section className="panel">
          <div className="panel-head">
            <h3>{TAB_LABEL[tab as Kind]}</h3>
            {(officer || (covering && tab === 'BREACH')) && !adding && (
              <button className="btn btn-sm" onClick={() => setAdding(true)}>
                Open a case
              </button>
            )}
          </div>
          {adding && <NewCase kind={tab as Kind} companies={data.companies} onDone={() => setAdding(false)} />}
          <div className="list">
            {rows.length === 0 && <div className="empty">Nothing here.</div>}
            {rows.map((c) => (
              <CaseLine key={c.id} c={c} officer={officer || (covering && c.kind === 'BREACH')} />
            ))}
          </div>
          {tab === 'CLIENT_CONSENT' && <ClientStepsPanel officer={officer} />}
        </section>
      )}
    </div>
  );
}

function caseChip(c: Case, now: number): [Tone, string] {
  if (c.status === 'closed') return ['ok', 'Closed'];
  const k = c.clock;
  if (c.kind === 'BREACH' && k) {
    if (!c.breach!.commissionerAt) {
      const left = countdown(k.commissionerDue, now);
      return left.late ? ['crit', `Commissioner: ${left.text}`] : ['warn', `Commissioner: ${left.text}`];
    }
    if (k.subjectsDue && !c.breach!.subjectsAt)
      return k.subjectsLate ? ['crit', 'People notice overdue'] : ['warn', `Tell people by ${dateLabel(k.subjectsDue)}`];
    return ['info', 'Notified, to close'];
  }
  if (c.kind === 'CLIENT_CONSENT') {
    const d = c.consent!.decision;
    if (d === 'given') return ['ok', 'Consent given'];
    if (d === 'refused') return ['crit', 'Client refused'];
    return ['warn', c.consent!.advisedAt ? 'Waiting for client' : 'Advise client'];
  }
  return [c.social?.risk === 'high' ? 'crit' : 'warn', `${c.social?.risk ?? 'low'} risk`];
}

function CaseLine({ c, officer }: { c: Case; officer: boolean }) {
  const [open, setOpen] = useState(false);
  const now = useNow();
  const [tone, label] = caseChip(c, now);
  return (
    <div className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
        <div>
          <div style={{ fontWeight: 600 }}>{c.title}</div>
          <div className="muted small">
            {c.companyName} · opened {dateTimeLabel(c.openedAt)} by {c.openedBy}
            {c.breach ? ` · ${c.breach.affected} people · ${c.breach.significantHarm ? 'significant harm' : 'no significant harm'}` : ''}
            {c.consent ? ` · ${c.consent.client}: ${c.consent.product}` : ''}
            {c.social ? ` · ${c.social.platform}` : ''}
          </div>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <Chip tone={tone}>{label}</Chip>
          <button className="btn btn-ghost btn-sm" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Hide' : officer && c.status === 'open' ? 'Act' : 'Steps'}
          </button>
        </div>
      </div>
      {open && <CaseDetail c={c} officer={officer} />}
    </div>
  );
}

function CaseDetail({ c, officer }: { c: Case; officer: boolean }) {
  const docs = useLoad(() => api.pdpaDocs(c.id), [c.id, c.steps.length]);
  const [note, setNote] = useState('');
  const [proof, setProof] = useState<ProofInput[]>([]);
  const act = useAction();
  const k = c.clock;
  const steps: [PdpaStepName, string, boolean][] = [];
  if (c.breach) {
    if (!c.breach.contained) steps.push(['contained', 'Contained', false]);
    if (!c.breach.commissionerAt) steps.push(['commissioner', 'Commissioner notified', true]);
    if (c.breach.significantHarm && !c.breach.subjectsAt) steps.push(['subjects', 'People notified', true]);
  }
  if (c.consent && c.consent.decision === 'pending') {
    if (!c.consent.advisedAt) steps.push(['advised', 'Client advised', false]);
    else steps.push(['consent_given', 'Consent given', true], ['consent_refused', 'Client refused', false]);
  }
  steps.push(['note', 'Add note', false], ['close', 'Close', false]);
  const run = (s: PdpaStepName) =>
    act
      .run(() => api.pdpaStep(c.id, s, note, proof), 'Saved.')
      .then((r) => {
        if (r) {
          setNote('');
          setProof([]);
        }
      });
  return (
    <div className="small" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {c.detail && <div style={{ whiteSpace: 'pre-wrap' }}>{c.detail}</div>}
      {c.social?.link && <div className="muted">Link: {c.social.link}</div>}
      {k && (
        <div>
          Found {dateTimeLabel(c.breach!.detectedAt)}. Commissioner due {dateTimeLabel(k.commissionerDue)}
          {c.breach!.commissionerAt ? `, notified ${dateTimeLabel(c.breach!.commissionerAt)}` : ''}.
          {k.subjectsDue
            ? ` People due ${dateLabel(k.subjectsDue)}${c.breach!.subjectsAt ? `, notified ${dateTimeLabel(c.breach!.subjectsAt)}` : ''}.`
            : ''}
        </div>
      )}
      <ul style={{ margin: 0, paddingLeft: 18 }}>
        {c.steps.length === 0 && <li className="muted">No steps yet.</li>}
        {c.steps.map((s, i) => (
          <li key={i}>
            {s.what} · {s.by}, {dateTimeLabel(s.at)}
          </li>
        ))}
      </ul>
      {c.breach && (
        <div>
          Data involved: {c.breach.dataKinds || 'not recorded'} · Cause: {c.breach.cause || 'not recorded'}
          {c.breach.remedy ? ` · Action taken: ${c.breach.remedy}` : ''}
        </div>
      )}
      {c.breach && officer && c.status === 'open' && <BreachDetails c={c} />}
      {docs.data && <DocList docs={docs.data} />}
      {officer && c.status === 'open' && (
        <>
          <ProofPicker site={null} refText="PDPA" items={proof} onChange={setProof} documentsOnly />
          <Named label="Note">
            <input
              className="input"
              aria-label="Note"
              placeholder="Note (required to close)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Named>
          <ErrorNotice error={act.error} />
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {steps.map(([s, label, needsProof]) => (
              <button
                key={s}
                className={`btn btn-sm${s === 'close' ? '' : ' btn-primary'}`}
                disabled={act.busy || (needsProof && !proof.length)}
                title={needsProof ? 'Attach the proof first' : undefined}
                onClick={() => run(s)}
              >
                {label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/**
 * PDPA settings (Fauzan, 5 Nov 2026): the Chief of Staff switches PDPA on or off; the PDPA officer or the Chief of Staff
 * sets how long the breach register is kept, never under 2 years. Every change needs a reason and is kept in the history.
 */
function SettingsPanel({ s }: { s: PdpaBoard['settings'] }) {
  const [years, setYears] = useState(String(s.keepYears));
  const [reason, setReason] = useState('');
  const act = useAction();
  const yearsNum = Number(years);
  const yearsOk = Number.isInteger(yearsNum) && yearsNum >= 2 && yearsNum <= 20 && yearsNum !== s.keepYears;
  const done = () => setReason('');
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Settings</h3>
        <Chip tone={s.enabled ? 'ok' : 'warn'}>{s.enabled ? 'PDPA on' : 'PDPA off'}</Chip>
      </div>
      {!s.installed && (
        <div className="notice" data-tone="warn" role="status" style={{ marginBottom: 10 }}>
          The PDPA settings are not installed in the database yet. They are installed when the CEO runs the database update.
        </div>
      )}
      <div className="list">
        <div className="list-item">
          <div>
            <div style={{ fontWeight: 600 }}>PDPA on or off</div>
            <div className="muted small">
              Only the Chief of Staff switches this. When off, PDPA alerts do not show on the leaders' screens. Records are kept.
            </div>
          </div>
        </div>
        <div className="list-item">
          <div>
            <div style={{ fontWeight: 600 }}>{`Breach register kept for ${s.keepYears} years`}</div>
            <div className="muted small">Set by the PDPA officer or the Chief of Staff. The law needs at least 2 years.</div>
          </div>
        </div>
      </div>
      {s.installed && (s.canSwitch || s.canSetKeep) && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '10px 16px 12px' }}>
          <Named label="Reason for the change">
            <input className="input" aria-label="Reason for the change" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Named>
          <ErrorNotice error={act.error} />
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {s.canSwitch && (
              <button
                className="btn btn-sm"
                disabled={act.busy || reason.trim().length < 3}
                onClick={() => act.run(() => api.setPdpaSettings({ enabled: !s.enabled }, reason), 'Saved.').then((r) => r && done())}
              >
                {s.enabled ? 'Switch PDPA off' : 'Switch PDPA on'}
              </button>
            )}
            {s.canSetKeep && (
              <>
                <Named label="Years to keep the breach register">
                  <input
                    className="input"
                    style={{ width: 90 }}
                    type="number"
                    min={2}
                    max={20}
                    aria-label="Years to keep the breach register"
                    value={years}
                    onChange={(e) => setYears(e.target.value)}
                  />
                </Named>
                <button
                  className="btn btn-sm"
                  disabled={act.busy || !yearsOk || reason.trim().length < 3}
                  onClick={() => act.run(() => api.setPdpaSettings({ keepYears: yearsNum }, reason), 'Saved.').then((r) => r && done())}
                >
                  Save keep period
                </button>
              </>
            )}
          </div>
        </div>
      )}
      {s.history.length > 0 && (
        <div className="list" style={{ marginTop: 10 }}>
          {[...s.history].reverse().map((h, i) => (
            <div className="list-item" key={i}>
              <div>
                <div style={{ fontWeight: 600 }}>{h.what}</div>
                <div className="muted small">
                  {h.by} · {dateTimeLabel(h.at)}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/** The breach register details; a breach cannot close without the data involved and the cause. */
function BreachDetails({ c }: { c: Case }) {
  const b = c.breach!;
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ dataKinds: b.dataKinds ?? '', cause: b.cause ?? '', remedy: b.remedy ?? '' });
  const act = useAction();
  if (!open)
    return (
      <div>
        <button className="btn btn-ghost btn-sm" onClick={() => setOpen(true)}>
          {b.dataKinds && b.cause ? 'Update breach register details' : 'Record breach register details'}
        </button>
      </div>
    );
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <Named label="Data involved">
        <input
          className="input"
          aria-label="Data involved"
          placeholder="Personal data involved, e.g. names and IC numbers"
          value={f.dataKinds}
          onChange={(e) => setF({ ...f, dataKinds: e.target.value })}
        />
      </Named>
      <Named label="Cause">
        <input
          className="input"
          aria-label="Cause"
          placeholder="How it happened"
          value={f.cause}
          onChange={(e) => setF({ ...f, cause: e.target.value })}
        />
      </Named>
      <Named label="Action taken">
        <input
          className="input"
          aria-label="Action taken"
          placeholder="What was done so it does not happen again"
          value={f.remedy}
          onChange={(e) => setF({ ...f, remedy: e.target.value })}
        />
      </Named>
      <ErrorNotice error={act.error} />
      <div className="row" style={{ gap: 6 }}>
        <button
          className="btn btn-primary btn-sm"
          disabled={act.busy || !f.dataKinds.trim() || f.cause.trim().length < 3}
          onClick={() => act.run(() => api.pdpaBreachDetails(c.id, f), 'Saved.').then((r) => r && setOpen(false))}
        >
          Save details
        </button>
        <button className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>
          Close
        </button>
      </div>
    </div>
  );
}

function NewCase({ kind, companies, onDone }: { kind: Kind; companies: PdpaBoard['companies']; onDone: () => void }) {
  const [f, setF] = useState<PdpaCaseInput>({
    kind,
    companyId: null,
    title: '',
    detail: '',
    affected: 0,
    significantHarm: false,
    risk: 'low',
  });
  const act = useAction();
  const set = (p: Partial<PdpaCaseInput>) => setF({ ...f, ...p });
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 10 }}>
      <Named label="Company">
        <select
          className="select"
          aria-label="Company"
          value={f.companyId ?? ''}
          onChange={(e) => set({ companyId: e.target.value || null })}
        >
          <option value="">PWVSB (group)</option>
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </Named>
      <Named label="Title">
        <input className="input" aria-label="Title" value={f.title} onChange={(e) => set({ title: e.target.value })} />
      </Named>
      <Named label="What happened">
        <textarea
          className="textarea"
          aria-label="What happened"

          value={f.detail}
          onChange={(e) => set({ detail: e.target.value })}
        />
      </Named>
      {kind === 'BREACH' && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <label className="small">
            Found at{' '}
            <input
              className="input"
              type="datetime-local"
              aria-label="Found at"
              onChange={(e) => set({ detectedAt: e.target.value ? `${e.target.value}:00+08:00` : undefined })}
            />
          </label>
          <input
            className="input"
            type="number"
            min={0}
            aria-label="People affected"
            placeholder="People affected"
            value={f.affected || ''}
            onChange={(e) => set({ affected: Number(e.target.value) || 0 })}
          />
          <label className="small">
            <input type="checkbox" checked={!!f.significantHarm} onChange={(e) => set({ significantHarm: e.target.checked })} /> Significant
            harm likely
          </label>
          <input
            className="input"
            aria-label="Data involved"
            placeholder="Personal data involved"
            value={f.dataKinds ?? ''}
            onChange={(e) => set({ dataKinds: e.target.value })}
          />
          <Named label="Cause">
            <input
              className="input"
              aria-label="Cause"
              placeholder="How it happened (if known)"
              value={f.cause ?? ''}
              onChange={(e) => set({ cause: e.target.value })}
            />
          </Named>
        </div>
      )}
      {kind === 'CLIENT_CONSENT' && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <Named label="Client">
            <input className="input" aria-label="Client" value={f.client ?? ''} onChange={(e) => set({ client: e.target.value })} />
          </Named>
          <Named label="Product">
            <input
              className="input"
              aria-label="Product"
              placeholder="Product, e.g. CCTV"
              value={f.product ?? ''}
              onChange={(e) => set({ product: e.target.value })}
            />
          </Named>
        </div>
      )}
      {kind === 'SOCIAL' && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <Named label="Platform">
            <input className="input" aria-label="Platform" value={f.platform ?? ''} onChange={(e) => set({ platform: e.target.value })} />
          </Named>
          <Named label="Link">
            <input className="input" aria-label="Link" value={f.link ?? ''} onChange={(e) => set({ link: e.target.value })} />
          </Named>
          <Named label="Risk">
            <select
              className="select"
              aria-label="Risk"
              value={f.risk}
              onChange={(e) => set({ risk: e.target.value as 'low' | 'medium' | 'high' })}
            >
              <option value="low">Low risk</option>
              <option value="medium">Medium risk</option>
              <option value="high">High risk</option>
            </select>
          </Named>
        </div>
      )}
      <ErrorNotice error={act.error} />
      <div className="row" style={{ gap: 6 }}>
        <button
          className="btn btn-primary btn-sm"
          disabled={act.busy || f.title.trim().length < 3}
          onClick={() => act.run(() => api.openPdpaCase({ ...f, kind }), 'Case opened.').then((r) => r && onDone())}
        >
          Open case
        </button>
        <button className="btn btn-ghost btn-sm" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}
