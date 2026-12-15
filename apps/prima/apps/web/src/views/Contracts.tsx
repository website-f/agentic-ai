import { Help } from '../help';
import { Named } from '../named';
import { useState, useEffect, useRef } from 'react';
import {
  BILLING_METHOD_LABEL,
  CMS_SERVICE_KINDS,
  MOB_WORKSTREAM_LABEL,
  type BillingMethod,
  type CmsServiceKind,
  type ContractState,
  MOB_OWNER_LABEL,
  PAPER_FIELD_LABEL,
  extractPdfText,
  type PaperField,
  type MobOwner,
  type MobWorkstream,
  type ProofInput,
} from '@prima/core';
import { api, type ContractBoard, type PaperReadingResult } from '../api';
import { Chip, Drawer, ErrorNotice, Kpi, Loading, dateLabel, dateTimeLabel, useAction, useLoad, type Tone } from '../ui';
import { DocList, ProofPicker } from './Proof';
import { InstructionsSection } from './ClientQuality';
import { Kpis } from '../kpis';
import { rm } from '../money';

/**
 * Contracts and site mobilisation (V3, V6 amendment). A signed contract or letter of award opens mobilisation against
 * 12 workstreams (W12 CMS activation, masterplan §191); the company manager signs the Site Ready-to-Operate Certificate once every critical item is done;
 * reviews follow at day 1, 7, 14 and 30. Billing follows the contract's method and changes only by a signed variation.
 */

type Row = ContractBoard['rows'][number];
type Item = Row['contract']['mobilisation'][number];
type AddOption = ContractBoard['canAdd'][number];

const STATE: Record<ContractState, [Tone, string]> = {
  awarded: ['info', 'Awarded'],
  mobilising: ['warn', 'Mobilising'],
  ready: ['info', 'Ready to start'],
  active: ['ok', 'Live'],
  suspended: ['warn', 'Suspended'],
  terminated: ['neutral', 'Ended'],
};
const todayMyt = () => new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
const WS = Object.keys(MOB_WORKSTREAM_LABEL) as MobWorkstream[];
const AUTO_LABEL = { roster: 'Roster', guard_clearance: 'Guard clearance', client_contacts: 'Client contacts' } as const;
/** Another screen (Clients) may ask this one to open a contract. */
export const OPEN_CONTRACT_KEY = 'prima.openContract';

export function ContractsView() {
  const { data, error } = useLoad(() => api.contracts(), []);
  const [filter, setFilter] = useState<'attention' | 'mobilising' | 'live' | 'all'>('attention');
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState('');
  useEffect(() => {
    try {
      const id = sessionStorage.getItem(OPEN_CONTRACT_KEY);
      if (id) {
        sessionStorage.removeItem(OPEN_CONTRACT_KEY);
        setOpen(id);
        setFilter('all');
      }
    } catch {
      /* private window: nothing to open */
    }
  }, []);
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="contracts" />;
  const term = q.trim().toLowerCase();
  const rows = data.rows.filter(
    (r) =>
      (!term || r.contract.clientName.toLowerCase().includes(term) || r.contract.ref.toLowerCase().includes(term)) &&
      (filter === 'attention'
        ? r.tone === 'crit' || r.tone === 'warn' || r.lastInvoice?.mismatch
        : filter === 'mobilising'
          ? ['awarded', 'mobilising', 'ready'].includes(r.contract.state) || r.rounds.some((x) => !x.certified)
          : filter === 'live'
            ? r.contract.state === 'active'
            : true),
  );
  const mobilising = data.rows.filter((r) => ['awarded', 'mobilising', 'ready'].includes(r.contract.state));
  const expanding = data.rows.filter((r) => r.contract.state !== 'terminated' && r.rounds.some((x) => !x.certified));
  const mismatch = data.rows.filter((r) => r.lastInvoice?.mismatch || (r.lastInvoice && r.lastInvoice.invoiced == null));
  const live = data.rows.filter((r) => r.contract.state === 'active');
  const loose = data.rows.filter((r) => !r.client && r.contract.state !== 'terminated');
  const row = data.rows.find((r) => r.contract.id === open) ?? null;
  const multi = new Set(data.rows.map((r) => r.contract.companyId)).size > 1;
  return (
    <div className="page">
      {adding && <NewContractForm options={data.canAdd} onDone={() => setAdding(false)} />}
      <div className="page-head">
        <div>
          <h1>Contracts</h1>
          <Help className="muted">
            Each site is mobilised against 12 workstreams (the 12th is CMS activation) and goes live only with the Site Ready-to-Operate
            Certificate. Reviews follow at day 1, 7, 14 and 30. The billing method changes only by a signed variation.
          </Help>
        </div>
        {data.canAdd.length > 0 && (
          <button className="btn btn-primary" onClick={() => setAdding(true)}>
            New contract
          </button>
        )}
      </div>
      <Kpis>
        <Kpi label="Live contracts" value={live.length} note={`${rm(live.reduce((n, r) => n + r.billing.total, 0))} a month`} />
        <Kpi
          label="Sites being mobilised"
          value={mobilising.length + expanding.length}
          tone={mobilising.some((r) => r.tone === 'crit') ? 'crit' : mobilising.length || expanding.length ? 'warn' : 'ok'}
          note={`${mobilising.filter((r) => r.daysToStart <= data.rule.startWarnDays).length} start within ${data.rule.startWarnDays} days${expanding.length ? ` · ${expanding.length} expansion${expanding.length === 1 ? '' : 's'}` : ''}`}
        />
        <Kpi
          label="Reviews due"
          value={data.rows.reduce((n, r) => n + r.reviewsDue.length, 0)}
          tone={data.rows.some((r) => r.reviewsDue.length) ? 'warn' : 'ok'}
        />
        <Kpi
          label="Last month's invoice off or missing"
          value={mismatch.length}
          tone={mismatch.length ? 'warn' : 'ok'}
          note="Against the contract's billing"
        />
        <Kpi label="Not tied to a client" value={loose.length} tone={loose.length ? 'warn' : 'ok'} note="Tie it to the client in Clients" />
      </Kpis>
      {data.noContract.length > 0 && (
        <section className="panel">
          <div className="panel-head">
            <h3>Wins with no contract after {data.chaseDays} days</h3>
          </div>
          <Help className="muted small">
            Each won tender or accepted quotation becomes a contract. Start it with New contract and choose the win, so its price is carried
            over.
          </Help>
          <div className="list">
            {data.noContract.slice(0, 30).map((w) => (
              <div key={`${w.kind}-${w.id}`} className="list-item" style={{ flexWrap: 'wrap', gap: 6 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600 }}>{w.title}</div>
                  <div className="muted small">
                    {multi ? `${w.companyName} · ` : ''}
                    {w.kind === 'tender' ? 'Tender' : 'Quotation'} {w.ref} · won {dateLabel(w.wonOn)}
                    {w.monthly ? ` · ${rm(w.monthly)} a month` : ''}
                  </div>
                </div>
                <Chip tone={w.days > data.chaseDays * 2 ? 'crit' : 'warn'}>{w.days} days</Chip>
              </div>
            ))}
          </div>
        </section>
      )}
      <div className="tabbar" role="tablist" aria-label="Contracts">
        {(
          [
            ['attention', 'Needs attention'],
            ['mobilising', 'Mobilising'],
            ['live', 'Live'],
            ['all', 'All'],
          ] as const
        ).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={filter === k} onClick={() => setFilter(k)}>
            {l}
          </button>
        ))}
      </div>
      <input
        className="input"
        aria-label="Find a contract"
        placeholder="Find by client or reference"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        style={{ marginBottom: 8 }}
      />
      <section className="panel">
        <div className="list">
          {rows.length === 0 && <div className="empty">Nothing here.</div>}
          {rows.slice(0, 120).map((r) => {
            const openRound = r.rounds.find((x) => !x.certified);
            return (
              <button
                key={r.contract.id}
                className="list-item"
                style={{ width: '100%', textAlign: 'left', flexWrap: 'wrap', gap: 6 }}
                onClick={() => setOpen(r.contract.id)}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600 }}>{r.contract.clientName}</div>
                  <div className="muted small">
                    {multi ? `${r.companyName} · ` : ''}
                    {r.contract.ref} · {BILLING_METHOD_LABEL[r.current.billingMethod]} · {rm(r.billing.total)} a month
                    {['awarded', 'mobilising'].includes(r.contract.state)
                      ? ` · ${r.progress.done} of ${r.progress.total} items done, starts ${dateLabel(r.contract.startOn)}`
                      : ''}
                    {openRound
                      ? ` · expansion ${openRound.round - 1}: ${openRound.progress.done} of ${openRound.progress.total} done, starts ${dateLabel(openRound.startOn)}`
                      : ''}
                    {r.reviewsDue.length ? ` · day ${r.reviewsDue.map((x) => x.day).join(', ')} review due` : ''}
                    {r.lastInvoice?.mismatch
                      ? ` · ${r.lastInvoice.period} invoice ${rm(r.lastInvoice.invoiced ?? 0)} against ${rm(r.lastInvoice.expected)}`
                      : ''}
                    {!r.client ? ' · not tied to a client' : ''}
                    {r.priceWaiting ? ' · below the approved price, waits for the COO' : ''}
                  </div>
                </div>
                <Chip tone={r.tone === 'crit' ? 'crit' : STATE[r.contract.state][0]}>{STATE[r.contract.state][1]}</Chip>
              </button>
            );
          })}
          {rows.length > 120 && <div className="muted small">and {rows.length - 120} more</div>}
        </div>
      </section>
      {row && <ContractDrawer row={row} options={data.canAdd} onClose={() => setOpen(null)} />}
    </div>
  );
}

