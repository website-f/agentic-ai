import { quotationCostCheck, type QuotationCostCheck } from './quotation-cost';
import { minimumWageIn } from './minimum-wage';
import type { FinSiteCostKind } from './finance-site-checks';
import type { FinBillingLine } from './finance-billing';
import { RULES } from './rules';
import type { StatutorySettings } from './statutory';
import { addDays, daysBetween } from './time';
import type { ClientAccount, Contract, ContractVersion, FinStatus, Id, IsoDate, IsoDateTime } from './types';

/**
 * Profit controls (Fauzan, 28 Nov 2026: study "Making Prima secure group profit"; "1. Ok 2. Ok 3. Ok 4. Ok but add also
 * make sure staff dont put extra hours than what client wanted to be billed", "5. Yes"). Prima already measured profit;
 * these make a person decide when it goes wrong:
 *  1. every live contract is checked against today's cost every month, and one below cost or below the margin floor
 *     goes on a reprice list (the company manager proposes, the CEO approves);
 *  2. a renewal is priced from that check: a renewal below the suggested price needs the CEO before the offer goes;
 *  3. a site below its margin target for 3 closed months running needs a fix-or-exit plan (exit is the CEO's call);
 *  4. extra hours need the client's signed order first; a roster above what the client ordered is not published, and
 *     the ordered extra hours worked go to Finance to invoice;
 *  5. private client invoices are aged, with reminder steps, and one 90 days overdue goes to the CEO.
 */

const r2 = (n: number) => Math.round(n * 100) / 100;
const R = () => RULES.profitControls.value;

/** The contract version in force on a day. */
export function versionOn(c: Contract, day: IsoDate): ContractVersion | null {
  return [...c.versions].filter((v) => v.effectiveFrom <= day).sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0] ?? null;
}

const monthEnd = (m: string) => {
  const [y, mo] = m.split('-').map(Number);
  return `${m}-${String(new Date(Date.UTC(y, mo, 0)).getUTCDate()).padStart(2, '0')}`;
};
const live = (c: Contract) => ['ready', 'active', 'suspended'].includes(c.state);

// ---------- 1. Live contract cost check ----------

export interface ContractCostRow {
  contractId: Id;
  companyId: Id;
  ref: string;
  client: string;
  clientAccountId: Id | null;
  endOn: IsoDate;
  guards: number;
  /** RM a month the contract bills now (on the same 26-day basis as quotations). */
  monthlyPrice: number | null;
  /** RM a month the guards cost at today's minimum wage and statutory rates; null while a cost rate is not set. */
  monthlyCost: number | null;
  /** (price - cost) / price, in percent. */
  marginPct: number | null;
  below: 'cost' | 'floor' | null;
  /** RM a month needed to reach the margin floor. */
  shortfall: number | null;
  /** Price change in percent that reaches the floor (0 when already above it). */
  suggestedPct: number | null;
  reasons: string[];
  missing: string[];
  check: QuotationCostCheck | null;
}

/** Days a month a post is covered and billed (365 / 12). */
const MONTH_DAYS = 365 / 12;
/** The longest shift one guard works; a 24-hour post is two 12-hour shifts. */
const SHIFT_MAX = 12;

/**
 * One live contract against today's cost. A post of G guards for H hours a day is covered every day of the month by
 * G x shifts people on duty, each working 26 days, so it needs G x shifts x 30.4 / 26 guards on the books. Each guard
 * costs what a quotation would (minimum wage, overtime for the shift, EPF, SOCSO, EIS, uniform, equipment, and hostel
 * and transport for foreign guards). The price is what the contract bills a month: RM per guard-hour x G x H x 30.4
 * days (Method 2: its contracted hours; fixed fee: the fee). A minimum wage or EPF rise moves the cost at once, so the
 * next check lists what to reprice.
 */
