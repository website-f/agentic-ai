// The Prima Home gate on the site device (docs/prima-home/04; Fauzan, 5 Dec 2026 "Go"). Synthetic data only, in memory.
import { describe, expect, it } from 'vitest';
import { AccessDenied, MemoryStore, PrimaService, demoPin, generateDataset, myt, type PrimaHomeSite } from '../src';

const TODAY = '2026-12-05';
const NOW = myt(TODAY, '10:30');
const jpeg = (n: number) => `data:image/jpeg;base64,${Buffer.from(`synthetic gate screen photo ${n}`).toString('base64')}`;
let seq = 0;
const cref = () => `ph-scr-${String(++seq).padStart(6, '0')}`;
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
    id: 'gr-ph-scr',
    userId: 'u-primahome-link',
    companyId: site.companyId,
    scope: 'monitor',
    basis: 'Synthetic test',
    validFrom: TODAY,
    validTo: '2027-12-31',
  } as (typeof ds.grants)[number]);
  svc.primaHomeInKeys = [
    {
      keyId: 'ph-test-in-scr',
      secret: 'x'.repeat(40),
      companyId: site.companyId,
      sites: [{ siteId: site.id, estateId: 'est-sasa' }],
      notAfter: null,
    },
  ];
  ds.primaHomeSites.push({
    id: 'phs-SCREENSX',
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
    const r = await svc.primaHome.receive(link, 'ph-test-in-scr', {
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
          keyId: 'ph-test-in-scr',
          payload,
        },
      ],
    });
    return r.results[0];
  };
  return { ds, svc, clock, dev, site, sign, photo, send };
}

const nowMs = Date.parse(NOW);
const pass = (id: string, over: Record<string, unknown> = {}) => ({
  passId: id,
  unitLabel: 'B-12-03',
  guestName: 'Sample Guest',
  plate: 'WXY1234',
  purpose: 'Dinner',
  kind: 'guest',
  validFrom: iso(nowMs - 3_600_000),
  validTo: iso(nowMs + 6 * 3_600_000),
  entriesAllowed: 1,
  qrKeyId: 'qk-2026a',
  rotationSeed: 'c2VlZC1zZWVkLXNlZWQtc2VlZA',
  codeSalt: 'salt-1',
  codeHash: 'a'.repeat(64),
  flags: ['UNIT_AWAY'],
  ...over,
});
const visitor = (over: Record<string, unknown> = {}) => ({
  name: 'Sample Guest',
  idKind: 'driving_licence' as const,
  idLast4: '5678',
  idRead: 'scan' as const,
  host: '',
  purpose: 'Dinner',
  face: { score: 0.93, live: true },
  ...over,
});