function ContractDrawer({ row: r, options, onClose }: { row: Row; options: AddOption[]; onClose: () => void }) {
  const c = r.contract;
  const act = useAction();
  const [note, setNote] = useState('');
  const [panel, setPanel] = useState<null | 'variation' | 'renew' | 'client' | 'item'>(null);
  const [round, setRound] = useState<number>(r.checks?.round ?? 1);
  const manager = r.role === 'manager';
  const works = r.role === 'manager' || r.role === 'staff';
  const today = todayMyt();
  const step = (action: Parameters<typeof api.contractStep>[1], done: string) => act.run(() => api.contractStep(c.id, action, note), done);
  const opt = options.find((o) => o.companyId === c.companyId) ?? null;
  const rounds = [1, ...r.rounds.map((x) => x.round)];
  const shown = c.mobilisation.filter((i) => (i.round ?? 1) === round);
  const roundInfo = r.rounds.find((x) => x.round === round) ?? null;
  const roundOpen = round === 1 ? ['awarded', 'mobilising'].includes(c.state) : !!roundInfo && !roundInfo.certified;
  const toggle = (p: typeof panel) => setPanel(panel === p ? null : p);
  return (
    <Drawer title={c.clientName} sub={`${r.companyName} · ${c.ref} · ${dateLabel(c.startOn)} to ${dateLabel(c.endOn)}`} onClose={onClose}>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
        <Chip tone={STATE[c.state][0]}>{STATE[c.state][1]}</Chip>
        {c.paper && <Chip tone="neutral">{c.paper.kind === 'loa' ? 'Letter of award' : 'Signed contract'}</Chip>}
        {c.rtoCert && <Chip tone="ok">Ready-to-Operate signed {dateLabel(c.rtoCert.at.slice(0, 10))}</Chip>}
        {['awarded', 'mobilising'].includes(c.state) && (
          <Chip tone={r.daysToStart < 0 ? 'crit' : 'warn'}>
            {r.daysToStart < 0 ? `Start ${-r.daysToStart} days late` : `Starts in ${r.daysToStart} days`}
          </Chip>
        )}
        {!r.client && <Chip tone="warn">Not tied to a client</Chip>}
        {c.source && (
          <Chip tone="neutral">
            From {c.source.kind === 'tender' ? 'tender' : 'quotation'} {c.source.ref}
          </Chip>
        )}
        {r.priceWaiting && <Chip tone="crit">Below the approved price: waits for the COO</Chip>}
        {c.source?.coo && <Chip tone="ok">Price confirmed by the COO</Chip>}
      </div>
      <ErrorNotice error={act.error} />
      {c.source?.belowQuote && (
        <section className="panel">
          <div className="panel-head">
            <h3>Price against the approved {c.source.kind}</h3>
          </div>
          <div className="small">
            {c.source.ref} approved {rm(c.source.quoted ?? 0)} a month; the contract bills {rm(c.source.contracted)}. Company manager:{' '}
            {c.source.reason}
            {c.source.coo ? ` COO (${c.source.coo.by}): ${c.source.coo.note}` : ''}
          </div>
          {r.canConfirmPrice && <ConfirmPrice id={c.id} />}
        </section>
      )}
      {manager && (r.planSites ?? []).length > 0 && (
        <section className="panel" data-anchor="contract-plan-site-posts">
          <div className="panel-head">
            <h3>Site posts from the deployment proposal</h3>
          </div>
          <p className="small muted">
            {c.source?.ref} carries the posts and shifts the OM planned. Make them the site&apos;s posts so the roster, attendance and
            billing use them (keyed once).
          </p>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {(r.planSites ?? []).map((sid) => (
              <button
                key={sid}
                className="btn btn-sm"
                disabled={act.busy}
                onClick={() =>
                  act.run(
                    () => api.sitePostsFromContract(c.id, sid),
                    (x) => (x.made.length ? `Posts made: ${x.made.join(', ')}.` : 'The posts were already there.'),
                  )
                }
              >
                Make the posts at {r.siteNames.find((x) => x.id === sid)?.name ?? 'the site'}
              </button>
            ))}
          </div>
        </section>
      )}
      {manager && c.state !== 'terminated' && (
        <section className="panel">
          <div className="panel-head">
            <h3>Company manager</h3>
          </div>
          <Named label="Note">
            <input
              className="input"
              aria-label="Note"
              placeholder="Note (needed to suspend or end)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Named>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
            {c.state === 'awarded' && (
              <button className="btn btn-primary btn-sm" disabled={act.busy} onClick={() => step('mobilise', 'Mobilisation started.')}>
                Start mobilising
              </button>
            )}
            {c.state === 'mobilising' && (
              <button
                className="btn btn-primary btn-sm"
                disabled={act.busy || !r.canCertify}
                onClick={() => step('certify', 'Site Ready-to-Operate Certificate signed.')}
              >
                Sign Ready-to-Operate
              </button>
            )}
            {c.state === 'ready' && (
              <button
                className="btn btn-primary btn-sm"
                disabled={act.busy || today < c.startOn}
                onClick={() => step('activate', 'Contract is live.')}
              >
                Go live
              </button>
            )}
            {c.state === 'active' && (
              <button className="btn btn-sm" disabled={act.busy || !note.trim()} onClick={() => step('suspend', 'Suspended.')}>
                Suspend
              </button>
            )}
            {c.state === 'suspended' && (
              <button className="btn btn-sm" disabled={act.busy} onClick={() => step('resume', 'Resumed.')}>
                Resume
              </button>
            )}
            <button
              data-step="final"
              className="btn btn-sm"
              disabled={act.busy || !note.trim()}
              onClick={() => step('terminate', 'Contract ended.')}
            >
              End contract
            </button>
            <button className="btn btn-sm" onClick={() => toggle('variation')}>
              Record a variation
            </button>
            <button className="btn btn-sm" onClick={() => toggle('renew')}>
              Record a renewal
            </button>
            {!r.client && opt && (
              <button className="btn btn-sm" onClick={() => toggle('client')}>
                Tie to a client
              </button>
            )}
          </div>
          {c.state === 'mobilising' && !r.canCertify && (
            <p className="muted small">
              Sign only when every critical item is done and every other item due by the start is done or its risk accepted.
            </p>
          )}
          {panel === 'variation' && <VariationForm row={r} option={opt} onDone={() => setPanel(null)} />}
          {panel === 'renew' && <RenewForm row={r} onDone={() => setPanel(null)} />}
          {panel === 'client' && opt && <TieClientForm row={r} option={opt} onDone={() => setPanel(null)} />}
        </section>
      )}
      <section className="panel">
        <div className="panel-head">
          <h3>Terms</h3>
        </div>
        <div className="small" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <div>
            {c.paper ? (c.paper.kind === 'loa' ? 'Letter of award' : 'Signed contract') : 'Paper'} {c.ref}
            {c.paper?.poRef ? ` · client PO ${c.paper.poRef}` : ''}
          </div>
          {c.terms ? (
            <div>
              Payment within {c.terms.paymentDays} days · notice {c.terms.noticeDays} days
              {c.terms.bond
                ? ` · bond ${rm(c.terms.bond.amount)} (${c.terms.bond.ref}) until ${dateLabel(c.terms.bond.expiresOn)}`
                : ' · no bond'}
            </div>
          ) : (
            <div className="muted">Payment and notice terms not recorded.</div>
          )}
          <div>
            Client in Clients: {r.client ? `${r.client.name}, contract ends ${dateLabel(r.client.contractEndsOn)}` : 'not tied yet'}
          </div>
          {r.sites.length > 0 && <div>Sites: {r.sites.map((s) => s.name).join(', ')}</div>}
        </div>
      </section>
      <section className="panel">
        <div className="panel-head">
          <h3>Billing</h3>
          <span className="muted small">
            v{r.current.version} from {dateLabel(r.current.effectiveFrom)} · {BILLING_METHOD_LABEL[r.current.billingMethod]}
          </span>
        </div>
        <div className="list">
          {r.billing.lines.map((l, k) => (
            <div key={`${l.label}-${k}`} className="list-item">
              <span>
                {l.label}
                {l.hours ? <span className="muted small"> · {l.hours.toLocaleString('en-MY')} hours</span> : null}
              </span>
              <span>{rm(l.amount)}</span>
            </div>
          ))}
          <div className="list-item" style={{ fontWeight: 700 }}>
            <span>This month ({r.billing.days} days)</span>
            <span>{rm(r.billing.total)}</span>
          </div>
          {r.lastInvoice && (
            <div className="list-item">
              <span>{r.lastInvoice.period} invoice</span>
              <Chip tone={r.lastInvoice.invoiced == null ? 'unknown' : r.lastInvoice.mismatch ? 'warn' : 'ok'}>
                {r.lastInvoice.invoiced == null ? 'Not recorded' : `${rm(r.lastInvoice.invoiced)} against ${rm(r.lastInvoice.expected)}`}
              </Chip>
            </div>
          )}
        </div>
        <Help className="muted small">
          SLA: replace an absent guard within {r.current.sla.replaceAbsentMinutes} minutes, incident report within{' '}
          {r.current.sla.incidentReportHours} hours, monthly report by the {r.current.sla.monthlyReportByDay}th. {r.current.penalties}
        </Help>
        {c.versions.length > 1 && (
          <div className="list">
            {c.versions.map((v) => (
              <div key={v.version} className="muted small">
                v{v.version} from {dateLabel(v.effectiveFrom)}: {BILLING_METHOD_LABEL[v.billingMethod]}, {v.signedRef}, {v.reason}
              </div>
            ))}
          </div>
        )}
      </section>
      {r.checks && (
        <section className="panel">
          <div className="panel-head">
            <h3>Checked by the system</h3>
            <span className="muted small">{r.checks.round === 1 ? 'First mobilisation' : `Expansion ${r.checks.round - 1}`}</span>
          </div>
          <div className="list">
            {(['roster', 'guard_clearance', 'client_contacts'] as const).map((k) => (
              <div key={k} className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 2 }}>
                <div className="row" style={{ justifyContent: 'space-between', gap: 6 }}>
                  <span>{AUTO_LABEL[k]}</span>
                  <Chip tone={r.checks![k].ok ? 'ok' : 'warn'}>{r.checks![k].ok ? 'Passes' : 'Not yet'}</Chip>
                </div>
                <div className="muted small">{r.checks![k].detail}</div>
                {k === 'guard_clearance' &&
                  r.checks!.guard_clearance.blocked.slice(0, 10).map((b) => (
                    <div key={b.name} className="small">
                      {b.name}: {b.reasons.join(' ')}
                    </div>
                  ))}
              </div>
            ))}
          </div>
        </section>
      )}
      <section className="panel">
        <div className="panel-head">
          <h3>Mobilisation</h3>
          <span className="muted small">
            {shown.filter((i) => i.status === 'done').length} of {shown.length} done
          </span>
        </div>
        {rounds.length > 1 && (
          <div className="tabbar" role="tablist" aria-label="Mobilisation round">
            {rounds.map((n) => (
              <button key={n} role="tab" aria-selected={round === n} onClick={() => setRound(n)}>
                {n === 1 ? 'First mobilisation' : `Expansion ${n - 1}`}
              </button>
            ))}
          </div>
        )}
        {roundInfo && (
          <div className="small" style={{ marginBottom: 6 }}>
            {roundInfo.reason} ({roundInfo.signedRef}) · starts {dateLabel(roundInfo.startOn)}
            {roundInfo.certified
              ? ` · certified ready by ${roundInfo.certified.by}, ${dateLabel(roundInfo.certified.at.slice(0, 10))}`
              : ''}
            {manager && !roundInfo.certified && (
              <div style={{ marginTop: 6 }}>
                <button
                  className="btn btn-primary btn-sm"
                  disabled={act.busy || !roundInfo.canCertify}
                  onClick={() => act.run(() => api.certifyContractRound(c.id, roundInfo.round, note), 'Expansion certified ready.')}
                >
                  Sign Ready-to-Operate for the expansion
                </button>
              </div>
            )}
          </div>
        )}
        {WS.filter((w) => shown.some((i) => i.workstream === w)).map((w) => (
          <div key={w} style={{ marginBottom: 8 }}>
            <div className="small" style={{ fontWeight: 600, margin: '6px 0 2px' }}>
              {w} {MOB_WORKSTREAM_LABEL[w]}
            </div>
            <div className="list">
              {shown
                .filter((i) => i.workstream === w)
                .map((i) => (
                  <MobLine key={i.id} row={r} item={i} works={works && roundOpen && c.state !== 'terminated'} manager={manager} />
                ))}
            </div>
          </div>
        ))}
        {manager && roundOpen && (
          <>
            <button className="btn btn-ghost btn-sm" onClick={() => toggle('item')}>
              Add an item for this site
            </button>
            {panel === 'item' && <AddItemForm contractId={c.id} round={round} onDone={() => setPanel(null)} />}
          </>
        )}
      </section>
      {c.mobilisation.some((i) => i.check === 'cms_activation') && (
        <CmsServicePanel row={r} manager={manager && c.state !== 'terminated'} />
      )}
      {['active', 'suspended'].includes(c.state) && (
        <section className="panel">
          <div className="panel-head">
            <h3>Reviews after go-live</h3>
          </div>
          <div className="list">
            {c.reviews.map((rv) => (
              <ReviewLine
                key={rv.day}
                contractId={c.id}
                review={rv}
                canDo={works && c.state === 'active' && !rv.doneAt && rv.dueOn <= today}
              />
            ))}
          </div>
        </section>
      )}
      {/* Operations outside its own area watches the contract but does not open its papers. */}
      {!(r.opsOnly && r.role === 'view') && <ProofSection id={c.id} />}
      <InstructionsSection siteIds={[...new Set([...c.siteIds, ...r.rounds.flatMap((x) => x.siteIds)])]} />
      <section className="panel">
        <div className="panel-head">
          <h3>History</h3>
        </div>
        {c.rosterCleared && (
          <div className="small" style={{ marginBottom: 6 }}>
            When it ended, {c.rosterCleared.count} published shift{c.rosterCleared.count === 1 ? '' : 's'} after {c.rosterCleared.after}
            {c.rosterCleared.dates ? ` (${c.rosterCleared.dates.from} to ${c.rosterCleared.dates.to})` : ''} came off the roster (back to
            draft). Operations moves those guards to other posts.
            {c.rosterCleared.kept
              ? ` ${c.rosterCleared.kept} shift${c.rosterCleared.kept === 1 ? '' : 's'} on dates another contract covers stayed published.`
              : ''}
          </div>
        )}
        <div className="list">
          {c.history.map((h, k) => (
            <div key={`${h.at}-${k}`} className="muted small">
              {dateTimeLabel(h.at)} · {h.by}:{' '}
              {h.from && h.from !== h.to ? `${STATE[h.from][1]} to ${STATE[h.to][1]}` : h.from ? '' : STATE[h.to][1]}
              {h.note ? `${h.from && h.from === h.to ? '' : ', '}${h.note}` : ''}
            </div>
          ))}
        </div>
      </section>
    </Drawer>
  );
}

