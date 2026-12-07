// Prima Home estate life on the site device (link additions 14 to 23, Build 2; Fauzan, 5 Dec 2026 "Go").
// Synthetic data only, in memory.
import { describe, expect, it } from 'vitest';
import {
  MemoryStore,
  PrimaService,
  demoPin,
  findNeverSendKey,
  generateDataset,
  gateKit,
  homeEstateRoll,
  myt,
  type ClientAccount,
  type PrimaHomeSite,
} from '../src';

const TODAY = '2026-12-05';
const NOW = myt(TODAY, '10:30');
const jpeg = (n: number) => `data:image/jpeg;base64,${Buffer.from(`synthetic estate photo ${n}`).toString('base64')}`;
let seq = 0;
const cref = () => `ph-est-${String(++seq).padStart(6, '0')}`;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
const iso = (ms: number) => new Date(ms).toISOString();
const ALL_DUTIES = ['returns', 'lobby_food', 'lost_found', 'parking', 'facility_checkin'];

async function setup(duties: string[] = ALL_DUTIES, landed: Record<string, unknown> | null = null) {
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
    id: 'gr-ph-est',
    userId: 'u-primahome-link',
    companyId: site.companyId,
    scope: 'monitor',
    basis: 'Synthetic test',
    validFrom: TODAY,
    validTo: '2027-12-31',
  } as (typeof ds.grants)[number]);
  svc.primaHomeInKeys = [
    {
      keyId: 'ph-test-in-est',
      secret: 'x'.repeat(40),
      companyId: site.companyId,
      sites: [{ siteId: site.id, estateId: 'est-sasa' }],
      notAfter: null,
    },
  ];
  ds.primaHomeSites.push({
    id: 'phs-ESTATEXX',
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
    const r = await svc.primaHome.receive(link, 'ph-test-in-est', {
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
          keyId: 'ph-test-in-est',
          payload,
        },
      ],
    });
    return r.results[0];
  };
  await send('units.roll', 'roll', {
    units: [
      { unitLabel: 'B-12-03', block: 'B', floor: '12' },
      { unitLabel: 'A-1-1', block: 'A', floor: '1' },
    ],
    gates: [
      { name: 'Main gate', kind: 'gate', secondCheck: false },
      { name: 'Lobby B', kind: 'lobby', secondCheck: true },
    ],
    visitorBays: 20,
    guardDuties: duties,
    landed,
  });
  const act = (op: Parameters<PrimaService['homeEstateAct']>[1], over: Record<string, unknown> = {}) =>
    svc.homeEstateAct(dev, op, { ...sign, clientRef: cref(), ...over });
  const out = (kind: string) => ds.primaHomeOutbox.filter((r) => r.kind === kind).map((r) => r.envelope.payload as Record<string, unknown>);
  return { ds, svc, clock, dev, site, sign, guard, photo, send, act, out };
}

