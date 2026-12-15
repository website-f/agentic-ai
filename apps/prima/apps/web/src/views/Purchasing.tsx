import { EInvoiceScan } from './EInvoiceScan';
import { Help } from '../help';
import { Named } from '../named';
import { SiteSuppliesPanel } from './SiteSupplies';
import { InventoryPanel } from './Inventory';
import { KitsPanel } from './ItemKits';
import { useState } from 'react';
import { saveFile } from '../save';
import { WarrantyClaimsSection } from './Warranty';
import type { ProofInput, PurCategory } from '@prima/core';
import { api, type PurBoard, type PurRequestInput } from '../api';
import { ProofPicker } from './Proof';
import { DeliveryProofPanel } from './DeliveryProof';
import { UniformRequestLine } from './MyItems';
import { RecordButton } from './RecordForm';
import { WitnessField, emptyWitness } from './Witness';
import { Chip, ErrorNotice, Kpi, Loading, dateLabel, dateTimeLabel, useAction, useLoad } from '../ui';
import { Kpis } from '../kpis';
import { takeScreenTab } from '../screenTarget';
import { rm } from '../money';

/**
 * Procurement and Inventory (Fauzan, 27 Oct 2026). A group department under the Operations General Manager, monitored by
 * the COO and CEO, with 1 executive and 2 storekeepers. The executive gets 3 supplier quotes and checks the online and
 * marketplace price, the COO then the CEO approve, the executive orders and a storekeeper receives. Finance matches the
 * order, the goods and the e-Invoice before the bill goes into SQL Account. The storekeeper issues items and the person
 * confirms receipt in their own details. Never charged to them.
 */

type Tab = 'requests' | 'suppliers' | 'store';
type ReqRow = PurBoard['requests'][number];
type SupRow = PurBoard['suppliers'][number];
/** "Buy more" from a low-stock row: fills the purchase form, nothing is bought by itself. */
type BuyLine = { stockItemId: string; item: string; qty: number | null; unitPrice: number | null };
/** One low item, or (audit fix B6, 1 Dec 2026) every low item of a company at once. */
type BuyMore = { companyId: string; lines: BuyLine[] };

const CATEGORY: Record<PurCategory, string> = {
  UNIFORM: 'Uniforms',
  GUARD_EQUIPMENT: 'Guard equipment',
  PATROL_DEVICE: 'Patrol devices and NFC tokens',
  DEVICE: 'Devices: radios, bodycams, translation',
  CLEANING: 'Cleaning equipment and products',
  SERVICES: 'Services',
  IT: 'IT equipment and software',
  OTHER: 'Other',
};
const STATUS: Record<ReqRow['req']['status'], string> = {
  quoting: 'Collecting quotes',
  awaiting_approval: 'Waiting for approval',
  approved: 'Approved, to order',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
  ordered: 'Ordered, to receive',
  received: 'Received, Finance to match',
  posted: 'In SQL Account',
};
const SUP_STATE: Record<SupRow['state'], ['ok' | 'warn' | 'crit' | 'info', string]> = {
  approved: ['ok', 'Approved'],
  review_due: ['warn', 'Yearly review due'],
  incomplete: ['warn', 'Checks missing'],
  blocked: ['crit', 'Blocked'],
};

export function PurchasingView() {
  const { data, error } = useLoad(() => api.purBoard(), []);
  const [tab, setTab] = useState<Tab>(() => takeScreenTab<Tab>('purchasing') ?? 'requests');
  const [buy, setBuy] = useState<BuyMore | null>(null);
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="purchasing" />;
  const k = data.kpis;
  const r = data.rule;
  return (
    <div className="page">
      <div className="page-head">
        <h1>Procurement and Inventory</h1>
        <Help className="muted">
          Procurement buys all operational and cleaning equipment for the group, under the Operations General Manager. Every purchase needs{' '}
          {r.quotesNeeded} quotes from approved suppliers and an online or marketplace price check, then the COO and the CEO approve. Nobody
          approves their own request, and an approver never receives the goods. Finance matches the order, the goods and the e-Invoice
          before the bill goes into SQL Account. The person who gets an item confirms it in their own details.
        </Help>
        <p className="notice" data-tone="info">
          A quote more than {r.onlineTolerancePct}% above the online price needs a reason. Uniforms and equipment are never charged to the
          guard.
        </p>
      </div>
      <Kpis>
        <Kpi label="Waiting for you" value={k.awaitingMe} tone={k.awaitingMe ? 'warn' : 'ok'} />
        <Kpi label="Open purchases" value={k.open} />
        <Kpi label="Invoice mismatches" value={k.mismatch} tone={k.mismatch ? 'crit' : 'ok'} />
        <Kpi label="Orders past delivery date" value={k.lateOrders} tone={k.lateOrders ? 'crit' : 'ok'} />
        <Kpi label="Suppliers not ready" value={k.suppliersNotReady} tone={k.suppliersNotReady ? 'warn' : 'ok'} />
        <Kpi label="Low stock" value={k.lowStock} tone={k.lowStock ? 'warn' : 'ok'} />
        <Kpi label="Not yet confirmed by the person" value={k.unconfirmed} tone={k.unconfirmed ? 'warn' : 'ok'} />
        <Kpi label="Disputed by the person" value={k.disputed} tone={k.disputed ? 'crit' : 'ok'} />
        <Kpi label="To collect from leavers" value={k.toCollect} tone={k.toCollect ? 'warn' : 'ok'} />
        <Kpi label="Losses to confirm" value={k.lossesToConfirm} tone={k.lossesToConfirm ? 'warn' : 'ok'} />
        <Kpi label="Store counts due" value={k.countsDue} tone={k.countsDue ? 'warn' : 'ok'} />
      </Kpis>
      <div className="tabbar" role="tablist" aria-label="Purchasing">
        {(
          [
            ['requests', 'Purchases'],
            ['suppliers', 'Suppliers'],
            ['store', 'Store'],
          ] as [Tab, string][]
        ).map(([t, l]) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
            {l}
          </button>
        ))}
      </div>
      {tab === 'requests' && !buy && isProc(data.roles) && <RestockAll data={data} onBuyMore={setBuy} />}
      {tab === 'requests' && <Requests data={data} buy={buy} onBuyDone={() => setBuy(null)} />}
      {tab === 'suppliers' && <Suppliers data={data} />}
      {tab === 'store' && (
        <>
          <Store
            data={data}
            onBuyMore={(b) => {
              setBuy(b);
              setTab('requests');
            }}
          />
          <WarrantyClaimsSection source="stock" />
        </>
      )}
    </div>
  );
}

const canRaise = (roles: PurBoard['roles']) => roles.some((x) => x === 'manager' || x === 'staff' || x === 'proc');
const isProc = (roles: PurBoard['roles']) => roles.includes('proc');
const isStore = (roles: PurBoard['roles']) => roles.includes('store') || roles.includes('proc');
const companiesOf = (data: PurBoard) => {
  const seen = new Map<string, string>();
  for (const s of data.stock) seen.set(s.item.companyId, s.companyName);
  for (const s of data.suppliers) seen.set(s.supplier.companyId, s.companyName);
  return [...seen.entries()].map(([id, name]) => ({ id, name }));
};

function Requests({ data, buy, onBuyDone }: { data: PurBoard; buy: BuyMore | null; onBuyDone: () => void }) {
  const [all, setAll] = useState(false);
  const [form, setForm] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const rows = data.requests.filter((r) => all || !['posted', 'rejected'].includes(r.req.status));
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Purchases</h3>
        <div className="row" style={{ gap: 6 }}>
          {canRaise(data.roles) && (
            <button className="btn btn-sm" onClick={() => setForm(!form)}>
              New purchase
            </button>
          )}
          <button className="btn btn-sm" onClick={() => setAll(!all)}>
            {all ? 'Hide finished' : 'Show finished'}
          </button>
        </div>
      </div>
      {(form || buy) && (
        <NewRequest
          key={buy ? `${buy.companyId}:${buy.lines.map((l) => l.stockItemId).join(',')}` : 'new'}
          data={data}
          initial={buy}
          onDone={() => {
            setForm(false);
            onBuyDone();
          }}
        />
      )}
      <div className="list">
        {!rows.length && <div className="empty">No open purchases.</div>}
        {rows.map((r) => (
          <div key={r.req.id} className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
            <button
              className="row"
              style={{
                justifyContent: 'space-between',
                gap: 6,
                flexWrap: 'wrap',
                background: 'none',
                border: 0,
                padding: 0,
                textAlign: 'left',
                color: 'inherit',
                cursor: 'pointer',
              }}
              aria-expanded={open === r.req.id}
              onClick={() => setOpen(open === r.req.id ? null : r.req.id)}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600 }}>
                  {r.companyName}: {r.req.ref} {r.req.title}
                </div>
                <div className="muted small">
                  {CATEGORY[r.req.category]} · {rm(r.chosen?.amount ?? r.req.total)}
                  {r.chosen ? '' : ' estimated'} · raised by {r.req.raisedBy}, {dateLabel(r.req.at.slice(0, 10))}
                  {r.waiting ? ` · waiting for ${r.waiting}` : ''}
                  {r.req.po?.expectedOn && r.req.status === 'ordered' ? ` · due ${dateLabel(r.req.po.expectedOn)}` : ''}
                  {r.req.status === 'posted' &&
                    (r.paid
                      ? r.paid.status === 'released'
                        ? ` · paid by Finance ${r.paid.releasedOn ? dateLabel(r.paid.releasedOn) : ''}`
                        : ' · Finance paying'
                      : ' · Finance to pay')}
                </div>
              </div>
              <Chip tone={r.canApprove ? 'warn' : r.tone}>
                {r.req.match && !r.req.match.ok && r.req.status === 'received'
                  ? 'Invoice mismatch'
                  : r.late
                    ? 'Late delivery'
                    : STATUS[r.req.status]}
              </Chip>
            </button>
            {open === r.req.id && <RequestDetail r={r} data={data} />}
          </div>
        ))}
      </div>
    </section>
  );
}

