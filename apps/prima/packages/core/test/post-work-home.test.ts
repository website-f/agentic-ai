// Post map (Fauzan, 3 Dec 2026: "Make sure each post of staff, like fd or team leader or cos or anyone. Have all be
// fullly mapped"): steps that wait on a post reach that post's Home or bell. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset } from '../src';

const NOW = '2026-12-03T01:00:00.000Z';
const TODAY = '2026-12-03';

function seeded() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const co = ds.companies[0].id;
  const person = ds.people.find((p) => p.companyId === co)!;
  const arms = (state: string, i: number) => ({
    id: `ar-${i}`,
    companyId: co,
    ref: `AR-${i}`,
    kind: 'SERVICE',
    title: 'Synthetic service',
    state,
    openedAt: NOW,
    updatedAt: NOW,
    raisedBy: 'Synthetic',
    raisedById: 'u-cm-sasa',
    dueBy: null,
    note: '',
    needsLegal: state === 'legal_check',
  });
  const d = ds as unknown as Record<string, unknown[]>;
  d.armsRequests = [...(d.armsRequests ?? []), arms('submitted', 1), arms('legal_check', 2)];
  d.payChanges = [
    ...(d.payChanges ?? []),
    {
      id: 'pc-syn-1',
      companyId: co,
      personId: person.id,
      from: 2000,
      to: 2100,
      reason: 'Synthetic review',
      effectiveOn: TODAY,
      requestedBy: 'HR',
      requestedById: 'u-pwvsb-hr',
      requestedAt: NOW,
      status: 'pending',
      decidedBy: null,
      decidedAt: null,
      note: null,
      kind: 'PAY',
    },
  ];
  return new PrimaService(new MemoryStore(ds), () => NOW);
}

const tags = async (svc: PrimaService, id: string) => (await svc.alertItems(await svc.user(id))).map((t) => `${t.tag}: ${t.title}`);

describe('every post hears of its own steps', () => {
  it('FWM staff, the OM, the Operations Director and the Asset Director', async () => {
    const svc = seeded();
    expect((await tags(svc, 'u-fwm-mgr')).some((t) => t.startsWith('Foreign workers:'))).toBe(true);
    expect((await tags(svc, 'u-om-klang')).some((t) => /^Cases: .* at your level/.test(t))).toBe(true);
    expect((await tags(svc, 'u-asset-dir')).some((t) => t.startsWith('Rent letter:'))).toBe(true);
    // Not someone else's: the IT Manager gets none of these.
    expect((await tags(svc, 'u-it-mgr')).some((t) => /^(Foreign workers|Cases|Rent letter|Pay change|Police help):/.test(t))).toBe(false);
  });

  it('Arms Control reviews arms requests, Legal checks the ones at the legal check', async () => {
    const svc = seeded();
    expect((await tags(svc, 'u-pwvsb-arms')).some((t) => /^Arms: Review \d+ arms request/.test(t))).toBe(true);
    expect((await tags(svc, 'u-legal')).some((t) => /^Arms: Legal check on \d+ arms request/.test(t))).toBe(true);
  });

  it('the HR Director verifies a pay change HR keyed, never the person who keyed it', async () => {
    const svc = seeded();
    expect((await tags(svc, 'u-cos')).some((t) => /^Pay change: Verify \d+ pay change/.test(t))).toBe(true);
    expect((await tags(svc, 'u-pwvsb-hr')).some((t) => t.startsWith('Pay change:'))).toBe(false);
  });

  it('every post with a demo holder builds its bell without a fault', async () => {
    const svc = seeded();
    const { POSTS, postOf } = await import('../src');
    const users = (
      await Promise.all(
        (await import('../src')).generateDataset({ today: TODAY, now: NOW }).users.map((u) => svc.user(u.id).catch(() => null)),
      )
    ).filter(Boolean);
    for (const p of POSTS) {
      const u = users.find((x) => x && !x.integration && postOf(x) === p.key);
      if (u) await expect(svc.alertItems(u)).resolves.toBeInstanceOf(Array);
    }
  }, 120000);
});
