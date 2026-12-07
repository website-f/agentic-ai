// Flow gaps 3, 4 and 6 (Fauzan, 28 Nov 2026 "All 9 gaps", batch 2): the hand-offs. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, addDays, generateDataset, myt } from '../src';
import type { Case, Quotation, StockItem, Tender } from '../src/types';

let n = 0;
const doc = (name = 'paper') => {
  n += 1;
  return {
    kind: 'document' as const,
    name: `${name} ${n}.pdf`,
    data: `data:application/pdf;base64,${Buffer.from(`%PDF-1.4 ${name} ${n}`).toString('base64')}`,
  };
};

describe('flow gap 3: a won tender or accepted quotation becomes the contract', () => {
  const TODAY = '2026-11-28';
  const NOW = myt(TODAY, '10:00');
  async function setup() {
    const ds = generateDataset({ today: TODAY, now: NOW });
    const q: Quotation = {
      id: 'qt-test-1',
      companyId: 'co-sasa',
      ref: 'QT-TEST-1',
      client: 'Gudang Ujian',
      siteName: 'Gudang A',
      tenderId: null,
      guards: 2,
      hoursPerDay: 12,
      ratePerGuard: 4000,
      monthlyTotal: 8000,
      validUntil: addDays(TODAY, 30),
      status: 'accepted',
      preparedBy: 'Synthetic',
      preparedById: 'u-synthetic',
      preparedAt: myt('2026-11-01', '10:00'),
      approvedBy: 'Synthetic',
      approvedAt: myt('2026-11-02', '10:00'),
      note: '',
      decided: { status: 'accepted', userId: 'u-synthetic', by: 'Synthetic', at: myt('2026-11-05', '10:00') },
    };
    const t = {
      ...ds.tenders.find((x) => x.companyId === 'co-sasa')!,
      id: 'td-test-1',
      ref: 'TD-TEST-1',
      status: 'won',
      estMonthly: 20000,
      outcome: { status: 'won', userId: 'u-synthetic', by: 'Synthetic', at: myt('2026-11-25', '10:00') },
    } as Tender;
    ds.quotations.push(q);
    ds.tenders.push(t);
    const store = new MemoryStore(ds);
    const svc = new PrimaService(store, () => NOW);
    const cm = await svc.user('u-cm-sasa');
    const opt = (await svc.contracts(cm)).canAdd.find((c) => c.companyId === 'co-sasa')!;
    const site = opt.sites.find((s) => s.posts.length)!;
    return { ds, store, svc, cm, site, coo: await svc.user('u-coo') };
  }
  const base = (siteId: string, ref: string, fee: number) => ({
    companyId: 'co-sasa',
    clientAccountId: null,
    clientName: 'Gudang Ujian',
    siteIds: [siteId],
    startOn: addDays('2026-11-28', 1),
    endOn: addDays('2026-11-28', 366),
    billingMethod: 'FIXED' as const,
    rate: 0,
    fixedFee: fee,
    signedRef: ref,
    proof: [doc('signed contract')],
  });

  it('lists a win with no contract after 14 days, and starting the contract from it clears the list', async () => {
    const { svc, cm, site, coo } = await setup();
    const view = await svc.contracts(coo);
    expect(view.noContract.map((w) => w.ref)).toContain('QT-TEST-1');
    // The tender was won 3 days ago: not chased yet.
    expect(view.noContract.map((w) => w.ref)).not.toContain('TD-TEST-1');
    expect((await svc.contracts(cm)).canAdd.find((c) => c.companyId === 'co-sasa')!.wins.map((w) => w.ref)).toEqual(
      expect.arrayContaining(['QT-TEST-1', 'TD-TEST-1']),
    );
    const c = await svc.addContract(cm, { ...base(site.id, 'SASA/CT/Q1', 8000), from: { kind: 'quotation', id: 'qt-test-1' } });
    expect(c.source).toMatchObject({ kind: 'quotation', ref: 'QT-TEST-1', quoted: 8000, contracted: 8000, belowQuote: false });
    expect((await svc.contracts(coo)).noContract.map((w) => w.ref)).not.toContain('QT-TEST-1');
    // One contract per win.
    await expect(
      svc.addContract(cm, { ...base(site.id, 'SASA/CT/Q2', 8000), from: { kind: 'quotation', id: 'qt-test-1' } }),
    ).rejects.toThrow(/already has a contract/);
  });

  it('a contract below the approved price needs the manager reason and the COO before go-live', async () => {
    const { svc, store, cm, site, coo } = await setup();
    await expect(svc.addContract(cm, { ...base(site.id, 'SASA/CT/T1', 18000), from: { kind: 'tender', id: 'td-test-1' } })).rejects.toThrow(
      /below the approved/,
    );
    const c = await svc.addContract(cm, {
      ...base(site.id, 'SASA/CT/T1', 18000),
      from: { kind: 'tender', id: 'td-test-1' },
      belowReason: 'Client cut two night posts at award',
    });
    expect(c.source).toMatchObject({ belowQuote: true, quoted: 20000, contracted: 18000, coo: null });
    const row = (await svc.contracts(coo)).rows.find((r) => r.contract.id === c.id)!;
    expect(row).toMatchObject({ priceWaiting: true, canConfirmPrice: true });
    // Go-live waits for the COO.
    await store.update('contracts', c.id, { state: 'ready', startOn: '2026-11-28' });
    await expect(svc.contractStep(cm, c.id, 'activate')).rejects.toThrow(/COO/);
    await expect(svc.confirmContractPrice(cm, c.id, 'ok')).rejects.toThrow();
    await expect(svc.confirmContractPrice(coo, c.id, '')).rejects.toThrow(/comment/);
    const ok = await svc.confirmContractPrice(coo, c.id, 'Agreed with the client at award');
    expect(ok.source?.coo?.byId).toBe('u-coo');
    expect((await svc.contractStep(cm, c.id, 'activate')).state).toBe('active');
  });

  it('refuses a quotation that is not accepted or of another company', async () => {
    const { svc, store, cm, site } = await setup();
    await store.update('quotations', 'qt-test-1', { status: 'sent' });
    await expect(
      svc.addContract(cm, { ...base(site.id, 'SASA/CT/X', 8000), from: { kind: 'quotation', id: 'qt-test-1' } }),
    ).rejects.toThrow(/not been accepted/);
    await store.update('quotations', 'qt-test-1', { status: 'accepted', companyId: 'co-arsh' });
    await expect(
      svc.addContract(cm, { ...base(site.id, 'SASA/CT/X', 8000), from: { kind: 'quotation', id: 'qt-test-1' } }),
    ).rejects.toThrow(/this company/);
  });
});

