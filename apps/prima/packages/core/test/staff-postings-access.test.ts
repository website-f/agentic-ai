// Staff postings, step 2 (Fauzan, 9 Dec 2026: "We need to make sure they enter correctly to supposedly sites"; card
// "Only that site or branch"): a posting opens no company access; the person sees only their posted site or branch,
// and the staff clock is checked against a posted site's fence. Synthetic data only.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, myt, visibleCompanyIds } from '../src';

const NOW = myt('2026-12-09', '10:00');
const setup = () => {
  const ds = generateDataset({ today: '2026-12-09', now: NOW });
  const store = new MemoryStore(ds);
  const svc = new PrimaService(store, () => NOW);
  const site = ds.sites.find((s) => s.companyId === 'co-sasa')!;
  return { ds, svc, store, site };
};
const approve = async (svc: PrimaService, input: Record<string, unknown>) => {
  const p = await svc.staffPostings.propose(await svc.user('u-pwvsb-hr'), input);
  for (const h of p.headIds.filter((x) => x !== 'u-cos').slice(0, 1))
    await svc.staffPostings.decide(await svc.user(h), { id: p.id, approve: true, note: 'Synthetic: welcome' });
  return (await svc.staffPostings.decide(await svc.user('u-cos'), { id: p.id, approve: true, note: 'Synthetic: approved' }))!;
};

describe('staff postings: posted place only, and the clock place', () => {
  it('a site posting opens no company access; the person sees that site only, while posted', async () => {
    const { ds, svc, site } = setup();
    const who = await svc.user('u-it-ex2');
    const grantsBefore = ds.grants.length;
    expect((await svc.staffPostings.board(who)).mine).toBeNull();
    const p = await approve(svc, {
      userId: who.id,
      placeKind: 'site',
      placeId: site.id,
      from: '2026-12-09',
      until: '2026-12-31',
      reason: 'Synthetic: site set-up',
    });
    expect(ds.grants.length).toBe(grantsBefore);
    expect(visibleCompanyIds(who, ds.grants, '2026-12-09')).not.toContain('co-sasa');
    const mine = (await svc.staffPostings.board(who)).mine!;
    expect(mine).toMatchObject({
      postingId: p.id,
      kind: 'site',
      branch: null,
      site: { code: site.code, address: site.address, geofenceM: site.geofenceM },
    });
    expect(mine.site!.openCases.every((c) => ds.cases.some((x) => x.ref === c.ref && x.siteId === site.id))).toBe(true);
    // Someone else sees no posted place; ending the posting closes it the day after.
    expect((await svc.staffPostings.board(await svc.user('u-it-ex3'))).mine).toBeNull();
    await svc.staffPostings.close(await svc.user('u-pwvsb-hr'), 'end', { id: p.id, on: '2026-12-09', reason: 'Synthetic: done' });
    expect((await svc.staffPostings.board(who)).mine?.until).toBe('2026-12-09');
  });

  it('a branch posting shows the branch and its sites only; an office posting shows no site or branch', async () => {
    const { ds, svc } = setup();
    const branch = ds.branches.find((b) => ds.sites.some((s) => s.branchId === b.id))!;
    await approve(svc, {
      userId: 'u-it-ex3',
      placeKind: 'branch',
      placeId: branch.id,
      from: '2026-12-09',
      reason: 'Synthetic: branch help',
    });
    const mine = (await svc.staffPostings.board(await svc.user('u-it-ex3'))).mine!;
    expect(mine.site).toBeNull();
    expect(mine.branch!.name).toBe(branch.name);
    expect(mine.branch!.sites.map((s) => s.code).sort()).toEqual(
      ds.sites
        .filter((s) => s.branchId === branch.id)
        .map((s) => s.code)
        .sort(),
    );
    await approve(svc, {
      userId: 'u-it-ex1',
      placeKind: 'office',
      placeId: 'co-sasa',
      from: '2026-12-09',
      reason: 'Synthetic: office help',
    });
    expect((await svc.staffPostings.board(await svc.user('u-it-ex1'))).mine).toMatchObject({ kind: 'office', site: null, branch: null });
  });

  it('the staff clock is checked against the posted site fence', async () => {
    const { svc, site } = setup();
    const who = await svc.user('u-it-ex2');
    expect((await svc.staffPostings.clockUser(who)).base).toEqual(who.base);
    await approve(svc, { userId: who.id, placeKind: 'site', placeId: site.id, from: '2026-12-09', reason: 'Synthetic: site work' });
    expect((await svc.staffPostings.clockUser(who)).base).toEqual({
      name: site.name,
      lat: site.lat,
      lng: site.lng,
      radiusM: site.geofenceM,
    });
  });

  it('the database function takes no argument and writes nothing', () => {
    const sql = readFileSync(new URL('../../../db/modules/staff-postings-place-v1.sql', import.meta.url), 'utf8');
    expect(sql).toContain('prima.posted_place() RETURNS jsonb');
    expect(sql).toContain("data->>'userId' = me");
    expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/);
  });
});
