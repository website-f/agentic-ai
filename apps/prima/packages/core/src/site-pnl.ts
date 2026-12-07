// Site profit and loss statement and the Operations Manager roll-up (Fauzan, 27 Nov 2026: "A proper pnl for site. To
// calculate om elaunce"). Built on the operations monitor's site row (income from the invoice or the contract, guard pay
// from JA's actual pay or the hours clocked, employer statutory, hostel, Goodwill items, shared costs per guard and the
// group fees) and adds what Finance records per site per month: client deductions and site expenses, each with a
// reason and its SQL Account reference. Finance closes a month per company; from then on the figures are frozen and
// that is what any OM allowance is worked from. Prima monitors only: SQL Account stays the book of record.
import type { FinSign, Id, IsoDateTime } from './types';
import { RULES } from './rules';

const r2 = (n: number) => Math.round(n * 100) / 100;

// ---------- What Finance records per site per month ----------

/** Client deductions lower income; the rest are site expenses. */
export type SitePnlEntryKind =
  | 'client_deduction'
  | 'repairs'
  | 'supplies'
  | 'transport'
  | 'equipment'
  | 'other'
  // Site overhead (Model 4B, 25 Nov 2026): below gross profit, above net site profit.
  | 'patrol'
  | 'vehicles'
  | 'hq_admin'
  | 'bad_debt'
  | 'financing';
/** Kinds that are site overhead (below gross profit); the rest except client deductions are direct costs. */
export const SITE_PNL_OVERHEAD_KINDS: SitePnlEntryKind[] = ['patrol', 'vehicles', 'hq_admin', 'bad_debt', 'financing'];
export const SITE_PNL_ENTRY_LABEL: Record<SitePnlEntryKind, string> = {
  client_deduction: 'Client deduction or penalty (credit note)',
  repairs: 'Repairs and maintenance',
  supplies: 'Site supplies',
  transport: 'Transport',
  equipment: 'Equipment bought for the site',
  other: 'Other direct site cost',
  patrol: 'OM pay (when not in Prima payroll, or a correction)',
  vehicles: 'Vehicles and travel (other than OM fuel, or a correction)',
  hq_admin: 'HQ administration (a correction to the FD rate)',
  bad_debt: 'Bad debt provision (a correction to the FD rate)',
  financing: 'Financing cost (a correction to the FD rate)',
};
export const SITE_PNL_ENTRY_KINDS = Object.keys(SITE_PNL_ENTRY_LABEL) as SitePnlEntryKind[];

/** One amount Finance recorded for a site and month. Append only: a mistake is undone by a reversing entry. */
export interface SitePnlEntry {
  id: Id;
  companyId: Id;
  siteId: Id;
  /** YYYY-MM */
  month: string;
  kind: SitePnlEntryKind;
  /** RM, more than zero. A reversing entry carries the same amount and points at the entry it undoes. */
  amount: number;
  /** The SQL Account document (invoice, credit note, PV or journal) the amount comes from. */
  ref: string;
  reason: string;
  /** The entry this one undoes, if any. */
  reverses: Id | null;
  /** The Procurement purchase order a site purchase was bought on (cost-bloating control 4, Fauzan 28 Nov 2026). */
  poRef?: string | null;
  by: string;
  byId: Id;
  at: IsoDateTime;
}

// ---------- The statement ----------

/** The parts of an operations monitor site row the statement uses. */
export interface SitePnlSource {
  siteId: Id;
  companyId: Id;
  siteName: string;
  companyName: string;
  state: string;
  guards: number;
  revenue: number | null;
  revenueBasis: 'invoice' | 'contract' | null;
  guardCost: number;
  guardPayBasis?: { ja: number; estimated: number };
  cashPayroll: number;
  cashPayrollPending: number;
  statutory: number;
  hostel: number;
  itemCharges: number;
  sharedCosts: { label: string; amount: number | null }[];
  managementFee: number | null;
  managementFeeInProfit: boolean;
  otherFees: number | null;
  margin: number | null;
  clockedHours: number;
  contractedHours: number;
  notes: string[];
  /** What keeps the profit from being complete (from the monitor); none = complete. */
  gaps?: string[];
  tone: 'ok' | 'crit' | 'unknown';
  /** The part of guardCost paid to supervisors and patrol officers who clocked in here (site overhead, not direct cost). */
  supervisionCost?: number;
  /** The contract's amount for the month before SST (to tell whether a recorded invoice includes SST). */
  contractValue?: number | null;
  /** The company is registered for SST (the invoice then carries 8% SST). */
  sstRegistered?: boolean;
  /** Overhead Prima works out itself (Fauzan, 28 Nov 2026: "Make sure the system automatically calculate all the amount"). */
  auto?: SitePnlAuto;
  /** What the award gates and the profit-lever board read (frozen with the statement at the close). */
  evidence?: SiteAwardEvidence;
}

