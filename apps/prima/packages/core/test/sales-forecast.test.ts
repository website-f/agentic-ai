import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, RULES, generateDataset, myt, salesForecast, type SalesLead, type Tender } from '../src';

// Sales forecast (idea 9, Fauzan 12 Dec 2026). Synthetic data only.
const TODAY = '2026-10-26';
const lead = (id: string, stage: SalesLead['stage'], estMonthly: number | null, over: Partial<SalesLead> = {}): SalesLead =>
  ({
    id,
    companyId: 'co-x',
    ref: `L-${id}`,
    prospect: `Prospect ${id}`,
    stage,
    estMonthly,
    guardsEst: 2,
    closed: null,
    nextAction: null,
    quotationId: null,
    ...over,
  }) as SalesLead;

describe('sales forecast (idea 9)', () => {
  it('weights each open lead and tender by its stage; closed and won are left out', () => {
    const c = RULES.salesForecast.value;
    const f = salesForecast(
      [
        lead('a', 'new', 10000),
        lead('b', 'proposal', 20000, { expectedStart: '2027-01' }),
        lead('c', 'won', 50000, { closed: { on: TODAY, by: 'x', reason: 'won' } }),
        lead('d', 'surveyed', null),
      ],
      [{ id: 't1', ref: 'T1', title: 'Tender one', status: 'submitted', estMonthly: 30000, companyId: 'co-x' } as Tender],
      new Map(),
      TODAY,
      100000,
    );
    expect(f.expected).toBe(
      Math.round(10000 * c.leadChance.new) + Math.round(20000 * c.leadChance.proposal) + Math.round(30000 * c.tenderChance.submitted),
    );
    expect(f.byMonth).toEqual([{ month: '2027-01', expected: Math.round(20000 * c.leadChance.proposal) }]);
    expect(f.monthUnknown).toBe(f.expected - Math.round(20000 * c.leadChance.proposal));
    expect(f.unvalued).toBe(1);
    expect(f.target).toBe(100000);
  });

  it('slipped: a next step overdue, or a proposal with no answer after the rule days', () => {
    const f = salesForecast(
      [
        lead('late', 'researched', 1000, { nextAction: { on: '2026-10-01', what: 'Call' } }),
        lead('quiet', 'proposal', 1000, { quotationId: 'q1' }),
        lead('fresh', 'proposal', 1000, { quotationId: 'q2' }),
      ],
      [],
      new Map([
        ['q1', '2026-09-01'],
        ['q2', '2026-10-20'],
      ]),
      TODAY,
      null,
    );
    expect(f.slipped.map((s) => s.id)).toEqual(['late', 'quiet']);
  });
});

describe('sales forecast on the service', () => {
  it('a company manager sees own company; the COO sets a target; a company manager cannot', async () => {
    const now = myt(TODAY, '10:00');
    const ds = generateDataset({ today: TODAY, now });
    const svc = new PrimaService(new MemoryStore(ds), () => now);
    const cm = await svc.user('u-cm-sasa');
    const f = await svc.salesForecast(cm);
    expect(f.companies.map((c) => c.companyId)).toEqual(['co-sasa']);
    expect(f.canSetTarget).toBe(false);
    await expect(svc.setSalesTarget(cm, 'co-sasa', { year: 2026, amount: 1 })).rejects.toThrow();
    const coo = await svc.user('u-coo');
    await svc.setSalesTarget(coo, 'co-sasa', { year: 2026, amount: 250000 });
    expect((await svc.salesForecast(cm)).companies[0].target).toBe(250000);
    const open = ds.salesLeads.find((l) => l.companyId === 'co-sasa' && !l.closed);
    if (open) {
      await expect(svc.setLeadExpectedStart(cm, open.id, '2020-01')).rejects.toThrow(/later/);
      await svc.setLeadExpectedStart(cm, open.id, '2027-02');
      expect((await svc.salesForecast(cm)).companies[0].lines.find((x) => x.id === open.id)?.month).toBe('2027-02');
    }
    await expect(svc.salesForecast(await svc.user('u-guard-sasa-1'))).rejects.toThrow();
  });
});
