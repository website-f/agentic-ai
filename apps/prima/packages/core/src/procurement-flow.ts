// Who acts next on a purchase, and what the store can offer the New purchase form (Fitri, 2 Dec 2026: "When purchasing,
// the details don't show who should approve; it must show the proper flow: what's next, who needs to approve, and after
// approval what's next"; "During New purchase, why does the Store item dropdown have no options? Didn't our system
// already have some?").
//
// One set of rules for both the server and the screen: purStep's submit fixes the approvers with purApprovalTiers and
// purSplitWith, and purFlow walks the same functions to show the whole chain, before raising (a preview from the
// estimate) and on every purchase (fixed once it is sent for approval). Read-only: nothing here approves or moves
// anything.

import { GOV_OPS_COMPANY_ID } from './access';
import type { ItemLot, ItemSku, PhysicalItem } from './items';
import { lastPaidFor } from './purchase';
import { RULES } from './rules';
import { addDays } from './time';
import type { Id, IsoDate, PurRequest, PurTier, StockItem } from './types';

// ---------- The approvers (the same function purStep's submit uses) ----------

export interface PurTierInput {
  /** The amount that decides: the larger of the estimate and the chosen quote or listing. */
  amount: number;
  /** The CEO's purchase limit (Fauzan, 3 Nov 2026); null: no limit set, the full chain decides. */
  purchasesMax: number | null;
  /** Split purchase found (rule FIVE-GAPS): the full chain decides. */
  split: boolean;
  /** D5: urgent, the COO approves alone. */
  urgent: boolean;
  /** The Inventory Managers with open access (D1). */
  inventoryManagerIds: Id[];
  raisedById: Id;
  /** Who sends it for approval; null in a preview (not known yet). */
  submitterId: Id | null;
  /** P78: raised by the owner (the CEO record): the COO approves in the CEO's place. */
  raiserIsOwner: boolean;
  approvers?: ('coo' | 'ceo')[];
}

/**
 * The approval tiers of a purchase, in order. Within the CEO's purchase limit the COO approves alone; above it, with no
 * limit, or split to stay under it, the COO then the CEO (Fauzan, 3 Nov and 29 Nov 2026). The Inventory Manager checks
 * first unless they raised or sourced it or there is none (D1, 23 Nov 2026). Urgent: the COO alone (D5). The owner's own
 * purchase is never approved by the owner (P78).
 */
export function purApprovalTiers(a: PurTierInput): PurTier[] {
  const approvers = a.approvers ?? RULES.procurement.value.approvers;
  const lim = a.purchasesMax;
  const tiers: PurTier[] = a.urgent ? ['coo'] : lim != null && a.amount <= lim && !a.split ? approvers.filter((x) => x !== 'ceo') : [...approvers];
  if (!a.urgent) {
    const imInvolved = a.inventoryManagerIds.some((id) => id === a.raisedById || (a.submitterId != null && id === a.submitterId));
    if (a.inventoryManagerIds.length && !imInvolved) tiers.unshift('inventory');
  }
  if (a.raiserIsOwner && tiers.includes('ceo')) {
    tiers.splice(tiers.indexOf('ceo'), 1);
    if (!tiers.length) tiers.push('coo');
  }
  return tiers;
}

/**
 * Split purchases (Fauzan, 29 Nov 2026): under the limit, but together with other purchases of the same company from
 * the same supplier or for the same item sent in the last 14 days, over it. Only asked when the amount is within the
 * limit and it is not urgent (the caller checks).
 */
export function purSplitWith(
  r: Pick<PurRequest, 'id' | 'companyId' | 'lines'>,
  amount: number,
  supplierId: Id | null,
  limit: number,
  today: IsoDate,
  requests: PurRequest[],
): PurRequest['splitWith'] {
  const since = addDays(today, -RULES.fiveGaps.value.splitWindowDays);
  const items = new Set(r.lines.map((l) => l.item.trim().toLowerCase()).filter(Boolean));
  const near = requests.filter(
    (x) =>
      x.id !== r.id &&
      x.companyId === r.companyId &&
      !['rejected', 'cancelled', 'quoting'].includes(x.status) &&
      !!x.submitted &&
      x.submitted.at.slice(0, 10) >= since &&
      ((supplierId && x.chosenSupplierId === supplierId) || x.lines.some((l) => items.has(l.item.trim().toLowerCase()))),
  );
  const together = Math.round((amount + near.reduce((n, x) => n + x.total, 0)) * 100) / 100;
  return near.length && together > limit ? { refs: near.map((x) => x.ref), together, limit } : null;
}