export function contractCostRow(
  c: Contract,
  day: IsoDate,
  rates: Partial<Record<FinSiteCostKind, number>>,
  st: StatutorySettings,
  foreignShare = 0,
  /** The company's yearly sales, for the minimum wage in force (none recorded: below the line). */
  sales?: number | null,
): ContractCostRow {
  const v = versionOn(c, day);
  const base = {
    contractId: c.id,
    companyId: c.companyId,
    ref: c.ref,
    client: c.clientName,
    clientAccountId: c.clientAccountId,
    endOn: c.endOn,
  };
  const posts = (v?.posts ?? []).filter((p) => p.guards > 0 && p.hoursPerDay > 0);
  const guards = posts.reduce((n, p) => n + p.guards, 0);
  const none = {
    monthlyPrice: null,
    monthlyCost: null,
    marginPct: null,
    below: null,
    shortfall: null,
    suggestedPct: null,
    missing: [],
    check: null,
  };
  if (!v || !guards) return { ...base, guards, ...none, reasons: ['The contract names no posts, so its cost cannot be checked.'] };
  const share = Math.min(1, Math.max(0, foreignShare));
  let price = v.billingMethod === 'FIXED' ? (v.fixedFee ?? 0) : 0;
  let cost = 0;
  const missing = new Set<string>();
  let check: QuotationCostCheck | null = null;
  for (const p of posts) {
    const shifts = Math.max(1, Math.ceil(p.hoursPerDay / SHIFT_MAX));
    const people = p.guards * shifts * (MONTH_DAYS / R().days);
    const q = quotationCostCheck(
      { guards: 1, nepaliGuards: share > 0 ? 1 : 0, hoursPerDay: p.hoursPerDay / shifts, ratePerGuard: 0 },
      rates,
      st,
      { monthly: minimumWageIn(day, sales) },
    );
    check ??= q;
    q.missing.forEach((x) => missing.add(x));
    const per = (1 - share) * q.perGuard.local + share * (q.perGuard.nepali ?? q.perGuard.local);
    cost += people * per;
    if (v.billingMethod !== 'FIXED')
      price +=
        v.billingMethod === 'M2' && p.contractedHours
          ? p.guards * p.contractedHours * p.rate
          : p.rate * p.guards * p.hoursPerDay * MONTH_DAYS;
  }
  price = r2(price);
  cost = r2(cost);
  if (missing.size)
    return {
      ...base,
      guards,
      ...none,
      monthlyPrice: price,
      reasons: [`Rate not set: ${[...missing].join(', ')}. The Finance Director enters it.`],
      missing: [...missing],
      check,
    };
  const floor = R().contractFloorPct;
  const marginPct = price > 0 ? r2(((price - cost) / price) * 100) : null;
  const need = r2(cost / (1 - floor / 100));
  const below = price < cost ? 'cost' : marginPct != null && marginPct < floor ? 'floor' : null;
  const reasons: string[] = [];
  if (below === 'cost') reasons.push(`RM${price.toFixed(2)} a month is below today's cost of RM${cost.toFixed(2)}.`);
  else if (below === 'floor') reasons.push(`Margin ${marginPct}% over the guards' cost is under the ${floor}% floor.`);
  return {
    ...base,
    guards,
    monthlyPrice: price,
    monthlyCost: cost,
    marginPct,
    below,
    shortfall: below ? r2(need - price) : 0,
    suggestedPct: price > 0 ? Math.max(0, Math.ceil(((need - price) / price) * 1000) / 10) : null,
    reasons,
    missing: [],
    check,
  };
}

/** A reprice the company manager proposes for a contract; the CEO approves it. The signed variation goes in Contracts. */
export interface ContractReprice {
  id: Id;
  /** Price change proposed, in percent. */
  pct: number;
  /** What the check said when it was proposed. */
  marginPct: number | null;
  suggestedPct: number | null;
  reason: string;
  by: string;
  byId: Id;
  at: IsoDateTime;
  decision: { approve: boolean; reason: string; by: string; byId: Id; at: IsoDateTime } | null;
}

// ---------- 2. Renewal pricing ----------

/** The price change a renewal should carry: at least what brings the contract back to the floor. */
export function renewalSuggestedPct(row: ContractCostRow | null): number | null {
  return row?.suggestedPct ?? null;
}

/**
 * Does a renewal decision need the CEO? Renewing at the same price, or at less than the suggested change, while the
 * contract is below cost or below the floor.
 */