describe('flow gap 4: incident to insurance to recovery', () => {
  const TODAY = '2026-10-26';
  const NOW = myt(TODAY, '10:30');
  async function setup() {
    const ds = generateDataset({ today: TODAY, now: NOW });
    const k: Case = {
      ...ds.cases.find((c) => c.companyId === 'co-sasa')!,
      id: 'case-test-1',
      ref: 'CS-TEST-1',
      type: 'INCIDENT',
      severity: 'P1',
      title: 'Break-in at the client store (synthetic)',
      openedAt: myt('2026-10-20', '22:00'),
      insurance: null,
      clientClaim: null,
    };
    ds.cases.push(k);
    const store = new MemoryStore(ds);
    const svc = new PrimaService(store, () => NOW);
    const pol = ds.insurancePolicies.find((p) => p.companyId === 'co-sasa' && p.kind === 'PUBLIC_LIABILITY')!;
    return {
      ds,
      store,
      svc,
      k,
      pol,
      desk: await svc.user('u-bm-sasa-1'),
      cm: await svc.user('u-cm-sasa'),
      fd: await svc.user(ds.users.find((u) => u.leadership === 'finance_director')!.id),
    };
  }

  it('a serious case shows with the notice countdown until the claim is opened from it', async () => {
    const { svc, desk, k, pol, store } = await setup();
    const before = await svc.insurance(desk);
    expect(before.casesToCheck.find((r) => r.caseId === k.id)).toMatchObject({ noticeLeft: 24, can: true });
    await expect(svc.caseInsurance(desk, k.id, { action: 'claim', policyId: pol.id, amountClaimed: 0 })).rejects.toThrow(/amount/);
    const { claim } = await svc.caseInsurance(desk, k.id, { action: 'claim', policyId: pol.id, amountClaimed: 5000 });
    expect(claim).toMatchObject({
      caseId: k.id,
      status: 'to_notify',
      incidentOn: '2026-10-20',
      docs: [expect.objectContaining({ ref: 'CS-TEST-1' })],
    });
    expect((await store.get('cases', k.id))!.insurance).toMatchObject({ decision: 'claim', claimId: claim!.id });
    const after = await svc.insurance(desk);
    expect(after.casesToCheck.some((r) => r.caseId === k.id)).toBe(false);
    expect(after.claims.find((r) => r.claim.id === claim!.id)?.caseId).toBe(k.id);
    await expect(svc.caseInsurance(desk, k.id, { action: 'no_claim', note: 'Changed my mind' })).rejects.toThrow(/already/);
  });

  it('no claim needs a reason; a guard cannot open a claim', async () => {
    const { svc, desk, k, ds } = await setup();
    const guard = await svc.user(ds.users.find((u) => u.role === 'guard')!.id);
    await expect(svc.caseInsurance(guard, k.id, { action: 'no_claim', note: 'Nothing lost here' })).rejects.toThrow();
    await expect(svc.caseInsurance(desk, k.id, { action: 'no_claim', note: '' })).rejects.toThrow(/why/);
    expect(
      (await svc.caseInsurance(desk, k.id, { action: 'no_claim', note: 'Nothing was lost; the door was only forced' })).case.insurance
        ?.decision,
    ).toBe('no_claim');
  });

  it('client loss claim: recorded, agreed by the manager, paid by Finance, recovered from the guard only with consent', async () => {
    const { svc, desk, cm, fd, k } = await setup();
    await expect(
      svc.caseClientClaim(desk, k.id, 'record', { amount: 1200, clientRef: 'CL-1', what: 'Two laptops taken from the store' }),
    ).rejects.toThrow(/letter/);
    await svc.caseClientClaim(desk, k.id, 'record', {
      amount: 1200,
      clientRef: 'CL-1',
      what: 'Two laptops taken from the store',
      proof: [doc('client letter')],
    });
    await expect(svc.caseClientClaim(desk, k.id, 'agree', { note: 'ok' })).rejects.toThrow();
    await expect(svc.caseClientClaim(cm, k.id, 'agree', { amount: 2000, note: 'Checked CCTV' })).rejects.toThrow(/more than/);
    await svc.caseClientClaim(cm, k.id, 'agree', { amount: 1000, note: 'Checked CCTV; one laptop was already broken' });
    await expect(svc.caseClientClaim(fd, k.id, 'recover', { from: 'none', note: 'Too small to chase' })).rejects.toThrow();
    await expect(svc.caseClientClaim(fd, k.id, 'settle', { how: 'credit_note', ref: 'CN-1', on: '2026-10-27' })).rejects.toThrow(/date/);
    const v = await svc.insurance(fd);
    expect(v.clientClaims.find((r) => r.caseId === k.id)?.can.settle).toBe(true);
    await svc.caseClientClaim(fd, k.id, 'settle', { how: 'credit_note', ref: 'CN-1', on: TODAY });
    await expect(svc.caseClientClaim(cm, k.id, 'recover', { from: 'insurer', note: 'Claim it' })).rejects.toThrow(/insurance claim/);
    await expect(
      svc.caseClientClaim(cm, k.id, 'recover', { from: 'guard', amount: 300, ref: 'G-001', note: 'Agreed to repay' }),
    ).rejects.toThrow(/consent/);
    const done = await svc.caseClientClaim(cm, k.id, 'recover', {
      from: 'guard',
      amount: 300,
      ref: 'G-001',
      note: 'Agreed to repay in three months',
      proof: [doc('signed consent')],
    });
    expect(done.clientClaim).toMatchObject({ status: 'closed', recovery: { from: 'guard', amount: 300 } });
    expect(done.clientClaim!.recovery!.consentDocIds).toHaveLength(1);
  });

  it('client loss claim: the guard is picked from those on duty and the recovery lands on their charges for HR (3 Dec 2026)', async () => {
    const { svc, store, desk, cm, fd, k, ds } = await setup();
    const guard = ds.people.find((p) => p.companyId === k.companyId && p.role === 'guard' && p.status !== 'left')!;
    if (k.siteId)
      await store.insert('shifts', {
        ...ds.shifts[0],
        id: 'sh-claim-1',
        siteId: k.siteId,
        companyId: k.companyId,
        personId: guard.id,
        date: '2026-10-19',
      });
    await svc.caseClientClaim(desk, k.id, 'record', {
      amount: 1200,
      clientRef: 'CL-2',
      what: 'Two laptops taken from the store',
      proof: [doc('client letter')],
    });
    await svc.caseClientClaim(cm, k.id, 'agree', { amount: 1000, note: 'Checked CCTV; one laptop was already broken' });
    await svc.caseClientClaim(fd, k.id, 'settle', { how: 'credit_note', ref: 'CN-2', on: TODAY });
    if (k.siteId)
      expect((await svc.insurance(cm)).clientClaims.find((r) => r.caseId === k.id)!.guards.map((g) => g.id)).toContain(guard.id);
    const other = ds.people.find((p) => p.companyId !== k.companyId && p.role === 'guard')!;
    await expect(
      svc.caseClientClaim(cm, k.id, 'recover', {
        from: 'guard',
        amount: 300,
        personId: other.id,
        note: 'Agreed',
        proof: [doc('signed consent')],
      }),
    ).rejects.toThrow(/guard of this company/);
    const done = await svc.caseClientClaim(cm, k.id, 'recover', {
      from: 'guard',
      amount: 300,
      personId: guard.id,
      note: 'Agreed to repay in three months',
      proof: [doc('signed consent')],
    });
    const rec = done.clientClaim!.recovery!;
    expect(rec).toMatchObject({ personId: guard.id, ref: `${guard.name} (${guard.staffNo})`, chargeId: expect.any(String) });
    const charge = await store.get('inventoryRecs', rec.chargeId!);
    expect(charge).toMatchObject({
      kind: 'charge',
      status: 'due',
      d: expect.objectContaining({ personId: guard.id, amount: 300, sourceKind: 'client_claim', hr: null }),
    });
  });
});