function RequestDetail({ r: row, data }: { r: ReqRow; data: PurBoard }) {
  const act = useAction();
  const r = row.req;
  const proc = row.role === 'proc';
  const [note, setNote] = useState('');
  const [onlineReason, setOnlineReason] = useState('');
  const [online, setOnline] = useState({ source: '', ref: '', amount: '' });
  const [quote, setQuote] = useState({ supplierId: '', amount: '', ref: '' });
  const [quoteDoc, setQuoteDoc] = useState<ProofInput[]>([]);
  const [onlineDoc, setOnlineDoc] = useState<ProofInput[]>([]);
  const [chosen, setChosen] = useState(r.quotes[0]?.supplierId ?? ((r.online ?? []).length ? 'online:0' : ''));
  const [urgent, setUrgent] = useState(false);
  const [urgentWhy, setUrgentWhy] = useState('');
  const [receipt, setReceipt] = useState<ProofInput[]>([]);
  const [po, setPo] = useState('');
  const [due, setDue] = useState('');
  const [doNo, setDoNo] = useState('');
  const [doDoc, setDoDoc] = useState<ProofInput[]>([]);
  const [bad, setBad] = useState(r.lines.map(() => ({ damaged: '', wrong: '' })));
  const [qty, setQty] = useState<string[]>(r.lines.map((l) => String(l.qty)));
  const [inv, setInv] = useState({
    number: r.invoice?.number ?? '',
    amount: r.invoice ? String(r.invoice.amount) : '',
    eInvoiceUuid: r.invoice?.eInvoiceUuid ?? '',
  });
  const [sqlRef, setSqlRef] = useState('');
  const sup = (id: string) => data.suppliers.find((s) => s.supplier.id === id)?.supplier.name ?? id;
  const ready = data.suppliers.filter(
    // D2: the group supplier list (kept under PWVSB) serves every company; older company lists still count.
    (s) =>
      (s.supplier.companyId === r.companyId || s.supplier.companyId === 'pwvsb') &&
      s.state === 'approved' &&
      !r.quotes.some((q) => q.supplierId === s.supplier.id),
  );
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div className="table-wrap" tabIndex={0}>
        <table className="table">
          <thead>
            <tr>
              <th>Item</th>
              <th className="num">Qty</th>
              <th className="num">Est. price</th>
              {row.lastPaid.some(Boolean) && <th className="num">Last paid</th>}
              {r.grn && <th className="num">Received</th>}
            </tr>
          </thead>
          <tbody>
            {r.lines.map((l, i) => (
              <tr key={i}>
                <td>{l.item}</td>
                <td className="num">{l.qty}</td>
                <td className="num">{rm(l.unitPrice)}</td>
                {row.lastPaid.some(Boolean) && (
                  <td className="num small">
                    {row.lastPaid[i]
                      ? `${rm(row.lastPaid[i]!.unitPrice)} (${row.lastPaid[i]!.ref}, ${dateLabel(row.lastPaid[i]!.on)})`
                      : '-'}
                  </td>
                )}
                {r.grn && (
                  <td className="num">
                    {r.grn.qty[i]}
                    {r.grn.condition?.[i] && r.grn.condition[i].damaged + r.grn.condition[i].wrong > 0
                      ? ` (${r.grn.condition[i].damaged} damaged, ${r.grn.condition[i].wrong} wrong)`
                      : ''}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {r.quotes.length > 0 && (
        <div className="small">
          <strong>Quotes:</strong>{' '}
          {r.quotes
            .map(
              (q) =>
                `${sup(q.supplierId)} ${rm(q.amount)} (${q.ref})${q.supplierId === r.chosenSupplierId ? ', chosen' : ''}${q.amount === row.lowest ? ', lowest' : ''}`,
            )
            .join(' · ')}
        </div>
      )}
      {(r.online ?? []).length > 0 && (
        <div className="small">
          <strong>Online price:</strong> {(r.online ?? []).map((o) => `${o.source} ${rm(o.amount)} (${o.ref})`).join(' · ')}
        </div>
      )}
      {r.chosenOnline != null && (r.online ?? [])[r.chosenOnline] && (
        <div className="small">
          <strong>Buying online:</strong> {(r.online ?? [])[r.chosenOnline]!.source} {rm((r.online ?? [])[r.chosenOnline]!.amount)} (
          {(r.online ?? [])[r.chosenOnline]!.ref})
          {r.onlinePay
            ? ` · payment approved by ${r.onlinePay.by} (${r.onlinePay.note})`
            : ' · Finance approves the payment before it is ordered'}
        </div>
      )}
      {r.urgent && (
        <div className="notice" data-tone={row.urgentOwed === 'overdue' ? 'crit' : 'warn'}>
          Urgent ({r.urgent.reason}), sent by {r.urgent.by}: the COO approves alone.{' '}
          {row.urgentOwed
            ? `The quotes and online prices still owed are due by ${dateLabel(r.urgent.quotesDue)}${row.urgentOwed === 'overdue' ? ' and are late' : ''}.`
            : 'The quotes have followed.'}{' '}
          {r.urgent.ceoSeen ? `Seen by the CEO (${r.urgent.ceoSeen.by}).` : 'The CEO sees it after approval.'}
        </div>
      )}
      {r.notLowestReason && <div className="small">Not the lowest because: {r.notLowestReason}</div>}
      {r.splitWith && (
        <div className="small">
          <Chip tone="warn">Possible split</Chip> With {r.splitWith.refs.join(', ')} in the last 14 days it comes to RM
          {r.splitWith.together.toFixed(2)}, over the RM{r.splitWith.limit.toFixed(2)} limit, so the CEO approves too.
        </div>
      )}
      {r.onlineReason && <div className="small">Dearer than online because: {r.onlineReason}</div>}
      <div className="muted small">
        {r.tiers.length > 0 &&
          `Approvals needed: ${r.tiers.map((t) => ({ inventory: 'Inventory Manager check', manager: 'company manager', coo: 'COO', ceo: 'CEO' })[t]).join(', then ')}. `}
        {r.approvals
          .map(
            (a) =>
              `${a.tier === 'inventory' ? 'Checked' : 'Approved'} by ${a.by}, ${dateLabel(a.at.slice(0, 10))}${a.note ? ` (${a.note})` : ''}`,
          )
          .join(' · ')}
        {r.rejected ? ` Rejected by ${r.rejected.by}: ${r.rejected.note}` : ''}
        {(r.rounds ?? [])
          .map(
            (x, i) =>
              ` · Round ${i + 1} (${rm(x.total)}) rejected by ${x.rejected.by}: ${x.rejected.note}; corrected by ${x.reopened.by}: ${x.reopened.note}`,
          )
          .join('')}
        {r.po ? ` · PO ${r.po.ref} ${rm(r.po.amount)}${r.po.expectedOn ? `, delivery promised by ${dateLabel(r.po.expectedOn)}` : ''}` : ''}
        {r.grn?.doNo ? ` · DO ${r.grn.doNo}` : ''}
        {r.grn ? ` · received by ${r.grn.by}, ${dateTimeLabel(r.grn.at)}${r.grn.note ? ` (${r.grn.note})` : ''}` : ''}
        {r.grn?.itemIds?.length
          ? ` · ${r.grn.itemIds.length} item register ID${r.grn.itemIds.length === 1 ? '' : 's'} made (see Items)`
          : ''}
        {r.invoice
          ? ` · invoice ${r.invoice.number} ${rm(r.invoice.amount)}${r.invoice.eInvoiceUuid ? `, e-Invoice ${r.invoice.eInvoiceUuid}` : ', no e-Invoice'}`
          : ''}
        {r.posted ? ` · SQL Account ${r.posted.sqlRef}` : ''}
      </div>
      {r.po && (
        <div className="row" style={{ gap: 6 }}>
          <button
            className="btn btn-sm"
            disabled={act.busy}
            onClick={() =>
              act.run(async () => {
                const f = await api.purOrderPdf(r.id);
                await saveFile(f.name, `data:application/pdf;base64,${f.base64}`);
                return f;
              }, 'Purchase Order downloaded.')
            }
          >
            Download Purchase Order (PDF)
          </button>
        </div>
      )}
      {row.late && (
        <div className="notice" data-tone="warn">
          The supplier promised delivery by {dateLabel(r.po!.expectedOn!)}. The goods are not in yet: chase the supplier.
        </div>
      )}
      {row.paid && (
        <div className="notice" data-tone={row.paid.status === 'released' ? 'info' : 'warn'}>
          {row.paid.status === 'released'
            ? `Paid by Finance on ${row.paid.releasedOn ? dateLabel(row.paid.releasedOn) : '?'}, bank ref ${row.paid.bankRef ?? '?'} (${row.paid.paymentId})${row.paid.onStatement ? '; seen leaving on the bank statement' : '; waiting to be seen on the bank statement'}.`
            : `Finance is paying it: ${row.paid.paymentId}, ${row.paid.status}.`}
        </div>
      )}
      {r.match && (
        <div className="notice" data-tone={r.match.ok ? 'info' : 'warn'}>
          {r.match.ok
            ? 'Three-way match passed: order, goods received and e-Invoice agree.'
            : `Three-way match failed: ${r.match.notes.join(' ')}`}
        </div>
      )}
      {r.status === 'quoting' && !proc && <div className="muted small">Procurement collects the quotes and checks the online price.</div>}
      {proc && (r.status === 'quoting' || !!row.urgentOwed) && (
        <>
          {r.status !== 'quoting' && (
            <div className="muted small">Urgent purchase: add the quotes and online prices that are still owed.</div>
          )}
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <Named label="Supplier">
              <select
                className="input"
                aria-label="Supplier"
                value={quote.supplierId}
                onChange={(e) => setQuote({ ...quote, supplierId: e.target.value })}
              >
                <option value="">Approved supplier…</option>
                {ready.map((s) => (
                  <option key={s.supplier.id} value={s.supplier.id}>
                    {s.supplier.name}
                  </option>
                ))}
              </select>
            </Named>
            <Named label="Quoted amount">
              <input
                className="input"
                aria-label="Quoted amount"

                inputMode="decimal"
                value={quote.amount}
                onChange={(e) => setQuote({ ...quote, amount: e.target.value })}
              />
            </Named>
            <Named label="Quotation ref">
              <input
                className="input"
                aria-label="Quotation ref"

                value={quote.ref}
                onChange={(e) => setQuote({ ...quote, ref: e.target.value })}
              />
            </Named>
            <button
              className="btn btn-sm"
              disabled={act.busy || !quote.supplierId || !quote.amount || !quote.ref.trim() || !quoteDoc.length}
              onClick={() =>
                act
                  .run(
                    () =>
                      api.purStep(r.id, 'quote', {
                        supplierId: quote.supplierId,
                        amount: Number(quote.amount),
                        ref: quote.ref,
                        proof: quoteDoc,
                      }),
                    'Quote added with the supplier’s document.',
                  )
                  .then((x) => {
                    if (x) {
                      setQuote({ supplierId: '', amount: '', ref: '' });
                      setQuoteDoc([]);
                    }
                  })
              }
            >
              Add quote
            </button>
          </div>
          <ProofPicker site={null} refText={r.ref} items={quoteDoc} onChange={setQuoteDoc} documentsOnly required />
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <Named label="Online source">
              <input
                className="input"
                aria-label="Online source"
                placeholder="Website or marketplace (Shopee, Lazada…)"
                value={online.source}
                onChange={(e) => setOnline({ ...online, source: e.target.value })}
              />
            </Named>
            <Named label="Listing link or ref">
              <input
                className="input"
                aria-label="Listing link or ref"

                value={online.ref}
                onChange={(e) => setOnline({ ...online, ref: e.target.value })}
              />
            </Named>
            <Named label="Online price for the same items">
              <input
                className="input"
                aria-label="Online price for the same items"
                placeholder="Price for the same items"
                inputMode="decimal"
                value={online.amount}
                onChange={(e) => setOnline({ ...online, amount: e.target.value })}
              />
            </Named>
            <button
              className="btn btn-sm"
              disabled={act.busy || !online.source.trim() || !online.ref.trim() || !online.amount || !onlineDoc.length}
              onClick={() =>
                act
                  .run(
                    () =>
                      api.purStep(r.id, 'online', {
                        source: online.source,
                        ref: online.ref,
                        amount: Number(online.amount),
                        proof: onlineDoc,
                      }),
                    'Online price recorded with its screenshot.',
                  )
                  .then((x) => {
                    if (x) {
                      setOnline({ source: '', ref: '', amount: '' });
                      setOnlineDoc([]);
                    }
                  })
              }
            >
              Add online price
            </button>
          </div>
          <ProofPicker site={null} refText={r.ref} items={onlineDoc} onChange={setOnlineDoc} documentsOnly required />
          <Help className="muted small">Each quote needs the supplier’s quotation and each online price a screenshot of the listing.</Help>
          <div className="muted small">
            {r.quotes.length} of {data.rule.quotesNeeded} quotes ·{' '}
            {(r.online ?? []).length ? 'online price checked' : 'online price not checked yet'}
          </div>
          {r.status === 'quoting' && (r.quotes.length > 0 || (data.onlineBuyMax != null && (r.online ?? []).length > 0)) && (
            <div style={{ display: 'grid', gap: 6 }}>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <Named label="Chosen quote">
                  <select className="input" aria-label="Chosen quote" value={chosen} onChange={(e) => setChosen(e.target.value)}>
                    {r.quotes.map((q) => (
                      <option key={q.supplierId} value={q.supplierId}>
                        {sup(q.supplierId)} {rm(q.amount)}
                      </option>
                    ))}
                    {data.onlineBuyMax != null &&
                      (r.online ?? []).map((o, i) => (
                        <option key={`online:${i}`} value={`online:${i}`}>
                          Buy online: {o.source} {rm(o.amount)}
                        </option>
                      ))}
                  </select>
                </Named>
                <Named label="Reason">
                  <input
                    className="input"
                    aria-label="Reason"
                    placeholder="Reason if not the lowest"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
                </Named>
                {!chosen.startsWith('online:') && (
                  <Named label="Reason if dearer than online">
                    <input
                      className="input"
                      aria-label="Reason if dearer than online"
                      placeholder={`Reason if over ${data.rule.onlineTolerancePct}% above online`}
                      value={onlineReason}
                      onChange={(e) => setOnlineReason(e.target.value)}
                    />
                  </Named>
                )}
              </div>
              {chosen.startsWith('online:') && (
                <div className="muted small">
                  Buying online is allowed up to {rm(data.onlineBuyMax ?? 0)}. Finance approves the payment before you order, and the
                  platform receipt is attached when the invoice is matched.
                </div>
              )}
              <label className="small row" style={{ gap: 6, alignItems: 'center' }}>
                <input type="checkbox" aria-label="Urgent" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} />
                Urgent: the COO approves alone and the quotes follow within {data.rule.urgentQuotesWorkingDays} working days
              </label>
              {urgent && (
                <Named label="Why urgent">
                  <input
                    className="input"
                    aria-label="Why urgent"
                    placeholder="Why it is urgent (needed)"
                    value={urgentWhy}
                    onChange={(e) => setUrgentWhy(e.target.value)}
                  />
                </Named>
              )}
              <div className="row" style={{ gap: 6 }}>
                <button
                  className="btn btn-sm btn-primary"
                  disabled={act.busy || !chosen || (urgent && urgentWhy.trim().length < 3)}
                  onClick={() =>
                    act.run(
                      () =>
                        api.purStep(r.id, 'submit', {
                          ...(chosen.startsWith('online:') ? { online: Number(chosen.slice(7)) } : { supplierId: chosen, onlineReason }),
                          note,
                          ...(urgent ? { urgent: true, urgentReason: urgentWhy } : {}),
                        }),
                      urgent ? 'Sent to the COO as urgent.' : 'Sent for approval.',
                    )
                  }
                >
                  Send for approval
                </button>
              </div>
            </div>
          )}
        </>
      )}
      {row.canCancel && <PurCancel id={r.id} ordered={r.status === 'ordered'} />}
      <PurReturns row={row} />
      {row.canApprove && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <Named label="Note">
            <input
              className="input"
              aria-label="Note"
              placeholder="Comment (needed to approve or reject)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Named>
          <button
            className="btn btn-sm btn-primary"
            disabled={act.busy || !note.trim()}
            onClick={() =>
              act.run(
                () => api.purStep(r.id, 'approve', { note }),
                row.nextTier === 'inventory' ? 'Checked; it goes to the COO.' : 'Approved.',
              )
            }
          >
            {row.nextTier === 'inventory' ? 'Checked, send to the COO' : 'Approve'}
          </button>
          <button
            className="btn btn-sm btn-decide-no"
            disabled={act.busy || !note.trim()}
            onClick={() => act.run(() => api.purStep(r.id, 'reject', { note }), 'Rejected.')}
          >
            Reject
          </button>
        </div>
      )}
      {row.canReopen && <Reopen r={r} />}
      {row.canPayOnline && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <Named label="Payment comment">
            <input
              className="input"
              aria-label="Payment comment"
              placeholder="Comment (needed)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Named>
          <button
            className="btn btn-sm btn-primary btn-decide-yes"
            disabled={act.busy || !note.trim()}
            onClick={() => act.run(() => api.purStep(r.id, 'pay_online', { note }), 'Online payment approved.')}
          >
            Approve paying the online platform
          </button>
        </div>
      )}
      {row.canSeeUrgent && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <Named label="CEO note">
            <input
              className="input"
              aria-label="CEO note"
              placeholder="Note (optional)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Named>
          <button
            className="btn btn-sm"
            disabled={act.busy}
            onClick={() => act.run(() => api.purStep(r.id, 'urgent_seen', { note }), 'Marked as seen.')}
          >
            Seen
          </button>
        </div>
      )}
      {proc && r.status === 'approved' && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <Named label="PO number">
            <input
              className="input"
              aria-label="PO number"
              placeholder="Purchase order number"
              value={po}
              onChange={(e) => setPo(e.target.value)}
            />
          </Named>
          <label className="small">
            Delivery promised by{' '}
            <input className="input" type="date" aria-label="Delivery promised by" value={due} onChange={(e) => setDue(e.target.value)} />
          </label>
          <button
            className="btn btn-sm"
            disabled={act.busy || !po.trim()}
            onClick={() =>
              act.run(
                () => api.purStep(r.id, 'order', { ref: po, ...(due ? { expectedOn: due } : {}) }),
                'Order recorded. Download the Purchase Order to send to the supplier.',
              )
            }
          >
            Order placed
          </button>
        </div>
      )}
      {row.role === 'store' && r.status === 'ordered' && row.canWork && (
        <div style={{ display: 'grid', gap: 6 }}>
          {r.lines.map((l, i) => (
            <div key={i} className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <span className="small" style={{ minWidth: 140 }}>
                {l.item} (ordered {l.qty})
              </span>
              <input
                className="input"
                aria-label={`Received ${l.item}`}
                placeholder="Received"
                inputMode="numeric"
                value={qty[i]}
                onChange={(e) => setQty(qty.map((x, j) => (j === i ? e.target.value : x)))}
              />
              <Named label={`Damaged ${l.item}`}>
                <input
                  className="input"
                  aria-label={`Damaged ${l.item}`}
                  placeholder="Of them damaged"
                  inputMode="numeric"
                  value={bad[i].damaged}
                  onChange={(e) => setBad(bad.map((x, j) => (j === i ? { ...x, damaged: e.target.value } : x)))}
                />
              </Named>
              <Named label={`Wrong item ${l.item}`}>
                <input
                  className="input"
                  aria-label={`Wrong item ${l.item}`}
                  placeholder="Of them wrong item"
                  inputMode="numeric"
                  value={bad[i].wrong}
                  onChange={(e) => setBad(bad.map((x, j) => (j === i ? { ...x, wrong: e.target.value } : x)))}
                />
              </Named>
            </div>
          ))}
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <Named label="Supplier DO number">
              <input
                className="input"
                aria-label="Supplier DO number"
                placeholder="Supplier's delivery order (DO) number"
                value={doNo}
                onChange={(e) => setDoNo(e.target.value)}
              />
            </Named>
            <Named label="Receipt note">
              <input
                className="input"
                aria-label="Receipt note"
                placeholder="What is wrong with damaged or wrong pieces"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </Named>
          </div>
          <ProofPicker site={null} refText={r.ref} items={doDoc} onChange={setDoDoc} documentsOnly required />
          <Help className="muted small">
            Attach a photo or scan of the supplier's DO. Only good pieces go into the store; damaged and wrong pieces go back to the
            supplier.
          </Help>
          <div className="row" style={{ gap: 6 }}>
            <button
              className="btn btn-sm btn-primary"
              disabled={act.busy || !doNo.trim() || !doDoc.length}
              onClick={() =>
                act.run(
                  () =>
                    api.purStep(r.id, 'receive', {
                      qty: qty.map(Number),
                      note,
                      ref: doNo,
                      proof: doDoc,
                      condition: bad.map((b) => ({ damaged: Number(b.damaged || 0), wrong: Number(b.wrong || 0), note })),
                    }),
                  'Goods received.',
                )
              }
            >
              Goods received
            </button>
          </div>
        </div>
      )}
      {row.role !== 'store' && r.status === 'ordered' && <div className="muted small">A storekeeper counts and receives the goods.</div>}
      {row.canFinance && (
        <>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <Named label="Invoice number">
              <input
                className="input"
                aria-label="Invoice number"

                value={inv.number}
                onChange={(e) => setInv({ ...inv, number: e.target.value })}
              />
            </Named>
            <Named label="Invoice amount">
              <input
                className="input"
                aria-label="Invoice amount"

                inputMode="decimal"
                value={inv.amount}
                onChange={(e) => setInv({ ...inv, amount: e.target.value })}
              />
            </Named>
            {r.chosenOnline == null && (
              <>
                <Named label="e-Invoice UUID">
                  <input
                    className="input"
                    aria-label="e-Invoice UUID"
                    placeholder="e-Invoice UUID (MyInvois)"
                    value={inv.eInvoiceUuid}
                    onChange={(e) => setInv({ ...inv, eInvoiceUuid: e.target.value })}
                  />
                </Named>
                <EInvoiceScan onValue={(uuid) => setInv((cur) => ({ ...cur, eInvoiceUuid: uuid }))} />
              </>
            )}
            <button
              className="btn btn-sm"
              disabled={
                act.busy || !inv.number.trim() || !inv.amount || (r.chosenOnline != null && !receipt.length && !r.receiptDocIds?.length)
              }
              onClick={() =>
                act.run(
                  () => api.purStep(r.id, 'invoice', { ...inv, amount: Number(inv.amount), ...(receipt.length ? { proof: receipt } : {}) }),
                  'Invoice matched.',
                )
              }
            >
              Match invoice
            </button>
          </div>
          {r.chosenOnline != null && (
            <>
              <Help className="muted small">
                Bought online: attach the platform's receipt or order confirmation instead of an e-Invoice.
              </Help>
              <ProofPicker site={null} refText={r.ref} items={receipt} onChange={setReceipt} documentsOnly required />
            </>
          )}
          {r.match?.ok && (
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <Named label="SQL Account ref">
                <input
                  className="input"
                  aria-label="SQL Account ref"
                  placeholder="SQL Account purchase invoice no."
                  value={sqlRef}
                  onChange={(e) => setSqlRef(e.target.value)}
                />
              </Named>
              <button
                className="btn btn-sm btn-primary"
                disabled={act.busy || !sqlRef.trim()}
                onClick={() => act.run(() => api.purStep(r.id, 'post', { sqlRef }), 'Recorded as entered in SQL Account.')}
              >
                Entered in SQL Account
              </button>
            </div>
          )}
        </>
      )}
      <ErrorNotice error={act.error} />
    </div>
  );
}

