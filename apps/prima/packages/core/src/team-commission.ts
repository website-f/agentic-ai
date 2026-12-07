// Team commission from site net profit, Model 4B (Fauzan, 25 Nov 2026 CEO direction and Model 4B selected; chosen as
// the OM allowance rule 27 Nov 2026: "Percent of net site profit"). One pool per site and month: only when gross
// margin is strictly over 20% and net margin before the award strictly over 10%; 2/4/6/8/10% of net site profit by
// tier, lowered until the company keeps strictly more than 10% after the award and employer costs; split marketing /
// OM / supervisors / patrol officers 20/40/24/16, or 0/50/30/20 without a valid marketing credit. A calculation here is
// provisional, never wages earned: it is held until Finance has closed the month and the checks pass, and nothing goes
// to payroll from Prima on its own.
import { RULES } from './rules';
import type { Id } from './types';

const r2 = (n: number) => Math.round(n * 100) / 100;
/** Rounded down to the cent (the policy never rounds an award up). */
const down = (n: number) => Math.floor(Math.round(n * 1e6) / 1e4) / 100;

export type TeamRole = 'marketing' | 'om' | 'supervisor' | 'patrol';
export const TEAM_ROLE_LABEL: Record<TeamRole, string> = {
  marketing: 'Marketing (originator)',
  om: 'Operations Manager',
  supervisor: 'Supervisors',
  patrol: 'Patrolling officers',
};

export interface TeamCommissionPolicy {
  grossHurdle: number;
  netHurdle: number;
  tiers: readonly { from: number; rate: number }[];
  splitWithCredit: Record<TeamRole, number>;
  splitNoCredit: Record<TeamRole, number>;
  retainedFloor: number;
  employerReserve: number;
}

export function teamCommissionPolicy(sector: 'private' | 'government' | string = 'private'): TeamCommissionPolicy {
  const a = RULES.teamCommission.value;
  const b = RULES.teamCommissionProposed.value;
  // Government sites earn half the private tier rate (Fauzan, 28 Nov 2026), worked in basis points so 2% gives 1%.
  const f = sector === 'government' ? a.government.rateFactor : 1;
  const tiers = a.tiers.map((t) => ({ from: t.from, rate: Math.round(t.rate * f * 10000) / 10000 }));
  return { ...a, tiers, retainedFloor: b.retainedFloor, employerReserve: b.employerReserve };
}

export interface TeamPoolResult {
  /** Why there is no pool (empty when there is one). */
  refused: string[];
  grossPct: number | null;
  netPct: number | null;
  /** The tier the net margin reaches, before the retained-margin floor. */
  candidateRate: number;
  /** The rate used after the floor (0 = no pool). */
  rate: number;
  pool: number;
  employerCost: number;
  retained: number | null;
  retainedPct: number | null;
}

/**
 * The pool for one site and month from earned revenue, gross profit and net profit before the award. Strict gates on
 * the exact figures, never on a rounded percentage.
 */
