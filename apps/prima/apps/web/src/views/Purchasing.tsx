import { EInvoiceScan } from './EInvoiceScan';
import { Help } from '../help';
import { Named } from '../named';
import { SiteSuppliesPanel } from './SiteSupplies';
import { InventoryPanel } from './Inventory';
import { KitsPanel } from './ItemKits';
import { saveFile } from '../save';
import { WarrantyClaimsSection } from './Warranty';
import { Select } from '../SearchSelect';
import { useState, type ReactNode } from 'react';
import {
  ArrowCounterClockwiseIcon,
  HandCoinsIcon,
  PackageIcon,
  PlusIcon,
  ReceiptXIcon,
  ShoppingCartIcon,
  StorefrontIcon,
  TruckIcon,
  UserFocusIcon,
  WarningIcon,
} from '@phosphor-icons/react';
import {
  RULES,
  purFlow,
  purFlowDraft,
  purStoreItemText,
  type ProofInput,
  type PurCategory,
  type PurCeoWhy,
  type PurFlow,
  type PurFlowStep,
  type PurStoreChoice,
} from '@prima/core';
import { api, type PurBoard, type PurRequestInput, type UniformRequests } from '../api';
import { ProofPicker } from './Proof';
import { DeliveryProofPanel } from './DeliveryProof';
import { REQ_LABEL as UREQ_LABEL, REQ_TONE as UREQ_TONE } from './MyItems';
import { RecordButton, useRecordKinds } from './RecordForm';
import { ImportButton } from './ImportDrawer';
import { WitnessField, emptyWitness } from './Witness';
import { Card, Empty, Facts, PageHead, Stat, Stats, Steps, Toolbar, type StepState } from '../kit';
import { DataTable, useTableState, type DtColumn, type DtFilter } from '../DataTable';
import { Chip, Drawer, ErrorNotice, Loading, dateLabel, dateTimeLabel, useAction, useLoad } from '../ui';
import '../styles/biz.css';
import { useRouteTab } from '../App';
import { SopHelp } from '../sop/SopHelp';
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

/** The steps every purchase goes through, in order. */
const FLOW: { label: string; at: ReqRow['req']['status'] }[] = [
  { label: 'Quotes', at: 'quoting' },
  { label: 'Approval', at: 'awaiting_approval' },
  { label: 'Order', at: 'approved' },
  { label: 'Receive', at: 'ordered' },
  { label: 'Finance match', at: 'received' },
  { label: 'SQL Account', at: 'posted' },
];
function flowStates(status: ReqRow['req']['status']): StepState[] {
  if (status === 'rejected') return FLOW.map((_, i) => (i === 0 ? 'done' : i === 1 ? 'stopped' : 'todo'));
  const at = FLOW.findIndex((f) => f.at === status);
  return FLOW.map((_, i) => (i < at || status === 'posted' ? 'done' : i === at ? 'now' : 'todo'));
}
const mismatch = (r: ReqRow) => !!r.req.match && !r.req.match.ok && r.req.status === 'received';

// Fitri, 2 Dec 2026 ("it must show the proper flow: what's next, who needs to approve, and after approval what's next"):
// the chain itself comes from purFlow in core, the same rules purStep's submit uses; these are only its words.
const FLOW_WHO: Record<PurFlowStep['key'], string> = {
  quotes: 'Procurement',
  inventory: 'Inventory Manager',
  manager: 'Company manager',
  coo: 'COO',
  ceo: 'CEO',
  ceo_seen: 'CEO',
  pay_online: 'Finance',
  order: 'Procurement',
  receive: 'Storekeeper',
  match: 'Finance',
  post: 'Finance',
};
const FLOW_DOES: Record<PurFlowStep['key'], string> = {
  quotes: 'Collects the supplier quotes and the online price, then sends it for approval',
  inventory: 'Checks it, with a comment',
  manager: 'Approves it, with a comment',
  coo: 'Approves it, with a comment',
  ceo: 'Approves it, with a comment',
  ceo_seen: 'Sees the urgent purchase the COO approved alone',
  pay_online: 'Approves paying the online platform',
  order: 'Orders from the chosen supplier with a purchase order',
  receive: "Receives the goods with the supplier's delivery order",
  match: 'Matches the order, the goods and the e-Invoice',
  post: 'Enters it in SQL Account, then pays the supplier',
};
const FLOW_STATE: Record<PurFlowStep['state'], ['ok' | 'warn' | 'info' | 'crit', string]> = {
  done: ['ok', 'Done'],
  now: ['warn', 'Waiting now'],
  next: ['info', 'Next'],
  later: ['info', 'Later'],
  stopped: ['crit', 'Stopped here'],
};
const CEO_WHY: Record<PurCeoWhy, string> = {
  over_limit: "Over the CEO's purchase limit, so the CEO approves after the COO.",
  no_limit: 'No purchase limit is set yet, so the COO and then the CEO approve.',
  split: 'Together with other purchases in the last 14 days it is over the limit, so the CEO approves too.',
  within_limit: "Within the CEO's purchase limit, so the COO approves alone.",
  urgent: 'Urgent: the COO approves alone, and the CEO sees it afterwards.',
  owner_raised: "Raised by the CEO, so the COO approves in the CEO's place.",
};

/** Why the chain is what it is: the CEO's limit, the Inventory Manager check, and whether it is still worked out from the estimate. */
function FlowNotes({ flow }: { flow: PurFlow }) {
  return (
    <ul className="bz-pu-flow-why">
      <li>
        <span>{CEO_WHY[flow.ceo]}</span>
        {flow.limit != null && (
          <span className="bz-sub">
            {' '}
            <span>Limit</span> {rm(flow.limit)}
          </span>
        )}
      </li>
      {flow.split && (
        <li>
          <span>With</span> {flow.split.refs.join(', ')}: {rm(flow.split.together)}
        </li>
      )}
      {flow.noInventoryCheck === 'involved' && <li>No Inventory Manager check: the Inventory Manager raised or sent it.</li>}
      {flow.noInventoryCheck === 'none' && <li>No Inventory Manager check: there is no Inventory Manager yet.</li>}
      {!flow.fixed && !flow.stopped && (
        <li>
          <span>Worked out from</span> {rm(flow.amount)} <span>{flow.estimated ? '(estimate)' : '(lowest quote)'}</span>{' '}
          <span>The approvers are fixed when Procurement sends it for approval with the chosen quote.</span>
        </li>
      )}
      <li>
        <span>Supplier quotes needed</span> {flow.quotesNeeded} · <span>Online prices needed</span> {flow.onlineNeeded}
      </li>
    </ul>
  );
}

/** Every step of one purchase in order: who acts (post and names), what they do, and its state. */
function FlowChain({ flow, compact }: { flow: PurFlow; compact?: boolean }) {
  return (
    <ol className="bz-pu-flow">
      {flow.steps.map((s, i) => {
        const [tone, label] = FLOW_STATE[s.state];
        return (
          <li key={`${s.key}-${i}`} data-state={s.state}>
            <span className="bz-pu-flow-n" aria-hidden="true">
              {s.state === 'done' ? '✓' : i + 1}
            </span>
            <span className="bz-row-main">
              <span className="bz-row-title">
                <span>{FLOW_WHO[s.key]}</span>
                {s.names.length > 0 && <span className="bz-sub"> · {s.names.join(', ')}</span>}
              </span>
              <span className="bz-row-meta">{FLOW_DOES[s.key]}</span>
              {s.done && s.done.by && (
                <span className="bz-row-meta">
                  <span>{s.state === 'stopped' ? (flow.stopped?.kind === 'rejected' ? 'Rejected by' : 'Cancelled by') : 'Done by'}</span>{' '}
                  {s.done.by}, {dateTimeLabel(s.done.at)}
                  {s.done.note ? ` (${s.done.note})` : ''}
                </span>
              )}
              {s.nobody && (
                <span className="bz-row-meta bz-pu-flow-warn">
                  Nobody else holds this post, so no one can give this approval as it stands.
                </span>
              )}
            </span>
            {!compact && <Chip tone={tone}>{label}</Chip>}
          </li>
        );
      })}
    </ol>
  );
}

/** Store item picker groups: the company's own store first (received into it), then the Goodwill store, then Items. */
const STORE_GROUPS: [PurStoreChoice['source'], string][] = [
  ['own', "This company's store"],
  ['goodwill', 'Goodwill store'],
  ['type', 'Item types in Items'],
];
const PRICE_FROM: Record<NonNullable<PurStoreChoice['priceFrom']>, string> = {
  last_paid: 'Last paid',
  unit_cost: 'Store unit cost',
  old_cost: 'Cost in the old system',
};
const choiceLabel = (c: PurStoreChoice) =>
  `${c.name}${c.size ? ` ${c.size}` : ''} · ${c.code}${c.onHand != null ? ` · ${c.onHand}${c.unit ? ` ${c.unit}` : ''}` : ''}${c.price != null ? ` · ${rm(c.price)}` : ''}`;

/** A labelled control. */
function F({ label, children, span }: { label: string; children: ReactNode; span?: boolean }) {
  return (
    <label className={span ? 'field bz-span' : 'field'}>
      <span className="label">{label}</span>
      {children}
    </label>
  );
}

