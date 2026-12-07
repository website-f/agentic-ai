import { describe, expect, it } from 'vitest';
import { GOV_OPS_COMPANY_ID, MemoryStore, PrimaService, STORE_FORMS, demoPin, generateDataset, matchFormCell, myt, uomSplit } from '../src';
import type { Dataset, InvRec, StockItem, User } from '../src';

// The group's store papers in Prima (2 Dec 2026): the item request forms (PKK, PKK Nepal, KBK), the disposal form and
// SQL Account's Stock Qty Balance with Multi-UOM. Synthetic data only; no names from the real papers.
const TODAY = '2026-12-02';
const NOW = myt(TODAY, '10:00');
const G = GOV_OPS_COMPANY_ID;
const KBK_SITE = 'st-arsh-001';
const GUARD_SITE = 'st-sasa-011';
let n = 0;
const doc = () => [
  {
    kind: 'document' as const,
    name: `synthetic-${++n}.png`,
    data: `data:image/png;base64,${Buffer.from(`synthetic photo ${n} `.repeat(30)).toString('base64')}`,
  },
];
const pdfOk = (b64: string) => expect(Buffer.from(b64, 'base64').subarray(0, 5).toString()).toBe('%PDF-');
const witnesses = (ds: Dataset, not: (string | null | undefined)[]) => {
  const ps = ds.people.filter((p) => p.companyId === G && p.status === 'active' && p.pinHash && !not.includes(p.id)).slice(0, 2);
  return ps.map((p) => ({ staffNo: p.staffNo, pin: demoPin(p.staffNo) }));
};
const item = (p: Partial<StockItem>): StockItem =>
  ({ id: p.name!, companyId: G, sku: p.name!, kind: 'UNIFORM', size: null, onHand: 1, reorderAt: 0, ...p }) as StockItem;

async function setup() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const store = new MemoryStore(ds);
  const svc = new PrimaService(store, () => NOW);
  const mgr = { ...(await svc.user('u-proc-exec')), procRole: 'manager' as const };
  const add = async (v: Record<string, unknown>, onHand: number) => {
    await svc.saveRecord(mgr, 'stockItem', null, G, { reorderAt: 0, onHand: 0, size: null, ...v });
    const it = (await store.list('stockItems', { companyId: [G] })).find((i) => i.sku === v.sku)!;
    it.onHand = onHand;
    return it;
  };
  const pinned = ds.people.filter((p) => p.status === 'active' && p.pinHash && p.companyId !== G).slice(0, 2);
  pinned.forEach((src, k) => ds.people.push({ ...src, id: `p-gw-w${k}`, companyId: G, name: `Synthetic witness ${k + 1}` }));
  return {
    ds,
    store,
    svc,
    mgr: mgr as User,
    add,
    ss: svc.siteSupplies,
    inv: svc.inventory,
    om: await svc.user('u-om-klang'),
    ogm: await svc.user('u-ogm'),
    sk: await svc.user('u-proc-store1'),
    sk2: await svc.user('u-proc-store2'),
    proc: await svc.user('u-proc-exec'),
    cm: await svc.user('u-cm-inas'),
  };
}

