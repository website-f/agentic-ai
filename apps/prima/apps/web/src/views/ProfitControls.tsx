import { Help } from '../help';
import { Named } from '../named';
import { useState } from 'react';
import type { ProofInput } from '@prima/core';
import { api, type ProfitControls } from '../api';
import { Chip, ErrorNotice, Kpi, Loading, useAction, useLoad } from '../ui';
import { ProofPicker } from './Proof';
import { Kpis } from '../kpis';
import { rmOr } from '../money';

const rm = rmOr('Unknown');

/**
 * Profit controls (Fauzan, 28 Nov 2026: study "Making Prima secure group profit"; builds 1 to 5 approved). Prima already
 * measured profit; this page makes a person act when it goes wrong: contracts below today's cost to reprice, renewals
 * priced from the check, sites below target 3 closed months running that need a fix-or-exit plan, extra hours only on
 * the client's signed order, and private invoices aged with their collection steps. Each line says who acts.
 */

const pct = (n: number | null | undefined) => (n == null ? 'Unknown' : `${n}%`);

function lastMonth() {
  const d = new Date(Date.now() + 8 * 3_600_000);
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
}

export function ProfitControlsPanel() {
  const [month, setMonth] = useState(lastMonth());
  const { data, error } = useLoad(() => api.profitControls(month), [month]);
  if (error) {
    // People outside Finance, the company and the Operations line simply do not see this panel.
    if (/profit controls/.test(error)) return null;
    return (
      <section className="panel">
        <ErrorNotice error={error} />
      </section>
    );
  }
  return (
    <section className="panel" data-testid="profit-controls">
      <div className="panel-head" style={{ flexWrap: 'wrap', gap: 6 }}>
        <h3>Profit controls{data ? `, ${data.month}` : ''}</h3>
        <input
          className="input"
          type="month"
          style={{ width: 160 }}
          value={month}
          onChange={(e) => e.target.value && setMonth(e.target.value)}
          aria-label="Month for extra hours"
        />
      </div>
      {!data ? <Loading what="profit controls" /> : <Body data={data} />}
    </section>
  );
}

function Body({ data }: { data: ProfitControls }) {
  const r = data.rule.value;
  return (
    <>
      <Help className="notice" data-tone="info">
        Contracts are checked against today's minimum wage and statutory cost every month (floor {r.contractFloorPct}% over the guards'
        cost). Renewals are priced from {r.renewalWindowDays} days before the end. A site under its net target for {r.fixExitMonths} closed
        months needs a fix-or-exit plan. Extra hours need the client's signed order first. Invoices are due {r.creditTermDays} days after
        the invoice date; the CEO decides at {r.stopServiceDays} days overdue.
      </Help>
      <Kpis>
        <Kpi
          label="Contracts to reprice"
          value={data.reprice.filter((x) => x.below).length}
          tone={data.reprice.some((x) => x.below) ? 'crit' : 'ok'}
        />
        <Kpi label="Renewals due" value={data.renewals.length} tone={data.renewals.some((x) => x.waitingCeo) ? 'warn' : 'neutral'} />
        <Kpi
          label="Sites needing a plan"
          value={data.plans.filter((x) => x.needsPlan).length}
          tone={data.plans.some((x) => x.needsPlan) ? 'crit' : 'ok'}
        />
        <Kpi
          label="Hours the client did not order"
          value={Math.round(data.extra.reduce((n, x) => n + x.unordered, 0))}
          tone={data.extra.some((x) => x.unordered > 0) ? 'crit' : 'ok'}
        />
        <Kpi label="Overdue invoices" value={rm(data.aged.reduce((n, x) => n + x.amount, 0))} tone={data.aged.length ? 'warn' : 'ok'} />
      </Kpis>
      <Reprice data={data} />
      <Renewals data={data} />
      <Plans data={data} />
      <Extra data={data} />
      <Collections data={data} />
      <Budget data={data} />
    </>
  );
}

function Reason({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <input
      className="input"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder ?? 'Reason (at least 10 characters)'}
      style={{ minWidth: 220 }}
    />
  );
}