export function teamPool(
  x: { revenue: number | null; grossProfit: number | null; netProfit: number | null; complete: boolean },
  p: TeamCommissionPolicy = teamCommissionPolicy(),
): TeamPoolResult {
  const refused: string[] = [];
  const out = (rate = 0, candidateRate = 0): TeamPoolResult => {
    const rev = x.revenue ?? 0;
    return {
      refused,
      grossPct: rev > 0 && x.grossProfit != null ? Math.round((x.grossProfit / rev) * 10000) / 100 : null,
      netPct: rev > 0 && x.netProfit != null ? Math.round((x.netProfit / rev) * 10000) / 100 : null,
      candidateRate,
      rate,
      pool: 0,
      employerCost: 0,
      retained: x.netProfit,
      retainedPct: rev > 0 && x.netProfit != null ? Math.round((x.netProfit / rev) * 10000) / 100 : null,
    };
  };
  if (!x.complete) refused.push('The site profit and loss is not complete');
  if (x.revenue == null || x.revenue <= 0) refused.push('No earned revenue');
  if (x.grossProfit == null || x.netProfit == null) refused.push('Profit not known');
  if (refused.length) return out();
  // Every comparison is in whole cents and whole basis points, so a margin of exactly 14.00% reaches the 14% tier (with
  // decimals 0.14 x 100,000 comes out a hair over 14,000 and the tier was missed: review finding 10, 28 Nov 2026).
  const rev = cents(x.revenue!);
  const gp = cents(x.grossProfit!);
  const net = cents(x.netProfit!);
  const at = (share: number) => (rev * bp(share)) / 10_000;
  if (net <= 0) refused.push('Loss-making site: no award');
  if (!(gp > at(p.grossHurdle))) refused.push(`Gross margin is not over ${p.grossHurdle * 100}%`);
  if (!(net > at(p.netHurdle))) refused.push(`Net margin before the award is not over ${p.netHurdle * 100}%`);
  if (refused.length) return out();
  const tiers = [...p.tiers].sort((a, b) => a.from - b.from);
  // ">10% to <12%" is the first tier: the net hurdle above already makes it strict.
  const reached = tiers.filter((t, i) => (i === 0 ? net > at(t.from) : net >= at(t.from)));
  const candidate = reached.length ? reached[reached.length - 1].rate : 0;
  // The highest rate at or below the candidate that leaves the company strictly over the floor after employer costs.
  for (const t of [...reached].reverse()) {
    const poolC = Math.floor((net * bp(t.rate)) / 10_000);
    const employerC = Math.round((poolC * bp(p.employerReserve)) / 10_000);
    const retainedC = net - poolC - employerC;
    if (retainedC > at(p.retainedFloor)) {
      const pool = poolC / 100;
      const retained = retainedC / 100;
      return {
        refused,
        grossPct: Math.round((gp / rev) * 10000) / 100,
        netPct: Math.round((net / rev) * 10000) / 100,
        candidateRate: candidate,
        rate: t.rate,
        pool,
        employerCost: employerC / 100,
        retained,
        retainedPct: Math.round((retainedC / rev) * 100000) / 1000,
      };
    }
  }
  refused.push(`No rate leaves the company more than ${p.retainedFloor * 100}% after the award and employer costs`);
  return out(0, candidate);
}

/** RM to whole cents, and a share (0.14) to whole basis points (1400), so the gates compare exact whole numbers. */
const cents = (n: number) => Math.round(n * 100);
const bp = (share: number) => Math.round(share * 10_000);

export interface TeamMember {
  role: TeamRole;
  personId: Id;
  name: string;
  /** Duty weight inside the role pool (e.g. hours at the site). */
  weight: number;
}

export interface TeamAllocation {
  role: TeamRole;
  label: string;
  share: number;
  amount: number;
  /** Nobody verified in the role: the amount stays with the company. */
  vacant: boolean;
  people: { personId: Id; name: string; weight: number; amount: number }[];
}

/**
 * Split a pool across the roles and the people in each, rounded down to the cent; each role pool reconciles to the cent
 * across its people. A vacant role and the rounding stay with the company (never moved to the OM).
 */