/** The copies kept with the contract: the signed paper, item proof, variations and renewals. Loaded when asked. */
/** Flow gap 3: the COO confirms a contract priced below the approved quotation or tender. */
function ConfirmPrice({ id }: { id: string }) {
  const act = useAction();
  const [note, setNote] = useState('');
  return (
    <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
      <Named label="COO comment">
        <input
          className="input"
          aria-label="COO comment"
          placeholder="Why this price is accepted"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </Named>
      <button
        className="btn btn-primary btn-sm"
        disabled={act.busy || !note.trim()}
        onClick={() => act.run(() => api.confirmContractPrice(id, note), 'Price confirmed.')}
      >
        Confirm price
      </button>
      <ErrorNotice error={act.error} />
    </div>
  );
}

function ProofSection({ id }: { id: string }) {
  const [show, setShow] = useState(false);
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Papers and proof</h3>
        <button className="btn btn-ghost btn-sm" onClick={() => setShow(!show)}>
          {show ? 'Hide' : 'Show'}
        </button>
      </div>
      {show && <ProofList id={id} />}
    </section>
  );
}

function ProofList({ id }: { id: string }) {
  const { data, error } = useLoad(() => api.contractProof(id), [id]);
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="papers" />;
  if (!data.docs.length && !data.photos.length) return <div className="empty">No papers yet.</div>;
  return (
    <>
      <DocList docs={data.docs} />
      {data.photos.map((p) => (
        <div key={p.id} className="muted small">
          Photo {p.caption ? `"${p.caption}" ` : ''}· {p.takenBy} · {dateTimeLabel(p.receivedAt)}
        </div>
      ))}
    </>
  );
}

