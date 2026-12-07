// The Prima Home parcel desk on the site device (docs/prima-home/05; Fauzan, 5 Dec 2026 "Go"). Synthetic data only, in memory.
import { describe, expect, it } from 'vitest';
import { AccessDenied, MemoryStore, PrimaService, demoPin, generateDataset, myt, type PrimaHomeSite } from '../src';
import { gateKit, type HomeParcelEvent } from '../src';

const TODAY = '2026-12-05';
const NOW = myt(TODAY, '10:30');
const jpeg = (n: number) => `data:image/jpeg;base64,${Buffer.from(`synthetic parcel label ${n}`).toString('base64')}`;
let seq = 0;
const cref = () => `ph-pcl-${String(++seq).padStart(6, '0')}`;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
const iso = (ms: number) => new Date(ms).toISOString();

async function setup() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const clock = { now: NOW };
  const svc = new PrimaService(new MemoryStore(ds), () => clock.now);
  svc.primaHomeLinkOn = true;
  const dev = await svc.user('u-dev-sasa-001');
  const site = ds.sites.find((s) => s.id === dev.siteIds[0])!;
  const guard = ds.people.find((p) => p.companyId === site.companyId && p.status === 'active' && p.staffNo && p.pinHash)!;
  const sign = { staffNo: guard.staffNo!, pin: demoPin(guard.staffNo!) };
  const photo = (n: number) => ({ image: jpeg(n), lat: site.lat, lng: site.lng, accuracyM: 8 });
  ds.grants.push({
    id: 'gr-ph-pcl',
    userId: 'u-primahome-link',
    companyId: site.companyId,
    scope: 'monitor',
    basis: 'Synthetic test',
    validFrom: TODAY,
    validTo: '2027-12-31',
  } as (typeof ds.grants)[number]);
  svc.primaHomeInKeys = [
    {
      keyId: 'ph-test-in-pcl',
      secret: 'x'.repeat(40),
      companyId: site.companyId,
      sites: [{ siteId: site.id, estateId: 'est-sasa' }],
      notAfter: null,
    },
  ];
  ds.primaHomeSites.push({
    id: 'phs-PARCELSX',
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
    screensOn: true,
    screensLog: [],
    endedAt: null,
    endedBy: null,
    endedById: null,
    endReason: null,
    keyScopeRemovedAt: null,
    keyScopeRemovedBy: null,
  } as PrimaHomeSite);
  const link = await svc.user('u-primahome-link');
  const send = async (kind: string, subjectId: string, payload: Record<string, unknown>, revision = 1) => {
    const at = iso(Date.parse(clock.now));
    const r = await svc.primaHome.receive(link, 'ph-test-in-pcl', {
      messages: [
        {
          messageId: uuid(),
          kind,
          version: 1,
          estateId: 'est-sasa',
          companyId: site.companyId,
          siteId: site.id,
          source: 'prima-home',
          subjectId,
          revision,
          correlationId: null,
          occurredAt: at,
          sentAt: at,
          keyId: 'ph-test-in-pcl',
          payload,
        },
      ],
    });
    return r.results[0];
  };
  return { ds, svc, clock, dev, site, sign, photo, send };
}

async function withRoll() {
  const ctx = await setup();
  await ctx.send('units.roll', 'roll', {
    units: [
      { unitLabel: 'B-12-03', noApp: false, empty: false, plates: [] },
      { unitLabel: 'C-1-1', noApp: false, empty: false },
    ],
    serviceVehicles: [],
    services: ['parcels'],
  });
  await ctx.send('unit.rule', 'rule-C', { unitLabel: 'C-1-1', rule: 'no_parcels', on: true });
  const outbox = () => ctx.ds.primaHomeOutbox.filter((r) => r.kind === 'parcel.event');
  const parcelIn = (over: Record<string, unknown> = {}) =>
    ctx.svc.homeParcelAct(ctx.dev, 'in', {
      ...ctx.sign,
      clientRef: cref(),
      unitLabel: 'B-12-03',
      shelf: 's3',
      photo: ctx.photo(++seq),
      ...over,
    });
  const code = async (intakeId: string, homeId: string, c: string, attemptsLeft = 5) =>
    ctx.send('parcel.code', homeId, {
      parcelId: homeId,
      intakeId,
      unitLabel: 'B-12-03',
      salt: 'pcl-salt',
      codeHash: await gateKit.hashPassCode('pcl-salt', c),
      attemptsLeft,
    });
  return { ...ctx, outbox, parcelIn, code };
}

