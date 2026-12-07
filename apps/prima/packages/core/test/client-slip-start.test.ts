import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, myt } from '../src';

// Audit fix 2 follow-up (Fauzan, 1 Dec 2026): a billable client that starts late in the month (28 Nov) has its November
// invoice held for the signed slip, so the company manager must also get the reminder after the 10th. Synthetic data.
const TODAY = '2026-12-11';
const NOW = myt(TODAY, '09:00');
let n = 0;
const proof = () => {
  n += 1;
  return {
    kind: 'document' as const,
    name: `Invoice ${n}.pdf`,
    data: `data:application/pdf;base64,${Buffer.from(`%PDF-1.4 proof ${n}`).toString('base64')}`,
  };
};

describe('client slip: a client starting late in the month', () => {
  it('a client starting on 28 Nov is reminded after the 10th, and its November invoice waits for the slip', async () => {
    const ds = generateDataset({ today: TODAY, now: NOW });
    const acct = ds.clientAccounts.find((a) => a.companyId === 'co-sasa' && a.stage === 'active')!;
    expect(acct).toBeTruthy();
    Object.assign(acct, { startedOn: '2026-11-28', workAcks: [], slipWaivers: [], invoices: [] });
    // A client starting in December owes no November slip.
    const later = ds.clientAccounts.find((a) => a.companyId === 'co-sasa' && a.stage === 'active' && a.id !== acct.id);
    if (later) Object.assign(later, { startedOn: '2026-12-02', workAcks: [], slipWaivers: [], invoices: [] });
    const svc = new PrimaService(new MemoryStore(ds), () => NOW);
    const cm = await svc.user('u-cm-sasa');
    const slips = async () => (await svc.home(cm)).todo.filter((t) => t.tag === 'Client slip');
    expect((await slips()).filter((t) => t.title.startsWith(`${acct.name}: 2026-11`))).toHaveLength(1);
    if (later) expect((await slips()).some((t) => t.title.startsWith(`${later.name}:`))).toBe(false);
    await expect(svc.clientInvoice(cm, acct.id, '2026-11', 'email', 1500, [proof()])).rejects.toThrow(
      /signed slip for 2026-11 is not uploaded/,
    );
    // The COO lets it go with a reason: the invoice is recorded, and the slip is still owed.
    await svc.waiveClientSlip(await svc.user('u-coo'), acct.id, '2026-11', 'Client signs on their return next week');
    await svc.clientInvoice(cm, acct.id, '2026-11', 'email', 1500, [proof()]);
    expect((await slips()).filter((t) => t.title.startsWith(`${acct.name}:`))).toHaveLength(1);
  });

  it('before the 10th there is no reminder yet (the slip is due by the 10th)', async () => {
    const day = '2026-12-05';
    const ds = generateDataset({ today: day, now: myt(day, '09:00') });
    const acct = ds.clientAccounts.find((a) => a.companyId === 'co-sasa' && a.stage === 'active')!;
    Object.assign(acct, { startedOn: '2026-11-28', workAcks: [], invoices: [] });
    const svc = new PrimaService(new MemoryStore(ds), () => myt(day, '09:00'));
    expect((await svc.home(await svc.user('u-cm-sasa'))).todo.some((t) => t.tag === 'Client slip' && t.title.startsWith(acct.name))).toBe(
      false,
    );
  });
});