export function allocateTeamPool(
  pool: number,
  members: TeamMember[],
  hasCredit: boolean,
  p: TeamCommissionPolicy = teamCommissionPolicy(),
) {
  const split = hasCredit ? p.splitWithCredit : p.splitNoCredit;
  const roles = (Object.keys(TEAM_ROLE_LABEL) as TeamRole[]).filter((r) => split[r] > 0);
  const allocations: TeamAllocation[] = roles.map((role) => {
    const amount = down(pool * split[role]);
    const mine = members.filter((m) => m.role === role && m.weight > 0);
    const total = mine.reduce((n, m) => n + m.weight, 0);
    const people = mine.map((m) => ({
      personId: m.personId,
      name: m.name,
      weight: m.weight,
      amount: total > 0 ? down((amount * m.weight) / total) : 0,
    }));
    // The last person takes the cent rounding so the role pool reconciles exactly.
    if (people.length) people[people.length - 1].amount = r2(amount - people.slice(0, -1).reduce((n, x) => n + x.amount, 0));
    return { role, label: TEAM_ROLE_LABEL[role], share: split[role], amount, vacant: people.length === 0, people };
  });
  const paid = r2(allocations.filter((a) => !a.vacant).reduce((n, a) => n + a.amount, 0));
  return { split, allocations, paid, retainedByCompany: r2(pool - paid) };
}

// ---------- The checks before an award can be released (Fauzan, 27 Nov 2026: "Yes proceed") ----------

/** Months from one YYYY-MM to another (0 = same month). */
export function monthsBetween(from: string, to: string): number {
  const [a, b] = [from, to].map((m) => m.split('-').map(Number));
  return (b[0] - a[0]) * 12 + (b[1] - a[1]);
}

/** Site KPI components and weights (Model 4B): achievement 0 to 1 each; retention null = not due (counts in full). */
export const TEAM_KPI_PARTS = {
  coverage: { label: 'Contractual coverage', weight: 30 },
  patrol: { label: 'Patrol and inspection completion', weight: 20 },
  client: { label: 'Client service', weight: 20 },
  retention: { label: 'Retention and renewal preparation', weight: 10 },
  cost: { label: 'Cost control (hours over the contract)', weight: 10 },
  collection: { label: 'Collection support', weight: 10 },
} as const;
export type TeamKpiPart = keyof typeof TEAM_KPI_PARTS;

export function teamKpiScore(parts: Partial<Record<TeamKpiPart, number | null>>): { score: number | null; missing: TeamKpiPart[] } {
  const missing: TeamKpiPart[] = [];
  let score = 0;
  for (const [k, def] of Object.entries(TEAM_KPI_PARTS) as [TeamKpiPart, { weight: number }][]) {
    const v = parts[k];
    if (v === null && k === 'retention') {
      score += def.weight;
      continue;
    }
    if (v == null || !Number.isFinite(v)) {
      missing.push(k);
      continue;
    }
    score += def.weight * Math.min(1, Math.max(0, v));
  }
  return { score: missing.length ? null : Math.round(score * 10) / 10, missing };
}

/**
 * One check recorded for a site (append only; the newest of a kind, site and month is in force):
 *   credit      who brought in the client (originators and weights), from the mobilisation month, for the credit months
 *   kpi         the site KPI score for a month, from the six parts
 *   collection  the month's invoice fully paid, with the SQL Account receipt reference
 *   weights     set duty weights for the site's team (Fauzan, 27 Nov 2026: "set weight"), from a month until changed:
 *               a role with set weights uses them (people not listed get no share in that role until added); a role
 *               without set weights keeps the default (OMs equal, supervisors and patrol officers by hours)
 */