describe('Store papers: form lists, matching and multi-UOM', () => {
  it('each paper form carries its rows, sizes and ticks', () => {
    expect(STORE_FORMS.PKK.rows.find((r) => r.key === 'pants')!.sizes).toEqual([
      '30',
      '32',
      '34',
      '36',
      '38',
      '40',
      '42',
      '44',
      '46',
      '48',
      '50',
    ]);
    expect(STORE_FORMS.PKK_NEPAL.rows.find((r) => r.key === 'beret')!.variants).toEqual(['Merah', 'Hitam']);
    expect(STORE_FORMS.KBK.rows.find((r) => r.key === 'pinegel')!.brand).toBe('EVERCLEAN');
    expect(STORE_FORMS.KBK.purposes).not.toContain('csg_tng');
    expect(STORE_FORMS.PKK.rows.length).toBe(36);
    expect(STORE_FORMS.KBK.rows.length).toBe(70);
  });

  it('a box matches exactly one store item by name, size and tick, or nothing (never a guess)', () => {
    const items = [
      item({ name: 'Seluar T Poly', size: '32' }),
      item({ name: 'Seluar T Poly', size: '34' }),
      item({ name: 'Appelet 1 Line Merah' }),
      item({ name: 'Appelet 1 Line Hitam' }),
      item({ name: 'Wisel' }),
      item({ name: 'Wisel Besar' }),
    ];
    const pants = STORE_FORMS.PKK.rows.find((r) => r.key === 'pants')!;
    expect(matchFormCell(pants, '34', null, items)!.size).toBe('34');
    expect(matchFormCell(pants, '50', null, items)).toBeNull();
    const ep = STORE_FORMS.PKK_NEPAL.rows.find((r) => r.key === 'epaulette_1')!;
    expect(matchFormCell(ep, null, 'Merah', items)!.name).toBe('Appelet 1 Line Merah');
    // Two whistles: no guess; a saved link decides.
    const wisel = STORE_FORMS.PKK.rows.find((r) => r.key === 'whistle')!;
    expect(matchFormCell(wisel, null, null, items)).toBeNull();
    expect(matchFormCell(wisel, null, null, items, { 'PKK|whistle||': 'Wisel' }, 'PKK')!.name).toBe('Wisel');
  });

  it('multi-UOM splits like SQL Account: Qty in the bigger unit, loose base units, rate, SQty', () => {
    expect(uomSplit(72, { uom: 'UNIT', multiUom: 'BULK', multiRate: 12 })).toEqual({
      qty: 6,
      uom: 'BULK',
      loose: null,
      rate: 12,
      sqty: 72,
      suom: 'UNIT',
    });
    expect(uomSplit(25, { uom: 'PCS', multiUom: 'BOX', multiRate: 12 })).toMatchObject({ qty: 2, loose: 1, sqty: 25 });
    expect(uomSplit(9693, {})).toEqual({ qty: null, uom: null, loose: null, rate: null, sqty: 9693, suom: 'UNIT' });
  });
});

