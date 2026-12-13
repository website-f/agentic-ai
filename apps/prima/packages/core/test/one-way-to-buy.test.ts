// Audit fix batch 3 (Fauzan, 1 Dec 2026, decision card "All five in order"): office supplies are bought through
// Procurement, and the two uniform doors share one 12-month allowance. Synthetic data only, in memory.
import { describe, expect, it } from 'vitest';
import { AccessDenied, GOV_OPS_COMPANY_ID, MemoryStore, PrimaService, generateDataset, myt } from '../src';

const TODAY = '2026-11-11';
const NOW = myt(TODAY, '10:00');
let n = 0;
const doc = () => ({
  kind: 'document' as const,
  name: `Quote ${++n}.pdf`,
  data: `data:application/pdf;base64,${Buffer.from(`%PDF-1.4 quote ${n}`).toString('base64')}`,
});

describe('Office supplies go to Procurement (audit fix B1)', () => {
  it('an executive sends office supplies to the company head, who agrees before Procurement buys it (fix F1, 12 Dec 2026)', async () => {
    const ds = generateDataset({ today: TODAY, now: NOW });
    const store = new MemoryStore(ds);
    const svc = new PrimaService(store, () => NOW);
    const ae = await svc.user('u-ae-arsh');
    const cm = await svc.user('u-cm-arsh');
    const r = await svc.saveExpense(
      ae,
      {
        kind: 'OFFICE',
        companyId: 'co-arsh',
        period: '2026-11',
        category: 'SUPPLIES',
        notAsset: true,
        lines: [
          { item: 'A4 paper (10 reams)', amount: 120 },
          { item: 'Toner', amount: 310 },
        ],
      },
      [doc()],
    );
    await expect(svc.expenseToProcurement(cm, r.id)).rejects.toBeInstanceOf(AccessDenied);
    // The executive's press sends it to the company head; no purchase yet.
    expect(await svc.expenseToProcurement(ae, r.id)).toMatchObject({ ref: null, headCheck: true });
    expect((await store.get('expenseRequests', r.id))!).toMatchObject({ status: 'head_check', toProcurement: true });
    expect((await store.list('purRequests', { companyId: ['co-arsh'] })).filter((p) => p.forOffice)).toHaveLength(0);
    // The preparer cannot agree to their own request; the head must give a reason.
    await expect(svc.decideExpense(ae, r.id, 'approve', 'ok')).rejects.toThrow();
    await expect(svc.decideExpense(cm, r.id, 'approve', '')).rejects.toThrow(/reason/);
    await svc.decideExpense(cm, r.id, 'approve', 'Needed for the office this month');
    const pr = (await store.list('purRequests', { companyId: ['co-arsh'] })).find((p) => p.forOffice)!;
    expect(pr).toMatchObject({ companyId: 'co-arsh', forOffice: true, status: 'quoting', total: 430, raisedById: ae.id });
    expect(pr.lines.map((l) => [l.item, l.qty, l.unitPrice])).toEqual([
      ['A4 paper (10 reams)', 1, 120],
      ['Toner', 1, 310],
    ]);
    const after = (await store.get('expenseRequests', r.id))!;
    expect(after.status).toBe('withdrawn');
    expect(after.headCheck).toMatchObject({ userId: cm.id, note: 'Needed for the office this month' });
    expect(after.withdrawn?.reason).toBe(`Moved to Procurement as ${pr.ref}, agreed by ${cm.name}`);
    await expect(svc.expenseToProcurement(ae, r.id)).rejects.toThrow(/before it is sent/);
  });

  it("the company head may send the executive's supplies back instead; a head who prepared it moves it straight away", async () => {
    const ds = generateDataset({ today: TODAY, now: NOW });
    const store = new MemoryStore(ds);
    const svc = new PrimaService(store, () => NOW);
    const ae = await svc.user('u-ae-arsh');
    const cm = await svc.user('u-cm-arsh');
    const input = {
      kind: 'OFFICE' as const,
      companyId: 'co-arsh',
      period: '2026-11',
      category: 'SUPPLIES' as const,
      notAsset: true,
      lines: [{ item: 'Pens', amount: 30 }],
    };
    const r = await svc.saveExpense(ae, input, [doc()]);
    await svc.expenseToProcurement(ae, r.id);
    await svc.decideExpense(cm, r.id, 'return', 'We still have pens');
    expect((await store.get('expenseRequests', r.id))!).toMatchObject({ status: 'returned', toProcurement: false });
    const own = await svc.saveExpense(cm, input, [doc()]);
    const pr = await svc.expenseToProcurement(cm, own.id);
    expect(pr).toMatchObject({ forOffice: true, raisedById: cm.id });
    expect((await store.get('expenseRequests', own.id))!.withdrawn?.reason).toBe(`Moved to Procurement as ${pr.ref}`);
  });

  it('utilities and rent stay office requests; supplies can only be bought through Procurement', async () => {
    const ds = generateDataset({ today: TODAY, now: NOW });
    const svc = new PrimaService(new MemoryStore(ds), () => NOW);
    const cm = await svc.user('u-cm-arsh');
    const util = await svc.saveExpense(
      cm,
      { kind: 'OFFICE', companyId: 'co-arsh', period: '2026-11', category: 'UTILITIES', lines: [{ item: 'Electricity', amount: 400 }] },
      [doc()],
    );
    await expect(svc.expenseToProcurement(cm, util.id)).rejects.toThrow(/utilities and rent stay/);
    const sup = await svc.saveExpense(
      cm,
      {
        kind: 'OFFICE',
        companyId: 'co-arsh',
        period: '2026-11',
        category: 'SUPPLIES',
        notAsset: true,
        lines: [{ item: 'Pens', amount: 30 }],
      },
      [doc()],
    );
    // Office supplies cannot go the office request way at all: one way to buy (recheck, 3 Dec 2026).
    await expect(svc.submitExpense(cm, sup.id)).rejects.toThrow(/bought through Procurement/);
  });
});