function MobLine({ row: r, item: i, works, manager }: { row: Row; item: Item; works: boolean; manager: boolean }) {
  const act = useAction();
  const [mode, setMode] = useState<null | 'done' | 'open' | 'accept'>(null);
  const [why, setWhy] = useState('');
  const [until, setUntil] = useState('');
  const [proof, setProof] = useState<ProofInput[]>([]);
  const today = todayMyt();
  const late = i.status !== 'done' && i.dueOn < today && !(i.status === 'risk_accepted' && (i.acceptedUntil ?? '') >= today);
  const owner = (i.owner ?? 'company') as MobOwner;
  // Operations works the site items; the company office records the rest.
  const mayWork = works && (!r.opsOnly || owner === 'operations');
  const check = i.auto && r.checks ? r.checks[i.auto] : null;
  const site = r.sites[0] ? { code: r.sites[0].code, lat: r.sites[0].lat, lng: r.sites[0].lng } : null;
  const close = () => {
    setMode(null);
    setWhy('');
    setProof([]);
  };
  return (
    <div className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0 }}>
          <div>
            {i.label}
            {i.critical ? (
              <span className="small" style={{ fontWeight: 600 }}>
                {' '}
                · critical
              </span>
            ) : null}
            {i.extra ? <span className="small"> · added</span> : null}
          </div>
          <div className="muted small">
            {MOB_OWNER_LABEL[owner]} · due {dateLabel(i.dueOn)}
            {i.auto ? ' · checked by the system' : ''}
            {i.status === 'done' && i.by
              ? ` · done by ${i.by}${i.at ? `, ${dateLabel(i.at.slice(0, 10))}` : ''}${i.proofIds?.length ? `, ${i.proofIds.length} proof` : ''}`
              : ''}
            {i.status === 'done' && i.note ? `: ${i.note}` : ''}
            {i.status === 'risk_accepted' ? ` · risk accepted until ${dateLabel(i.acceptedUntil)} by ${i.by}: ${i.note}` : ''}
          </div>
          {i.check === 'cms_activation' && i.status === 'open' && (
            <Help className="muted small">
              Prima checks this before it can be marked done: each site has a CCTV or alarm panel linked and tested, CMS has heard from it
              in the last 24 hours (a test alarm counts), and CMS has a site supervisor, the company manager and a Regional OM to call. It
              is a technical check only: it does not confirm a signed CMS service scope, the client's or operator's acceptance, or that the
              phone numbers were verified.
            </Help>
          )}
          {check && i.status !== 'done' && <div className="small">{check.detail}</div>}
        </div>
        <Chip tone={i.status === 'done' ? 'ok' : late ? 'crit' : i.status === 'risk_accepted' ? 'warn' : 'neutral'}>
          {i.status === 'done' ? 'Done' : late ? 'Overdue' : i.status === 'risk_accepted' ? 'Risk accepted' : 'Open'}
        </Chip>
      </div>
      {mayWork && !mode && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {i.status !== 'done' ? (
            i.auto ? (
              <button
                className="btn btn-sm"
                disabled={act.busy || !check?.ok}
                onClick={() => act.run(() => api.setMobItem(r.contract.id, i.id, 'done', '', null), 'Checked and done.')}
              >
                Mark done (checked)
              </button>
            ) : (
              <button className="btn btn-sm" onClick={() => setMode('done')}>
                Mark done
              </button>
            )
          ) : (
            <button className="btn btn-ghost btn-sm" onClick={() => setMode('open')}>
              Open again
            </button>
          )}
          {manager && !i.critical && i.status === 'open' && (
            <button className="btn btn-ghost btn-sm btn-decide-yes" onClick={() => setMode('accept')}>
              Accept risk
            </button>
          )}
        </div>
      )}
      {mode === 'done' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <ProofPicker site={site} refText={`${r.contract.ref} ${i.label}`} items={proof} onChange={setProof} required />
          <Named label="Note">
            <input className="input" aria-label="Note" placeholder="Note (optional)" value={why} onChange={(e) => setWhy(e.target.value)} />
          </Named>
          <div className="row" style={{ gap: 6 }}>
            <button
              className="btn btn-primary btn-sm"
              disabled={act.busy || !proof.length}
              onClick={async () => {
                const ok = await act.run(() => api.setMobItem(r.contract.id, i.id, 'done', why, null, proof), 'Done.');
                if (ok) close();
              }}
            >
              Save as done
            </button>
            <button className="btn btn-ghost btn-sm" onClick={close}>
              Close
            </button>
          </div>
        </div>
      )}
      {mode === 'open' && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <Named label="Why">
            <input
              className="input"
              aria-label="Why"
              placeholder="Why it is opened again"
              value={why}
              onChange={(e) => setWhy(e.target.value)}
            />
          </Named>
          <button
            className="btn btn-sm"
            disabled={act.busy || why.trim().length < 3}
            onClick={async () => {
              const ok = await act.run(() => api.setMobItem(r.contract.id, i.id, 'open', why, null), 'Opened again.');
              if (ok) close();
            }}
          >
            Open again
          </button>
          <button className="btn btn-ghost btn-sm" onClick={close}>
            Close
          </button>
        </div>
      )}
      {mode === 'accept' && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <Named label="Why">
            <input
              className="input"
              aria-label="Why"
              placeholder="Why the risk is accepted"
              value={why}
              onChange={(e) => setWhy(e.target.value)}
            />
          </Named>
          <Named label="Until">
            <input className="input" type="date" aria-label="Until" value={until} onChange={(e) => setUntil(e.target.value)} />
          </Named>
          <button
            className="btn btn-sm btn-decide-yes"
            disabled={act.busy || !why.trim() || !until}
            onClick={async () => {
              const ok = await act.run(() => api.setMobItem(r.contract.id, i.id, 'risk_accepted', why, until), 'Risk accepted.');
              if (ok) close();
            }}
          >
            Accept
          </button>
          <button className="btn btn-ghost btn-sm" onClick={close}>
            Close
          </button>
        </div>
      )}
      <ErrorNotice error={act.error} />
    </div>
  );
}

function AddItemForm({ contractId, round, onDone }: { contractId: string; round: number; onDone: () => void }) {
  const act = useAction();
  const [ws, setWs] = useState<MobWorkstream>('W4');
  const [owner, setOwner] = useState<MobOwner>('operations');
  const [label, setLabel] = useState('');
  const [due, setDue] = useState('');
  const [critical, setCritical] = useState(false);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
      <Named label="Workstream">
        <select className="select" aria-label="Workstream" value={ws} onChange={(e) => setWs(e.target.value as MobWorkstream)}>
          {WS.map((w) => (
            <option key={w} value={w}>
              {w} {MOB_WORKSTREAM_LABEL[w]}
            </option>
          ))}
        </select>
      </Named>
      <Named label="What has to be done">
        <input className="input" aria-label="What has to be done" value={label} onChange={(e) => setLabel(e.target.value)} />
      </Named>
      <Named label="Who does it">
        <select className="select" aria-label="Who does it" value={owner} onChange={(e) => setOwner(e.target.value as MobOwner)}>
          {(Object.keys(MOB_OWNER_LABEL) as MobOwner[]).map((o) => (
            <option key={o} value={o}>
              {MOB_OWNER_LABEL[o]}
            </option>
          ))}
        </select>
      </Named>
      <label className="small muted" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        Due
        <input className="input" type="date" aria-label="Due" value={due} onChange={(e) => setDue(e.target.value)} />
      </label>
      <label className="row small" style={{ gap: 6 }}>
        <input type="checkbox" checked={critical} onChange={(e) => setCritical(e.target.checked)} />
        Critical: the site cannot go live without it
      </label>
      <button
        className="btn btn-primary btn-sm"
        disabled={act.busy || label.trim().length < 5 || !due}
        onClick={async () => {
          const ok = await act.run(
            () => api.addMobItem(contractId, { workstream: ws, owner, label, dueOn: due, critical, round }),
            'Item added.',
          );
          if (ok) onDone();
        }}
      >
        Add item
      </button>
      <ErrorNotice error={act.error} />
    </div>
  );
}

function ReviewLine({ contractId, review: rv, canDo }: { contractId: string; review: Row['contract']['reviews'][number]; canDo: boolean }) {
  const act = useAction();
  const [note, setNote] = useState('');
  const [checked, setChecked] = useState(false);
  return (
    <div className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 6 }}>
        <span>Day {rv.day}</span>
        <Chip tone={rv.doneAt ? 'ok' : canDo ? 'warn' : 'neutral'}>
          {rv.doneAt ? `Done ${dateLabel(rv.doneAt.slice(0, 10))}` : `Due ${dateLabel(rv.dueOn)}`}
        </Chip>
      </div>
      {rv.doneAt && (
        <div className="muted small">
          {rv.by}: {rv.note}
        </div>
      )}
      {canDo && (
        <>
          <Named label={`Day ${rv.day} review`}>
            <input
              className="input"
              aria-label={`Day ${rv.day} review`}
              placeholder="What the review found"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Named>
          {rv.day === 30 && (
            <label className="row small" style={{ gap: 6 }}>
              <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
              First invoice checked against the contract's billing
            </label>
          )}
          <button
            className="btn btn-sm"
            disabled={act.busy || !note.trim() || (rv.day === 30 && !checked)}
            onClick={() => act.run(() => api.contractReview(contractId, rv.day, note, checked), 'Review recorded.')}
          >
            Record review
          </button>
          <ErrorNotice error={act.error} />
        </>
      )}
    </div>
  );
}

// ---------- Posts and rates, shared by the new contract and the variation ----------

type PostLine = {
  postId: string | null;
  label: string;
  guards: string;
  hoursPerDay: string;
  rate: string;
  armed: boolean;
  contractedHours: string;
  week?: string;
  only?: string;
};
const WEEK_HELP = 'Sun Mon Tue Wed Thu Fri Sat';
/** Seven hours, Sunday first, from "0 12 12 12 12 12 5"; empty or not seven numbers = the same hours every day. */
const weekOf = (t?: string) => {
  const n = (t ?? '')
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number);
  return n.length === 7 && n.every((h) => Number.isFinite(h)) ? n : null;
};
const datesOf = (t?: string) => (t ?? '').split(/[\s,]+/).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));

function PostsEditor({ method, lines, onChange }: { method: BillingMethod; lines: PostLine[]; onChange: (l: PostLine[]) => void }) {
  const set = (k: number, patch: Partial<PostLine>) => onChange(lines.map((l, j) => (j === k ? { ...l, ...patch } : l)));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div className="muted small">Posts as in the contract{method === 'FIXED' ? ' (the fixed fee covers them all)' : ''}</div>
      {lines.map((l, k) => (
        <div key={k} className="panel" style={{ padding: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
          <Named label="Post name">
            <input className="input" aria-label="Post name" value={l.label} onChange={(e) => set(k, { label: e.target.value })} />
          </Named>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <label className="small muted" style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: '1 1 80px' }}>
              Guards
              <input
                className="input"
                inputMode="numeric"
                aria-label="Guards"
                value={l.guards}
                onChange={(e) => set(k, { guards: e.target.value })}
              />
            </label>
            <label className="small muted" style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: '1 1 80px' }}>
              Hours a day
              <input
                className="input"
                inputMode="numeric"
                aria-label="Hours a day"
                value={l.hoursPerDay}
                onChange={(e) => set(k, { hoursPerDay: e.target.value })}
              />
            </label>
            {method !== 'FIXED' && (
              <label className="small muted" style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: '1 1 80px' }}>
                RM a guard-hour
                <input
                  className="input"
                  inputMode="decimal"
                  aria-label="Rate"
                  value={l.rate}
                  onChange={(e) => set(k, { rate: e.target.value })}
                />
              </label>
            )}
            {method === 'M2' && (
              <label className="small muted" style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: '1 1 80px' }}>
                Hours a month
                <input
                  className="input"
                  inputMode="numeric"
                  aria-label="Contracted hours"
                  value={l.contractedHours}
                  onChange={(e) => set(k, { contractedHours: e.target.value })}
                />
              </label>
            )}
          </div>
          {(method === 'M1' || method === 'M3') && (
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }} data-billing-week>
              <label className="small muted" style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: '2 1 200px' }}>
                Hours by weekday ({WEEK_HELP}), if they differ
                <input
                  className="input"
                  aria-label="Hours by weekday"
                  placeholder="0 12 12 12 12 12 5"
                  value={l.week ?? ''}
                  onChange={(e) => set(k, { week: e.target.value })}
                />
              </label>
              <label className="small muted" style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: '2 1 200px' }}>
                Only these days (YYYY-MM-DD, comma between)
                <input
                  className="input"
                  aria-label="Only these days"
                  value={l.only ?? ''}
                  onChange={(e) => set(k, { only: e.target.value })}
                />
              </label>
            </div>
          )}
          <div className="row" style={{ gap: 6, justifyContent: 'space-between' }}>
            <label className="row small" style={{ gap: 4 }}>
              <input type="checkbox" checked={l.armed} onChange={(e) => set(k, { armed: e.target.checked })} />
              Armed
            </label>
            <button className="btn btn-ghost btn-sm" onClick={() => onChange(lines.filter((_, j) => j !== k))}>
              Remove
            </button>
          </div>
        </div>
      ))}
      <button
        className="btn btn-ghost btn-sm"
        onClick={() =>
          onChange([
            ...lines,
            { postId: null, label: '', guards: '1', hoursPerDay: '12', rate: lines[0]?.rate ?? '', armed: false, contractedHours: '312' },
          ])
        }
      >
        Add a post
      </button>
    </div>
  );
}

