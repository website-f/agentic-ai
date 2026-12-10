import { describe, expect, it } from 'vitest';
import { AccessDenied, MemoryStore, PrimaService, RULES, demoPin, generateDataset, addMinutes, myt, tagKey, tagReadPlace } from '../src';

// Synthetic data only. Checkpoint tags on the site's shared phone: NFC or QR, set per point by operations, read only
// inside the point's geotag area (Fauzan, 9 Dec 2026; rule OPS-CHECKPOINT-TAG).
const TODAY = '2026-10-26';
const NOW = myt(TODAY, '10:30');

async function setup() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const svc = new PrimaService(new MemoryStore(ds), () => NOW);
  const dev = await svc.user('u-dev-sasa-001');
  const site = ds.sites.find((s) => s.id === dev.siteIds[0])!;
  const om = await svc.user('u-om-klang');
  const guard = ds.people.find((p) => p.companyId === site.companyId && p.status === 'active' && p.role === 'guard' && p.staffNo)!;
  const sign = { staffNo: guard.staffNo!, pin: demoPin(guard.staffNo!) };
  // About 5 m north of a point; 0.0045 degrees is about 500 m.
  const at = (lat: number, lng: number, dLat = 0.00005) => ({ lat: lat + dLat, lng, accuracyM: 8 });
  return { ds, svc, dev, site, om, guard, sign, at };
}