describe('Store papers: item request form', () => {
  it('the form grid, the purpose tick, a Lain-lain line the store links (and remembers), and the paper printout', async () => {
    const { svc, store, add, ss, om, ogm, sk, sk2, proc } = await setup();
    const pants = await add({ sku: 'SLR-32', name: 'Seluar T Poly', kind: 'UNIFORM', size: '32' }, 20);
    const vest = await add({ sku: 'VST-1', name: 'Synthetic reflective vest', kind: 'EQUIPMENT' }, 10);
    const opt = (await ss.act(om, 'options', { siteId: GUARD_SITE })) as {
      contract: string;
      form: {
        rows: { key: string; cells: { key: string; size: string | null; item: { id: string } | null }[] }[];
        purposes: { key: string }[];
      };
    };
    expect(opt.contract).toBe('PKK');
    const cell = opt.form.rows.find((r) => r.key === 'pants')!.cells.find((c) => c.size === '32')!;
    expect(cell.item?.id).toBe(pants.id);
    expect(opt.form.rows.find((r) => r.key === 'safety_vest')!.cells[0].item).toBeNull();
    expect(opt.form.purposes.map((p) => p.key)).toContain('csg_tng');
    await expect(
      ss.act(om, 'request', {
        siteId: GUARD_SITE,
        startedByName: 'Synthetic patrol officer',
        purposeKind: 'other',
        lines: [{ stockItemId: pants.id, qty: 2 }],
      }),
    ).rejects.toThrow(/write the purpose/);
    const r = (await ss.act(om, 'request', {
      siteId: GUARD_SITE,
      startedByName: 'Synthetic patrol officer',
      purposeKind: 'new_site',
      lines: [{ stockItemId: pants.id, qty: 2, formKey: cell.key, size: '32' }],
      others: [{ text: 'Safety Vest', formKey: 'safety_vest||', qty: 3 }],
    })) as { id: string; lines: { purpose: string }[]; others: { n: number }[] };
    expect(r.lines[0].purpose).toBe('Tender / site baru');
    expect(r.others).toHaveLength(1);
    await ss.act(ogm, 'confirm', { id: r.id });
    // The stock check waits for the Lain-lain line.
    await expect(ss.act(sk, 'stockCheck', { id: r.id })).rejects.toThrow(/Link each Lain-lain/);
    await expect(ss.act(om, 'linkOther', { id: r.id, n: 1, stockItemId: vest.id })).rejects.toThrow(/store or the Procurement/);
    const linked = (await ss.act(sk, 'linkOther', { id: r.id, n: 1, stockItemId: vest.id, remember: true })) as {
      lines: { itemName: string; confirmedQty: number | null }[];
    };
    expect(linked.lines.at(-1)).toMatchObject({ itemName: 'Synthetic reflective vest', confirmedQty: 3 });
    // Remembered: the next form shows the vest in that box.
    const opt2 = (await ss.act(om, 'options', { siteId: GUARD_SITE })) as typeof opt;
    expect(opt2.form.rows.find((x) => x.key === 'safety_vest')!.cells[0].item?.id).toBe(vest.id);
    await ss.act(sk, 'stockCheck', { id: r.id });
    await ss.act(proc, 'decide', { id: r.id });
    await ss.act(sk, 'stage', { id: r.id, stage: 'prepared' });
    await ss.act(sk2, 'stage', { id: r.id, stage: 'pic' });
    await ss.act(sk, 'stage', { id: r.id, stage: 'ready' });
    const pdf = (await ss.act(om, 'formPdf', { id: r.id })) as { name: string; base64: string };
    expect(pdf.name).toMatch(/^Borang_mohon_barang_PKK-/);
    pdfOk(pdf.base64);
    // Another company's manager cannot print it.
    await expect(ss.act(await svc.user('u-cm-inas'), 'formPdf', { id: r.id })).rejects.toThrow();
    expect((await store.get('stockRequests', `ss-settings-${G}`))!.ss).toMatchObject({ formLinks: { 'PKK|safety_vest||': vest.id } });
  });

  it('KBK: a Lain-lain line the store does not keep is dropped with a reason', async () => {
    const { add, ss, om, ogm, sk } = await setup();
    const cleaner = await add({ sku: 'CLN-1', name: 'Pinegel', kind: 'CLEANING', brand: 'everclean', consumable: true }, 10);
    const r = (await ss.act(om, 'request', {
      siteId: KBK_SITE,
      startedByName: 'Synthetic supervisor',
      purposeKind: 'year_2_3',
      forNewSite: true,
      lines: [{ stockItemId: cleaner.id, qty: 2 }],
      others: [{ text: 'Synthetic special brush', qty: 1 }],
    })) as { id: string; lines: { brand: string | null }[] };
    expect(r.lines[0].brand).toBe('EVERCLEAN');
    await expect(
      ss.act(om, 'request', {
        siteId: KBK_SITE,
        startedByName: 'x',
        purposeKind: 'csg_tng',
        forNewSite: true,
        others: [{ text: 'x', qty: 1 }],
      }),
    ).rejects.toThrow(/Tick the purpose/);
    await ss.act(ogm, 'confirm', { id: r.id });
    await expect(ss.act(sk, 'linkOther', { id: r.id, n: 1, drop: true })).rejects.toThrow(/Say why/);
    await ss.act(sk, 'linkOther', { id: r.id, n: 1, drop: true, reason: 'Not kept; buy through Procurement' });
    await ss.act(sk, 'stockCheck', { id: r.id });
  });
});