export function renewalNeedsCeo(choice: string, pricePct: number, suggestedPct: number | null): boolean {
  if (choice !== 'renew' && choice !== 'renew_new_price') return false;
  if (suggestedPct == null || suggestedPct <= 0) return false;
  const pct = choice === 'renew' ? 0 : pricePct;
  return pct < suggestedPct;
}

// ---------- 3. Fix or exit ----------

export type SitePlanAction = 'reprice' | 'posts' | 'overtime' | 'costs' | 'exit';
export const SITE_PLAN_ACTION: Record<SitePlanAction, string> = {
  reprice: 'Reprice with the client',
  posts: 'Change or cut posts',
  overtime: 'Cut overtime and cover cost',
  costs: 'Cut other site costs',
  exit: 'Exit the site',
};

export interface SitePlan {
  id: Id;
  siteId: Id;
  companyId: Id;
  /** The closed months below target that opened the plan. */
  months: string[];
  /** Net margin in those months, oldest first. */
  marginPcts: number[];
  targetPct: number;
  actions: SitePlanAction[];
  what: string;
  owner: string;
  dueOn: IsoDate;
  by: string;
  byId: Id;
  at: IsoDateTime;
  /** Exit is the CEO's call; other plans the CEO may also return. */
  decision: { approve: boolean; reason: string; by: string; byId: Id; at: IsoDateTime } | null;
  /** The month from which the result is read (3 closed months after the plan). */
  reviewFrom: string;
}

/**
 * Sites below their target in each of the last N closed months (newest closed months, consecutive). history: per site,
 * closed statements { month, marginPct, complete } newest last.
 */
export function fixExitDue(history: { month: string; marginPct: number | null }[], targetPct: number, months = R().fixExitMonths) {
  const last = history.slice(-months);
  if (last.length < months) return null;
  for (let i = 1; i < last.length; i++) if (nextMonth(last[i - 1].month) !== last[i].month) return null;
  if (!last.every((h) => h.marginPct != null && h.marginPct < targetPct)) return null;
  return { months: last.map((h) => h.month), marginPcts: last.map((h) => h.marginPct!) };
}

export function nextMonth(m: string) {
  const [y, mo] = m.split('-').map(Number);
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
}

/** The plan's result: average net margin in closed months from reviewFrom, against the months that opened it. */
export function sitePlanResult(plan: SitePlan, history: { month: string; marginPct: number | null }[]) {
  const after = history.filter((h) => h.month >= plan.reviewFrom && h.marginPct != null);
  if (after.length < R().fixReviewMonths) return { ready: false as const, months: after.length };
  const avg = (xs: number[]) => r2(xs.reduce((n, x) => n + x, 0) / xs.length);
  const before = avg(plan.marginPcts);
  const now = avg(after.slice(0, R().fixReviewMonths).map((h) => h.marginPct!));
  return { ready: true as const, before, now, fixed: now >= plan.targetPct };
}

// ---------- 4. Extra hours: the client orders them first ----------

/** The client's signed order for hours above the contract at one site in one month (Fauzan, 28 Nov 2026). */
export interface ExtraWorkOrder {
  id: Id;
  siteId: Id;
  month: string;
  hours: number;
  /** RM an hour the client agreed for the extra hours. */
  rate: number;
  /** Who signed for the client, with their post. */
  signer: string;
  docId: Id;
  note: string;
  by: string;
  byId: Id;
  at: IsoDateTime;
  /** Finance records the invoice that billed it. */
  invoice: { no: string; amount: number; by: string; at: IsoDateTime } | null;
  cancelled: { reason: string; by: string; at: IsoDateTime } | null;
  /**
   * The extra hours set for the site (Fauzan, 28 Nov 2026: "Extra site hours are set by od or ogm on its respective
   * lines"): the Operations Director for a private site, the OGM for a government site. Until set the order counts for
   * nothing: no roster room and nothing to bill. At most the hours the client signed for.
   */
  set?: { hours: number; reason: string; by: string; byId: Id; at: IsoDateTime } | null;
}

/** The hours an order counts for: what the OD or OGM set, never more than the client signed for. */
export const orderHours = (o: ExtraWorkOrder) => (o.cancelled || !o.set ? 0 : Math.min(o.hours, o.set.hours));

