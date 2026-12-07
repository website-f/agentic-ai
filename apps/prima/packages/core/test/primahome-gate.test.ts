// Gate records at Prima Home sites (docs/prima-home/03; Fauzan, 5 Dec 2026 "Go"). Synthetic data only, in memory.
import { describe, expect, it } from 'vitest';
import {
  AccessDenied,
  MemoryStore,
  PrimaService,
  demoPin,
  generateDataset,
  myt,
  type PrimaHomeOutboxRow,
  type PrimaHomeSite,
} from '../src';

const TODAY = '2026-12-05';
const NOW = myt(TODAY, '10:30');
const jpeg = (n: number) => `data:image/jpeg;base64,${Buffer.from(`synthetic gate photo ${n}`).toString('base64')}`;
let ref = 0;
const cref = () => `ph-gate-${String(++ref).padStart(6, '0')}`;

async function setup(opts: { tie?: boolean; screens?: boolean } = {}) {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const svc = new PrimaService(new MemoryStore(ds), () => NOW);
  svc.primaHomeLinkOn = true;
  const dev = await svc.user('u-dev-sasa-001');
  const site = ds.sites.find((s) => s.id === dev.siteIds[0])!;
  const guard = ds.people.find((p) => p.companyId === site.companyId && p.status === 'active' && p.staffNo && p.pinHash)!;
  const sign = { staffNo: guard.staffNo!, pin: demoPin(guard.staffNo!) };
  const photo = (n: number) => ({ image: jpeg(n), lat: site.lat, lng: site.lng, accuracyM: 8 });
  ds.grants.push({
    id: 'gr-ph-gate',
    userId: 'u-primahome-link',
    companyId: site.companyId,
    scope: 'monitor',
    basis: 'Synthetic test',
    validFrom: TODAY,
    validTo: '2027-12-31',
  } as (typeof ds.grants)[number]);
  if (opts.tie !== false) {
    const t: PrimaHomeSite = {
      id: 'phs-GATETEST',
      companyId: site.companyId,
      siteId: site.id,
      siteCode: site.code,
      siteName: site.name,
      estateId: 'est-sasa',
      from: '2026-12-01',
      until: null,
      status: 'active',
      reason: 'Synthetic tie',
      requestedBy: 'OM',
      requestedById: 'u-om-klang',
      requestedAt: NOW,
      decidedBy: 'CM',
      decidedById: 'u-cm-sasa',
      decidedAt: NOW,
      decisionNote: 'ok',
      screensOn: opts.screens !== false,
      screensLog: [],
      endedAt: null,
      endedBy: null,
      endedById: null,
      endReason: null,
      keyScopeRemovedAt: null,
      keyScopeRemovedBy: null,
    } as PrimaHomeSite;
    ds.primaHomeSites.push(t);
  }
  return { ds, svc, dev, site, sign, photo };
}

const visitor = (over: Record<string, unknown> = {}) => ({
  name: 'Sample Visitor',
  idKind: 'driving_licence' as const,
  idLast4: '5678',
  idRead: 'scan' as const,
  host: '',
  purpose: 'Family visit',
  face: { score: 0.93, live: true },
  ...over,
});
const home = (over: Record<string, unknown> = {}) => ({
  unitLabel: 'A-12-3',
  // Passes are checked against what Prima Home sent (04): these entries are walk-ins nobody answered.
  passId: null,
  answer: 'no_answer',
  peopleCount: 3,
  companions: [
    { name: 'Sample Companion', idKind: 'mykad' as const, idLast4: '1234' },
    { name: 'Sample Child', idKind: 'child_under_adult' as const },
  ],
  timeAllowedMin: 120,
  visitKind: 'guest' as const,
  qr: 'valid' as const,
  ...over,
});

