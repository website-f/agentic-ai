// Panic, alerts to the guard and the feed into CMS at a Prima Home site (docs/prima-home/06; Fauzan, 5 Dec 2026 "Go",
// "Proceed"). Synthetic data only, in memory.
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, demoPin, generateDataset, myt, type PrimaHomeSite } from '../src';
import { gateKit, type HomePanic } from '../src';

const TODAY = '2026-12-05';
const NOW = myt(TODAY, '10:30');
const jpeg = (n: number) => `data:image/jpeg;base64,${Buffer.from(`synthetic panic photo ${n}`).toString('base64')}`;
let seq = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
const iso = (ms: number) => new Date(ms).toISOString();
const plus = (at: string, sec: number) => iso(Date.parse(at) + sec * 1000);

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
    id: 'gr-ph-pnc',
    userId: 'u-primahome-link',
    companyId: site.companyId,
    scope: 'monitor',
    basis: 'Synthetic test',
    validFrom: TODAY,
    validTo: '2027-12-31',
  } as (typeof ds.grants)[number]);
  svc.primaHomeInKeys = [
    {
      keyId: 'ph-test-in-pnc',
      secret: 'x'.repeat(40),
      companyId: site.companyId,
      sites: [{ siteId: site.id, estateId: 'est-sasa' }],
      notAfter: null,
    },
  ];
  ds.primaHomeSites.push({
    id: 'phs-PANICSXX',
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
  const om = await svc.user('u-om-klang');
  const send = async (kind: string, subjectId: string, payload: Record<string, unknown>, revision = 1) => {
    const at = iso(Date.parse(clock.now));
    const r = await svc.primaHome.receive(link, 'ph-test-in-pnc', {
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
          keyId: 'ph-test-in-pnc',
          payload,
        },
      ],
    });
    return r.results[0];
  };
  const panic = (panicId: string, over: Record<string, unknown> = {}) =>
    send('panic.raised', `panic:${panicId}`, {
      panicId,
      unitLabel: 'B-12-03',
      residentName: 'Sample Resident',
      phoneMasked: '+60 12-xxx 0000',
      callRef: 'call-ref-1',
      place: { kind: 'common_area', label: 'Pool deck', lat: null, lng: null },
      silent: false,
      medicalNote: null,
      safeContact: 'call',
      pressedAt: clock.now,
      ...over,
    });
  const progress = () =>
    ds.primaHomeOutbox.filter((r) => r.kind === 'panic.progress').map((r) => r.envelope.payload as Record<string, unknown>);
  const panicOf = (panicId: string) => ds.homePanics.find((p) => p.panicId === panicId) as HomePanic;
  return { ds, svc, clock, dev, site, guard, sign, photo, send, link, om, panic, progress, panicOf };
}