// ---------- The whole chain of one purchase ----------

export type PurFlowKey = 'quotes' | PurTier | 'ceo_seen' | 'pay_online' | 'order' | 'receive' | 'match' | 'post';
/** done; now (waiting for this); next (right after now); later; stopped (rejected or cancelled here). */
export type PurFlowState = 'done' | 'now' | 'next' | 'later' | 'stopped';
/** Why the CEO is or is not in the chain. */
export type PurCeoWhy = 'over_limit' | 'no_limit' | 'split' | 'within_limit' | 'urgent' | 'owner_raised';

export interface PurFlowStep {
  key: PurFlowKey;
  state: PurFlowState;
  /** The people holding the post who may act on this purchase (an approver never their own purchase). Empty: shown by post only. */
  names: string[];
  /** An approval with nobody left who may give it (everyone in the post raised, sent or already approved it). */
  nobody: boolean;
  /** Who did it, when and with what comment (or who rejected or cancelled it here). */
  done: { by: string; at: string; note: string } | null;
}

export interface PurFlow {
  steps: PurFlowStep[];
  /** The approvers are fixed once it is sent for approval; before that they are worked out from the estimate. */
  fixed: boolean;
  /** The amount the approvers were worked out from, and whether it is still the estimate. */
  amount: number;
  estimated: boolean;
  limit: number | null;
  ceo: PurCeoWhy;
  split: PurRequest['splitWith'];
  /** D1: no Inventory Manager check: the Inventory Manager raised or sent it, or there is none yet. */
  noInventoryCheck: 'involved' | 'none' | null;
  /** Office purchase: 3 shop quotes and 2 online prices (Part U-X14). */
  quotesNeeded: number;
  onlineNeeded: number;
  stopped: { kind: 'rejected' | 'cancelled'; by: string; at: string; note: string } | null;
}

export interface PurPost {
  id: Id;
  name: string;
}

export interface PurFlowContext {
  today: IsoDate;
  purchasesMax: number | null;
  /** Who holds each post (open access only). */
  posts: { proc: PurPost[]; inventory: PurPost[]; store: PurPost[]; coo: PurPost[]; ceo: PurPost[] };
  /** P78: the raiser is the owner (the CEO record). */
  raiserIsOwner: boolean;
  /** The same company's purchases, for the split check while it is still being quoted. */
  recent?: PurRequest[];
}

/** What the flow reads from a purchase; a New purchase preview passes a draft (purFlowDraft). */
export type PurFlowInput = Pick<PurRequest, 'id' | 'companyId' | 'lines' | 'total' | 'raisedById' | 'status' | 'quotes' | 'tiers' | 'approvals' | 'rejected' | 'po' | 'grn' | 'invoice' | 'match' | 'posted'> &
  Partial<Pick<PurRequest, 'submitted' | 'cancelled' | 'urgent' | 'splitWith' | 'chosenOnline' | 'onlinePay' | 'forOffice' | 'returns'>>;

/** A purchase not raised yet, for the New purchase preview. */
export function purFlowDraft(companyId: Id, raisedById: Id, lines: PurRequest['lines'], forOffice = false): PurFlowInput {
  const total = Math.round(lines.reduce((n, l) => n + (l.qty > 0 ? l.qty : 0) * (l.unitPrice > 0 ? l.unitPrice : 0), 0) * 100) / 100;
  return { id: '', companyId, lines, total, raisedById, status: 'quoting', quotes: [], tiers: [], approvals: [], rejected: null, po: null, grn: null, invoice: null, match: null, posted: null, forOffice };
}

/**
 * The whole chain of one purchase: each step, who acts (post and names), its state, and who did it. Before it is sent for
 * approval the approvers come from purApprovalTiers on the estimate (or the lowest quote when higher) and the split check
 * by item; afterwards they are the tiers fixed on the purchase.
 */