/** Hours the contract gives a site in a month: posts x hours a day x the contract's days in the month (Method 2: its hours). */
export function siteContractHours(
  contracts: Contract[],
  siteId: Id,
  month: string,
  postSite: (postId: Id) => Id | null = () => null,
): number {
  const start = `${month}-01`;
  const end = monthEnd(month);
  let hours = 0;
  for (const c of contracts) {
    if (!c.siteIds.includes(siteId) || !(live(c) || c.state === 'terminated')) continue;
    const from = c.startOn > start ? c.startOn : start;
    const stop = (c.endedOn ?? c.endOn) < end ? (c.endedOn ?? c.endOn) : end;
    if (stop < from) continue;
    const v = versionOn(c, stop);
    if (!v) continue;
    const days = daysBetween(from, stop) + 1;
    for (const p of v.posts) {
      const at = p.postId ? postSite(p.postId) : null;
      const share = at ? (at === siteId ? 1 : 0) : 1 / Math.max(1, c.siteIds.length);
      const h =
        v.billingMethod === 'M2' && p.contractedHours
          ? p.guards * p.contractedHours * (days / (daysBetween(start, end) + 1))
          : p.guards * p.hoursPerDay * days;
      hours += h * share;
    }
  }
  return r2(hours);
}

export const orderedHours = (orders: ExtraWorkOrder[], siteId: Id, month: string) =>
  r2(orders.filter((o) => o.siteId === siteId && o.month === month).reduce((n, o) => n + orderHours(o), 0));

/**
 * A site's month: hours worked against what the client ordered. Extra hours worked up to the order are billed at the
 * order's rate; hours above the contract and the order are hours the client did not order.
 */
export function extraHoursRow(x: { contracted: number; worked: number; orders: ExtraWorkOrder[] }) {
  const live = x.orders.filter((o) => orderHours(o) > 0);
  const ordered = r2(live.reduce((n, o) => n + orderHours(o), 0));
  const over = r2(Math.max(0, x.worked - x.contracted));
  const billable = r2(Math.min(over, ordered));
  // Bill each order in turn, oldest first.
  let left = billable;
  const toBill = live
    .sort((a, b) => a.at.localeCompare(b.at))
    .map((o) => {
      const h = r2(Math.min(left, orderHours(o)));
      left = r2(left - h);
      return { orderId: o.id, hours: h, amount: r2(h * o.rate), invoiced: o.invoice };
    })
    .filter((b) => b.hours > 0);
  return { contracted: x.contracted, worked: x.worked, ordered, over, billable, unordered: r2(Math.max(0, over - ordered)), toBill };
}

/** The roster check: hours rostered at a site in a month may not pass the contract plus the client's extra orders. */
export function rosterOverOrder(x: { contracted: number; ordered: number; rostered: number }) {
  if (x.contracted <= 0) return null;
  const allowed = r2(x.contracted + x.ordered);
  return x.rostered > allowed + 0.01 ? { allowed, rostered: r2(x.rostered), over: r2(x.rostered - allowed) } : null;
}

// ---------- 5. Collections (private clients) ----------

export type CollectionStep = 'reminder' | 'statement' | 'final' | 'call';
export const COLLECTION_STEP: Record<CollectionStep, string> = {
  reminder: 'Reminder sent',
  statement: 'Statement of account sent',
  final: 'Final letter sent',
  call: 'Called the client',
};
export type OverdueChoice = 'stop_service' | 'legal' | 'continue';
export const OVERDUE_CHOICE: Record<OverdueChoice, string> = {
  stop_service: 'Stop the service',
  legal: 'Send to legal',
  continue: 'Continue the service for now',
};

export interface ClientCollectionLog {
  id: Id;
  invoiceNo: string;
  step: CollectionStep;
  note: string;
  by: string;
  byId: Id;
  at: IsoDateTime;
}
export interface ClientOverdueDecision {
  choice: OverdueChoice;
  reason: string;
  /** Continue: until when, then it comes back. */
  until: IsoDate | null;
  by: string;
  byId: Id;
  at: IsoDateTime;
}

