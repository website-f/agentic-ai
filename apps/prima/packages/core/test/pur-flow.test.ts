import { describe, expect, it } from 'vitest';
import {
  MemoryStore,
  PrimaService,
  generateDataset,
  myt,
  purApprovalTiers,
  purFlow,
  purFlowDraft,
  purStoreChoices,
  purStoreItemText,
  type ItemSku,
  type PurFlowContext,
  type PurRequest,
  type StockItem,
} from '../src';

// Fitri, 2 Dec 2026: the purchase shows its whole chain (who approves, what is next), and the New purchase "Store item"
// list is not empty for a company that keeps no store of its own. Synthetic data only.
const TODAY = '2026-12-02';
const NOW = myt(TODAY, '10:00');
let n = 0;
const doc = (what = 'Quote') => {
  n += 1;
  return { kind: 'document' as const, name: `${what} ${n}.pdf`, data: `data:application/pdf;base64,${Buffer.from(`%PDF-1.4 ${what} ${n}`).toString('base64')}` };
};

const posts: PurFlowContext['posts'] = {
  proc: [{ id: 'u-px', name: 'Exec A' }],
  inventory: [{ id: 'u-im', name: 'Inventory B' }],
  store: [{ id: 'u-sk', name: 'Store C' }],
  coo: [{ id: 'u-coo', name: 'COO D' }],
  ceo: [{ id: 'u-ceo', name: 'CEO E' }],
};
const ctx = (o: Partial<PurFlowContext> = {}): PurFlowContext => ({ today: TODAY, purchasesMax: null, posts, raiserIsOwner: false, recent: [], ...o });
const line = (item: string, qty: number, unitPrice: number) => ({ item, stockItemId: null, qty, unitPrice });
const keys = (f: ReturnType<typeof purFlow>) => f.steps.map((s) => s.key);

describe('purchase chain (purFlow)', () => {
  it('works out the approvers from the amount and the CEO limit, the same for every company and category', () => {
    // No limit set: the Inventory Manager checks, then the COO and the CEO.
    const none = purFlow(purFlowDraft('co-sasa', 'u-ae', [line('Torch', 10, 30)]), ctx());
    expect(keys(none)).toEqual(['quotes', 'inventory', 'coo', 'ceo', 'order', 'receive', 'match', 'post']);
    expect(none).toMatchObject({ ceo: 'no_limit', fixed: false, estimated: true, amount: 300, quotesNeeded: 3, onlineNeeded: 1 });
    // Within the limit: the COO approves alone.
    const small = purFlow(purFlowDraft('co-sasa', 'u-ae', [line('Torch', 10, 30)]), ctx({ purchasesMax: 5000 }));
    expect(keys(small)).toEqual(['quotes', 'inventory', 'coo', 'order', 'receive', 'match', 'post']);
    expect(small.ceo).toBe('within_limit');
    // Over the limit: the CEO too.
    const big = purFlow(purFlowDraft('co-sasa', 'u-ae', [line('Radio', 10, 800)]), ctx({ purchasesMax: 5000 }));
    expect(keys(big).slice(1, 4)).toEqual(['inventory', 'coo', 'ceo']);
    expect(big.ceo).toBe('over_limit');
    // The company (Goodwill's store or a security company) and the category do not change the chain today.
    const gw = purFlow(purFlowDraft('goodwill', 'u-ae', [line('Radio', 10, 800)]), ctx({ purchasesMax: 5000 }));
    expect(keys(gw)).toEqual(keys(big));
    // An office purchase needs 2 online prices (Part U-X14).
    expect(purFlow(purFlowDraft('pwvsb', 'u-ae', [line('Chair', 2, 300)], true), ctx()).onlineNeeded).toBe(2);
  });

  it('names who acts, says what is now and next, and never lets the raiser approve', () => {
    const f = purFlow(purFlowDraft('co-sasa', 'u-ae', [line('Torch', 10, 30)]), ctx());
    expect(f.steps.map((s) => s.state)).toEqual(['now', 'next', 'later', 'later', 'later', 'later', 'later', 'later']);
    expect(f.steps[0].names).toEqual(['Exec A']);
    expect(f.steps[1].names).toEqual(['Inventory B']);
    expect(f.steps[2].names).toEqual(['COO D']);
    // Raised by the COO: nobody else holds the post, so the step says so.
    const coo = purFlow(purFlowDraft('co-sasa', 'u-coo', [line('Torch', 10, 30)]), ctx());
    const cooStep = coo.steps.find((s) => s.key === 'coo')!;
    expect(cooStep).toMatchObject({ names: [], nobody: true });
  });

  it('leaves out the Inventory Manager check when they raised it or there is none, and the CEO when the owner raised it', () => {
    const im = purFlow(purFlowDraft('co-sasa', 'u-im', [line('Torch', 10, 30)]), ctx());
    expect(keys(im)).not.toContain('inventory');
    expect(im.noInventoryCheck).toBe('involved');
    const noIm = purFlow(purFlowDraft('co-sasa', 'u-ae', [line('Torch', 10, 30)]), ctx({ posts: { ...posts, inventory: [] } }));
    expect(noIm.noInventoryCheck).toBe('none');
    const owner = purFlow(purFlowDraft('co-sasa', 'u-ceo', [line('Radio', 10, 800)]), ctx({ purchasesMax: 5000, raiserIsOwner: true }));
    expect(keys(owner).slice(1, 3)).toEqual(['inventory', 'coo']);
    expect(owner.ceo).toBe('owner_raised');
    // The same function the server's submit uses.
    expect(purApprovalTiers({ amount: 8000, purchasesMax: 5000, split: false, urgent: false, inventoryManagerIds: ['u-im'], raisedById: 'u-ceo', submitterId: 'u-px', raiserIsOwner: true })).toEqual(['inventory', 'coo']);
    expect(purApprovalTiers({ amount: 100, purchasesMax: 5000, split: false, urgent: true, inventoryManagerIds: ['u-im'], raisedById: 'u-ae', submitterId: 'u-px', raiserIsOwner: false })).toEqual(['coo']);
  });

  it('sends a purchase split to stay under the limit to the full chain', () => {
    const earlier = {
      id: 'pr-x',
      companyId: 'co-sasa',
      ref: 'PR-SASA-0009',
      status: 'awaiting_approval',
      submitted: { by: 'Exec A', byId: 'u-px', at: myt('2026-11-28', '10:00'), note: '' },
      chosenSupplierId: 'sup-1',
      lines: [line('Torch', 100, 30)],
      total: 3000,
    } as unknown as PurRequest;
    const f = purFlow(purFlowDraft('co-sasa', 'u-ae', [line('Torch', 100, 30)]), ctx({ purchasesMax: 5000, recent: [earlier] }));
    expect(f.ceo).toBe('split');
    expect(f.split).toEqual({ refs: ['PR-SASA-0009'], together: 6000, limit: 5000 });
    expect(keys(f)).toContain('ceo');
    // Another company's purchase does not count.
    const other = purFlow(purFlowDraft('co-arsh', 'u-ae', [line('Torch', 100, 30)]), ctx({ purchasesMax: 5000, recent: [earlier] }));
    expect(other.ceo).toBe('within_limit');
  });
});

