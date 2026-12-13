import { RULES } from './rules';
import { addDays } from './time';
import type { Id, IsoDate, SalesLead, Tender } from './types';

/**
 * Sales forecast (plan "Adding the 11 Slack and Salesforce ideas", idea 9, Fauzan 12 Dec 2026, rule SALES-FORECAST).
 * For one company: expected new monthly contract value from open leads and tenders, each times the chance for its
 * stage, placed by expected start month (leads without one go under "Month not known", never the current month);
 * against the COO's yearly target; and slipped deals. Read only: winning and losing stay exactly as today.
 */
export interface ForecastLine {
  kind: 'lead' | 'tender';
  id: Id;
  ref: string;
  name: string;
  stage: string;
  monthly: number | null;
  chance: number;
  expected: number;
  month: string | null;
}
export interface SalesForecast {
  expected: number;
  /** Open work with no monthly value recorded: counted, not valued. */
  unvalued: number;
  byMonth: { month: string; expected: number }[];
  monthUnknown: number;
  target: number | null;
  lines: ForecastLine[];
  slipped: { id: Id; ref: string; name: string; why: string }[];
}

export function salesForecast(
  leads: SalesLead[],
  tenders: Tender[],
  quoteDates: Map<Id, IsoDate>,
  today: IsoDate,
  target: number | null,
): SalesForecast {
  const r = RULES.salesForecast.value;
  const lc = r.leadChance as Record<string, number>;
  const tc = r.tenderChance as Record<string, number>;
  const lines: ForecastLine[] = [];
  for (const l of leads) {
    if (l.closed || !(l.stage in lc)) continue;
    const chance = lc[l.stage];
    lines.push({
      kind: 'lead',
      id: l.id,
      ref: l.ref,
      name: l.prospect,
      stage: l.stage,
      monthly: l.estMonthly,
      chance,
      expected: Math.round((l.estMonthly ?? 0) * chance),
      month: l.expectedStart && /^\d{4}-\d{2}$/.test(l.expectedStart) ? l.expectedStart : null,
    });
  }
  for (const t of tenders) {
    if (t.kind === 'ARMS_SUPPLY' || !(t.status in tc)) continue;
    const chance = tc[t.status];
    lines.push({
      kind: 'tender',
      id: t.id,
      ref: t.ref,
      name: t.title,
      stage: t.status,
      monthly: t.estMonthly,
      chance,
      expected: Math.round((t.estMonthly ?? 0) * chance),
      month: null,
    });
  }
  const months = new Map<string, number>();
  for (const x of lines) if (x.month) months.set(x.month, (months.get(x.month) ?? 0) + x.expected);
  const slipped: SalesForecast['slipped'] = [];
  for (const l of leads) {
    if (l.closed || !(l.stage in lc)) continue;
    if (l.nextAction && l.nextAction.on < today)
      slipped.push({ id: l.id, ref: l.ref, name: l.prospect, why: `Next step was due ${l.nextAction.on}` });
    else if (l.stage === 'proposal') {
      const sent = l.quotationId ? quoteDates.get(l.quotationId) : undefined;
      if (sent && sent <= addDays(today, -r.proposalNoAnswerDays))
        slipped.push({ id: l.id, ref: l.ref, name: l.prospect, why: `Proposal since ${sent}, no answer` });
    }
  }
  return {
    expected: lines.reduce((n, x) => n + x.expected, 0),
    unvalued: lines.filter((x) => x.monthly == null).length,
    byMonth: [...months.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, expected]) => ({ month, expected })),
    monthUnknown: lines.filter((x) => !x.month).reduce((n, x) => n + x.expected, 0),
    target,
    lines: lines.sort((a, b) => b.expected - a.expected),
    slipped,
  };
}