export function purFlow(r: PurFlowInput, ctx: PurFlowContext): PurFlow {
  const rule = RULES.procurement.value;
  const fixed = r.tiers.length > 0;
  const urgent = !!r.urgent;
  const lowest = r.quotes.length ? Math.min(...r.quotes.map((q) => q.amount)) : 0;
  const amount = Math.max(r.total, lowest);
  const lim = ctx.purchasesMax;
  const imIds = ctx.posts.inventory.map((p) => p.id);
  const split = fixed
    ? (r.splitWith ?? null)
    : !urgent && lim != null && amount <= lim
      ? purSplitWith(r, amount, null, lim, ctx.today, ctx.recent ?? [])
      : null;
  const tiers = fixed ? r.tiers : purApprovalTiers({ amount, purchasesMax: lim, split: !!split, urgent, inventoryManagerIds: imIds, raisedById: r.raisedById, submitterId: r.submitted?.byId ?? null, raiserIsOwner: ctx.raiserIsOwner });
  const ceo: PurCeoWhy = urgent
    ? 'urgent'
    : tiers.includes('ceo')
      ? split
        ? 'split'
        : lim == null
          ? 'no_limit'
          : 'over_limit'
      : ctx.raiserIsOwner && (lim == null || amount > lim || !!split)
        ? 'owner_raised'
        : 'within_limit';
  const noInventoryCheck = urgent || tiers.includes('inventory') ? null : imIds.length ? 'involved' : 'none';

  const approvedIds = r.approvals.map((a) => a.byId);
  const others = (ps: PurPost[], not: (Id | null | undefined)[]) => ps.filter((p) => !not.includes(p.id)).map((p) => p.name);
  const step = (key: PurFlowKey, done: PurFlowStep['done'], names: string[] = [], approval = false): PurFlowStep => ({ key, state: 'later', names, nobody: approval && !done && !names.length, done });
  const steps: PurFlowStep[] = [];
  const sub = r.submitted ?? null;
  steps.push(step('quotes', sub ? { by: sub.by, at: sub.at, note: sub.note } : null, others(ctx.posts.proc.length ? ctx.posts.proc : ctx.posts.inventory, [])));
  tiers.forEach((t, i) => {
    const a = r.approvals[i];
    const names =
      t === 'inventory'
        ? others(ctx.posts.inventory, [r.raisedById, sub?.byId, ...approvedIds])
        : t === 'coo'
          ? others(ctx.posts.coo, [r.raisedById, ...approvedIds])
          : t === 'ceo'
            ? others(ctx.posts.ceo, [r.raisedById, ...approvedIds])
            : [];
    steps.push(step(t, a ? { by: a.by, at: a.at, note: a.note } : null, names, true));
  });
  const online = r.chosenOnline != null;
  if (online) steps.push(step('pay_online', r.onlinePay ? { by: r.onlinePay.by, at: r.onlinePay.at, note: r.onlinePay.note } : null));
  steps.push(step('order', r.po ? { by: r.po.by, at: r.po.at, note: r.po.ref } : null, others(ctx.posts.proc.length ? ctx.posts.proc : ctx.posts.inventory, [])));
  steps.push(step('receive', r.grn ? { by: r.grn.by, at: r.grn.at, note: r.grn.doNo ?? r.grn.note } : null, others(ctx.posts.store, approvedIds)));
  steps.push(step('match', r.match?.ok ? { by: r.match.by, at: r.match.at, note: r.invoice?.number ?? '' } : null));
  steps.push(step('post', r.posted ? { by: r.posted.by, at: r.posted.at, note: r.posted.sqlRef } : null));
  // D5: the CEO sees an urgent purchase the COO approved alone; it runs beside the order and holds nothing up.
  if (urgent) {
    const seen = r.urgent!.ceoSeen;
    steps.splice(1 + tiers.length, 0, step('ceo_seen', seen ? { by: seen.by, at: seen.at, note: seen.note } : null, ctx.posts.ceo.map((p) => p.name)));
  }

  // States: everything before the first open step is done; the first open step is now (or stopped), the one after next.
  const stoppedAt = r.status === 'rejected' && r.rejected ? r.rejected : r.status === 'cancelled' ? (r.cancelled ?? null) : null;
  const stopped = stoppedAt ? { kind: r.status === 'rejected' ? ('rejected' as const) : ('cancelled' as const), by: stoppedAt.by, at: stoppedAt.at, note: stoppedAt.note } : null;
  // Older purchases may lack a record of an early step (no "submitted" before 23 Nov 2026): the status says it is behind.
  const reached: Record<string, number> = { quoting: 0, awaiting_approval: 1, rejected: 1, cancelled: 0, approved: 2, ordered: 3, received: 4, posted: 6 };
  const stage = (k: PurFlowKey) => (k === 'quotes' ? 1 : k === 'pay_online' || k === 'order' ? 3 : k === 'receive' ? 4 : k === 'match' ? 5 : k === 'post' ? 6 : 2);
  const behind = (k: PurFlowKey) => (reached[r.status] ?? 0) >= stage(k) || (k === 'quotes' && fixed);
  let open = -1;
  steps.forEach((s, i) => {
    if (s.key === 'ceo_seen') {
      // Beside the chain: due once the COO has approved.
      s.state = s.done ? 'done' : stopped ? 'later' : ['quoting', 'awaiting_approval'].includes(r.status) ? 'later' : 'now';
      return;
    }
    if (s.done || behind(s.key)) {
      s.state = 'done';
      s.nobody = false;
      return;
    }
    if (open < 0) {
      open = i;
      s.state = stopped ? 'stopped' : 'now';
      if (stopped) {
        s.done = { by: stopped.by, at: stopped.at, note: stopped.note };
        s.nobody = false;
      }
      return;
    }
    s.state = !stopped && steps.slice(open + 1, i).every((x) => x.key === 'ceo_seen') ? 'next' : 'later';
  });

  return {
    steps,
    fixed,
    amount,
    estimated: !fixed && r.quotes.length === 0,
    limit: lim,
    ceo,
    split,
    noInventoryCheck,
    quotesNeeded: amount > rule.quotesAbove ? rule.quotesNeeded : 1,
    onlineNeeded: r.forOffice ? rule.officeOnlineChecksNeeded : rule.onlineChecksNeeded,
    stopped,
  };
}

