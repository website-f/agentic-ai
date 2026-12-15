import { Help } from '../help';
import { Named } from '../named';
import { useState } from 'react';
import { RecordButton } from './RecordForm';
import { api, type Insurance, type InsuranceRenewInput } from '../api';
import { useApp } from '../App';
import { KeyIn } from '../KeyIn';
import { Chip, Drawer, ErrorNotice, ExpiryChip, Kpi, Loading, dateLabel, dateTimeLabel, useAction, useLoad, type Tone } from '../ui';
import { Kpis } from '../kpis';
import { ProofPicker } from './Proof';
import type { ProofInput } from '@prima/core';

type Tab = 'alerts' | 'policies' | 'premiums' | 'claims' | 'guarantees' | 'companies' | 'history';

const TABS: { id: Tab; label: string }[] = [
  { id: 'alerts', label: 'To chase' },
  { id: 'policies', label: 'Policies' },
  { id: 'premiums', label: 'Premiums' },
  { id: 'claims', label: 'Claims' },
  { id: 'guarantees', label: 'Guarantees' },
  { id: 'companies', label: 'Companies' },
  { id: 'history', label: 'History' },
];

type PolicyRow = Insurance['policies'][number];

const rm = (v: number) => `RM ${v.toLocaleString('en-MY')}`;

const CLAIM_STATUS: Record<Insurance['claims'][number]['claim']['status'], { label: string; tone: Tone }> = {
  to_notify: { label: 'Insurer not told', tone: 'crit' },
  notified: { label: 'Insurer told', tone: 'info' },
  documents: { label: 'Sending documents', tone: 'info' },
  assessing: { label: 'Adjuster assessing', tone: 'info' },
  offered: { label: 'Insurer offered', tone: 'warn' },
  settled: { label: 'Settled', tone: 'ok' },
  rejected: { label: 'Rejected', tone: 'neutral' },
};

const GUARANTEE_STATE: Record<Insurance['guarantees'][number]['state'], { label: string; tone: Tone }> = {
  lapsed: { label: 'Expired, contract running', tone: 'crit' },
  extend: { label: 'Extend before contract ends', tone: 'warn' },
  release: { label: 'Ask for release', tone: 'info' },
  short: { label: 'Ends before contract', tone: 'neutral' },
  ok: { label: 'Valid to contract end', tone: 'ok' },
  released: { label: 'Released', tone: 'neutral' },
};

const PREMIUM: Record<Insurance['policies'][number]['premium'], { label: string; tone: Tone }> = {
  overdue: { label: 'Unpaid, overdue', tone: 'crit' },
  due: { label: 'Due soon', tone: 'warn' },
  later: { label: 'Not due yet', tone: 'neutral' },
  paid: { label: 'Paid', tone: 'ok' },
};

/**
 * Chief of Staff insurance section (Fauzan, 25 Oct 2026): premiums, every insurance matter and
 * guarantees, for every company. The section chases; each company's board and Finance pay, sign and settle.
 */
export function InsuranceView() {
  const { me } = useApp();
  const [tab, setTab] = useState<Tab>('alerts');
  const { data, error } = useLoad(() => api.insurance(), []);
  if (error)
    return (
      <div className="page">
        <ErrorNotice error={error} />
      </div>
    );
  if (!data)
    return (
      <div className="page">
        <Loading what="insurance" />
      </div>
    );
  const t = data.tiles;
  const group = me.user.role === 'director' || me.user.role === 'pwvsb_officer';
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Insurance</h1>
          <p>
            Premiums, policies, claims and guarantees{group ? ' for every company' : ''}. The Chief of Staff's insurance section follows up;
            paying a premium, signing a guarantee or accepting a settlement stays with the company's board and Finance. A company with no
            records loaded shows Unknown, never as covered.
          </p>
        </div>
      </div>
      <Kpis>
        <Kpi
          label="Cover gaps"
          value={t.coverGaps + t.lapsed}
          tone={t.coverGaps + t.lapsed ? 'crit' : 'ok'}
          note={`${t.lapsed} lapsed, ${t.coverGaps} missing`}
        />
        <Kpi
          label="Renewals due"
          value={t.expiring}
          tone={t.expiring ? 'warn' : 'ok'}
          note={`Within ${data.rules.renewDays} days, not renewed`}
        />
        <Kpi
          label="Premiums to pay"
          value={rm(t.premiumUnpaid)}
          tone={t.premiumsOverdue ? 'crit' : t.premiumsDue ? 'warn' : 'ok'}
          note={`${t.premiumsOverdue} overdue, ${t.premiumsDue} due within ${data.rules.premiumDays.firstDays} days (second reminder at ${data.rules.premiumDays.secondDays})`}
        />
        <Kpi label="Annual premiums" value={rm(t.premiumYear)} note="Companies with records" />
        <Kpi
          label="Claims open"
          value={t.claimsOpen}
          tone={t.claimsNotNotified ? 'crit' : t.claimsOpen ? 'info' : 'ok'}
          note={`${t.claimsNotNotified} insurer not told yet`}
        />
        <Kpi
          label="Guarantees out"
          value={rm(t.guaranteesLive)}
          tone={t.guaranteesAction ? 'warn' : 'ok'}
          note={`${t.guaranteesAction} to extend or release`}
        />
        {group && (
          <Kpi label="Companies unknown" value={t.unknown} tone={t.unknown ? 'unknown' : 'ok'} note="No insurance records loaded" />
        )}
      </Kpis>
      <div className="tabbar" role="tablist" aria-label="Insurance sections">
        {TABS.map((x) => (
          <button key={x.id} role="tab" aria-selected={tab === x.id} onClick={() => setTab(x.id)}>
            {x.label}
            {x.id === 'alerts' && data.alerts.length > 0 && <span className="tab-count">{data.alerts.length}</span>}
          </button>
        ))}
      </div>
      {tab === 'alerts' && <Alerts data={data} />}
      {tab === 'policies' && <Policies data={data} />}
      {tab === 'premiums' && <Premiums data={data} />}
      {tab === 'claims' && (
        <>
          <CasesToCheck data={data} />
          <Claims data={data} />
          <ClientClaims data={data} />
        </>
      )}
      {tab === 'guarantees' && <Guarantees data={data} />}
      {tab === 'companies' && <Companies data={data} />}
      {tab === 'history' && <History data={data} />}
    </div>
  );
}