export interface SiteTeamMark {
  id: Id;
  companyId: Id;
  siteId: Id;
  kind: 'credit' | 'kpi' | 'collection' | 'weights' | 'cost_clear' | 'act_check' | 'hold' | 'spot_check';
  /** credit: the first service month; kpi and collection: the service month. */
  month: string;
  seq: number;
  /**
   * marketingDept: Marketing's 20% on a government site won through a Marketing desk tender, shared equally by everyone
   * in the Marketing department in each service month (Fauzan, 28 Nov 2026, decision card: "Shared by the whole
   * department"). originators is then empty when recorded and filled with the month's department when the month closes.
   */
  credit?: {
    originators: { id: Id; name: string; weight: number }[];
    months: number;
    marketingDept?: { tenderId: Id; tenderRef: string } | null;
    /** Register G13: the credit names someone other than the lead owner (reason given in full). */ notLeadOwner?: boolean;
  } | null;
  /** proposed: what Prima proposed from its own records when it was scored (a part left out took the proposal). */
  kpi?: {
    parts: Partial<Record<TeamKpiPart, number | null>>;
    score: number;
    proposed?: Partial<Record<TeamKpiPart, number | null>> | null;
    /** The JA patrol report the patrol score came from (review G12). */ patrolRef?: string;
  } | null;
  collection?: { paid: boolean; receiptRef: string } | null;
  weights?: { people: { id: Id; name: string; role: 'om' | 'supervisor' | 'patrol'; weight: number }[] } | null;
  /** cost_clear: the cost flags of a closed month the COO or the head of the side looked into and cleared (keys). */
  cleared?: { keys: string[] } | null;
  /**
   * act_check: ACT's check of a closed month. bloated: the costs were bloated by bloatedRm; each person named has their
   * award on the site for that month recovered from their later awards in the company (recover, RM), and no award on
   * the site for the ban months from the month of the finding.
   */
  act?: {
    result: 'clear' | 'bloated';
    bloatedRm: number;
    people: { id: Id; name: string; recover: number }[];
    banFrom: string;
    banMonths: number;
  } | null;
  /**
   * hold: one step on the group-wide Model 4B hold (kept on the group row, company 'pwvsb', site MODEL_4B_HOLD_SITE).
   * act_verified: ACT records that it tested the P1 controls (ref: its test report); lift: the CEO lifts the hold with
   * the written authorisation (ref); impose: the hold is put back on.
   */
  hold?: { step: 'act_verified' | 'lift' | 'impose' | 'month_ok'; ref: string } | null;
  /** spot_check (register G2): ACT's unannounced attendance check on a day of the month: guards seen against rostered. */
  spot?: { on: string; seen: number; expected: number; ref: string } | null;
  reason: string;
  by: string;
  byId: Id;
  at: string;
}

/** The group row's site id for the Model 4B hold steps. */
export const MODEL_4B_HOLD_SITE = 'model-4b';
/**
 * The group row's site id for the CEO's approval of each month's awards before payment (Fauzan, 2 Dec 2026, preset
 * numbers item 3: "Keep but need ceo approval every month before payment to proceed"). Kept as a 'hold' kind row with
 * step 'month_ok' for that month.
 */
export const MODEL_4B_MONTH_SITE = 'model-4b-month';

/** The CEO's approval of a month's team awards, if given. */
export function model4bMonthOk(rows: SiteTeamMark[], month: string) {
  const r = rows
    .filter((x) => x.siteId === MODEL_4B_MONTH_SITE && x.kind === 'hold' && x.hold?.step === 'month_ok' && x.month === month)
    .sort((a, b) => a.at.localeCompare(b.at) || a.seq - b.seq)
    .at(-1);
  return r ? { by: r.by, byId: r.byId, at: r.at, reason: r.reason } : null;
}

/**
 * The Model 4B hold (Fauzan, 28 Nov 2026, "Model 4B Remediation and Control Verification Register": no new live
 * commission approvals or payments until all P1 controls are designed, tested, independently verified and formally
 * approved). On unless the newest step is a lift; a lift counts only after an ACT verification since the hold was last
 * put on. Unknown (no rows readable) is on.
 */
export function model4bHold(rows: SiteTeamMark[]) {
  const steps = rows.filter((r) => r.kind === 'hold' && r.hold).sort((a, b) => a.at.localeCompare(b.at) || a.seq - b.seq);
  let on = true;
  let verified: SiteTeamMark | null = null;
  let lifted: SiteTeamMark | null = null;
  for (const r of steps) {
    if (r.hold!.step === 'impose') {
      on = true;
      verified = null;
      lifted = null;
    } else if (r.hold!.step === 'act_verified') {
      if (on) verified = r;
    } else if (r.hold!.step === 'lift' && on && verified && verified.byId !== r.byId) {
      on = false;
      lifted = r;
    }
  }
  const sign = (r: SiteTeamMark | null) => (r ? { by: r.by, byId: r.byId, at: r.at, ref: r.hold!.ref, reason: r.reason } : null);
  return { on, verified: sign(verified), lifted: sign(lifted), steps: steps.map((r) => ({ step: r.hold!.step, ...sign(r)! })) };
}