/** The people in each procurement post, from the accounts (open access, not integrations). */
export function purPosts<U extends { id: Id; name: string; integration?: unknown; department?: string | null; procRole?: string | null; opsTier?: string | null }>(
  users: U[],
  isOpen: (u: U) => boolean,
): PurFlowContext['posts'] {
  const live = users.filter((u) => !u.integration && isOpen(u));
  const pick = (f: (u: (typeof live)[number]) => boolean) => live.filter(f).map((u) => ({ id: u.id, name: u.name }));
  return {
    proc: pick((u) => u.department === 'procurement' && u.procRole !== 'manager' && u.procRole !== 'storekeeper'),
    inventory: pick((u) => u.department === 'procurement' && u.procRole === 'manager'),
    store: pick((u) => u.department === 'procurement' && u.procRole === 'storekeeper'),
    coo: pick((u) => u.opsTier === 'coo'),
    ceo: pick((u) => u.opsTier === 'ceo'),
  };
}

// ---------- The store items a New purchase can pick ----------

/**
 * One choice in the New purchase "Store item" picker.
 * - own: the purchasing company's own store item: goods received go into it (stockItemId is set).
 * - goodwill: an item of the Goodwill store, where the group's operational equipment is kept (Fauzan, 2 Nov 2026). For
 *   another company it names the item and its price only; goods received do not go into the Goodwill store.
 * - type: an item type in the Items register (the old system's lists were loaded there, P98/P106), with its stock in
 *   the company's and the Goodwill stores. It names the item and its price only.
 */
export interface PurStoreChoice {
  key: string;
  source: 'own' | 'goodwill' | 'type';
  /** Set only when goods received go into this store item (the purchasing company's own store). */
  stockItemId: Id | null;
  skuId: Id | null;
  code: string;
  name: string;
  size: string | null;
  unit: string | null;
  onHand: number | null;
  price: number | null;
  /** last_paid: the last purchase received; unit_cost: the store's average cost; old_cost: the old system's cost. */
  priceFrom: 'last_paid' | 'unit_cost' | 'old_cost' | null;
  /** The purchase the last price came from. */
  priceRef: string | null;
}