function NewRequest({ data, onDone, initial }: { data: PurBoard; onDone: () => void; initial?: BuyMore | null }) {
  const act = useAction();
  const companies = companiesOf(data);
  const [companyId, setCompanyId] = useState(initial?.companyId ?? companies[0]?.id ?? '');
  const [title, setTitle] = useState(
    initial ? (initial.lines.length === 1 ? `Restock ${initial.lines[0].item}` : `Restock ${initial.lines.length} store items`) : '',
  );
  const [category, setCategory] = useState<PurCategory>('UNIFORM');
  const [lines, setLines] = useState<{ item: string; stockItemId: string; qty: string; unitPrice: string }[]>(
    initial?.lines.length
      ? initial.lines.map((l) => ({
          item: l.item,
          stockItemId: l.stockItemId,
          qty: l.qty == null ? '' : String(l.qty),
          unitPrice: l.unitPrice == null ? '' : String(l.unitPrice),
        }))
      : [{ item: '', stockItemId: '', qty: '', unitPrice: '' }],
  );
  const stock = data.stock.filter((s) => s.item.companyId === companyId);
  const input: PurRequestInput = {
    title,
    category,
    lines: lines.map((l) => ({ item: l.item, stockItemId: l.stockItemId || null, qty: Number(l.qty), unitPrice: Number(l.unitPrice) })),
  };
  return (
    <div className="panel" style={{ display: 'grid', gap: 6, marginBottom: 8 }}>
      {companies.length > 1 && (
        <Named label="Company">
          <select className="input" aria-label="Company" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Named>
      )}
      <Named label="What is being bought">
        <input
          className="input"
          aria-label="What is being bought"
          placeholder="What is being bought, and why"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </Named>
      <Named label="Category">
        <select className="input" aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value as PurCategory)}>
          {Object.entries(CATEGORY).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </Named>
      {lines.map((l, i) => {
        const set = (patch: Partial<typeof l>) => setLines(lines.map((x, j) => (j === i ? { ...x, ...patch } : x)));
        return (
          <div key={i} className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <Named label="Store item">
              <select
                className="input"
                aria-label="Store item"
                value={l.stockItemId}
                onChange={(e) => {
                  const it = stock.find((s) => s.item.id === e.target.value)?.item;
                  set({ stockItemId: e.target.value, item: it ? `${it.name}${it.size ? ` ${it.size}` : ''}` : l.item });
                }}
              >
                <option value="">Not a store item</option>
                {stock.map((s) => (
                  <option key={s.item.id} value={s.item.id}>
                    {s.item.name}
                    {s.item.size ? ` ${s.item.size}` : ''}
                  </option>
                ))}
              </select>
            </Named>
            <Named label="Item">
              <input className="input" aria-label="Item" value={l.item} onChange={(e) => set({ item: e.target.value })} />
            </Named>
            <Named label="Quantity">
              <input
                className="input"
                aria-label="Quantity"
                placeholder="Qty"
                inputMode="numeric"
                value={l.qty}
                onChange={(e) => set({ qty: e.target.value })}
              />
            </Named>
            <Named label="Estimated unit price">
              <input
                className="input"
                aria-label="Estimated unit price"
                placeholder="Est. unit price"
                inputMode="decimal"
                value={l.unitPrice}
                onChange={(e) => set({ unitPrice: e.target.value })}
              />
            </Named>
          </div>
        );
      })}
      {initial && (
        <div className="muted small">
          Filled from the low-stock {initial.lines.length === 1 ? 'row' : 'rows'}. Check the quantity and price; nothing is bought until it
          is quoted and approved.
        </div>
      )}
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <button className="btn btn-sm" onClick={() => setLines([...lines, { item: '', stockItemId: '', qty: '', unitPrice: '' }])}>
          Add line
        </button>
        {initial && (
          <button className="btn btn-sm" onClick={onDone}>
            Cancel
          </button>
        )}
        <button
          className="btn btn-sm btn-primary"
          disabled={act.busy || !companyId || !title.trim()}
          onClick={() =>
            act
              .run(() => api.raisePurRequest(companyId, input), 'Purchase raised. Add the quotes next.')
              .then((x) => {
                if (x) onDone();
              })
          }
        >
          Raise purchase
        </button>
      </div>
      <ErrorNotice error={act.error} />
    </div>
  );
}