describe('One uniform allowance across both doors (audit fix B4)', () => {
  it('pieces waiting on an open site supplies request count toward the OM uniform request', async () => {
    const ds = generateDataset({ today: TODAY, now: NOW });
    const store = new MemoryStore(ds);
    const svc = new PrimaService(store, () => NOW);
    const mgr = { ...(await svc.user('u-proc-exec')), procRole: 'manager' as const };
    await svc.saveRecord(mgr, 'stockItem', null, GOV_OPS_COMPANY_ID, {
      sku: 'UNI-M',
      name: 'Synthetic shirt',
      kind: 'UNIFORM',
      size: 'M',
      reorderAt: 1,
      onHand: 20,
      charge: 'sale',
      salePrice: 40,
    });
    const shirt = (await store.list('stockItems', { companyId: [GOV_OPS_COMPANY_ID] })).find((i) => i.name === 'Synthetic shirt')!;
    const guard = ds.people.find((p) => p.companyId === 'co-arsh' && p.status === 'active' && p.role === 'guard')!;
    const om = await svc.user('u-om-klang');
    // Two shirts for this guard already wait on an open site supplies request (synthetic row).
    await store.insert('stockRequests', {
      id: 'ss-test-1',
      companyId: GOV_OPS_COMPANY_ID,
      kind: 'site_supplies',
      status: 'open',
      requestedAt: NOW,
      requestedBy: 'x',
      requestedById: 'x',
      ss: {
        status: 'kelulusan',
        siteId: 'x',
        ref: 'SS-1',
        lines: [{ n: 1, stockItemId: shirt.id, personId: guard.id, qty: 2, issued: null }],
      },
    } as never);
    await expect(svc.requestUniform(om, { staffNo: guard.staffNo, stockItemId: shirt.id, qty: 2, reason: 'Worn out' })).rejects.toThrow(
      /would have 4 pieces/,
    );
    const ok = await svc.requestUniform(om, { staffNo: guard.staffNo, stockItemId: shirt.id, qty: 1, reason: 'Worn out' });
    expect(ok.status).toBe('open');
  });
});
