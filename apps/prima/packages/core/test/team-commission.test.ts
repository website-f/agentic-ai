import { describe, expect, it } from 'vitest';
import { allocateTeamPool, teamPool } from '../src';

// Model 4B acceptance tests (Team Commission Masterplan 4B v2.0, 25 Nov 2026). Synthetic figures only.
const pool = (revenue: number, gross: number, net: number, complete = true) =>
  teamPool({ revenue, grossProfit: gross, netProfit: net, complete });

describe('Model 4B team pool', () => {
  it('pays nothing at exactly 20% gross or exactly 10% net', () => {
    expect(pool(100_000, 20_000, 15_000).pool).toBe(0);
    expect(pool(100_000, 25_000, 10_000).pool).toBe(0);
  });

  it('pays 6% at 25% gross and 15% net, as in the worked example', () => {
    const p = pool(100_000, 25_000, 15_000);
    expect(p.rate).toBe(0.06);
    expect(p.pool).toBe(900);
    expect(p.employerCost).toBe(135);
    expect(p.retained).toBe(13_965);
    expect(p.retainedPct).toBe(13.965);
  });

  it('pays nothing at 10.1% net once the employer reserve is counted', () => {
    const p = pool(100_000, 25_000, 10_100);
    expect(p.candidateRate).toBe(0.02);
    expect(p.pool).toBe(0);
    expect(p.refused.join(' ')).toMatch(/No rate leaves the company/);
  });

  it('caps at 10% from 18% net, lowers the rate when the floor needs it', () => {
    expect(pool(100_000, 40_000, 30_000).rate).toBe(0.1);
    // 12.2% net: 4% would leave 12,200 - 488 - 73.20 = 11,638.80 (11.6%) -> 4% kept.
    expect(pool(100_000, 30_000, 12_200).rate).toBe(0.04);
  });

  it('pays nothing on a loss or an incomplete P&L', () => {
    expect(pool(100_000, 10_000, -5_000).pool).toBe(0);
    expect(pool(100_000, 30_000, 15_000, false).refused).toContain('The site profit and loss is not complete');
  });
});

describe('Model 4B allocation', () => {
  it('splits 20/40/24/16 with credit and 0/50/30/20 without, to the cent', () => {
    const team = [
      { role: 'marketing' as const, personId: 'om1', name: 'OM', weight: 1 },
      { role: 'om' as const, personId: 'om1', name: 'OM', weight: 1 },
      { role: 'supervisor' as const, personId: 's1', name: 'Sup', weight: 1 },
      { role: 'patrol' as const, personId: 'p1', name: 'P1', weight: 60 },
      { role: 'patrol' as const, personId: 'p2', name: 'P2', weight: 40 },
    ];
    const a = allocateTeamPool(900, team, true);
    const by = (r: string) => a.allocations.find((x) => x.role === r)!;
    expect([by('marketing').amount, by('om').amount, by('supervisor').amount, by('patrol').amount]).toEqual([180, 360, 216, 144]);
    expect(by('patrol').people.map((x) => x.amount)).toEqual([86.4, 57.6]);
    const b = allocateTeamPool(900, team, false);
    expect(b.allocations.map((x) => [x.role, x.amount])).toEqual([
      ['om', 450],
      ['supervisor', 270],
      ['patrol', 180],
    ]);
  });

  it('keeps a vacant role with the company, never moving it to the OM', () => {
    const a = allocateTeamPool(1000, [{ role: 'om', personId: 'om1', name: 'OM', weight: 1 }], false);
    expect(a.allocations.find((x) => x.role === 'om')!.amount).toBe(500);
    expect(a.paid).toBe(500);
    expect(a.retainedByCompany).toBe(500);
  });

  it('reconciles a role pool across three people to the cent', () => {
    const a = allocateTeamPool(
      100,
      [1, 2, 3].map((i) => ({ role: 'patrol' as const, personId: `p${i}`, name: `P${i}`, weight: 1 })),
      false,
    );
    const patrol = a.allocations.find((x) => x.role === 'patrol')!;
    expect(patrol.people.reduce((n, x) => n + x.amount, 0)).toBeCloseTo(20, 10);
  });
});

describe('Model 4B checks', () => {
  it('scores the KPI from the six parts and runs the credit for 12 service months', async () => {
    const { teamKpiScore, creditValidIn } = await import('../src');
    expect(teamKpiScore({ coverage: 1, patrol: 0.5, client: 1, retention: null, cost: 1, collection: 0.8 }).score).toBe(88);
    expect(teamKpiScore({ coverage: 1 }).score).toBeNull();
    const mark = {
      id: 'm',
      companyId: 'c',
      siteId: 's',
      kind: 'credit' as const,
      month: '2026-06',
      seq: 1,
      credit: { originators: [{ id: 'u', name: 'U', weight: 1 }], months: 12 },
      reason: 'Synthetic reason',
      by: 'x',
      byId: 'x',
      at: '2026-06-01T00:00:00Z',
    };
    expect(creditValidIn(mark, '2026-06')).toBe(true);
    expect(creditValidIn(mark, '2027-05')).toBe(true);
    expect(creditValidIn(mark, '2027-06')).toBe(false);
    expect(creditValidIn(mark, '2026-05')).toBe(false);
  });
});

describe('set duty weights', () => {
  it('replaces the weights of a set role, leaves others, and drops people not listed', async () => {
    const { applySetWeights } = await import('../src/team-commission');
    const members = [
      { role: 'om', personId: 'a', weight: 1 },
      { role: 'om', personId: 'b', weight: 1 },
      { role: 'supervisor', personId: 's', weight: 40 },
    ];
    const mark = {
      id: 'm',
      companyId: 'c',
      siteId: 'x',
      kind: 'weights' as const,
      month: '2026-10',
      seq: 1,
      weights: { people: [{ id: 'a', name: 'A', role: 'om' as const, weight: 3 }] },
      reason: 'Synthetic reason',
      by: 'x',
      byId: 'x',
      at: '2026-10-01T00:00:00Z',
    };
    const r = applySetWeights(members, mark);
    expect(r.members.map((m) => m.weight)).toEqual([3, 0, 40]);
    expect(r.unlisted.map((m) => m.personId)).toEqual(['b']);
    expect(applySetWeights(members, null).members).toBe(members);
  });
});