function Alerts({ data }: { data: Insurance }) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>To chase</h2>
        <span className="muted small">Most urgent first</span>
      </div>
      <div className="list">
        {data.alerts.length === 0 && <div className="empty">Nothing to chase.</div>}
        {data.alerts.map((a, i) => (
          <div key={i} className="list-item">
            <div>
              <div style={{ fontWeight: 600 }}>{a.title}</div>
              <div className="muted small">{a.detail}</div>
              <div className="small">{a.companyName}</div>
            </div>
            <Chip tone={a.tone}>{a.kind}</Chip>
          </div>
        ))}
      </div>
    </section>
  );
}

function Policies({ data }: { data: Insurance }) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Policies</h2>
        <span className="muted small">Renewal starts {data.rules.renewDays} days before expiry</span>
        <AddFor kind="insurancePolicy" label="Add policy" />
      </div>
      <div className="list">
        {data.policies.length === 0 && <div className="empty">No policies recorded.</div>}
        {data.policies.map((r) => (
          <div key={r.policy.id} className="list-item">
            <div>
              <div style={{ fontWeight: 600 }}>{r.label}</div>
              <div className="muted small">
                {r.policy.insurer} · {r.policy.policyNo}
                {r.policy.broker ? ` · via ${r.policy.broker}` : ''}
              </div>
              <div className="muted small">
                Cover {rm(r.policy.sumInsured)} · premium {rm(r.policy.premium)} a year · {dateLabel(r.policy.startsOn)} to{' '}
                {dateLabel(r.policy.expiresOn)}
                {r.cover.status === 'DUE'
                  ? ` · renewal ${r.policy.renewal === 'renewed' ? 'done' : r.policy.renewal === 'quotes' ? 'quotes in hand' : 'not started'}`
                  : ''}
              </div>
              <div className="muted small">
                {r.policy.scheduleRef ? `Schedule: ${r.policy.scheduleRef}` : 'Policy schedule not on file'}
                {r.renewedBy ? ` · renewed as ${r.renewedBy.policyNo} from ${dateLabel(r.renewedBy.startsOn)}` : ''}
              </div>
              <div className="small">{r.companyName}</div>
              {r.canAct && <PolicySteps r={r} />}
            </div>
            <div className="row" style={{ gap: 6 }}>
              <ExpiryChip status={r.cover.status} daysLeft={r.cover.daysLeft} />
              {!r.renewedBy && <RecordButton kind="insurancePolicy" id={r.policy.id} />}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function Premiums({ data }: { data: Insurance }) {
  const rows = [...data.policies].sort((a, b) => a.policy.premiumDueOn.localeCompare(b.policy.premiumDueOn));
  const order = { overdue: 0, due: 1, later: 2, paid: 3 } as const;
  rows.sort((a, b) => order[a.premium] - order[b.premium]);
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Premiums</h2>
        <span className="muted small">Cash before cover: an unpaid premium can leave the company without cover</span>
      </div>
      <div className="list">
        {rows.map((r) => {
          const p = PREMIUM[r.premium];
          return (
            <div key={r.policy.id} className="list-item">
              <div>
                <div style={{ fontWeight: 600 }}>
                  {rm(r.policy.premium)} · {r.label}
                </div>
                <div className="muted small">
                  {r.policy.premiumPayment
                    ? `Paid ${dateLabel(r.policy.premiumPayment.on)}, ref ${r.policy.premiumPayment.ref}`
                    : r.policy.premiumPaidOn
                      ? `Paid ${dateLabel(r.policy.premiumPaidOn)}, no payment reference recorded`
                      : r.premiumDaysLeft < 0
                        ? `Was due ${dateLabel(r.policy.premiumDueOn)}, ${-r.premiumDaysLeft} days ago`
                        : `Due ${dateLabel(r.policy.premiumDueOn)}, in ${r.premiumDaysLeft} days`}{' '}
                  · {r.policy.insurer}
                </div>
                <div className="small">{r.companyName}</div>
              </div>
              <div className="row" style={{ gap: 6 }}>
                <Chip tone={r.paidWithoutRef ? 'warn' : p.tone}>{r.paidWithoutRef ? 'Paid, no reference' : p.label}</Chip>
                {r.canAct && r.premium !== 'paid' && <PremiumForm policyId={r.policy.id} />}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Claims({ data }: { data: Insurance }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const open = data.claims.find((r) => r.claim.id === openId) ?? null;
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Claims</h2>
        <span className="muted small">
          Tell the insurer within {data.rules.noticeDays} days of the incident; chase after {data.rules.claimAge} days
        </span>
        <AddFor kind="insuranceClaim" label="Add claim" />
      </div>
      <div className="list">
        {data.claims.length === 0 && <div className="empty">No claims.</div>}
        {data.claims.map((r) => {
          const s = CLAIM_STATUS[r.claim.status];
          return (
            <div key={r.claim.id} className="list-item">
              <div>
                <div style={{ fontWeight: 600 }}>{r.claim.what}</div>
                <div className="muted small">
                  {r.claim.ref} · {r.policyLabel} · {rm(r.claim.amountClaimed)} claimed{r.caseId ? ' · opened from the case' : ''}
                  {r.claim.settledAmount !== null ? `, ${rm(r.claim.settledAmount)} paid ${dateLabel(r.claim.settledOn)}` : ''}
                </div>
                <div className="muted small">
                  Incident {dateLabel(r.claim.incidentOn)}
                  {r.claim.notifiedOn
                    ? ` · insurer told ${dateLabel(r.claim.notifiedOn)}`
                    : ` · ${r.sinceIncident} days and the insurer is not told`}
                </div>
                <div className="small">{r.companyName}</div>
              </div>
              <div className="row" style={{ gap: 6 }}>
                <Chip tone={s.tone}>{s.label}</Chip>
                {!r.covered && <Chip tone="warn">Outside cover dates</Chip>}
                <button className="btn btn-sm" onClick={() => setOpenId(r.claim.id)}>
                  Steps
                </button>
                {r.claim.status === 'to_notify' && <RecordButton kind="insuranceClaim" id={r.claim.id} />}
              </div>
            </div>
          );
        })}
      </div>
      {open && <ClaimDrawer row={open} onClose={() => setOpenId(null)} />}
    </section>
  );
}

type ClaimRow = Insurance['claims'][number];

/** Masterplan 61: each claim step is recorded by a person with its reference. Prima never contacts the insurer. */
function ClaimDrawer({ row: r, onClose }: { row: ClaimRow; onClose: () => void }) {
  const act = useAction();
  const c = r.claim;
  const [f, setF] = useState<Record<string, string>>({});
  const set = (k: string) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const input = (k: string, label: string, type = 'text') => (
    <input className="input" type={type} aria-label={label} placeholder={label} value={f[k] ?? ''} onChange={set(k)} />
  );
  const step = (action: string, body: Record<string, unknown>, done: string) =>
    act.run(() => api.insuranceClaimAct(c.id, action, body), done).then((x) => x !== undefined && setF({}));
  const keep = r.can.keep;
  return (
    <Drawer title={c.ref} sub={`${r.companyName} · ${r.policyLabel}`} onClose={onClose}>
      <section className="panel">
        <Help className="small muted">
          Staff record each step with its reference. Prima does not contact the insurer, accept offers by itself or receive money.
        </Help>
        {!r.covered && (
          <div className="notice" data-tone="warn">
            The incident date is outside the policy period. Check cover with the insurer or broker.
          </div>
        )}
        <div className="list">
          <div className="list-item">
            <span>Claimed</span>
            <span>{rm(c.amountClaimed)}</span>
          </div>
          {c.insurerRef && (
            <div className="list-item">
              <span>Insurer reference</span>
              <span>
                {c.insurerRef} ({c.notifyHow})
              </span>
            </div>
          )}
          {c.offer && (
            <div className="list-item">
              <span>Offer</span>
              <span>
                {rm(c.offer.amount)} · {c.offer.ref}
              </span>
            </div>
          )}
          {c.accepted && (
            <div className="list-item">
              <span>Accepted by</span>
              <span>
                {c.accepted.by}: {c.accepted.note}
              </span>
            </div>
          )}
          {c.received && (
            <div className="list-item">
              <span>Money received</span>
              <span>
                {dateLabel(c.received.on)} · {c.received.bankRef} · {c.received.by}
              </span>
            </div>
          )}
          {c.rejection && (
            <div className="list-item">
              <span>Rejected</span>
              <span>
                {c.rejection.reason} ({c.rejection.ref})
              </span>
            </div>
          )}
          {c.appeal && (
            <div className="list-item">
              <span>Appeal</span>
              <span>{c.appeal.reason}</span>
            </div>
          )}
        </div>
        {(c.status === 'notified' || c.status === 'documents') && (
          <>
            <h3>Documents</h3>
            <div className="list">
              {(c.docs ?? []).map((d) => (
                <div className="list-item" key={d.name}>
                  <span>{d.name}</span>
                  <span className="small">{d.ref}</span>
                </div>
              ))}
            </div>
            {r.missingDocs.length > 0 && (
              <div className="notice">Usually still needed: {r.missingDocs.join(', ')}. The insurer&apos;s own list wins.</div>
            )}
          </>
        )}
        {keep && c.status === 'to_notify' && (
          <div className="list" style={{ gap: 6 }}>
            {input('on', 'Date the insurer was told', 'date')}
            {input('insurerRef', 'Insurer claim reference')}
            {input('how', 'How (email, letter, portal, broker)')}
            <button
              className="btn btn-primary btn-sm"
              disabled={act.busy}
              onClick={() => step('notify', { on: f.on, insurerRef: f.insurerRef, how: f.how }, 'Recorded: insurer told.')}
            >
              Record insurer told
            </button>
          </div>
        )}
        {keep && (c.status === 'notified' || c.status === 'documents') && (
          <div className="list" style={{ gap: 6 }}>
            <Named label="Document">
              <select className="select" aria-label="Document" value={f.name ?? ''} onChange={set('name')}>
                <option value="">Choose or type a document</option>
                {r.typicalDocs.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </Named>
            {input('name', 'Document name')}
            {input('ref', 'Document reference or file number')}
            <button
              className="btn btn-sm"
              disabled={act.busy}
              onClick={() => step('add_doc', { name: f.name, ref: f.ref }, 'Document added.')}
            >
              Add document
            </button>
            {c.status === 'documents' && (
              <>
                {input('on', 'Date documents went to the insurer', 'date')}
                <button
                  className="btn btn-primary btn-sm"
                  disabled={act.busy || r.missingDocs.length > 0}
                  onClick={() => step('submit', { on: f.on }, 'Sent for assessment.')}
                >
                  Sent for assessment
                </button>
              </>
            )}
          </div>
        )}
        {keep && c.status === 'assessing' && (
          <div className="list" style={{ gap: 6 }}>
            {input('amount', 'Amount offered (RM)')}
            {input('ref', 'Offer or discharge letter reference')}
            {input('on', 'Offer date', 'date')}
            <button
              className="btn btn-sm"
              disabled={act.busy}
              onClick={() =>
                step('offer', { amount: Number(f.amount), ref: f.ref, on: f.on }, 'Offer recorded. The company manager accepts it.')
              }
            >
              Record offer
            </button>
          </div>
        )}
        {r.can.accept && c.status === 'offered' && !c.accepted && (
          <div className="list" style={{ gap: 6 }}>
            {input('note', 'Comment (why the company accepts)')}
            <button
              className="btn btn-primary btn-sm btn-decide-yes"
              disabled={act.busy}
              onClick={() => step('accept', { note: f.note }, 'Offer accepted. Finance records the money when it arrives.')}
            >
              Accept offer for the company
            </button>
          </div>
        )}
        {r.can.receive && c.status === 'offered' && c.accepted && (
          <div className="list" style={{ gap: 6 }}>
            {input('bankRef', 'Bank statement reference')}
            {input('on', 'Date money reached the bank', 'date')}
            <button
              className="btn btn-primary btn-sm"
              disabled={act.busy}
              onClick={() => step('received', { bankRef: f.bankRef, on: f.on }, 'Money received recorded. Claim settled.')}
            >
              Record money received
            </button>
          </div>
        )}
        {keep && ['notified', 'documents', 'assessing', 'offered'].includes(c.status) && !c.accepted && (
          <details>
            <summary className="small">Insurer rejected the claim</summary>
            <div className="list" style={{ gap: 6 }}>
              {input('reason', "Insurer's reason")}
              {input('ref', 'Letter reference')}
              {input('on', 'Date', 'date')}
              <button
                className="btn btn-sm"
                disabled={act.busy}
                onClick={() => step('reject', { reason: f.reason, ref: f.ref, on: f.on }, 'Rejection recorded.')}
              >
                Record rejection
              </button>
            </div>
          </details>
        )}
        {r.can.accept && c.status === 'rejected' && !c.appeal && (
          <div className="list" style={{ gap: 6 }}>
            {input('reason', 'Grounds for appeal')}
            <button className="btn btn-sm" disabled={act.busy} onClick={() => step('appeal', { reason: f.reason }, 'Appeal recorded.')}>
              Appeal (once)
            </button>
          </div>
        )}
        <ErrorNotice error={act.error} />
        <h3>History</h3>
        <div className="list">
          {(c.steps ?? []).map((s, i) => (
            <div className="list-item small" key={i}>
              <span>
                {dateTimeLabel(s.at)} · {s.by}
              </span>
              <span>
                {s.what}
                {s.note ? `: ${s.note}` : ''}
              </span>
            </div>
          ))}
        </div>
      </section>
    </Drawer>
  );
}

function Guarantees({ data }: { data: Insurance }) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Guarantees and bonds</h2>
        <span className="muted small">Must stay valid until the contract ends; ask for release after</span>
        <AddFor kind="insuranceGuarantee" label="Add guarantee" />
      </div>
      <div className="list">
        {data.guarantees.length === 0 && <div className="empty">No guarantees.</div>}
        {data.guarantees.map((r) => {
          const s = GUARANTEE_STATE[r.state];
          const g = r.guarantee;
          return (
            <div key={g.id} className="list-item">
              <div>
                <div style={{ fontWeight: 600 }}>
                  {r.label} {rm(g.amount)}
                </div>
                <div className="muted small">
                  To {g.beneficiary} · {g.contractRef}
                </div>
                <div className="muted small">
                  By {g.issuer} · fee {rm(g.fee)} · valid to {dateLabel(g.expiresOn)} · contract to {dateLabel(g.contractEndsOn)}
                  {g.releasedOn ? ` · released ${dateLabel(g.releasedOn)}` : ''}
                </div>
                <div className="small">{r.companyName}</div>
              </div>
              <div className="row" style={{ gap: 6 }}>
                <Chip tone={s.tone}>{s.label}</Chip>
                <RecordButton kind="insuranceGuarantee" id={g.id} />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** Adds for the company chosen at the top of the screen. */
function AddFor({ kind, label }: { kind: 'insurancePolicy' | 'insuranceClaim' | 'insuranceGuarantee'; label: string }) {
  const { companyId, company } = useApp();
  return <RecordButton kind={kind} companyId={companyId} label={company ? `${label} (${company.code})` : label} />;
}

function Companies({ data }: { data: Insurance }) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>By company</h2>
        <span className="muted small">
          Also shows insurance watched on other screens: group insurance licence, foreign worker and armed-service cover
        </span>
      </div>
      <div className="list">
        {data.rows.map((r) =>
          r.hasDetail ? (
            <div key={r.company.id} className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
              <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap', alignItems: 'flex-start' }}>
                <div style={{ fontWeight: 600 }}>{r.company.name}</div>
                <Chip tone={r.missing.length || r.lapsed ? 'crit' : r.expiring ? 'warn' : 'ok'}>
                  {r.missing.length || r.lapsed
                    ? `${r.missing.length + r.lapsed} cover gap${r.missing.length + r.lapsed === 1 ? '' : 's'}`
                    : r.expiring
                      ? 'Renewals due'
                      : 'Covered'}
                </Chip>
              </div>
              <div className="muted small">
                {r.policies} policies · {rm(r.premiumYear)} a year in premiums · {r.claimsOpen} claims open · {rm(r.guaranteesLive)} in
                guarantees
              </div>
              {r.missing.map((m) => (
                <div key={m.kind} className="small" style={{ color: 'var(--crit)' }}>
                  No {m.label.toLowerCase()}: {m.why}
                </div>
              ))}
              <div className="muted small">
                Group insurance licence:{' '}
                {r.groupLicence
                  ? r.groupLicence.status === 'OK'
                    ? 'valid'
                    : r.groupLicence.status === 'DUE'
                      ? `due in ${r.groupLicence.daysLeft} days`
                      : r.groupLicence.status === 'OVERDUE'
                        ? 'expired'
                        : 'unknown'
                  : 'unknown'}{' '}
                · Foreign worker insurance: {r.fwInsured} workers, {r.fwDue} due or unknown ·{' '}
                {data.armedCoverOnArmsBoard
                  ? 'Armed-service and cash-in-transit cover: checked on the Arms Control board'
                  : `Armed-service cover: ${r.armsInsurance} client agreements, ${r.armsInsuranceDue} due or unknown`}
              </div>
            </div>
          ) : (
            <div key={r.company.id} className="list-item">
              <div>
                <div>{r.company.name}</div>
                <div className="muted small">Unknown: insurance records not loaded yet</div>
              </div>
              <Chip tone="unknown">Unknown</Chip>
            </div>
          ),
        )}
      </div>
    </section>
  );
}

/** The steps on a policy year: renew (adds next year's record) or cancel (kept as history with the reason). */
function PolicySteps({ r }: { r: PolicyRow }) {
  const [open, setOpen] = useState<'renew' | 'cancel' | null>(null);
  if (r.renewedBy) return null;
  return (
    <div style={{ marginTop: 4 }}>
      {!open && (
        <div className="row" style={{ gap: 6 }}>
          {r.cover.status !== 'OK' && (
            <button className="btn btn-sm" onClick={() => setOpen('renew')}>
              Renew
            </button>
          )}
          <button data-no-confirm="" className="btn btn-ghost btn-sm" onClick={() => setOpen('cancel')}>
            Cancel policy
          </button>
        </div>
      )}
      {open === 'renew' && <RenewForm r={r} onDone={() => setOpen(null)} />}
      {open === 'cancel' && <CancelForm policyId={r.policy.id} onDone={() => setOpen(null)} />}
    </div>
  );
}

const nextDay = (d: string) => {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString().slice(0, 10);
};
const plusYear = (d: string) => {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCFullYear(t.getUTCFullYear() + 1);
  t.setUTCDate(t.getUTCDate() - 1);
  return t.toISOString().slice(0, 10);
};

function RenewForm({ r, onDone }: { r: PolicyRow; onDone: () => void }) {
  const p = r.policy;
  const start = nextDay(p.expiresOn);
  const [f, setF] = useState<InsuranceRenewInput>({
    insurer: p.insurer,
    broker: p.broker,
    policyNo: '',
    sumInsured: p.sumInsured,
    premium: p.premium,
    startsOn: start,
    expiresOn: plusYear(start),
    premiumDueOn: start,
    scheduleRef: null,
  });
  const act = useAction();
  // "Isi automatik" (rule KEY-IN): the new policy's number, dates and premium are read from the policy paper and wait
  // for the person's check. The values carried over from this year count as empty until the person changes them.
  const [checked, setChecked] = useState(true);
  const [touched, setTouched] = useState<Partial<Record<keyof InsuranceRenewInput, boolean>>>({});
  const set = (x: Partial<InsuranceRenewInput>) => {
    setF((was) => ({ ...was, ...x }));
    setTouched((was) => ({ ...was, ...Object.fromEntries(Object.keys(x).map((k) => [k, true])) }));
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
      <div className="muted small">Next year's policy is added as a new record. This year's stays on the register as history.</div>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <Named label="Insurer">
          <input className="input" aria-label="Insurer" value={f.insurer} onChange={(e) => set({ insurer: e.target.value })} />
        </Named>
        <Named label="Broker">
          <input className="input" aria-label="Broker" value={f.broker ?? ''} onChange={(e) => set({ broker: e.target.value || null })} />
        </Named>
        <Named label="New policy number">
          <input className="input" aria-label="New policy number" value={f.policyNo} onChange={(e) => set({ policyNo: e.target.value })} />
        </Named>
      </div>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <label className="small">
          Sum insured (RM){' '}
          <input
            className="input"
            type="number"
            min={1}
            value={f.sumInsured}
            onChange={(e) => set({ sumInsured: Number(e.target.value) })}
          />
        </label>
        <label className="small">
          Premium (RM){' '}
          <input className="input" type="number" min={0} value={f.premium} onChange={(e) => set({ premium: Number(e.target.value) })} />
        </label>
      </div>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <label className="small">
          Starts on <input className="input" type="date" value={f.startsOn} onChange={(e) => set({ startsOn: e.target.value })} />
        </label>
        <label className="small">
          Expires on <input className="input" type="date" value={f.expiresOn} onChange={(e) => set({ expiresOn: e.target.value })} />
        </label>
        <label className="small">
          Premium due on{' '}
          <input className="input" type="date" value={f.premiumDueOn} onChange={(e) => set({ premiumDueOn: e.target.value })} />
        </label>
      </div>
      <KeyIn
        paper="insurance"
        typed={{
          ref: f.policyNo,
          startsOn: touched.startsOn ? f.startsOn : '',
          expiresOn: touched.expiresOn ? f.expiresOn : '',
          amount: touched.premium ? f.premium : '',
        }}
        onFields={(read, ok) => {
          setChecked(ok);
          const x: Partial<InsuranceRenewInput> = {};
          for (const r of read) {
            if (r.value == null || r.value === '') continue;
            if (r.name === 'ref') x.policyNo = String(r.value);
            if (r.name === 'startsOn' && typeof r.value === 'string') x.startsOn = r.value;
            if (r.name === 'expiresOn' && typeof r.value === 'string') x.expiresOn = r.value;
            if (r.name === 'amount' && typeof r.value === 'number') x.premium = r.value;
          }
          set(x);
        }}
      />
      <Named label="Policy schedule kept at">
        <input
          className="input"
          aria-label="Policy schedule kept at"
          placeholder="Policy schedule kept at (document name or link)"
          value={f.scheduleRef ?? ''}
          onChange={(e) => set({ scheduleRef: e.target.value || null })}
        />
      </Named>
      <ErrorNotice error={act.error} />
      <div className="row" style={{ gap: 6 }}>
        <button
          className="btn btn-primary btn-sm"
          disabled={act.busy || !checked || !f.insurer.trim() || !f.policyNo.trim()}
          onClick={() =>
            act.run(() => api.renewInsurancePolicy(p.id, f), 'Renewed. Next year is on the register.').then((x) => x && onDone())
          }
        >
          Save renewal
        </button>
        <button className="btn btn-ghost btn-sm" onClick={onDone}>
          Back
        </button>
      </div>
    </div>
  );
}

function CancelForm({ policyId, onDone }: { policyId: string; onDone: () => void }) {
  const [on, setOn] = useState('');
  const [reason, setReason] = useState('');
  const act = useAction();
  return (
    <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
      <Named label="Cancelled from">
        <input
          className="input"
          type="date"
          aria-label="Cancelled from"
          max={new Date().toLocaleDateString('en-CA')}
          value={on}
          onChange={(e) => setOn(e.target.value)}
        />
      </Named>
      <Named label="Reason">
        <input
          className="input"
          aria-label="Reason"
          placeholder="Why it is cancelled"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </Named>
      <button
        className="btn btn-sm"
        disabled={act.busy || !on || reason.trim().length < 5}
        onClick={() =>
          act
            .run(() => api.cancelInsurancePolicy(policyId, { on, reason }), 'Policy cancelled and kept as history.')
            .then((x) => x && onDone())
        }
      >
        Confirm cancel
      </button>
      <button className="btn btn-ghost btn-sm" onClick={onDone}>
        Back
      </button>
      <ErrorNotice error={act.error} />
    </div>
  );
}

/** Premium paid: the date and Finance's payment reference. A date on its own is not proof of payment. */
function PremiumForm({ policyId }: { policyId: string }) {
  const [open, setOpen] = useState(false);
  const [paidOn, setPaidOn] = useState('');
  const [ref, setRef] = useState('');
  const act = useAction();
  if (!open)
    return (
      <button className="btn btn-sm" onClick={() => setOpen(true)}>
        Record payment
      </button>
    );
  return (
    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
      <Named label="Date paid">
        <input
          className="input"
          type="date"
          aria-label="Date paid"
          max={new Date().toLocaleDateString('en-CA')}
          value={paidOn}
          onChange={(e) => setPaidOn(e.target.value)}
        />
      </Named>
      <Named label="Payment reference">
        <input
          className="input"
          aria-label="Payment reference"
          placeholder="Finance payment reference"
          value={ref}
          onChange={(e) => setRef(e.target.value)}
        />
      </Named>
      <button
        className="btn btn-primary btn-sm"
        disabled={act.busy || !paidOn || ref.trim().length < 3}
        onClick={() =>
          act.run(() => api.recordInsurancePremium(policyId, { paidOn, ref }), 'Premium recorded as paid.').then((x) => x && setOpen(false))
        }
      >
        Save
      </button>
      <button className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>
        Back
      </button>
      <ErrorNotice error={act.error} />
    </div>
  );
}

/** Policy years that ended by renewal, and cancelled policies: kept on the register, no longer counted as cover. */
function History({ data }: { data: Insurance }) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>History</h2>
        <span className="muted small">Renewed and cancelled policies stay on the register</span>
      </div>
      <div className="list">
        {data.history.length === 0 && <div className="empty">No past policies yet.</div>}
        {data.history.map((r) => (
          <div key={r.policy.id} className="list-item">
            <div>
              <div style={{ fontWeight: 600 }}>{r.label}</div>
              <div className="muted small">
                {r.policy.insurer} · {r.policy.policyNo} · {dateLabel(r.policy.startsOn)} to {dateLabel(r.policy.expiresOn)} · premium{' '}
                {rm(r.policy.premium)}
                {r.policy.premiumPayment ? `, paid ref ${r.policy.premiumPayment.ref}` : ''}
              </div>
              {r.policy.cancelled && (
                <div className="muted small">
                  Cancelled from {dateLabel(r.policy.cancelled.on)} by {r.policy.cancelled.by}: {r.policy.cancelled.reason}
                </div>
              )}
              <div className="small">{r.companyName}</div>
            </div>
            <Chip tone="neutral">{r.why === 'cancelled' ? 'Cancelled' : 'Renewed'}</Chip>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Flow gap 4 (Fauzan, 28 Nov 2026): serious cases with no insurance decision, with the days left to tell the insurer. */
function CasesToCheck({ data }: { data: Insurance }) {
  if (!data.casesToCheck.length) return null;
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Serious cases to check for insurance</h2>
        <span className="muted small">Open the claim from the case (its report and photos go with it), or say why there is none</span>
      </div>
      <div className="list">
        {data.casesToCheck.map((r) => (
          <CaseToCheck key={r.caseId} r={r} />
        ))}
      </div>
    </section>
  );
}

function CaseToCheck({ r }: { r: Insurance['casesToCheck'][number] }) {
  const act = useAction();
  const [mode, setMode] = useState<null | 'claim' | 'no_claim'>(null);
  const [policyId, setPolicyId] = useState(r.policies[0]?.id ?? '');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  return (
    <div className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontWeight: 600 }}>{r.title}</div>
          <div className="muted small">
            {r.ref} · {r.severity} · {r.companyName} · incident {dateLabel(r.incidentOn)}
          </div>
        </div>
        <Chip tone={r.noticeLeft < 7 ? 'crit' : 'warn'}>
          {r.noticeLeft >= 0 ? `${r.noticeLeft} days to tell the insurer` : `Notice ${-r.noticeLeft} days late`}
        </Chip>
      </div>
      {r.can && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button
            className="btn btn-sm"
            aria-pressed={mode === 'claim'}
            disabled={!r.policies.length}
            onClick={() => setMode(mode === 'claim' ? null : 'claim')}
          >
            Open claim
          </button>
          <button
            className="btn btn-sm"
            aria-pressed={mode === 'no_claim'}
            onClick={() => setMode(mode === 'no_claim' ? null : 'no_claim')}
          >
            No claim
          </button>
          {!r.policies.length && <span className="muted small">No policy covers the incident date.</span>}
        </div>
      )}
      {mode === 'claim' && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <Named label="Policy">
            <select className="input" aria-label="Policy" value={policyId} onChange={(e) => setPolicyId(e.target.value)}>
              {r.policies.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </Named>
          <Named label="Amount to claim">
            <input
              className="input"
              inputMode="decimal"
              aria-label="Amount to claim"
              placeholder="RM, an estimate is fine"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </Named>
          <button
            className="btn btn-primary btn-sm"
            disabled={act.busy || !policyId || !(Number(amount) > 0)}
            onClick={() =>
              act.run(
                () => api.caseInsurance(r.caseId, { action: 'claim', policyId, amountClaimed: Number(amount), note }),
                'Claim opened. Tell the insurer next.',
              )
            }
          >
            Open the claim
          </button>
        </div>
      )}
      {mode === 'no_claim' && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <Named label="Why no claim">
            <input
              className="input"
              aria-label="Why no claim"
              placeholder="For example: nothing lost, below the excess"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Named>
          <button
            className="btn btn-primary btn-sm"
            disabled={act.busy || note.trim().length < 5}
            onClick={() => act.run(() => api.caseInsurance(r.caseId, { action: 'no_claim', note }), 'Saved: no claim.')}
          >
            Save
          </button>
        </div>
      )}
      <ErrorNotice error={act.error} />
    </div>
  );
}

const CLIENT_CLAIM_STATUS: Record<Insurance['clientClaims'][number]['claim']['status'], { tone: Tone; label: string }> = {
  received: { tone: 'warn', label: 'To decide' },
  agreed: { tone: 'warn', label: 'Agreed, to pay' },
  disputed: { tone: 'info', label: 'Disputed' },
  settled: { tone: 'info', label: 'Paid, to recover' },
  closed: { tone: 'ok', label: 'Closed' },
};

/** Flow gap 4: a client's loss claim on a case, from agreed to paid and recovered. Recorded from the case itself. */
function ClientClaims({ data }: { data: Insurance }) {
  if (!data.clientClaims.length) return null;
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Client loss claims</h2>
        <span className="muted small">
          Agreed by the company manager, paid or credited by Finance, then recovered from the insurer or, only with signed consent, the
          guard
        </span>
      </div>
      <div className="list">
        {data.clientClaims.map((r) => (
          <ClientClaimLine key={r.caseId} r={r} />
        ))}
      </div>
    </section>
  );
}

function ClientClaimLine({ r }: { r: Insurance['clientClaims'][number] }) {
  const act = useAction();
  const cc = r.claim;
  const [note, setNote] = useState('');
  const [amount, setAmount] = useState('');
  const [ref, setRef] = useState('');
  const [guardId, setGuardId] = useState('');
  const [on, setOn] = useState('');
  const [how, setHow] = useState<'paid' | 'credit_note'>('credit_note');
  const [from, setFrom] = useState<'insurer' | 'guard' | 'none'>(r.insuranceClaimRef ? 'insurer' : 'none');
  const [proof, setProof] = useState<ProofInput[]>([]);
  const s = CLIENT_CLAIM_STATUS[cc.status];
  const step = (action: Parameters<typeof api.caseClientClaim>[1], body: Record<string, unknown>, done: string) =>
    act.run(() => api.caseClientClaim(r.caseId, action, body), done);
  return (
    <div className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontWeight: 600 }}>{cc.what}</div>
          <div className="muted small">
            {r.ref} · {r.companyName} · client asks {rm(cc.amount)} ({cc.clientRef})
            {cc.decided ? ` · ${cc.status === 'disputed' ? 'disputed' : `agreed ${rm(cc.decided.amount)}`} by ${cc.decided.by}` : ''}
            {cc.settled ? ` · ${cc.settled.how === 'paid' ? 'paid' : 'credited'} ${dateLabel(cc.settled.on)} (${cc.settled.ref})` : ''}
            {cc.recovery
              ? ` · ${cc.recovery.from === 'none' ? `not recovered: ${cc.recovery.note}` : `recovered ${rm(cc.recovery.amount)} from the ${cc.recovery.from}`}`
              : ''}
          </div>
        </div>
        <Chip tone={s.tone}>{s.label}</Chip>
      </div>
      {r.can.decide && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <Named label="Comment">
            <input
              className="input"
              aria-label="Comment"
              placeholder="What you checked"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Named>
          <Named label="Amount agreed">
            <input
              className="input"
              inputMode="decimal"
              aria-label="Amount agreed"
              placeholder={`Up to ${rm(cc.amount)}`}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </Named>
          <button
            className="btn btn-primary btn-sm"
            disabled={act.busy || !note.trim()}
            onClick={() => step('agree', { note, amount: amount ? Number(amount) : undefined }, 'Claim agreed.')}
          >
            Agree
          </button>
          {cc.status === 'received' && (
            <button className="btn btn-sm" disabled={act.busy || !note.trim()} onClick={() => step('dispute', { note }, 'Claim disputed.')}>
              Dispute
            </button>
          )}
          {cc.status === 'disputed' && (
            <button
              className="btn btn-sm"
              disabled={act.busy || !note.trim()}
              onClick={() => step('drop', { note }, 'Closed with nothing paid.')}
            >
              Close, nothing paid
            </button>
          )}
        </div>
      )}
      {r.can.settle && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <Named label="How">
            <select
              className="input"
              aria-label="How"
              value={how}
              onChange={(e) => setHow(e.target.value === 'paid' ? 'paid' : 'credit_note')}
            >
              <option value="credit_note">Credit note on the invoice</option>
              <option value="paid">Paid to the client</option>
            </select>
          </Named>
          <Named label="Reference">
            <input
              className="input"
              aria-label="Reference"
              placeholder={how === 'paid' ? 'Bank reference' : 'Credit note number'}
              value={ref}
              onChange={(e) => setRef(e.target.value)}
            />
          </Named>
          <Named label="Date">
            <input className="input" type="date" aria-label="Date" value={on} onChange={(e) => setOn(e.target.value)} />
          </Named>
          <button
            className="btn btn-primary btn-sm"
            disabled={act.busy || !ref.trim() || !on}
            onClick={() => step('settle', { how, ref, on }, 'Payment recorded.')}
          >
            Record
          </button>
        </div>
      )}
      {r.can.recover && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <Named label="Recover from">
              <select className="input" aria-label="Recover from" value={from} onChange={(e) => setFrom(e.target.value as typeof from)}>
                <option value="insurer" disabled={!r.insuranceClaimRef}>
                  The insurer{r.insuranceClaimRef ? ` (${r.insuranceClaimRef})` : ' (open the claim from the case first)'}
                </option>
                <option value="guard">The guard, with signed consent</option>
                <option value="none">Not recovered</option>
              </select>
            </Named>
            {from === 'guard' && (
              <>
                {(r.guards ?? []).length > 0 ? (
                  <Named label="Guard">
                    <select className="input" aria-label="Guard" value={guardId} onChange={(e) => setGuardId(e.target.value)}>
                      <option value="">Choose the guard on duty</option>
                      {(r.guards ?? []).map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.label}
                        </option>
                      ))}
                    </select>
                  </Named>
                ) : (
                  <Named label="Guard">
                    <input
                      className="input"
                      aria-label="Guard"
                      placeholder="Guard's name or staff number"
                      value={ref}
                      onChange={(e) => setRef(e.target.value)}
                    />
                  </Named>
                )}
                <Named label="Amount the guard repays">
                  <input
                    className="input"
                    inputMode="decimal"
                    aria-label="Amount the guard repays"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                  />
                </Named>
              </>
            )}
            <Named label="Note">
              <input
                className="input"
                aria-label="Note"
                placeholder={from === 'none' ? 'Why it is not recovered' : 'Short note'}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </Named>
          </div>
          {from === 'guard' && (
            <ProofPicker site={null} refText={`${r.ref} guard consent`} items={proof} onChange={setProof} documentsOnly required />
          )}
          <button
            className="btn btn-primary btn-sm"
            style={{ alignSelf: 'flex-start' }}
            disabled={act.busy || !note.trim()}
            onClick={() =>
              step(
                'recover',
                { from, note, ref, personId: guardId || undefined, amount: amount ? Number(amount) : undefined, proof },
                'Recovery recorded.',
              )
            }
          >
            Record recovery
          </button>
          <Help className="muted small">
            Prima keeps the guard's consent and the amount. A guard picked from the list gets the recovery on their charges, where HR
            reviews it before the pay run; Prima never changes pay by itself.
          </Help>
        </div>
      )}
      <ErrorNotice error={act.error} />
    </div>
  );
}