describe('Prima Home gate screens', () => {
  it('the device holds passes, keys, the roll and rules; a bad payload is held; revisions 1, 3, 2 keep 3', async () => {
    const { svc, dev, send } = await setup();
    expect((await send('pass.upserted', 'p1', pass('p1'))).status).toBe('saved');
    expect((await send('pass.upserted', 'p1', pass('p1', { guestName: 'Third Revision' }), 3)).status).toBe('saved');
    expect((await send('pass.upserted', 'p1', pass('p1', { guestName: 'Second Revision' }), 2)).status).toBe('stale');
    expect((await send('pass.upserted', 'p2', pass('p2', { codeHash: 'nothex' }))).reason).toBe('bad_payload');
    await send('passkeys.update', 'keys', {
      keys: [{ qrKeyId: 'qk-2026a', alg: 'Ed25519', publicKey: 'AAAA', validFrom: iso(nowMs - 86_400_000) }],
    });
    await send('units.roll', 'roll', {
      units: [
        { unitLabel: 'B-12-03', noApp: false, empty: false, plates: ['VAB1'] },
        { unitLabel: 'C-1-1', noApp: true, empty: true },
      ],
      serviceVehicles: [{ name: 'Sample Water Co', plate: 'WTR1' }],
      services: ['gate', 'parcels'],
    });
    await send('unit.rule', 'rule-B', { unitLabel: 'B-12-03', rule: 'let_riders_in', on: true });
    const s = await svc.primaHomeGateSync(dev);
    if (!s.on) throw new Error('off');
    expect(s.passes.map((p) => [p.passId, p.guestName])).toEqual([['p1', 'Third Revision']]);
    expect(s.passes[0].flags).toEqual(['UNIT_AWAY']);
    expect(s.keys[0].qrKeyId).toBe('qk-2026a');
    expect(s.units.find((u) => u.unitLabel === 'C-1-1')).toMatchObject({ noApp: true, empty: true });
    expect(s.serviceVehicles).toEqual([{ name: 'Sample Water Co', plate: 'WTR1' }]);
    expect(s.rules).toEqual([{ unitLabel: 'B-12-03', rule: 'let_riders_in', on: true }]);
  });

  it('a cancelled, used-up or other-unit pass is refused online; an offline entry is kept and flagged', async () => {
    const { svc, clock, dev, sign, photo, send } = await setup();
    await send('pass.upserted', 'p1', pass('p1'));
    const home = (over: Record<string, unknown> = {}) => ({
      unitLabel: 'B-12-03',
      passId: 'p1',
      peopleCount: 1,
      visitKind: 'guest' as const,
      qr: 'valid' as const,
      handlingMs: 6200,
      ...over,
    });
    await expect(
      svc.gateIn(dev, {
        ...sign,
        kind: 'visitor',
        clientRef: cref(),
        visitor: visitor(),
        photo: photo(1),
        home: home({ unitLabel: 'A-1-1' }),
      }),
    ).rejects.toThrow(/another unit/);
    await expect(
      svc.gateIn(dev, {
        ...sign,
        kind: 'visitor',
        clientRef: cref(),
        visitor: visitor({ name: 'Somebody Else' }),
        photo: photo(2),
        home: home(),
      }),
    ).rejects.toThrow(/differs from the pass/);
    const ok = await svc.gateIn(dev, { ...sign, kind: 'visitor', clientRef: cref(), visitor: visitor(), photo: photo(3), home: home() });
    expect(ok.entry.home!.handlingMs).toBe(6200);
    await expect(
      svc.gateIn(dev, { ...sign, kind: 'visitor', clientRef: cref(), visitor: visitor(), photo: photo(4), home: home() }),
    ).rejects.toThrow(/has been used/);
    await send('pass.upserted', 'p9', pass('p9'));
    await send('pass.cancelled', 'p9', { passId: 'p9', reason: 'Host cancelled' });
    await expect(
      svc.gateIn(dev, { ...sign, kind: 'visitor', clientRef: cref(), visitor: visitor(), photo: photo(5), home: home({ passId: 'p9' }) }),
    ).rejects.toThrow(/cancelled/);
    // Saved offline 20 minutes ago, before the cancel reached the device: kept, flagged for the OM.
    const late = await svc.gateIn(dev, {
      ...sign,
      kind: 'visitor',
      clientRef: cref(),
      recordedAt: iso(Date.parse(clock.now) - 20 * 60_000),
      visitor: visitor(),
      photo: photo(6),
      home: home({ passId: 'p9', qr: 'offline_checked' }),
    });
    expect(late.entry.patterns).toContain('pass_not_valid_at_server');
    expect(late.entry.flags).toEqual(expect.arrayContaining(['SENT_LATER', 'PATTERN_FLAG']));
  });

  it('sends gate.entered without the guard and gate.exited with the count out', async () => {
    const { svc, ds, dev, sign, photo, send } = await setup();
    await send('pass.upserted', 'p1', pass('p1', { entriesAllowed: 2 }));
    const r = await svc.gateIn(dev, {
      ...sign,
      kind: 'visitor',
      clientRef: cref(),
      visitor: visitor(),
      vehicle: { plate: 'WXY 1234', plateRead: 'scan' },
      photo: photo(10),
      home: {
        unitLabel: 'B-12-03',
        passId: 'p1',
        peopleCount: 2,
        companions: [{ name: 'Sample Friend', idKind: 'mykad', idLast4: '1111' }],
        visitKind: 'guest',
        qr: 'valid',
        handlingMs: 8000,
      },
    });
    const entered = ds.primaHomeOutbox.find((m) => m.kind === 'gate.entered')!;
    const text = JSON.stringify(entered.envelope);
    expect(text).not.toContain(sign.staffNo);
    expect(text).not.toContain('inBy');
    expect(entered.envelope.payload).toMatchObject({
      gateRef: r.entry.ref,
      passId: 'p1',
      unitLabel: 'B-12-03',
      visitorName: 'Sample Guest',
      plate: 'WXY1234',
      idLast4: '5678',
      peopleCount: 2,
      qr: 'valid',
      handlingMs: 8000,
      sentLate: false,
    });
    expect(entered.envelope.payload.companions).toEqual([{ name: 'Sample Friend', idKind: 'mykad', idLast4: '1111' }]);
    await svc.gateOut(dev, r.entry.id, { ...sign, peopleCountOut: 2 });
    const exited = ds.primaHomeOutbox.find((m) => m.kind === 'gate.exited')!;
    expect(exited.envelope.payload).toMatchObject({ gateRef: r.entry.ref, peopleCountOut: 2 });
    expect(exited.revision).toBe(2);
  });

  it('a walk-in waits for the household: the first answer stands, an answer after expiry is ignored', async () => {
    const { svc, ds, clock, dev, sign, photo, send } = await setup();
    const ask = await svc.gateWalkinAsk(dev, {
      ...sign,
      clientRef: cref(),
      unitLabel: 'B-12-03',
      visitorName: 'Sample Walker',
      purpose: 'Delivery of furniture',
      idKind: 'mykad',
      idLast4: '900101145678',
      peopleCount: 1,
      photo: photo(20),
    });
    const out = ds.primaHomeOutbox.find((m) => m.kind === 'walkin.request')!;
    expect(out.urgent).toBe(true);
    expect(out.envelope.payload).toMatchObject({ requestId: ask.requestId, unitLabel: 'B-12-03', idRecorded: true, idLast4: '5678' });
    expect(JSON.stringify(out.envelope.payload)).not.toContain('900101');
    await send('walkin.answer', ask.requestId, {
      requestId: ask.requestId,
      answer: 'yes',
      answeredByRole: 'tenant',
      answeredAt: iso(Date.parse(clock.now)),
    });
    await send('walkin.answer', `${ask.requestId}-b`, {
      requestId: ask.requestId,
      answer: 'no',
      answeredByRole: 'owner',
      answeredAt: iso(Date.parse(clock.now) + 1000),
    });
    const s = await svc.primaHomeGateSync(dev);
    if (!s.on) throw new Error('off');
    const a = s.walkinAnswers.find((x) => x.requestId === ask.requestId)!;
    expect(a.answer).toBe('yes');
    expect(a.later).toHaveLength(1);
    const e = await svc.gateIn(dev, {
      ...sign,
      kind: 'visitor',
      clientRef: cref(),
      visitor: visitor({ name: 'Sample Walker', idLast4: '5678', idKind: 'mykad' }),
      photo: photo(21),
      home: { unitLabel: 'B-12-03', requestId: ask.requestId, answer: 'yes', peopleCount: 1, visitKind: 'guest' },
    });
    expect(e.entry.home!.answeredByRole).toBe('tenant');
    // A second walk-in whose yes arrives after the request ran out.
    const ask2 = await svc.gateWalkinAsk(dev, {
      ...sign,
      clientRef: cref(),
      unitLabel: 'B-12-03',
      visitorName: 'Late Answer',
      purpose: 'Visit',
      peopleCount: 1,
      photo: photo(22),
    });
    clock.now = iso(Date.parse(NOW) + 10 * 60_000);
    await send('walkin.answer', ask2.requestId, { requestId: ask2.requestId, answer: 'yes', answeredAt: clock.now });
    await expect(
      svc.gateIn(dev, {
        ...sign,
        kind: 'visitor',
        clientRef: cref(),
        visitor: visitor({ name: 'Late Answer' }),
        photo: photo(23),
        home: { unitLabel: 'B-12-03', requestId: ask2.requestId, answer: 'yes', peopleCount: 1, visitKind: 'guest' },
      }),
    ).rejects.toThrow(/No yes/);
    // Call the unit: the masked call is Prima Home's; the device never sees a number.
    await svc.gateCallRequest(dev, { requestId: ask2.requestId, unitLabel: 'B-12-03' });
    expect(ds.primaHomeOutbox.find((m) => m.kind === 'call.request')!.envelope.payload).toEqual({
      requestId: ask2.requestId,
      unitLabel: 'B-12-03',
    });
    await send('call.placed', `${ask2.requestId}-call`, { requestId: ask2.requestId, unitLabel: 'B-12-03', outcome: 'answered_yes' });
    const s2 = await svc.primaHomeGateSync(dev);
    if (!s2.on) throw new Error('off');
    expect(s2.calls[0]).toMatchObject({ requestId: ask2.requestId, outcome: 'answered_yes' });
  });

  it('riders under a standing rule get the site’s minutes; overstays are flagged once and reach the OM', async () => {
    const { svc, ds, clock, dev, sign, photo, send } = await setup();
    await expect(
      svc.gateIn(dev, {
        ...sign,
        kind: 'visitor',
        clientRef: cref(),
        visitor: visitor({ name: 'Sample Rider' }),
        photo: photo(30),
        home: { unitLabel: 'B-12-03', answer: 'standing_rule', peopleCount: 1, visitKind: 'rider' },
      }),
    ).rejects.toThrow(/standing rule/);
    await send('unit.rule', 'rule-B', { unitLabel: 'B-12-03', rule: 'let_riders_in', on: true });
    const r = await svc.gateIn(dev, {
      ...sign,
      kind: 'visitor',
      clientRef: cref(),
      visitor: visitor({ name: 'Sample Rider' }),
      photo: photo(31),
      home: { unitLabel: 'B-12-03', answer: 'standing_rule', peopleCount: 1, visitKind: 'rider' },
    });
    expect(r.entry.home!.timeAllowedMin).toBe(20);
    clock.now = iso(Date.parse(NOW) + 25 * 60_000);
    const s = await svc.primaHomeGateSync(dev);
    if (!s.on) throw new Error('off');
    expect(s.stillInside.find((x) => x.id === r.entry.id)!.overstay).toBe(true);
    expect(ds.gateEntries.find((g) => g.id === r.entry.id)!.flags.filter((f) => f === 'OVERSTAY')).toHaveLength(1);
    await svc.primaHomeGateSync(dev);
    expect(ds.gateEntries.find((g) => g.id === r.entry.id)!.flags.filter((f) => f === 'OVERSTAY')).toHaveLength(1);
    const items = await svc.gateHomeHomeItems(await svc.user('u-om-klang'));
    expect(items.some((x) => /melebihi masa/.test(x.title))).toBe(true);
  });

  it('goods leaving need a goods-out pass or a call first; patterns flag but never refuse', async () => {
    const { svc, dev, sign, photo, send, clock } = await setup();
    await send('units.roll', 'roll', { units: [{ unitLabel: 'C-1-1', noApp: true, empty: true }] });
    clock.now = myt(TODAY, '02:10');
    const night = await svc.gateIn(dev, {
      ...sign,
      kind: 'vehicle',
      clientRef: cref(),
      vehicle: { plate: 'LORRY 1', plateRead: 'scan' },
      photo: photo(40),
      home: { unitLabel: 'C-1-1', answer: 'no_answer', peopleCount: 1, visitKind: 'contractor' },
    });
    expect(night.entry.patterns).toEqual(expect.arrayContaining(['night_entry', 'unit_empty_or_away']));
    await expect(svc.gateOut(dev, night.entry.id, { ...sign, goodsOut: { what: 'Sofa and two boxes' } })).rejects.toThrow(
      /whom you called/,
    );
    const out = await svc.gateOut(dev, night.entry.id, {
      ...sign,
      goodsOut: { what: 'Sofa and two boxes', calledWho: 'Office, Puan Sample' },
    });
    expect(out.home!.goodsOut).toEqual({ passId: null, calledWho: 'Office, Puan Sample', what: 'Sofa and two boxes' });
  });

  it('the OM sets the site’s gate settings and main device; another device is read-only', async () => {
    const { svc, ds, dev, sign, photo, site } = await setup();
    const om = await svc.user('u-om-klang');
    await expect(svc.gateSettingsSet(await svc.user('u-cm-sasa'), site.id, { riderMinutes: 30 })).rejects.toBeInstanceOf(AccessDenied);
    const other = { ...dev, id: 'u-dev-sasa-spare', name: 'Spare device' };
    ds.users.push(other);
    await svc.gateSettingsSet(om, site.id, {
      primaryGateDeviceId: dev.id,
      riderMinutes: 30,
      noAnswerRule: 'turn_back',
      callbacks: [{ id: '', name: 'TNB office', org: 'TNB', phone: '03-1234 5678' }],
    });
    const s = await svc.primaHomeGateSync(other);
    if (!s.on) throw new Error('off');
    expect(s.primary).toBe(false);
    expect(s.callbackPhones).toEqual([]);
    await expect(
      svc.gateIn(other, {
        ...sign,
        kind: 'visitor',
        clientRef: cref(),
        visitor: visitor(),
        photo: photo(50),
        home: { unitLabel: 'B-12-03', answer: 'no_answer', peopleCount: 1, visitKind: 'guest' },
      }),
    ).rejects.toThrow(/main gate device/);
    await expect(
      svc.gateIn(dev, {
        ...sign,
        kind: 'visitor',
        clientRef: cref(),
        visitor: visitor(),
        photo: photo(51),
        home: { unitLabel: 'B-12-03', answer: 'no_answer', peopleCount: 1, visitKind: 'guest' },
      }),
    ).rejects.toThrow(/turn back/);
    await svc.gateSettingsSet(om, site.id, { noAnswerRule: 'lobby' });
    const cb = ds.gateSiteSettings[0].callbacks[0];
    await expect(
      svc.gateIn(dev, {
        ...sign,
        kind: 'visitor',
        clientRef: cref(),
        visitor: visitor({ name: 'Meter Reader' }),
        photo: photo(52),
        home: {
          unitLabel: 'B-12-03',
          answer: 'no_answer',
          peopleCount: 1,
          visitKind: 'contractor',
          callback: { contactId: 'cb-nope', answer: 'x y' },
        },
      }),
    ).rejects.toThrow(/call-back list/);
    const c = await svc.gateIn(dev, {
      ...sign,
      kind: 'visitor',
      clientRef: cref(),
      visitor: visitor({ name: 'Meter Reader' }),
      photo: photo(53),
      home: {
        unitLabel: 'B-12-03',
        answer: 'no_answer',
        peopleCount: 1,
        visitKind: 'contractor',
        callback: { contactId: cb.id, answer: 'TNB confirmed the job' },
      },
    });
    expect(c.entry.home!.callback).toEqual({ contactId: cb.id, name: 'TNB office', answer: 'TNB confirmed the job' });
    expect(ds.gateSiteSettings[0].history).toHaveLength(2);
    expect(
      (await svc.primaHomeGateSync(dev)).on &&
        ((await svc.primaHomeGateSync(dev)) as { callbackPhones: { phone: string }[] }).callbackPhones[0].phone,
    ).toBe('03-1234 5678');
  });

  it('the OM records the daily gate check and the weekly spot check, once each', async () => {
    const { svc, clock, dev, sign, photo, site } = await setup();
    clock.now = myt('2026-12-01', '10:00');
    await svc.gateIn(dev, {
      ...sign,
      kind: 'visitor',
      clientRef: cref(),
      visitor: visitor(),
      photo: photo(60),
      home: { unitLabel: 'B-12-03', answer: 'no_answer', peopleCount: 1, visitKind: 'guest' },
    });
    clock.now = NOW;
    const om = await svc.user('u-om-klang');
    await expect(svc.gateDayCheck(om, site.id, { date: '2026-12-01', barrierOpenings: 9 })).rejects.toThrow(/differs/);
    const d = await svc.gateDayCheck(om, site.id, { date: '2026-12-01', barrierOpenings: 9, note: 'Barrier opened for residents too' });
    expect(d.counts).toMatchObject({ entries: 1, exits: 0, barrierOpenings: 9 });
    await expect(svc.gateDayCheck(om, site.id, { date: '2026-12-01', barrierOpenings: 1 })).rejects.toThrow(/already/);
    const sample = await svc.gateSpotSample(om, site.id, '2026-12-01');
    expect(sample.entries).toHaveLength(1);
    await expect(
      svc.gateSpotCheck(om, site.id, {
        week: sample.week,
        results: [{ gateEntryId: sample.entries[0].id, ref: '', photoOk: true, idOk: true, answerOk: false, timeOutOk: true, note: '' }],
      }),
    ).rejects.toThrow(/what is wrong/);
    const spot = await svc.gateSpotCheck(om, site.id, {
      week: sample.week,
      results: [
        {
          gateEntryId: sample.entries[0].id,
          ref: '',
          photoOk: true,
          idOk: true,
          answerOk: false,
          timeOutOk: true,
          note: 'No answer recorded with the office',
        },
      ],
    });
    expect(spot.sample[0].answerOk).toBe(false);
    await expect(
      svc.gateDayCheck(await svc.user('u-cm-sasa'), site.id, { date: '2026-12-02', barrierOpenings: null }),
    ).rejects.toBeInstanceOf(AccessDenied);
    const board = await svc.gateScreensBoard(om, site.id);
    expect(board.checks).toHaveLength(2);
  });
});