/**
 * Facts from Prima's records behind the award gates and the profit-lever board (Fauzan, 28 Nov 2026: "Find any way
 * anyone can try to fools the system"; chose "All 7 incl. improvement"). Hours are this site's, this month.
 */
export interface SiteAwardEvidence {
  /** Hours clocked with a face photo and no face, liveness or enrolment flag. */
  verifiedHours: number;
  /** Hours clocked with no published roster shift for the person at this site that day. */
  offRosterHours: number;
  /** Hours over 8 a day (overtime) clocked here. */
  overtimeHours: number;
  /** Hours clocked over what the contract pays for (cost with no income). */
  unbilledHours: number;
  /** Guard cost per clocked hour here (RM), to price unbilled hours. */
  costPerHour: number | null;
  /** Guards here whose pay is still estimated because JA has not sent their month. */
  estimatedGuards: number;
  /** Guards here past their first year with no CSG certificate. */
  csgOverdue: string[];
  /** Armed site only (Fauzan, 28 Nov 2026): guards here without a firearm permit in force or with arms handling (range practice) due. */
  armsUnready?: string[];
  /** Required insurance not in force for the month (group accident or liability; foreign worker hospitalisation). */
  insuranceMissing: string[];
  /** Guards here whose last day fell in the month. */
  leftThisMonth: number;
  /** Build 8: the guards who left this month after working here. */
  leaverIds?: Id[];
}

/**
 * Site overhead worked out by Prima: null = Prima cannot work it out (Finance then enters it, or the site stays
 * incomplete). OM pay and OM fuel are the OM's month in Prima's staff payroll and fuel records, shared over the sites
 * they covered by guard-hours and days covered; HQ administration, bad debt provision and financing are the FD's rates
 * (percent of the month's income before SST) in force for the quarter.
 */
export interface SitePnlAuto {
  omPay: number | null;
  omPayNote: string;
  vehicles: number;
  vehiclesNote: string;
  /** The OM's approved claims for the month (travel, mileage, medical and others), shared like the OM's pay. */
  omClaims?: number;
  /** The FD's rates, percent of the month's income before SST (null = not set). */
  hqAdminPct: number | null;
  badDebtPct: number | null;
  financingPct: number | null;
  /** The quarter the FD rates come from. */
  ratesFrom: string | null;
}

export interface SitePnlLine {
  label: string;
  /** null = not known yet (shown as Unknown, never as zero). */
  amount: number | null;
  note?: string;
}

export interface SitePnlStatement {
  siteId: Id;
  companyId: Id;
  siteName: string;
  companyName: string;
  state: string;
  month: string;
  guards: number;
  clockedHours: number;
  contractedHours: number;
  income: { lines: SitePnlLine[]; total: number | null };
  directCosts: { lines: SitePnlLine[]; total: number };
  grossProfit: number | null;
  /** Site overhead (Model 4B): group fees and the overhead Finance records. */
  overhead: { lines: SitePnlLine[]; total: number | null };
  netProfit: number | null;
  marginPct: number | null;
  /** Complete only when nothing is missing; an incomplete site's profit is a floor at best. */
  complete: boolean;
  missing: string[];
  notes: string[];
  entries: {
    id: Id;
    kind: SitePnlEntryKind;
    label: string;
    amount: number;
    inMonth: number;
    poRef: string | null;
    ref: string;
    reason: string;
    by: string;
    at: IsoDateTime;
    reversed: boolean;
    reverses: Id | null;
  }[];
  /** Set when Finance has closed this company's month: the figures are frozen. */
  closed: { by: string; at: IsoDateTime; reason: string } | null;
  basis: string;
  evidence?: SiteAwardEvidence;
}

/** The entries still in force (not reversed), and the reversing ones' targets. */
export function sitePnlEntriesInForce(entries: SitePnlEntry[]) {
  const reversed = new Set(entries.filter((e) => e.reverses).map((e) => e.reverses!));
  return { inForce: entries.filter((e) => !e.reverses && !reversed.has(e.id)), reversed };
}