const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** When an invoice was paid: the date of a checked money-in allocation that names its invoice number. */
export function invoicePaidOn(f: FinStatus, invoiceNo: string): IsoDate | null {
  const no = norm(invoiceNo);
  if (!no) return null;
  for (const st of f.statements ?? [])
    for (const l of st.lines)
      if (l.amount > 0 && l.match?.kind === 'allocated' && l.match.to === 'invoice' && l.match.checked && norm(l.match.ref).includes(no))
        return l.date;
  return null;
}

export interface AgedInvoice {
  companyId: Id;
  contractId: Id;
  clientAccountId: Id | null;
  client: string;
  invoiceNo: string;
  date: IsoDate;
  dueOn: IsoDate;
  amount: number;
  daysOverdue: number;
  bucket: 'current' | '1-30' | '31-60' | '61-90' | '90+';
  /** The step now due by the days overdue, and whether it was done. */
  stepDue: CollectionStep | 'ceo' | null;
  stepDone: boolean;
  last: ClientCollectionLog | null;
}

/**
 * Unpaid private invoices, aged from the due date (invoice date + credit term). The steps follow the days overdue:
 * a reminder, a statement of account, a final letter, then the CEO decides at 90 days.
 */
export function agedInvoices(
  f: FinStatus,
  contracts: Contract[],
  clients: ClientAccount[],
  isPrivate: (c: Contract) => boolean,
  today: IsoDate,
): AgedInvoice[] {
  const term = R().creditTermDays;
  const [rem, stmt, fin] = R().reminderDays;
  const stop = R().stopServiceDays;
  const out: AgedInvoice[] = [];
  for (const line of (f.billing ?? []) as FinBillingLine[]) {
    if (!line.invoice) continue;
    const c = contracts.find((x) => x.id === line.contractId);
    if (!c || !isPrivate(c)) continue;
    if (invoicePaidOn(f, line.invoice.no)) continue;
    const dueOn = addDays(line.invoice.date, term);
    const days = Math.max(0, daysBetween(dueOn, today));
    const acct = clients.find((a) => a.id === c.clientAccountId) ?? null;
    const logs = (acct?.collections ?? []).filter((l) => norm(l.invoiceNo) === norm(line.invoice!.no));
    const last = logs[logs.length - 1] ?? null;
    const stepDue: AgedInvoice['stepDue'] =
      days >= stop ? 'ceo' : days >= fin ? 'final' : days >= stmt ? 'statement' : days >= rem ? 'reminder' : null;
    const order: CollectionStep[] = ['reminder', 'statement', 'final'];
    const stepDone =
      stepDue == null ||
      (stepDue === 'ceo'
        ? !!acct?.overdueDecision && (acct.overdueDecision.choice !== 'continue' || (acct.overdueDecision.until ?? '') >= today)
        : logs.some((l) => order.indexOf(l.step as CollectionStep) >= order.indexOf(stepDue)));
    out.push({
      companyId: f.companyId,
      contractId: c.id,
      clientAccountId: c.clientAccountId,
      client: c.clientName,
      invoiceNo: line.invoice.no,
      date: line.invoice.date,
      dueOn,
      amount: line.invoice.amount,
      daysOverdue: days,
      bucket: days <= 0 ? 'current' : days <= 30 ? '1-30' : days <= 60 ? '31-60' : days <= 90 ? '61-90' : '90+',
      stepDue,
      stepDone,
      last,
    });
  }
  return out.sort((a, b) => b.daysOverdue - a.daysOverdue || a.client.localeCompare(b.client));
}

/** Days to collect: the average days from invoice date to payment, for invoices paid in the last 90 days. */
export function daysToCollect(f: FinStatus, today: IsoDate): number | null {
  const xs: number[] = [];
  for (const line of f.billing ?? []) {
    if (!line.invoice) continue;
    const paid = invoicePaidOn(f, line.invoice.no);
    if (paid && daysBetween(paid, today) <= 90) xs.push(Math.max(0, daysBetween(line.invoice.date, paid)));
  }
  return xs.length ? Math.round(xs.reduce((n, x) => n + x, 0) / xs.length) : null;
}
