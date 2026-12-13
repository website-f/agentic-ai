import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, myt } from '../src';

// Audit fix 5 (Fauzan, 1 Dec 2026: "Read only names and staff number"). Synthetic data only.
const TODAY = '2026-12-01';
const NOW = myt(TODAY, '10:00');

describe('IT sees guard names and staff numbers only (audit fix 5)', () => {
  it('returns name and staff number, nothing else; others are refused; the full list stays closed to IT', async () => {
    const ds = generateDataset({ today: TODAY, now: NOW });
    const companyId = ds.people.find((p) => p.role !== 'office')!.companyId;
    // IT sees the guards of a company only where it holds that company's access.
    const before = new PrimaService(new MemoryStore(generateDataset({ today: TODAY, now: NOW })), () => NOW);
    await expect(before.guardNames(await before.user('u-it-mgr'), companyId)).rejects.toThrow(/Not allowed/);
    ds.grants.push({
      id: 'g-it-test',
      userId: 'u-it-mgr',
      companyId,
      scope: 'monitor',
      basis: 'Synthetic test grant',
      validFrom: '2026-01-01',
      validTo: '2027-12-31',
    } as never);
    const svc = new PrimaService(new MemoryStore(ds), () => NOW);
    const it = await svc.user('u-it-mgr');
    const rows = await svc.guardNames(it, companyId);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(Object.keys(r).sort()).toEqual(['id', 'name', 'staffNo']);
    const guards = ds.people.filter((p) => p.companyId === companyId && p.role !== 'office' && p.status !== 'left');
    expect(rows.length).toBe(guards.length);
    const one = rows[0];
    expect((await svc.guardNames(it, companyId, one.staffNo)).map((r) => r.id)).toContain(one.id);
    // IT still cannot open the full guard list or a guard's record.
    await expect(svc.people(it, companyId)).rejects.toThrow(/Not allowed/);
    await expect(svc.personDetail(it, one.id)).rejects.toThrow(/Not allowed/);
    // Only IT uses this list.
    await expect(svc.guardNames(await svc.user('u-cm-sasa'), 'co-sasa')).rejects.toThrow(/Not allowed/);
    await expect(svc.guardNames(await svc.user('u-proc-store1'), companyId)).rejects.toThrow(/Not allowed/);
  });

  it('with no company chosen IT searches every group company, names, staff numbers and company only (fix F4, 12 Dec 2026)', async () => {
    const ds = generateDataset({ today: TODAY, now: NOW });
    const svc = new PrimaService(new MemoryStore(ds), () => NOW);
    const it = await svc.user('u-it-ex1');
    const rows = await svc.guardNames(it, '*');
    const guards = ds.people.filter((p) => p.role !== 'office' && p.status !== 'left');
    expect(rows.length).toBe(Math.min(guards.length, 500));
    expect(new Set(guards.map((g) => g.companyId)).size).toBeGreaterThan(1);
    for (const r of rows) expect(Object.keys(r).sort()).toEqual(['company', 'id', 'name', 'staffNo']);
    const one = rows[0];
    expect((await svc.guardNames(it, '', one.staffNo)).map((r) => r.id)).toContain(one.id);
    // Still never a person's record, and only IT uses the list.
    await expect(svc.personDetail(it, one.id)).rejects.toThrow(/Not allowed/);
    await expect(svc.guardNames(await svc.user('u-cm-sasa'), '*')).rejects.toThrow(/Not allowed/);
  });
});