/** A proper statement for one site and month: income, direct costs, gross profit, site overhead, net profit before any team award. */
/** Site purchases: Finance entries of these kinds need a purchase order, and a large one is spread over months. */
export const SITE_PNL_PURCHASE_KINDS: SitePnlEntryKind[] = ['repairs', 'supplies', 'equipment', 'other'];

const monthsApart = (from: string, to: string) => {
  const [a, b] = [from, to].map((m) => m.split('-').map(Number));
  return (b[0] - a[0]) * 12 + (b[1] - a[1]);
};

/**
 * The part of an entry that falls in a month. A one-off site purchase over the spread limit is spread evenly over the
 * spread months from its own month (cost-bloating control 2, Fauzan 28 Nov 2026: "Build all six"), so a big cost cannot
 * be pushed into one month to shape that month's profit; the last month takes the cents left over.
 */
export function sitePnlEntryInMonth(e: SitePnlEntry, month: string): number {
  const c = RULES.teamCommissionProposed.value.controls;
  const n = monthsApart(e.month, month);
  if (!SITE_PNL_PURCHASE_KINDS.includes(e.kind) || e.amount <= c.spreadOverRm) return n === 0 ? e.amount : 0;
  if (n < 0 || n >= c.spreadMonths) return 0;
  const each = Math.floor((e.amount * 100) / c.spreadMonths) / 100;
  return n === c.spreadMonths - 1 ? r2(e.amount - each * (c.spreadMonths - 1)) : each;
}

