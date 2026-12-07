// Flow gap 5 (Fauzan, 28 Nov 2026 "All 9 gaps"): send back, withdraw and cancel on everyday requests. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, myt } from '../src';

const TODAY = '2026-11-03';
const NOW = myt(TODAY, '10:30');
const pdf = (name: string) => [
  { kind: 'document', name: `${name}.pdf`, data: `data:application/pdf;base64,${Buffer.from('%PDF-1.4 ' + name).toString('base64')}` },
];

function fresh() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const store = new MemoryStore(ds);
  const svc = new PrimaService(store, () => NOW);
  const as = (id: string) => svc.user(id);
  return { ds, store, svc, as };
}

describe('flow gap 5: staff claims can be sent back or withdrawn', () => {
  it('HR sends a claim back to fix; the receipt returns to the wallet and the same receipt can be claimed again', async () => {
    const { svc, store, as } = fresh();
    const staff = await as('u-ae-sasa');
    const c = await svc.submitStaffClaim(
      staff,
      { kind: 'MEDICAL', date: '2026-11-02', amount: 80, note: 'Clinic visit (synthetic)' } as never,
      pdf('receipt-a') as never,
    );
    // Not the claimant, and not someone who does not decide it now.
    await expect(svc.changeStaffClaim(staff, c.id, 'return', 'Fix it')).rejects.toThrow();
    await expect(svc.changeStaffClaim(await as('u-coo'), c.id, 'return', 'Fix it')).rejects.toThrow();
    const hr = await as('u-pwvsb-hr');
    const listed = (await svc.staffClaims(hr)).queue.find((r) => r.claim.id === c.id);
    expect(listed?.canReturn).toBe(true);
    const back = await svc.changeStaffClaim(hr, c.id, 'return', 'The amount differs from the receipt');
    expect(back).toMatchObject({ status: 'returned', changed: expect.objectContaining({ note: 'The amount differs from the receipt' }) });
    const doc = await store.get('evidenceDocs', c.receiptIds[0]);
    expect(doc).toMatchObject({ staffClaimId: null, walletOf: c.personId, wallet: expect.objectContaining({ claimId: null }) });
    // The same date and amount are no longer "already claimed", and the receipt is used from the wallet.
    const again = await svc.submitStaffClaim(
      staff,
      { kind: 'MEDICAL', date: '2026-11-02', amount: 80, note: 'Corrected', walletIds: [doc!.id] } as never,
      [] as never,
    );
    expect(again.status).toBe('submitted');
    await expect(svc.changeStaffClaim(hr, c.id, 'return', 'Again')).rejects.toThrow('not yet approved');
  });

  it('the staff member withdraws their own claim before it is approved; others cannot', async () => {
    const { svc, as } = fresh();
    const staff = await as('u-ae-sasa');
    const c = await svc.submitStaffClaim(
      staff,
      { kind: 'MEDICAL', date: '2026-11-01', amount: 60, note: 'Clinic visit (synthetic)' } as never,
      pdf('receipt-b') as never,
    );
    await expect(svc.changeStaffClaim(await as('u-cm-sasa'), c.id, 'withdraw', 'Not mine')).rejects.toThrow();
    expect((await svc.changeStaffClaim(staff, c.id, 'withdraw', 'Claimed by mistake')).status).toBe('withdrawn');
    await expect(svc.hrDecideClaim(await as('u-pwvsb-hr'), c.id, true, 'Checked')).rejects.toThrow();
  });
});

describe('flow gap 5: purchases can be cancelled before the goods arrive', () => {
  it('the person who asked cancels with a reason; a colleague with no role cannot; a cancelled request takes no more steps', async () => {
    const { svc, ds, as } = fresh();
    const pr = await svc.raisePurRequest(await as('u-ae-sasa'), 'co-sasa', {
      title: 'Torchlights (synthetic)',
      category: 'OTHER',
      lines: [{ item: 'LED torchlight', stockItemId: null, qty: 10, unitPrice: 40 }],
    } as never);
    await expect(svc.purStep(await as('u-pwvsb-hr'), pr.id, 'cancel', { note: 'No longer needed' })).rejects.toThrow();
    await expect(svc.purStep(await as('u-ae-sasa'), pr.id, 'cancel', { note: 'no' })).rejects.toThrow('reason');
    const r = await svc.purStep(await as('u-ae-sasa'), pr.id, 'cancel', { note: 'Client supplied their own torches' });
    expect(r).toMatchObject({ status: 'cancelled' });
    expect(ds.purRequests.find((x) => x.id === pr.id)!.cancelled?.note).toBe('Client supplied their own torches');
    const sup = ds.purSuppliers.find((s) => s.companyId === 'co-sasa')!;
    await expect(
      svc.purStep(await as('u-proc-exec'), pr.id, 'quote', { supplierId: sup.id, amount: 400, ref: 'Q-1', proof: pdf('q-c') } as never),
    ).rejects.toThrow();
    await expect(svc.purStep(await as('u-ae-sasa'), pr.id, 'cancel', { note: 'Again please' })).rejects.toThrow();
  });
});

describe('flow gap 5: access and flexible hours requests can be withdrawn', () => {
  it('IT withdraws an access request the CEO has not decided; the CEO can no longer decide it', async () => {
    const { svc, as } = fresh();
    const lead = await as('u-it-lead');
    const r = await svc.askItAccess(lead, {
      accountId: 'itac-5',
      action: 'grant',
      userId: 'u-it-ex1',
      level: 'operator',
      reason: 'Backup for website deployments',
    });
    await expect(svc.withdrawItAccess(await as('u-it-ex2'), r.id, 'Not needed')).rejects.toThrow();
    expect((await svc.withdrawItAccess(lead, r.id, 'Not needed after all')).status).toBe('withdrawn');
    await expect(svc.decideItAccess(await as('u-fauzan'), r.id, true, 'ok')).rejects.toThrow('already decided');
    // A new request for the same person is allowed again.
    await expect(
      svc.askItAccess(lead, { accountId: 'itac-5', action: 'grant', userId: 'u-it-ex1', level: 'operator', reason: 'Needed again' }),
    ).resolves.toBeTruthy();
  });

  it('staff withdraw their own flexible hours request, then may ask again', async () => {
    const { svc, as } = fresh();
    const ex = await as('u-it-ex3');
    const r = await svc.requestFlex(ex, {
      kind: 'hours',
      detail: '8.00 to 5.00 instead of 8.30 to 5.30',
      reason: 'School run',
      from: '2026-11-02',
      to: null,
    });
    await expect(svc.withdrawFlex(await as('u-pwvsb-hr'), r.id, 'Not yours')).rejects.toThrow();
    expect((await svc.withdrawFlex(ex, r.id, 'School run ended')).status).toBe('withdrawn');
    await expect(
      svc.requestFlex(ex, {
        kind: 'hours',
        detail: '7.30 to 4.30 instead of 8.30 to 5.30',
        reason: 'New school times',
        from: '2026-11-09',
        to: null,
      }),
    ).resolves.toBeTruthy();
  });
});
