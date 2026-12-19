import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, myt, type User } from '../src';

// Staff walkthrough fixes (Fauzan, 1 Dec 2026: "Go fix"). Synthetic data only.
const today = '2026-12-01';
const NOW = myt(today, '09:00');

describe('Screens open for the people the menu shows them to', () => {
  it('ACT staff get a roster site list and can open a roster; group monitoring with no ladder post cannot', async () => {
    const ds = generateDataset({ today, now: NOW });
    const svc = new PrimaService(new MemoryStore(ds), () => NOW);
    const sites = await svc.rosterSites(await svc.user('u-act-aud1'), 'co-sasa');
    expect(sites.length).toBeGreaterThan(0);
    await expect(svc.rosterBoard(await svc.user('u-act-aud1'), sites[0].id, '2026-12')).resolves.toBeTruthy();
    expect(await svc.rosterSites(await svc.user('u-pwvsb-ops'), 'co-sasa')).toEqual([]);
  });

  it('the Regional OM sees rosters in their region, view only', async () => {
    const ds = generateDataset({ today, now: NOW });
    const svc = new PrimaService(new MemoryStore(ds), () => NOW);
    const rom = await svc.user('u-rom-central');
    const co = rom.companyIds[0] ?? 'co-sasa';
    const sites = await svc.rosterSites(rom, co);
    expect(sites.length).toBeGreaterThan(0);
    const b = (await svc.rosterBoard(rom, sites[0].id, '2026-12')) as { role?: string };
    expect(b.role).toBe('view');
  });

  it('group leaders see the CMS hours; a Finance executive does not', async () => {
    const ds = generateDataset({ today, now: NOW });
    const svc = new PrimaService(new MemoryStore(ds), () => NOW);
    for (const id of ['u-chair', 'u-cos', 'u-coo']) await expect(svc.cmsHours(await svc.user(id))).resolves.toBeTruthy();
    await expect(svc.cmsHours(await svc.user('u-fin-t1-de1'))).rejects.toThrow(/Not allowed/);
  });
});

describe('guard Duty with no staff record yet', () => {
  it('says the record is not keyed in, not "Not allowed"', async () => {
    const ds = generateDataset({ today, now: NOW });
    const guard = ds.users.find((u) => u.role === 'guard')!;
    ds.people = ds.people.filter((p) => p.id !== guard.personId);
    const svc = new PrimaService(new MemoryStore(ds), () => NOW);
    await expect(svc.myDuty(guard as User)).rejects.toThrow(/staff record is not in Prima yet/);
  });
});