export function sitePnlStatement(src: SitePnlSource, month: string, entries: SitePnlEntry[]): SitePnlStatement {
  // This month's entries, and earlier entries still being spread into it.
  const window = entries.filter(
    (e) =>
      e.siteId === src.siteId &&
      e.companyId === src.companyId &&
      monthsApart(e.month, month) >= 0 &&
      monthsApart(e.month, month) < RULES.teamCommissionProposed.value.controls.spreadMonths,
  );
  const mine = window.filter((e) => e.month === month);
  const { inForce: inForceAll, reversed } = sitePnlEntriesInForce(window);
  const inForce = inForceAll.filter((e) => sitePnlEntryInMonth(e, month) !== 0);
  const sumKind = (k: SitePnlEntryKind) => r2(inForce.filter((e) => e.kind === k).reduce((n, e) => n + sitePnlEntryInMonth(e, month), 0));
  const spread = inForce.filter(
    (e) => SITE_PNL_PURCHASE_KINDS.includes(e.kind) && e.amount > RULES.teamCommissionProposed.value.controls.spreadOverRm,
  );
  const deductions = sumKind('client_deduction');
  const billed = src.revenue;
  const income: SitePnlLine[] = [
    {
      label: src.revenueBasis === 'invoice' ? 'Billed (invoice for the month)' : 'Billed (contract value, no invoice yet)',
      amount: billed,
    },
  ];
  // Revenue before SST (Model 4B). Fauzan, 28 Nov 2026: "Sst is 8% from billing in Malaysia": an SST-registered
  // company's invoice always carries 8% SST, so the 8% inside the billed amount is taken out.
  const sstRate = 0.08;
  const sstInside = billed != null && src.revenueBasis === 'invoice' && src.sstRegistered ? r2(billed - billed / (1 + sstRate)) : 0;
  if (sstInside)
    income.push({
      label: 'SST inside the invoice (8%)',
      amount: -sstInside,
      note: 'the company is SST-registered, so 8% SST is inside the billed amount',
    });
  if (deductions) income.push({ label: SITE_PNL_ENTRY_LABEL.client_deduction, amount: -deductions });
  const incomeTotal = billed == null ? null : r2(billed - sstInside - deductions);

  const pb = src.guardPayBasis;
  const payNote =
    pb && pb.ja + pb.estimated > 0
      ? pb.estimated === 0
        ? 'JA actual pay'
        : pb.ja === 0
          ? 'estimated from basic pay and hours'
          : `JA actual pay for ${pb.ja}, estimated for ${pb.estimated}`
      : undefined;
  const direct: SitePnlLine[] = [
    { label: 'Guard pay', amount: r2(src.guardCost - (src.supervisionCost ?? 0)), note: payNote },
    ...(src.cashPayroll ? [{ label: 'Additional payroll cash', amount: src.cashPayroll }] : []),
    { label: 'Employer EPF, SOCSO, EIS and levy', amount: r2(src.statutory) },
    ...(src.hostel ? [{ label: 'Hostel', amount: r2(src.hostel) }] : []),
    ...(src.itemCharges ? [{ label: 'Goodwill items (rental and sale)', amount: r2(src.itemCharges) }] : []),
    ...src.sharedCosts.map((x) => ({ label: x.label, amount: x.amount, note: x.amount == null ? 'rate not set' : undefined })),
    ...SITE_PNL_ENTRY_KINDS.filter((k) => k !== 'client_deduction' && !SITE_PNL_OVERHEAD_KINDS.includes(k))
      .map((k) => {
        const parts = spread.filter((e) => e.kind === k);
        return {
          label: SITE_PNL_ENTRY_LABEL[k],
          amount: sumKind(k),
          note: parts.length
            ? `includes ${parts.map((e) => `${e.ref} RM${e.amount.toFixed(2)} from ${e.month}, spread over ${RULES.teamCommissionProposed.value.controls.spreadMonths} months`).join('; ')}`
            : undefined,
        };
      })
      .filter((l) => l.amount),
  ];
  const directTotal = r2(direct.reduce((n, l) => n + (l.amount ?? 0), 0));
  const grossProfit = incomeTotal == null ? null : r2(incomeTotal - directTotal);

  const fees: SitePnlLine[] = [];
  if (src.managementFeeInProfit)
    fees.push({
      label: 'Operations company management fee',
      amount: src.managementFee,
      note: src.managementFee == null ? 'not entered by Finance' : undefined,
    });
  if (src.otherFees !== 0) fees.push({ label: "Other group companies' fees", amount: src.otherFees });
  // Site overhead (Model 4B): Prima works each line out itself; a Finance entry of the same kind fills a line Prima
  // cannot work out, or corrects it. A line nobody can work out stays Unknown and the site is incomplete.
  const a = src.auto;
  const gapsOver: string[] = [];
  const line = (label: string, auto: number | null | undefined, kind: SitePnlEntryKind, note: string, unknown: string) => {
    const typed = inForce.some((e) => e.kind === kind);
    const amount = auto == null && !typed ? null : r2((auto ?? 0) + sumKind(kind));
    if (amount == null) gapsOver.push(unknown);
    fees.push({
      label,
      amount,
      note: amount == null ? unknown : typed ? `${note}; Finance entries ${auto == null ? 'give it' : 'correct it'}` : note,
    });
  };
  line(
    'OM pay (allocated)',
    a ? a.omPay : null,
    'patrol',
    a?.omPayNote ?? 'from Prima staff payroll',
    'OM pay not known: not in Prima staff payroll for the month, so Finance enters it',
  );
  if (src.supervisionCost)
    fees.push({
      label: 'Supervisor and patrol officer pay (at this site)',
      amount: r2(src.supervisionCost),
      note: 'their pay for the hours clocked here',
    });
  line('Vehicles and travel', a ? a.vehicles : null, 'vehicles', a?.vehiclesNote ?? 'OM fuel', 'Vehicles not worked out');
  if (a?.omClaims)
    fees.push({
      label: 'OM claims (travel, mileage, medical and others)',
      amount: a.omClaims,
      note: 'approved staff claims of the OM, shared like their pay',
    });
  const byRate = (pct: number | null | undefined) => (pct == null || incomeTotal == null ? null : r2((incomeTotal * pct) / 100));
  const rateNote = (pct: number | null | undefined) => `${pct ?? 0}% of income, FD rate${a?.ratesFrom ? ` from ${a.ratesFrom}` : ''}`;
  line(
    'HQ administration (allocated)',
    byRate(a?.hqAdminPct),
    'hq_admin',
    rateNote(a?.hqAdminPct),
    'HQ administration rate not set by the FD',
  );
  line('Bad debt provision', byRate(a?.badDebtPct), 'bad_debt', rateNote(a?.badDebtPct), 'Bad debt provision rate not set by the FD');
  line('Financing cost', byRate(a?.financingPct), 'financing', rateNote(a?.financingPct), 'Financing rate not set by the FD');
  const feesTotal = fees.some((f) => f.amount == null) ? null : r2(fees.reduce((n, f) => n + (f.amount ?? 0), 0));
  // A fee not yet known is left out of net profit (which is then incomplete), the same as the monitor's margin.
  const netProfit = grossProfit == null ? null : r2(grossProfit - fees.reduce((n, f) => n + (f.amount ?? 0), 0));
  const marginPct = netProfit != null && incomeTotal ? Math.round((netProfit / incomeTotal) * 1000) / 10 : null;

  // Complete = the monitor found nothing missing, and the month is billed from the invoice, not the contract value.
  const missing = [...(src.gaps ?? (src.tone === 'unknown' ? ['Some figures are not known yet'] : [])), ...gapsOver];
  if (src.revenueBasis === 'contract') missing.push('No invoice recorded for the month');
  const uniqueMissing = [...new Set(missing)];
  return {
    siteId: src.siteId,
    companyId: src.companyId,
    siteName: src.siteName,
    companyName: src.companyName,
    state: src.state,
    month,
    guards: src.guards,
    clockedHours: src.clockedHours,
    contractedHours: src.contractedHours,
    income: { lines: income, total: incomeTotal },
    directCosts: { lines: direct, total: directTotal },
    grossProfit,
    overhead: { lines: fees, total: feesTotal },
    netProfit,
    marginPct,
    complete: uniqueMissing.length === 0,
    missing: uniqueMissing,
    notes: src.notes,
    entries: mine.map((e) => ({
      id: e.id,
      kind: e.kind,
      label: SITE_PNL_ENTRY_LABEL[e.kind],
      amount: e.amount,
      inMonth: sitePnlEntryInMonth(e, month),
      poRef: e.poRef ?? null,
      ref: e.ref,
      reason: e.reason,
      by: e.by,
      at: e.at,
      reversed: reversed.has(e.id),
      reverses: e.reverses,
    })),
    closed: null,
    basis: 'Estimate from Prima data; SQL Account is the book of record',
    ...(src.evidence ? { evidence: src.evidence } : {}),
  };
}