function setup() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const svc = new PrimaService(new MemoryStore(ds), () => NOW);
  return { ds, svc };
}

describe('purchase chain on the board matches the server', () => {
  it('the preview before submit is what submit fixes, and each approval moves now and next', async () => {
    const { svc } = setup();
    const proc = await svc.user('u-proc-exec');
    const im = await svc.user('u-proc-manager');
    const coo = await svc.user('u-coo');
    const ceo = await svc.user('u-fauzan');
    await svc.setApprovalLimits(ceo, { purchasesMax: 5000, comment: 'Synthetic limit' });
    const pr = await svc.raisePurRequest(proc, 'goodwill', { title: 'Synthetic uniforms', category: 'UNIFORM', lines: [line('Synthetic shirt Q', 200, 40)] });
    const row = async (u = proc) => (await svc.purBoard(u)).requests.find((r) => r.req.id === pr.id)!;
    const before = (await row()).flow;
    expect(before.steps[0]).toMatchObject({ key: 'quotes', state: 'now' });
    expect(before.steps[1]).toMatchObject({ key: 'inventory', state: 'next' });
    expect(before.steps[1].names).toContain(im.name);
    expect(before.ceo).toBe('over_limit');
    // The same walk on a Sasa purchase (its suppliers are in the synthetic data).
    const sasa = await svc.raisePurRequest(proc, 'co-sasa', { title: 'Synthetic radios', category: 'DEVICE', lines: [line('Synthetic radio Q', 10, 800)] });
    const rowS = async (u = proc) => (await svc.purBoard(u)).requests.find((r) => r.req.id === sasa.id)!;
    const sBefore = (await rowS()).flow;
    for (let k = 1; k <= 3; k++) await svc.purStep(proc, sasa.id, 'quote', { supplierId: `sup-co-sasa-${k}`, amount: 8000 + k, ref: `Q${k}`, proof: [doc()] });
    await svc.purStep(proc, sasa.id, 'online', { source: 'Shopee', ref: 'l1', amount: 8000, proof: [doc('Listing')] });
    const sub = await svc.purStep(proc, sasa.id, 'submit', { supplierId: 'sup-co-sasa-1' });
    expect(sBefore.steps.filter((s) => ['inventory', 'coo', 'ceo'].includes(s.key)).map((s) => s.key)).toEqual(sub.tiers);
    await svc.purStep(im, sasa.id, 'approve', { note: 'Checked against usage' });
    const mid = (await rowS(coo)).flow;
    expect(mid.fixed).toBe(true);
    expect(mid.steps.map((s) => [s.key, s.state])).toEqual([
      ['quotes', 'done'],
      ['inventory', 'done'],
      ['coo', 'now'],
      ['ceo', 'next'],
      ['order', 'later'],
      ['receive', 'later'],
      ['match', 'later'],
      ['post', 'later'],
    ]);
    expect(mid.steps[1].done).toMatchObject({ by: im.name, note: 'Checked against usage' });
  });

  it('a company purchase shows the same tiers submit fixes (Sasa, within and over the limit)', async () => {
    const { svc } = setup();
    const proc = await svc.user('u-proc-exec');
    const ceo = await svc.user('u-fauzan');
    await svc.setApprovalLimits(ceo, { purchasesMax: 1000, comment: 'Synthetic limit' });
    for (const [qty, expected] of [
      [10, ['inventory', 'coo']],
      [100, ['inventory', 'coo', 'ceo']],
    ] as const) {
      const pr = await svc.raisePurRequest(proc, 'co-sasa', { title: `Synthetic flow ${qty}`, category: 'GUARD_EQUIPMENT', lines: [line(`Synthetic torch ${qty}`, qty, 30)] });
      const flow = (await svc.purBoard(proc)).requests.find((r) => r.req.id === pr.id)!.flow;
      expect(flow.steps.filter((s) => ['inventory', 'coo', 'ceo'].includes(s.key)).map((s) => s.key)).toEqual(expected);
      for (let k = 1; k <= 3; k++) await svc.purStep(proc, pr.id, 'quote', { supplierId: `sup-co-sasa-${k}`, amount: qty * 30, ref: `Q${k}`, proof: [doc()] });
      await svc.purStep(proc, pr.id, 'online', { source: 'Shopee', ref: 'l', amount: qty * 30, proof: [doc('Listing')] });
      expect((await svc.purStep(proc, pr.id, 'submit', { supplierId: 'sup-co-sasa-1' })).tiers).toEqual(expected);
    }
    // The New purchase form's preview context comes with the board.
    const b = await svc.purBoard(proc);
    expect(b.flowPreview).toMatchObject({ purchasesMax: 1000, raiserIsOwner: false, meId: proc.id, today: TODAY });
    expect(b.flowPreview.posts.coo.map((p) => p.id)).toContain('u-coo');
  });
});

