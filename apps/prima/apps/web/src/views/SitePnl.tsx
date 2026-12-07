import { Help } from '../help';
import { Named } from '../named';
import { useState } from 'react';
import { api, type SitePnl } from '../api';
import { Chip, ErrorNotice, Kpi, Loading, dateTimeLabel, useAction, useLoad } from '../ui';
import { Kpis } from '../kpis';
import { rmOr } from '../money';

const rm = rmOr('Unknown');

/**
 * Site profit and loss (Fauzan, 27 Nov 2026: "A proper pnl for site. To calculate om elaunce"). Each site's statement
 * for the month (income, direct costs, gross profit, group fees, net profit) and each Operations Manager's totals.
 * Finance records client deductions and site expenses; the FD or the CEO closes the month so the figures stop moving.
 * Prima monitors only; SQL Account is the book of record.
 */

const rmK = (n: number | null | undefined) => (n == null ? 'Unknown' : `RM${Math.round(n).toLocaleString('en-MY')}`);

function lastMonth() {
  const d = new Date(Date.now() + 8 * 3_600_000);
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
}

type Site = SitePnl['sites'][number];

export function SitePnlPanel() {
  const [month, setMonth] = useState(lastMonth());
  const { data, error } = useLoad(() => api.sitePnl(month), [month]);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section className="panel">
      <div className="panel-head" style={{ flexWrap: 'wrap', gap: 6 }}>
        <h3>Site profit and loss{data ? `, ${data.month}` : ''}</h3>
        <input
          className="input"
          type="month"
          style={{ width: 160 }}
          value={month}
          onChange={(e) => e.target.value && setMonth(e.target.value)}
          aria-label="Month"
        />
      </div>
      {error ? (
        <ErrorNotice error={error} />
      ) : !data ? (
        <Loading what="site profit and loss" />
      ) : (
        <>
          <Help className="notice" data-tone="info">
            {data.basis}. Guard pay is what the JA Group app paid where it has sent the month, otherwise worked from basic pay and the hours
            clocked. A site is complete only when nothing is missing and the month is invoiced. {data.allowance.note}
          </Help>
          {!data.installed && (
            <p className="notice" data-tone="warn">
              Recording client deductions and site expenses, and closing a month, are not switched on yet. Ask IT.
            </p>
          )}
          <Model4bHold d={data} />
          <MonthApproval d={data} />
          <Kpis>
            <Kpi label="Sites" value={data.totals.sites} tone="neutral" note={`${data.totals.complete} complete`} />
            <Kpi label="Sites at a loss" value={data.totals.lossSites} tone={data.totals.lossSites ? 'crit' : 'ok'} />
            <Kpi label="Income" value={rmK(data.totals.income)} tone={data.totals.income == null ? 'unknown' : 'neutral'} />
            <Kpi
              label="Net profit"
              value={rmK(data.totals.netProfit)}
              tone={data.totals.netProfit == null ? 'unknown' : data.totals.netProfit < 0 ? 'crit' : 'ok'}
            />
          </Kpis>

          <h4>Operations Managers</h4>
          {data.oms.length === 0 ? (
            <p className="muted small">No Operations Manager covers these sites yet.</p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="table" data-no-translate>
                <thead>
                  <tr>
                    <th>Operations Manager</th>
                    <th style={{ textAlign: 'right' }}>Sites</th>
                    <th style={{ textAlign: 'right' }}>Income</th>
                    <th style={{ textAlign: 'right' }}>Net profit</th>
                    <th style={{ textAlign: 'right' }}>Firm so far</th>
                    <th>Month</th>
                    <th style={{ textAlign: 'right' }}>Team award (provisional)</th>
                  </tr>
                </thead>
                <tbody>
                  {data.oms.map((o) => (
                    <tr key={o.userId}>
                      <td>{o.name}</td>
                      <td style={{ textAlign: 'right' }}>
                        {o.sites}
                        <div className="muted small">
                          {o.complete} complete{o.lossSites ? `, ${o.lossSites} at a loss` : ''}
                          {o.shared ? `, ${o.shared} shared with another OM` : ''}
                        </div>
                      </td>
                      <td style={{ textAlign: 'right' }}>{rmK(o.income)}</td>
                      <td style={{ textAlign: 'right' }}>
                        {rmK(o.netProfit)}
                        {o.marginPct != null && <span className="muted small"> ({o.marginPct}%)</span>}
                      </td>
                      <td style={{ textAlign: 'right' }}>{rmK(o.firm.netProfit)}</td>
                      <td>{o.ready ? <Chip tone="ok">Closed, complete</Chip> : <Chip tone="unknown">Not final</Chip>}</td>
                      <td style={{ textAlign: 'right' }}>
                        {rm(o.award)}
                        <div className="muted small">held until checks pass</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <h4>Sites</h4>
          <div style={{ overflowX: 'auto' }}>
            <table className="table" data-no-translate>
              <thead>
                <tr>
                  <th>Site</th>
                  <th>Company</th>
                  <th style={{ textAlign: 'right' }}>Income</th>
                  <th style={{ textAlign: 'right' }}>Gross profit</th>
                  <th style={{ textAlign: 'right' }}>Net profit</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {data.sites.map((s) => (
                  <SiteRow
                    key={s.siteId}
                    s={s}
                    d={data}
                    open={open === s.siteId}
                    onOpen={() => setOpen(open === s.siteId ? null : s.siteId)}
                  />
                ))}
              </tbody>
            </table>
          </div>
          <ProfitLevers d={data} />
          <OverheadRates d={data} />
          <CloseMonth d={data} />
        </>
      )}
    </section>
  );
}

/**
 * The profit-lever board (Fauzan, 28 Nov 2026 review: these move more profit than the award): hours clocked over what
 * the contract pays for, overtime, contracts ending soon, client overdue days and guards who left, per OM and per site,
 * and each company's guard turnover over 12 months.
 */
function ProfitLevers({ d }: { d: SitePnl }) {
  const L = d.levers;
  if (!L.sites.length) return null;
  const top = L.sites
    .filter((x) => (x.unbilledRm ?? 0) > 0 || x.renewalDue || (x.overdueDays ?? 0) > 30 || (x.leftThisMonth ?? 0) > 0)
    .slice(0, 15);
  return (
    <>
      <h4>Profit levers</h4>
      <Help className="muted small">
        These move profit more than the award: hours clocked over what the contract pays for (priced at the site's guard cost per hour),
        overtime, contracts ending within {L.renewalWindowDays ?? 180} days (reprice with a wage-rise clause), client overdue days and
        guards who left.
      </Help>
      {L.oms.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table className="table" data-no-translate>
            <thead>
              <tr>
                <th>Operations Manager</th>
                <th style={{ textAlign: 'right' }}>Unbilled hours cost</th>
                <th style={{ textAlign: 'right' }}>Overtime hours</th>
                <th style={{ textAlign: 'right' }}>Renewals due</th>
                <th style={{ textAlign: 'right' }}>Guards left</th>
                <th style={{ textAlign: 'right' }}>Cost of leavers</th>
                <th>Main causes</th>
              </tr>
            </thead>
            <tbody>
              {L.oms.map((o) => (
                <tr key={o.userId}>
                  <td>{o.name}</td>
                  <td style={{ textAlign: 'right' }}>{rm(o.unbilledRm)}</td>
                  <td style={{ textAlign: 'right' }}>{o.overtimeHours}</td>
                  <td style={{ textAlign: 'right' }}>{o.renewalsDue}</td>
                  <td style={{ textAlign: 'right' }}>{o.leftThisMonth}</td>
                  <td style={{ textAlign: 'right' }}>{o.leaverCost ? rm(o.leaverCost) : ''}</td>
                  <td className="small">{(o.leaverCauses ?? []).map((c) => `${c.cause} ${c.count}`).join(', ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {top.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table className="table" data-no-translate>
            <thead>
              <tr>
                <th>Site</th>
                <th style={{ textAlign: 'right' }}>Unbilled hours</th>
                <th style={{ textAlign: 'right' }}>Cost</th>
                <th>Contract ends</th>
                <th style={{ textAlign: 'right' }}>Client overdue</th>
              </tr>
            </thead>
            <tbody>
              {top.map((x) => (
                <tr key={x.siteId}>
                  <td>{x.siteName}</td>
                  <td style={{ textAlign: 'right' }}>{x.unbilledHours ?? 'Unknown'}</td>
                  <td style={{ textAlign: 'right' }}>{x.unbilledRm == null ? 'Unknown' : rm(x.unbilledRm)}</td>
                  <td>{x.renewalDue ? `${x.renewalDue}${x.renewalOpen ? ' (renewal open)' : ' (no renewal yet)'}` : ''}</td>
                  <td style={{ textAlign: 'right' }}>{x.overdueDays == null ? '' : `${x.overdueDays} days`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <h5>Guards leaving, last 12 months</h5>
      <div style={{ overflowX: 'auto' }}>
        <table className="table" data-no-translate data-testid="leaver-cost">
          <thead>
            <tr>
              <th>Company</th>
              <th style={{ textAlign: 'right' }}>Turnover</th>
              <th style={{ textAlign: 'right' }}>Left</th>
              <th style={{ textAlign: 'right' }}>Cost per leaver</th>
              <th style={{ textAlign: 'right' }}>Total</th>
              <th>Main causes</th>
            </tr>
          </thead>
          <tbody>
            {L.companies.map((c) => (
              <tr key={c.companyId}>
                <td>{c.name}</td>
                <td style={{ textAlign: 'right' }}>{c.turnoverPct == null ? 'Unknown' : `${c.turnoverPct}%`}</td>
                <td style={{ textAlign: 'right' }}>{c.left12m}</td>
                <td style={{ textAlign: 'right' }}>{c.costPerLeaver == null ? '' : rm(c.costPerLeaver)}</td>
                <td style={{ textAlign: 'right' }}>{c.leaverCost12m ? rm(c.leaverCost12m) : ''}</td>
                <td className="small">{(c.causes12m ?? []).map((x) => `${x.cause} ${x.count}`).join(', ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {L.leaverCostNote && <p className="muted small">{L.leaverCostNote}</p>}
    </>
  );
}

function SiteRow({ s, d, open, onOpen }: { s: Site; d: SitePnl; open: boolean; onOpen: () => void }) {
  const company = d.companies.find((c) => c.companyId === s.companyId);
  return (
    <>
      <tr onClick={onOpen} style={{ cursor: 'pointer' }}>
        <td>{s.siteName}</td>
        <td>{s.companyName}</td>
        <td style={{ textAlign: 'right' }}>{rmK(s.income.total)}</td>
        <td style={{ textAlign: 'right' }}>{rmK(s.grossProfit)}</td>
        <td style={{ textAlign: 'right' }}>
          {rmK(s.netProfit)}
          {s.marginPct != null && <span className="muted small"> ({s.marginPct}%)</span>}
        </td>
        <td>
          {s.closed ? <Chip tone="neutral">Closed</Chip> : null}{' '}
          {!s.complete ? (
            <Chip tone="unknown">Incomplete</Chip>
          ) : s.netProfit != null && s.netProfit < 0 ? (
            <Chip tone="crit">Loss</Chip>
          ) : (
            <Chip tone="ok">Complete</Chip>
          )}
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={6}>
            <Statement s={s} />
            <TeamAward t={d.team.find((x) => x.siteId === s.siteId)} />
            <TeamChecks t={d.team.find((x) => x.siteId === s.siteId)} d={d} />
            {company?.canEnter && <EntryForm s={s} d={d} />}
          </td>
        </tr>
      )}
    </>
  );
}

function Lines({
  title,
  lines,
  total,
  totalLabel,
}: {
  title: string;
  lines: { label: string; amount: number | null; note?: string }[];
  total: number | null;
  totalLabel: string;
}) {
  return (
    <>
      <tr>
        <th colSpan={2} style={{ textAlign: 'left' }}>
          {title}
        </th>
      </tr>
      {lines.map((l) => (
        <tr key={l.label}>
          <td>
            {l.label}
            {l.note && <span className="muted small"> ({l.note})</span>}
          </td>
          <td style={{ textAlign: 'right' }}>{rm(l.amount)}</td>
        </tr>
      ))}
      <tr>
        <td>
          <strong>{totalLabel}</strong>
        </td>
        <td style={{ textAlign: 'right' }}>
          <strong>{rm(total)}</strong>
        </td>
      </tr>
    </>
  );
}

function Statement({ s }: { s: Site }) {
  return (
    <div className="small">
      <table className="table" style={{ maxWidth: 560 }} data-no-translate>
        <tbody>
          <Lines title="Income" lines={s.income.lines} total={s.income.total} totalLabel="Net income" />
          <Lines title="Direct costs" lines={s.directCosts.lines} total={s.directCosts.total} totalLabel="Total direct costs" />
          <tr>
            <td>
              <strong>Gross profit</strong>
            </td>
            <td style={{ textAlign: 'right' }}>
              <strong>{rm(s.grossProfit)}</strong>
            </td>
          </tr>
          {s.overhead.lines.length > 0 && (
            <Lines title="Site overhead" lines={s.overhead.lines} total={s.overhead.total} totalLabel="Total site overhead" />
          )}
          <tr>
            <td>
              <strong>Net site profit (before team award)</strong>
            </td>
            <td style={{ textAlign: 'right' }}>
              <strong>
                {rm(s.netProfit)}
                {s.marginPct != null ? ` (${s.marginPct}%)` : ''}
              </strong>
            </td>
          </tr>
        </tbody>
      </table>
      <div className="muted">
        {s.guards} guards, {s.clockedHours} hours clocked against {s.contractedHours} hours billed.
        {s.closed && ` Closed by ${s.closed.by}, ${dateTimeLabel(s.closed.at)}: ${s.closed.reason}`}
      </div>
      {s.missing.map((x) => (
        <div key={x}>• Missing: {x}</div>
      ))}
      {s.entries.length > 0 && (
        <>
          <h5>Recorded by Finance</h5>
          {s.entries.map((e) => (
            <div key={e.id} className={e.reversed || e.reverses ? 'muted' : undefined}>
              {e.reverses ? 'Reversal of ' : ''}
              {e.label} {rm(e.amount)}, {e.ref}: {e.reason} ({e.by}, {dateTimeLabel(e.at)}){e.reversed ? ', reversed' : ''}
            </div>
          ))}
        </>
      )}
    </div>
  );
}

type Team = SitePnl['team'][number];

/** Model 4B team award for the site: the gates, the rate, and each role's share. Provisional and held. */
function TeamAward({ t }: { t: Team | undefined }) {
  if (!t) return null;
  const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;
  return (
    <div className="small" style={{ marginTop: 8 }}>
      <h5>Team award (Model 4B)</h5>
      {t.scopeNote ? (
        <div className="muted">{t.scopeNote}</div>
      ) : t.pool.pool <= 0 ? (
        <div>
          No award this month{t.pool.grossPct != null ? ` (gross margin ${t.pool.grossPct}%, net margin ${t.pool.netPct}%)` : ''}.
          {t.pool.refused.map((r) => (
            <div key={r}>• {r}</div>
          ))}
        </div>
      ) : (
        <>
          <div>
            Gross margin {t.pool.grossPct}%, net margin {t.pool.netPct}%: rate {pct(t.pool.rate)}
            {t.pool.candidateRate !== t.pool.rate ? ` (lowered from ${pct(t.pool.candidateRate)} to keep the company over the floor)` : ''}.
            Pool {rm(t.pool.pool)}, employer cost reserve {rm(t.pool.employerCost)}, company keeps {rm(t.pool.retained)} (
            {t.pool.retainedPct}%).
          </div>
          {t.allocation.allocations.map((a) => (
            <div key={a.role}>
              {a.label} {pct(a.share)}: {rm(a.amount)}
              {a.vacant
                ? ' (no one verified in this role, stays with the company)'
                : `: ${a.people.map((x) => `${x.name} ${rm(x.amount)}`).join(', ')}`}
            </div>
          ))}
          <div className="muted">{t.creditNote}.</div>
          <div className="muted">
            {t.teamAsAt === 'close'
              ? 'Team, sector and branch agreement as frozen when Finance closed the month.'
              : 'Team worked live for the month (frozen when Finance closes it).'}
          </div>
          {t.status === 'ready' && <Chip tone="ok">Ready: all checks passed (Prima does not pay it)</Chip>}
          {t.held.map((h) => (
            <div key={h}>• Held: {h}</div>
          ))}
          {t.notes.map((h) => (
            <div key={h} className="muted">
              • {h}
            </div>
          ))}
        </>
      )}
    </div>
  );
}

/** The checks before an award is released: who brought in the client, the site KPI, and the invoice fully paid. */
function TeamChecks({ t, d }: { t: Team | undefined; d: SitePnl }) {
  const act = useAction();
  const [reason, setReason] = useState('');
  // Start from the credit in force, so saving a change never silently drops an originator already recorded.
  // With no credit yet, start from Prima's suggestion (the owner of the client's won sales lead).
  const [origin, setOrigin] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      t?.credit?.originators.length
        ? t.credit.originators.map((o) => [o.id, String(o.weight)])
        : (t?.creditSuggestion?.originators ?? []).map((o) => [o.id, '1']),
    ),
  );
  const people = [
    ...new Map(
      [
        ...(t?.choices ?? []),
        ...(t?.credit?.originators ?? []).map((o) => ({ id: o.id, name: o.name })),
        ...(t?.creditSuggestion?.originators ?? []),
      ].map((c) => [c.id, c]),
    ).values(),
  ];
  const [parts, setParts] = useState<Record<string, string>>({});
  const [patrolRef, setPatrolRef] = useState('');
  // Set duty weights (Fauzan, 27 Nov 2026: "set weight"): start from the weights in force (defaults: OMs 1 each,
  // supervisors and patrol officers their hours). A role left all empty keeps the default.
  const [weights, setWeights] = useState<Record<string, string>>(() =>
    t?.setWeights
      ? Object.fromEntries(
          (t?.team ?? [])
            .filter((x) => t?.setWeights?.roles.includes(x.role) && x.weight > 0)
            .map((x) => [`${x.role}:${x.id}`, String(x.weight)]),
        )
      : {},
  );
  const [weightsFrom, setWeightsFrom] = useState(t?.setWeights?.from ?? d.month);
  const [receipt, setReceipt] = useState('');
  if (!t || !t.inScope) return null;
  const show = d.canMarkTeam || d.canMarkCollection;
  return (
    <div className="small" style={{ marginTop: 8 }}>
      <div>
        Marketing credit:{' '}
        {t.credit
          ? `${t.credit.originators.map((o) => `${o.name} (${o.weight})`).join(', ') || 'cleared'} from ${t.credit.from}, ${t.credit.months} months`
          : 'none recorded'}
        . KPI: {t.kpi ? `${t.kpi.score}/100 (${t.kpi.by})` : 'not scored'}. Invoice:{' '}
        {t.collection?.auto
          ? t.collection.auto.state === 'paid'
            ? `fully paid (${t.collection.receiptRef}, from Finance money in)`
            : t.collection.auto.state === 'part'
              ? `part paid, ${rm(t.collection.auto.received)} of ${rm(t.collection.auto.invoiced)} (${t.collection.receiptRef})`
              : `not paid yet (${t.collection.receiptRef})`
          : t.collection
            ? t.collection.paid
              ? `fully paid, ${t.collection.receiptRef} (recorded by ${t.collection.by})`
              : 'not fully paid'
            : 'not recorded as paid'}
        .
        {t.marksFrozen && (
          <div className="muted">The month is closed: its marketing credit, KPI and weights are frozen. Only the CEO can reopen it.</div>
        )}
      </div>
      <CostChecks t={t} d={d} />
      <SpotCheck t={t} d={d} />
      {show && (
        <div className="panel" style={{ margin: '8px 0' }}>
          <label className="field">
            <span>Why (for any check below)</span>
            <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <ErrorNotice error={act.error} />
          {d.canMarkTeam && !t.marksFrozen && (
            <>
              <h5>Who brought in the client (weights)</h5>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                {people.map((c) => (
                  <label key={c.id} className="small">
                    {c.name}{' '}
                    <input
                      className="input"
                      style={{ width: 70 }}
                      inputMode="decimal"
                      placeholder="0"
                      value={origin[c.id] ?? ''}
                      onChange={(e) => setOrigin((x) => ({ ...x, [c.id]: e.target.value }))}
                    />
                  </label>
                ))}
              </div>
              <div className="muted small">
                {t.creditSuggestion ? `${t.creditSuggestion.note}. ` : ''}The credit runs {t.sector === 'government' ? 3 : 12} service
                months from the site's first contract{t.creditSuggestion?.startMonth ? ` (${t.creditSuggestion.startMonth})` : ''}; it is
                not typed.
              </div>
              {t.creditSuggestion?.marketingDept ? (
                <button
                  className="btn"
                  disabled={act.busy || reason.trim().length < 10}
                  onClick={() =>
                    act.run(
                      () => api.recordSiteTeamMark({ siteId: t.siteId, kind: 'credit', month: d.month, reason, marketingDept: true }),
                      'Marketing department credit saved.',
                    )
                  }
                >
                  Give the credit to the Marketing department
                </button>
              ) : null}
              <button
                className="btn"
                disabled={act.busy || reason.trim().length < 10}
                onClick={() =>
                  act.run(
                    () =>
                      api.recordSiteTeamMark({
                        siteId: t.siteId,
                        kind: 'credit',
                        month: d.month,
                        reason,
                        originators: Object.entries(origin)
                          .filter(([, w]) => Number(w) > 0)
                          .map(([id, w]) => ({ id, weight: Number(w) })),
                      }),
                    'Marketing credit saved.',
                  )
                }
              >
                Save marketing credit
              </button>
              <h5>Duty weights (from a month until changed)</h5>
              <Help className="muted small">
                Default: OMs share by the days each covered the site, supervisors and patrol officers by hours at the site. Fill a role to
                set its weights; anyone left empty in a filled role gets no share. Leave every box empty and save to go back to the
                defaults.
              </Help>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                {(t.team ?? []).map((x) => (
                  <label key={`${x.role}:${x.id}`} className="small">
                    {x.name} ({x.role === 'om' ? 'OM' : x.role === 'supervisor' ? 'supervisor' : 'patrol'}, now {x.weight}){' '}
                    <input
                      className="input"
                      style={{ width: 70 }}
                      inputMode="decimal"
                      placeholder="–"
                      aria-label={`Weight for ${x.name}`}
                      value={weights[`${x.role}:${x.id}`] ?? ''}
                      onChange={(e) => setWeights((w) => ({ ...w, [`${x.role}:${x.id}`]: e.target.value }))}
                    />
                  </label>
                ))}
                <label className="small">
                  From{' '}
                  <input
                    className="input"
                    type="month"
                    style={{ width: 150 }}
                    value={weightsFrom}
                    onChange={(e) => setWeightsFrom(e.target.value)}
                  />
                </label>
              </div>
              <button
                className="btn"
                disabled={act.busy || reason.trim().length < 10}
                onClick={() =>
                  act.run(
                    () =>
                      api.recordSiteTeamMark({
                        siteId: t.siteId,
                        kind: 'weights',
                        month: weightsFrom,
                        reason,
                        people: Object.entries(weights)
                          .filter(([, w]) => Number(w) > 0)
                          .map(([k, w]) => ({
                            role: k.split(':')[0] as 'om' | 'supervisor' | 'patrol',
                            id: k.slice(k.indexOf(':') + 1),
                            weight: Number(w),
                          })),
                      }),
                    'Duty weights saved.',
                  )
                }
              >
                Save duty weights
              </button>
              <h5>Site KPI for {d.month} (% achieved)</h5>
              <Help className="muted small">
                Prima proposes each part from its own records (shown in the box). Leave a box empty to accept the proposal, or type to
                change it. Patrols are in the JA Group app, so enter that part with the JA patrol report reference.
              </Help>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                {d.kpiParts.map((k) => {
                  const p = t.kpiProposal;
                  const v = p && !p.missing.includes(k.key) && k.key in p.parts ? p.parts[k.key] : undefined;
                  const hint = v === undefined ? 'enter %' : v === null ? 'not due' : `${Math.round(v * 1000) / 10}`;
                  return (
                    <label key={k.key} className="small" title={p?.notes[k.key] ?? ''}>
                      {k.label} ({k.weight}){' '}
                      <input
                        className="input"
                        style={{ width: 80 }}
                        inputMode="decimal"
                        placeholder={hint}
                        value={parts[k.key] ?? ''}
                        onChange={(e) => setParts((x) => ({ ...x, [k.key]: e.target.value }))}
                      />
                      {p?.notes[k.key] && <span className="muted"> {p.notes[k.key]}</span>}
                    </label>
                  );
                })}
              </div>
              <label className="small">
                JA patrol report reference{' '}
                <input
                  className="input"
                  style={{ width: 160 }}
                  value={patrolRef}
                  onChange={(e) => setPatrolRef(e.target.value)}
                  placeholder="e.g. PTL-2026-10"
                />
              </label>
              <button
                className="btn"
                disabled={act.busy || reason.trim().length < 10 || patrolRef.trim().length < 3}
                onClick={() =>
                  act.run(
                    () =>
                      api.recordSiteTeamMark({
                        siteId: t.siteId,
                        kind: 'kpi',
                        month: d.month,
                        reason,
                        patrolRef,
                        // Only the parts typed are sent; the rest take Prima's proposal.
                        parts: Object.fromEntries(
                          d.kpiParts.filter((k) => (parts[k.key] ?? '').trim() !== '').map((k) => [k.key, Number(parts[k.key])]),
                        ),
                      }),
                    'KPI saved.',
                  )
                }
              >
                Save KPI
              </button>
            </>
          )}
          {d.canMarkCollection && !t.collection?.auto && (
            <>
              <h5>Invoice for {d.month} fully paid (only when Finance has no SQL Account invoice recorded for it)</h5>
              <Named label="Receipt reference">
                <input
                  className="input"
                  style={{ width: 200 }}
                  placeholder="SQL Account receipt ref."
                  value={receipt}
                  onChange={(e) => setReceipt(e.target.value)}
                  aria-label="Receipt reference"
                />
              </Named>{' '}
              <button
                className="btn"
                disabled={act.busy || reason.trim().length < 10 || receipt.trim().length < 2}
                onClick={() =>
                  act.run(
                    () =>
                      api.recordSiteTeamMark({
                        siteId: t.siteId,
                        kind: 'collection',
                        month: d.month,
                        reason,
                        paid: true,
                        receiptRef: receipt,
                      }),
                    'Recorded as paid.',
                  )
                }
              >
                Record fully paid
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function EntryForm({ s, d }: { s: Site; d: SitePnl }) {
  const act = useAction();
  const [kind, setKind] = useState(d.entryKinds[0].kind);
  const [amount, setAmount] = useState('');
  const [ref, setRef] = useState('');
  const [po, setPo] = useState('');
  const [reason, setReason] = useState('');
  const reversible = s.entries.filter((e) => !e.reversed && !e.reverses);
  // Site purchases go through Procurement: the purchase order number is needed (cost-bloating control 4).
  const needsPo = ['repairs', 'supplies', 'equipment', 'other'].includes(kind);
  return (
    <div className="panel" style={{ margin: '8px 0' }}>
      <h5>Record a client deduction or a site expense</h5>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <Named label="What for">
          <select className="input" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} aria-label="What for">
            {d.entryKinds.map((k) => (
              <option key={k.kind} value={k.kind}>
                {k.label}
              </option>
            ))}
          </select>
        </Named>
        <Named label="Amount">
          <input
            className="input"
            style={{ width: 130 }}
            inputMode="decimal"
            placeholder="RM"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            aria-label="Amount"
          />
        </Named>
        <Named label="SQL Account reference">
          <input
            className="input"
            style={{ width: 180 }}
            placeholder="SQL Account ref."
            value={ref}
            onChange={(e) => setRef(e.target.value)}
            aria-label="SQL Account reference"
          />
        </Named>
        {needsPo && (
          <Named label="Purchase order number">
            <input
              className="input"
              style={{ width: 180 }}
              placeholder="Purchase order no."
              value={po}
              onChange={(e) => setPo(e.target.value)}
              aria-label="Purchase order number"
            />
          </Named>
        )}
      </div>
      {needsPo && (
        <div className="muted small">
          Site purchases need the Procurement purchase order with goods received. Over RM2,000, the cost is spread over 12 months.
        </div>
      )}
      <label className="field">
        <span>Why</span>
        <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <ErrorNotice error={act.error} />
      <button
        className="btn btn-primary"
        disabled={
          act.busy || reason.trim().length < 10 || ref.trim().length < 2 || !(Number(amount) > 0) || (needsPo && po.trim().length < 2)
        }
        onClick={async () => {
          const r = await act.run(
            () =>
              api.addSitePnlEntry({
                siteId: s.siteId,
                month: d.month,
                kind,
                amount: Number(amount),
                ref,
                reason,
                ...(needsPo ? { poRef: po } : {}),
              }),
            'Recorded.',
          );
          if (r) {
            setAmount('');
            setRef('');
            setPo('');
            setReason('');
          }
        }}
      >
        Record
      </button>
      {reversible.length > 0 && (
        <div style={{ marginTop: 8 }}>
          {reversible.map((e) => (
            <button
              key={e.id}
              className="btn"
              style={{ marginRight: 6 }}
              disabled={act.busy || reason.trim().length < 10 || ref.trim().length < 2}
              title="Give the reason and reference above first"
              onClick={() =>
                act.run(
                  () =>
                    api.addSitePnlEntry({ siteId: s.siteId, month: d.month, kind: e.kind, amount: e.amount, ref, reason, reverses: e.id }),
                  'Reversed.',
                )
              }
            >
              Reverse {e.label} {rm(e.amount)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** The FD's site overhead rates (HQ administration, bad debt provision, financing), percent of income, set per quarter. */
function OverheadRates({ d }: { d: SitePnl }) {
  const act = useAction();
  const [hq, setHq] = useState('');
  const [bad, setBad] = useState('');
  const [fin, setFin] = useState('');
  const [reason, setReason] = useState('');
  const r = d.overheadRates;
  const show = (x: { hqAdminPct: number | null; badDebtPct: number | null; financingPct: number | null }) =>
    `HQ administration ${x.hqAdminPct ?? 'not set'}${x.hqAdminPct == null ? '' : '%'}, bad debt provision ${x.badDebtPct ?? 'not set'}${x.badDebtPct == null ? '' : '%'}, financing ${x.financingPct ?? 'not set'}${x.financingPct == null ? '' : '%'}`;
  return (
    <div className="panel" style={{ margin: 12 }}>
      <h4>Site overhead rates (percent of a site's income before SST)</h4>
      <p className="small">
        {r.inForce
          ? `In force for ${d.month}: ${show(r.inForce.rates)} (from ${r.inForce.from}, set by ${r.inForce.by}).`
          : `No rates for ${d.month}: every site stays incomplete until the FD sets them.`}
        {r.later.map((x) => ` From ${x.from}: ${show(x.rates)}.`).join('')}
      </p>
      {r.canSet && (
        <>
          <Help className="muted small">
            A quarter's rates are locked once it starts, so a change runs from the next quarter (or from this one if none was set yet). OM
            pay, supervisor and patrol pay and OM fuel are worked out by Prima itself.
          </Help>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <label className="small">
              HQ administration %{' '}
              <input className="input" style={{ width: 70 }} inputMode="decimal" value={hq} onChange={(e) => setHq(e.target.value)} />
            </label>
            <label className="small">
              Bad debt provision %{' '}
              <input className="input" style={{ width: 70 }} inputMode="decimal" value={bad} onChange={(e) => setBad(e.target.value)} />
            </label>
            <label className="small">
              Financing %{' '}
              <input className="input" style={{ width: 70 }} inputMode="decimal" value={fin} onChange={(e) => setFin(e.target.value)} />
            </label>
          </div>
          <label className="field">
            <span>Where the rates come from</span>
            <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <ErrorNotice error={act.error} />
          <button
            className="btn"
            disabled={act.busy || reason.trim().length < 10 || [hq, bad, fin].every((x) => x.trim() === '')}
            onClick={() =>
              act.run(
                () =>
                  api.setSiteOverheadRates({
                    rates: {
                      hqAdminPct: hq.trim() === '' ? null : Number(hq),
                      badDebtPct: bad.trim() === '' ? null : Number(bad),
                      financingPct: fin.trim() === '' ? null : Number(fin),
                    },
                    reason,
                  }),
                'Overhead rates saved.',
              )
            }
          >
            Save rates
          </button>
        </>
      )}
    </div>
  );
}

/**
 * The Model 4B hold (register of 28 Nov 2026): no award is released while it is on. ACT records its verification of
 * the controls; the CEO lifts the hold with the written authorisation; the CEO, ACT, the FD or the COO can put it back.
 */
function Model4bHold({ d }: { d: SitePnl }) {
  const act = useAction();
  const [ref, setRef] = useState('');
  const [reason, setReason] = useState('');
  const h = d.model4bHold;
  const step = h.can.verify ? 'act_verified' : h.can.lift ? 'lift' : h.can.impose ? 'impose' : null;
  const label = step === 'act_verified' ? 'Record ACT verification' : step === 'lift' ? 'Lift the hold' : 'Put the hold back on';
  return (
    <div className="notice" data-tone={h.on ? 'warn' : 'ok'} data-testid="model-4b-hold">
      <strong>{h.on ? 'Model 4B is on hold' : 'Model 4B hold lifted'}</strong>
      <div className="small">
        {h.on
          ? `No team award is released until ACT has verified the controls and the CEO lifts the hold (directive of 28 Nov 2026). ${h.verified ? `ACT verified on ${dateTimeLabel(h.verified.at)} (${h.verified.ref}, ${h.verified.by}); waiting for the CEO.` : 'ACT has not recorded its verification yet.'}`
          : `Lifted by ${h.lifted?.by} on ${h.lifted ? dateTimeLabel(h.lifted.at) : ''}, written authorisation ${h.lifted?.ref}, after ACT verification ${h.verified?.ref}.`}
      </div>
      {step && (
        <div className="form" style={{ marginTop: 8 }}>
          {step !== 'impose' && (
            <label className="field">
              <span>{step === 'act_verified' ? 'ACT test report reference' : 'Written authorisation reference'}</span>
              <input className="input" value={ref} onChange={(e) => setRef(e.target.value)} />
            </label>
          )}
          <label className="field">
            <span>Why (at least 20 characters)</span>
            <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <ErrorNotice error={act.error} />
          <button
            className="btn btn-sm"
            disabled={act.busy || reason.trim().length < 20 || (step !== 'impose' && ref.trim().length < 3)}
            onClick={() =>
              act.run(() => api.model4bHoldAct({ step, ref, reason }), 'Saved.').then((ok) => ok && (setRef(''), setReason('')))
            }
          >
            {label}
          </button>
        </div>
      )}
    </div>
  );
}

/** The CEO approves each month's team awards before any is paid (Fauzan, 2 Dec 2026). */
function MonthApproval({ d }: { d: SitePnl }) {
  const act = useAction();
  const [reason, setReason] = useState('');
  const m = d.monthApproval;
  if (!m) return null;
  return (
    <div className="notice" data-tone={m.ok ? 'ok' : 'warn'} data-testid="team-award-month-approval">
      <strong>{m.ok ? `Team awards for ${m.month} approved by the CEO` : `Team awards for ${m.month} wait for the CEO's approval`}</strong>
      <div className="small">
        {m.ok
          ? `Approved by ${m.by} on ${m.at ? dateTimeLabel(m.at) : ''}: ${m.reason}. Each award still needs its own checks.`
          : 'No award of this month is paid until the CEO approves the month. Approving pays nobody by itself.'}
      </div>
      {!m.ok && m.canApprove && (
        <div className="form" style={{ marginTop: 8 }}>
          <label className="field">
            <span>Why (at least 10 characters)</span>
            <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <ErrorNotice error={act.error} />
          <button
            className="btn btn-sm"
            disabled={act.busy || reason.trim().length < 10}
            onClick={() =>
              act.run(() => api.model4bMonthApprove({ month: m.month, reason }), 'Approved.').then((ok) => ok && setReason(''))
            }
          >
            Approve this month's awards
          </button>
        </div>
      )}
    </div>
  );
}

function CloseMonth({ d }: { d: SitePnl }) {
  const act = useAction();
  const [companyId, setCompanyId] = useState('');
  const [reason, setReason] = useState('');
  const [checked, setChecked] = useState(false);
  if (!d.canClose && !d.canReopen) return null;
  const c = d.companies.find((x) => x.companyId === companyId);
  return (
    <div className="panel" style={{ margin: 12 }}>
      <h4>Close the month (the FD or the CEO)</h4>
      <p className="muted small">Closing freezes every site's figures for the company and month; only the CEO can reopen, with a reason.</p>
      <select className="input" value={companyId} onChange={(e) => setCompanyId(e.target.value)} aria-label="Company">
        <option value="">Choose a company</option>
        {d.companies.map((x) => (
          <option key={x.companyId} value={x.companyId}>
            {x.name}
            {x.closed ? ' (closed)' : ''}
          </option>
        ))}
      </select>
      <label className="field">
        <span>Why</span>
        <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      {c && c.outstanding.length > 0 && (
        <div className="notice" data-tone={c.closed ? 'info' : 'warn'} data-testid="close-outstanding">
          <strong>{c.closed ? 'Outstanding when the month was closed' : 'Still outstanding for this month'}</strong>
          <ul className="small">
            {c.outstanding.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
          {!c.closed && (
            <label className="small">
              <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} /> I checked each item; say in the
              reason why the month can close (at least 30 characters).
            </label>
          )}
        </div>
      )}
      <ErrorNotice error={act.error} />
      {c && !c.closed && d.canClose && (
        <button
          className="btn btn-primary"
          disabled={act.busy || (c.outstanding.length ? !checked || reason.trim().length < 30 : reason.trim().length < 10)}
          onClick={() =>
            act.run(
              () =>
                api.closeSitePnlMonth({ companyId, month: d.month, reason, ...(c.outstanding.length ? { outstandingChecked: true } : {}) }),
              'Month closed.',
            )
          }
        >
          Close {d.month}
        </button>
      )}
      {c?.closed && d.canReopen && (
        <button
          className="btn"
          disabled={act.busy || reason.trim().length < 10}
          onClick={() => act.run(() => api.closeSitePnlMonth({ companyId, month: d.month, reason, reopen: true }), 'Month reopened.')}
        >
          Reopen {d.month}
        </button>
      )}
    </div>
  );
}

/**
 * Cost checks frozen at the close (Fauzan, 28 Nov 2026: "Build all six"): the flags, their clearing by the COO or the
 * head of the side, and ACT's check of the site.
 */
/** Register G2: ACT's attendance spot check on a site picked at the close. */
function SpotCheck({ t, d }: { t: Team; d: SitePnl }) {
  const act = useAction();
  const [f, setF] = useState({ on: `${d.month}-15`, seen: '', expected: '', ref: '', reason: '' });
  if (!t.spotPicked && !t.spotCheck) return null;
  return (
    <div className="panel" style={{ margin: '8px 0' }} data-testid="spot-check">
      <h5>Attendance spot check (ACT)</h5>
      {t.spotCheck ? (
        <p className="small">
          {t.spotCheck.on}: {t.spotCheck.seen} of {t.spotCheck.expected} rostered guards on site ({t.spotCheck.ref}, {t.spotCheck.by}).{' '}
          {t.spotCheck.seen < t.spotCheck.expected ? <Chip tone="crit">no award this month</Chip> : <Chip tone="ok">matched</Chip>}
        </p>
      ) : (
        <p className="small muted">Picked at random at the close. The award waits for ACT's check.</p>
      )}
      {d.canActCheck && !t.spotCheck && (
        <div className="form">
          <Named label="Day checked">
            <input
              className="input"
              type="date"
              value={f.on}
              onChange={(e) => setF({ ...f, on: e.target.value })}
              aria-label="Day checked"
            />
          </Named>
          <input
            className="input"
            style={{ width: 90 }}
            value={f.expected}
            onChange={(e) => setF({ ...f, expected: e.target.value })}
            placeholder="Rostered"
          />
          <input
            className="input"
            style={{ width: 90 }}
            value={f.seen}
            onChange={(e) => setF({ ...f, seen: e.target.value })}
            placeholder="Seen"
          />
          <input
            className="input"
            style={{ width: 140 }}
            value={f.ref}
            onChange={(e) => setF({ ...f, ref: e.target.value })}
            placeholder="Report ref"
          />
          <input className="input" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="What ACT saw" />
          <ErrorNotice error={act.error} />
          <button
            className="btn btn-sm"
            disabled={act.busy || f.reason.trim().length < 10 || f.ref.trim().length < 3}
            onClick={() =>
              act.run(
                () =>
                  api.recordSpotCheck({
                    siteId: t.siteId,
                    month: d.month,
                    on: f.on,
                    seen: Number(f.seen),
                    expected: Number(f.expected),
                    ref: f.ref,
                    reason: f.reason,
                  }),
                'Spot check recorded.',
              )
            }
          >
            Record the spot check
          </button>
        </div>
      )}
    </div>
  );
}

function CostChecks({ t, d }: { t: Team; d: SitePnl }) {
  const act = useAction();
  const [reason, setReason] = useState('');
  const [result, setResult] = useState<'clear' | 'bloated'>('clear');
  const [bloated, setBloated] = useState('');
  const flags = t.costFlags ?? [];
  const open = flags.filter((f) => !f.cleared);
  const canClear = d.canMarkTeam && open.length > 0;
  const canAct = d.canActCheck && t.actSampled != null;
  if (!flags.length && !t.actSampled && !t.actFinding) return null;
  return (
    <div className="panel" style={{ margin: '8px 0' }}>
      <h5>Cost checks</h5>
      {flags.length ? (
        <ul>
          {flags.map((f) => (
            <li key={f.key}>
              {f.text}
              {f.cleared ? (
                <span className="muted"> (cleared{t.costCleared ? ` by ${t.costCleared.by}: ${t.costCleared.reason}` : ''})</span>
              ) : (
                <strong> holds the award</strong>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <div className="muted">No cost flags this month.</div>
      )}
      {t.actSampled && (
        <div className="muted">
          ACT checks this site this month ({t.actSampled === 'flagged' ? 'it has cost flags' : 'picked at random'}).
        </div>
      )}
      {t.actFinding && (
        <div>
          ACT:{' '}
          {t.actFinding.result === 'clear'
            ? 'costs checked, nothing found'
            : `costs bloated by ${rm(t.actFinding.bloatedRm)}; recover ${t.actFinding.people.map((x) => `${x.name} ${rm(x.recover)}`).join(', ')} from later awards`}{' '}
          ({t.actFinding.by}: {t.actFinding.reason})
        </div>
      )}
      {(canClear || canAct) && (
        <>
          <label className="field">
            <span>{canAct ? 'What ACT checked and found' : 'What you looked into'}</span>
            <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <ErrorNotice error={act.error} />
          {canClear && (
            <button
              className="btn"
              disabled={act.busy || reason.trim().length < 10}
              onClick={() => act.run(() => api.clearSiteCostFlags({ siteId: t.siteId, month: d.month, reason }), 'Cost checks cleared.')}
            >
              Clear the cost checks
            </button>
          )}
          {canAct && (
            <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
              <Named label="ACT result">
                <select
                  className="input"
                  value={result}
                  onChange={(e) => setResult(e.target.value as 'clear' | 'bloated')}
                  aria-label="ACT result"
                >
                  <option value="clear">Clear</option>
                  <option value="bloated">Costs bloated</option>
                </select>
              </Named>
              {result === 'bloated' && (
                <Named label="Bloated amount">
                  <input
                    className="input"
                    style={{ width: 130 }}
                    inputMode="decimal"
                    placeholder="Bloated RM"
                    value={bloated}
                    onChange={(e) => setBloated(e.target.value)}
                    aria-label="Bloated amount"
                  />
                </Named>
              )}
              <button
                className="btn"
                disabled={act.busy || reason.trim().length < 10 || (result === 'bloated' && !(Number(bloated) > 0))}
                onClick={() =>
                  act.run(
                    () =>
                      api.recordActCostCheck({
                        siteId: t.siteId,
                        month: d.month,
                        result,
                        reason,
                        ...(result === 'bloated' ? { bloatedRm: Number(bloated) } : {}),
                      }),
                    'ACT check recorded.',
                  )
                }
              >
                Record ACT check
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