/** The marks in force: credit per site (newest), kpi and collection per site and month (newest). */
export function siteTeamMarksInForce(rows: SiteTeamMark[]) {
  const key = (m: SiteTeamMark) => (m.kind === 'credit' ? `credit:${m.siteId}` : `${m.kind}:${m.siteId}:${m.month}`);
  const out = new Map<string, SiteTeamMark>();
  for (const r of [...rows].sort((a, b) => a.seq - b.seq || a.at.localeCompare(b.at))) out.set(key(r), r);
  // Set weights run from their month until changed: the newest at or before the month asked.
  const weightRows = rows
    .filter((r) => r.kind === 'weights')
    .sort((a, b) => a.month.localeCompare(b.month) || a.seq - b.seq || a.at.localeCompare(b.at));
  return {
    weights: (siteId: Id, month: string) => weightRows.filter((r) => r.siteId === siteId && r.month <= month).pop() ?? null,
    credit: (siteId: Id) => out.get(`credit:${siteId}`) ?? null,
    kpi: (siteId: Id, month: string) => out.get(`kpi:${siteId}:${month}`) ?? null,
    collection: (siteId: Id, month: string) => out.get(`collection:${siteId}:${month}`) ?? null,
    cleared: (siteId: Id, month: string) => out.get(`cost_clear:${siteId}:${month}`) ?? null,
    act: (siteId: Id, month: string) => out.get(`act_check:${siteId}:${month}`) ?? null,
    spot: (siteId: Id, month: string) => out.get(`spot_check:${siteId}:${month}`) ?? null,
    /** ACT's findings in force (newest per site and month). */
    acts: () => [...out.values()].filter((r) => r.kind === 'act_check'),
    next: (m: Pick<SiteTeamMark, 'kind' | 'siteId' | 'month'>) =>
      rows.filter((r) => r.kind === m.kind && r.siteId === m.siteId && (m.kind === 'credit' || r.month === m.month)).length + 1,
  };
}

/**
 * Apply set duty weights to a site's team: for each role with set weights, every member takes their set weight (0 when
 * not listed, so they get no share until added); other roles keep their default weights. Returns who was left out.
 */
export function applySetWeights<M extends { role: string; personId: Id; weight: number }>(
  members: M[],
  set: SiteTeamMark | null,
): { members: M[]; unlisted: M[] } {
  const people = set?.weights?.people ?? [];
  if (!people.length) return { members, unlisted: [] };
  const roles = new Set(people.map((x) => x.role));
  const unlisted: M[] = [];
  const out = members.map((m) => {
    if (!roles.has(m.role as 'om')) return m;
    const w = people.find((x) => x.id === m.personId && x.role === m.role)?.weight ?? 0;
    if (w <= 0) unlisted.push(m);
    return { ...m, weight: w };
  });
  return { members: out, unlisted };
}

/** Whether a credit is valid in a month: originators named, and the month within the credit months from the start. */
export function creditValidIn(mark: SiteTeamMark | null, month: string): boolean {
  if (!mark?.credit || (!mark.credit.originators.length && !mark.credit.marketingDept)) return false;
  const n = monthsBetween(mark.month, month);
  return n >= 0 && n < mark.credit.months;
}

/**
 * The site KPI Prima proposes from its own records (Fauzan, 28 Nov 2026: "Make sure the system automatically calculate
 * all the amount"). Each part is 0 to 1, or null when Prima has nothing to go on (retention null = nothing due, which
 * counts in full; patrol is always null because patrols are in the JA Group app). The COO, the Operations Director or
 * the CEO confirms the proposal or changes a part, with a reason.
 */