describe('flow gap 6: goods returned to the supplier hold the payment', () => {
  const TODAY = '2026-11-23';
  const NOW = myt(TODAY, '10:00');
  const ITEM = 'stk-co-sasa-test-torch';
  async function received() {
    const ds = generateDataset({ today: TODAY, now: NOW });
    ds.stockItems.push({
      id: ITEM,
      companyId: 'co-sasa',
      sku: 'T-001',
      name: 'Torch',
      kind: 'GUARD_EQUIPMENT',
      size: null,
      onHand: 2,
      reorderAt: 5,
      maxAt: 20,
    } as StockItem);
    const svc = new PrimaService(new MemoryStore(ds), () => NOW);
    const proc = await svc.user('u-proc-exec');
    const pr = await svc.raisePurRequest(proc, 'co-sasa', {
      title: 'Synthetic torches',
      category: 'GUARD_EQUIPMENT',
      lines: [{ item: 'Torch', stockItemId: ITEM, qty: 10, unitPrice: 30 }],
    });
    for (const [k, amount] of [
      [1, 310],
      [2, 300],
      [3, 320],
    ] as const)
      await svc.purStep(proc, pr.id, 'quote', { supplierId: `sup-co-sasa-${k}`, amount, ref: `Q${k}`, proof: [doc()] });
    await svc.purStep(proc, pr.id, 'online', { source: 'Marketplace', ref: 'listing', amount: 300, proof: [doc()] });
    await svc.purStep(proc, pr.id, 'submit', { supplierId: 'sup-co-sasa-2' });
    await svc.purStep(await svc.user('u-proc-manager'), pr.id, 'approve', { note: 'Stock need checked' });
    await svc.purStep(await svc.user('u-coo'), pr.id, 'approve', { note: 'Checked' });
    await svc.purStep(await svc.user('u-fauzan'), pr.id, 'approve', { note: 'Approved' });
    await svc.purStep(proc, pr.id, 'order', { ref: 'PO-1', expectedOn: '2026-11-30' });
    const storeUser = await svc.user('u-proc-store1');
    await svc.purStep(storeUser, pr.id, 'receive', {
      qty: [10],
      ref: 'DO-1',
      proof: [doc('DO')],
      condition: [{ damaged: 2, wrong: 0, note: 'cracked lens' }],
    });
    return { svc, proc, pr, storeUser, fd: await svc.user('u-fd') };
  }

  it('a return is opened for the damaged pieces only, holds posting, and the replacement goes into stock', async () => {
    const { svc, pr, storeUser, fd } = await received();
    expect((await svc.purBoard(storeUser)).requests.find((r) => r.req.id === pr.id)).toMatchObject({ canReturn: true, toReturn: [2] });
    await expect(
      svc.purStep(storeUser, pr.id, 'return_open', { qty: [3], ref: 'RMA-1', note: 'Cracked lens, supplier will replace' }),
    ).rejects.toThrow(/damaged or wrong/);
    await expect(svc.purStep(storeUser, pr.id, 'return_open', { qty: [2], note: 'Cracked lens, supplier will replace' })).rejects.toThrow(
      /return reference/,
    );
    const r = await svc.purStep(storeUser, pr.id, 'return_open', { qty: [2], ref: 'RMA-1', note: 'Cracked lens, supplier will replace' });
    const ret = r.returns![0];
    expect(ret.status).toBe('open');
    const inv = await svc.purStep(fd, pr.id, 'invoice', { number: 'INV-1', amount: 300, eInvoiceUuid: 'UUID-TEST' });
    expect(inv.match?.ok).toBe(false);
    await expect(svc.purStep(fd, pr.id, 'post', { sqlRef: 'PI-1' })).rejects.toThrow(/still with the supplier/);
    expect((await svc.purBoard(storeUser)).requests.find((x) => x.req.id === pr.id)?.waiting).toMatch(/replace or credit/);
    await expect(svc.purStep(fd, pr.id, 'return_replaced', { returnId: ret.id, ref: 'DO-2' })).rejects.toThrow();
    const before = (await svc.store.get('stockItems', ITEM))!.onHand;
    const rep = await svc.purStep(storeUser, pr.id, 'return_replaced', { returnId: ret.id, ref: 'DO-2' });
    expect(rep.returns![0]).toMatchObject({ status: 'replaced', replaced: expect.objectContaining({ qty: [2], doNo: 'DO-2' }) });
    expect((await svc.store.get('stockItems', ITEM))!.onHand).toBe(before + 2);
    expect(rep.match).toBeNull();
    const again = await svc.purStep(fd, pr.id, 'invoice', { number: 'INV-1', amount: 300, eInvoiceUuid: 'UUID-TEST' });
    expect(again.match).toMatchObject({ ok: true });
    expect((await svc.purStep(fd, pr.id, 'post', { sqlRef: 'PI-1' })).status).toBe('posted');
  });

  it('a credit note closes the return and the invoice is matched against the order less the credit', async () => {
    const { svc, pr, storeUser, fd } = await received();
    const r = await svc.purStep(storeUser, pr.id, 'return_open', { qty: [2], ref: 'RMA-2', note: 'Cracked lens, supplier will credit' });
    await expect(
      svc.purStep(storeUser, pr.id, 'return_credited', { returnId: r.returns![0].id, number: 'CN-1', amount: 60 }),
    ).rejects.toThrow();
    await svc.purStep(fd, pr.id, 'return_credited', { returnId: r.returns![0].id, number: 'CN-1', amount: 60 });
    expect((await svc.purStep(fd, pr.id, 'invoice', { number: 'INV-1', amount: 240, eInvoiceUuid: 'UUID-TEST' })).match?.ok).toBe(true);
    await expect(svc.purStep(fd, pr.id, 'return_credited', { returnId: r.returns![0].id, number: 'CN-2', amount: 60 })).rejects.toThrow(
      /closed/,
    );
  });
});