describe('Prima Home gate records', () => {
  it('saves unit, pass, everyone in the car and the answer on the gate record; the exit adds only the count out', async () => {
    const { svc, ds, dev, sign, photo } = await setup();
    const r = await svc.gateIn(dev, {
      ...sign,
      kind: 'visitor',
      clientRef: cref(),
      visitor: visitor(),
      vehicle: { plate: 'WXY 1234', plateRead: 'scan' },
      photo: photo(1),
      home: home(),
    });
    const e = r.entry;
    expect(e.home).toMatchObject({
      estateId: 'est-sasa',
      unitLabel: 'A-12-3',
      passId: null,
      answer: 'no_answer',
      peopleCount: 3,
      peopleCountOut: null,
      visitKind: 'guest',
      qr: 'valid',
    });
    expect(e.home!.companions).toEqual([
      { name: 'Sample Companion', idKind: 'mykad', idLast4: '1234' },
      { name: 'Sample Child', idKind: 'child_under_adult', idLast4: null },
    ]);
    expect(e.visitor!.host).toBe('A-12-3');
    // The companion's full number would be in the sealed bundle; with none sealed it is flagged, as for the visitor.
    expect(e.flags).toContain('FULL_ID_NOT_SEALED');
    expect(e.keepUntil).toBe('2033-12-05');
    const out = await svc.gateOut(dev, e.id, { ...sign, peopleCountOut: 2 });
    expect(out.home!.peopleCountOut).toBe(2);
    expect(out.flags).toContain('PEOPLE_COUNT_DIFFERS');
    expect(ds.gateEntries.find((g) => g.id === e.id)!.home!.unitLabel).toBe('A-12-3');
  });

  it('refuses bad counts, a household no and a site without Prima Home screens', async () => {
    const { svc, dev, sign, photo } = await setup();
    await expect(
      svc.gateIn(dev, { ...sign, kind: 'visitor', clientRef: cref(), visitor: visitor(), photo: photo(2), home: home({ peopleCount: 1 }) }),
    ).rejects.toThrow(/count/);
    await expect(
      svc.gateIn(dev, { ...sign, kind: 'visitor', clientRef: cref(), visitor: visitor(), photo: photo(3), home: home({ answer: 'no' }) }),
    ).rejects.toThrow(/refused entry/);
    await expect(
      svc.gateIn(dev, {
        ...sign,
        kind: 'visitor',
        clientRef: cref(),
        visitor: visitor(),
        photo: photo(4),
        home: home({ companions: [{ name: 'No Id Adult', idKind: 'mykad' }] }),
      }),
    ).rejects.toThrow(/identity number/);
    const off = await setup({ screens: false });
    await expect(
      off.svc.gateIn(off.dev, { ...off.sign, kind: 'visitor', clientRef: cref(), visitor: visitor(), photo: off.photo(5), home: home() }),
    ).rejects.toThrow(/no Prima Home gate screens/);
    // Ordinary sites are unchanged: no home part.
    const plain = await off.svc.gateIn(off.dev, {
      ...off.sign,
      kind: 'visitor',
      clientRef: cref(),
      visitor: visitor({ host: 'Office' }),
      photo: off.photo(6),
    });
    expect(plain.entry.home).toBeUndefined();
  });

  it('no ID only when the resident came to the gate and signed; police and ambulance are never delayed', async () => {
    const { svc, dev, sign, photo } = await setup();
    await expect(
      svc.gateIn(dev, {
        ...sign,
        kind: 'visitor',
        clientRef: cref(),
        visitor: visitor({ idLast4: '' }),
        photo: photo(7),
        home: home({ companions: [], peopleCount: 1 }),
      }),
    ).rejects.toThrow(/identity number/);
    await expect(
      svc.gateIn(dev, {
        ...sign,
        kind: 'visitor',
        clientRef: cref(),
        visitor: visitor({ idLast4: '' }),
        photo: photo(8),
        home: home({ companions: [], peopleCount: 1, receivedByResident: true, answer: 'resident_at_gate' }),
      }),
    ).rejects.toThrow(/signs/);
    const ok = await svc.gateIn(dev, {
      ...sign,
      kind: 'visitor',
      clientRef: cref(),
      visitor: visitor({ idLast4: '' }),
      photo: photo(9),
      signaturePhoto: photo(10),
      home: home({ companions: [], peopleCount: 1, receivedByResident: true, answer: 'resident_at_gate' }),
    });
    expect(ok.entry.flags).toContain('NO_ID_RESIDENT_RECEIVED');
    expect(ok.entry.visitor!.idLast4).toBe('');
    expect(ok.entry.home!.residentSignaturePhotoId).toBe(ok.entry.photoIds[1]);
    const em = await svc.gateIn(dev, {
      ...sign,
      kind: 'vehicle',
      clientRef: cref(),
      vehicle: { plate: 'BOMBA 1', plateRead: 'typed' },
      home: home({ companions: [], peopleCount: 4, visitKind: 'official_emergency', passId: null }),
    });
    expect(em.entry.flags).toContain('EMERGENCY_SERVICE');
    // A name that differs from the pass is refused unless the household says yes as a walk-in (04).
    await expect(
      svc.gateIn(dev, {
        ...sign,
        kind: 'visitor',
        clientRef: cref(),
        visitor: visitor(),
        photo: photo(12),
        home: home({ passNameMatches: false }),
      }),
    ).rejects.toThrow(/differs from the pass/);
    const pat = await svc.gateIn(dev, {
      ...sign,
      kind: 'visitor',
      clientRef: cref(),
      visitor: visitor(),
      photo: photo(11),
      home: home({ patterns: ['many_units_today', 'BAD CODE'] }),
    });
    expect(pat.entry.flags).toContain('PATTERN_FLAG');
    expect(pat.entry.patterns).toEqual(['many_units_today']);
  });

  it('a refused visitor is its own record, sent as gate.refused without the guard; an ID mismatch reaches the OM', async () => {
    const { svc, ds, dev, sign, photo, site } = await setup();
    const c = cref();
    const r = await svc.gateRefuse(dev, {
      ...sign,
      clientRef: c,
      reason: 'id_face_mismatch',
      visitor: { name: 'Sample Visitor', idKind: 'mykad', idLast4: '880202104321' },
      unitLabel: 'A-12-3',
      passId: 'pass_002',
      photo: photo(20),
    });
    expect(r.refusal.visitor!.idLast4).toBe('4321');
    expect(ds.gateEntries.some((g) => g.id === r.refusal.id)).toBe(false);
    expect((await svc.gateRefuse(dev, { ...sign, clientRef: c, reason: 'id_face_mismatch' })).resent).toBe(true);
    const sent = ds.primaHomeOutbox.filter((m: PrimaHomeOutboxRow) => m.kind === 'gate.refused');
    expect(sent).toHaveLength(1);
    const text = JSON.stringify(sent[0].envelope.payload);
    expect(text).not.toContain(sign.staffNo);
    expect(text).not.toContain('880202');
    expect(sent[0].envelope.payload).toMatchObject({
      refusalRef: r.refusal.ref,
      reason: 'id_face_mismatch',
      unitLabel: 'A-12-3',
      passId: 'pass_002',
      idLast4: '4321',
    });
    expect(String(sent[0].envelope.payload.photoRef)).toMatch(/^ps-photo:/);
    const om = await svc.user('u-om-klang');
    const items = await svc.gateHomeHomeItems(om);
    expect(items[0].title).toMatch(/ID tidak sepadan/);
    await expect(svc.gateRefusalSeen(await svc.user('u-cm-sasa'), r.refusal.id)).rejects.toBeInstanceOf(AccessDenied);
    await svc.gateRefusalSeen(om, r.refusal.id);
    expect(await svc.gateHomeHomeItems(om)).toEqual([]);
    const board = await svc.gateHomeBoard(om, site.id);
    expect(board.refusals[0]).not.toHaveProperty('sealed');
    expect(board.refusals[0].omSeenBy).toBe(om.name);
    await expect(svc.gateRefuse(dev, { ...sign, clientRef: cref(), reason: 'other', note: '' })).rejects.toThrow(/why/);
  });

  it('a visitor not seen leaving keeps no exit; the patrol check is its own record', async () => {
    const { svc, ds, dev, sign, photo } = await setup();
    const r = await svc.gateIn(dev, { ...sign, kind: 'visitor', clientRef: cref(), visitor: visitor(), photo: photo(30), home: home() });
    await expect(svc.gateInsideCheck(dev, r.entry.id, { ...sign, clientRef: cref(), outcome: 'unknown', note: '' })).rejects.toThrow(
      /patrol did/,
    );
    const c = await svc.gateInsideCheck(dev, r.entry.id, { ...sign, clientRef: cref(), outcome: 'left_unseen' });
    expect(c.check.outcome).toBe('left_unseen');
    expect(ds.gateEntries.find((g) => g.id === r.entry.id)!.outAt).toBeNull();
    const inside = (await svc.dutyDevice(dev)).inside.find((g) => g.id === r.entry.id)!;
    expect(inside.insideCheck).toEqual({ outcome: 'left_unseen', at: NOW });
    expect(ds.primaHomeOutbox.some((m) => m.kind === 'gate.inside_checked' && m.envelope.payload.gateRef === r.entry.ref)).toBe(true);
  });

  it('the PDPA officer or the CoS sets the keep period; records already saved keep their date', async () => {
    const { svc, ds, dev, sign, photo, site } = await setup();
    const before = await svc.gateIn(dev, {
      ...sign,
      kind: 'visitor',
      clientRef: cref(),
      visitor: visitor(),
      photo: photo(40),
      home: home(),
    });
    expect(before.entry.keepUntil).toBe('2033-12-05');
    await expect(svc.gateKeepSet(await svc.user('u-om-klang'), site.id, { keepYears: 3, reason: 'Client asked' })).rejects.toBeInstanceOf(
      AccessDenied,
    );
    const pdpa = await svc.user('u-pdpa');
    await expect(svc.gateKeepSet(pdpa, site.id, { keepYears: 1, reason: 'Client asked' })).rejects.toThrow(/2 to 7/);
    await svc.gateKeepSet(pdpa, site.id, { keepYears: 3, reason: 'Client and lawyer agreed 3 years' });
    await svc.gateKeepSet(await svc.user('u-cos'), site.id, { keepYears: 4, reason: 'Police asked for longer' });
    const after = await svc.gateIn(dev, {
      ...sign,
      kind: 'visitor',
      clientRef: cref(),
      visitor: visitor(),
      photo: photo(41),
      home: home(),
    });
    expect(after.entry.keepUntil).toBe('2030-12-05');
    expect(ds.gateEntries.find((g) => g.id === before.entry.id)!.keepUntil).toBe('2033-12-05');
    expect(ds.gateKeepSettings[0].history.map((h) => h.keepYears)).toEqual([3, 4]);
  });

  it('a face photo reaches Prima Home only for the estate tied to that site', async () => {
    const { svc, dev, sign, photo } = await setup();
    const r = await svc.gateIn(dev, { ...sign, kind: 'visitor', clientRef: cref(), visitor: visitor(), photo: photo(50), home: home() });
    const link = await svc.user('u-primahome-link');
    const pic = await svc.primaHomePhoto(link, 'est-sasa', r.entry.photoIds[0]);
    expect(pic?.mime).toBe('image/jpeg');
    expect(Buffer.from(pic!.bytes).toString()).toBe('synthetic gate photo 50');
    expect(await svc.primaHomePhoto(link, 'est-other', r.entry.photoIds[0])).toBeNull();
    await expect(svc.primaHomePhoto(dev, 'est-sasa', r.entry.photoIds[0])).rejects.toBeInstanceOf(AccessDenied);
  });
});