export function teamKpiProposal(x: {
  clockedHours: number;
  contractedHours: number;
  complaints: { resolved: boolean }[];
  /** The contract end, when known; and whether a renewal is open. */
  contractEndsOn: string | null;
  renewalOpen: boolean;
  monthEnd: string;
  overdueDays: number | null;
  /**
   * The client's signed acknowledgement slip for the month (null = none uploaded): without it client service scores 0,
   * and a slip with complaints counts as one unresolved complaint (review G5, 28 Nov 2026: complaints kept out of Prima
   * must not give full marks).
   */
  clientAck?: { outcome: 'satisfied' | 'complaints' } | null;
}): { parts: Partial<Record<TeamKpiPart, number | null>>; notes: Partial<Record<TeamKpiPart, string>>; missing: TeamKpiPart[] } {
  const P = RULES.teamCommissionProposed.value;
  const parts: Partial<Record<TeamKpiPart, number | null>> = {};
  const notes: Partial<Record<TeamKpiPart, string>> = {};
  const missing: TeamKpiPart[] = [];
  const r3 = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000;
  if (x.contractedHours > 0) {
    parts.coverage = r3(x.clockedHours / x.contractedHours);
    notes.coverage = `${Math.round(x.clockedHours)} of ${Math.round(x.contractedHours)} contracted hours clocked`;
  } else missing.push('coverage');
  missing.push('patrol');
  notes.patrol = 'Patrols are in the JA Group app: enter this part';
  const complaints = [...x.complaints, ...(x.clientAck?.outcome === 'complaints' ? [{ resolved: false }] : [])];
  if (x.clientAck === null) {
    parts.client = 0;
    notes.client = 'No client acknowledgement slip for the month, so client service scores 0';
  } else {
    parts.client = complaints.length ? r3(complaints.filter((c) => c.resolved).length / complaints.length) : 1;
    notes.client = complaints.length
      ? `${complaints.filter((c) => c.resolved).length} of ${complaints.length} complaints this month resolved${x.clientAck?.outcome === 'complaints' ? " (the client's slip raised complaints)" : ''}`
      : 'No complaints this month; client slip satisfied';
  }
  const daysLeft = x.contractEndsOn
    ? Math.round((Date.parse(`${x.contractEndsOn}T00:00:00Z`) - Date.parse(`${x.monthEnd}T00:00:00Z`)) / 86_400_000)
    : null;
  if (daysLeft != null && daysLeft <= P.kpiRetentionWindowDays) {
    parts.retention = x.renewalOpen ? 1 : 0;
    notes.retention = `Contract ends ${x.contractEndsOn}: renewal ${x.renewalOpen ? 'open' : 'not opened'}`;
  } else {
    parts.retention = null;
    notes.retention = 'No renewal due';
  }
  // Cost control is what the OM controls, the hours clocked over what the contract pays for (overtime and extra guards
  // the client is not billed for), not the net margin, which already sets the award (review F4, 28 Nov 2026).
  if (x.contractedHours > 0) {
    const g = RULES.teamCommissionProposed.value.guards;
    const over = (Math.max(0, x.clockedHours - x.contractedHours) / x.contractedHours) * 100;
    parts.cost =
      over <= g.unbilledFullPct
        ? 1
        : over >= g.unbilledZeroPct
          ? 0
          : r3((g.unbilledZeroPct - over) / (g.unbilledZeroPct - g.unbilledFullPct));
    notes.cost = over > 0 ? `${Math.round(over * 10) / 10}% more hours clocked than the contract pays for` : 'No hours over the contract';
  } else missing.push('cost');
  if (x.overdueDays != null) {
    const d = x.overdueDays;
    parts.collection =
      d <= P.kpiCollectionFullDays
        ? 1
        : d >= P.kpiCollectionZeroDays
          ? 0
          : r3((P.kpiCollectionZeroDays - d) / (P.kpiCollectionZeroDays - P.kpiCollectionFullDays));
    notes.collection = d > 0 ? `Client ${d} days overdue` : 'Client not overdue';
  } else missing.push('collection');
  return { parts, notes, missing };
}