describe('Checkpoint tags on the shared phone (OPS-CHECKPOINT-TAG)', () => {
  it('lets the covering OM, ROM, OGM-side and Operations Director set points; not the company manager or another OM', async () => {
    const { svc, ds, site, om } = await setup();
    const input = { name: 'Back gate', tagCode: 'bg-01', tagKind: 'QR', clockPoint: false };
    const cp = await svc.saveCheckpoint(om, site.id, input);
    expect(cp).toMatchObject({ tagCode: 'BG-01', tagKind: 'QR', siteId: site.id, lat: null });
    expect((await svc.siteDetail(om, site.id)).patrol.canSetCheckpoints).toBe(true);
    await svc.saveCheckpoint(await svc.user('u-opsdir'), site.id, { ...input, name: 'Car park', tagCode: 'CP-02' });
    await svc.saveCheckpoint(await svc.user('u-rom-central'), site.id, { ...input, name: 'Store', tagCode: 'ST-03' });
    for (const id of ['u-cm-sasa', 'u-om-johor', 'u-dev-sasa-001'])
      await expect(svc.saveCheckpoint(await svc.user(id), site.id, { ...input, tagCode: 'NO-99' })).rejects.toBeInstanceOf(AccessDenied);
    await expect(svc.saveCheckpoint(om, site.id, { ...input, name: 'Copy' })).rejects.toThrow(/that tag code/);
    await expect(svc.saveCheckpoint(om, site.id, { ...input, tagCode: '   ', tagKind: 'NFC' })).rejects.toThrow(/Tag code/);
    await expect(svc.saveCheckpoint(om, site.id, { ...input, tagCode: 'X-12', tagKind: 'RFID' })).rejects.toThrow(/Choose/);
    // A geotag far outside the site is refused; a radius outside the rule too.
    await expect(
      svc.saveCheckpoint(om, site.id, { ...input, tagCode: 'GT-1', lat: site.lat + 0.05, lng: site.lng, radiusM: 30 }),
    ).rejects.toThrow(/1 km outside/);
    await expect(svc.saveCheckpoint(om, site.id, { ...input, tagCode: 'GT-1', lat: site.lat, lng: site.lng, radiusM: 5 })).rejects.toThrow(
      /area must be/,
    );
    expect(ds.audit.filter((a) => a.action === 'checkpoint.add')).toHaveLength(3);
  });

  it('reads a QR or NFC tag only as the point is set and only inside its geotag area', async () => {
    const { svc, ds, dev, site, om, sign, at } = await setup();
    const g = await svc.saveCheckpoint(om, site.id, {
      name: 'Back gate',
      tagCode: 'BG-01',
      tagKind: 'QR',
      lat: site.lat + 0.001,
      lng: site.lng,
      radiusM: 20,
    });
    const r = await svc.scanCheckpoint(dev, { ...sign, tagCode: 'bg-01', method: 'QR', ...at(g.lat!, g.lng!) });
    expect(r.scan).toMatchObject({ method: 'QR', outsideSite: false });
    expect(r.scan.distanceM).toBeLessThan(20);
    await expect(svc.scanCheckpoint(dev, { ...sign, tagCode: 'BG-01', method: 'NFC', ...at(g.lat!, g.lng!) })).rejects.toThrow(/QR code/);
    // At the site's centre (about 110 m away) the point's own area refuses it; with no location it is refused too.
    await expect(svc.scanCheckpoint(dev, { ...sign, tagCode: 'BG-01', method: 'QR', ...at(site.lat, site.lng, 0) })).rejects.toThrow(
      /outside its 20 m area/,
    );
    await expect(svc.scanCheckpoint(dev, { ...sign, tagCode: 'BG-01', method: 'QR' })).rejects.toThrow(/no location/);
    // An older point with no geotag uses the site's area; a point set to either takes both.
    const old = ds.checkpoints.find((c) => c.siteId === site.id && !c.tagKind)!;
    await svc.scanCheckpoint(dev, { ...sign, tagCode: old.tagCode, method: 'NFC', ...at(site.lat, site.lng) });
    await expect(svc.scanCheckpoint(dev, { ...sign, tagCode: old.tagCode, method: 'QR', ...at(site.lat, site.lng) })).rejects.toThrow(
      /NFC tag/,
    );
    await expect(
      svc.scanCheckpoint(dev, { ...sign, tagCode: old.tagCode, method: 'NFC', ...at(site.lat, site.lng, 0.0045) }),
    ).rejects.toThrow(/outside its/);
    // A retired point is no longer read and no longer shown.
    await expect(svc.saveCheckpoint(om, site.id, { id: g.id, retireReason: 'no' })).rejects.toThrow(/why/);
    await svc.saveCheckpoint(om, site.id, { id: g.id, retireReason: 'Gate closed by client' });
    await expect(svc.scanCheckpoint(dev, { ...sign, tagCode: 'BG-01', method: 'QR', ...at(g.lat!, g.lng!) })).rejects.toThrow(
      /does not belong/,
    );
    expect((await svc.siteDetail(om, site.id)).checkpoints.some((c) => c.checkpoint.id === g.id)).toBe(false);
  });

  it('needs the clock point tag to clock in and out where the site has one', async () => {
    const { svc, ds, dev, site, om, at } = await setup();
    const guard = ds.people.find(
      (p) =>
        p.companyId === site.companyId &&
        p.status === 'active' &&
        p.role === 'guard' &&
        p.staffNo &&
        !ds.attendance.some((a) => a.personId === p.id && a.clockIn && !a.clockOut),
    )!;
    const face = { score: 0.95, live: true };
    const cp = await svc.saveCheckpoint(om, site.id, { name: 'Guard house', tagCode: 'GH-01', tagKind: 'BOTH', clockPoint: true });
    const base = { staffNo: guard.staffNo!, face, lat: site.lat, lng: site.lng };
    await expect(svc.clockIn(dev, base)).rejects.toThrow(/clock-in tag at Guard house/);
    await expect(svc.clockIn(dev, { ...base, tag: { tagCode: 'GH-01', method: 'QR', ...at(site.lat, site.lng, 0.0045) } })).rejects.toThrow(
      /outside/,
    );
    const r = await svc.clockIn(dev, { ...base, tag: { tagCode: 'GH-01', method: 'QR', ...at(site.lat, site.lng) } });
    expect(r.attendance.inTag).toEqual({ checkpointId: cp.id, method: 'QR' });
    const out = await svc.clockOut(dev, {
      staffNo: guard.staffNo!,
      face,
      tag: { tagCode: 'GH-01', method: 'NFC', ...at(site.lat, site.lng) },
    });
    expect(out.attendance.outTag).toEqual({ checkpointId: cp.id, method: 'NFC' });
  });

  it('takes a QR already printed or an NFC tag already there as the point code, without storing the content', async () => {
    expect(tagKey(' bg-01 ')).toBe('BG-01');
    expect(tagKey('')).toBeNull();
    expect(tagKey('x'.repeat(501))).toBeNull();
    const link = 'https://example.com/site/back-gate?id=17';
    const key = tagKey(link)!;
    expect(key).toMatch(/^Q-[0-9A-F]{16}$/);
    expect(tagKey(link)).toBe(key);
    expect(tagKey(link + 'x')).not.toBe(key);
    const { svc, dev, site, om, sign, at } = await setup();
    const cp = await svc.saveCheckpoint(om, site.id, { name: 'Lobby', tagCode: link, tagKind: 'QR' });
    expect(cp.tagCode).toBe(key);
    expect(JSON.stringify(cp)).not.toContain('example.com');
    const r = await svc.scanCheckpoint(dev, { ...sign, tagCode: link, method: 'QR', ...at(site.lat, site.lng) });
    expect(r.scan.checkpointId).toBe(cp.id);
    // A blank NFC tag with no text is known by its serial.
    const n = await svc.saveCheckpoint(om, site.id, { name: 'Pump room', tagCode: 'NFC-04A1B2C3D4', tagKind: 'NFC' });
    const r2 = await svc.scanCheckpoint(dev, { ...sign, tagCode: 'nfc-04a1b2c3d4', method: 'NFC', ...at(site.lat, site.lng) });
    expect(r2.scan.checkpointId).toBe(n.id);
  });

  it('allows the phone GPS error only up to the rule slack', () => {
    const site = { lat: 3.1, lng: 101.6, geofenceM: 200 };
    const cp = { name: 'P', lat: 3.1, lng: 101.6, radiusM: 20 };
    const near = tagReadPlace(site, cp, { lat: 3.1 + 0.0004, lng: 101.6, accuracyM: 25 }); // about 44 m away
    expect(near.problem).toBeNull();
    const weak = tagReadPlace(site, cp, { lat: 3.1 + 0.0006, lng: 101.6, accuracyM: 500 }); // about 67 m, slack capped
    expect(weak.problem).toMatch(/outside/);
    expect(RULES.checkpointTags.label).toBe('Policy');
  });

  it('keeps the shared phone patrol location only while the guard is clocked in, once a minute, for the ops line to see', async () => {
    const { svc, ds, dev, site, om, at } = await setup();
    const guard = ds.people.find(
      (p) =>
        p.companyId === site.companyId &&
        p.status === 'active' &&
        p.role === 'guard' &&
        p.staffNo &&
        !ds.attendance.some((a) => a.personId === p.id && a.clockIn && !a.clockOut),
    )!;
    const sign = { staffNo: guard.staffNo!, pin: demoPin(guard.staffNo!) };
    const here = at(site.lat, site.lng);
    await expect(svc.patrolPing(dev, { ...sign, ...here })).rejects.toThrow(/not clocked in/);
    await svc.clockIn(dev, { staffNo: guard.staffNo!, face: { score: 0.95, live: true }, lat: site.lat, lng: site.lng });
    await expect(svc.patrolPing(dev, { ...sign, pin: '0000', ...here })).rejects.toThrow(/PIN is wrong/);
    expect(await svc.patrolPing(dev, { ...sign, ...here })).toMatchObject({ kept: true });
    expect(await svc.patrolPing(dev, { ...sign, ...here })).toMatchObject({ kept: false });
    const ping = ds.guardPings.find((p) => p.personId === guard.id)!;
    expect(ping).toMatchObject({ source: 'site_device', siteId: site.id });
    await expect(svc.patrolPing(om, { ...sign, ...here })).rejects.toThrow(/site device/);
    const route = await svc.patrolRoute(om, site.id, TODAY);
    expect(route.guards.find((g) => g.personId === guard.id)!.track).toHaveLength(1);
    expect((await svc.siteDetail(om, site.id)).patrol.routeDate).toBe(TODAY);
    for (const id of ['u-dev-sasa-001', 'u-om-johor'])
      await expect(svc.patrolRoute(await svc.user(id), site.id, TODAY)).rejects.toBeInstanceOf(AccessDenied);
  });

  it('reads a location-only point by pressing it inside its area, never as a tag, and never as the clock point', async () => {
    const { svc, dev, site, om, sign, at } = await setup();
    const base = { name: 'Fence corner', tagKind: 'GPS', lat: site.lat + 0.001, lng: site.lng, radiusM: 25 };
    await expect(svc.saveCheckpoint(om, site.id, { ...base, lat: null, lng: null })).rejects.toThrow(/needs its geotag/);
    await expect(svc.saveCheckpoint(om, site.id, { ...base, clockPoint: true })).rejects.toThrow(/clock point needs/);
    await expect(svc.saveCheckpoint(om, site.id, { ...base, radiusM: 10 })).rejects.toThrow(/at least 15 m/);
    const g = await svc.saveCheckpoint(om, site.id, base);
    expect(g.tagCode).toMatch(/^GPS-/);
    const r = await svc.scanCheckpoint(dev, { ...sign, tagCode: g.tagCode, method: 'GPS', ...at(g.lat!, g.lng!) });
    expect(r.scan).toMatchObject({ method: 'GPS', checkpointId: g.id });
    await expect(svc.scanCheckpoint(dev, { ...sign, tagCode: g.tagCode, method: 'QR', ...at(g.lat!, g.lng!) })).rejects.toThrow(/no tag/);
    await expect(svc.scanCheckpoint(dev, { ...sign, tagCode: g.tagCode, method: 'GPS', ...at(site.lat, site.lng) })).rejects.toThrow(
      /outside/,
    );
    // A tag point is never read by location alone.
    const t = await svc.saveCheckpoint(om, site.id, { name: 'Gate', tagCode: 'GT-77', tagKind: 'BOTH' });
    await expect(svc.scanCheckpoint(dev, { ...sign, tagCode: t.tagCode, method: 'GPS', ...at(site.lat, site.lng) })).rejects.toThrow(
      /NFC tag or QR code/,
    );
    // Editing keeps its code.
    expect((await svc.saveCheckpoint(om, site.id, { ...base, id: g.id, name: 'Fence NE' })).tagCode).toBe(g.tagCode);
  });

  it('alerts the ops line when an open patrol round goes quiet or stands still, and stops when the round ends (OPS-PATROL-IDLE)', async () => {
    const ds = generateDataset({ today: TODAY, now: NOW });
    let now = NOW;
    const svc = new PrimaService(new MemoryStore(ds), () => now);
    const dev = await svc.user('u-dev-sasa-001');
    const site = ds.sites.find((s) => s.id === dev.siteIds[0])!;
    const rom = await svc.user('u-rom-central');
    const guard = ds.people.find(
      (p) =>
        p.companyId === site.companyId &&
        p.status === 'active' &&
        p.role === 'guard' &&
        p.staffNo &&
        !ds.attendance.some((a) => a.personId === p.id && a.clockIn && !a.clockOut),
    )!;
    const sign = { staffNo: guard.staffNo!, pin: demoPin(guard.staffNo!) };
    await svc.clockIn(dev, { staffNo: guard.staffNo!, face: { score: 0.95, live: true }, lat: site.lat, lng: site.lng });
    const later = (min: number) => (now = addMinutes(NOW, min));
    const alerts = async () =>
      (await svc.regionalOps(rom)).attention
        .filter((a: { title: string }) => /^Patrol: /.test(a.title))
        .map((a: { title: string }) => a.title);
    const walk = (i: number) => ({ lat: site.lat + i * 0.0003, lng: site.lng, accuracyM: 8 });
    await svc.patrolPing(dev, { ...sign, ...walk(0) });
    later(5);
    expect(await alerts()).toEqual([]);
    // Moving each minute: no alert.
    for (let i = 1; i <= 16; i++) {
      later(i);
      await svc.patrolPing(dev, { ...sign, ...walk(i) });
    }
    expect(await alerts()).toEqual([]);
    // Standing in one place for 15 minutes.
    for (let i = 17; i <= 33; i++) {
      later(i);
      await svc.patrolPing(dev, { ...sign, ...walk(16) });
    }
    expect(await alerts()).toEqual([`Patrol: ${guard.name} has not moved for 15 minutes`]);
    // Nothing sent for 12 minutes.
    later(45);
    expect(await alerts()).toEqual([`Patrol: no location from ${guard.name} for 12 minutes`]);
    // Ending the round with no fresh fix stops it.
    expect(await svc.patrolPing(dev, { ...sign, lat: null, lng: null, end: true })).toMatchObject({ kept: true });
    later(80);
    expect(await alerts()).toEqual([]);
  });
});