const toPosts = (lines: PostLine[]) =>
  lines.map((l) => ({
    postId: l.postId,
    label: l.label,
    guards: Number(l.guards),
    hoursPerDay: Number(l.hoursPerDay),
    rate: Number(l.rate || 0),
    armed: l.armed,
    contractedHours: l.contractedHours ? Number(l.contractedHours) : null,
    hoursByWeekday: weekOf(l.week),
    onlyDates: datesOf(l.only).length ? datesOf(l.only) : null,
  }));

function VariationForm({ row: r, option, onDone }: { row: Row; option: AddOption | null; onDone: () => void }) {
  const act = useAction();
  const cur = r.contract.versions[r.contract.versions.length - 1];
  const [method, setMethod] = useState<BillingMethod>(cur.billingMethod);
  const [from, setFrom] = useState('');
  const [ref, setRef] = useState('');
  const [reason, setReason] = useState('');
  const [fee, setFee] = useState(cur.fixedFee ? String(cur.fixedFee) : '');
  const [lines, setLines] = useState<PostLine[]>(
    cur.posts.map((p) => ({
      postId: p.postId,
      label: p.label,
      guards: String(p.guards),
      hoursPerDay: String(p.hoursPerDay),
      rate: String(p.rate || ''),
      armed: p.armed,
      contractedHours: String(p.contractedHours ?? 312),
      week: p.hoursByWeekday?.join(' ') ?? '',
      only: p.onlyDates?.join(', ') ?? '',
    })),
  );
  const [addSites, setAddSites] = useState<string[]>([]);
  const [expansion, setExpansion] = useState(false);
  const [proof, setProof] = useState<ProofInput[]>([]);
  const others = option?.sites.filter((s) => !r.contract.siteIds.includes(s.id)) ?? [];
  const live = !['awarded', 'mobilising'].includes(r.contract.state);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
      <Named label="Billing method">
        <select className="select" aria-label="Billing method" value={method} onChange={(e) => setMethod(e.target.value as BillingMethod)}>
          {Object.entries(BILLING_METHOD_LABEL).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
      </Named>
      {method === 'FIXED' && (
        <Named label="Fixed fee">
          <input
            className="input"
            inputMode="decimal"
            aria-label="Fixed fee"
            placeholder="Fixed monthly fee, RM"
            value={fee}
            onChange={(e) => setFee(e.target.value)}
          />
        </Named>
      )}
      <PostsEditor method={method} lines={lines} onChange={setLines} />
      {others.length > 0 && (
        <>
          <div className="muted small">Sites the variation adds</div>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6, maxHeight: 140, overflow: 'auto' }}>
            {others.map((x) => (
              <label key={x.id} className="row small" style={{ gap: 4 }}>
                <input
                  type="checkbox"
                  checked={addSites.includes(x.id)}
                  onChange={(e) => setAddSites(e.target.checked ? [...addSites, x.id] : addSites.filter((id) => id !== x.id))}
                />
                {x.name}
              </label>
            ))}
          </div>
        </>
      )}
      {live && (
        <label className="row small" style={{ gap: 6 }}>
          <input
            type="checkbox"
            checked={expansion || addSites.length > 0}
            disabled={addSites.length > 0}
            onChange={(e) => setExpansion(e.target.checked)}
          />
          More guards or armed posts: mobilise the change before it starts
        </label>
      )}
      <label className="small muted" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        Takes effect from
        <input className="input" type="date" aria-label="Takes effect from" value={from} onChange={(e) => setFrom(e.target.value)} />
      </label>
      <input
        className="input"
        aria-label="Signed variation reference"
        placeholder="Signed variation reference"
        value={ref}
        onChange={(e) => setRef(e.target.value)}
      />
      <Named label="What changes">
        <input
          className="input"
          aria-label="What changes"
          placeholder="What the variation changes"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </Named>
      <ProofPicker site={null} refText={`${r.contract.ref} variation`} items={proof} onChange={setProof} documentsOnly required />
      <button
        className="btn btn-primary btn-sm"
        disabled={act.busy || !from || !ref.trim() || !reason.trim() || !proof.length}
        onClick={async () => {
          const ok = await act.run(
            () =>
              api.addContractVariation(r.contract.id, {
                effectiveFrom: from,
                billingMethod: method,
                posts: toPosts(lines).map((p) => ({ ...p, contractedHours: p.contractedHours ?? undefined })),
                fixedFee: method === 'FIXED' ? Number(fee) : null,
                signedRef: ref,
                reason,
                proof,
                addSiteIds: addSites,
                expansion,
              }),
            'Variation recorded.',
          );
          if (ok) onDone();
        }}
      >
        Save variation
      </button>
      <ErrorNotice error={act.error} />
    </div>
  );
}

function RenewForm({ row: r, onDone }: { row: Row; onDone: () => void }) {
  const act = useAction();
  const [end, setEnd] = useState('');
  const [ref, setRef] = useState('');
  const [proof, setProof] = useState<ProofInput[]>([]);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
      <Help className="muted small">
        A renewal signed through Clients moves the end date by itself. Use this for one signed another way. A new price needs its own
        variation.
      </Help>
      <label className="small muted" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        New end date (now {dateLabel(r.contract.endOn)})
        <input className="input" type="date" aria-label="New end date" value={end} onChange={(e) => setEnd(e.target.value)} />
      </label>
      <input
        className="input"
        aria-label="Signed renewal reference"
        placeholder="Signed renewal reference"
        value={ref}
        onChange={(e) => setRef(e.target.value)}
      />
      <ProofPicker site={null} refText={`${r.contract.ref} renewal`} items={proof} onChange={setProof} documentsOnly required />
      <button
        className="btn btn-primary btn-sm"
        disabled={act.busy || !end || !ref.trim() || !proof.length}
        onClick={async () => {
          const ok = await act.run(() => api.renewContract(r.contract.id, { newEndOn: end, signedRef: ref, proof }), 'Renewal recorded.');
          if (ok) onDone();
        }}
      >
        Save renewal
      </button>
      <ErrorNotice error={act.error} />
    </div>
  );
}

function TieClientForm({ row: r, option, onDone }: { row: Row; option: AddOption; onDone: () => void }) {
  const act = useAction();
  const [id, setId] = useState('');
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
      <Named label="Client">
        <select className="select" aria-label="Client" value={id} onChange={(e) => setId(e.target.value)}>
          <option value="">Choose the client in Clients</option>
          {option.clients.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </Named>
      <p className="muted small">Not on the list? Open the client in Clients first (a won lead opens as a client there).</p>
      <button
        className="btn btn-primary btn-sm"
        disabled={act.busy || !id}
        onClick={async () => {
          const ok = await act.run(() => api.linkContractClient(r.contract.id, id), 'Tied to the client.');
          if (ok) onDone();
        }}
      >
        Tie to this client
      </button>
      <ErrorNotice error={act.error} />
    </div>
  );
}

/** Unpack a PDF stream with the browser's own inflate; a stream with junk after its end keeps what was unpacked. */
async function inflate(b: Uint8Array): Promise<Uint8Array> {
  const reader = new Blob([b as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      size += value.length;
      if (size > 8_000_000) break;
    }
  } catch {
    if (!parts.length) throw new Error('unreadable');
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const x of parts) {
    out.set(x, at);
    at += x.length;
  }
  return out;
}

/** The words in an attached PDF copy, read here on the device. A photo or scanned paper has none. */
async function wordsOf(proof: ProofInput[]): Promise<string> {
  for (const p of proof) {
    if (p.kind !== 'document' || !/^data:application\/pdf;base64,/.test(p.data)) continue;
    const bin = atob(p.data.slice(p.data.indexOf(',') + 1));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const text = await extractPdfText(bytes, inflate);
    if (text.replace(/\s/g, '').length >= 40) return text;
  }
  return '';
}

const FLAG_TONE = { warn: 'warn', info: 'info' } as const;

/**
 * Help with the attached paper: read it, propose values for the form with the words each came from, and point at
 * clauses to look at twice. Nothing is filled until the manager presses Use, and nothing is saved until Save contract.
 */