describe('Prima Home estate life (link additions 14 to 23)', () => {
  it('reads the roll: gates, visitor bays, the agreed jobs and landed rules', async () => {
    const { ds, site, svc, dev } = await setup(['returns', 'not_a_duty'], {
      boomFrom: '22:00',
      boomTo: '06:00',
      selfServiceLane: true,
      neverRefuse: false,
    });
    const roll = homeEstateRoll(ds.primaHomeInbox.filter((r) => r.siteId === site.id));
    expect(roll.gates.map((g) => g.name)).toEqual(['Main gate', 'Lobby B']);
    expect(roll.visitorBays).toBe(20);
    expect(roll.guardDuties).toEqual(['returns']);
    // B33: never refuse in a landed estate, whatever the flag says.
    expect(roll.landed).toMatchObject({ boomFrom: '22:00', selfServiceLane: true, neverRefuse: true });
    const s = await svc.primaHomeGateSync(dev);
    if (!s.on) throw new Error('off');
    expect(s.estate.guardDuties).toEqual(['returns']);
  });

  it('holds a message for a job the OM has not agreed, and refuses the device step', async () => {
    const { send, act } = await setup(['returns']);
    const b = await send('booking.upserted', 'booking:b1', {
      bookingId: 'b1',
      facility: 'BBQ pit 2',
      unitLabel: 'B-12-03',
      startsAt: myt(TODAY, '18:00'),
      endsAt: myt(TODAY, '22:00'),
      guests: 10,
      qrToken: 'tok',
    });
    expect(b).toMatchObject({ status: 'held', reason: 'duty_not_agreed' });
    await expect(act('lobby_food', { unitLabel: 'B-12-03' })).rejects.toThrow(/not a job agreed/);
    expect((await send('booking.upserted', 'booking:b2', { bookingId: 'b2', facility: '', unitLabel: 'B-12-03' })).reason).toBe(
      'bad_payload',
    );
  });

  it('checks in a facility booking once and sends booking.checked_in without the guard', async () => {
    const { send, act, out, sign, guard, svc, dev } = await setup();
    expect(
      (
        await send('booking.upserted', 'booking:b1', {
          bookingId: 'b1',
          facility: 'BBQ pit 2',
          unitLabel: 'B-12-03',
          startsAt: myt(TODAY, '11:00'),
          endsAt: myt(TODAY, '14:00'),
          guests: 10,
          qrToken: 'tok-b1',
        })
      ).status,
    ).toBe('saved');
    const r = await act('booking_checkin', { bookingId: 'b1' });
    expect(r.resent).toBe(false);
    expect(out('booking.checked_in')).toEqual([expect.objectContaining({ bookingId: 'b1', byRole: 'guard' })]);
    expect(JSON.stringify(out('booking.checked_in'))).not.toContain(sign.staffNo);
    expect(JSON.stringify(out('booking.checked_in'))).not.toContain(guard.name);
    await expect(act('booking_checkin', { bookingId: 'b1' })).rejects.toThrow(/already checked in/);
    // The same device step sent twice is saved once.
    const again = await svc.homeEstateAct(dev, 'booking_checkin', { ...sign, clientRef: r.event.clientRef!, bookingId: 'b1' });
    expect(again.resent).toBe(true);
    await send('booking.cancelled', 'booking:b1:x', { bookingId: 'b1', reason: 'rain' });
    const s = await svc.primaHomeGateSync(dev);
    if (!s.on) throw new Error('off');
    expect(s.estate.bookings[0].status).toBe('cancelled');
  });

  it('takes a courier return in, then out only on the code; the code is never sent or kept', async () => {
    const { send, act, out, svc, dev } = await setup();
    const codeHash = await gateKit.hashPassCode('ret-salt', '731940');
    expect(
      (
        await send('return.upserted', 'return:r1', {
          returnId: 'r1',
          unitLabel: 'B-12-03',
          courier: 'J&T',
          trackingNo: 'JT123',
          codeSalt: 'ret-salt',
          codeHash,
        })
      ).status,
    ).toBe('saved');
    await expect(act('return_collected', { returnId: 'r1', codeChecked: true })).rejects.toThrow(/not left this return/);
    await act('return_dropped', { returnId: 'r1' });
    await expect(act('return_collected', { returnId: 'r1' })).rejects.toThrow(/code first/);
    await act('return_collected', { returnId: 'r1', codeChecked: true });
    expect(out('return.event').map((p) => p.step)).toEqual(['dropped', 'collected']);
    const s = await svc.primaHomeGateSync(dev);
    if (!s.on) throw new Error('off');
    expect(s.estate.returns[0]).toMatchObject({ status: 'collected', codeHash });
    expect(JSON.stringify(s.estate)).not.toContain('731940');
  });

  it('food at the lobby, a parked car and a found item go out with photo references only', async () => {
    const { act, out, photo, ds } = await setup();
    await act('lobby_food', { unitLabel: 'B-12-03', note: 'GrabFood, nasi lemak' });
    await expect(act('lobby_food', { unitLabel: 'Z-9-9' })).rejects.toThrow(/unit from the list/);
    await expect(act('parking_offence', { plate: 'WXY 1234', place: 'Fire lane' })).rejects.toThrow(/photo/);
    const pk = await act('parking_offence', { plate: 'wxy 1234', place: 'Fire lane', photo: photo(1) });
    expect(out('parking.offence')[0]).toMatchObject({ plate: 'WXY1234', place: 'Fire lane', photoRef: `ps-photo:${pk.event.photoId}` });
    expect(ds.evidencePhotos.find((p) => p.id === pk.event.photoId)?.homeEstateEventId).toBe(pk.event.id);
    const found = await act('lost_item', { step: 'posted', title: 'Black wallet', place: 'Lobby B', photo: photo(2) });
    expect(out('lost.item')[0]).toMatchObject({ itemId: null, step: 'posted', title: 'Black wallet' });
    await act('lost_item', { step: 'returned', itemId: found.event.subjectId, signedName: 'Owner Name' });
    await expect(act('lost_item', { step: 'received', itemId: 'nope' })).rejects.toThrow(/Lost item/);
    for (const k of ['lobby.food', 'parking.offence', 'lost.item']) for (const p of out(k)) expect(findNeverSendKey(p)).toBeNull();
  });

  it('runs a fire roll call: the guard asks, Prima Home starts it (urgent message), the guard marks units', async () => {
    const { send, act, out, svc, dev, ds, site } = await setup([]);
    await act('rollcall_start', { blocks: ['B'], reason: 'Fire alarm level 12', drill: false });
    expect(out('rollcall.start')).toEqual([{ blocks: ['B'], reason: 'Fire alarm level 12', drill: false, source: 'guard' }]);
    let s = await svc.primaHomeGateSync(dev);
    if (!s.on) throw new Error('off');
    expect(s.estate.rollCall).toMatchObject({ waiting: true, blocks: ['B'] });
    expect(
      (await send('rollcall.started', 'rc:1', { rollCallId: 'rc1', blocks: ['B'], reason: 'Fire alarm', drill: false, startedAt: NOW }))
        .status,
    ).toBe('saved');
    expect(ds.siteDispatches.filter((d) => d.siteId === site.id && d.origin === 'home_estate' && d.level === 'urgent')).toHaveLength(1);
    await send(
      'rollcall.status',
      'rc:1:status',
      { rollCallId: 'rc1', units: [{ unitLabel: 'B-12-03', block: 'B', floor: '12', answer: 'no_answer', mayNeedHelp: true }] },
      2,
    );
    await expect(act('rollcall_start', { blocks: ['B'], reason: 'again', drill: false })).rejects.toThrow(/already running/);
    await act('rollcall_mark', { rollCallId: 'rc1', unitLabel: 'B-12-03', answer: 'safe', peopleCount: 3 });
    expect(out('rollcall.mark')).toEqual([
      expect.objectContaining({ rollCallId: 'rc1', unitLabel: 'B-12-03', answer: 'safe', peopleCount: 3 }),
    ]);
    s = await svc.primaHomeGateSync(dev);
    if (!s.on) throw new Error('off');
    expect(s.estate.rollCall).toMatchObject({
      rollCallId: 'rc1',
      waiting: false,
      units: [expect.objectContaining({ mayNeedHelp: true })],
      marked: [expect.objectContaining({ answer: 'safe' })],
    });
    await send('rollcall.ended', 'rc:1:end', { rollCallId: 'rc1', endedAt: NOW });
    s = await svc.primaHomeGateSync(dev);
    if (!s.on) throw new Error('off');
    expect(s.estate.rollCall).toBeNull();
    await expect(act('rollcall_mark', { rollCallId: 'rc1', unitLabel: 'B-12-03', answer: 'safe' })).rejects.toThrow(/not running/);
  });

  it('a repair emergency opens a P2 case and an urgent device message; guards do not repair', async () => {
    const { send, ds, site } = await setup();
    const r = await send('resident.report', 'report:e1', {
      reportId: 'e1',
      kind: 'repair_emergency',
      emergency: 'lift_trapped',
      place: 'Lift 2, Block B',
      text: 'Two people stuck',
      unitLabel: 'B-12-03',
      at: NOW,
    });
    expect(r.status).toBe('saved');
    const c = ds.cases.find((x) => x.homeReport?.reportId === 'e1')!;
    expect(c).toMatchObject({ severity: 'P2', title: expect.stringContaining('trapped in a lift') });
    const d = ds.siteDispatches.find((x) => x.siteId === site.id && x.origin === 'home_estate')!;
    expect(d.message).toMatch(/Do not repair it yourself/);
    expect(
      (await send('resident.report', 'report:e2', { reportId: 'e2', kind: 'repair_emergency', place: 'Lobby', text: 'x', at: NOW })).reason,
    ).toBe('bad_payload');
  });

  it("a resident's thanks goes on the record of the guard clocked in then", async () => {
    const { send, ds, site, guard, svc } = await setup();
    ds.attendance.push({
      id: 'att-thx-1',
      companyId: site.companyId,
      siteId: site.id,
      shiftId: null,
      personId: guard.id,
      deviceId: 'd',
      clockIn: myt(TODAY, '07:00'),
      clockOut: null,
      lat: null,
      lng: null,
      distanceM: null,
      photo: false,
      flags: [],
      locked: false,
    });
    expect(
      (
        await send('guard.thanks', 'thanks:t1', {
          thanksId: 't1',
          about: 'visit',
          happenedAt: myt(TODAY, '09:00'),
          text: 'Very helpful with my parents',
          unitLabel: 'B-12-03',
        })
      ).status,
    ).toBe('saved');
    const row = ds.homeEstateEvents.find((e) => e.op === 'thanks')!;
    expect(row.by).toMatchObject({ personId: guard.id, staffNo: guard.staffNo });
    expect(row.keepUntil).toBeNull();
    const board = await svc.homeThanksBoard(await svc.user('u-om-klang'), site.id);
    expect(board.thanks[0]).toMatchObject({ text: 'Very helpful with my parents', guard: `${guard.name} (${guard.staffNo})` });
  });

  it('a guarding change request is answered back: in review on arrival, agreed or declined when closed', async () => {
    const { ds, site, send, svc, out } = await setup();
    let account = ds.clientAccounts.find((a) => a.siteIds.includes(site.id) && a.stage !== 'ended');
    if (!account) {
      account = {
        id: 'ca-est',
        companyId: site.companyId,
        name: 'Sample Estate MC',
        siteIds: [site.id],
        stage: 'active',
        startedOn: '2026-01-01',
        contractEndsOn: null,
        onboarding: [],
        offboarding: null,
        offboardReason: null,
        contacts: [],
        reports: [],
        ratings: [],
      } as unknown as ClientAccount;
      ds.clientAccounts.push(account);
    }
    await send('guarding.change_request', 'gcr:r9', {
      requestId: 'r9',
      ref: 'GCR-9',
      kind: 'report_query',
      text: 'Why were two rounds missed on 3 Dec?',
    });
    const req = ds.clientAccounts.find((a) => a.id === account!.id)!.requests!.find((x) => x.id === 'ph-req-r9')!;
    expect(req.what).toMatch(/Question about a report.*\[ref GCR-9\]/);
    expect(out('guarding.answer')).toEqual([{ requestId: 'r9', status: 'in_review', text: 'Received by operations.' }]);
    await svc.closeClientRequest(await svc.user('u-om-klang'), account.id, req.id, {
      status: 'declined',
      outcome: 'Rounds were done; the scanner was faulty.',
    });
    expect(out('guarding.answer')[1]).toEqual({ requestId: 'r9', status: 'declined', text: 'Rounds were done; the scanner was faulty.' });
  });

  it('a landed estate never refuses entry at the gate', async () => {
    const { svc, dev, sign } = await setup(ALL_DUTIES, { boomFrom: null, boomTo: null, selfServiceLane: false });
    await expect(
      svc.gateRefuse(dev, { ...sign, clientRef: cref(), reason: 'household_no' as never, unitLabel: 'B-12-03' }),
    ).rejects.toThrow(/never refused/);
  });
});
