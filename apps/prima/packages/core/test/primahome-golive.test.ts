// Prima Home go-live for one site (docs/prima-home/08; Fauzan, 5 Dec 2026 "Proceed"). Synthetic data only, in memory.
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, goLiveItems, myt, type GoLiveFacts, type PrimaHomeSite } from '../src';

const TODAY = '2026-12-05';
const NOW = myt(TODAY, '10:30');
const ago = (min: number) => new Date(Date.parse(NOW) - min * 60_000).toISOString();

const allGood = (): GoLiveFacts => ({
  now: NOW,
  linkOn: true,
  tie: { active: true, screensOn: true, estateId: 'est-1' },
  keysIn: true,
  keysOut: true,
  state: { lastInAt: ago(3), lastInEstates: ['est-1'], lastOutAt: ago(2), lastOutOk: true },
  phones: [{ lastSeenAt: ago(1) }, { lastSeenAt: ago(600) }],
  drills: {
    offline_1h: { at: NOW, by: 'OM', byId: 'u', passed: true, note: 'Line pulled for an hour, all synced' },
    offline_24h: { at: NOW, by: 'OM', byId: 'u', passed: true, note: 'A day offline, all synced' },
    spare_swap: { at: NOW, by: 'OM', byId: 'u', passed: true, note: 'Spare signed in and opened a pass' },
  },
  cms: false,
});

describe('Prima Home go-live (08)', () => {
  it('passes only when every item is pass; CMS off is shown, not a fault', () => {
    const items = goLiveItems(allGood());
    expect(items.every((i) => i.state === 'pass')).toBe(true);
    expect(items.find((i) => i.key === 'cms')!.detail).toBe('off');
    expect(items.map((i) => i.key)).toEqual([
      'link',
      'tie',
      'keys_in',
      'keys_out',
      'heartbeat_in',
      'heartbeat_out',
      'device',
      'spare',
      'drill_offline_1h',
      'drill_offline_24h',
      'drill_spare_swap',
      'cms',
    ]);
  });

  it('fails stale heartbeats, a heartbeat for another estate, a failed send, one phone, and a failed drill', () => {
    const f = allGood();
    f.state = { lastInAt: ago(11), lastInEstates: ['est-1'], lastOutAt: ago(1), lastOutOk: false };
    f.phones = [{ lastSeenAt: ago(1) }];
    f.drills!.offline_24h = { at: NOW, by: 'OM', byId: 'u', passed: false, note: 'Queue lost after 20 hours' };
    const by = Object.fromEntries(goLiveItems(f).map((i) => [i.key, i.state]));
    expect(by).toMatchObject({ heartbeat_in: 'fail', heartbeat_out: 'fail', device: 'pass', spare: 'fail', drill_offline_24h: 'fail' });
    f.state = { lastInAt: ago(1), lastInEstates: ['est-other'], lastOutAt: ago(1), lastOutOk: true };
    expect(goLiveItems(f).find((i) => i.key === 'heartbeat_in')!.state).toBe('fail');
  });

  it('anything not installed or not recorded is unknown, never pass', () => {
    const f: GoLiveFacts = { ...allGood(), tie: null, state: null, phones: null, drills: null, cms: null };
    const by = Object.fromEntries(goLiveItems(f).map((i) => [i.key, i.state]));
    for (const k of [
      'tie',
      'heartbeat_in',
      'heartbeat_out',
      'device',
      'spare',
      'drill_offline_1h',
      'drill_offline_24h',
      'drill_spare_swap',
      'cms',
    ])
      expect(by[k], k).toBe('unknown');
    const g = allGood();
    g.drills = {};
    expect(
      goLiveItems(g)
        .filter((i) => i.state === 'unknown')
        .map((i) => i.key),
    ).toEqual(['drill_offline_1h', 'drill_offline_24h', 'drill_spare_swap']);
  });

  it('the OM records drills; another person cannot; the link user reads the facts and nothing is changed', async () => {
    const ds = generateDataset({ today: TODAY, now: NOW });
    const svc = new PrimaService(new MemoryStore(ds), () => NOW);
    const dev = await svc.user('u-dev-sasa-001');
    const site = ds.sites.find((s) => s.id === dev.siteIds[0])!;
    ds.grants.push({
      id: 'gr-ph-gl',
      userId: 'u-primahome-link',
      companyId: site.companyId,
      scope: 'monitor',
      basis: 'Synthetic test',
      validFrom: TODAY,
      validTo: '2027-12-31',
    } as (typeof ds.grants)[number]);
    ds.primaHomeSites.push({
      id: 'phs-GOLIVEXX',
      companyId: site.companyId,
      siteId: site.id,
      siteCode: site.code,
      siteName: site.name,
      estateId: 'est-gl',
      from: '2026-11-01',
      until: null,
      status: 'active',
      reason: 'Synthetic tie',
      requestedBy: 'OM',
      requestedById: 'u-om-klang',
      requestedAt: myt('2026-11-01', '09:00'),
      decidedBy: 'CM',
      decidedById: 'u-cm-sasa',
      decidedAt: myt('2026-11-01', '10:00'),
      decisionNote: 'ok',
      screensOn: true,
      screensLog: [],
      endedAt: null,
      endedBy: null,
      endedById: null,
      endReason: null,
      keyScopeRemovedAt: null,
      keyScopeRemovedBy: null,
    } as PrimaHomeSite);
    const om = await svc.user('u-om-klang');
    const link = await svc.user('u-primahome-link');
    await expect(svc.gateDrillRecord(om, site.id, { kind: 'offline_1h', passed: true, note: 'ok' })).rejects.toThrow(/what was done/);
    await expect(svc.gateDrillRecord(om, site.id, { kind: 'bogus' as never, passed: true, note: 'Line pulled one hour' })).rejects.toThrow(
      /Choose the drill/,
    );
    await svc.gateDrillRecord(om, site.id, { kind: 'offline_1h', passed: true, note: 'Line pulled one hour; 6 entries synced after' });
    await expect(
      svc.gateDrillRecord(dev, site.id, { kind: 'offline_24h', passed: true, note: 'Device tries to record itself' }),
    ).rejects.toThrow();
    await expect(svc.primaHomeGoLive(om, site.id, { linkOn: true, keysIn: () => true, keysOut: true })).rejects.toThrow();
    const before = JSON.stringify(ds.gateSiteSettings);
    const r = await svc.primaHomeGoLive(link, site.id, { linkOn: true, keysIn: (e) => e === 'est-gl', keysOut: false });
    const by = Object.fromEntries(r.items.map((i) => [i.key, i.state]));
    expect(by).toMatchObject({
      link: 'pass',
      tie: 'pass',
      keys_in: 'pass',
      keys_out: 'fail',
      drill_offline_1h: 'pass',
      drill_offline_24h: 'unknown',
      cms: 'pass',
    });
    expect(JSON.stringify(ds.gateSiteSettings)).toBe(before);
    expect(JSON.stringify(r)).not.toMatch(/secret/i);
  });
});