function Suppliers({ data }: { data: PurBoard }) {
  const [form, setForm] = useState(false);
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Approved suppliers</h3>
        {isProc(data.roles) && (
          <button className="btn btn-sm" onClick={() => setForm(!form)}>
            Add supplier
          </button>
        )}
      </div>
      <Help className="muted small">
        A supplier can quote only when Finance has verified its bank account against a bank letter, it has signed a conflict-of-interest
        declaration and the anti-bribery acknowledgement (MACC Act s.17A), and its yearly review is current. New suppliers go on one group
        list: Finance checks them once and every company can buy from them.
      </Help>
      {form && <NewSupplier data={data} onDone={() => setForm(false)} />}
      <div className="list">
        {!data.suppliers.length && <div className="empty">No suppliers yet.</div>}
        {data.suppliers.map((s) => (
          <SupplierLine key={s.supplier.id} s={s} />
        ))}
      </div>
    </section>
  );
}

function SupplierLine({ s: row }: { s: SupRow }) {
  const [checkNote, setCheckNote] = useState('');
  const [formProof, setFormProof] = useState<ProofInput[]>([]);
  const act = useAction();
  const [note, setNote] = useState('');
  const s = row.supplier;
  const [tone, label] = SUP_STATE[row.state];
  const company = row.role === 'proc';
  return (
    <div className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 600 }}>
            {row.companyName}: {s.name}
          </div>
          <div className="muted small">
            SSM {s.ssmNo} · {s.categories.map((c) => CATEGORY[c]).join(', ')} · {s.bank.name} ending {s.bank.account.slice(-4)}
            {s.bank.verifiedOn ? `, verified by ${s.bank.verifiedBy}` : ''} · reviewed {s.reviewedOn ? dateLabel(s.reviewedOn) : 'never'}
          </div>
          {row.missing.length > 0 && <div className="small">Missing: {row.missing.join(', ')}</div>}
          {row.record.orders > 0 && (
            <div className="small">
              Record: {row.record.orders} order{row.record.orders === 1 ? '' : 's'} · delivered on time {row.record.onTime}, late{' '}
              {row.record.late}
              {row.record.noDate ? `, no promised date ${row.record.noDate}` : ''}
              {row.record.lateOpen ? ` · ${row.record.lateOpen} open past the date` : ''} · {row.record.damaged} damaged and{' '}
              {row.record.wrong} wrong of {row.record.pieces} pieces
              {row.record.mismatches ? ` · ${row.record.mismatches} invoice mismatch${row.record.mismatches === 1 ? '' : 'es'}` : ''}
            </div>
          )}
          {s.blocked && (
            <div className="small">
              Blocked by {s.blocked.by}: {s.blocked.note}
            </div>
          )}
        </div>
        <Chip tone={tone}>{label}</Chip>
      </div>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        {row.role === 'finance' && (!s.bank.verifiedOn || (!s.blocked && row.state !== 'approved')) && (
          <Named label="Check comment">
            <input
              className="input"
              aria-label="Check comment"
              placeholder="Comment (needed to verify or review; a short one is fine)"
              value={checkNote}
              onChange={(e) => setCheckNote(e.target.value)}
            />
          </Named>
        )}
        {row.role === 'finance' && !s.bank.verifiedOn && (
          <button
            className="btn btn-sm"
            disabled={act.busy || !checkNote.trim()}
            onClick={() => act.run(() => api.purSupplierStep(s.id, 'verify_bank', checkNote), 'Bank account verified.')}
          >
            Bank verified against bank letter
          </button>
        )}
        {company && !s.blocked && (!s.coiDeclaredOn || !s.abcAckOn) && (
          // Recheck T20 (28 Nov 2026): each date is set only with the supplier's signed form attached.
          <ProofPicker site={null} refText={`Supplier ${s.name}: signed form`} items={formProof} onChange={setFormProof} documentsOnly />
        )}
        {company && !s.blocked && !s.coiDeclaredOn && (
          <button
            className="btn btn-sm"
            disabled={act.busy || !formProof.length}
            onClick={() => act.run(() => api.purSupplierStep(s.id, 'coi', '', formProof), 'Conflict-of-interest declaration recorded.')}
          >
            Conflict declaration received
          </button>
        )}
        {company && !s.blocked && !s.abcAckOn && (
          <button
            className="btn btn-sm"
            disabled={act.busy || !formProof.length}
            onClick={() => act.run(() => api.purSupplierStep(s.id, 'abc', '', formProof), 'Anti-bribery acknowledgement recorded.')}
          >
            Anti-bribery signed
          </button>
        )}
        {row.role === 'finance' && !s.blocked && row.state !== 'approved' && (
          <button
            className="btn btn-sm"
            disabled={act.busy || !s.coiDeclaredOn || !s.abcAckOn || !checkNote.trim()}
            title={!s.coiDeclaredOn || !s.abcAckOn ? 'Procurement records the declarations first' : undefined}
            onClick={() => act.run(() => api.purSupplierStep(s.id, 'review', checkNote), 'Yearly review recorded.')}
          >
            Yearly review done (Finance)
          </button>
        )}
        {(row.role === 'finance' || row.role === 'manager' || row.role === 'proc') && !s.blocked && (
          <>
            <Named label="Reason to block">
              <input className="input" aria-label="Reason to block" value={note} onChange={(e) => setNote(e.target.value)} />
            </Named>
            <button
              className="btn btn-sm"
              disabled={act.busy || !note.trim()}
              onClick={() => act.run(() => api.purSupplierStep(s.id, 'block', note), 'Supplier blocked.')}
            >
              Block
            </button>
          </>
        )}
        {row.role === 'finance' && s.blocked && (
          <button
            className="btn btn-sm"
            disabled={act.busy}
            onClick={() => act.run(() => api.purSupplierStep(s.id, 'unblock', ''), 'Supplier unblocked.')}
          >
            Unblock
          </button>
        )}
      </div>
      <ErrorNotice error={act.error} />
    </div>
  );
}

