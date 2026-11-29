// Company names for forms (Fauzan, 28 Nov 2026: "Ok"): office accounts pick a company by name; only id and name are
// given, and supervisors, site devices and guards get none. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, myt } from '../src';

const NOW = myt('2026-11-28', '10:00');

function setup() {
  const ds = generateDataset({ today: '2026-11-28', now: NOW });
  const svc = new PrimaService(new MemoryStore(ds), () => NOW);
  return { ds, svc, as: (id: string) => svc.user(id) };
}

describe('Company names for forms', () => {
  it('gives an office account every company by id and name only, sorted by name', async () => {
    const { ds, svc, as } = setup();
    const am = await as('u-asset-mm');
    const names = await svc.companyNames(am);
    expect(names.length).toBe(ds.companies.length);
    for (const n of names) expect(Object.keys(n).sort()).toEqual(['id', 'name']);
    expect(names.map((n) => n.name)).toEqual([...names.map((n) => n.name)].sort((a, b) => a.localeCompare(b)));
  });

  it('gives a supervisor no company names', async () => {
    const { svc, as } = setup();
    expect(await svc.companyNames(await as('u-sv-sasa'))).toEqual([]);
  });

  it('falls back to the companies the person already sees when the store keeps the module out', async () => {
    const { svc, as } = setup();
    const store = (svc as unknown as { store: MemoryStore }).store as MemoryStore & { companyNames?: () => Promise<null> };
    store.companyNames = async () => null;
    const cm = await as('u-cm-sasa');
    const names = await svc.companyNames(cm);
    const seen = await svc.visibleCompanies(cm);
    expect(names.map((n) => n.id).sort()).toEqual(seen.map((c) => c.id).sort());
  });
});