// ---------- Month close ----------

/** Finance closes a company's month: every site's statement as it stood, frozen. Append only; the newest row is in force. */
export interface SitePnlClose {
  id: Id;
  companyId: Id;
  month: string;
  state: 'closed' | 'reopened';
  /** 1 for the first row of this company and month, then 2, 3...: the order rows were written in, even within one second. */
  seq: number;
  reason: string;
  sign: FinSign;
  /** The frozen statements (closed rows only). */
  sites: SitePnlStatement[];
  /**
   * The team award base frozen with the statements (closed rows only): each site's sector, branch agreement and the
   * OMs, supervisors and patrol officers who covered it that month. A later change of OM or branch agreement does not
   * move a closed month; it is corrected only by the CEO reopening the month with a reason and closing it again.
   */
  team?: SitePnlTeam[];
  /** Cost-bloating controls frozen at the close (Fauzan, 28 Nov 2026): each site's cost flags... */
  flags?: { siteId: Id; flags: import('./site-pnl-controls').CostFlag[] }[];
  /** ...the sites ACT checks (every flagged site and a random share of the rest)... */
  actSample?: { siteId: Id; why: 'flagged' | 'random' }[];
  /** Register G2: the sites picked at random at the close for an ACT attendance spot check. */
  spotSample?: Id[];
  /** ...and what was taken from each person's awards this month towards an ACT recovery. */
  recoveries?: { personId: Id; name: string; amount: number }[];
  /**
   * Register G14 (28 Nov 2026): what was still outstanding when the month was closed (purchase orders received but not
   * fully entered on a site, incomplete site statements), which the closer confirmed with a reason.
   */
  outstanding?: string[];
}

/** One site's team award base for a month (live, or as frozen when Finance closed the month). */
export interface SitePnlTeam {
  siteId: Id;
  sector: string;
  /** The branch model when the site sits in a branch with a signed agreement in force (A or C = branch partner). */
  branchModel: string | null;
  /** A branch-partner (JV) site: its own profit share applies, not the team award. */
  jv: boolean;
  /** OMs covering the site (weight 1 each) and supervisors and patrol officers weighted by hours at the site. */
  members: { role: 'om' | 'supervisor' | 'patrol'; personId: Id; name: string; weight: number }[];
  /** Set duty weights in force for the month (absent: the defaults, OMs equal and supervisors and patrol officers by hours). */
  setWeights?: { from: string; by: string; at: string; roles: string[] } | null;
  /** Team members left out by the set weights (not listed in their role). */
  unlisted?: string[];
  /**
   * Frozen at close with the team (review finding 4, 28 Nov 2026): the marketing credit and the site KPI in force when
   * the month was closed, so neither can be changed for a closed month except by a CEO reopen.
   */
  marks?: { credit: import('./team-commission').SiteTeamMark | null; kpi: import('./team-commission').SiteTeamMark | null };
}

