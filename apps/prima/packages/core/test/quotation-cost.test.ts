import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, myt, quotationCostCheck } from '../src';
import { quotationWage } from '../src/minimum-wage';

// C10 (Fauzan, 11 Nov 2026): cost checks on quotations. Synthetic data and made-up rates only.
const TODAY = '2026-11-05';
const NOW = myt(TODAY, '10:00');
const fresh = () => {
  const ds = generateDataset({ today: TODAY, now: NOW });
  return { ds, svc: new PrimaService(new MemoryStore(ds), () => NOW) };
};
const RATES = { uniform: 30, equipment: 20, hostel_foreign: 150, transport_foreign: 60 };

describe('C10: quotation cost checks', () => {
  it('adds wages, overtime, EPF, SOCSO, EIS, uniform and equipment, and hostel and transport for Nepali guards', () => {
    const c = quotationCostCheck({ guards: 4, nepaliGuards: 2, hoursPerDay: 12, ratePerGuard: 2000 }, RATES);
    expect(c.missing).toEqual([]);
    expect(c.perGuard.nepali! - c.perGuard.local).toBeLessThan(210); // hostel and transport added, lower EPF/SOCSO/EIS
    expect(c.lines.find((l) => l.label.startsWith('Hostel'))!.nepali).toBe(150);
    expect(c.below).toBe(true);
    expect(c.reasons.join(' ')).toMatch(/below the cost of one guard/);
    const ok = quotationCostCheck({ guards: 4, nepaliGuards: 2, hoursPerDay: 12, ratePerGuard: 4000 }, RATES);
    expect(ok.below).toBe(false);
    expect(ok.reasons).toEqual([]);
  });

  it('says "rate not set" for a rate not entered, never zero', () => {
    const c = quotationCostCheck({ guards: 2, nepaliGuards: 1, hoursPerDay: 8, ratePerGuard: 5000 }, { uniform: 30 });
    expect(c.monthlyCost).toBeNull();
    expect(c.missing).toEqual(['Equipment', 'Hostel, foreign (Nepali) guards', 'Transport, foreign (Nepali) guards']);
    expect(c.reasons.join(' ')).toMatch(/Rate not set/);
    expect(c.below).toBe(false);
    // Local guards only: hostel and transport are not needed.
    expect(quotationCostCheck({ guards: 2, hoursPerDay: 8, ratePerGuard: 5000 }, { uniform: 30, equipment: 20 }).missing).toEqual([]);
  });

  it('keeps the check on the quotation and shows the flag to the approver', async () => {
    const { svc } = fresh();
    await svc.setSiteCostRates(await svc.user('u-fd'), { rates: RATES, reason: 'Synthetic rate list for the test' });
    const ae = await svc.user('u-ae-arsh');
    const q = await svc.createQuotation(ae, 'co-arsh', {
      client: 'Synthetic client',
      siteName: 'Synthetic site',
      tenderId: null,
      guards: 3,
      nepaliGuards: 1,
      hoursPerDay: 12,
      ratePerGuard: 1800,
      validDays: 30,
    });
    expect(q.costCheck!.below).toBe(true);
    await svc.quotationAction(ae, q.id, 'submit');
    const board = await svc.tenderBoard(await svc.user('u-fauzan'));
    expect(board.quotationsWaiting.find((x) => x.id === q.id)!.costFlags.join(' ')).toMatch(/below the cost/);
    await expect(
      svc.createQuotation(ae, 'co-arsh', {
        client: 'X',
        siteName: 'Y',
        tenderId: null,
        guards: 2,
        nepaliGuards: 3,
        hoursPerDay: 12,
        ratePerGuard: 3000,
        validDays: 30,
      }),
    ).rejects.toThrow(/Nepali guards/);
  });

  it('needs the CEO to approve a quotation under the margin floor (build 6)', async () => {
    const { svc } = fresh();
    await svc.setSiteCostRates(await svc.user('u-fd'), { rates: RATES, reason: 'Synthetic rate list for the test' });
    const ae = await svc.user('u-ae-arsh');
    const cm = await svc.user('u-cm-arsh');
    const ceo = await svc.user('u-fauzan');
    // Priced on the wage this company pays over the contract (no sales recorded: RM1,700).
    const cost = quotationCostCheck(
      { guards: 1, nepaliGuards: 0, hoursPerDay: 12, ratePerGuard: 0 },
      RATES,
      undefined,
      quotationWage(svc.today()),
    ).perGuard.local;
    // 5% over the guards' cost: under the 10% floor.
    const thin = await svc.createQuotation(ae, 'co-arsh', {
      client: 'Synthetic thin',
      siteName: 'Synthetic site',
      tenderId: null,
      guards: 2,
      nepaliGuards: 0,
      hoursPerDay: 12,
      ratePerGuard: Math.ceil(cost / 0.95),
      validDays: 30,
    });
    await svc.quotationAction(ae, thin.id, 'submit');
    await expect(svc.quotationAction(cm, thin.id, 'approve', 'Approve this one please')).rejects.toThrow(/only the CEO approves/);
    await expect(svc.quotationAction(ceo, thin.id, 'approve', 'Too short')).rejects.toThrow(/20 characters/);
    const ok = await svc.quotationAction(ceo, thin.id, 'approve', 'Strategic client: we take a thin margin for one year');
    expect(ok.marginFloor).toMatchObject({ needsCeo: true, floorPct: 10, ceo: { by: ceo.name } });
    // 20% over the cost: the company manager approves as before (a fresh book, as quotation ids follow the clock).
    const two = fresh().svc;
    await two.setSiteCostRates(await two.user('u-fd'), { rates: RATES, reason: 'Synthetic rate list for the test' });
    const fair = await two.createQuotation(ae, 'co-arsh', {
      client: 'Synthetic fair',
      siteName: 'Synthetic site',
      tenderId: null,
      guards: 2,
      nepaliGuards: 0,
      hoursPerDay: 12,
      ratePerGuard: Math.ceil(cost / 0.8),
      validDays: 30,
    });
    await two.quotationAction(ae, fair.id, 'submit');
    expect((await two.quotationAction(cm, fair.id, 'approve', 'Margin is fine, approved')).marginFloor!.needsCeo).toBe(false);
  });
});