describe('Prima Home parcel desk', () => {
  it('a parcel in is saved with its masked photo, sent without the guard, and its code arrives as a hash only', async () => {
    const { svc, dev, sign, outbox, parcelIn, code, ds, send } = await withRoll();
    const r = await parcelIn({ large: true });
    const e = r.events[0] as HomeParcelEvent;
    expect(e).toMatchObject({ event: 'received', unitLabel: 'B-12-03', shelf: 'S3', large: true });
    expect(ds.evidencePhotos.find((p) => p.id === e.maskedPhotoId)?.homeParcelEventId).toBe(e.id);
    const sent = outbox()[0].envelope.payload as Record<string, unknown>;
    expect(sent).toMatchObject({ parcelId: e.parcelId, event: 'received', maskedPhotoRef: `ps-photo:${e.maskedPhotoId}` });
    expect(JSON.stringify(outbox()[0].envelope)).not.toContain(sign.staffNo);
    expect(JSON.stringify(outbox()[0].envelope)).not.toContain(e.by.name);
    expect((await code(e.parcelId!, 'ph-p-1', '482913')).status).toBe('saved');
    const s = await svc.primaHomeGateSync(dev);
    if (!s.on) throw new Error('off');
    expect(s.parcels).toHaveLength(1);
    expect(s.parcels[0]).toMatchObject({ id: 'ph-p-1', intakeId: e.parcelId, status: 'on_shelf' });
    expect(s.parcels[0].code?.codeHash).toBe(await gateKit.hashPassCode('pcl-salt', '482913'));
    expect(JSON.stringify(s.parcels)).not.toContain('482913');
    // A code message without a proper hash is held for a person.
    expect(
      (
        await send('parcel.code', 'ph-p-2', {
          parcelId: 'ph-p-2',
          intakeId: e.parcelId,
          unitLabel: 'B-12-03',
          salt: 'x',
          codeHash: '482913',
        })
      ).reason,
    ).toBe('bad_payload');
  });

  it('a unit with no_parcels turns the courier back; an unknown unit is allowed as "unit not known"', async () => {
    const { parcelIn, outbox } = await withRoll();
    await expect(parcelIn({ unitLabel: 'C-1-1' })).rejects.toThrow(/does not take parcels/);
    const back = await parcelIn({ unitLabel: 'C-1-1', refusedByRule: true, photo: null, shelf: '' });
    expect(back.events[0].event).toBe('refused_rule');
    await expect(parcelIn({ unitLabel: 'Z-9-9' })).rejects.toThrow(/unit from the list/);
    const unknown = await parcelIn({ unitLabel: 'unit_not_known' });
    expect(unknown.events[0].unitLabel).toBe('unit_not_known');
    expect(outbox().map((r) => (r.envelope.payload as { event: string }).event)).toEqual(['refused_rule', 'received']);
  });

  it('collection: once only; twice offline becomes an exception; lock after wrong codes; correction within the shift', async () => {
    const { svc, dev, sign, clock, parcelIn, code, ds } = await withRoll();
    const a = (await parcelIn()).events[0];
    await code(a.parcelId!, 'ph-a', '111111');
    const got = await svc.homeParcelAct(dev, 'collect', {
      ...sign,
      clientRef: cref(),
      parcelId: 'ph-a',
      collectedByRole: 'family',
      collectedByName: 'Sample Sister',
    });
    expect(got.events[0]).toMatchObject({ event: 'collected', collectedByRole: 'family' });
    await expect(
      svc.homeParcelAct(dev, 'collect', {
        ...sign,
        clientRef: cref(),
        parcelId: a.parcelId!,
        collectedByRole: 'resident',
        collectedByName: 'Sample Owner',
      }),
    ).rejects.toThrow(/already left/);
    const late = await svc.homeParcelAct(dev, 'collect', {
      ...sign,
      clientRef: cref(),
      recordedAt: myt(TODAY, '10:00'),
      parcelId: a.parcelId!,
      collectedByRole: 'resident',
      collectedByName: 'Sample Owner',
    });
    expect(late.events[0].event).toBe('exception');
    expect(late.events[0].note).toMatch(/Collected twice/);
    // A wrong hand-over reopened in the same shift puts it back on the shelf.
    await expect(svc.homeParcelAct(dev, 'correct', { ...sign, clientRef: cref(), parcelId: 'ph-a' })).rejects.toThrow(
      /Write what went wrong/,
    );
    await svc.homeParcelAct(dev, 'correct', {
      ...sign,
      clientRef: cref(),
      parcelId: 'ph-a',
      note: 'Gave it to the wrong unit, taken back',
    });
    expect((await svc.homeParcelsOf(ds.sites.find((x) => x.id === a.siteId)!)).find((p) => p.homeId === 'ph-a')?.status).toBe('on_shelf');
    await svc.homeParcelAct(dev, 'collect', {
      ...sign,
      clientRef: cref(),
      parcelId: 'ph-a',
      collectedByRole: 'resident',
      collectedByName: 'Sample Owner',
    });
    clock.now = myt('2026-12-06', '08:00');
    await expect(
      svc.homeParcelAct(dev, 'correct', { ...sign, clientRef: cref(), parcelId: 'ph-a', note: 'Too late to reopen' }),
    ).rejects.toThrow(/shift is over/);
    const b = (await parcelIn()).events[0];
    await svc.homeParcelAct(dev, 'lock', { ...sign, clientRef: cref(), parcelId: b.parcelId! });
    await expect(
      svc.homeParcelAct(dev, 'collect', {
        ...sign,
        clientRef: cref(),
        parcelId: b.parcelId!,
        collectedByRole: 'resident',
        collectedByName: 'Sample Owner',
      }),
    ).rejects.toThrow(/locked/);
  });

  it('shift count must cover every parcel; a missing one reaches the OM; return to courier', async () => {
    const { svc, dev, sign, parcelIn, outbox, ds } = await withRoll();
    const a = (await parcelIn()).events[0];
    const b = (await parcelIn()).events[0];
    await expect(svc.homeParcelAct(dev, 'count', { ...sign, clientRef: cref(), confirmed: [a.parcelId!] })).rejects.toThrow(/every parcel/);
    const c = await svc.homeParcelAct(dev, 'count', { ...sign, clientRef: cref(), confirmed: [a.parcelId!], missing: [b.parcelId!] });
    expect(c.events[0].shiftCount).toEqual({ expected: 2, confirmed: 1, missing: [b.parcelId] });
    expect((outbox().at(-1)!.envelope.payload as { parcelId: unknown }).parcelId).toBeNull();
    const site = ds.sites.find((s) => s.id === a.siteId)!;
    const om = ds.users.find((u) => u.opsTier === 'om' && u.siteIds?.includes(site.id)) ?? ds.users.find((u) => u.id === 'u-om-klang')!;
    const items = await svc.homeParcelHomeItems(await svc.user(om.id));
    expect(items.some((i) => /hilang/.test(i.title))).toBe(true);
    await expect(
      svc.homeParcelAct(dev, 'return', { ...sign, clientRef: cref(), parcelIds: [a.parcelId!], courierName: 'Sample Courier' }),
    ).rejects.toThrow(/slip/);
    const ret = await svc.homeParcelAct(dev, 'return', {
      ...sign,
      clientRef: cref(),
      parcelIds: [a.parcelId!, b.parcelId!],
      courierName: 'Sample Courier',
      photo: { image: jpeg(99), lat: site.lat, lng: site.lng, accuracyM: 8 },
    });
    expect(ret.events.map((e) => e.event)).toEqual(['returned', 'returned']);
    // Saved once by its device reference.
    const again = await svc.homeParcelAct(dev, 'return', {
      ...sign,
      clientRef: ret.events[0].clientRef,
      parcelIds: [a.parcelId!],
      courierName: 'Sample Courier',
      photo: { image: jpeg(100), lat: site.lat, lng: site.lng, accuracyM: 8 },
    });
    expect(again.resent).toBe(true);
  });
});