/** The close row in force for each company and month (the newest). */
export function sitePnlClosesInForce(rows: SitePnlClose[]): Map<string, SitePnlClose> {
  const out = new Map<string, SitePnlClose>();
  for (const r of [...rows].sort((a, b) => a.companyId.localeCompare(b.companyId) || a.month.localeCompare(b.month) || a.seq - b.seq))
    out.set(`${r.companyId}:${r.month}`, r);
  return out;
}

// ---------- Operations Manager roll-up ----------

export interface SitePnlOm {
  userId: Id;
  name: string;
  /** Site ids this OM covers. */
  siteIds: Id[];
  /** Days in the month the OM covered each site (their company access in force and their account open). */
  days?: Record<Id, number>;
}

/**
 * The OMs and the sites each covers for the month, from each site's team (frozen at close or live): an OM keeps a
 * closed month's sites after moving on, and a new OM does not pick them up. OMs with no site stay listed.
 */
export function sitePnlOmsFromTeams(live: SitePnlOm[], teams: Map<Id, { team: SitePnlTeam }>): SitePnlOm[] {
  const out = new Map<Id, SitePnlOm>(
    live.map((o) => [o.userId, { userId: o.userId, name: o.name, siteIds: o.siteIds.filter((id) => !teams.has(id)) }]),
  );
  for (const [siteId, { team }] of teams) {
    for (const m of team.members) {
      if (m.role !== 'om') continue;
      const o = out.get(m.personId) ?? { userId: m.personId, name: m.name, siteIds: [] };
      if (!o.siteIds.includes(siteId)) o.siteIds.push(siteId);
      out.set(m.personId, o);
    }
  }
  return [...out.values()];
}

export interface SitePnlOmRow {
  userId: Id;
  name: string;
  sites: number;
  complete: number;
  closed: number;
  lossSites: number;
  /** Sites another OM also covers (the allowance rule decides how they are shared). */
  shared: number;
  income: number | null;
  netProfit: number | null;
  marginPct: number | null;
  /** Totals of complete sites only, so an OM can see what is firm. */
  firm: { income: number; netProfit: number };
  /** Every site of the OM is complete and its month closed: only then is the month ready for an allowance. */
  ready: boolean;
}

/** Each OM's sites and totals for the month. Income and net profit are Unknown when any site's is unknown. */
export function sitePnlOmRollup(statements: SitePnlStatement[], oms: SitePnlOm[]): SitePnlOmRow[] {
  const by = new Map(statements.map((s) => [s.siteId, s]));
  const count = new Map<Id, number>();
  for (const o of oms) for (const id of o.siteIds) count.set(id, (count.get(id) ?? 0) + 1);
  return oms
    .map((o) => {
      const mine = o.siteIds.map((id) => by.get(id)).filter((s): s is SitePnlStatement => !!s);
      const sum = (xs: (number | null)[]) => (xs.some((x) => x == null) ? null : r2(xs.reduce<number>((n, x) => n + (x ?? 0), 0)));
      const income = sum(mine.map((s) => s.income.total));
      const netProfit = sum(mine.map((s) => s.netProfit));
      const firm = mine.filter((s) => s.complete);
      return {
        userId: o.userId,
        name: o.name,
        sites: mine.length,
        complete: firm.length,
        closed: mine.filter((s) => s.closed).length,
        lossSites: mine.filter((s) => s.netProfit != null && s.netProfit < 0).length,
        shared: mine.filter((s) => (count.get(s.siteId) ?? 0) > 1).length,
        income,
        netProfit,
        marginPct: income && netProfit != null ? Math.round((netProfit / income) * 1000) / 10 : null,
        firm: {
          income: r2(firm.reduce((n, s) => n + (s.income.total ?? 0), 0)),
          netProfit: r2(firm.reduce((n, s) => n + (s.netProfit ?? 0), 0)),
        },
        ready: mine.length > 0 && mine.every((s) => s.complete && s.closed),
      };
    })
    .filter((r) => r.sites > 0)
    .sort((a, b) => a.name.localeCompare(b.name));
}