function PaperHelp({
  proof,
  companyId,
  clientId,
  current,
  onUse,
}: {
  proof: ProofInput[];
  companyId: string;
  clientId: string;
  current: Partial<Record<PaperField, string>>;
  onUse: (field: PaperField, value: string) => void;
}) {
  // Reading saves nothing, so the screen is not refreshed after it (the form keeps what is typed).
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; findings: [] } | null>(null);
  const [reading, setReading] = useState<PaperReadingResult | null>(null);
  const [paste, setPaste] = useState<string | null>(null);
  const [noWords, setNoWords] = useState(false);
  const read = async (text: string) => {
    setError(null);
    try {
      const r = await api.readContractPaper({ companyId, clientAccountId: clientId || null, text });
      setReading(r);
      setNoWords(r.flags.some((f) => f.code === 'NO_TEXT'));
    } catch (e) {
      setError({ message: e instanceof Error ? e.message : String(e), findings: [] });
    }
  };
  const fromCopy = async () => {
    if (busy) return;
    setBusy(true);
    setNoWords(false);
    try {
      const text = await wordsOf(proof).catch(() => '');
      if (!text) {
        setReading(null);
        setNoWords(true);
        setPaste((p) => p ?? '');
        return;
      }
      await read(text);
    } finally {
      setBusy(false);
    }
  };
  const readPaste = async (text: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await read(text);
    } finally {
      setBusy(false);
    }
  };
  const hasPdf = proof.some((p) => p.kind === 'document' && /^data:application\/pdf/.test(p.data));
  const same = (f: PaperField, v: string) => {
    const c = (current[f] ?? '').trim();
    return c !== '' && (c === v || (Number.isFinite(Number(c)) && Number(c) === Number(v)));
  };
  const usable = reading?.values.filter((v) => v.field in current && !same(v.field, v.value)) ?? [];
  return (
    <div className="panel" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
        <strong className="small">Help from the paper</strong>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button className="btn btn-ghost btn-sm" disabled={busy || !hasPdf} onClick={fromCopy}>
            {busy ? 'Reading…' : 'Read the attached copy'}
          </button>
          {paste == null && (
            <button className="btn btn-ghost btn-sm" onClick={() => setPaste('')}>
              Paste the text instead
            </button>
          )}
        </div>
      </div>
      {!hasPdf && paste == null && (
        <span className="muted small">
          Attach the PDF copy above, then read it: the dates, posts, rates, terms and clauses to check are picked out with the words they
          came from.
        </span>
      )}
      {noWords && (
        <div className="notice small" data-tone="warn">
          No words could be read from this copy. A scanned paper or photo is a picture: type the details from it, or paste its text below.
        </div>
      )}
      {paste != null && (
        <>
          <Named label="Text of the paper">
            <textarea
              className="input"
              aria-label="Text of the paper"
              rows={4}
              placeholder="Paste the text of the contract or letter of award"
              value={paste}
              onChange={(e) => setPaste(e.target.value)}
            />
          </Named>
          <button className="btn btn-ghost btn-sm" disabled={busy || paste.trim().length < 40} onClick={() => readPaste(paste)}>
            Read this text
          </button>
        </>
      )}
      <ErrorNotice error={error} />
      {reading && !noWords && (
        <>
          <span className="muted small">
            Suggestions only. Check each one against the paper, then press Use. Nothing is saved until you press Save contract. The paper's
            words are not kept.
            {reading.quotation ? ` Compared with quotation ${reading.quotation.ref}.` : ''}
          </span>
          {reading.flags.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div className="muted small">To look at twice</div>
              {reading.flags.map((f) => (
                <div key={f.code} className="small" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <span>
                    <Chip tone={FLAG_TONE[f.level]}>{f.level === 'warn' ? 'Check' : 'Note'}</Chip> {f.what}
                  </span>
                  {f.quote && (
                    <q className="muted small" style={{ overflowWrap: 'anywhere' }}>
                      {f.quote}
                    </q>
                  )}
                </div>
              ))}
            </div>
          )}
          {reading.values.length === 0 ? (
            <span className="muted small">No values could be picked out. Type them from the paper.</span>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div className="row" style={{ justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                <span className="muted small">Read from the paper</span>
                {usable.length > 1 && (
                  <button className="btn btn-ghost btn-sm" onClick={() => usable.forEach((v) => onUse(v.field, v.value))}>
                    Use all {usable.length}
                  </button>
                )}
              </div>
              {reading.values.map((v, k) => (
                <div
                  key={`${v.field}-${k}`}
                  className="small"
                  style={{ display: 'flex', flexDirection: 'column', gap: 2, borderTop: '1px solid var(--line, #e5e7eb)', paddingTop: 4 }}
                >
                  <div className="row" style={{ justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                    <span>
                      <strong>{PAPER_FIELD_LABEL[v.field]}</strong>:{' '}
                      {v.field === 'paperKind'
                        ? v.value === 'loa'
                          ? 'Letter of award'
                          : 'Signed contract'
                        : v.field === 'startOn' || v.field === 'endOn'
                          ? dateLabel(v.value)
                          : v.value}
                      {v.by === 'online' && <span className="muted"> (second reading)</span>}
                    </span>
                    {!(v.field in current) ? (
                      <span className="muted">compare with the posts</span>
                    ) : same(v.field, v.value) ? (
                      <Chip tone="ok">In the form</Chip>
                    ) : (
                      <span className="row" style={{ gap: 6 }}>
                        {current[v.field] ? <span className="muted">form: {current[v.field]}</span> : null}
                        <button className="btn btn-ghost btn-sm" onClick={() => onUse(v.field, v.value)}>
                          Use
                        </button>
                      </span>
                    )}
                  </div>
                  <q className="muted small" style={{ overflowWrap: 'anywhere' }}>
                    {v.quote.length > 200 ? `${v.quote.slice(0, 200)}…` : v.quote}
                  </q>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Record a signed contract or letter of award with its copy; mobilisation opens against its start date (company
 * manager only). Clients opens it with the client already chosen.
 */
export function NewContractForm({
  options,
  onDone,
  clientId: initialClient,
}: {
  options: AddOption[];
  onDone: () => void;
  clientId?: string;
}) {
  const act = useAction();
  const first = initialClient ? (options.find((o) => o.clients.some((c) => c.id === initialClient)) ?? options[0]) : options[0];
  const [companyId, setCompanyId] = useState(first?.companyId ?? '');
  const co = options.find((o) => o.companyId === companyId) ?? options[0];
  const [paperKind, setPaperKind] = useState<'contract' | 'loa'>('contract');
  const [clientId, setClientId] = useState(initialClient ?? '');
  const [clientName, setClientName] = useState('');
  const [siteIds, setSiteIds] = useState<string[] | null>(null);
  const [startOn, setStartOn] = useState('');
  const [endOn, setEndOn] = useState('');
  const [method, setMethod] = useState<BillingMethod>('M1');
  const [rate, setRate] = useState('');
  const rateRef = useRef('');
  rateRef.current = rate;
  const [fee, setFee] = useState('');
  const [lines, setLines] = useState<PostLine[] | null>(null);
  const [ref, setRef] = useState('');
  const [po, setPo] = useState('');
  const [sla, setSla] = useState({ replaceAbsentMinutes: '60', incidentReportHours: '24', monthlyReportByDay: '7' });
  const [penalties, setPenalties] = useState('');
  const [paymentDays, setPaymentDays] = useState('30');
  const [noticeDays, setNoticeDays] = useState('30');
  const [bond, setBond] = useState({ amount: '', ref: '', expiresOn: '' });
  const [proof, setProof] = useState<ProofInput[]>([]);
  // Flow gap 3: the won tender or accepted quotation this contract comes from, and why its price is lower.
  const [win, setWin] = useState('');
  const [belowReason, setBelowReason] = useState('');
  const winRow = co?.wins.find((w) => `${w.kind}:${w.id}` === win) ?? null;
  const client = co?.clients.find((c) => c.id === clientId);
  const chosen = siteIds ?? client?.siteIds ?? [];
  // The posts start from the chosen sites' posts, at the rate given; each can be changed as in the contract.
  const fromSites: PostLine[] = (co?.sites ?? [])
    .filter((s) => chosen.includes(s.id))
    .flatMap((s) =>
      s.posts.map((p) => ({
        postId: p.id,
        label: `${s.name}: ${p.name}`,
        guards: String(p.guardsPerShift),
        hoursPerDay: '24',
        rate,
        armed: s.armed,
        contractedHours: '312',
      })),
    );
  const posts = lines ?? fromSites;
  const hasBond = bond.amount.trim() !== '' || bond.ref.trim() !== '';
  // What the form holds now, to compare with what was read from the paper; and how a value read is put in the form.
  const current: Partial<Record<PaperField, string>> = {
    paperKind,
    ref,
    poRef: po,
    startOn,
    endOn,
    monthlyFee: method === 'FIXED' ? fee : '',
    ratePerHour: method === 'FIXED' ? '' : lines ? (lines.every((l) => l.rate === lines[0]?.rate) ? (lines[0]?.rate ?? '') : '') : rate,
    hoursPerDay: posts.length && posts.every((l) => l.hoursPerDay === posts[0].hoursPerDay) ? posts[0].hoursPerDay : '',
    paymentDays,
    noticeDays,
    bondAmount: bond.amount,
    replaceAbsentMinutes: sla.replaceAbsentMinutes,
    incidentReportHours: sla.incidentReportHours,
    penalties,
  };
  if (posts.length <= 1) current.guards = posts[0]?.guards ?? '';
  const use = (field: PaperField, v: string) => {
    // "Use all" puts several values in one go: the rate just used must reach the posts made after it.
    const r = rateRef.current;
    const base = (
      posts.length
        ? posts
        : [{ postId: null, label: 'Main post', guards: '1', hoursPerDay: '24', rate: r, armed: false, contractedHours: '312' }]
    ).map((l) => (lines ? l : { ...l, rate: r }));
    const setPosts = (patch: Partial<PostLine>) => setLines((prev) => (prev ?? base).map((l) => ({ ...l, ...patch })));
    if (field === 'paperKind') setPaperKind(v === 'loa' ? 'loa' : 'contract');
    else if (field === 'ref') setRef(v);
    else if (field === 'poRef') setPo(v);
    else if (field === 'startOn') setStartOn(v);
    else if (field === 'endOn') setEndOn(v);
    else if (field === 'monthlyFee') {
      setMethod('FIXED');
      setFee(v);
    } else if (field === 'ratePerHour') {
      if (method === 'FIXED') setMethod('M1');
      rateRef.current = v;
      setRate(v);
      setLines((prev) => (prev ? prev.map((l) => ({ ...l, rate: v })) : prev));
    } else if (field === 'hoursPerDay') setPosts({ hoursPerDay: v });
    else if (field === 'guards') setPosts({ guards: v });
    else if (field === 'paymentDays') setPaymentDays(v);
    else if (field === 'noticeDays') setNoticeDays(v);
    else if (field === 'bondAmount') setBond((b) => ({ ...b, amount: v }));
    else if (field === 'replaceAbsentMinutes') setSla((x) => ({ ...x, replaceAbsentMinutes: v }));
    else if (field === 'incidentReportHours') setSla((x) => ({ ...x, incidentReportHours: v }));
    else if (field === 'penalties') setPenalties(v);
  };
  if (!co) return null;
  return (
    <Drawer
      title="New contract"
      sub="Record the signed contract or letter of award. Mobilisation opens with all 12 workstreams due against the start date."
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
                setClientId('');
                setSiteIds(null);
                setLines(null);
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
        <Named label="Paper">
          <select
            className="select"
            aria-label="Paper"
            value={paperKind}
            onChange={(e) => setPaperKind(e.target.value as 'contract' | 'loa')}
          >
            <option value="contract">Signed contract</option>
            <option value="loa">Letter of award (contract to follow)</option>
          </select>
        </Named>
        <div className="muted small">Copy of the signed paper (PDF best)</div>
        <ProofPicker site={null} refText={ref || 'contract'} items={proof} onChange={setProof} documentsOnly required />
        <PaperHelp proof={proof} companyId={co.companyId} clientId={clientId} current={current} onUse={use} />
        <Named label="Client">
          <select
            className="select"
            aria-label="Client"
            value={clientId}
            onChange={(e) => {
              setClientId(e.target.value);
              setSiteIds(null);
              setLines(null);
            }}
          >
            <option value="">A client not in Clients yet</option>
            {co.clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Named>
        {!clientId && (
          <>
            <Named label="Client name">
              <input className="input" aria-label="Client name" value={clientName} onChange={(e) => setClientName(e.target.value)} />
            </Named>
            <span className="muted small">
              Better: open the client in Clients first (a won lead opens as a client there), then choose it here.
            </span>
          </>
        )}
        <div className="muted small">Sites under this contract</div>
        <div className="row" style={{ flexWrap: 'wrap', gap: 6, maxHeight: 160, overflow: 'auto' }}>
          {co.sites.length === 0 && <span className="muted small">No sites yet. Add the site first under Sites.</span>}
          {co.sites.map((x) => (
            <label key={x.id} className="row small" style={{ gap: 4 }}>
              <input
                type="checkbox"
                checked={chosen.includes(x.id)}
                onChange={(e) => {
                  setSiteIds(e.target.checked ? [...chosen, x.id] : chosen.filter((id) => id !== x.id));
                  setLines(null);
                }}
              />
              {x.name}
              {x.armed ? ' (armed)' : ''}
            </label>
          ))}
        </div>
        <label className="small muted" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          Starts
          <input className="input" type="date" aria-label="Starts on" value={startOn} onChange={(e) => setStartOn(e.target.value)} />
        </label>
        <label className="small muted" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          Ends
          <input className="input" type="date" aria-label="Ends on" value={endOn} onChange={(e) => setEndOn(e.target.value)} />
        </label>
        <select className="select" aria-label="Billing method" value={method} onChange={(e) => setMethod(e.target.value as BillingMethod)}>
          {Object.entries(BILLING_METHOD_LABEL).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        {method === 'FIXED' ? (
          <Named label="Fixed fee">
            <input
              className="input"
              inputMode="decimal"
              aria-label="Fixed fee"
              placeholder="Fixed monthly fee, RM"
              value={fee}
              onChange={(e) => setFee(e.target.value)}
            />
          </Named>
        ) : (
          lines == null && (
            <Named label="Rate">
              <input
                className="input"
                inputMode="decimal"
                aria-label="Rate"
                placeholder="Rate per guard-hour for every post, RM"
                value={rate}
                onChange={(e) => setRate(e.target.value)}
              />
            </Named>
          )
        )}
        {posts.length > 0 || lines ? (
          <PostsEditor method={method} lines={posts} onChange={setLines} />
        ) : (
          <button
            className="btn btn-ghost btn-sm"
            onClick={() =>
              setLines([{ postId: null, label: 'Main post', guards: '1', hoursPerDay: '24', rate, armed: false, contractedHours: '312' }])
            }
          >
            Add the posts
          </button>
        )}
        <div className="muted small">Service levels and penalties in the contract</div>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <label className="small muted" style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: '1 1 100px' }}>
            Replace absent guard, minutes
            <input
              className="input"
              inputMode="numeric"
              aria-label="Replace absent guard within minutes"
              value={sla.replaceAbsentMinutes}
              onChange={(e) => setSla({ ...sla, replaceAbsentMinutes: e.target.value })}
            />
          </label>
          <label className="small muted" style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: '1 1 100px' }}>
            Incident report, hours
            <input
              className="input"
              inputMode="numeric"
              aria-label="Incident report within hours"
              value={sla.incidentReportHours}
              onChange={(e) => setSla({ ...sla, incidentReportHours: e.target.value })}
            />
          </label>
          <label className="small muted" style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: '1 1 100px' }}>
            Monthly report by day
            <input
              className="input"
              inputMode="numeric"
              aria-label="Monthly report by day"
              value={sla.monthlyReportByDay}
              onChange={(e) => setSla({ ...sla, monthlyReportByDay: e.target.value })}
            />
          </label>
        </div>
        <Named label="Penalties">
          <input
            className="input"
            aria-label="Penalties"
            placeholder="Penalties (as written in the contract)"
            value={penalties}
            onChange={(e) => setPenalties(e.target.value)}
          />
        </Named>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <label className="small muted" style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: '1 1 100px' }}>
            Payment within, days
            <input
              className="input"
              inputMode="numeric"
              aria-label="Payment within days"
              value={paymentDays}
              onChange={(e) => setPaymentDays(e.target.value)}
            />
          </label>
          <label className="small muted" style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: '1 1 100px' }}>
            Notice, days
            <input
              className="input"
              inputMode="numeric"
              aria-label="Notice days"
              value={noticeDays}
              onChange={(e) => setNoticeDays(e.target.value)}
            />
          </label>
        </div>
        <div className="muted small">Performance bond or bank guarantee, if the contract asks</div>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <Named label="Bond amount">
            <input
              className="input"
              inputMode="decimal"
              aria-label="Bond amount"
              placeholder="Amount, RM"
              value={bond.amount}
              onChange={(e) => setBond({ ...bond, amount: e.target.value })}
              style={{ flex: '1 1 100px' }}
            />
          </Named>
          <Named label="Bond reference">
            <input
              className="input"
              aria-label="Bond reference"
              placeholder="Reference"
              value={bond.ref}
              onChange={(e) => setBond({ ...bond, ref: e.target.value })}
              style={{ flex: '1 1 100px' }}
            />
          </Named>
          <Named label="Bond expires">
            <input
              className="input"
              type="date"
              aria-label="Bond expires"
              value={bond.expiresOn}
              onChange={(e) => setBond({ ...bond, expiresOn: e.target.value })}
              style={{ flex: '1 1 100px' }}
            />
          </Named>
        </div>
        {(co?.wins.length ?? 0) > 0 && (
          <>
            <Named label="Started from">
              <select className="input" aria-label="Started from" value={win} onChange={(e) => setWin(e.target.value)}>
                <option value="">Not from a tender or quotation in Prima</option>
                {co!.wins.map((w) => (
                  <option key={`${w.kind}:${w.id}`} value={`${w.kind}:${w.id}`}>
                    {w.kind === 'tender' ? 'Tender' : 'Quotation'} {w.ref}: {w.title}
                    {w.monthly ? ` (${rm(w.monthly)} a month)` : ''}
                  </option>
                ))}
              </select>
            </Named>
            {winRow && winRow.planPosts > 0 && !posts.length && method !== 'FIXED' ? (
              <p className="muted" data-anchor="contract-plan-posts">
                {winRow.planPosts} post{winRow.planPosts === 1 ? '' : 's'} come from the deployment proposal on {winRow.ref}, one line per
                post and shift. Leave the rate empty to use the proposal's rate.
              </p>
            ) : null}
            {winRow?.monthly ? (
              <Named label="Reason if below the approved price">
                <input
                  className="input"
                  aria-label="Reason if below the approved price"
                  placeholder={`Approved ${rm(winRow.monthly)} a month. If the contract is lower, say why (the COO confirms it)`}
                  value={belowReason}
                  onChange={(e) => setBelowReason(e.target.value)}
                />
              </Named>
            ) : null}
          </>
        )}
        <Named label="Client PO number">
          <input
            className="input"
            aria-label="Client PO number"
            placeholder="Client's purchase order number (if any)"
            value={po}
            onChange={(e) => setPo(e.target.value)}
          />
        </Named>
        <Named label="Signed contract reference">
          <input
            className="input"
            aria-label="Signed contract reference"
            placeholder={paperKind === 'loa' ? 'Letter of award reference' : 'Signed contract reference'}
            value={ref}
            onChange={(e) => setRef(e.target.value)}
          />
        </Named>
        <button
          className="btn btn-primary btn-sm"
          disabled={act.busy || !startOn || !endOn || !ref.trim() || (!clientId && !clientName.trim()) || !proof.length}
          onClick={async () => {
            const ok = await act.run(
              () =>
                api.addContract({
                  companyId: co.companyId,
                  clientAccountId: clientId || null,
                  clientName,
                  siteIds: chosen,
                  startOn,
                  endOn,
                  billingMethod: method,
                  rate: Number(rate || 0),
                  fixedFee: method === 'FIXED' ? Number(fee) : null,
                  contractedHours: method === 'M2' ? 312 : null,
                  signedRef: ref,
                  paperKind,
                  poRef: po || null,
                  posts: posts.length ? toPosts(posts) : null,
                  sla: {
                    replaceAbsentMinutes: Number(sla.replaceAbsentMinutes),
                    incidentReportHours: Number(sla.incidentReportHours),
                    monthlyReportByDay: Number(sla.monthlyReportByDay),
                  },
                  penalties,
                  paymentDays: Number(paymentDays),
                  noticeDays: Number(noticeDays),
                  bond: hasBond ? { amount: Number(bond.amount), ref: bond.ref, expiresOn: bond.expiresOn } : null,
                  proof,
                  from: winRow ? { kind: winRow.kind, id: winRow.id } : null,
                  belowReason: belowReason.trim() || null,
                }),
              'Contract recorded. Mobilisation is open.',
            );
            if (ok) onDone();
          }}
        >
          Save contract
        </button>
        <ErrorNotice error={act.error} />
      </div>
    </Drawer>
  );
}

const CONTACT_ROLE: Record<string, string> = {
  site_supervisor: 'Site supervisor',
  company_manager: 'Company manager',
  regional_om: 'Regional OM',
};

/**
 * Masterplan §191: the signed CMS service for this contract. The company manager records the signed scope and, after
 * CMS (Arms Control) accepts, the client's acceptance. CMS operators verify the contacts from the CMS screen.
 */
function CmsServicePanel({ row: r, manager }: { row: Row; manager: boolean }) {
  const c = r.contract;
  const svc = c.cmsService ?? null;
  const act = useAction();
  const [editing, setEditing] = useState(false);
  const [sites, setSites] = useState(() => r.siteNames.map((x) => ({ siteId: x.id, on: true, from: '00:00', to: '24:00' })));
  const [services, setServices] = useState<CmsServiceKind[]>(['cctv', 'alarm']);
  const [signedRef, setSignedRef] = useState('');
  const [signatory, setSignatory] = useState('');
  const [signedOn, setSignedOn] = useState('');
  const [clientName, setClientName] = useState('');
  const [clientRef, setClientRef] = useState('');
  const name = (id: string) => r.siteNames.find((x) => x.id === id)?.name ?? id;
  const save = () =>
    act
      .run(
        () =>
          api.setCmsService(c.id, {
            sites: sites.filter((x) => x.on).map(({ siteId, from, to }) => ({ siteId, from, to })),
            services,
            signedRef,
            clientSignatory: signatory,
            signedOn,
          }),
        'CMS service scope recorded.',
      )
      .then((x) => x && setEditing(false));
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>CMS service</h3>
        <span className="muted small">Signed scope, contacts verified by CMS, CMS acceptance, then the client&apos;s acceptance</span>
      </div>
      <div className="panel-body" style={{ display: 'grid', gap: 8 }}>
        <ErrorNotice error={act.error} />
        {!c.siteIds.length && <p className="muted small">Add the contract&apos;s sites first.</p>}
        {svc ? (
          <>
            <div className="small">
              Scope v{svc.version}: {svc.services.map((x) => CMS_SERVICE_KINDS[x]).join(', ')}. Signed {dateLabel(svc.signedOn)} by{' '}
              {svc.clientSignatory}, ref {svc.signedRef}. Recorded by {svc.recordedBy}.
            </div>
            <div className="list">
              {svc.sites.map((x) => (
                <div key={x.siteId} className="small">
                  {name(x.siteId)}: watched {x.from} to {x.to} MYT
                </div>
              ))}
            </div>
            <div className="list">
              {svc.contacts.map((x, i) => (
                <div key={i} className="row small" style={{ justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                  <span>
                    {CONTACT_ROLE[x.role]}
                    {x.siteId ? ` (${name(x.siteId)})` : ''}: {x.name}
                  </span>
                  <Chip tone={x.verifiedAt ? 'ok' : 'warn'}>
                    {x.verifiedAt ? `Verified by ${x.verifiedBy}` : 'Not verified by CMS yet'}
                  </Chip>
                </div>
              ))}
            </div>
            <div className="small">
              Acceptance tests: {(svc.tests ?? []).length} of {svc.services.length * svc.sites.length} recorded by CMS
              {(svc.tests ?? []).some((t) => t.basis === 'operator_attested')
                ? ' (attendance and patrol tests are attested by the operator; Prima cannot see the JA app)'
                : ''}
              <br />
              CMS acceptance:{' '}
              {svc.operatorAcceptance
                ? `${svc.operatorAcceptance.by}, ${dateTimeLabel(svc.operatorAcceptance.at)}: ${svc.operatorAcceptance.note}`
                : 'not yet'}
              <br />
              Client acceptance:{' '}
              {svc.clientAcceptance
                ? `${svc.clientAcceptance.clientName}, ref ${svc.clientAcceptance.ref} (recorded by ${svc.clientAcceptance.recordedBy})`
                : 'not yet'}
            </div>
            {manager && svc.operatorAcceptance && !svc.clientAcceptance && (
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <Named label="Client name">
                  <input
                    className="input"
                    aria-label="Client name"
                    placeholder="Client's name"
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                  />
                </Named>
                <Named label="Acceptance reference">
                  <input
                    className="input"
                    aria-label="Acceptance reference"
                    placeholder="Reference of their written acceptance"
                    value={clientRef}
                    onChange={(e) => setClientRef(e.target.value)}
                  />
                </Named>
                <button
                  className="btn btn-sm"
                  disabled={act.busy}
                  onClick={() =>
                    act.run(
                      () => api.acceptCmsService(c.id, 'client', svc.version, { clientName, ref: clientRef }),
                      'Client acceptance recorded.',
                    )
                  }
                >
                  Record client acceptance
                </button>
              </div>
            )}
          </>
        ) : (
          <p className="muted small">No signed CMS service scope yet.</p>
        )}
        {manager && c.siteIds.length > 0 && !editing && (
          <div>
            <button className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>
              {svc ? 'Record a new signed scope (starts the checks again)' : 'Record the signed CMS scope'}
            </button>
          </div>
        )}
        {editing && (
          <div style={{ display: 'grid', gap: 6 }}>
            {sites.map((x, i) => (
              <div key={x.siteId} className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <label className="small">
                  <input
                    type="checkbox"
                    checked={x.on}
                    onChange={(e) => setSites(sites.map((y, j) => (j === i ? { ...y, on: e.target.checked } : y)))}
                  />{' '}
                  {name(x.siteId)}
                </label>
                <Named label={`From, ${name(x.siteId)}`}>
                  <input
                    className="input"
                    style={{ width: 80 }}
                    aria-label={`From, ${name(x.siteId)}`}
                    value={x.from}
                    onChange={(e) => setSites(sites.map((y, j) => (j === i ? { ...y, from: e.target.value } : y)))}
                  />
                </Named>
                <span className="small">to</span>
                <input
                  className="input"
                  style={{ width: 80 }}
                  aria-label={`To, ${name(x.siteId)}`}
                  value={x.to}
                  onChange={(e) => setSites(sites.map((y, j) => (j === i ? { ...y, to: e.target.value } : y)))}
                />
              </div>
            ))}
            <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
              {(Object.keys(CMS_SERVICE_KINDS) as CmsServiceKind[]).map((k) => (
                <label key={k} className="small">
                  <input
                    type="checkbox"
                    checked={services.includes(k)}
                    onChange={(e) => setServices(e.target.checked ? [...services, k] : services.filter((x) => x !== k))}
                  />{' '}
                  {CMS_SERVICE_KINDS[k]}
                </label>
              ))}
            </div>
            <Named label="Signed document reference">
              <input
                className="input"
                aria-label="Signed document reference"
                placeholder="Signed CMS service document reference"
                value={signedRef}
                onChange={(e) => setSignedRef(e.target.value)}
              />
            </Named>
            <Named label="Client signatory">
              <input
                className="input"
                aria-label="Client signatory"
                placeholder="Client signatory's name"
                value={signatory}
                onChange={(e) => setSignatory(e.target.value)}
              />
            </Named>
            <Named label="Signed on">
              <input className="input" type="date" aria-label="Signed on" value={signedOn} onChange={(e) => setSignedOn(e.target.value)} />
            </Named>
            <div className="row" style={{ gap: 6 }}>
              <button className="btn btn-sm" disabled={act.busy} onClick={save}>
                Save signed scope
              </button>
              <button className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>
                Close
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