export interface PurStoreSources {
  /** Store items of the purchasing company and of the Goodwill store. */
  stockItems: StockItem[];
  /** Purchases of the same companies (for the last price paid). */
  requests: PurRequest[];
  /** The Items register (empty when its module is not installed). */
  skus?: ItemSku[];
  lots?: Pick<ItemLot, 'skuId' | 'custody' | 'qty'>[];
  units?: Pick<PhysicalItem, 'skuId' | 'custody' | 'state' | 'componentIds'>[];
  /** Whether the person may see the Goodwill store's prices (its own roles, Finance and leaders). */
  seesGoodwillMoney: boolean;
  /** Whether the person may see the old system's cost on item types (P98: stores, managers, Finance, leaders). */
  seesTypeMoney: boolean;
}

const money = (s: string | null | undefined): number | null => {
  const n = Number(String(s ?? '').replace(/[^0-9.]/g, ''));
  return s != null && String(s).trim() !== '' && Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
};

/**
 * The store items a purchase for this company can pick: its own store first (received into it), then the Goodwill
 * store, then the Items register's item types not already linked to one of those store items. Sets (kits) hold no stock
 * of their own and are left out; their parts are bought one by one.
 */
export function purStoreChoices(companyId: Id, src: PurStoreSources): PurStoreChoice[] {
  const store = (it: StockItem) => it.companyId === companyId || it.companyId === GOV_OPS_COMPANY_ID;
  const items = src.stockItems.filter((it) => store(it) && !it.kitParts?.length);
  const out: PurStoreChoice[] = [];
  for (const it of items) {
    const own = it.companyId === companyId;
    const sees = own || src.seesGoodwillMoney;
    const last = sees ? lastPaidFor(it.id, src.requests.filter((r) => r.companyId === it.companyId), '') : null;
    const price = last?.unitPrice ?? (sees && it.unitCost != null && it.unitCost > 0 ? it.unitCost : null);
    out.push({
      key: `stk:${it.id}`,
      source: own ? 'own' : 'goodwill',
      stockItemId: own ? it.id : null,
      skuId: it.itemSkuId ?? null,
      code: it.sku,
      name: it.name,
      size: it.size,
      unit: null,
      onHand: it.onHand,
      price,
      priceFrom: last ? 'last_paid' : price != null ? 'unit_cost' : null,
      priceRef: last?.ref ?? null,
    });
  }
  const linked = new Set(items.map((it) => it.itemSkuId).filter(Boolean));
  const inStore = (c: { kind: string; partyId: Id }) => c.kind === 'store' && (c.partyId === companyId || c.partyId === GOV_OPS_COMPANY_ID);
  const count = new Map<Id, number>();
  for (const l of src.lots ?? []) if (inStore(l.custody)) count.set(l.skuId, (count.get(l.skuId) ?? 0) + l.qty);
  for (const u of src.units ?? [])
    if (inStore(u.custody) && u.state !== 'disposed' && !u.componentIds?.length) count.set(u.skuId, (count.get(u.skuId) ?? 0) + 1);
  for (const s of src.skus ?? []) {
    if (s.tracking === 'KIT' || linked.has(s.id)) continue;
    const unitCost = src.seesTypeMoney ? (money(s.units?.find((u) => u.cost)?.cost) ?? money(s.lastCost?.cost)) : null;
    out.push({
      key: `sku:${s.id}`,
      source: 'type',
      stockItemId: null,
      skuId: s.id,
      code: s.code,
      name: s.name,
      size: s.size,
      unit: s.uomLabel ?? s.uom,
      onHand: count.get(s.id) ?? (src.skus ? 0 : null),
      price: unitCost,
      priceFrom: unitCost != null ? 'old_cost' : null,
      priceRef: null,
    });
  }
  const rank = { own: 0, goodwill: 1, type: 2 } as const;
  return out.sort((a, b) => rank[a.source] - rank[b.source] || a.name.localeCompare(b.name) || (a.size ?? '').localeCompare(b.size ?? ''));
}

/** The text a chosen store item puts in the purchase line's Item field. */
export function purStoreItemText(c: Pick<PurStoreChoice, 'name' | 'size' | 'code' | 'source'>): string {
  const base = `${c.name}${c.size ? ` ${c.size}` : ''}`;
  // A Goodwill or Items register pick is not linked to the line, so its code is kept in the text.
  return (c.source === 'own' ? base : `${base} (${c.code})`).slice(0, 80);
}