// ---------- The award pool against gaming (Fauzan, 28 Nov 2026: chose "All 7 incl. improvement") ----------

export interface TeamAwardMonth {
  revenue: number | null;
  grossProfit: number | null;
  netProfit: number | null;
  complete: boolean;
}

export interface TeamAwardPoolResult extends TeamPoolResult {
  /** Months in the rolling measure (this month and earlier closed complete months). */
  rollingMonths: number;
  rollingGrossPct: number | null;
  rollingNetPct: number | null;
  /** The site's own baseline net margin, and how many closed months it came from (0 = the net gate is the baseline). */
  baselinePct: number | null;
  baselineMonths: number;
  /** Net profit this month above the baseline: what the rate is paid on. */
  improvement: number | null;
}

/**
 * The pool rate for a net margin on a straight line between the tier points (2% at 10% ... 10% at 18%), flat after the
 * last, so no single ringgit at a tier edge decides the award (review F2). Worked in basis points.
 */
export function smoothTeamRate(netPct: number, p: TeamCommissionPolicy = teamCommissionPolicy()): number {
  const t = [...p.tiers].sort((a, b) => a.from - b.from);
  const m = Math.round(netPct * 100); // basis points
  if (!t.length || m <= bp(t[0].from)) return 0;
  for (let i = 0; i < t.length - 1; i++) {
    const [a, b] = [t[i], t[i + 1]];
    if (m < bp(b.from)) return Math.floor(bp(a.rate) + ((bp(b.rate) - bp(a.rate)) * (m - bp(a.from))) / (bp(b.from) - bp(a.from))) / 10_000;
  }
  return t[t.length - 1].rate;
}

/**
 * The pool for one site and month with the measures against gaming (review, 28 Nov 2026):
 *   - the gates (gross over 20%, net over 10%) and the rate use this month together with the site's earlier closed
 *     complete months, rollingMonths in all, so one month's timing cannot cross a line (F2);
 *   - the rate runs on a straight line between the tiers;
 *   - the rate is paid on net profit above the site's own baseline margin (its earlier closed months, at least
 *     baselineMinMonths of them, never under the net gate), so a site won at a high price does not pay for nothing (F1);
 *   - this month must be complete and in profit, and the company keeps strictly more than the floor after the award.
 * history: the site's earlier closed months, newest first.
 */