function NewSupplier({ data, onDone }: { data: PurBoard; onDone: () => void }) {
  const act = useAction();
  const companies = companiesOf(data);
  const [companyId, setCompanyId] = useState(companies[0]?.id ?? '');
  const [f, setF] = useState({
    name: '',
    ssmNo: '',
    bankName: '',
    bankAccount: '',
    coiDeclared: false,
    abcAck: false,
    categories: ['UNIFORM'] as PurCategory[],
  });
  return (
    <div className="panel" style={{ display: 'grid', gap: 6, marginBottom: 8 }}>
      {companies.length > 1 && (
        <Named label="Company">
          <select className="input" aria-label="Company" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Named>
      )}
      <Named label="Supplier name">
        <input className="input" aria-label="Supplier name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      </Named>
      <Named label="SSM number">
        <input className="input" aria-label="SSM number" value={f.ssmNo} onChange={(e) => setF({ ...f, ssmNo: e.target.value })} />
      </Named>
      <Named label="Category">
        <select
          className="input"
          aria-label="Category"
          value={f.categories[0]}
          onChange={(e) => setF({ ...f, categories: [e.target.value as PurCategory] })}
        >
          {Object.entries(CATEGORY).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </Named>
      <Named label="Bank">
        <input className="input" aria-label="Bank" value={f.bankName} onChange={(e) => setF({ ...f, bankName: e.target.value })} />
      </Named>
      <Named label="Bank account number">
        <input
          className="input"
          aria-label="Bank account number"

          inputMode="numeric"
          value={f.bankAccount}
          onChange={(e) => setF({ ...f, bankAccount: e.target.value })}
        />
      </Named>
      <label className="row small" style={{ gap: 6 }}>
        <input type="checkbox" checked={f.coiDeclared} onChange={(e) => setF({ ...f, coiDeclared: e.target.checked })} />{' '}
        Conflict-of-interest declaration signed
      </label>
      <label className="row small" style={{ gap: 6 }}>
        <input type="checkbox" checked={f.abcAck} onChange={(e) => setF({ ...f, abcAck: e.target.checked })} /> Anti-bribery acknowledgement
        signed
      </label>
      <button
        className="btn btn-sm btn-primary"
        disabled={act.busy || !companyId}
        onClick={() =>
          act
            .run(() => api.addPurSupplier(companyId, f), 'Supplier added to the group list. Finance verifies the bank account next.')
            .then((x) => {
              if (x) onDone();
            })
        }
      >
        Add supplier
      </button>
      <ErrorNotice error={act.error} />
    </div>
  );
}

function GoodwillBilling({ data }: { data: PurBoard }) {
  if (!data.billing.length) return null;
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Goodwill Empire billing to companies (draft for Finance)</h3>
      </div>
      <Help className="muted small">
        Rental is counted for items a company's guard holds at month end; a sale is counted in the month the guard acknowledges it. Items
        still on their way to the guard are not billed yet. This is not an invoice or a payment.
      </Help>
      {data.billing.map((b) => (
        <div key={b.month} style={{ marginBottom: 12 }}>
          <h4>{b.month}</h4>
          {b.companies.length === 0 ? (
            <p className="muted small">Nothing to bill.</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Company</th>
                  <th>Items</th>
                  <th className="num">Total (RM)</th>
                </tr>
              </thead>
              <tbody>
                {b.companies.map((c) => (
                  <tr key={c.companyId}>
                    <td>{c.companyName}</td>
                    <td className="small">
                      {c.lines
                        .map(
                          (l) =>
                            `${l.qty} x ${l.itemName} (${l.kind === 'rental' ? 'rental' : 'sale'}${l.unit == null ? ', price not set' : ''})`,
                        )
                        .join('; ')}
                      {c.notYetReceived > 0 && (
                        <span className="muted">
                          {c.lines.length ? ' · ' : ''}
                          {c.notYetReceived} on the way to the guard, not billed
                        </span>
                      )}
                    </td>
                    <td className="num">
                      {c.total.toFixed(2)}
                      {c.missingPrices > 0 && (
                        <>
                          {' '}
                          <Chip tone="warn">
                            {c.missingPrices} price{c.missingPrices > 1 ? 's' : ''} missing
                          </Chip>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ))}
    </section>
  );
}

/**
 * Goodwill prices and stock by price (Fauzan, 23 Nov 2026): the Inventory Manager sets the prices, the Finance Director
 * may too; each item shows its unit cost, stock value and margin; selling at or below cost waits for the FD.
 */
function GoodwillPrices({ data }: { data: PurBoard }) {
  const act = useAction();
  const [open, setOpen] = useState<string | null>(null);
  const [f, setF] = useState({ charge: '' as '' | 'rental' | 'sale', rentalMonthly: '', salePrice: '', unitCost: '', reason: '' });
  const [why, setWhy] = useState('');
  if (!data.canSetGoodwillPrices && !data.canApproveBelowCost) return null;
  const rows = data.stock.filter((r) => r.item.companyId === 'goodwill' && !r.item.kitParts?.length);
  const rm = (n: number | null | undefined) => (n == null ? 'not set' : `RM${n.toFixed(2)}`);
  const v = data.goodwillStockValue;
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Goodwill prices and stock value</h3>
      </div>
      <p className="muted small">
        Stock value {rm(v.value)}
        {v.noCost > 0 && ` (${v.noCost} item(s) in stock with no cost yet, not counted)`}. Cost comes from the purchase orders received, or
        is entered with a reason for opening stock. Selling at or below cost needs the Finance Director. Each change is kept in the audit
        log.
      </p>
      {rows.length === 0 ? (
        <p className="muted small">No Goodwill store items yet.</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Item</th>
              <th className="num">Unit cost</th>
              <th className="num">Stock value</th>
              <th>Charged as</th>
              <th className="num">Rental a month</th>
              <th className="num">Sale</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map(({ item }) => {
              const margin = item.salePrice != null && item.unitCost != null ? item.salePrice - item.unitCost : null;
              const p = item.pendingSale;
              return (
                <tr key={item.id}>
                  <td>
                    {item.name}
                    {item.priceSet && (
                      <div className="muted small">
                        Price by {item.priceSet.by}: {item.priceSet.reason}
                      </div>
                    )}
                    {item.belowCostOk && (
                      <div className="small">
                        <Chip tone="warn">Below cost, approved by {item.belowCostOk.by}</Chip>
                      </div>
                    )}
                  </td>
                  <td className="num">{rm(item.unitCost)}</td>
                  <td className="num">{item.unitCost == null ? 'not known' : rm(item.onHand * item.unitCost)}</td>
                  <td>{item.charge ?? 'not set'}</td>
                  <td className="num">{rm(item.rentalMonthly)}</td>
                  <td className="num">
                    {rm(item.salePrice)}
                    {margin != null && (
                      <div className={margin > 0 ? 'muted small' : 'small'}>
                        {margin > 0 ? `profit ${rm(margin)}` : `loss ${rm(-margin)}`}
                      </div>
                    )}
                  </td>
                  <td>
                    {p && (
                      <div className="stack" style={{ minWidth: 220 }}>
                        <Chip tone="warn">
                          Waiting for the FD: sale {rm(p.salePrice)}, cost {rm(p.unitCost)} ({p.by})
                        </Chip>
                        {data.canApproveBelowCost && (
                          <>
                            <input placeholder="Reason" value={why} onChange={(e) => setWhy(e.target.value)} />
                            <div className="row">
                              <button
                                className="btn btn-sm btn-primary btn-decide-yes"
                                disabled={act.busy}
                                onClick={() => act.run(() => api.decideGoodwillSale(item.id, { approve: true, reason: why }), 'Approved.')}
                              >
                                Approve
                              </button>
                              <button
                                className="btn btn-sm btn-decide-no"
                                disabled={act.busy}
                                onClick={() => act.run(() => api.decideGoodwillSale(item.id, { approve: false, reason: why }), 'Refused.')}
                              >
                                Reject
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    )}
                    {data.canSetGoodwillPrices &&
                      (open === item.id ? (
                        <div className="stack" style={{ minWidth: 220 }}>
                          <select value={f.charge} onChange={(e) => setF({ ...f, charge: e.target.value as '' | 'rental' | 'sale' })}>
                            <option value="">Charged as (keep)</option>
                            <option value="rental">Rental</option>
                            <option value="sale">Sale</option>
                          </select>
                          <input
                            inputMode="decimal"
                            placeholder="Rental a month (RM)"
                            value={f.rentalMonthly}
                            onChange={(e) => setF({ ...f, rentalMonthly: e.target.value })}
                          />
                          <input
                            inputMode="decimal"
                            placeholder="Sale price (RM)"
                            value={f.salePrice}
                            onChange={(e) => setF({ ...f, salePrice: e.target.value })}
                          />
                          <input
                            inputMode="decimal"
                            placeholder="Unit cost (RM), opening stock"
                            value={f.unitCost}
                            onChange={(e) => setF({ ...f, unitCost: e.target.value })}
                          />
                          <input placeholder="Reason" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} />
                          <button
                            className="btn btn-sm btn-primary"
                            disabled={act.busy}
                            onClick={() =>
                              act
                                .run(
                                  () =>
                                    api.setGoodwillPrice(item.id, {
                                      ...(f.charge ? { charge: f.charge } : {}),
                                      rentalMonthly: f.rentalMonthly === '' ? null : Number(f.rentalMonthly),
                                      salePrice: f.salePrice === '' ? null : Number(f.salePrice),
                                      ...(f.unitCost === (item.unitCost == null ? '' : String(item.unitCost))
                                        ? {}
                                        : { unitCost: f.unitCost === '' ? null : Number(f.unitCost) }),
                                      reason: f.reason,
                                    }),
                                  'Saved.',
                                )
                                .then((x) => {
                                  if (x) setOpen(null);
                                })
                            }
                          >
                            Save
                          </button>
                        </div>
                      ) : (
                        <button
                          className="btn btn-sm"
                          onClick={() => {
                            setF({
                              charge: '',
                              rentalMonthly: item.rentalMonthly == null ? '' : String(item.rentalMonthly),
                              salePrice: item.salePrice == null ? '' : String(item.salePrice),
                              unitCost: item.unitCost == null ? '' : String(item.unitCost),
                              reason: '',
                            });
                            setOpen(item.id);
                          }}
                        >
                          Set price
                        </button>
                      ))}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <ErrorNotice error={act.error} />
    </section>
  );
}

/**
 * D4 (Fauzan, 23 Nov 2026): the Inventory Manager links a store item to a serial item type in the item register, so each
 * unit received gets its own ID. The store keeps the quantity and the money.
 */
function SkuLink({ item, skus }: { item: PurBoard['stock'][number]['item']; skus: PurBoard['serialSkus'] }) {
  const act = useAction();
  const [open, setOpen] = useState(false);
  const [sku, setSku] = useState(item.itemSkuId ?? '');
  const [why, setWhy] = useState('');
  if (!open)
    return (
      <button className="btn btn-sm" style={{ marginTop: 4 }} onClick={() => setOpen(true)}>
        {item.itemSkuId ? 'Item register link' : 'Link to item register'}
      </button>
    );
  return (
    <div style={{ display: 'grid', gap: 4, marginTop: 4 }}>
      <Named label={`Item register type for ${item.name}`}>
        <select className="input" aria-label={`Item register type for ${item.name}`} value={sku} onChange={(e) => setSku(e.target.value)}>
          <option value="">Not linked</option>
          {skus.map((k) => (
            <option key={k.id} value={k.id}>
              {k.code} {k.name}
            </option>
          ))}
        </select>
      </Named>
      <Named label="Why the link changes">
        <input
          className="input"
          aria-label="Why the link changes"
          placeholder="Why (needed)"
          value={why}
          onChange={(e) => setWhy(e.target.value)}
        />
      </Named>
      <div className="row" style={{ gap: 4 }}>
        <button
          className="btn btn-sm btn-primary"
          disabled={act.busy || why.trim().length < 3}
          onClick={() =>
            act
              .run(
                () => api.purLinkItemSku(item.id, sku || null, why),
                sku ? 'Linked: each unit received gets an item register ID.' : 'Unlinked.',
              )
              .then((x) => x && setOpen(false))
          }
        >
          Save
        </button>
        <button className="btn btn-sm" disabled={act.busy} onClick={() => setOpen(false)}>
          Close
        </button>
      </div>
      <ErrorNotice error={act.error} />
    </div>
  );
}

type StockRow = PurBoard['stock'][number];
const buyLine = (s: StockRow): BuyLine => ({
  stockItemId: s.item.id,
  item: `${s.item.name}${s.item.size ? ` ${s.item.size}` : ''}`,
  qty: s.buyMore?.qty ?? null,
  unitPrice: s.item.unitCost ?? s.buyMore?.lastPrice ?? null,
});

/**
 * Audit fix B6 (Fauzan, 1 Dec 2026, "Let Prima fill it"): every store item at or below its reorder level, per company,
 * goes into one purchase form at once with the suggested quantity and the last cost. Procurement checks it and raises
 * it; nothing is bought by itself.
 */
function RestockAll({ data, onBuyMore }: { data: PurBoard; onBuyMore: (b: BuyMore) => void }) {
  const low = data.stock.filter((s) => s.buyMore && !s.buyMore.onOrder);
  const ids = [...new Set(low.map((s) => s.item.companyId))];
  if (!ids.length) return null;
  return (
    <section className="panel" data-anchor="restock">
      <div className="panel-head">
        <h3>Restock</h3>
      </div>
      <div className="list">
        {ids.map((id) => {
          const rows = low.filter((s) => s.item.companyId === id);
          return (
            <div key={id} className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center', padding: '6px 12px' }}>
              <span>
                {rows[0].companyName}: {rows.length} {rows.length === 1 ? 'item is' : 'items are'} at or below the reorder level
                <div className="muted small">
                  {rows
                    .slice(0, 4)
                    .map((s) => `${s.item.name}${s.item.size ? ` ${s.item.size}` : ''} (${s.item.onHand})`)
                    .join(' · ')}
                  {rows.length > 4 ? ' · …' : ''}. A blank price is typed in; the quotes set the real price.
                </div>
              </span>
              <button className="btn btn-sm btn-primary" onClick={() => onBuyMore({ companyId: id, lines: rows.map(buyLine) })}>
                Restock all in one purchase ({rows.length})
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Store({ data, onBuyMore }: { data: PurBoard; onBuyMore: (b: BuyMore) => void }) {
  const company = isStore(data.roles);
  return (
    <>
      <GoodwillBilling data={data} />
      <GoodwillPrices data={data} />
      {data.losses.length > 0 && (
        <section className="panel">
          <div className="panel-head">
            <h3>Lost or damaged, waiting for confirmation</h3>
          </div>
          <div className="list">
            {data.losses.map((l) => (
              <LossLine key={l.issue.id} l={l} />
            ))}
          </div>
        </section>
      )}
      {data.toCollect.length > 0 && (
        <section className="panel">
          <div className="panel-head">
            <h3>To collect from people who have left</h3>
          </div>
          <div className="list">
            {data.toCollect.map((t) => (
              <IssueLine key={t.issue.id} t={t} canReturn={company} />
            ))}
          </div>
        </section>
      )}
      {isProc(data.roles) && <RestockAll data={data} onBuyMore={onBuyMore} />}
      <section className="panel">
        <div className="panel-head">
          <h3>Stock</h3>
          <RecordButton kind="stockItem" label="Add store item" />
        </div>
        <div className="table-wrap" tabIndex={0}>
          <table className="table">
            <thead>
              <tr>
                <th>Item</th>
                <th className="num">In store</th>
                <th className="num">With people</th>
                <th>Life so far</th>
                <th>Last count</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.stock.map((s) => (
                <tr key={s.item.id}>
                  <td>
                    {s.item.name}
                    {s.item.size ? ` ${s.item.size}` : ''}
                    {data.roles.length > 1 || !company ? <div className="muted small">{s.companyName}</div> : null}
                    {s.item.itemSkuId && (
                      <div className="muted small">
                        Serial item: each unit received gets an item register ID (
                        {data.serialSkus.find((k) => k.id === s.item.itemSkuId)?.code ?? s.item.itemSkuId})
                      </div>
                    )}
                  </td>
                  <td className="num">
                    {s.item.onHand}
                    {s.low && (
                      <>
                        {' '}
                        <Chip tone="warn">Reorder</Chip>
                      </>
                    )}
                    {s.buyMore && isProc(data.roles) && (
                      <div>
                        <button
                          className="btn btn-sm"
                          title={s.buyMore.why}
                          onClick={() => onBuyMore({ companyId: s.item.companyId, lines: [buyLine(s)] })}
                        >
                          Buy more{s.buyMore.qty ? ` (${s.buyMore.qty})` : ''}
                        </button>
                        {s.buyMore.onOrder && <div className="muted small">Already in {s.buyMore.onOrder}</div>}
                        <div className="muted small">{s.buyMore.why}</div>
                      </div>
                    )}
                  </td>
                  <td className="num">{s.out}</td>
                  <td className="small">
                    {s.item.consumable
                      ? `Bought ${s.life.received} · used ${s.life.issued}`
                      : `Bought ${s.life.received} · issued ${s.life.issued} · back ${s.life.returned} · damaged ${s.life.damaged} · lost ${s.life.lost}`}
                    {s.life.unconfirmed ? ` · ${s.life.unconfirmed} not confirmed` : ''}
                  </td>
                  <td className="small">
                    {s.item.lastCount
                      ? `${dateLabel(s.item.lastCount.on)}, counted ${s.item.lastCount.counted}, witness ${s.item.lastCount.witness}`
                      : 'Never'}
                    {s.item.opening && !s.item.opening.confirmed && (
                      <>
                        {' '}
                        <Chip tone="warn">Opening stock to confirm</Chip>
                      </>
                    )}
                    {s.countDiff !== 0 && (
                      <>
                        {' '}
                        <Chip tone="crit">{s.countDiff > 0 ? `${s.countDiff} more than the record` : `${-s.countDiff} short`}</Chip>
                      </>
                    )}
                    {s.countDue && (
                      <>
                        {' '}
                        <Chip tone="warn">Count due</Chip>
                      </>
                    )}
                  </td>
                  <td>
                    <div className="row" style={{ gap: 4 }}>
                      {company && <CountButton itemId={s.item.id} companyId={s.item.companyId} />}
                      <RecordButton kind="stockItem" id={s.item.id} />
                    </div>
                    {data.canLinkSku && !s.item.kitParts?.length && <SkuLink item={s.item} skus={data.serialSkus} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {companiesOf(data).some((c) => c.id === 'goodwill') && <KitsPanel />}
      {company && companiesOf(data).some((c) => c.id === 'goodwill') && <UniformRequestQueue data={data} />}
      {/* The OGM and the Operations Director monitor the store but may start and confirm site supplies requests (23 Nov 2026). */}
      {companiesOf(data).some((c) => c.id === 'goodwill') && <SiteSuppliesPanel hideIfNothing={!company} />}
      {company && companiesOf(data).some((c) => c.id === 'goodwill') && <InventoryPanel />}
      {company && <IssueForm data={data} />}
      <section className="panel">
        <div className="panel-head">
          <h3>Issued and not yet returned</h3>
        </div>
        <div className="list">
          {!data.issues.length && <div className="empty">Nothing issued.</div>}
          {data.issues.slice(0, 50).map((t) => (
            <IssueLine key={t.issue.id} t={t} canReturn={company} />
          ))}
        </div>
      </section>
    </>
  );
}

function LossLine({ l }: { l: PurBoard['losses'][number] }) {
  const act = useAction();
  const [note, setNote] = useState('');
  const [cause, setCause] = useState('');
  const [photo, setPhoto] = useState<ProofInput[]>([]);
  const r = l.issue.returned!;
  return (
    <div className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
      <div style={{ fontWeight: 600 }}>
        {l.issue.personName}: {l.issue.qty} x {l.itemName} {r.condition}
      </div>
      <div className="muted small">
        {l.companyName} · recorded by {r.by} {dateLabel(r.at.slice(0, 10))}
        {r.note ? ` · ${r.note}` : ''}
      </div>
      {l.canConfirm ? (
        <>
          <Named label="Note">
            <input
              className="input"
              aria-label="Note"
              placeholder="Note (needed to refuse)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Named>
          <label className="small">
            Cause (Part U17){' '}
            <select className="select" aria-label="Cause" value={cause} onChange={(e) => setCause(e.target.value)}>
              <option value="">Not given</option>
              <option value="WEAR">Normal wear</option>
              <option value="ACCIDENT">Accident</option>
              <option value="NEGLIGENCE">Negligence (charged on next pay, HR reviews)</option>
              <option value="MISUSE">Misuse (charged on next pay, HR reviews)</option>
              <option value="UNKNOWN">Unknown</option>
            </select>
          </label>
          {(cause === 'NEGLIGENCE' || cause === 'MISUSE') && (
            <>
              <span className="muted small">
                Employment Act 1955 s.24: a damage deduction generally needs the worker’s written agreement or the Labour Director General’s
                permission; HR reviews it before the pay run.
              </span>
              <ProofPicker site={null} refText="Photo of the damage" items={photo} onChange={setPhoto} documentsOnly />
            </>
          )}
          <div className="row" style={{ gap: 6 }}>
            <button
              className="btn btn-sm btn-primary"
              disabled={act.busy || !note.trim()}
              onClick={() =>
                act.run(() => api.confirmStockLoss(l.issue.id, true, note, { ...(cause ? { cause } : {}), photo }), 'Loss confirmed.')
              }
            >
              Confirm
            </button>
            <button
              className="btn btn-sm btn-decide-no"
              disabled={act.busy || !note.trim()}
              onClick={() =>
                act.run(
                  () => api.confirmStockLoss(l.issue.id, false, note),
                  'Refused: the item is back on the person until it is returned.',
                )
              }
            >
              Reject
            </button>
          </div>
        </>
      ) : (
        <div className="muted small">Waiting for the company manager. The storekeeper never closes a loss alone.</div>
      )}
      <ErrorNotice error={act.error} />
    </div>
  );
}

function CountButton({ itemId, companyId }: { itemId: string; companyId: string }) {
  const act = useAction();
  const [open, setOpen] = useState(false);
  const [counted, setCounted] = useState('');
  const [witness, setWitness] = useState(emptyWitness);
  if (!open)
    return (
      <button className="btn btn-sm" onClick={() => setOpen(true)}>
        Count
      </button>
    );
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 220 }}>
      <Named label="Counted">
        <input
          className="input num"
          aria-label="Counted"
          placeholder="Counted on the shelf"
          inputMode="numeric"
          value={counted}
          onChange={(e) => setCounted(e.target.value)}
        />
      </Named>
      <WitnessField id={`cnt-${itemId}`} companyId={companyId} value={witness} onChange={setWitness} />
      <button
        className="btn btn-sm btn-primary"
        disabled={act.busy || counted === ''}
        onClick={() =>
          act
            .run(() => api.stockCount(itemId, Number(counted), witness), 'Count recorded. A difference stays shown until it is explained.')
            .then((x) => {
              if (x) setOpen(false);
            })
        }
      >
        Record count
      </button>
      <ErrorNotice error={act.error} />
    </div>
  );
}

type Issue = PurBoard['issues'][number]['issue'];

/** Where a Goodwill item is on its way to the guard (Fauzan, 2 Nov 2026). */
function handoverStage(i: Issue): string {
  const h = i.handover;
  if (!h) return '';
  if (i.acknowledged) return 'Guard has it';
  if (!h.om) return `With the store, waiting for ${h.omName}`;
  if (h.patrol && !h.patrol.step) return `With ${h.omName}, waiting for ${h.patrol.name}`;
  return `With ${h.patrol ? h.patrol.name : h.omName}, waiting for ${i.personName}`;
}

function handoverText(i: Issue): string {
  const h = i.handover!;
  const d = (at: string) => dateLabel(at.slice(0, 10));
  return [
    `OM ${h.omName}${h.om ? ` received ${d(h.om.at)}` : ' not yet'}`,
    h.patrol ? `patrolling officer ${h.patrol.name}${h.patrol.step ? ` signed ${d(h.patrol.step.at)}` : ' not yet'}` : '',
    `guard${i.acknowledged && i.confirmedAt ? ` signed ${d(i.confirmedAt)}` : ' not yet'}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

function IssueLine({ t, canReturn }: { t: PurBoard['issues'][number]; canReturn: boolean }) {
  const act = useAction();
  const [condition, setCondition] = useState<'good' | 'worn' | 'damaged' | 'lost'>('good');
  const [note, setNote] = useState('');
  const [open, setOpen] = useState(false);
  const [proof, setProof] = useState(false);
  return (
    <div className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 600 }}>
            {t.issue.personName}: {t.issue.qty} x {t.itemName}
          </div>
          <div className="muted small">
            {t.companyName} · issued {dateLabel(t.issue.issuedAt.slice(0, 10))} by {t.issue.issuedBy}
            {t.issue.serial ? ` · serial ${t.issue.serial}` : ''}
            {t.issue.acknowledged && t.issue.confirmedAt ? ` · confirmed ${dateLabel(t.issue.confirmedAt.slice(0, 10))}` : ''}
          </div>
          {t.issue.handover && <div className="muted small">{handoverText(t.issue)}</div>}
          {t.issue.disputed && <div className="small">The person says: {t.issue.disputed.note}</div>}
        </div>
        {t.issue.disputed ? (
          <Chip tone="crit">Disputed</Chip>
        ) : !t.issue.acknowledged ? (
          <Chip tone="warn">{t.issue.handover ? handoverStage(t.issue) : 'Not confirmed'}</Chip>
        ) : (
          <Chip tone="ok">Confirmed</Chip>
        )}
        {t.issue.handover && (
          <button className="btn btn-sm" aria-expanded={proof} onClick={() => setProof(!proof)}>
            Proof
          </button>
        )}
        {canReturn && (
          <button className="btn btn-sm btn-decide-no" onClick={() => setOpen(!open)}>
            Send back
          </button>
        )}
      </div>
      {proof && <DeliveryProofPanel issueId={t.issue.id} />}
      {open && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <Named label="Condition">
            <select
              className="input"
              aria-label="Condition"
              value={condition}
              onChange={(e) => setCondition(e.target.value as typeof condition)}
            >
              <option value="good">Good</option>
              <option value="worn">Worn</option>
              <option value="damaged">Damaged</option>
              <option value="lost">Lost</option>
            </select>
          </Named>
          <Named label="What happened">
            <input
              className="input"
              aria-label="What happened"
              placeholder="What happened (damaged or lost)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Named>
          <button
            className="btn btn-sm"
            disabled={act.busy}
            onClick={() => act.run(() => api.stockReturn(t.issue.id, condition, note), 'Return recorded. Nothing is charged to the guard.')}
          >
            Record return
          </button>
        </div>
      )}
      <ErrorNotice error={act.error} />
    </div>
  );
}

function IssueForm({ data }: { data: PurBoard }) {
  const act = useAction();
  const companies = companiesOf(data);
  const [companyId, setCompanyId] = useState(companies[0]?.id ?? '');
  const [find, setFind] = useState('');
  const [personId, setPersonId] = useState('');
  const [itemId, setItemId] = useState('');
  const [qty, setQty] = useState('1');
  const [serial, setSerial] = useState('');
  const [slip, setSlip] = useState<ProofInput[]>([]);
  // Goodwill's store issues to guards of every company it serves, never to central staff (Fauzan, 2 Nov 2026).
  const goodwillStore = companyId === 'goodwill';
  const central = new Set(['pwvsb', 'merdeka', 'goodwill']);
  const people = data.people
    .filter(
      (p) =>
        (goodwillStore ? !central.has(p.companyId) : p.companyId === companyId) &&
        (!find || p.name.toLowerCase().includes(find.toLowerCase())),
    )
    .slice(0, 50);
  const stock = data.stock.filter((s) => s.item.companyId === companyId);
  // A Goodwill item goes store -> Operations Manager -> patrolling officer -> guard (Fauzan, 2 Nov 2026).
  const [omUserId, setOmUserId] = useState('');
  const [patrolPersonId, setPatrolPersonId] = useState('');
  const receiver = data.people.find((p) => p.id === personId);
  const needsPatrol = goodwillStore && !!receiver && receiver.role !== 'patrol_officer';
  const patrols = receiver ? data.people.filter((p) => p.role === 'patrol_officer' && p.companyId === receiver.companyId) : [];
  const handoverReady = !goodwillStore || (!!omUserId && (!needsPatrol || !!patrolPersonId));
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Issue to a person</h3>
      </div>
      <div style={{ display: 'grid', gap: 6 }}>
        {companies.length > 1 && (
          <Named label="Company">
            <select className="input" aria-label="Company" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Named>
        )}
        <input
          className="input"
          aria-label="Find a person"
          placeholder="Find a guard or officer by name"
          value={find}
          onChange={(e) => setFind(e.target.value)}
        />
        <Named label="Person">
          <select className="input" aria-label="Person" value={personId} onChange={(e) => setPersonId(e.target.value)}>
            <option value="">Choose…</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Named>
        <Named label="Item">
          <select className="input" aria-label="Item" value={itemId} onChange={(e) => setItemId(e.target.value)}>
            <option value="">Item…</option>
            {stock.map((s) => (
              <option key={s.item.id} value={s.item.id}>
                {s.item.name}
                {s.item.size ? ` ${s.item.size}` : ''} ({s.item.onHand} in store)
              </option>
            ))}
          </select>
        </Named>
        <Named label="Quantity">
          <input
            className="input"
            aria-label="Quantity"
            placeholder="Qty"
            inputMode="numeric"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
          />
        </Named>
        <Named label="Serial number">
          <input
            className="input"
            aria-label="Serial number"
            placeholder="Serial number (radios, bodycams, devices)"
            value={serial}
            onChange={(e) => setSerial(e.target.value)}
          />
        </Named>
        {goodwillStore ? (
          <>
            <Named label="Operations Manager">
              <select className="input" aria-label="Operations Manager" value={omUserId} onChange={(e) => setOmUserId(e.target.value)}>
                <option value="">Operations Manager who takes it…</option>
                {data.govOms.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                    {u.title ? ` (${u.title})` : ''}
                  </option>
                ))}
              </select>
            </Named>
            {needsPatrol && (
              <Named label="Patrolling officer">
                <select
                  className="input"
                  aria-label="Patrolling officer"
                  value={patrolPersonId}
                  onChange={(e) => setPatrolPersonId(e.target.value)}
                >
                  <option value="">Patrolling officer who hands it to the guard…</option>
                  {patrols.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </Named>
            )}
            <Help className="muted small">
              The Operations Manager confirms receiving it. The patrolling officer and the guard then sign on the OM's screen, or the OM
              attaches their signed slips and a photo of the guard holding the item. The company is billed once the guard has it.
            </Help>
          </>
        ) : (
          <>
            <Help className="muted small">
              Someone with a Prima account confirms receipt in their own details. For a guard with no Prima account, attach the issue slip
              they signed.
            </Help>
            <ProofPicker site={null} refText="Issue slip" items={slip} onChange={setSlip} documentsOnly />
          </>
        )}
        <button
          className="btn btn-sm btn-primary"
          disabled={act.busy || !personId || !itemId || !handoverReady}
          onClick={() =>
            act.run(
              async () => {
                await api.stockIssue(companyId, {
                  itemId,
                  personId,
                  qty: Number(qty),
                  serial,
                  ...(goodwillStore ? { omUserId, ...(needsPatrol ? { patrolPersonId } : {}) } : slip.length ? { slip } : {}),
                });
                setSlip([]);
              },
              goodwillStore
                ? 'Issued. Waiting for the Operations Manager to confirm.'
                : slip.length
                  ? 'Issued with the signed slip.'
                  : 'Issued. Waiting for the person to confirm.',
            )
          }
        >
          Issue
        </button>
        <ErrorNotice error={act.error} />
      </div>
    </section>
  );
}

/** Correct a rejected request and send it again: fresh quotes and a fresh approval round; the rejected round is kept. */
function Reopen({ r }: { r: ReqRow['req'] }) {
  const act = useAction();
  const [note, setNote] = useState('');
  const [lines, setLines] = useState(r.lines.map((l) => ({ ...l, qty: String(l.qty), unitPrice: String(l.unitPrice) })));
  const put = (i: number, k: 'qty' | 'unitPrice', v: string) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  return (
    <div className="notice" data-tone="info" style={{ display: 'grid', gap: 6 }}>
      <div className="small">Correct what the rejection asked for, say what changed, and send it back for fresh quotes and approval.</div>
      {lines.map((l, i) => (
        <div key={i} className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <span className="small" style={{ minWidth: 100 }}>
            {l.item}
          </span>
          <Named label={`${l.item} quantity`}>
            <input
              className="input"
              aria-label={`${l.item} quantity`}
              inputMode="numeric"
              value={l.qty}
              onChange={(e) => put(i, 'qty', e.target.value)}
              style={{ width: 80 }}
            />
          </Named>
          <Named label={`${l.item} estimated price`}>
            <input
              className="input"
              aria-label={`${l.item} estimated price`}
              inputMode="decimal"
              value={l.unitPrice}
              onChange={(e) => put(i, 'unitPrice', e.target.value)}
              style={{ width: 100 }}
            />
          </Named>
        </div>
      ))}
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <Named label="What was corrected">
          <input
            className="input"
            aria-label="What was corrected"
            placeholder="What was corrected (required)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Named>
        <button
          className="btn btn-sm btn-primary"
          disabled={act.busy || !note.trim()}
          onClick={() =>
            act.run(
              () =>
                api.purStep(r.id, 'reopen', {
                  note,
                  lines: lines.map((l) => ({
                    item: l.item,
                    stockItemId: l.stockItemId,
                    qty: Number(l.qty),
                    unitPrice: Number(l.unitPrice),
                  })),
                }),
              'Corrected and sent back to Procurement for quotes.',
            )
          }
        >
          Correct and send again
        </button>
      </div>
      <ErrorNotice error={act.error} />
    </div>
  );
}

/**
 * Uniform requests from government Operations Managers (Fauzan, 11 Nov 2026). The store issues the uniform to the OM who
 * asked (then the patrolling officer, then the guard, who sign on the OM's phone), or refuses with a reason.
 */
function UniformRequestQueue({ data }: { data: PurBoard }) {
  const { data: q, error } = useLoad(() => api.uniformRequests(), []);
  if (error) return <ErrorNotice error={error} />;
  if (!q || !q.canDecide) return null;
  const open = q.requests.filter((r) => r.status === 'open');
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Uniform requests from Operations Managers</h3>
        {open.length > 0 && <Chip tone="warn">{open.length} waiting</Chip>}
      </div>
      {q.requests.length === 0 && <p className="muted small">No requests in the last 60 days.</p>}
      <div className="list">
        {q.requests.map((r) => (
          <UniformRequestLine key={r.id} r={r}>
            {r.status === 'open' && <DecideUniform r={r} data={data} />}
          </UniformRequestLine>
        ))}
      </div>
    </section>
  );
}

function DecideUniform({ r, data }: { r: { id: string; personId: string; billTo: string }; data: PurBoard }) {
  const act = useAction();
  const [note, setNote] = useState('');
  const receiver = data.people.find((p) => p.id === r.personId);
  const needsPatrol = !receiver || receiver.role !== 'patrol_officer';
  const patrols = data.people.filter((p) => p.role === 'patrol_officer' && p.companyId === r.billTo);
  const [patrolPersonId, setPatrolPersonId] = useState('');
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      {needsPatrol && (
        <Named label="Patrolling officer">
          <select
            className="input"
            aria-label="Patrolling officer"
            value={patrolPersonId}
            onChange={(e) => setPatrolPersonId(e.target.value)}
          >
            <option value="">Patrolling officer who hands it to the guard…</option>
            {patrols.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Named>
      )}
      <Named label="Note">
        <input
          className="input"
          aria-label="Note"
          placeholder="Note (required to refuse)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </Named>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <button
          className="btn btn-sm btn-primary"
          disabled={act.busy || (needsPatrol && !patrolPersonId)}
          onClick={() =>
            act.run(
              () => api.decideUniformRequest(r.id, 'issue', { note, ...(needsPatrol ? { patrolPersonId } : {}) }),
              'Issued. Waiting for the Operations Manager to confirm.',
            )
          }
        >
          Issue to the OM
        </button>
        <button
          className="btn btn-sm btn-decide-no"
          disabled={act.busy || !note.trim()}
          onClick={() => act.run(() => api.decideUniformRequest(r.id, 'refuse', { note }), 'Refused. The OM can see why.')}
        >
          Reject
        </button>
      </div>
      <ErrorNotice error={act.error} />
    </div>
  );
}

/** Flow gap 5 (Fauzan, 28 Nov 2026): cancel a purchase before the goods arrive, with the reason. */
function PurCancel({ id, ordered }: { id: string; ordered: boolean }) {
  const act = useAction();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  if (!open)
    return (
      <div>
        <button data-no-confirm="" className="btn btn-sm" onClick={() => setOpen(true)}>
          Cancel purchase
        </button>
      </div>
    );
  return (
    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
      <Named label="Reason">
        <input
          className="input"
          aria-label="Reason to cancel"
          placeholder={ordered ? 'Why, and that the supplier was told' : 'Why it is no longer needed'}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </Named>
      <button
        data-step="final"
        className="btn btn-sm btn-decide-no"
        disabled={act.busy || note.trim().length < 5}
        onClick={() => act.run(() => api.purStep(id, 'cancel', { note }), 'Purchase cancelled.')}
      >
        Cancel purchase
      </button>
      <button className="btn btn-sm" disabled={act.busy} onClick={() => setOpen(false)}>
        Keep it
      </button>
      <ErrorNotice error={act.error} />
    </div>
  );
}

/**
 * Flow gap 6 (Fauzan, 28 Nov 2026): damaged or wrong pieces go back to the supplier. A return stays open until the
 * replacement is received or the credit note is recorded, and the purchase is not posted for payment meanwhile.
 */
function PurReturns({ row }: { row: PurBoard['requests'][number] }) {
  const r = row.req;
  const act = useAction();
  const [qty, setQty] = useState<string[]>(row.toReturn.map(String));
  const [ref, setRef] = useState('');
  const [note, setNote] = useState('');
  const [number, setNumber] = useState('');
  const [amount, setAmount] = useState('');
  const rets = r.returns ?? [];
  if (!rets.length && !row.canReturn) return null;
  const STATUS = { open: 'With the supplier', replaced: 'Replaced', credited: 'Credited' } as const;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {rets.map((x) => (
        <div key={x.id} className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <Chip tone={x.status === 'open' ? 'warn' : 'ok'}>{STATUS[x.status]}</Chip>
          <span className="small">
            Return {x.ref}:{' '}
            {r.lines
              .map((l, i) => (x.qty[i] ? `${x.qty[i]} ${l.item}` : ''))
              .filter(Boolean)
              .join(', ')}{' '}
            · {x.why}
            {x.replaced ? ` · replacement on DO ${x.replaced.doNo}` : ''}
            {x.credited ? ` · credit note ${x.credited.number}, RM${x.credited.amount.toFixed(2)}` : ''}
          </span>
          {x.status === 'open' && row.canReplace && (
            <>
              <Named label="Replacement DO">
                <input
                  className="input"
                  aria-label="Replacement delivery order"
                  placeholder="Supplier's DO number"
                  value={ref}
                  onChange={(e) => setRef(e.target.value)}
                />
              </Named>
              <button
                className="btn btn-sm"
                disabled={act.busy || !ref.trim()}
                onClick={() =>
                  act.run(() => api.purStep(r.id, 'return_replaced', { returnId: x.id, ref }), 'Replacement received into the store.')
                }
              >
                Replacement received
              </button>
            </>
          )}
          {x.status === 'open' && row.canCredit && (
            <>
              <Named label="Credit note number">
                <input className="input" aria-label="Credit note number" value={number} onChange={(e) => setNumber(e.target.value)} />
              </Named>
              <Named label="Credit note amount">
                <input
                  className="input"
                  inputMode="decimal"
                  aria-label="Credit note amount"
                  placeholder="RM"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </Named>
              <button
                className="btn btn-sm"
                disabled={act.busy || !number.trim() || !(Number(amount) > 0)}
                onClick={() =>
                  act.run(
                    () => api.purStep(r.id, 'return_credited', { returnId: x.id, number, amount: Number(amount) }),
                    'Credit note recorded. Match the invoice again.',
                  )
                }
              >
                Record credit note
              </button>
            </>
          )}
        </div>
      ))}
      {row.canReturn && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {r.lines.map((l, i) =>
            row.toReturn[i] > 0 ? (
              <Named key={i} label={`${l.item} to send back`}>
                <input
                  className="input"
                  inputMode="numeric"
                  aria-label={`${l.item} to send back`}
                  value={qty[i] ?? ''}
                  onChange={(e) => setQty(qty.map((q, k) => (k === i ? e.target.value : q)))}
                  style={{ width: 80 }}
                />
              </Named>
            ) : null,
          )}
          <Named label="Return reference">
            <input
              className="input"
              aria-label="Return reference"
              placeholder="Supplier's return or RMA reference"
              value={ref}
              onChange={(e) => setRef(e.target.value)}
            />
          </Named>
          <Named label="What is wrong">
            <input
              className="input"
              aria-label="What is wrong"
              placeholder="What is wrong, and replace or credit"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Named>
          <button
            className="btn btn-sm"
            disabled={act.busy || !ref.trim() || note.trim().length < 5}
            onClick={() =>
              act.run(
                () => api.purStep(r.id, 'return_open', { qty: r.lines.map((_, i) => Number(qty[i] || 0)), ref, note }),
                'Return recorded. Payment waits for the replacement or the credit note.',
              )
            }
          >
            Send back to supplier
          </button>
        </div>
      )}
      <ErrorNotice error={act.error} />
    </div>
  );
}