describe('Prima Home panic, alerts and CMS', () => {
  it('a panic rings the device, opens a P1 case, sends received; the same panic twice is one alarm; CMS only when on', async () => {
    const { ds, svc, site, panic, progress, panicOf, om } = await setup();
    expect((await panic('pnc-1')).status).toBe('saved');
    const pn = panicOf('pnc-1');
    const d = ds.siteDispatches.find((x) => x.id === pn.dispatchId)!;
    expect(d).toMatchObject({ level: 'urgent', siteId: site.id, origin: 'home_panic', status: 'sent' });
    expect(d.message).toMatch(/Pool deck/);
    expect(ds.cases.find((c) => c.id === pn.caseId)).toMatchObject({ severity: 'P1', type: 'SOS' });
    expect(pn.alarmId).toBeNull();
    expect(ds.siteAlarms.filter((a) => a.source === 'prima-home')).toHaveLength(0);
    // The same panic again (a resend with a new message id and revision): still one alarm.
    await panic('pnc-1');
    expect(ds.homePanics.filter((p) => p.panicId === 'pnc-1')).toHaveLength(1);
    expect(ds.siteDispatches.filter((x) => x.origin === 'home_panic')).toHaveLength(1);
    expect(progress().map((p) => p.step)).toEqual(['received']);
    // CMS on for the site: the PANIC alarm carries the panic's id.
    await svc.gateSettingsSet(om, site.id, { homePanicToCms: true });
    await panic('pnc-2');
    const a = ds.siteAlarms.find((x) => x.id === panicOf('pnc-2').alarmId)!;
    expect(a).toMatchObject({ kind: 'PANIC', source: 'prima-home', cmsEventId: 'pnc-2' });
    // A test press rings marked TEST, with no case and nothing to CMS.
    await panic('pnc-t', { test: true, medicalNote: 'should not show' });
    const t = panicOf('pnc-t');
    expect(t).toMatchObject({ test: true, residentName: 'TEST', medicalNote: null, caseId: null, alarmId: null });
    expect(ds.siteDispatches.find((x) => x.id === t.dispatchId)!.title).toMatch(/^TEST/);
    // A bad payload is held for a person.
    expect(await panic('pnc-bad', { place: { kind: 'roof' } })).toMatchObject({ status: 'held', reason: 'bad_payload' });
  });

  it('nobody takes it: the patrol at 30 s, the OM (and CMS) at 60 s; several panics ring separately; steps carry roles only', async () => {
    const { ds, svc, clock, dev, link, om, sign, photo, panic, progress, panicOf } = await setup();
    await panic('pnc-a');
    await panic('pnc-b', { unitLabel: 'C-1-1' });
    expect(ds.siteDispatches.filter((x) => x.origin === 'home_panic' && x.status === 'sent')).toHaveLength(2);
    clock.now = plus(NOW, 31);
    await svc.homePanicSweep(link);
    expect(panicOf('pnc-a').escalation.secondAt).toBe(clock.now);
    expect(ds.cases.find((c) => c.id === panicOf('pnc-a').caseId)!.level).toBe('PATROL');
    clock.now = plus(NOW, 61);
    await svc.homePanicSweep(link);
    expect(ds.cases.find((c) => c.id === panicOf('pnc-a').caseId)!.level).toBe('OM');
    expect((await svc.homePanicHomeItems(om)).filter((i) => i.tag === 'Panik')).toHaveLength(2);
    // The guard takes pnc-a on the device; the sweep sees it; pnc-b is still ringing.
    const da = panicOf('pnc-a').dispatchId!;
    await svc.acknowledgeDispatch(dev, da, sign);
    await svc.homePanicSweep(link);
    expect(panicOf('pnc-a')).toMatchObject({ status: 'taken' });
    expect(panicOf('pnc-a').times.acknowledged).toBeTruthy();
    expect(panicOf('pnc-b').status).toBe('ringing');
    await svc.homePanicStep(dev, panicOf('pnc-a').id, 'on_the_way', sign);
    await svc.homePanicStep(dev, panicOf('pnc-a').id, 'arrived', sign);
    await expect(
      svc.homePanicStep(dev, panicOf('pnc-a').id, 'resolved', { ...sign, outcome: 'real', note: 'Resident fell, helped up' }),
    ).rejects.toThrow(/photo/);
    await svc.homePanicStep(dev, panicOf('pnc-a').id, 'resolved', {
      ...sign,
      outcome: 'real',
      note: 'Resident fell, helped up',
      photo: photo(1),
    });
    const done = panicOf('pnc-a');
    expect(done.status).toBe('resolved');
    expect(Object.values(done.times).every(Boolean)).toBe(true);
    // The outbox sending the same step again is the same step; a new step after closing is refused.
    const again = await svc.homePanicStep(dev, done.id, 'resolved', { ...sign, outcome: 'real', note: 'again', photo: photo(2) });
    expect(again.steps.filter((x) => x.step === 'resolved')).toHaveLength(1);
    await expect(svc.homePanicStep(dev, done.id, 'help_given', { ...sign })).rejects.toThrow(/already closed/);
    await svc.homePanicCheck(om, done.id, 'Called the resident, all fine');
    const steps = progress().filter((p) => p.panicId === 'pnc-a');
    expect(steps.map((p) => p.step)).toEqual([
      'received',
      'escalated',
      'escalated',
      'acknowledged',
      'on_the_way',
      'arrived',
      'resolved',
      'checked',
    ]);
    expect(steps.find((p) => p.step === 'resolved')).toMatchObject({ outcome: 'real', byRole: 'guard' });
    expect(String(steps.find((p) => p.step === 'resolved')!.photoRef)).toMatch(/^ps-photo:/);
    const all = JSON.stringify(ds.primaHomeOutbox.filter((r) => r.kind === 'panic.progress').map((r) => r.envelope));
    for (const p of ds.people.filter((x) => x.staffNo === sign.staffNo)) {
      expect(all).not.toContain(p.staffNo!);
      expect(all).not.toContain(p.name);
    }
    expect(ds.primaHomeOutbox.filter((r) => r.kind === 'panic.progress').every((r) => r.urgent)).toBe(true);
  });

  it('the resident cancels within 10 s: ringing stops; after that the guard still checks', async () => {
    const { ds, send, clock, panic, panicOf } = await setup();
    await panic('pnc-c');
    clock.now = plus(NOW, 5);
    await send('panic.cancelled', 'panic:pnc-c:cancel', { panicId: 'pnc-c' });
    expect(panicOf('pnc-c').status).toBe('cancelled');
    expect(ds.siteDispatches.find((x) => x.id === panicOf('pnc-c').dispatchId)!.status).toBe('cancelled');
    clock.now = plus(NOW, 6);
    await panic('pnc-d');
    clock.now = plus(NOW, 30);
    await send('panic.cancelled', 'panic:pnc-d:cancel', { panicId: 'pnc-d' });
    expect(panicOf('pnc-d')).toMatchObject({ status: 'ringing', cancel: { inWindow: false } });
    expect(ds.siteDispatches.find((x) => x.id === panicOf('pnc-d').dispatchId)!.status).toBe('sent');
  });

  it('a duress PIN saves a normal entry and silently tells the OM; it is never the PIN', async () => {
    const { ds, svc, dev, sign, photo } = await setup();
    const other = sign.pin === '9999' ? '8888' : '9999';
    await expect(svc.setDuressPin(dev, { ...sign, duressPin: sign.pin })).rejects.toThrow(/different/);
    await svc.setDuressPin(dev, { ...sign, duressPin: other });
    expect(JSON.stringify(ds.guardDuressPins)).not.toContain(other);
    const visitor = {
      name: 'Sample Visitor',
      idKind: 'mykad' as const,
      idNumber: '900101-14-5678',
      idRead: 'scan' as const,
      host: 'Clinic admin',
      purpose: 'Deliver forms',
      face: { score: 0.93, live: true },
    };
    const normal = await svc.gateIn(dev, { ...sign, kind: 'visitor', visitor, photo: photo(1), clientRef: 'dur-ref-000a' });
    const forced = await svc.gateIn(dev, { ...sign, pin: other, kind: 'visitor', visitor, photo: photo(2), clientRef: 'dur-ref-000b' });
    expect(Object.keys(forced).sort()).toEqual(Object.keys(normal).sort());
    expect(forced.entry.flags).toEqual(normal.entry.flags);
    const c = ds.cases.find((x) => x.title.startsWith('Duress code at the gate'))!;
    expect(c).toMatchObject({ severity: 'P1', level: 'OM' });
    expect(ds.cases.filter((x) => x.title.startsWith('Duress'))).toHaveLength(1);
    await expect(
      svc.gateIn(dev, {
        ...sign,
        pin: '0101' === sign.pin || '0101' === other ? '0202' : '0101',
        kind: 'visitor',
        visitor,
        photo: photo(3),
      }),
    ).rejects.toThrow(/PIN is wrong/);
  });

  it('watch list from Prima Home: a plate raises VEHICLE_WATCH, ended stops it; an ID matched by hash is flagged', async () => {
    const { ds, svc, dev, sign, photo, send, site } = await setup();
    const visitor = {
      name: 'Sample Visitor',
      idKind: 'mykad' as const,
      idNumber: '900101-14-5678',
      idRead: 'scan' as const,
      host: 'Clinic admin',
      purpose: 'Deliver forms',
      face: { score: 0.93, live: true },
    };
    expect(
      (await send('watchlist.upserted', 'wl-1', { entryId: 'wl-1', plate: 'wxy 9876', reasonCode: 'banned', until: null })).status,
    ).toBe('saved');
    const hit = await svc.gateIn(dev, {
      ...sign,
      kind: 'vehicle',
      vehicle: { plate: 'WXY9876', plateRead: 'scan' },
      photo: photo(1),
      clientRef: 'wl-ref-000a',
    });
    expect(hit.entry.flags).toContain('PLATE_ON_WATCH');
    expect(ds.siteAlarms.find((a) => a.id === hit.alarmId)).toMatchObject({ kind: 'VEHICLE_WATCH', siteId: site.id });
    await send('watchlist.ended', 'wl-1', { entryId: 'wl-1' }, 2);
    const clear = await svc.gateIn(dev, {
      ...sign,
      kind: 'vehicle',
      vehicle: { plate: 'WXY9876', plateRead: 'scan' },
      photo: photo(2),
      clientRef: 'wl-ref-000b',
    });
    expect(clear.entry.flags).not.toContain('PLATE_ON_WATCH');
    // ID entry: the device hashes the ID it read with the entry's salt and sends the entry id; the number never travels.
    const idHash = await gateKit.watchIdHash('wl-salt', 'mykad', '900101-14-5678');
    await send('watchlist.upserted', 'wl-2', {
      entryId: 'wl-2',
      name: 'Sample Banned',
      reasonCode: 'trespass',
      until: null,
      idKind: 'mykad',
      idLast4: '5678',
      idSalt: 'wl-salt',
      idHash,
    });
    const sync = await svc.primaHomeGateSync(dev, {});
    expect(sync.on && sync.watch.find((w) => w.entryId === 'wl-2')).toMatchObject({ idSalt: 'wl-salt', idHash });
    const r = await svc.gateIn(dev, { ...sign, kind: 'visitor', visitor, photo: photo(3), clientRef: 'wl-ref-000c', watchEntryId: 'wl-2' });
    expect(r.entry.flags).toContain('ID_ON_WATCH');
    expect(ds.siteAlarms.some((a) => a.id === `alm-wl-${r.entry.id}`)).toBe(true);
    await expect(
      svc.gateIn(dev, { ...sign, kind: 'visitor', visitor, photo: photo(4), clientRef: 'wl-ref-000d', watchEntryId: 'wl-none' }),
    ).rejects.toThrow(/not on this site/);
    expect(await send('watchlist.upserted', 'wl-3', { entryId: 'wl-3', reasonCode: 'x', until: null })).toMatchObject({
      status: 'held',
      reason: 'bad_payload',
    });
  });

  it('a resident report opens an OM case and the answers go back as case.reply; the device line-down reaches the OM', async () => {
    const { ds, svc, send, om, link, clock, dev, site } = await setup();
    await send('resident.report', 'report:r-1', {
      reportId: 'r-1',
      unitLabel: 'B-12-03',
      place: 'Car park B2',
      kind: 'suspicious',
      text: 'Someone trying car doors',
      photoRef: null,
      at: NOW,
    });
    const c = ds.cases.find((x) => x.homeReport?.reportId === 'r-1')!;
    expect(c).toMatchObject({ severity: 'P2', siteId: site.id, level: 'OM' });
    await svc.homeReportReply(om, c.id, { status: 'in_progress', replyText: 'Patrol sent to B2' });
    await svc.homeReportReply(om, c.id, { status: 'resolved', replyText: 'Nobody found, cameras checked' });
    const replies = ds.primaHomeOutbox.filter((r) => r.kind === 'case.reply').map((r) => r.envelope.payload as Record<string, unknown>);
    expect(replies.map((r) => r.status)).toEqual(['received', 'in_progress', 'resolved']);
    expect(replies.every((r) => r.caseRef === c.ref)).toBe(true);
    // Closed on the case screen: the resident hears "closed" at the next watch.
    ds.cases.find((x) => x.id === c.id)!.status = 'closed';
    expect((await svc.homePanicSweep(link)).replies).toBe(1);
    // Line-down: the device synced, then 11 minutes of silence.
    await svc.primaHomeGateSync(dev, { queued: 2 });
    expect(ds.homeDeviceSeen[0]).toMatchObject({ siteId: site.id, queuedEntries: 2, downSince: null });
    clock.now = plus(NOW, 11 * 60);
    expect((await svc.homePanicSweep(link)).lineDown).toBe(1);
    expect((await svc.homePanicHomeItems(om)).some((i) => i.tag === 'Peranti')).toBe(true);
    await svc.primaHomeGateSync(dev, {});
    expect(ds.homeDeviceSeen[0].downSince).toBeNull();
  });
});
