// Controls against cost bloating in the Model 4B team award (Fauzan, 28 Nov 2026: "One flaw of the plan is that, some
// om will bloated the cost earlier to make sure profit stay in range and they take bloated cost for them"; decision
// card "Build all six"). Pure rules over frozen statements; the service freezes the results when Finance closes a month.
// Settings: rule TEAM-COMMISSION-PROPOSED, controls (proposals to confirm).
import { RULES } from './rules';
import type { SitePnlStatement } from './site-pnl';
import type { Id } from './types';

const r2 = (n: number) => Math.round(n * 100) / 100;

/** One thing that holds a site's award until the COO or the head of the side clears it with a reason. */
export interface CostFlag {
  /** Stable key, so a clearing names exactly what it cleared; a new flag after a clearing holds the award again. */
  key: string;
  basis: 'own' | 'peers' | 'hours' | 'om_fuel' | 'weights';
  line: string;
  amount: number;
  against: number;
  text: string;
}

/**
 * Lines left out of the comparisons: they follow a rate or payroll nobody at the site sets (group fees, the FD's rates,
 * OM pay from staff payroll, employer statutory which follows pay).
 */
const NOT_COMPARED = new Set([
  'Operations company management fee',
  "Other group companies' fees",
  'HQ administration (allocated)',
  'Bad debt provision',
  'Financing cost',
  'OM pay (allocated)',
  'Employer EPF, SOCSO, EIS and levy',
]);

const linesOf = (st: SitePnlStatement, which: 'all' | 'direct') =>
  [...st.directCosts.lines, ...(which === 'all' ? st.overhead.lines : [])].filter(
    (l) => l.amount != null && !NOT_COMPARED.has(l.label),
  ) as { label: string; amount: number }[];

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  if (!s.length) return 0;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * Cost spikes for one site and month (control 1):
 *   own    a cost line more than spikePct% and spikeMinRm above its average over the site's last closed months
 *   peers  a direct cost line per clocked guard-hour more than spikePct% above the median of the other sites of the same
 *          side that month (at least peerMin of them), by more than spikeMinRm in all
 *   hours  guard hours clocked more than spikePct% over the hours the contract asks for (cost with no income)
 */
export function costSpikeFlags(st: SitePnlStatement, history: SitePnlStatement[], peers: SitePnlStatement[]): CostFlag[] {
  const c = RULES.teamCommissionProposed.value.controls;
  const over = 1 + c.spikePct / 100;
  const out: CostFlag[] = [];
  const now = linesOf(st, 'all');
  const hist = history.slice(0, c.historyMonths);
  if (hist.length) {
    for (const l of now) {
      const avg = r2(
        hist.reduce(
          (n, h) =>
            n +
            linesOf(h, 'all')
              .filter((x) => x.label === l.label)
              .reduce((k, x) => k + x.amount, 0),
          0,
        ) / hist.length,
      );
      if (l.amount > avg * over && l.amount - avg > c.spikeMinRm)
        out.push({
          key: `own:${l.label}`,
          basis: 'own',
          line: l.label,
          amount: l.amount,
          against: avg,
          text: `${l.label} RM${l.amount.toFixed(2)} against RM${avg.toFixed(2)} a month over the site's last ${hist.length} closed month${hist.length > 1 ? 's' : ''}`,
        });
    }
  }
  const hours = st.clockedHours ?? 0;
  const others = peers.filter((p) => p.siteId !== st.siteId && (p.clockedHours ?? 0) > 0);
  if (hours > 0 && others.length >= c.peerMin) {
    for (const l of linesOf(st, 'direct')) {
      const med = median(
        others.map(
          (p) =>
            linesOf(p, 'direct')
              .filter((x) => x.label === l.label)
              .reduce((k, x) => k + x.amount, 0) / p.clockedHours!,
        ),
      );
      const expected = r2(med * hours);
      if (l.amount / hours > med * over && l.amount - expected > c.spikeMinRm)
        out.push({
          key: `peers:${l.label}`,
          basis: 'peers',
          line: l.label,
          amount: l.amount,
          against: expected,
          text: `${l.label} RM${l.amount.toFixed(2)} against RM${expected.toFixed(2)} at the rate per guard-hour of ${others.length} similar sites`,
        });
    }
  }
  const contracted = st.contractedHours ?? 0;
  if (contracted > 0 && hours > contracted * over)
    out.push({
      key: 'hours',
      basis: 'hours',
      line: 'Guard hours',
      amount: Math.round(hours),
      against: Math.round(contracted),
      text: `${Math.round(hours)} guard hours clocked against ${Math.round(contracted)} the contract asks for`,
    });
  return out;
}

/**
 * OM fuel against the other OMs of the same side (control 3): an OM's own fuel per site-day covered more than omCostPct%
 * above the median of the others (at least peerMin of them), by more than omCostMinRm in the month. Returns the OMs
 * flagged with their figures.
 */
export function omFuelFlags(oms: { userId: Id; name: string; fuel: number; days: number }[]): Map<Id, CostFlag> {
  const c = RULES.teamCommissionProposed.value.controls;
  const out = new Map<Id, CostFlag>();
  const active = oms.filter((o) => o.days > 0);
  for (const o of active) {
    const others = active.filter((x) => x.userId !== o.userId);
    if (others.length < c.peerMin) continue;
    const med = median(others.map((x) => x.fuel / x.days));
    const expected = r2(med * o.days);
    if (o.fuel / o.days > med * (1 + c.omCostPct / 100) && o.fuel - expected > c.omCostMinRm)
      out.set(o.userId, {
        key: `om_fuel:${o.userId}`,
        basis: 'om_fuel',
        line: 'OM fuel',
        amount: r2(o.fuel),
        against: expected,
        text: `${o.name}'s fuel RM${o.fuel.toFixed(2)} against RM${expected.toFixed(2)} at the other OMs' rate per site-day`,
      });
  }
  return out;
}

/**
 * The sites ACT checks for a closed month (control 5): every flagged site and actSamplePct% of the others (at least one
 * when there are any), picked at random by Prima when Finance closes the month, so nobody can tell beforehand.
 */
export function actSample(
  siteIds: Id[],
  flagged: Set<Id>,
  rand: () => number = Math.random,
  pct: number = RULES.teamCommissionProposed.value.controls.actSamplePct,
): { siteId: Id; why: 'flagged' | 'random' }[] {
  const rest = siteIds.filter((id) => !flagged.has(id));
  const n = rest.length ? Math.max(1, Math.ceil((rest.length * pct) / 100)) : 0;
  const pool = [...rest];
  const picked: Id[] = [];
  while (picked.length < n && pool.length) picked.push(pool.splice(Math.floor(rand() * pool.length), 1)[0]);
  return [
    ...siteIds.filter((id) => flagged.has(id)).map((siteId) => ({ siteId, why: 'flagged' as const })),
    ...picked.map((siteId) => ({ siteId, why: 'random' as const })),
  ];
}

/** Months from a month, inclusive: '2026-11' and 3 give 2026-11, 2026-12, 2027-01. */
export function monthsFrom(month: string, n: number): string[] {
  const [y, m] = month.split('-').map(Number);
  return Array.from({ length: n }, (_, i) => {
    const t = y * 12 + (m - 1) + i;
    return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
  });
}