describe('Store item list for a New purchase (purStoreItems)', () => {
  it('a company with no store of its own still sees the Goodwill store and the item types in Items', async () => {
    const { ds, svc } = setup();
    // Sasa keeps no store of its own (as on the live system): only Goodwill has store items.
    ds.stockItems = ds.stockItems.filter((i) => i.companyId !== 'co-sasa');
    ds.itemSkus.push({ id: 'sku-syn-belt', code: 'BELT-SYN', name: 'Synthetic belt', category: 'uniform', tracking: 'BULK', uom: 'PCS', size: null, colour: null, consumable: false, components: [], supplierBarcodes: [], sqlCodes: [], createdBy: 'x', createdAt: NOW, version: 1, partyIds: ['*'], units: [{ uom: 'PCS', rate: 1, cost: '12.50', price: '15.00' }] } as ItemSku);
    ds.itemLots.push({ id: 'lot-syn-belt', skuId: 'sku-syn-belt', ownerPartyId: 'goodwill', custody: { kind: 'store', partyId: 'goodwill', ref: 'store:goodwill', label: 'Goodwill store', since: NOW }, qty: 40, version: 1, partyIds: ['goodwill'] });
    const proc = await svc.user('u-proc-exec');
    const { choices } = await svc.purStoreItems(proc, 'co-sasa');
    const gw = choices.filter((c) => c.source === 'goodwill');
    expect(gw.length).toBeGreaterThan(0);
    expect(choices.some((c) => c.source === 'own')).toBe(false);
    // Goodwill items name the item only: goods bought by Sasa are not received into Goodwill's store.
    expect(gw.every((c) => c.stockItemId === null)).toBe(true);
    expect(gw.find((c) => c.code === 'GW-UNI-001')).toMatchObject({ name: 'Uniform shirt', size: 'M', onHand: 30 });
    // A set holds no stock and is left out.
    expect(choices.some((c) => c.code === 'GW-SET-001' || c.code === 'UNIFORM-SET-L')).toBe(false);
    const belt = choices.find((c) => c.key === 'sku:sku-syn-belt')!;
    expect(belt).toMatchObject({ source: 'type', unit: 'PCS', onHand: 40, price: 12.5, priceFrom: 'old_cost' });
    expect(purStoreItemText(belt)).toBe('Synthetic belt (BELT-SYN)');
    // Raising with a Goodwill item named keeps the line unlinked (the server links only the company's own store items).
    const pr = await svc.raisePurRequest(proc, 'co-sasa', { title: 'Synthetic shirts', category: 'UNIFORM', lines: [{ item: purStoreItemText(gw[0]), stockItemId: gw[0].key.slice(4), qty: 5, unitPrice: 40 }] });
    expect(pr.lines[0].stockItemId).toBeNull();
  });

  it('the company manager sees their own store and Items, not the Goodwill store; Goodwill purchases link to Goodwill items', async () => {
    const { svc } = setup();
    const cm = await svc.user('u-cm-sasa');
    const mine = (await svc.purStoreItems(cm, 'co-sasa')).choices;
    expect(mine.some((c) => c.source === 'own' && c.stockItemId)).toBe(true);
    expect(mine.some((c) => c.source === 'goodwill')).toBe(false);
    expect(mine.some((c) => c.source === 'type')).toBe(true);
    await expect(svc.purStoreItems(cm, 'co-arsh')).rejects.toThrow();
    // The own store item's price is the last price paid when a purchase of it was received.
    const priced = mine.find((c) => c.priceFrom === 'last_paid');
    if (priced) expect(priced.priceRef).toMatch(/^PR-SASA-/);
    const proc = await svc.user('u-proc-exec');
    const gw = (await svc.purStoreItems(proc, 'goodwill')).choices.filter((c) => c.source === 'own');
    expect(gw.length).toBeGreaterThan(0);
    expect(gw.every((c) => c.stockItemId?.startsWith('stk-goodwill-'))).toBe(true);
    const pr = await svc.raisePurRequest(proc, 'goodwill', { title: 'Synthetic restock', category: 'UNIFORM', lines: [{ item: purStoreItemText(gw[0]), stockItemId: gw[0].stockItemId, qty: 5, unitPrice: 40 }] });
    expect(pr.lines[0].stockItemId).toBe(gw[0].stockItemId);
  });

  it('pure list: own store first and linked, kits and item types already linked to a store item left out, money hidden when not allowed', () => {
    const own = { id: 's1', companyId: 'co-x', sku: 'X-1', name: 'Torch', kind: 'EQUIPMENT', size: null, onHand: 3, reorderAt: 1, unitCost: 20, itemSkuId: 'sku-a' } as StockItem;
    const kit = { id: 's2', companyId: 'co-x', sku: 'X-K', name: 'Kit', kind: 'UNIFORM', size: null, onHand: 0, reorderAt: 0, kitParts: [{ stockItemId: 's1', qty: 1 }] } as StockItem;
    const gwItem = { id: 'g1', companyId: 'goodwill', sku: 'GW-1', name: 'Radio', kind: 'DEVICE', size: null, onHand: 7, reorderAt: 1, unitCost: 300 } as StockItem;
    const other = { id: 'o1', companyId: 'co-y', sku: 'Y-1', name: 'Other', kind: 'DEVICE', size: null, onHand: 1, reorderAt: 1 } as StockItem;
    const skuA = { id: 'sku-a', code: 'A', name: 'Torch type', tracking: 'SERIALIZED', uom: 'PCS', size: null } as ItemSku;
    const skuB = { id: 'sku-b', code: 'B', name: 'Boots type', tracking: 'SERIALIZED', uom: 'PAIR', size: '8', lastCost: { cost: '55.00', uom: 'PAIR', supplier: null } } as ItemSku;
    const c = purStoreChoices('co-x', { stockItems: [own, kit, gwItem, other], requests: [], skus: [skuA, skuB], lots: [], units: [], seesGoodwillMoney: false, seesTypeMoney: false });
    expect(c.map((x) => x.key)).toEqual(['stk:s1', 'stk:g1', 'sku:sku-b']);
    expect(c[0]).toMatchObject({ source: 'own', stockItemId: 's1', price: 20, priceFrom: 'unit_cost' });
    expect(c[1]).toMatchObject({ source: 'goodwill', stockItemId: null, price: null });
    expect(c[2]).toMatchObject({ unit: 'PAIR', onHand: 0, price: null });
    const m = purStoreChoices('co-x', { stockItems: [gwItem], requests: [], skus: [skuB], seesGoodwillMoney: true, seesTypeMoney: true });
    expect(m.map((x) => x.price)).toEqual([300, 55]);
  });
});