export function PurchasingView() {
  const { data, error } = useLoad(() => api.purBoard(), []);
  // P121: '#purchasing/store' opens the Store tab (links from the SOP guide and the equipment requests screen).
  // P176: a Home to-do line's tab (upstream) opens first; otherwise the office's #view/tab route decides.
  const [screenTab] = useState(() => takeScreenTab<Tab>('purchasing'));
  const [tab, setTab] = useRouteTab<Tab>(screenTab ?? 'requests', ['requests', 'suppliers', 'store']);
  const [newReq, setNewReq] = useState(false);
  const [buy, setBuy] = useState<BuyMore | null>(null);
  if (error)
    return (
      <div className="page">
        <ErrorNotice error={error} />
      </div>
    );
  if (!data)
    return (
      <div className="page">
        <Loading what="purchasing" />
      </div>
    );
  const k = data.kpis;
  const r = data.rule;
  const tabs: [Tab, string, number | null][] = [
    ['requests', 'Purchases', k.open],
    ['suppliers', 'Suppliers', data.suppliers.length],
    ['store', 'Store', null],
  ];
  return (
    <div className="page bz-pu">
      <PageHead
        title="Procurement and Inventory"
        sub="Procurement buys all operational and cleaning equipment for the group, under the Operations General Manager."
        actions={
          <>
            <SopHelp id="equip-purchase" />
            {(canRaise(data.roles) || data.raiseFor.length > 0) && (
              <button
                className="btn btn-primary"
                onClick={() => {
                  setTab('requests');
                  setNewReq(true);
                }}
              >
                <PlusIcon size={16} weight="bold" aria-hidden="true" />
                New purchase
              </button>
            )}
          </>
        }
      >
        <Help className="bz-note">
          Every purchase needs {r.quotesNeeded} quotes from approved suppliers and an online or marketplace price check, then the COO and
          the CEO approve. Nobody approves their own request, and an approver never receives the goods. Finance matches the order, the goods
          and the e-Invoice before the bill goes into SQL Account. The person who gets an item confirms it in their own details.
        </Help>
        <p className="notice" data-tone="info">
          A quote more than {r.onlineTolerancePct}% above the online price needs a reason. Uniforms and equipment are never charged to the
          guard.
        </p>
      </PageHead>

      <Stats>
        <Stat
          label="Waiting for you"
          value={k.awaitingMe}
          note={k.awaitingMe ? 'Your approval or step' : 'Nothing for you now'}
          tone={k.awaitingMe ? 'warn' : 'ok'}
          icon={<UserFocusIcon size={16} />}
          onClick={() => setTab('requests')}
        />
        <Stat label="Open purchases" value={k.open} tone="info" icon={<ShoppingCartIcon size={16} />} onClick={() => setTab('requests')} />
        <Stat
          label="Invoice mismatches"
          value={k.mismatch}
          note="Order, goods and e-Invoice disagree"
          tone={k.mismatch ? 'crit' : 'ok'}
          icon={<ReceiptXIcon size={16} />}
          onClick={() => setTab('requests')}
        />
        <Stat
          label="Orders past delivery date"
          value={k.lateOrders}
          note="The supplier's promised date has passed"
          tone={k.lateOrders ? 'crit' : 'ok'}
          icon={<TruckIcon size={16} />}
          onClick={() => setTab('requests')}
        />
        <Stat
          label="Suppliers not ready"
          value={k.suppliersNotReady}
          tone={k.suppliersNotReady ? 'warn' : 'ok'}
          icon={<StorefrontIcon size={16} />}
          onClick={() => setTab('suppliers')}
        />
        <Stat
          label="Low stock"
          value={k.lowStock}
          tone={k.lowStock ? 'warn' : 'ok'}
          icon={<PackageIcon size={16} />}
          onClick={() => setTab('store')}
        />
      </Stats>
      <div className="bz-pu-strip" aria-label="Store follow-ups">
        {(
          [
            ['Not yet confirmed by the person', k.unconfirmed, 'warn'],
            ['Disputed by the person', k.disputed, 'crit'],
            ['To collect from leavers', k.toCollect, 'warn'],
            ['Losses to confirm', k.lossesToConfirm, 'warn'],
            ['Store counts due', k.countsDue, 'warn'],
          ] as [string, number, 'warn' | 'crit'][]
        ).map(([label, n, tone]) => (
          <button key={label} type="button" className="bz-pu-pill" data-tone={n ? tone : 'ok'} onClick={() => setTab('store')}>
            <span className="bz-pu-pill-n">{n}</span>
            <span>{label}</span>
          </button>
        ))}
      </div>

      <div className="tabbar" role="tablist" aria-label="Purchasing">
        {tabs.map(([t, l, n]) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
            {l}
            {n !== null && <span className="bz-count">{n}</span>}
          </button>
        ))}
      </div>
      {tab === 'requests' && !buy && isProc(data.roles) && <RestockAll data={data} onBuyMore={setBuy} />}
      {tab === 'requests' && <Requests data={data} form={newReq} setForm={setNewReq} buy={buy} onBuyDone={() => setBuy(null)} />}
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

/** P107: open or finished (posted or rejected), the old Open / Show finished switch, now a filter of the table. */
const purStage = (r: ReqRow) => (['posted', 'rejected'].includes(r.req.status) ? 'done' : 'open');
const purStatusText = (r: ReqRow) => (mismatch(r) ? 'Invoice mismatch' : r.late ? 'Late delivery' : STATUS[r.req.status]);
const paidText = (r: ReqRow) =>
  r.req.status !== 'posted'
    ? ''
    : r.paid
      ? r.paid.status === 'released'
        ? `paid by Finance ${r.paid.releasedOn ? dateLabel(r.paid.releasedOn) : ''}`
        : 'Finance paying'
      : 'Finance to pay';

/** P107: the purchases as a data table (search, filters, sort, pages; a card per purchase on a phone). */
const PUR_COLUMNS: DtColumn<ReqRow>[] = [
  {
    id: 'title',
    label: 'Purchase',
    value: (r) => r.req.title,
    phone: 'title',
    render: (r) => (
      <>
        <strong>{r.req.title}</strong>
        <span className="bz-pu-track" aria-hidden="true">
          {flowStates(r.req.status).map((s, i) => (
            <span key={i} data-state={s} />
          ))}
        </span>
      </>
    ),
  },
  { id: 'ref', label: 'Reference', value: (r) => r.req.ref, render: (r) => <span className="mono">{r.req.ref}</span>, phone: 'sub' },
  { id: 'company', label: 'Company', value: (r) => r.companyName, hideBelow: 1100 },
  { id: 'category', label: 'Category', value: (r) => CATEGORY[r.req.category], translate: true, hideBelow: 1300, phone: 'hidden' },
  {
    id: 'raised',
    label: 'Raised on',
    value: (r) => r.req.at.slice(0, 10),
    sort: 'date',
    render: (r) => (
      <>
        {dateLabel(r.req.at.slice(0, 10))}
        <div className="muted small">{r.req.raisedBy}</div>
      </>
    ),
  },
  {
    id: 'waiting',
    label: 'Waiting for',
    value: (r) => r.waiting ?? paidText(r),
    hideBelow: 1200,
    phone: 'hidden',
    render: (r) => (
      <>
        {r.waiting ? r.waiting : paidText(r) ? <span className="muted small">{paidText(r)}</span> : '–'}
        {r.req.po?.expectedOn && r.req.status === 'ordered' && (
          <div className={r.late ? 'small' : 'muted small'}>Delivery due {dateLabel(r.req.po.expectedOn)}</div>
        )}
      </>
    ),
  },
  {
    id: 'amount',
    label: 'Amount',
    value: (r) => r.chosen?.amount ?? r.req.total,
    sort: 'money',
    render: (r) => (
      <>
        <span className="bz-amt">{rm(r.chosen?.amount ?? r.req.total)}</span>
        <div className="bz-sub">{r.chosen ? 'chosen quote' : 'estimated'}</div>
      </>
    ),
  },
  {
    id: 'status',
    label: 'Status',
    value: purStatusText,
    translate: true,
    render: (r) => <Chip tone={r.canApprove ? 'warn' : r.tone}>{purStatusText(r)}</Chip>,
  },
];
const PUR_FILTERS: DtFilter<ReqRow>[] = [
  {
    id: 'show',
    label: 'Show',
    value: purStage,
    options: [
      { value: 'open', label: 'Open purchases' },
      { value: 'done', label: 'Finished purchases' },
    ],
    allLabel: 'All purchases',
  },
  {
    id: 'status',
    label: 'Status',
    value: (r) => r.req.status,
    options: (Object.keys(STATUS) as ReqRow['req']['status'][]).map((k) => ({ value: k, label: STATUS[k] })),
  },
  { id: 'category', label: 'Category', value: (r) => r.req.category, optionLabel: (v) => CATEGORY[v as PurCategory] ?? v },
  { id: 'company', label: 'Company', value: (r) => r.companyName },
];

function Requests({
  data,
  form,
  setForm,
  buy,
  onBuyDone,
}: {
  data: PurBoard;
  form: boolean;
  setForm: (open: boolean) => void;
  buy: BuyMore | null;
  onBuyDone: () => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  // P107: the table keeps the Open / finished choice (open first, as before); the card's title follows it.
  const table = useTableState('purchasing.requests', { f: { show: 'open' } });
  const show = table.state.f.show ?? '';
  // The approval queue above stays as it was (it is never finished: an approver acts on an open purchase).
  const mine = data.requests.filter((r) => r.canApprove);
  const rest = data.requests.filter((r) => !r.canApprove);
  const current = data.requests.find((r) => r.req.id === open);
  return (
    <>
      {mine.length > 0 && (
        <Card title="Waiting for your approval" sub="Check the quotes and the online price, then approve or reject with a note." flush>
          <ul className="bz-rows">
            {mine.map((r) => (
              <li key={r.req.id}>
                <RequestRow r={r} onOpen={() => setOpen(r.req.id)} />
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card title={show === 'open' ? 'Open purchases' : show === 'done' ? 'Finished purchases' : 'All purchases'} flush>
        <DataTable
          label="Purchases"
          control={table}
          rows={rest}
          rowKey={(r) => r.req.id}
          columns={PUR_COLUMNS}
          filters={PUR_FILTERS}
          searchPlaceholder="Search item, reference, company or person"
          searchText={(r) => `${r.req.raisedBy} ${r.waiting ?? ''}`}
          onRowClick={(r) => setOpen(r.req.id)}
          rowTone={(r) => (mismatch(r) ? 'crit' : undefined)}
          empty={
            <Empty
              title="No purchases yet."
              action={
                canRaise(data.roles) || data.raiseFor.length > 0 ? (
                  <button className="btn btn-primary" onClick={() => setForm(true)}>
                    <PlusIcon size={16} weight="bold" aria-hidden="true" />
                    New purchase
                  </button>
                ) : undefined
              }
            />
          }
        />
      </Card>

      {current && (
        <Drawer
          title={`${current.req.ref} ${current.req.title}`}
          sub={`${current.companyName} · ${CATEGORY[current.req.category]}`}
          onClose={() => setOpen(null)}
        >
          <RequestDetail key={current.req.id} r={current} data={data} />
        </Drawer>
      )}
      {(form || buy) && (
        <Drawer
          title={
            buy ? (buy.lines.length === 1 ? `Buy more: ${buy.lines[0].item}` : `Restock ${buy.lines.length} store items`) : 'New purchase'
          }
          sub="Procurement collects the quotes and checks the online price after you raise it."
          onClose={() => {
            setForm(false);
            onBuyDone();
          }}
        >
          <NewRequest
            key={buy ? `${buy.companyId}:${buy.lines.map((l) => l.stockItemId).join(',')}` : 'new'}
            data={data}
            initial={buy}
            onDone={() => {
              setForm(false);
              onBuyDone();
            }}
          />
        </Drawer>
      )}
    </>
  );
}

/** One purchase in the inbox: what, who and when, the amount, where it is in the flow. */
function RequestRow({ r, onOpen }: { r: ReqRow; onOpen: () => void }) {
  const states = flowStates(r.req.status);
  return (
    <button
      type="button"
      className="bz-row bz-pu-req"
      data-tone={mismatch(r) ? 'crit' : r.canApprove ? 'warn' : undefined}
      onClick={onOpen}
    >
      <span className="bz-row-main">
        <span className="bz-row-title">{r.req.title}</span>
        <span className="bz-row-meta">
          <span className="mono">{r.req.ref}</span> · {r.companyName} · {CATEGORY[r.req.category]}
        </span>
        <span className="bz-row-meta">
          Raised by {r.req.raisedBy}, {dateLabel(r.req.at.slice(0, 10))}
          {r.waiting ? ` · waiting for ${r.waiting}` : ''}
          {r.req.po?.expectedOn && r.req.status === 'ordered' ? ` · due ${dateLabel(r.req.po.expectedOn)}` : ''}
          {r.req.status === 'posted' &&
            (r.paid
              ? r.paid.status === 'released'
                ? ` · paid by Finance ${r.paid.releasedOn ? dateLabel(r.paid.releasedOn) : ''}`
                : ' · Finance paying'
              : ' · Finance to pay')}
        </span>
        <span className="bz-pu-track" aria-hidden="true">
          {states.map((s, i) => (
            <span key={i} data-state={s} />
          ))}
        </span>
      </span>
      <span className="bz-row-side">
        <span className="bz-amt">{rm(r.chosen?.amount ?? r.req.total)}</span>
        <span className="bz-sub">{r.chosen ? 'chosen quote' : 'estimated'}</span>
        <Chip tone={r.canApprove ? 'warn' : r.tone}>{purStatusText(r)}</Chip>
      </span>
    </button>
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
  const [qty, setQty] = useState<string[]>(r.lines.map((l) => String(l.qty)));
  // P121: goods received with the supplier's DO (Part U16: number and photo, needed while grnDoRequired is on) and, per
  // line, damaged and wrong-item pieces with a note (Part T7). The server already asked for these; the form did not.
  const [doNo, setDoNo] = useState('');
  const [doDoc, setDoDoc] = useState<ProofInput[]>([]);
  const [bad, setBad] = useState(r.lines.map(() => ({ damaged: '', wrong: '', note: '' })));
  const doNeeded = RULES.inventoryControl.value.grnDoRequired;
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
  const states = flowStates(r.status);
  const facts: [ReactNode, ReactNode][] = [
    [
      'Amount',
      <strong key="a">
        {rm(row.chosen?.amount ?? r.total)}
        {row.chosen ? '' : ' estimated'}
      </strong>,
    ],
    ['Raised by', `${r.raisedBy}, ${dateLabel(r.at.slice(0, 10))}`],
    [
      'Status',
      <Chip key="s" tone={row.canApprove ? 'warn' : row.tone}>
        {purStatusText(row)}
      </Chip>,
    ],
  ];
  if (row.waiting) facts.push(['Waiting for', row.waiting]);
  if (r.po)
    facts.push([
      'Purchase order',
      `PO ${r.po.ref} ${rm(r.po.amount)}${r.po.expectedOn ? `, delivery promised by ${dateLabel(r.po.expectedOn)}` : ''}`,
    ]);
  if (r.grn)
    facts.push([
      'Received',
      `By ${r.grn.by}, ${dateTimeLabel(r.grn.at)}${r.grn.doNo ? ` · DO ${r.grn.doNo}` : ''}${r.grn.note ? ` (${r.grn.note})` : ''}${
        r.grn.itemIds?.length ? ` · ${r.grn.itemIds.length} item register ID${r.grn.itemIds.length === 1 ? '' : 's'} made (see Items)` : ''
      }`,
    ]);
  if (r.invoice)
    facts.push([
      'Invoice',
      `${r.invoice.number} ${rm(r.invoice.amount)}${r.invoice.eInvoiceUuid ? `, e-Invoice ${r.invoice.eInvoiceUuid}` : ', no e-Invoice'}`,
    ]);
  if (r.posted) facts.push(['SQL Account', r.posted.sqlRef]);
  const history = [
    ...r.approvals.map(
      (a) =>
        `${a.tier === 'inventory' ? 'Checked' : 'Approved'} by ${a.by}, ${dateLabel(a.at.slice(0, 10))}${a.note ? ` (${a.note})` : ''}`,
    ),
    ...(r.rejected ? [`Rejected by ${r.rejected.by}: ${r.rejected.note}`] : []),
    ...(r.rounds ?? []).map(
      (x, i) =>
        `Round ${i + 1} (${rm(x.total)}) rejected by ${x.rejected.by}: ${x.rejected.note}; corrected by ${x.reopened.by}: ${x.reopened.note}`,
    ),
  ];
  return (
    <>
      <Steps
        steps={FLOW.map((f, i) => ({
          label: f.label,
          state: states[i],
          note:
            i === 0 && r.status === 'quoting'
              ? `${r.quotes.length} of ${data.rule.quotesNeeded} quotes`
              : i === 1 && states[i] === 'now' && row.waiting
                ? `Waiting for ${row.waiting}`
                : i === 1 && r.status === 'rejected'
                  ? 'Rejected'
                  : undefined,
        }))}
      />
      <div className="bz-facts">
        <Facts items={facts} />
      </div>
      <section className="bz-sec" aria-label="Who acts, step by step">
        <h3>Who acts, step by step</h3>
        <FlowNotes flow={row.flow} />
        <FlowChain flow={row.flow} />
      </section>
      {r.chosenOnline != null && (r.online ?? [])[r.chosenOnline] && (
        <p className="bz-note">
          <strong>Buying online:</strong> {(r.online ?? [])[r.chosenOnline]!.source} {rm((r.online ?? [])[r.chosenOnline]!.amount)} (
          {(r.online ?? [])[r.chosenOnline]!.ref})
          {r.onlinePay
            ? ` · payment approved by ${r.onlinePay.by} (${r.onlinePay.note})`
            : ' · Finance approves the payment before it is ordered'}
        </p>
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
      {r.po && (
        <div className="bz-actions">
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

      <section className="bz-sec">
        <h3>Items</h3>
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
      </section>

      {(r.quotes.length > 0 || (r.online ?? []).length > 0) && (
        <section className="bz-sec">
          <h3>Quotes and online price</h3>
          <ul className="bz-pu-quotes">
            {r.quotes.map((q) => (
              <li key={q.supplierId}>
                <span className="bz-row-main">
                  <span className="bz-row-title">{sup(q.supplierId)}</span>
                  <span className="bz-row-meta">Quotation {q.ref}</span>
                </span>
                <span className="bz-chips">
                  {q.supplierId === r.chosenSupplierId && <Chip tone="ok">Chosen</Chip>}
                  {q.amount === row.lowest && <Chip tone="info">Lowest</Chip>}
                  <span className="bz-amt">{rm(q.amount)}</span>
                </span>
              </li>
            ))}
            {(r.online ?? []).map((o, i) => (
              <li key={`o${i}`}>
                <span className="bz-row-main">
                  <span className="bz-row-title">Online price: {o.source}</span>
                  <span className="bz-row-meta">{o.ref}</span>
                </span>
                <span className="bz-amt">{rm(o.amount)}</span>
              </li>
            ))}
          </ul>
          {r.notLowestReason && <p className="bz-note">Not the lowest because: {r.notLowestReason}</p>}
          {r.splitWith && (
            <p className="bz-note">
              <Chip tone="warn">Possible split</Chip> With {r.splitWith.refs.join(', ')} in the last 14 days it comes to RM
              {r.splitWith.together.toFixed(2)}, over the RM{r.splitWith.limit.toFixed(2)} limit, so the CEO approves too.
            </p>
          )}
          {r.onlineReason && <p className="bz-note">Dearer than online because: {r.onlineReason}</p>}
        </section>
      )}

      {history.length > 0 && (
        <section className="bz-sec">
          <h3>Approvals</h3>
          <ul className="bz-pu-history">
            {history.map((h, i) => (
              <li key={i}>{h}</li>
            ))}
          </ul>
        </section>
      )}

      {r.status === 'quoting' && !proc && <p className="bz-note">Procurement collects the quotes and checks the online price.</p>}
      {proc && (r.status === 'quoting' || !!row.urgentOwed) && (
        <>
          {r.status !== 'quoting' && <p className="bz-note">Urgent purchase: add the quotes and online prices that are still owed.</p>}
          <section className="bz-act" aria-label="Add a supplier quote">
            <div className="bz-sec-head">
              <h3>Add a supplier quote</h3>
              <span className="bz-sub">
                {r.quotes.length} of {data.rule.quotesNeeded} quotes ·{' '}
                {(r.online ?? []).length ? 'online price checked' : 'online price not checked yet'}
              </span>
            </div>
            <div className="bz-form">
              <F label="Supplier" span>
                <Select className="select" value={quote.supplierId} onChange={(e) => setQuote({ ...quote, supplierId: e.target.value })}>
                  <option value="">Approved supplier…</option>
                  {ready.map((s) => (
                    <option key={s.supplier.id} value={s.supplier.id}>
                      {s.supplier.name}
                    </option>
                  ))}
                </Select>
              </F>
              <F label="Quoted amount">
                <input
                  className="input"
                  placeholder="Quoted amount"
                  inputMode="decimal"
                  value={quote.amount}
                  onChange={(e) => setQuote({ ...quote, amount: e.target.value })}
                />
              </F>
              <F label="Quotation ref">
                <input
                  className="input"
                  placeholder="Quotation ref"
                  value={quote.ref}
                  onChange={(e) => setQuote({ ...quote, ref: e.target.value })}
                />
              </F>
            </div>
            <ProofPicker site={null} refText={r.ref} items={quoteDoc} onChange={setQuoteDoc} documentsOnly required />
            <div className="bz-actions">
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
          </section>
          <section className="bz-act" aria-label="Add the online price">
            <h3 className="bz-pu-acth">Add the online price</h3>
            <div className="bz-form">
              <F label="Online source" span>
                <input
                  className="input"
                  placeholder="Website or marketplace (Shopee, Lazada…)"
                  value={online.source}
                  onChange={(e) => setOnline({ ...online, source: e.target.value })}
                />
              </F>
              <F label="Listing link or ref">
                <input
                  className="input"
                  placeholder="Listing link or ref"
                  value={online.ref}
                  onChange={(e) => setOnline({ ...online, ref: e.target.value })}
                />
              </F>
              <F label="Online price for the same items">
                <input
                  className="input"
                  placeholder="Price for the same items"
                  inputMode="decimal"
                  value={online.amount}
                  onChange={(e) => setOnline({ ...online, amount: e.target.value })}
                />
              </F>
            </div>
            <ProofPicker site={null} refText={r.ref} items={onlineDoc} onChange={setOnlineDoc} documentsOnly required />
            <div className="bz-actions">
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
            <p className="bz-note">Each quote needs the supplier’s quotation and each online price a screenshot of the listing.</p>
          </section>
          {r.status === 'quoting' && (r.quotes.length > 0 || (data.onlineBuyMax != null && (r.online ?? []).length > 0)) && (
            <section className="bz-act" aria-label="Choose the quote">
              <h3 className="bz-pu-acth">Choose the quote and send for approval</h3>
              <div className="bz-form">
                <F label="Chosen quote" span>
                  <Select className="select" aria-label="Chosen quote" value={chosen} onChange={(e) => setChosen(e.target.value)}>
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
                  </Select>
                </F>
                <F label="Reason">
                  <input className="input" placeholder="Reason if not the lowest" value={note} onChange={(e) => setNote(e.target.value)} />
                </F>
                {!chosen.startsWith('online:') && (
                  <F label="Reason if dearer than online">
                    <input
                      className="input"
                      placeholder={`Reason if over ${data.rule.onlineTolerancePct}% above online`}
                      value={onlineReason}
                      onChange={(e) => setOnlineReason(e.target.value)}
                    />
                  </F>
                )}
                {urgent && (
                  <F label="Why urgent" span>
                    <input
                      className="input"
                      placeholder="Why it is urgent (needed)"
                      value={urgentWhy}
                      onChange={(e) => setUrgentWhy(e.target.value)}
                    />
                  </F>
                )}
              </div>
              {chosen.startsWith('online:') && (
                <p className="bz-note">
                  Buying online is allowed up to {rm(data.onlineBuyMax ?? 0)}. Finance approves the payment before you order, and the
                  platform receipt is attached when the invoice is matched.
                </p>
              )}
              <label className="small row" style={{ gap: 6, alignItems: 'center' }}>
                <input type="checkbox" aria-label="Urgent" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} />
                Urgent: the COO approves alone and the quotes follow within {data.rule.urgentQuotesWorkingDays} working days
              </label>
              <div className="bz-actions">
                <button
                  className="btn btn-primary"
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
            </section>
          )}
        </>
      )}
      {row.canCancel && <PurCancel id={r.id} ordered={r.status === 'ordered'} />}
      <PurReturns row={row} />
      {row.canApprove && (
        <section className="bz-act" aria-label="Your decision">
          <h3 className="bz-pu-acth">{row.nextTier === 'inventory' ? 'Inventory Manager check' : 'Your decision'}</h3>
          <F label="Note">
            <input
              className="input"
              placeholder="Comment (needed to approve or reject)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </F>
          <div className="bz-actions">
            <button
              className="btn btn-primary"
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
              className="btn btn-decide-no"
              disabled={act.busy || !note.trim()}
              onClick={() => act.run(() => api.purStep(r.id, 'reject', { note }), 'Rejected.')}
            >
              Reject
            </button>
          </div>
        </section>
      )}
      {row.canReopen && <Reopen r={r} />}
      {row.canPayOnline && (
        <section className="bz-act" aria-label="Online payment">
          <h3 className="bz-pu-acth">Approve the online payment</h3>
          <F label="Payment comment">
            <input className="input" placeholder="Comment (needed)" value={note} onChange={(e) => setNote(e.target.value)} />
          </F>
          <div className="bz-actions">
            <button
              className="btn btn-primary btn-decide-yes"
              disabled={act.busy || !note.trim()}
              onClick={() => act.run(() => api.purStep(r.id, 'pay_online', { note }), 'Online payment approved.')}
            >
              Approve paying the online platform
            </button>
          </div>
        </section>
      )}
      {row.canSeeUrgent && (
        <section className="bz-act" aria-label="Urgent purchase seen">
          <h3 className="bz-pu-acth">Urgent purchase: mark as seen</h3>
          <F label="CEO note">
            <input className="input" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          </F>
          <div className="bz-actions">
            <button
              className="btn"
              disabled={act.busy}
              onClick={() => act.run(() => api.purStep(r.id, 'urgent_seen', { note }), 'Marked as seen.')}
            >
              Seen
            </button>
          </div>
        </section>
      )}
      {proc && r.status === 'approved' && (
        <section className="bz-act" aria-label="Place the order">
          <h3 className="bz-pu-acth">Place the order</h3>
          <div className="bz-form">
            <F label="PO number">
              <input className="input" placeholder="Purchase order number" value={po} onChange={(e) => setPo(e.target.value)} />
            </F>
            <F label="Delivery promised by">
              <input className="input" type="date" aria-label="Delivery promised by" value={due} onChange={(e) => setDue(e.target.value)} />
            </F>
          </div>
          <div className="bz-actions">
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
        </section>
      )}
      {row.role === 'store' && r.status === 'ordered' && row.canWork && (
        <section className="bz-act" aria-label="Receive the goods">
          <h3 className="bz-pu-acth">Receive the goods</h3>
          <div className="bz-form">
            {r.lines.map((l, i) => (
              <F key={i} label={`Received ${l.item} (ordered ${l.qty})`}>
                <input
                  className="input num"
                  placeholder={`Received: ${l.item}`}
                  inputMode="numeric"
                  value={qty[i]}
                  onChange={(e) => setQty(qty.map((x, j) => (j === i ? e.target.value : x)))}
                />
              </F>
            ))}
            <F label="Receipt note" span>
              <input className="input" placeholder="Note (shortages, damage)" value={note} onChange={(e) => setNote(e.target.value)} />
            </F>
            <F label={doNeeded ? "Supplier's DO number" : "Supplier's DO number (if any)"}>
              <input className="input" placeholder="Delivery order number" value={doNo} onChange={(e) => setDoNo(e.target.value)} />
            </F>
          </div>
          <ProofPicker site={null} refText={`DO ${r.ref}`} items={doDoc} onChange={setDoDoc} documentsOnly required={doNeeded} />
          <p className="bz-note">Attach a photo or scan of the supplier's DO.</p>
          <details>
            <summary className="small">Some pieces damaged or the wrong item?</summary>
            <p className="bz-note">
              Only good pieces go into the store. Damaged and wrong pieces are kept for return to the supplier and show in Finance's invoice
              match.
            </p>
            <div className="bz-form">
              {r.lines.map((l, i) => (
                <F key={i} label={l.item} span>
                  <span className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    <input
                      className="input num"
                      style={{ maxWidth: 110 }}
                      inputMode="numeric"
                      placeholder="Damaged"
                      aria-label={`Damaged ${l.item}`}
                      value={bad[i].damaged}
                      onChange={(e) => setBad(bad.map((x, j) => (j === i ? { ...x, damaged: e.target.value } : x)))}
                    />
                    <input
                      className="input num"
                      style={{ maxWidth: 110 }}
                      inputMode="numeric"
                      placeholder="Wrong item"
                      aria-label={`Wrong item ${l.item}`}
                      value={bad[i].wrong}
                      onChange={(e) => setBad(bad.map((x, j) => (j === i ? { ...x, wrong: e.target.value } : x)))}
                    />
                    <input
                      className="input"
                      placeholder="What is wrong"
                      aria-label={`What is wrong ${l.item}`}
                      value={bad[i].note}
                      onChange={(e) => setBad(bad.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)))}
                    />
                  </span>
                </F>
              ))}
            </div>
          </details>
          <div className="bz-actions">
            <button
              className="btn btn-sm btn-primary"
              disabled={act.busy || (doNeeded && (!doNo.trim() || !doDoc.length))}
              onClick={() =>
                act.run(
                  () =>
                    api.purStep(r.id, 'receive', {
                      qty: qty.map(Number),
                      note,
                      ref: doNo.trim(),
                      proof: doDoc,
                      condition: bad.map((b) => ({ damaged: Number(b.damaged || 0), wrong: Number(b.wrong || 0), note: b.note.trim() })),
                    }),
                  'Goods received.',
                )
              }
            >
              Goods received
            </button>
          </div>
        </section>
      )}
      {row.role !== 'store' && r.status === 'ordered' && <p className="bz-note">A storekeeper counts and receives the goods.</p>}
      {row.canFinance && (
        <section className="bz-act" aria-label="Finance">
          <h3 className="bz-pu-acth">Match the invoice</h3>
          <div className="bz-form">
            <F label="Invoice number">
              <input
                className="input"
                placeholder="Invoice number"
                value={inv.number}
                onChange={(e) => setInv({ ...inv, number: e.target.value })}
              />
            </F>
            <F label="Invoice amount">
              <input
                className="input"
                placeholder="Invoice amount"
                inputMode="decimal"
                value={inv.amount}
                onChange={(e) => setInv({ ...inv, amount: e.target.value })}
              />
            </F>
            {r.chosenOnline == null && (
              <>
                <F label="e-Invoice UUID" span>
                  <input
                    className="input"
                    placeholder="e-Invoice UUID (MyInvois)"
                    value={inv.eInvoiceUuid}
                    onChange={(e) => setInv({ ...inv, eInvoiceUuid: e.target.value })}
                  />
                </F>
                <EInvoiceScan onValue={(uuid) => setInv((cur) => ({ ...cur, eInvoiceUuid: uuid }))} />
              </>
            )}
          </div>
          <div className="bz-actions">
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
              <Help className="bz-note">Bought online: attach the platform's receipt or order confirmation instead of an e-Invoice.</Help>
              <ProofPicker site={null} refText={r.ref} items={receipt} onChange={setReceipt} documentsOnly required />
            </>
          )}
          {r.match?.ok && (
            <>
              <F label="SQL Account ref">
                <input
                  className="input"
                  placeholder="SQL Account purchase invoice no."
                  value={sqlRef}
                  onChange={(e) => setSqlRef(e.target.value)}
                />
              </F>
              <div className="bz-actions">
                <button
                  className="btn btn-sm btn-primary"
                  disabled={act.busy || !sqlRef.trim()}
                  onClick={() => act.run(() => api.purStep(r.id, 'post', { sqlRef }), 'Recorded as entered in SQL Account.')}
                >
                  Entered in SQL Account
                </button>
              </div>
            </>
          )}
        </section>
      )}
      <ErrorNotice error={act.error} />
    </>
  );
}

function NewRequest({ data, onDone, initial }: { data: PurBoard; onDone: () => void; initial?: BuyMore | null }) {
  const act = useAction();
  const companies = data.raiseFor.length ? data.raiseFor : companiesOf(data);
  const [companyId, setCompanyId] = useState(initial?.companyId ?? companies[0]?.id ?? '');
  const [title, setTitle] = useState(
    initial ? (initial.lines.length === 1 ? `Restock ${initial.lines[0].item}` : `Restock ${initial.lines.length} store items`) : '',
  );
  const [category, setCategory] = useState<PurCategory>('UNIFORM');
  // choice: the picked store item ('stk:<id>' or 'sku:<id>'); stockItemId only when it is the company's own store item.
  const blank = { item: '', stockItemId: '', choice: '', qty: '', unitPrice: '' };
  const [lines, setLines] = useState<(typeof blank)[]>(
    initial?.lines.length
      ? initial.lines.map((l) => ({
          item: l.item,
          stockItemId: l.stockItemId,
          choice: `stk:${l.stockItemId}`,
          qty: l.qty == null ? '' : String(l.qty),
          unitPrice: l.unitPrice == null ? '' : String(l.unitPrice),
        }))
      : [blank],
  );
  // Fitri, 2 Dec 2026 ("why does the Store item dropdown have no options?"): the list comes from the server for the chosen
  // company: its own store, the Goodwill store (for those who may see it) and the item types in Items.
  const storeLoad = useLoad(() => (companyId ? api.purStoreItems(companyId) : Promise.resolve(null)), [companyId]);
  const choices = storeLoad.data && storeLoad.data.companyId === companyId ? storeLoad.data.choices : [];
  const input: PurRequestInput = {
    title,
    category,
    lines: lines.map((l) => ({ item: l.item, stockItemId: l.stockItemId || null, qty: Number(l.qty), unitPrice: Number(l.unitPrice) })),
  };
  const estimate = lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.unitPrice) || 0), 0);
  // The chain after raising, from the same function the server uses (purFlow on a draft of this form).
  const fp = data.flowPreview;
  const priced = input.lines.filter((l) => l.qty > 0 && l.unitPrice > 0);
  const preview =
    companyId && priced.length
      ? purFlow(purFlowDraft(companyId, fp.meId, priced), {
          today: fp.today,
          purchasesMax: fp.purchasesMax,
          posts: fp.posts,
          raiserIsOwner: fp.raiserIsOwner,
          recent: data.requests.filter((x) => x.req.companyId === companyId).map((x) => x.req),
        })
      : null;
  return (
    <>
      <div className="bz-form">
        {companies.length > 1 && (
          <F label="Company" span>
            <Select
              className="select"
              value={companyId}
              onChange={(e) => {
                setCompanyId(e.target.value);
                // Another company's own store items do not carry over; the typed item and price stay.
                setLines(lines.map((l) => ({ ...l, choice: '', stockItemId: '' })));
              }}
            >
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </F>
        )}
        <F label="What is being bought" span>
          <input className="input" placeholder="What is being bought, and why" value={title} onChange={(e) => setTitle(e.target.value)} />
        </F>
        <F label="Category" span>
          <Select className="select" value={category} onChange={(e) => setCategory(e.target.value as PurCategory)}>
            {Object.entries(CATEGORY).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
        </F>
      </div>
      <section className="bz-sec">
        <div className="bz-sec-head">
          <h3>Items</h3>
          <button className="btn btn-sm" onClick={() => setLines([...lines, blank])}>
            Add line
          </button>
        </div>
        {lines.map((l, i) => {
          const set = (patch: Partial<typeof l>) => setLines(lines.map((x, j) => (j === i ? { ...x, ...patch } : x)));
          const chosen = choices.find((c) => c.key === l.choice) ?? null;
          return (
            <div key={i} className="bz-act bz-pu-line">
              <span className="bz-sub">Line {i + 1}</span>
              <div className="bz-form">
                <F label="Store item">
                  <Select
                    className="select"
                    value={chosen ? l.choice : ''}
                    onChange={(e) => {
                      const c = choices.find((x) => x.key === e.target.value) ?? null;
                      set({
                        choice: c ? c.key : '',
                        stockItemId: c?.stockItemId ?? '',
                        item: c ? purStoreItemText(c) : l.item,
                        unitPrice: c?.price != null ? String(c.price) : l.unitPrice,
                      });
                    }}
                  >
                    <option value="">Not a store item</option>
                    {STORE_GROUPS.map(([src, label]) => {
                      const xs = choices.filter((c) => c.source === src);
                      return xs.length ? (
                        <optgroup key={src} label={label}>
                          {xs.map((c) => (
                            <option key={c.key} value={c.key}>
                              {choiceLabel(c)}
                            </option>
                          ))}
                        </optgroup>
                      ) : null;
                    })}
                  </Select>
                </F>
                <F label="Item">
                  <input className="input" placeholder="Item" value={l.item} onChange={(e) => set({ item: e.target.value })} />
                </F>
                <F label="Quantity">
                  <input
                    className="input num"
                    placeholder="Qty"
                    inputMode="numeric"
                    value={l.qty}
                    onChange={(e) => set({ qty: e.target.value })}
                  />
                </F>
                <F label="Estimated unit price">
                  <input
                    className="input num"
                    placeholder="Est. unit price"
                    inputMode="decimal"
                    value={l.unitPrice}
                    onChange={(e) => set({ unitPrice: e.target.value })}
                  />
                </F>
              </div>
              {chosen && (
                <p className="bz-note">
                  <span>Code</span> {chosen.code} · <span>Unit</span> {chosen.unit ?? '-'} · <span>In store</span> {chosen.onHand ?? '-'}
                  {chosen.price != null && chosen.priceFrom && (
                    <>
                      {' '}
                      · <span>{PRICE_FROM[chosen.priceFrom]}</span> {rm(chosen.price)}
                      {chosen.priceRef ? ` (${chosen.priceRef})` : ''}
                    </>
                  )}
                  {chosen.source !== 'own' && (
                    <>
                      <br />
                      <span>Named from the list only: receiving this line does not change a store count.</span>
                    </>
                  )}
                </p>
              )}
            </div>
          );
        })}
        {storeLoad.error && <p className="bz-note">The store item list could not be loaded. Type the item.</p>}
        {!storeLoad.loading && !storeLoad.error && storeLoad.data && !choices.length && (
          <p className="bz-note">No store items for this company yet. Type the item.</p>
        )}
      </section>
      {preview && (
        <section className="bz-sec" aria-label="After you raise it">
          <h3>After you raise it</h3>
          <FlowNotes flow={preview} />
          <FlowChain flow={preview} compact />
        </section>
      )}
      {initial && (
        <p className="bz-note">
          Filled from the low-stock {initial.lines.length === 1 ? 'row' : 'rows'}. Check the quantity and price; nothing is bought until it
          is quoted and approved.
        </p>
      )}
      <ErrorNotice error={act.error} />
      <div className="bz-form-foot">
        {initial && (
          <button className="btn" onClick={onDone}>
            Cancel
          </button>
        )}
        <button
          className="btn btn-primary"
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
        <span className="bz-sub">Estimated {rm(estimate)}</span>
      </div>
    </>
  );
}

const supChecks = (s: SupRow['supplier']): [string, boolean][] => [
  ['Bank verified', !!s.bank.verifiedOn],
  ['Conflict declaration', !!s.coiDeclaredOn],
  ['Anti-bribery', !!s.abcAckOn],
];
const supCanBlock = (row: SupRow) => (row.role === 'finance' || row.role === 'manager' || row.role === 'proc') && !row.supplier.blocked;
/** The supplier has a check step this person can record (Finance's bank, review or unblock; Procurement's declarations). */
const supHasSteps = (row: SupRow) => {
  const s = row.supplier;
  if (row.role === 'finance') return !s.bank.verifiedOn || !!s.blocked || row.state !== 'approved';
  return row.role === 'proc' && !s.blocked && (!s.coiDeclaredOn || !s.abcAckOn);
};

/** P107: the suppliers as one data table (not ready first, as before; the status filter splits them). */
const SUP_COLUMNS: DtColumn<SupRow>[] = [
  { id: 'name', label: 'Supplier', value: (r) => r.supplier.name, render: (r) => <strong>{r.supplier.name}</strong>, phone: 'title' },
  { id: 'company', label: 'Company', value: (r) => r.companyName, phone: 'sub' },
  {
    id: 'ssm',
    label: 'SSM number',
    value: (r) => r.supplier.ssmNo,
    render: (r) => <span className="mono">{r.supplier.ssmNo}</span>,
    hideBelow: 1200,
    phone: 'hidden',
  },
  {
    id: 'category',
    label: 'Category',
    value: (r) => r.supplier.categories.map((c) => CATEGORY[c]).join(', '),
    translate: true,
    hideBelow: 1300,
    phone: 'hidden',
  },
  {
    id: 'bank',
    label: 'Bank',
    value: (r) => r.supplier.bank.name,
    hideBelow: 1200,
    phone: 'hidden',
    render: (r) => (
      <span className="small">
        {r.supplier.bank.name} ending {r.supplier.bank.account.slice(-4)}
        {r.supplier.bank.verifiedOn ? `, verified by ${r.supplier.bank.verifiedBy}` : ''}
      </span>
    ),
  },
  {
    id: 'checks',
    label: 'Checks',
    value: (r) => r.missing.join(', '),
    sort: false,
    render: (r) => (
      <>
        <span className="bz-chips bz-pu-checks">
          {supChecks(r.supplier).map(([l, ok]) => (
            <span key={l} className="bz-pu-check" data-ok={ok}>
              {ok ? '✓' : '○'} {l}
            </span>
          ))}
        </span>
        {r.missing.length > 0 && <div className="bz-pu-warn">Missing: {r.missing.join(', ')}</div>}
        {r.record.orders > 0 && (
          <div className="small">
            Record: {r.record.orders} order{r.record.orders === 1 ? '' : 's'} · delivered on time {r.record.onTime}, late {r.record.late}
            {r.record.noDate ? `, no promised date ${r.record.noDate}` : ''}
            {r.record.lateOpen ? ` · ${r.record.lateOpen} open past the date` : ''} · {r.record.damaged} damaged and {r.record.wrong} wrong
            of {r.record.pieces} pieces
            {r.record.mismatches ? ` · ${r.record.mismatches} invoice mismatch${r.record.mismatches === 1 ? '' : 'es'}` : ''}
          </div>
        )}
        {r.supplier.blocked && (
          <div className="bz-pu-warn">
            Blocked by {r.supplier.blocked.by}: {r.supplier.blocked.note}
          </div>
        )}
      </>
    ),
  },
  {
    id: 'reviewed',
    label: 'Last review',
    value: (r) => r.supplier.reviewedOn,
    sort: 'date',
    hideBelow: 1100,
    render: (r) => (r.supplier.reviewedOn ? dateLabel(r.supplier.reviewedOn) : 'never'),
  },
  {
    id: 'status',
    label: 'Status',
    value: (r) => SUP_STATE[r.state][1],
    translate: true,
    render: (r) => <Chip tone={SUP_STATE[r.state][0]}>{SUP_STATE[r.state][1]}</Chip>,
  },
];
const SUP_FILTERS: DtFilter<SupRow>[] = [
  {
    id: 'status',
    label: 'Status',
    value: (r) => r.state,
    options: (Object.keys(SUP_STATE) as SupRow['state'][]).map((k) => ({ value: k, label: SUP_STATE[k][1] })),
  },
  { id: 'category', label: 'Category', value: (r) => r.supplier.categories, optionLabel: (v) => CATEGORY[v as PurCategory] ?? v },
  { id: 'company', label: 'Company', value: (r) => r.companyName },
];

function Suppliers({ data }: { data: PurBoard }) {
  const [form, setForm] = useState(false);
  // The Block… switch per supplier (it opens the reason box under the row, as it did under the line).
  const [blocking, setBlocking] = useState<Record<string, boolean>>({});
  const notReady = data.suppliers.filter((s) => s.state !== 'approved');
  const ready = data.suppliers.filter((s) => s.state === 'approved');
  return (
    <>
      {(isProc(data.roles) || data.supplierFor.length > 0) && (
        <Toolbar
          end={
            <>
              <ImportButton kind="purSupplier" />
              <button className="btn btn-primary" onClick={() => setForm(true)}>
                <PlusIcon size={16} weight="bold" aria-hidden="true" />
                Add supplier
              </button>
            </>
          }
        >
          {null}
        </Toolbar>
      )}
      <p className="notice" data-tone="info">
        A supplier can quote only when Finance has verified its bank account against a bank letter, it has signed a conflict-of-interest
        declaration and the anti-bribery acknowledgement (MACC Act s.17A), and its yearly review is current. New suppliers go on one group
        list: Finance checks them once and every company can buy from them.
      </p>
      {!data.suppliers.length && (
        <Card>
          <Empty
            title="No suppliers yet."
            action={
              isProc(data.roles) || data.supplierFor.length > 0 ? (
                <button className="btn btn-primary" onClick={() => setForm(true)}>
                  <PlusIcon size={16} weight="bold" aria-hidden="true" />
                  Add supplier
                </button>
              ) : undefined
            }
          >
            A purchase needs quotes from approved suppliers, so add them first.
          </Empty>
        </Card>
      )}
      {data.suppliers.length > 0 && (
        <Card
          title="Suppliers"
          sub={`${notReady.length} supplier${notReady.length === 1 ? '' : 's'} with checks to finish · ${ready.length} can quote`}
          flush
        >
          <DataTable
            label="Suppliers"
            stateKey="purchasing.suppliers"
            rows={[...notReady, ...ready]}
            rowKey={(r) => r.supplier.id}
            columns={SUP_COLUMNS}
            filters={SUP_FILTERS}
            searchPlaceholder="Search supplier, company or SSM number"
            rowTone={(r) => (SUP_STATE[r.state][0] === 'crit' ? 'crit' : SUP_STATE[r.state][0] === 'warn' ? 'warn' : undefined)}
            actions={(r) => [
              {
                label: blocking[r.supplier.id] ? 'Cancel' : 'Block…',
                hidden: !supCanBlock(r),
                onClick: () => setBlocking((b) => ({ ...b, [r.supplier.id]: !b[r.supplier.id] })),
              },
            ]}
            rowDetail={(r) =>
              supHasSteps(r) || (supCanBlock(r) && blocking[r.supplier.id]) ? (
                <SupplierSteps s={r} blocking={supCanBlock(r) && !!blocking[r.supplier.id]} />
              ) : null
            }
          />
        </Card>
      )}
      {form && (
        <Drawer title="Add supplier" sub="Finance verifies the bank account next." onClose={() => setForm(false)}>
          <NewSupplier data={data} onDone={() => setForm(false)} />
        </Drawer>
      )}
    </>
  );
}

/**
 * P107: a supplier's check steps under its row in the table (the same buttons, comment and block reason as the old
 * line). The Block… switch is the row's action; `blocking` opens the reason box here.
 */
function SupplierSteps({ s: row, blocking }: { s: SupRow; blocking: boolean }) {
  const [checkNote, setCheckNote] = useState('');
  const [formProof, setFormProof] = useState<ProofInput[]>([]);
  const act = useAction();
  const [note, setNote] = useState('');
  const s = row.supplier;
  const company = row.role === 'proc';
  const canBlock = supCanBlock(row);
  return (
    <div data-no-row-click>
      <div className="bz-pu-sup-acts">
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
        {company && !s.blocked && (!s.coiDeclaredOn || !s.abcAckOn) && (
          // Recheck T20 (28 Nov 2026): each date is set only with the supplier's signed form attached.
          <ProofPicker site={null} refText={`Supplier ${s.name}: signed form`} items={formProof} onChange={setFormProof} documentsOnly />
        )}
        <div className="bz-actions">
          {row.role === 'finance' && !s.bank.verifiedOn && (
            <button
              className="btn btn-sm"
              disabled={act.busy || !checkNote.trim()}
              onClick={() => act.run(() => api.purSupplierStep(s.id, 'verify_bank', checkNote), 'Bank account verified.')}
            >
              Bank verified against bank letter
            </button>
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
        {canBlock && blocking && (
          <div className="bz-pu-block">
            <Named label="Reason to block">
              <input
                className="input"
                aria-label="Reason to block"
                placeholder="Reason to block"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </Named>
            <button
              className="btn btn-sm btn-danger"
              disabled={act.busy || !note.trim()}
              onClick={() => act.run(() => api.purSupplierStep(s.id, 'block', note), 'Supplier blocked.')}
            >
              Block
            </button>
          </div>
        )}
        <ErrorNotice error={act.error} />
      </div>
    </div>
  );
}

function NewSupplier({ data, onDone }: { data: PurBoard; onDone: () => void }) {
  const act = useAction();
  const companies = data.supplierFor.length ? data.supplierFor : companiesOf(data);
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
    <>
      <div className="bz-form">
        {companies.length > 1 && (
          <F label="Company" span>
            <Select className="select" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </F>
        )}
        <F label="Supplier name" span>
          <input className="input" placeholder="Supplier name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </F>
        <F label="SSM number">
          <input className="input" placeholder="SSM number" value={f.ssmNo} onChange={(e) => setF({ ...f, ssmNo: e.target.value })} />
        </F>
        <F label="Category">
          <Select className="select" value={f.categories[0]} onChange={(e) => setF({ ...f, categories: [e.target.value as PurCategory] })}>
            {Object.entries(CATEGORY).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
        </F>
        <F label="Bank">
          <input className="input" placeholder="Bank" value={f.bankName} onChange={(e) => setF({ ...f, bankName: e.target.value })} />
        </F>
        <F label="Bank account number">
          <input
            className="input"
            placeholder="Bank account number"
            inputMode="numeric"
            value={f.bankAccount}
            onChange={(e) => setF({ ...f, bankAccount: e.target.value })}
          />
        </F>
        <label className="row small bz-span">
          <input type="checkbox" checked={f.coiDeclared} onChange={(e) => setF({ ...f, coiDeclared: e.target.checked })} />{' '}
          Conflict-of-interest declaration signed
        </label>
        <label className="row small bz-span">
          <input type="checkbox" checked={f.abcAck} onChange={(e) => setF({ ...f, abcAck: e.target.checked })} /> Anti-bribery
          acknowledgement signed
        </label>
      </div>
      <ErrorNotice error={act.error} />
      <div className="bz-form-foot">
        <button
          className="btn btn-primary"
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
      </div>
    </>
  );
}

function GoodwillBilling({ data }: { data: PurBoard }) {
  if (!data.billing.length) return null;
  return (
    <Card
      title="Goodwill Empire billing to companies (draft for Finance)"
      sub="Rental is counted for items a company's guard holds at month end; a sale is counted in the month the guard acknowledges it. Items still on their way to the guard are not billed yet. This is not an invoice or a payment."
    >
      <div className="bz-stack">
        {data.billing.map((b) => (
          <section key={b.month} className="bz-sec">
            <h3>{b.month}</h3>
            {b.companies.length === 0 ? (
              <p className="bz-note">Nothing to bill.</p>
            ) : (
              <div className="table-wrap">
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
                          <span className="bz-amt">{c.total.toFixed(2)}</span>
                          {c.missingPrices > 0 && (
                            <div>
                              <Chip tone="warn">
                                {c.missingPrices} price{c.missingPrices > 1 ? 's' : ''} missing
                              </Chip>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        ))}
      </div>
    </Card>
  );
}

type StockRow = PurBoard['stock'][number];
const stockFlags = (s: StockRow) => [
  ...(s.low ? ['low'] : []),
  ...(s.countDue ? ['countDue'] : []),
  ...(s.countDiff !== 0 ? ['diff'] : []),
  ...(s.item.opening && !s.item.opening.confirmed ? ['opening'] : []),
];
const STOCK_COLUMNS: DtColumn<StockRow>[] = [
  {
    id: 'item',
    label: 'Item',
    value: (s) => `${s.item.name}${s.item.size ? ` ${s.item.size}` : ''}`,
    phone: 'title',
    render: (s) => (
      <strong className="bz-pu-item">
        {s.item.name}
        {s.item.size ? ` ${s.item.size}` : ''}
      </strong>
    ),
  },
  { id: 'company', label: 'Company', value: (s) => s.companyName, hideBelow: 1100, phone: 'sub' },
  {
    id: 'onHand',
    label: 'In store',
    value: (s) => s.item.onHand,
    sort: 'number',
    render: (s) => (
      <>
        <span className="bz-amt">{s.item.onHand}</span>
        {s.low && (
          <div>
            <Chip tone="warn">Reorder</Chip>
          </div>
        )}
      </>
    ),
  },
  { id: 'out', label: 'With people', value: (s) => s.out, sort: 'number' },
  {
    id: 'life',
    label: 'Life so far',
    sort: false,
    hideBelow: 1200,
    phone: 'hidden',
    className: 'small',
    render: (s) => (
      <>
        {s.item.consumable
          ? `Bought ${s.life.received} · used ${s.life.issued}`
          : `Bought ${s.life.received} · issued ${s.life.issued} · back ${s.life.returned} · damaged ${s.life.damaged} · lost ${s.life.lost}`}
        {s.life.unconfirmed ? ` · ${s.life.unconfirmed} not confirmed` : ''}
      </>
    ),
  },
  {
    id: 'lastCount',
    label: 'Last count',
    value: (s) => s.item.lastCount?.on ?? '',
    sort: 'date',
    className: 'small',
    render: (s) => (
      <>
        <div>
          {s.item.lastCount
            ? `${dateLabel(s.item.lastCount.on)}, counted ${s.item.lastCount.counted}, witness ${s.item.lastCount.witness}`
            : 'Never'}
        </div>
        {(s.item.opening && !s.item.opening.confirmed) || s.countDiff !== 0 || s.countDue ? (
          <div className="bz-chips bz-pu-cellchips">
            {s.item.opening && !s.item.opening.confirmed && <Chip tone="warn">Opening stock to confirm</Chip>}
            {s.countDiff !== 0 && (
              <Chip tone="crit">{s.countDiff > 0 ? `${s.countDiff} more than the record` : `${-s.countDiff} short`}</Chip>
            )}
            {s.countDue && <Chip tone="warn">Count due</Chip>}
          </div>
        ) : null}
      </>
    ),
  },
];
const STOCK_FILTERS: DtFilter<StockRow>[] = [
  { id: 'company', label: 'Company', value: (s) => s.companyName },
  {
    id: 'flag',
    label: 'Needs',
    value: stockFlags,
    options: [
      { value: 'low', label: 'Reorder' },
      { value: 'countDue', label: 'Count due' },
      { value: 'diff', label: 'Count difference' },
      { value: 'opening', label: 'Opening stock to confirm' },
    ],
  },
  {
    id: 'kind',
    label: 'Kind',
    value: (s) => (s.item.consumable ? 'consumable' : 'returnable'),
    options: [
      { value: 'returnable', label: 'Issued and returned' },
      { value: 'consumable', label: 'Used up' },
    ],
  },
];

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
    <Card title="Goodwill prices and stock value">
      <p className="bz-note">
        Stock value {rm(v.value)}
        {v.noCost > 0 && ` (${v.noCost} item(s) in stock with no cost yet, not counted)`}. Cost comes from the purchase orders received, or
        is entered with a reason for opening stock. Selling at or below cost needs the Finance Director. Each change is kept in the audit
        log.
      </p>
      {rows.length === 0 ? (
        <Empty title="No Goodwill store items yet." />
      ) : (
        <div className="table-wrap">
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
                              <input className="input" placeholder="Reason" value={why} onChange={(e) => setWhy(e.target.value)} />
                              <div className="row">
                                <button
                                  className="btn btn-sm btn-primary btn-decide-yes"
                                  disabled={act.busy}
                                  onClick={() =>
                                    act.run(() => api.decideGoodwillSale(item.id, { approve: true, reason: why }), 'Approved.')
                                  }
                                >
                                  Approve
                                </button>
                                <button
                                  className="btn btn-sm btn-decide-no"
                                  disabled={act.busy}
                                  onClick={() =>
                                    act.run(() => api.decideGoodwillSale(item.id, { approve: false, reason: why }), 'Refused.')
                                  }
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
                            <Select
                              className="select"
                              aria-label="Charged as"
                              value={f.charge}
                              onChange={(e) => setF({ ...f, charge: e.target.value as '' | 'rental' | 'sale' })}
                            >
                              <option value="">Charged as (keep)</option>
                              <option value="rental">Rental</option>
                              <option value="sale">Sale</option>
                            </Select>
                            <input
                              className="input"
                              inputMode="decimal"
                              placeholder="Rental a month (RM)"
                              value={f.rentalMonthly}
                              onChange={(e) => setF({ ...f, rentalMonthly: e.target.value })}
                            />
                            <input
                              className="input"
                              inputMode="decimal"
                              placeholder="Sale price (RM)"
                              value={f.salePrice}
                              onChange={(e) => setF({ ...f, salePrice: e.target.value })}
                            />
                            <input
                              className="input"
                              inputMode="decimal"
                              placeholder="Unit cost (RM), opening stock"
                              value={f.unitCost}
                              onChange={(e) => setF({ ...f, unitCost: e.target.value })}
                            />
                            <input
                              className="input"
                              placeholder="Reason"
                              value={f.reason}
                              onChange={(e) => setF({ ...f, reason: e.target.value })}
                            />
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
        </div>
      )}
      <ErrorNotice error={act.error} />
    </Card>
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
        <Select className="select" aria-label={`Item register type for ${item.name}`} value={sku} onChange={(e) => setSku(e.target.value)}>
          <option value="">Not linked</option>
          {skus.map((k) => (
            <option key={k.id} value={k.id}>
              {k.code} {k.name}
            </option>
          ))}
        </Select>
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
  // P91: Add and Import at the top of the Store tab, not under the follow-up lists.
  const mayAdd = useRecordKinds().has('stockItem');
  // Serial items (D4) and "Buy more" on a low-stock row (23 Nov 2026) need this screen's data, so two columns are set here.
  const columns = STOCK_COLUMNS.map((c): DtColumn<StockRow> => {
    if (c.id === 'item')
      return {
        ...c,
        render: (s) => (
          <>
            <strong className="bz-pu-item">
              {s.item.name}
              {s.item.size ? ` ${s.item.size}` : ''}
            </strong>
            {s.item.itemSkuId && (
              <div className="muted small">
                Serial item: each unit received gets an item register ID (
                {data.serialSkus.find((k) => k.id === s.item.itemSkuId)?.code ?? s.item.itemSkuId})
              </div>
            )}
          </>
        ),
      };
    if (c.id === 'onHand')
      return {
        ...c,
        render: (s) => (
          <>
            <span className="bz-amt">{s.item.onHand}</span>
            {s.low && (
              <div>
                <Chip tone="warn">Reorder</Chip>
              </div>
            )}
            {s.buyMore && isProc(data.roles) && (
              <div data-no-row-click>
                <button
                  className="btn btn-sm"
                  title={s.buyMore.why}
                  onClick={() => onBuyMore({ companyId: s.item.companyId, lines: [buyLine(s)] })}
                >
                  <ShoppingCartIcon size={14} aria-hidden="true" /> Buy more{s.buyMore.qty ? ` (${s.buyMore.qty})` : ''}
                </button>
                {s.buyMore.onOrder && <div className="muted small">Already in {s.buyMore.onOrder}</div>}
                <div className="muted small">{s.buyMore.why}</div>
              </div>
            )}
          </>
        ),
      };
    return c;
  });
  return (
    <>
      {mayAdd && (
        <div className="imp-inline">
          <RecordButton kind="stockItem" label="Add store item" primary />
          <ImportButton kind="stockItem" />
        </div>
      )}
      {data.losses.length > 0 && (
        <Card title="Lost or damaged, waiting for confirmation" sub="The company manager confirms or refuses each loss." flush>
          <ul className="bz-rows">
            {data.losses.map((l) => (
              <li key={l.issue.id}>
                <LossLine l={l} />
              </li>
            ))}
          </ul>
        </Card>
      )}
      {data.toCollect.length > 0 && (
        <Card title="To collect from people who have left" flush>
          <ul className="bz-rows">
            {data.toCollect.map((t) => (
              <li key={t.issue.id}>
                <IssueLine t={t} canReturn={company} />
              </li>
            ))}
          </ul>
        </Card>
      )}
      {isProc(data.roles) && <RestockAll data={data} onBuyMore={onBuyMore} />}
      <Card title="Stock" sub={`${data.stock.length} item${data.stock.length === 1 ? '' : 's'} in the store`} flush>
        {/* P107: the store's items as a data table (search, filters, sort, pages; a card per item on a phone). */}
        <DataTable
          label="Stock"
          stateKey="purchasing.stock"
          rows={data.stock}
          rowKey={(s) => s.item.id}
          columns={columns}
          filters={STOCK_FILTERS}
          rowEnd={(s) => (
            <div className="bz-pu-rowacts">
              {company && <CountButton itemId={s.item.id} companyId={s.item.companyId} />}
              <RecordButton kind="stockItem" id={s.item.id} />
              {data.canLinkSku && !s.item.kitParts?.length && <SkuLink item={s.item} skus={data.serialSkus} />}
            </div>
          )}
          empty={<Empty title="No store items yet." action={<RecordButton kind="stockItem" label="Add store item" primary />} />}
        />
      </Card>
      {companiesOf(data).some((c) => c.id === 'goodwill') && <KitsPanel />}
      {company && companiesOf(data).some((c) => c.id === 'goodwill') && <UniformRequestQueue data={data} />}
      {/* P105: also for the OGM, who confirms supplies requests and decides the big adjustments and disposals, and for the
          readers (Finance, ACT, the COO, the CEO); each panel shows only what the server gives this person, nothing otherwise.
          The OGM and the Operations Director monitor the store but may start and confirm site supplies requests (23 Nov 2026). */}
      {companiesOf(data).some((c) => c.id === 'goodwill') && <SiteSuppliesPanel hideIfNothing={!company} />}
      {companiesOf(data).some((c) => c.id === 'goodwill') && (
        <InventoryPanel
          items={data.stock.filter((s) => s.item.companyId === 'goodwill').map((s) => ({ id: s.item.id, label: s.item.name }))}
        />
      )}
      {/* P107: the issue form above the issued list (the list is now a full-width table, not a half-width column). */}
      <div className="bz-stack">
        {company && <IssueForm data={data} />}
        {/* The server sends the latest 200 open issues; the table pages them all (the screen showed only the first 50). */}
        <Card title="Issued and not yet returned" sub={`${data.issues.length} issued`} flush>
          <IssuedTable rows={data.issues} canReturn={company} />
        </Card>
      </div>
      <GoodwillBilling data={data} />
      <GoodwillPrices data={data} />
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
    <div className="bz-row bz-pu-block-row" data-tone="warn">
      <span className="bz-row-main">
        <span className="bz-row-title">
          {l.issue.personName}: {l.issue.qty} x {l.itemName} {r.condition}
        </span>
        <span className="bz-row-meta">
          {l.companyName} · recorded by {r.by} {dateLabel(r.at.slice(0, 10))}
          {r.note ? ` · ${r.note}` : ''}
        </span>
      </span>
      <span className="bz-row-side">
        <WarningIcon size={18} aria-hidden="true" className="bz-pu-warnicon" />
      </span>
      <div className="bz-pu-sup-acts">
        {l.canConfirm ? (
          <div className="bz-pu-block">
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
              <Select className="select" aria-label="Cause" value={cause} onChange={(e) => setCause(e.target.value)}>
                <option value="">Not given</option>
                <option value="WEAR">Normal wear</option>
                <option value="ACCIDENT">Accident</option>
                <option value="NEGLIGENCE">Negligence (charged on next pay, HR reviews)</option>
                <option value="MISUSE">Misuse (charged on next pay, HR reviews)</option>
                <option value="UNKNOWN">Unknown</option>
              </Select>
            </label>
            {(cause === 'NEGLIGENCE' || cause === 'MISUSE') && (
              <>
                <span className="muted small">
                  Employment Act 1955 s.24: a damage deduction generally needs the worker’s written agreement or the Labour Director
                  General’s permission; HR reviews it before the pay run.
                </span>
                <ProofPicker site={null} refText="Photo of the damage" items={photo} onChange={setPhoto} documentsOnly />
              </>
            )}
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
        ) : (
          <p className="bz-note">Waiting for the company manager. The storekeeper never closes a loss alone.</p>
        )}
        <ErrorNotice error={act.error} />
      </div>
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
    <div className="bz-pu-count">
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
      <div className="bz-actions">
        <button
          className="btn btn-sm btn-primary"
          disabled={act.busy || counted === ''}
          onClick={() =>
            act
              .run(
                () => api.stockCount(itemId, Number(counted), witness),
                'Count recorded. A difference stays shown until it is explained.',
              )
              .then((x) => {
                if (x) setOpen(false);
              })
          }
        >
          Record count
        </button>
        <button className="btn btn-sm btn-ghost" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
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

type IssueRow = PurBoard['issues'][number];
const issueStateText = (i: Issue) =>
  i.disputed ? 'Disputed' : !i.acknowledged ? (i.handover ? handoverStage(i) : 'Not confirmed') : 'Confirmed';
const issueStateKey = (i: Issue) => (i.disputed ? 'disputed' : !i.acknowledged ? 'unconfirmed' : 'confirmed');
function IssueChip({ i }: { i: Issue }) {
  return <Chip tone={i.disputed ? 'crit' : !i.acknowledged ? 'warn' : 'ok'}>{issueStateText(i)}</Chip>;
}

/** P107: the issued items as a data table; Proof and Return stay as the row's buttons and open under the row. */
const ISSUE_COLUMNS: DtColumn<IssueRow>[] = [
  { id: 'person', label: 'Person', value: (t) => t.issue.personName, render: (t) => <strong>{t.issue.personName}</strong>, phone: 'title' },
  { id: 'item', label: 'Item', value: (t) => t.itemName, render: (t) => `${t.issue.qty} x ${t.itemName}`, phone: 'sub' },
  { id: 'company', label: 'Company', value: (t) => t.companyName, hideBelow: 1200 },
  {
    id: 'issued',
    label: 'Issued on',
    value: (t) => t.issue.issuedAt.slice(0, 10),
    sort: 'date',
    render: (t) => (
      <>
        {dateLabel(t.issue.issuedAt.slice(0, 10))}
        <div className="muted small">{t.issue.issuedBy}</div>
      </>
    ),
  },
  {
    id: 'serial',
    label: 'Serial',
    value: (t) => t.issue.serial,
    render: (t) => (t.issue.serial ? <span className="mono">{t.issue.serial}</span> : '–'),
    hideBelow: 1300,
    phone: 'hidden',
  },
  {
    id: 'state',
    label: 'Status',
    value: (t) => issueStateText(t.issue),
    translate: true,
    render: (t) => (
      <>
        <IssueChip i={t.issue} />
        {t.issue.acknowledged && t.issue.confirmedAt && (
          <div className="muted small">confirmed {dateLabel(t.issue.confirmedAt.slice(0, 10))}</div>
        )}
        {t.issue.handover && <div className="muted small">{handoverText(t.issue)}</div>}
        {t.issue.disputed && <div className="bz-pu-warn">The person says: {t.issue.disputed.note}</div>}
      </>
    ),
  },
];
const ISSUE_FILTERS: DtFilter<IssueRow>[] = [
  {
    id: 'state',
    label: 'Status',
    value: (t) => issueStateKey(t.issue),
    options: [
      { value: 'unconfirmed', label: 'Not confirmed' },
      { value: 'disputed', label: 'Disputed' },
      { value: 'confirmed', label: 'Confirmed' },
    ],
  },
  { id: 'item', label: 'Item', value: (t) => t.itemName },
  { id: 'company', label: 'Company', value: (t) => t.companyName },
];

function IssuedTable({ rows, canReturn }: { rows: IssueRow[]; canReturn: boolean }) {
  // Which rows have the delivery proof or the return form open (each was a switch on the old line).
  const [proof, setProof] = useState<Record<string, boolean>>({});
  const [ret, setRet] = useState<Record<string, boolean>>({});
  const flip = (set: typeof setProof, id: string) => set((m) => ({ ...m, [id]: !m[id] }));
  return (
    <DataTable
      label="Issued and not yet returned"
      stateKey="purchasing.issued"
      rows={rows}
      rowKey={(t) => t.issue.id}
      columns={ISSUE_COLUMNS}
      filters={ISSUE_FILTERS}
      searchText={(t) => `${t.issue.issuedBy} ${t.issue.serial ?? ''}`}
      searchPlaceholder="Search person, item, company or serial"
      rowTone={(t) => (t.issue.disputed ? 'crit' : undefined)}
      rowEnd={(t) =>
        t.issue.handover || canReturn ? (
          <span className="bz-actions bz-pu-rowbtns">
            {t.issue.handover && (
              <button className="btn btn-sm" aria-expanded={!!proof[t.issue.id]} onClick={() => flip(setProof, t.issue.id)}>
                Proof
              </button>
            )}
            {canReturn && (
              <button className="btn btn-sm" aria-expanded={!!ret[t.issue.id]} onClick={() => flip(setRet, t.issue.id)}>
                <ArrowCounterClockwiseIcon size={14} aria-hidden="true" />
                Return
              </button>
            )}
          </span>
        ) : null
      }
      rowDetail={(t) =>
        (t.issue.handover && proof[t.issue.id]) || (canReturn && ret[t.issue.id]) ? (
          <div className="bz-pu-sup-acts" data-no-row-click>
            {t.issue.handover && proof[t.issue.id] && <DeliveryProofPanel issueId={t.issue.id} />}
            {canReturn && ret[t.issue.id] && <IssueReturnForm t={t} />}
          </div>
        ) : null
      }
      empty={<Empty title="Nothing issued." />}
    />
  );
}

/** Record a return: the condition and what happened (P107: shared by the issued table and the leavers' list). */
function IssueReturnForm({ t }: { t: IssueRow }) {
  const act = useAction();
  const [condition, setCondition] = useState<'good' | 'worn' | 'damaged' | 'lost'>('good');
  const [note, setNote] = useState('');
  return (
    <>
      <div className="bz-act">
        <div className="bz-form">
          <F label="Condition">
            <select className="select" value={condition} onChange={(e) => setCondition(e.target.value as typeof condition)}>
              <option value="good">Good</option>
              <option value="worn">Worn</option>
              <option value="damaged">Damaged</option>
              <option value="lost">Lost</option>
            </select>
          </F>
          <F label="What happened">
            <input className="input" placeholder="What happened (damaged or lost)" value={note} onChange={(e) => setNote(e.target.value)} />
          </F>
        </div>
        <div className="bz-actions">
          <button
            className="btn btn-sm btn-primary"
            disabled={act.busy}
            onClick={() => act.run(() => api.stockReturn(t.issue.id, condition, note), 'Return recorded. Nothing is charged to the guard.')}
          >
            Record return
          </button>
        </div>
      </div>
      <ErrorNotice error={act.error} />
    </>
  );
}

function IssueLine({ t, canReturn }: { t: PurBoard['issues'][number]; canReturn: boolean }) {
  const [open, setOpen] = useState(false);
  const [proof, setProof] = useState(false);
  return (
    <div className="bz-row bz-pu-issue-row" data-tone={t.issue.disputed ? 'crit' : undefined}>
      <span className="bz-row-main">
        <span className="bz-row-title">
          {t.issue.personName}: {t.issue.qty} x {t.itemName}
        </span>
        <span className="bz-row-meta">
          {t.companyName} · issued {dateLabel(t.issue.issuedAt.slice(0, 10))} by {t.issue.issuedBy}
          {t.issue.serial ? ` · serial ${t.issue.serial}` : ''}
          {t.issue.acknowledged && t.issue.confirmedAt ? ` · confirmed ${dateLabel(t.issue.confirmedAt.slice(0, 10))}` : ''}
        </span>
        {t.issue.handover && <span className="bz-row-meta">{handoverText(t.issue)}</span>}
        {t.issue.disputed && <span className="bz-pu-warn">The person says: {t.issue.disputed.note}</span>}
      </span>
      <span className="bz-row-side">
        {t.issue.disputed ? (
          <Chip tone="crit">Disputed</Chip>
        ) : !t.issue.acknowledged ? (
          <Chip tone="warn">{t.issue.handover ? handoverStage(t.issue) : 'Not confirmed'}</Chip>
        ) : (
          <Chip tone="ok">Confirmed</Chip>
        )}
        {(t.issue.handover || canReturn) && (
          <span className="bz-actions bz-pu-rowbtns">
            {t.issue.handover && (
              <button className="btn btn-sm" aria-expanded={proof} onClick={() => setProof(!proof)}>
                Proof
              </button>
            )}
            {canReturn && (
              <button className="btn btn-sm btn-decide-no" aria-expanded={open} onClick={() => setOpen(!open)}>
                <ArrowCounterClockwiseIcon size={14} aria-hidden="true" />
                Send back
              </button>
            )}
          </span>
        )}
      </span>
      {(proof || open) && (
        <div className="bz-pu-sup-acts">
          {proof && <DeliveryProofPanel issueId={t.issue.id} />}
          {open && <IssueReturnForm t={t} />}
        </div>
      )}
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
    <Card title="Issue to a person" sub="Uniforms and equipment are never charged to the guard.">
      <div className="bz-stack">
        <div className="bz-form">
          {companies.length > 1 && (
            <F label="Company" span>
              <Select className="select" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </F>
          )}
          <F label="Find a person">
            <input className="input" placeholder="Find a guard or officer by name" value={find} onChange={(e) => setFind(e.target.value)} />
          </F>
          <F label="Person">
            <Select className="select" value={personId} onChange={(e) => setPersonId(e.target.value)}>
              <option value="">Choose…</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </F>
          <F label="Item" span>
            <Select className="select" value={itemId} onChange={(e) => setItemId(e.target.value)}>
              <option value="">Item…</option>
              {stock.map((s) => (
                <option key={s.item.id} value={s.item.id}>
                  {s.item.name}
                  {s.item.size ? ` ${s.item.size}` : ''} ({s.item.onHand} in store)
                </option>
              ))}
            </Select>
          </F>
          <F label="Quantity">
            <input className="input num" placeholder="Qty" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} />
          </F>
          <F label="Serial number">
            <input
              className="input"
              placeholder="Serial number (radios, bodycams, devices)"
              value={serial}
              onChange={(e) => setSerial(e.target.value)}
            />
          </F>
          {goodwillStore && (
            <>
              <F label="Operations Manager" span>
                <Select className="select" value={omUserId} onChange={(e) => setOmUserId(e.target.value)}>
                  <option value="">Operations Manager who takes it…</option>
                  {data.govOms.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                      {u.title ? ` (${u.title})` : ''}
                    </option>
                  ))}
                </Select>
              </F>
              {needsPatrol && (
                <F label="Patrolling officer" span>
                  <Select className="select" value={patrolPersonId} onChange={(e) => setPatrolPersonId(e.target.value)}>
                    <option value="">Patrolling officer who hands it to the guard…</option>
                    {patrols.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </Select>
                </F>
              )}
            </>
          )}
        </div>
        {goodwillStore ? (
          <p className="bz-note">
            The Operations Manager confirms receiving it. The patrolling officer and the guard then sign on the OM's screen, or the OM
            attaches their signed slips and a photo of the guard holding the item. The company is billed once the guard has it.
          </p>
        ) : (
          <>
            <Help className="bz-note">
              Someone with a Prima account confirms receipt in their own details. For a guard with no Prima account, attach the issue slip
              they signed.
            </Help>
            <ProofPicker site={null} refText="Issue slip" items={slip} onChange={setSlip} documentsOnly />
          </>
        )}
        <ErrorNotice error={act.error} />
        <div className="bz-actions">
          <button
            className="btn btn-primary"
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
            <HandCoinsIcon size={16} aria-hidden="true" />
            Issue
          </button>
        </div>
      </div>
    </Card>
  );
}

/** Correct a rejected request and send it again: fresh quotes and a fresh approval round; the rejected round is kept. */
function Reopen({ r }: { r: ReqRow['req'] }) {
  const act = useAction();
  const [note, setNote] = useState('');
  const [lines, setLines] = useState(r.lines.map((l) => ({ ...l, qty: String(l.qty), unitPrice: String(l.unitPrice) })));
  const put = (i: number, k: 'qty' | 'unitPrice', v: string) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  return (
    <section className="bz-act" aria-label="Correct and send again">
      <h3 className="bz-pu-acth">Correct and send again</h3>
      <p className="bz-note">Correct what the rejection asked for, say what changed, and send it back for fresh quotes and approval.</p>
      <div className="bz-pu-reopen">
        {lines.map((l, i) => (
          <div key={i} className="bz-pu-reopen-line">
            <span className="bz-pu-reopen-item">{l.item}</span>
            <input
              className="input num"
              aria-label={`${l.item} quantity`}
              inputMode="numeric"
              value={l.qty}
              onChange={(e) => put(i, 'qty', e.target.value)}
            />
            <input
              className="input num"
              aria-label={`${l.item} estimated price`}
              inputMode="decimal"
              value={l.unitPrice}
              onChange={(e) => put(i, 'unitPrice', e.target.value)}
            />
          </div>
        ))}
      </div>
      <F label="What was corrected">
        <input className="input" placeholder="What was corrected (required)" value={note} onChange={(e) => setNote(e.target.value)} />
      </F>
      <div className="bz-actions">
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
    </section>
  );
}

/**
 * Uniform requests from government Operations Managers (Fauzan, 11 Nov 2026). The store issues the uniform to the OM who
 * asked (then the patrolling officer, then the guard, who sign on the OM's phone), or refuses with a reason.
 */
export function UniformRequestQueue({ data }: { data: PurBoard }) {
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
      {/* P107: the requests (last 60 days, from the server) as a data table; the Issue / Refuse form stays open under
          each waiting request, as it was. */}
      {q.requests.length > 0 && (
        <DataTable
          label="Uniform requests from Operations Managers"
          stateKey="purchasing.uniform-requests"
          rows={q.requests}
          rowKey={(r) => r.id}
          columns={UREQ_COLUMNS}
          filters={UREQ_FILTERS}
          searchText={(r) => `${r.staffNo} ${r.requestedBy}`}
          rowTone={(r) => (r.status === 'open' ? 'warn' : undefined)}
          rowDetail={(r) =>
            r.status === 'open' ? (
              <div data-no-row-click>
                <DecideUniform r={r} data={data} />
              </div>
            ) : null
          }
        />
      )}
    </section>
  );
}

type UReqRow = UniformRequests['requests'][number];
const UREQ_COLUMNS: DtColumn<UReqRow>[] = [
  { id: 'item', label: 'Item', value: (r) => r.itemName, render: (r) => <strong>{`${r.qty} x ${r.itemName}`}</strong>, phone: 'title' },
  { id: 'person', label: 'For', value: (r) => r.personName, render: (r) => `${r.personName} (${r.staffNo})`, phone: 'sub' },
  {
    id: 'asked',
    label: 'Asked on',
    value: (r) => r.requestedAt.slice(0, 10),
    sort: 'date',
    render: (r) => (
      <>
        {dateLabel(r.requestedAt.slice(0, 10))}
        <div className="muted small">{r.requestedBy}</div>
      </>
    ),
  },
  {
    id: 'reason',
    label: 'Reason',
    value: (r) => r.reason,
    hideBelow: 1100,
    render: (r) => (
      <span className="small">
        {r.reason}
        <span className="muted">
          {` · ${r.history.pieces} piece${r.history.pieces === 1 ? '' : 's'} in 12 months`}
          {r.history.last ? `, last ${dateLabel(r.history.last)}` : ''}
          {r.early ? ' · within 6 months of the last piece' : ''}
          {r.guardPays ? ` · guard pays, receipt ${r.guardPays.receiptNo}, RM${r.guardPays.amount.toFixed(2)}` : ''}
        </span>
      </span>
    ),
  },
  {
    id: 'status',
    label: 'Status',
    value: (r) => UREQ_LABEL[r.status],
    translate: true,
    render: (r) => (
      <>
        <Chip tone={UREQ_TONE[r.status]}>{UREQ_LABEL[r.status]}</Chip>
        {r.decided && (
          <div className="small">
            {r.decided.by} {dateLabel(r.decided.at.slice(0, 10))}
            {r.decided.note ? `: ${r.decided.note}` : ''}
          </div>
        )}
      </>
    ),
  },
];
const UREQ_FILTERS: DtFilter<UReqRow>[] = [
  {
    id: 'status',
    label: 'Status',
    value: (r) => r.status,
    options: (Object.keys(UREQ_LABEL) as UReqRow['status'][]).map((k) => ({ value: k, label: UREQ_LABEL[k] })),
  },
  { id: 'item', label: 'Item', value: (r) => r.itemName },
];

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
          <Select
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
          </Select>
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