function Reprice({ data }: { data: ProfitControls }) {
  const act = useAction();
  const [form, setForm] = useState<{ id: string; pct: string; reason: string } | null>(null);
  const [all, setAll] = useState(false);
  const rows = all ? data.reprice : data.reprice.slice(0, 15);
  return (
    <>
      <h4>1. Contracts below today's cost</h4>
      {data.unchecked.contracts > 0 && (
        <p className="notice" data-tone="warn">
          {data.unchecked.contracts} contracts cannot be checked yet: cost rate not set for {data.unchecked.rates.join(', ')}. The Finance
          Director enters it (Finance, Sites billed and profit: Shared costs per guard a month).
        </p>
      )}
      {data.reprice.length === 0 ? (
        <p className="muted small">Every live contract covers today's cost and the floor.</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="table" data-no-translate>
            <thead>
              <tr>
                <th>Contract</th>
                <th style={{ textAlign: 'right' }}>Price a month</th>
                <th style={{ textAlign: 'right' }}>Cost a month</th>
                <th style={{ textAlign: 'right' }}>Margin</th>
                <th style={{ textAlign: 'right' }}>Suggested rise</th>
                <th>Reprice</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((x) => (
                <tr key={x.contractId}>
                  <td>
                    {x.ref} <span className="muted small">{x.client}</span>
                    <div className="muted small">{x.reasons.join(' ')}</div>
                  </td>
                  <td style={{ textAlign: 'right' }}>{rm(x.monthlyPrice)}</td>
                  <td style={{ textAlign: 'right' }}>{rm(x.monthlyCost)}</td>
                  <td style={{ textAlign: 'right' }}>{x.below ? <Chip tone="crit">{pct(x.marginPct)}</Chip> : pct(x.marginPct)}</td>
                  <td style={{ textAlign: 'right' }}>{x.suggestedPct == null ? 'Unknown' : `+${x.suggestedPct}%`}</td>
                  <td>
                    {x.reprice && (
                      <div className="small">
                        +{x.reprice.pct}% by {x.reprice.by}:{' '}
                        {x.reprice.decision ? (
                          x.reprice.decision.approve ? (
                            <Chip tone="ok">CEO approved</Chip>
                          ) : (
                            <Chip tone="warn">CEO returned</Chip>
                          )
                        ) : (
                          <Chip tone="warn">waiting for the CEO</Chip>
                        )}
                      </div>
                    )}
                    {x.canPropose && form?.id !== x.contractId && (
                      <button
                        className="btn btn-sm"
                        onClick={() => setForm({ id: x.contractId, pct: String(x.suggestedPct ?? ''), reason: '' })}
                      >
                        Propose a reprice
                      </button>
                    )}
                    {form?.id === x.contractId && (
                      <div className="form">
                        <input
                          className="input"
                          style={{ width: 90 }}
                          value={form.pct}
                          onChange={(e) => setForm({ ...form, pct: e.target.value })}
                          aria-label="Rise in percent"
                        />
                        <Reason value={form.reason} onChange={(v) => setForm({ ...form, reason: v })} />
                        <button
                          className="btn btn-primary btn-sm"
                          disabled={act.busy || form.reason.trim().length < 10}
                          onClick={() =>
                            act
                              .run(
                                () =>
                                  api.profitControlAct('proposeReprice', {
                                    contractId: x.contractId,
                                    pct: Number(form.pct),
                                    reason: form.reason,
                                  }),
                                'Reprice sent to the CEO.',
                              )
                              .then((ok) => ok && setForm(null))
                          }
                        >
                          Send to the CEO
                        </button>
                      </div>
                    )}
                    {x.canDecide && (
                      <Decide
                        label="reprice"
                        onDecide={(approve, reason) => api.profitControlAct('decideReprice', { contractId: x.contractId, approve, reason })}
                      />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {data.reprice.length > 15 && (
            <button className="btn btn-sm" onClick={() => setAll(!all)}>
              {all ? 'Show the 15 largest' : `Show all ${data.reprice.length}`}
            </button>
          )}
        </div>
      )}
      {act.error && (
        <p className="notice" data-tone="crit">
          {act.error.message}
        </p>
      )}
    </>
  );
}

function Decide({ label, onDecide }: { label: string; onDecide: (approve: boolean, reason: string) => Promise<unknown> }) {
  const act = useAction();
  const [reason, setReason] = useState('');
  return (
    <div className="form">
      <Reason value={reason} onChange={setReason} />
      <button
        className="btn btn-primary btn-sm btn-decide-yes"
        disabled={act.busy || reason.trim().length < 10}
        onClick={() => act.run(() => onDecide(true, reason), `The ${label} is approved.`)}
      >
        Approve
      </button>
      <button
        className="btn btn-sm btn-decide-no"
        disabled={act.busy || reason.trim().length < 10}
        onClick={() => act.run(() => onDecide(false, reason), `The ${label} is returned.`)}
      >
        Send back
      </button>
      {act.error && (
        <span className="small" style={{ color: 'var(--crit)' }}>
          {act.error.message}
        </span>
      )}
    </div>
  );
}

function Renewals({ data }: { data: ProfitControls }) {
  return (
    <>
      <h4>2. Renewals to price</h4>
      {data.renewals.length === 0 ? (
        <p className="muted small">No contract ends within {data.rule.value.renewalWindowDays} days.</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="table" data-no-translate>
            <thead>
              <tr>
                <th>Client</th>
                <th>Ends</th>
                <th style={{ textAlign: 'right' }}>Margin now</th>
                <th style={{ textAlign: 'right' }}>Suggested rise</th>
                <th>Decision</th>
              </tr>
            </thead>
            <tbody>
              {data.renewals.map((x) => (
                <tr key={x.accountId}>
                  <td>{x.client}</td>
                  <td>
                    {x.endsOn} <span className="muted small">({x.daysLeft} days)</span>
                  </td>
                  <td style={{ textAlign: 'right' }}>{pct(x.marginPct)}</td>
                  <td style={{ textAlign: 'right' }}>{x.suggestedPct == null ? 'Unknown' : `+${x.suggestedPct}%`}</td>
                  <td>
                    {!x.decision ? (
                      <span className="muted small">The company manager decides it in Clients.</span>
                    ) : (
                      <span className="small">
                        {x.decision.choice === 'renew_new_price'
                          ? `Renew at ${x.decision.pricePct > 0 ? '+' : ''}${x.decision.pricePct}%`
                          : x.decision.choice.replace(/_/g, ' ')}{' '}
                        by {x.decision.by}
                        {x.waitingCeo && (
                          <>
                            {' '}
                            <Chip tone="warn">below the suggested price: waiting for the CEO</Chip>
                          </>
                        )}
                        {x.decision.ceo && (
                          <> {x.decision.ceo.approve ? <Chip tone="ok">CEO approved</Chip> : <Chip tone="warn">CEO returned</Chip>}</>
                        )}
                      </span>
                    )}
                    {x.canDecideCeo && (
                      <Decide
                        label="renewal price"
                        onDecide={(approve, reason) => api.profitControlAct('renewalPrice', { accountId: x.accountId, approve, reason })}
                      />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function Plans({ data }: { data: ProfitControls }) {
  const act = useAction();
  const [form, setForm] = useState<{ siteId: string; actions: string[]; what: string; owner: string; dueOn: string } | null>(null);
  return (
    <>
      <h4>3. Fix or exit</h4>
      {data.plans.length === 0 ? (
        <p className="muted small">No site has been under its target for {data.rule.value.fixExitMonths} closed months running.</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="table" data-no-translate>
            <thead>
              <tr>
                <th>Site</th>
                <th>Closed months under target</th>
                <th>Plan</th>
              </tr>
            </thead>
            <tbody>
              {data.plans.map((x) => (
                <tr key={x.siteId}>
                  <td>
                    {x.site} <span className="muted small">target {x.targetPct}%</span>
                  </td>
                  <td className="small">
                    {x.due ? (
                      x.due.months.map((mo, i) => `${mo}: ${x.due!.marginPcts[i]}%`).join(', ')
                    ) : (
                      <span className="muted">not now</span>
                    )}
                  </td>
                  <td>
                    {x.needsPlan && <Chip tone="crit">plan needed</Chip>}
                    {x.plan && (
                      <div className="small">
                        {x.plan.actions.map((a) => data.planActions[a]).join(', ')}: {x.plan.what} Owner {x.plan.owner}, due {x.plan.dueOn}.{' '}
                        {x.waitingCeo && <Chip tone="warn">exit waits for the CEO</Chip>}
                        {x.plan.decision &&
                          (x.plan.decision.approve ? <Chip tone="ok">CEO approved</Chip> : <Chip tone="warn">CEO returned</Chip>)}
                        {x.result?.ready && (
                          <>
                            {' '}
                            Result: {x.result.before}% before, {x.result.now}% after{' '}
                            {x.result.fixed ? <Chip tone="ok">fixed</Chip> : <Chip tone="crit">not fixed</Chip>}
                          </>
                        )}
                      </div>
                    )}
                    {x.canOpen && form?.siteId !== x.siteId && (
                      <button
                        className="btn btn-sm"
                        onClick={() => setForm({ siteId: x.siteId, actions: [], what: '', owner: '', dueOn: '' })}
                      >
                        Make the plan
                      </button>
                    )}
                    {form?.siteId === x.siteId && (
                      <div className="form">
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                          {Object.entries(data.planActions).map(([k, label]) => (
                            <label key={k} className="small">
                              <input
                                type="checkbox"
                                checked={form.actions.includes(k)}
                                onChange={(e) =>
                                  setForm({
                                    ...form,
                                    actions: e.target.checked ? [...form.actions, k] : form.actions.filter((a) => a !== k),
                                  })
                                }
                              />{' '}
                              {label}
                            </label>
                          ))}
                        </div>
                        <textarea
                          className="input"
                          value={form.what}
                          onChange={(e) => setForm({ ...form, what: e.target.value })}
                          placeholder="What will be done, by whom, and how much it saves"
                          rows={2}
                        />
                        <input
                          className="input"
                          value={form.owner}
                          onChange={(e) => setForm({ ...form, owner: e.target.value })}
                          placeholder="Owner of the plan"
                        />
                        <input
                          className="input"
                          type="date"
                          value={form.dueOn}
                          onChange={(e) => setForm({ ...form, dueOn: e.target.value })}
                          aria-label="Due date"
                        />
                        <button
                          className="btn btn-primary btn-sm"
                          disabled={
                            act.busy || !form.actions.length || form.what.trim().length < 20 || form.owner.trim().length < 2 || !form.dueOn
                          }
                          onClick={() =>
                            act.run(() => api.profitControlAct('openPlan', form), 'Plan saved.').then((ok) => ok && setForm(null))
                          }
                        >
                          Save the plan
                        </button>
                      </div>
                    )}
                    {x.canDecide && (
                      <Decide
                        label="plan"
                        onDecide={(approve, reason) => api.profitControlAct('decidePlan', { siteId: x.siteId, approve, reason })}
                      />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {act.error && (
        <p className="notice" data-tone="crit">
          {act.error.message}
        </p>
      )}
    </>
  );
}

function Extra({ data }: { data: ProfitControls }) {
  const act = useAction();
  const [form, setForm] = useState<{
    accountId: string;
    siteId: string;
    month: string;
    hours: string;
    rate: string;
    signer: string;
    note: string;
  } | null>(null);
  const [proof, setProof] = useState<ProofInput[]>([]);
  const [inv, setInv] = useState<{ accountId: string; orderId: string; invoiceNo: string; amount: string } | null>(null);
  const [setH, setSetH] = useState<{ accountId: string; orderId: string; hours: string; reason: string } | null>(null);
  const client = data.clients.find((c) => c.id === form?.accountId);
  const waiting = data.extra.flatMap((x) => x.orders.filter((o) => !o.cancelled && !o.set).map((o) => ({ ...o, site: x.site })));
  return (
    <>
      <h4>4. Extra hours, {data.month}</h4>
      <Help className="muted small">
        Hours above the contract are billed only on the client's signed order. The company manager records the client's signed order; the
        Operations Director (private sites) or the OGM (government sites) then sets the extra hours. A roster above the contract and the set
        hours is not published.
      </Help>
      {waiting.length > 0 && (
        <div className="notice" data-tone="warn" data-testid="orders-waiting">
          <strong>Orders waiting for the extra hours to be set</strong>
          {waiting.map((o) => (
            <div key={o.id} className="small" style={{ marginTop: 6 }}>
              {o.site}, {o.month}: {o.hours} h signed by {o.signer} (recorded by {o.by}).{' '}
              {data.can.setHours ? (
                setH?.orderId === o.id ? (
                  <span className="form">
                    <Named label="Hours to set">
                      <input
                        className="input"
                        style={{ width: 90 }}
                        value={setH.hours}
                        onChange={(e) => setSetH({ ...setH, hours: e.target.value })}
                        aria-label="Hours to set"
                      />
                    </Named>
                    <input
                      className="input"
                      style={{ width: 220 }}
                      value={setH.reason}
                      onChange={(e) => setSetH({ ...setH, reason: e.target.value })}
                      placeholder="Reason"
                    />
                    <button
                      className="btn btn-primary btn-sm"
                      disabled={act.busy || setH.reason.trim().length < 5}
                      onClick={() =>
                        act
                          .run(() => api.profitControlAct('setOrderHours', { ...setH, hours: Number(setH.hours) }), 'Extra hours set.')
                          .then((ok) => ok && setSetH(null))
                      }
                    >
                      Set
                    </button>
                  </span>
                ) : (
                  <button
                    className="btn btn-sm"
                    onClick={() => setSetH({ accountId: o.accountId, orderId: o.id, hours: String(o.hours), reason: '' })}
                  >
                    Set the hours
                  </button>
                )
              ) : (
                <Chip tone="warn">OD or OGM sets the hours</Chip>
              )}
            </div>
          ))}
        </div>
      )}
      {data.extra.length === 0 ? (
        <p className="muted small">No site worked more than its contract this month.</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="table" data-no-translate>
            <thead>
              <tr>
                <th>Site</th>
                <th style={{ textAlign: 'right' }}>Contract hours</th>
                <th style={{ textAlign: 'right' }}>Worked</th>
                <th style={{ textAlign: 'right' }}>Ordered extra</th>
                <th style={{ textAlign: 'right' }}>Not ordered</th>
                <th>To invoice</th>
              </tr>
            </thead>
            <tbody>
              {data.extra.map((x) => (
                <tr key={x.siteId}>
                  <td>{x.site}</td>
                  <td style={{ textAlign: 'right' }}>{x.contracted}</td>
                  <td style={{ textAlign: 'right' }}>{x.worked}</td>
                  <td style={{ textAlign: 'right' }}>{x.ordered}</td>
                  <td style={{ textAlign: 'right' }}>{x.unordered > 0 ? <Chip tone="crit">{x.unordered}</Chip> : 0}</td>
                  <td className="small">
                    {x.toBill.length === 0
                      ? 'Nothing'
                      : x.toBill.map((b) => {
                          const o = x.orders.find((y) => y.id === b.orderId)!;
                          return (
                            <div key={b.orderId}>
                              {b.hours} h, {rm(b.amount)}{' '}
                              {b.invoiced ? (
                                <Chip tone="ok">invoiced {b.invoiced.no}</Chip>
                              ) : data.can.finance ? (
                                inv?.orderId === b.orderId ? (
                                  <span className="form">
                                    <input
                                      className="input"
                                      style={{ width: 120 }}
                                      value={inv.invoiceNo}
                                      onChange={(e) => setInv({ ...inv, invoiceNo: e.target.value })}
                                      placeholder="Invoice no."
                                    />
                                    <input
                                      className="input"
                                      style={{ width: 100 }}
                                      value={inv.amount}
                                      onChange={(e) => setInv({ ...inv, amount: e.target.value })}
                                      aria-label="Amount"
                                    />
                                    <button
                                      className="btn btn-primary btn-sm"
                                      disabled={act.busy || inv.invoiceNo.trim().length < 2}
                                      onClick={() =>
                                        act
                                          .run(
                                            () => api.profitControlAct('invoiceOrder', { ...inv, amount: Number(inv.amount) }),
                                            'Invoice recorded.',
                                          )
                                          .then((ok) => ok && setInv(null))
                                      }
                                    >
                                      Save
                                    </button>
                                  </span>
                                ) : (
                                  <button
                                    className="btn btn-sm"
                                    onClick={() =>
                                      setInv({ accountId: o.accountId, orderId: o.id, invoiceNo: '', amount: String(b.amount) })
                                    }
                                  >
                                    Record the invoice
                                  </button>
                                )
                              ) : (
                                <Chip tone="warn">Finance invoices it</Chip>
                              )}
                            </div>
                          );
                        })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data.can.order && !form && (
        <button
          className="btn btn-sm"
          onClick={() =>
            setForm({ accountId: data.clients[0]?.id ?? '', siteId: '', month: data.month, hours: '', rate: '', signer: '', note: '' })
          }
          disabled={!data.clients.length}
        >
          Record a client's extra work order
        </button>
      )}
      {form && (
        <div className="form">
          <Named label="Client">
            <select
              className="input"
              value={form.accountId}
              onChange={(e) => setForm({ ...form, accountId: e.target.value, siteId: '' })}
              aria-label="Client"
            >
              {data.clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Named>
          <Named label="Site">
            <select className="input" value={form.siteId} onChange={(e) => setForm({ ...form, siteId: e.target.value })} aria-label="Site">
              <option value="">Site</option>
              {data.sites
                .filter((s) => client?.siteIds.includes(s.id))
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </select>
          </Named>
          <Named label="Month">
            <input
              className="input"
              type="month"
              value={form.month}
              onChange={(e) => setForm({ ...form, month: e.target.value })}
              aria-label="Month"
            />
          </Named>
          <input
            className="input"
            style={{ width: 100 }}
            value={form.hours}
            onChange={(e) => setForm({ ...form, hours: e.target.value })}
            placeholder="Hours"
          />
          <input
            className="input"
            style={{ width: 120 }}
            value={form.rate}
            onChange={(e) => setForm({ ...form, rate: e.target.value })}
            placeholder="RM an hour"
          />
          <input
            className="input"
            value={form.signer}
            onChange={(e) => setForm({ ...form, signer: e.target.value })}
            placeholder="Signed by (name and post)"
          />
          <ProofPicker site={null} refText="Extra work order" items={proof} onChange={setProof} documentsOnly required />
          <button
            className="btn btn-primary btn-sm"
            disabled={
              act.busy || !form.siteId || !Number(form.hours) || !Number(form.rate) || form.signer.trim().length < 3 || !proof.length
            }
            onClick={() =>
              act
                .run(
                  () => api.profitControlAct('addOrder', { ...form, hours: Number(form.hours), rate: Number(form.rate), proof }),
                  'Order recorded.',
                )
                .then((ok) => {
                  if (ok) {
                    setForm(null);
                    setProof([]);
                  }
                })
            }
          >
            Save the order
          </button>
          <button className="btn btn-sm" onClick={() => setForm(null)}>
            Close
          </button>
        </div>
      )}
      {act.error && (
        <p className="notice" data-tone="crit">
          {act.error.message}
        </p>
      )}
    </>
  );
}

/** Build 9: each company's month profit against its approved budget; the company manager explains a gap, the FD or the CEO accepts. */
function Budget({ data }: { data: ProfitControls }) {
  const act = useAction();
  const [open, setOpen] = useState<{ companyId: string; mode: 'explainGap' | 'acceptGap'; reason: string } | null>(null);
  if (!data.budget.length) return null;
  return (
    <>
      <h4>6. Profit against budget, {data.month}</h4>
      <Help className="muted small">
        The month's profit (revenue less costs, from SQL Account) against the approved budget. A gap past the Finance variance settings is
        explained by the company manager and accepted by the Finance Director or the CEO.
      </Help>
      <div style={{ overflowX: 'auto' }}>
        <table className="table" data-no-translate data-testid="budget-vs-actual">
          <thead>
            <tr>
              <th>Company</th>
              <th style={{ textAlign: 'right' }}>Budget</th>
              <th style={{ textAlign: 'right' }}>Actual</th>
              <th style={{ textAlign: 'right' }}>Gap</th>
              <th>Explanation</th>
            </tr>
          </thead>
          <tbody>
            {data.budget.map((b) => (
              <tr key={b.companyId}>
                <td>{b.company}</td>
                <td style={{ textAlign: 'right' }}>{b.budget == null ? 'No approved budget' : rm(b.budget)}</td>
                <td style={{ textAlign: 'right' }}>{b.budget == null ? '' : b.actual == null ? 'Not in yet' : rm(b.actual)}</td>
                <td style={{ textAlign: 'right' }}>
                  {b.gap == null ? (
                    ''
                  ) : (
                    <Chip
                      tone={b.off ? (b.gap < 0 ? 'crit' : 'warn') : 'ok'}
                    >{`${rm(b.gap)}${b.gapPct == null ? '' : ` (${b.gapPct}%)`}`}</Chip>
                  )}
                </td>
                <td className="small">
                  {b.explained ? `${b.explained.text} (${b.explained.by})` : b.off ? 'Not explained yet' : ''}
                  {b.accepted ? <Chip tone="ok">{`accepted by ${b.accepted.by}`}</Chip> : null}
                  {open?.companyId === b.companyId ? (
                    <span className="form">
                      <input
                        className="input"
                        value={open.reason}
                        onChange={(e) => setOpen({ ...open, reason: e.target.value })}
                        placeholder={open.mode === 'explainGap' ? 'Why profit is off budget' : 'Comment'}
                      />
                      <button
                        className="btn btn-primary btn-sm"
                        disabled={act.busy || open.reason.trim().length < (open.mode === 'explainGap' ? 20 : 10)}
                        onClick={() =>
                          act
                            .run(
                              () => api.profitControlAct(open.mode, { companyId: b.companyId, month: b.month, reason: open.reason }),
                              'Saved.',
                            )
                            .then((ok) => ok && setOpen(null))
                        }
                      >
                        Save
                      </button>
                    </span>
                  ) : (
                    <>
                      {b.canExplain && (
                        <button className="btn btn-sm" onClick={() => setOpen({ companyId: b.companyId, mode: 'explainGap', reason: '' })}>
                          {b.explained ? 'Explain again' : 'Explain the gap'}
                        </button>
                      )}
                      {b.canAccept && (
                        <button
                          className="btn btn-sm btn-decide-yes"
                          onClick={() => setOpen({ companyId: b.companyId, mode: 'acceptGap', reason: '' })}
                        >
                          Accept
                        </button>
                      )}
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {act.error && (
        <p className="notice" data-tone="crit">
          {act.error.message}
        </p>
      )}
    </>
  );
}

function Collections({ data }: { data: ProfitControls }) {
  const act = useAction();
  const [step, setStep] = useState<{ key: string; accountId: string; invoiceNo: string; step: string; note: string } | null>(null);
  const [ceo, setCeo] = useState<{ accountId: string; choice: string; reason: string; until: string } | null>(null);
  return (
    <>
      <h4>5. Collections (private clients)</h4>
      <Kpis>
        {data.buckets.map((b) => (
          <Kpi
            key={b.bucket}
            label={`${b.bucket} days`}
            value={rm(b.amount)}
            note={`${b.count} invoices`}
            tone={b.bucket === '90+' && b.count ? 'crit' : b.count ? 'warn' : 'ok'}
          />
        ))}
      </Kpis>
      {data.collect.length > 0 && (
        <p className="small">
          Days to collect (paid in the last 90 days):{' '}
          {data.collect.map((c) => `${c.company} ${c.daysToCollect == null ? 'Unknown' : `${c.daysToCollect} days`}`).join(', ')}
        </p>
      )}
      {data.overdueClients.length > 0 && (
        <div className="notice" data-tone="crit">
          {data.overdueClients.map((c) => (
            <div key={c.accountId}>
              {c.client}: {rm(c.amount)} over {data.rule.value.stopServiceDays} days overdue.{' '}
              {c.decision
                ? `CEO: ${data.overdueChoices[c.decision.choice]}${c.decision.until ? ` until ${c.decision.until}` : ''}.`
                : 'The CEO decides.'}
              {c.canDecide && ceo?.accountId !== c.accountId && (
                <button
                  className="btn btn-sm"
                  onClick={() => setCeo({ accountId: c.accountId, choice: 'stop_service', reason: '', until: '' })}
                >
                  Decide
                </button>
              )}
              {ceo?.accountId === c.accountId && (
                <span className="form">
                  <Named label="Decision">
                    <select
                      className="input"
                      value={ceo.choice}
                      onChange={(e) => setCeo({ ...ceo, choice: e.target.value })}
                      aria-label="Decision"
                    >
                      {Object.entries(data.overdueChoices).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </Named>
                  {ceo.choice === 'continue' && (
                    <Named label="Until">
                      <input
                        className="input"
                        type="date"
                        value={ceo.until}
                        onChange={(e) => setCeo({ ...ceo, until: e.target.value })}
                        aria-label="Until"
                      />
                    </Named>
                  )}
                  <Reason value={ceo.reason} onChange={(v) => setCeo({ ...ceo, reason: v })} />
                  <button
                    className="btn btn-primary btn-sm"
                    disabled={act.busy || ceo.reason.trim().length < 10}
                    onClick={() =>
                      act.run(() => api.profitControlAct('decideOverdue', ceo), 'Decision saved.').then((ok) => ok && setCeo(null))
                    }
                  >
                    Save
                  </button>
                </span>
              )}
            </div>
          ))}
        </div>
      )}
      {data.aged.length === 0 ? (
        <p className="muted small">No private invoice is overdue.</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="table" data-no-translate>
            <thead>
              <tr>
                <th>Client</th>
                <th>Invoice</th>
                <th style={{ textAlign: 'right' }}>Amount</th>
                <th style={{ textAlign: 'right' }}>Days overdue</th>
                <th>Step</th>
              </tr>
            </thead>
            <tbody>
              {data.aged.map((x) => {
                const key = `${x.companyId}:${x.invoiceNo}`;
                return (
                  <tr key={key}>
                    <td>{x.client}</td>
                    <td>
                      {x.invoiceNo} <span className="muted small">{x.date}</span>
                    </td>
                    <td style={{ textAlign: 'right' }}>{rm(x.amount)}</td>
                    <td style={{ textAlign: 'right' }}>{x.daysOverdue}</td>
                    <td className="small">
                      {x.stepDue && (x.stepDue === 'ceo' ? 'CEO decides' : data.steps[x.stepDue])}{' '}
                      {x.stepDue && (x.stepDone ? <Chip tone="ok">done</Chip> : <Chip tone="crit">due</Chip>)}
                      {x.last && (
                        <div className="muted">
                          Last: {data.steps[x.last.step]} by {x.last.by}
                        </div>
                      )}
                      {data.can.finance && x.clientAccountId && step?.key !== key && (
                        <button
                          className="btn btn-sm"
                          onClick={() =>
                            setStep({
                              key,
                              accountId: x.clientAccountId!,
                              invoiceNo: x.invoiceNo,
                              step: x.stepDue && x.stepDue !== 'ceo' ? x.stepDue : 'call',
                              note: '',
                            })
                          }
                        >
                          Record a step
                        </button>
                      )}
                      {step?.key === key && (
                        <span className="form">
                          <select
                            className="input"
                            value={step.step}
                            onChange={(e) => setStep({ ...step, step: e.target.value })}
                            aria-label="Step"
                          >
                            {Object.entries(data.steps).map(([k, label]) => (
                              <option key={k} value={k}>
                                {label}
                              </option>
                            ))}
                          </select>
                          <input
                            className="input"
                            value={step.note}
                            onChange={(e) => setStep({ ...step, note: e.target.value })}
                            placeholder="What was sent or said"
                          />
                          <button
                            className="btn btn-primary btn-sm"
                            disabled={act.busy || step.note.trim().length < 5}
                            onClick={() =>
                              act
                                .run(() => api.profitControlAct('collectionStep', step), 'Step recorded.')
                                .then((ok) => ok && setStep(null))
                            }
                          >
                            Save
                          </button>
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {act.error && (
        <p className="notice" data-tone="crit">
          {act.error.message}
        </p>
      )}
    </>
  );
}