describe('Store papers: disposal form', () => {
  it('category ticks, DOE e-waste licence, two witnesses and the paper printout', async () => {
    const { ds, add, inv, sk, sk2, proc, ogm } = await setup();
    const radio = await add({ sku: 'DEV-1', name: 'Synthetic radio', kind: 'DEVICE', salePrice: 300 }, 4);
    const r = (await inv.act(sk, 'disposalRequest', {
      phone: '010-0000000',
      lines: [{ itemId: radio.id, qty: 2, reason: 'not_worth_repairing', condition: 'Board burnt' }],
    })) as InvRec;
    expect(r.d).toMatchObject({ categories: ['device'], phone: '010-0000000' });
    await inv.act(proc, 'disposalReview', { id: r.id, note: 'Checked, beyond repair', lines: [{ n: 1, outcome: 'dispose' }] });
    await inv.act(ogm, 'disposalApprove', { id: r.id, ok: true, note: 'Radios to a licensed e-waste contractor' });
    await expect(
      inv.act(proc, 'disposalMethod', {
        id: r.id,
        lines: [{ n: 1, method: 'e_waste', destination: 'Synthetic e-waste yard', contractor: 'Synthetic Recycler' }],
      }),
    ).rejects.toThrow(/DOE licence/);
    await inv.act(proc, 'disposalMethod', {
      id: r.id,
      lines: [
        { n: 1, method: 'e_waste', destination: 'Synthetic e-waste yard', contractor: 'Synthetic Recycler', doeLicence: 'SYN-DOE-001' },
      ],
    });
    await expect(
      inv.act(sk2, 'disposalExecute', { id: r.id, n: 1, photos: [...doc(), ...doc()], wipeRef: 'Reset to factory, frequencies cleared' }),
    ).rejects.toThrow(/Two witnesses/);
    const ex = (await inv.act(sk2, 'disposalExecute', {
      id: r.id,
      n: 1,
      photos: [...doc(), ...doc()],
      wipeRef: 'Reset to factory, frequencies cleared',
      witnesses: witnesses(ds, [sk2.personId]),
    })) as InvRec;
    expect(ex.status).toBe('bukti');
    await inv.act(sk2, 'disposalEvidence', { id: r.id, n: 1, kind: 'certificate', ref: 'SYN-CERT-1', file: doc() });
    await inv.act(proc, 'disposalClose', { id: r.id });
    const pdf = (await inv.act(proc, 'disposalPdf', { id: r.id })) as { base64: string };
    pdfOk(pdf.base64);
  });
});

describe('Store papers: Stock Qty Balance with Multi-UOM', () => {
  it('the SQL columns, a past date worked back from the stock card, filters, PDF and Excel, and who may see it', async () => {
    const { store, svc, mgr, add, inv, sk, proc, om } = await setup();
    const light = await add(
      { sku: 'BATTON LIGHT', name: 'Batton Light', kind: 'EQUIPMENT', uom: 'unit', multiUom: 'bulk', multiRate: 12 },
      72,
    );
    await add({ sku: 'ADD LOGO', name: 'Add Logo', kind: 'UNIFORM' }, 0);
    await expect(
      svc.saveRecord(mgr, 'stockItem', null, G, { sku: 'X1', name: 'X', kind: 'EQUIPMENT', reorderAt: 0, onHand: 0, multiUom: 'BOX' }),
    ).rejects.toThrow(/rate/);
    const b = (await inv.act(proc, 'balance', {})) as {
      rows: { itemCode: string; qty: number | null; uom: string | null; rate: number | null; sqty: number; suom: string }[];
      totalItems: number;
    };
    expect(b.rows.find((r) => r.itemCode === 'BATTON LIGHT')).toMatchObject({ qty: 6, uom: 'BULK', rate: 12, sqty: 72, suom: 'UNIT' });
    // A disposal moved 12 out today: yesterday's balance still shows 72, today's 60.
    await inv.act(sk, 'disposalRequest', { lines: [{ itemId: light.id, qty: 12, reason: 'surplus', condition: 'Expired batteries' }] });
    expect(((await inv.act(proc, 'balance', { q: 'batton' })) as typeof b).rows[0]).toMatchObject({ qty: 5, sqty: 60 });
    expect(((await inv.act(proc, 'balance', { q: 'batton', asAt: '2026-12-01' })) as typeof b).rows[0]).toMatchObject({ qty: 6, sqty: 72 });
    const hidden = (await inv.act(proc, 'balance', { hideZero: true, q: 'logo' })) as typeof b;
    expect(hidden.rows).toEqual([]);
    await expect(inv.act(proc, 'balance', { asAt: '2027-01-01' })).rejects.toThrow(/after today/);
    pdfOk(((await inv.act(sk, 'balancePdf', {})) as { base64: string }).base64);
    const x = (await inv.act(proc, 'balanceXlsx', {})) as { name: string; base64: string };
    expect(x.name).toMatch(/\.xlsx$/);
    expect(Buffer.from(x.base64, 'base64').subarray(0, 2).toString()).toBe('PK');
    await expect(inv.act(om, 'balance', {})).rejects.toThrow();
    void store;
  });
});