export function teamAwardPool(
  x: TeamAwardMonth,
  history: TeamAwardMonth[],
  p: TeamCommissionPolicy = teamCommissionPolicy(),
): TeamAwardPoolResult {
  const g = RULES.teamCommissionProposed.value.guards;
  const refused: string[] = [];
  const ok = (h: TeamAwardMonth) => h.complete && h.revenue != null && h.revenue > 0 && h.grossProfit != null && h.netProfit != null;
  const roll = [x, ...history.filter(ok).slice(0, g.rollingMonths - 1)];
  const sumOf = (xs: TeamAwardMonth[], k: 'revenue' | 'grossProfit' | 'netProfit') => xs.reduce((n, h) => n + cents(h[k] ?? 0), 0);
  const base = history.filter(ok).slice(0, g.baselineMonths);
  const baselineMonths = base.length >= g.baselineMinMonths ? base.length : 0;
  const baseRev = sumOf(base, 'revenue');
  const baselineBp =
    baselineMonths && baseRev > 0 ? Math.max(bp(p.netHurdle), Math.round((sumOf(base, 'netProfit') * 10_000) / baseRev)) : bp(p.netHurdle);
  const out = (extra: Partial<TeamAwardPoolResult> = {}): TeamAwardPoolResult => {
    const rr = sumOf(roll, 'revenue');
    const rev = x.revenue ?? 0;
    return {
      refused,
      grossPct: rev > 0 && x.grossProfit != null ? Math.round((x.grossProfit / rev) * 10000) / 100 : null,
      netPct: rev > 0 && x.netProfit != null ? Math.round((x.netProfit / rev) * 10000) / 100 : null,
      candidateRate: 0,
      rate: 0,
      pool: 0,
      employerCost: 0,
      retained: x.netProfit,
      retainedPct: rev > 0 && x.netProfit != null ? Math.round((x.netProfit / rev) * 10000) / 100 : null,
      rollingMonths: roll.length,
      rollingGrossPct: rr > 0 && ok(x) ? Math.round((sumOf(roll, 'grossProfit') / rr) * 10000) / 100 : null,
      rollingNetPct: rr > 0 && ok(x) ? Math.round((sumOf(roll, 'netProfit') / rr) * 10000) / 100 : null,
      baselinePct: baselineBp / 100,
      baselineMonths,
      improvement:
        x.netProfit != null && x.revenue != null ? Math.round(cents(x.netProfit) - (cents(x.revenue) * baselineBp) / 10_000) / 100 : null,
      ...extra,
    };
  };
  if (!x.complete) refused.push('The site profit and loss is not complete');
  if (x.revenue == null || x.revenue <= 0) refused.push('No earned revenue');
  if (x.grossProfit == null || x.netProfit == null) refused.push('Profit not known');
  if (refused.length) return out();
  const rev = cents(x.revenue!);
  const net = cents(x.netProfit!);
  const rr = sumOf(roll, 'revenue');
  const at = (total: number, share: number) => (total * bp(share)) / 10_000;
  if (net <= 0) refused.push('Loss-making month: no award');
  const span = roll.length > 1 ? ` over the last ${roll.length} months` : '';
  if (!(sumOf(roll, 'grossProfit') > at(rr, p.grossHurdle))) refused.push(`Gross margin${span} is not over ${p.grossHurdle * 100}%`);
  if (!(sumOf(roll, 'netProfit') > at(rr, p.netHurdle)))
    refused.push(`Net margin${span} before the award is not over ${p.netHurdle * 100}%`);
  if (refused.length) return out();
  const rate = smoothTeamRate((sumOf(roll, 'netProfit') / rr) * 100, p);
  const improvementC = Math.floor(net - (rev * baselineBp) / 10_000);
  if (improvementC <= 0) {
    refused.push(
      `Net profit is not above the site's own baseline of ${baselineBp / 100}%${baselineMonths ? ` (its last ${baselineMonths} closed months)` : ' (the net margin gate, until it has 3 closed months)'}`,
    );
    return out({ candidateRate: rate });
  }
  // The pool, lowered if needed so the company keeps strictly more than the floor after the award and employer costs.
  let poolC = Math.floor((improvementC * bp(rate)) / 10_000);
  const maxC = Math.floor((net - at(rev, p.retainedFloor) - 1) / (1 + bp(p.employerReserve) / 10_000));
  if (poolC > maxC) poolC = Math.max(0, maxC);
  if (poolC <= 0) {
    refused.push(`No pool leaves the company more than ${p.retainedFloor * 100}% after the award and employer costs`);
    return out({ candidateRate: rate });
  }
  const employerC = Math.round((poolC * bp(p.employerReserve)) / 10_000);
  const retainedC = net - poolC - employerC;
  return out({
    candidateRate: rate,
    rate: Math.round((poolC / improvementC) * 10_000) / 10_000,
    pool: poolC / 100,
    employerCost: employerC / 100,
    retained: retainedC / 100,
    retainedPct: Math.round((retainedC / rev) * 100000) / 1000,
  });
}
