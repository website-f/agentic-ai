import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, myt, splitByGuards } from '../src';

// Synthetic data only. Rule OPS-SHARED-PAY (Fauzan, 25 Oct 2026), built in the workflow recheck (M7, 2 Dec 2026).
const TODAY = '2026-11-18';

describe('shared patrol officer pay', () => {
  it('splits by guards, rounds to the sen and the shares add up (the rule example)', () => {
    const s = splitByGuards(4000, [{ guards: 40 }, { guards: 20 }]);
    expect(s.map((x) => x.amount)).toEqual([2666.67, 1333.33]);
    expect(splitByGuards(1000, [{ guards: 0 }, { guards: 0 }, { guards: 0 }]).reduce((n, x) => n + x.amount!, 0)).toBeCloseTo(1000, 2);
    expect(splitByGuards(null, [{ guards: 1 }])[0].amount).toBeNull();
  });

  it('shows each company its share of a shared officer for the month, amounts only to pay roles', async () => {
    const ds = generateDataset({ today: TODAY, now: myt(TODAY, '09:00') });
    const svc = new PrimaService(new MemoryStore(ds), () => myt(TODAY, '09:00'));
    const fd = await svc.user('u-fd');
    const r = await svc.sharedOfficerPay(fd, {});
    expect(r.period).toBe('2026-11');
    expect(r.officers.length).toBeGreaterThan(0);
    const o = r.officers[0];
    expect(o.shares.length).toBeGreaterThan(1);
    expect(o.salary).not.toBeNull();
    expect(o.shares.reduce((n, x) => n + (x.amount ?? 0), 0)).toBeCloseTo(o.salary!, 2);
    expect(o.shares.filter((x) => !x.owesHome).length).toBe(1);
    const om = await svc.user('u-om-klang');
    const seen = await svc.sharedOfficerPay(om, {}).catch(() => null);
    if (seen) for (const x of seen.officers.flatMap((y) => y.shares)) expect(x.amount).toBeNull();
    await expect(svc.sharedOfficerPay(await svc.user('u-it-ex1'), {})).rejects.toThrow(/Not allowed/);
    // A company manager sees only its own company's share in RM, never the officer's whole pay.
    const cm = await svc.user('u-cm-sasa');
    const cmView = await svc.sharedOfficerPay(cm, {});
    for (const o of cmView.officers) {
      expect(o.salary).toBeNull();
      for (const x of o.shares) if (!cm.companyIds.includes(x.companyId)) expect(x.amount).toBeNull();
    }
    await expect(svc.sharedOfficerPay(fd, { period: '2026-13' })).rejects.toThrow(/month/);
  });

  it('Finance records each owed share as the recharge from the split, once, and the Home line drops it (item 11)', async () => {
    const day = '2026-11-05';
    const ds = generateDataset({ today: day, now: myt(day, '09:00') });
    const svc = new PrimaService(new MemoryStore(ds), () => myt(day, '09:00'));
    const fd = await svc.user('u-fd');
    const r = await svc.sharedOfficerPay(fd, {});
    expect(r.period).toBe('2026-10');
    expect(r.canRecord).toBe(true);
    const o = r.officers.find((x) => x.shares.some((y) => y.owesHome && (y.amount ?? 0) > 0));
    expect(o).toBeTruthy();
    if (!o) return;
    const share = o.shares.find((y) => y.owesHome && (y.amount ?? 0) > 0)!;
    const home = o.shares.find((y) => !y.owesHome)!;
    await expect(
      svc.recordSharedOfficerRecharge(fd, { period: r.period, officerId: o.userId, companyId: home.companyId, sqlRef: 'DN-1' }),
    ).rejects.toThrow(/home company/);
    await expect(
      svc.recordSharedOfficerRecharge(fd, { period: r.period, officerId: o.userId, companyId: share.companyId, sqlRef: '' }),
    ).rejects.toThrow(/debit note/);
    await expect(
      svc.recordSharedOfficerRecharge(fd, { period: '2026-11', officerId: o.userId, companyId: share.companyId, sqlRef: 'DN-1' }),
    ).rejects.toThrow(/finished month/);
    await expect(
      svc.recordSharedOfficerRecharge(await svc.user('u-cm-sasa'), {
        period: r.period,
        officerId: o.userId,
        companyId: share.companyId,
        sqlRef: 'DN-1',
      }),
    ).rejects.toThrow(/Not allowed/);
    const e = await svc.recordSharedOfficerRecharge(fd, {
      period: r.period,
      officerId: o.userId,
      companyId: share.companyId,
      sqlRef: 'DN-2026-10-01',
    });
    expect(e.amount).toBe(share.amount);
    expect(e.toCompanyId).toBe(o.homeCompanyId);
    await expect(
      svc.recordSharedOfficerRecharge(fd, { period: r.period, officerId: o.userId, companyId: share.companyId, sqlRef: 'DN-again' }),
    ).rejects.toThrow(/Already recorded/);
    const after = await svc.sharedOfficerPay(fd, {});
    const again = after.officers.find((x) => x.userId === o.userId)!.shares.find((y) => y.companyId === share.companyId)!;
    expect(again.recharged?.sqlRef).toBe('DN-2026-10-01');
  });
});
