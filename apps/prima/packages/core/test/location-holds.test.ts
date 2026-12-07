// Location readings kept 12 months, and holds that keep them longer while an issue is open (Fauzan, 1 Dec 2026, decision
// card "Keep 12 months, holds as proposed"; rule LOCATION-HOLD). Synthetic data only.
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, RULES, generateDataset, locationKeepWindows, locationReadingHeld, myt } from '../src';

const TODAY = '2026-12-01';

function fresh() {
  const ds = generateDataset({ today: TODAY, now: myt(TODAY, '10:00') });
  const store = new MemoryStore(ds);
  let tick = Date.parse(myt(TODAY, '10:00'));
  const svc = new PrimaService(store, () => new Date((tick += 1000)).toISOString());
  return { ds, svc, as: (id: string) => svc.user(id) };
}

describe('Location readings: 12 months and holds (rule LOCATION-HOLD)', () => {
  it('keeps readings 12 months for guard phones and the staff clock', () => {
    expect(RULES.staffTrackKeepDays.value).toBe(365);
    expect(RULES.guardPhone.value.keepPingsDays).toBe(365);
    expect(RULES.locationHold.value).toEqual({ beforeDays: 7, afterDays: 7 });
  });

  it('an open case keeps its site, an open SOCSO claim or HR case keeps the person, a released hold keeps nothing', () => {
    const w = locationKeepWindows({
      cases: [
        { id: 'c1', ref: 'C-1', siteId: 'site-a', openedAt: '2026-03-10T02:00:00.000Z', status: 'escalated' },
        { id: 'c2', ref: 'C-2', siteId: 'site-b', openedAt: '2026-03-10T02:00:00.000Z', status: 'closed' },
      ],
      socsoClaims: [{ id: 's1', personId: 'p-1', incidentAt: '2026-04-01T08:00:00.000Z', status: 'UNDER_REVIEW' }],
      hrCases: [{ id: 'h1', personId: 'p-2', openedAt: '2026-05-01T08:00:00.000Z', status: 'closed' }],
      holds: [
        { id: 'l1', personId: 'p-3', from: '2026-01-01', to: '2026-01-31', released: null },
        {
          id: 'l2',
          personId: 'p-4',
          from: '2026-01-01',
          to: '2026-01-31',
          released: { by: 'HR', byId: 'u', at: '2026-02-01T00:00:00.000Z', reason: 'Settled' },
        },
      ],
    });
    const at = (d: string) => `${d}T10:00:00.000Z`;
    // The open case keeps any guard reading at its site from 7 days before to 7 days after it was opened.
    expect(locationReadingHeld({ capturedAt: at('2026-03-03'), personId: 'x', siteId: 'site-a' }, w)).toBe(true);
    expect(locationReadingHeld({ capturedAt: at('2026-03-17'), personId: 'x', siteId: 'site-a' }, w)).toBe(true);
    expect(locationReadingHeld({ capturedAt: at('2026-03-18'), personId: 'x', siteId: 'site-a' }, w)).toBe(false);
    expect(locationReadingHeld({ capturedAt: at('2026-03-10'), personId: 'x', siteId: 'site-b' }, w)).toBe(false);
    expect(locationReadingHeld({ capturedAt: at('2026-04-05'), personId: 'p-1', siteId: null }, w)).toBe(true);
    expect(locationReadingHeld({ capturedAt: at('2026-05-01'), personId: 'p-2', siteId: null }, w)).toBe(false);
    expect(locationReadingHeld({ capturedAt: at('2026-01-20'), personId: 'p-3', siteId: null }, w)).toBe(true);
    expect(locationReadingHeld({ capturedAt: at('2026-01-20'), personId: 'p-4', siteId: null }, w)).toBe(false);
  });

  it("HR keeps a person's readings with a reason and releases them with a reason; IT may not", async () => {
    const { ds, svc, as } = fresh();
    const guard = ds.people.find((p) => p.role === 'guard' && p.status === 'active')!;
    const hr = await as('u-pwvsb-hr');
    await expect(
      svc.placeLocationHold(await as('u-it-mgr'), { personId: guard.id, from: '2026-03-01', to: '2026-03-05', reason: 'Client complaint' }),
    ).rejects.toThrow(/location holds/);
    await expect(
      svc.placeLocationHold(hr, { personId: guard.id, from: '2026-03-05', to: '2026-03-01', reason: 'Client complaint' }),
    ).rejects.toThrow(/after the last day/);
    await expect(
      svc.placeLocationHold(hr, { personId: guard.id, from: '2026-12-05', to: '2026-12-06', reason: 'Client complaint' }),
    ).rejects.toThrow(/future/);
    await expect(svc.placeLocationHold(hr, { personId: guard.id, from: '2026-03-01', to: '2026-03-05', reason: 'x' })).rejects.toThrow(
      /Say why/,
    );
    const h = await svc.placeLocationHold(hr, {
      personId: guard.id,
      from: '2026-03-01',
      to: '2026-03-05',
      reason: 'Client complaint about the night of 3 March',
    });
    expect(h).toMatchObject({ personId: guard.id, companyId: guard.companyId, released: null });
    expect((await svc.locationHolds(hr, guard.id)).holds.map((x) => x.id)).toEqual([h.id]);
    const od = await as('u-opsdir');
    await expect(svc.releaseLocationHold(od, h.id, 'no')).rejects.toThrow(/no longer need/);
    const done = await svc.releaseLocationHold(od, h.id, 'Complaint settled with the client');
    expect(done.released).toMatchObject({ reason: 'Complaint settled with the client' });
    await expect(svc.releaseLocationHold(hr, h.id, 'Again, settled')).rejects.toThrow(/already released/);
  });
});
