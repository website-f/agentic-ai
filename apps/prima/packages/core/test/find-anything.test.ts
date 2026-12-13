import { describe, expect, it } from 'vitest';
import { FIND_MAX, MemoryStore, PrimaService, generateDataset, myt } from '../src';

// Find anything (idea 1, Fauzan 12 Dec 2026): one box finds records, each kind through its own screen's scope.
// Synthetic data only: the generated mock dataset.
const TODAY = '2026-10-26';
const NOW = myt(TODAY, '10:30');

async function fresh() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const svc = new PrimaService(new MemoryStore(ds), () => NOW);
  return { ds, svc };
}

describe('find anything (idea 1)', () => {
  it('finds own company sites, people and clients; another company manager finds none of them', async () => {
    const { ds, svc } = await fresh();
    const cm = await svc.user('u-cm-sasa');
    const site = ds.sites.find((s) => s.companyId === 'co-sasa')!;
    const person = ds.people.find((p) => p.companyId === 'co-sasa' && p.status === 'active')!;
    const acct = await svc.addClientAccount(cm, {
      companyId: 'co-sasa',
      name: 'Synthetic Findable Client',
      siteIds: [site.id],
      contractEndsOn: null,
    });
    const r1 = await svc.findAnything(cm, site.name);
    expect(r1.hits.some((h) => h.kind === 'site' && h.id === site.id && h.go.view === 'sites' && h.go.siteId === site.id)).toBe(true);
    const r2 = await svc.findAnything(cm, person.staffNo);
    expect(r2.hits.some((h) => h.kind === 'person' && h.id === person.id && h.go.personId === person.id)).toBe(true);
    const r3 = await svc.findAnything(cm, 'findable client');
    expect(r3.hits).toEqual([expect.objectContaining({ kind: 'client', id: acct.id, go: expect.objectContaining({ clientId: acct.id }) })]);
    const other = await svc.user('u-cm-arsh');
    for (const t of [site.name, person.staffNo, 'findable client'])
      expect((await svc.findAnything(other, t)).hits.filter((h) => h.id === site.id || h.id === person.id || h.id === acct.id)).toEqual([]);
  });

  it('short words, guards and arms-only staff find nothing they cannot open', async () => {
    const { ds, svc } = await fresh();
    const coo = await svc.user('u-coo');
    expect((await svc.findAnything(coo, 'ab')).hits).toEqual([]);
    const guard = await svc.user('u-guard-sasa-1');
    const site = ds.sites.find((s) => s.companyId === 'co-sasa')!;
    expect((await svc.findAnything(guard, site.name)).hits).toEqual([]);
    const cms = await svc.user('u-cms-head');
    const kinds = new Set((await svc.findAnything(cms, site.name)).hits.map((h) => h.kind));
    expect(kinds.has('site') || kinds.has('person') || kinds.has('client') || kinds.has('lead')).toBe(false);
  });

  it('caps each kind and says how many more matched', async () => {
    const { ds, svc } = await fresh();
    const coo = await svc.user('u-coo');
    // Staff numbers share a common prefix in the mock data, so a short prefix matches many people.
    const prefix = ds.people.find((p) => p.companyId === 'co-sasa')!.staffNo.slice(0, 3);
    const r = await svc.findAnything(coo, prefix);
    const n = r.hits.filter((h) => h.kind === 'person').length;
    expect(n).toBeLessThanOrEqual(FIND_MAX);
    if (n === FIND_MAX) expect(r.more.person).toBeGreaterThan(0);
  });

  it('finds a case by its reference', async () => {
    const { ds, svc } = await fresh();
    const coo = await svc.user('u-coo');
    const c = ds.cases[0];
    if (!c) return;
    const r = await svc.findAnything(coo, c.ref);
    expect(r.hits.some((h) => h.kind === 'case' && h.id === c.id && h.go.caseId === c.id)).toBe(true);
  });
});
