// Prima Home Build 4 on the site device (link additions 25 to 30; Fauzan, 5 Dec 2026 "Go").
// Synthetic data only, in memory.
import { describe, expect, it } from 'vitest';
import {
  MemoryStore,
  PrimaService,
  cmsEventIdOf,
  cmsEventPayload,
  demoPin,
  generateDataset,
  homeEstateRoll,
  homeHardwareItems,
  myt,
  type GateEntry,
  type PrimaHomeSite,
  type SiteAlarm,
  type SiteSystem,
} from '../src';

const TODAY = '2026-12-05';
const NOW = myt(TODAY, '10:30');
const jpeg = (n: number) => `data:image/jpeg;base64,${Buffer.from(`synthetic build4 photo ${n}`).toString('base64')}`;
let seq = 0;
const cref = () => `ph-b4-${String(++seq).padStart(6, '0')}`;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
const iso = (ms: number) => new Date(ms).toISOString();
const ALL = ['holiday_watch', 'elderly_check', 'escort', 'child_alone'];

async function setup(
  duties: string[] = ALL,
  access: Record<string, unknown> | null = { plateEntry: true, phoneKey: true, faceDoor: false, faceMatch: true, gateCheckIn: true },
) {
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
    id: 'gr-ph-b4',
    userId: 'u-primahome-link',
    companyId: site.companyId,
    scope: 'monitor',
    basis: 'Synthetic test',
    validFrom: TODAY,
    validTo: '2027-12-31',
  } as (typeof ds.grants)[number]);
  svc.primaHomeInKeys = [
    {
      keyId: 'ph-test-in-b4',
      secret: 'x'.repeat(40),
      companyId: site.companyId,
      sites: [{ siteId: site.id, estateId: 'est-sasa' }],
      notAfter: null,
    },
  ];
  ds.primaHomeSites.push({
    id: 'phs-BUILD4XX',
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
    requestedAt: myt('2026-12-01', '09:00'),
    decidedBy: 'CM',
    decidedById: 'u-cm-sasa',
    decidedAt: myt('2026-12-01', '09:00'),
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
    const r = await svc.primaHome.receive(link, 'ph-test-in-b4', {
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
          keyId: 'ph-test-in-b4',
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
    gates: [{ name: 'Main gate', kind: 'gate', secondCheck: false }],
    guardDuties: duties,
    children: [{ childId: '11111111-1111-4111-8111-111111111111', unitLabel: 'A-1-1', firstName: 'Aiman', until: '2026-12-31' }],
    ...(access ? { access, autoPlates: ['VAB1234', 'bad plate!'] } : {}),
  });
  const act = (op: Parameters<PrimaService['homeEstateAct']>[1], over: Record<string, unknown> = {}) =>
    svc.homeEstateAct(dev, op, { ...sign, clientRef: cref(), ...over });
  const out = (kind: string) => ds.primaHomeOutbox.filter((r) => r.kind === kind).map((r) => r.envelope.payload as Record<string, unknown>);
  const task = (taskId: string, what: string, over: Record<string, unknown> = {}, revision = 1) =>
    send(
      'guard.task',
      `task:${taskId}`,
      {
        taskId,
        requestRef: 'REQ-1',
        what,
        where: 'B-12-03',
        unitLabel: 'B-12-03',
        by: myt(TODAY, '18:00'),
        from: TODAY,
        to: TODAY,
        dailyBy: null,
        how: null,
        text: 'Synthetic task',
        cancelled: false,
        ...over,
      },
      revision,
    );
  return { ds, svc, clock, dev, site, sign, guard, photo, send, act, out, task };
}

describe('Prima Home Build 4 (link additions 25 to 30)', () => {
  it('reads children, access and auto plates from the roll; children only while the job is agreed', async () => {
    const { ds, site } = await setup();
    const roll = homeEstateRoll(ds.primaHomeInbox.filter((r) => r.siteId === site.id));
    expect(roll.children).toEqual([
      { childId: '11111111-1111-4111-8111-111111111111', unitLabel: 'A-1-1', firstName: 'Aiman', until: '2026-12-31' },
    ]);
    expect(roll.access).toEqual({ plateEntry: true, phoneKey: true, faceDoor: false, faceMatch: true, gateCheckIn: true });
    expect(roll.autoPlates).toEqual(['VAB1234']);
    const off = await setup(['holiday_watch'], null);
    const roll2 = homeEstateRoll(off.ds.primaHomeInbox.filter((r) => r.siteId === off.site.id));
    expect(roll2.children).toEqual([]);
    // Prima Home did not say: every route off, the device still checks passes.
    expect(roll2.access).toEqual({ plateEntry: false, phoneKey: false, faceDoor: false, faceMatch: false, gateCheckIn: true });
    expect(roll2.autoPlates).toEqual([]);
  });

  it('holds a task for a job not agreed, rings the device once for a knock, and sends task.result with roles only', async () => {
    const { send, task, act, out, ds, site, guard, sign, svc, dev } = await setup(['elderly_check']);
    expect(await task('t-watch', 'holiday_watch')).toMatchObject({ status: 'held', reason: 'duty_not_agreed' });
    expect((await send('guard.task', 'task:bad', { taskId: 't-bad', what: 'dance', unitLabel: 'B-12-03' })).reason).toBe('bad_payload');
    expect((await task('t-knock', 'knock')).status).toBe('saved');
    expect((await task('t-knock', 'knock', { text: 'Again' }, 2)).status).toBe('saved');
    const rings = ds.siteDispatches.filter((d) => d.siteId === site.id && d.origin === 'home_estate');
    expect(rings).toHaveLength(1);
    expect(rings[0].title).toMatch(/Knock on the door: B-12-03/);
    await expect(act('task_step', { taskId: 't-knock', step: 'met' })).rejects.toThrow(/step from the list/);
    await expect(act('task_step', { taskId: 't-knock', step: 'no_answer' })).rejects.toThrow(/Say what you found/);
    await act('task_step', { taskId: 't-knock', step: 'seen' });
    await act('task_step', { taskId: 't-knock', step: 'no_answer', text: 'Knocked twice, lights on, no answer' });
    await expect(act('task_step', { taskId: 't-knock', step: 'answered' })).rejects.toThrow(/already finished/);
    const results = out('task.result');
    expect(results.map((r) => r.step)).toEqual(['seen', 'no_answer']);
    expect(results[1]).toMatchObject({ taskId: 't-knock', text: 'Knocked twice, lights on, no answer' });
    const wire = JSON.stringify(results);
    expect(wire).not.toContain(sign.staffNo);
    expect(wire).not.toContain(guard.name);
    expect(ds.primaHomeOutbox.filter((r) => r.kind === 'task.result').every((r) => r.urgent)).toBe(true);
    const s = await svc.primaHomeGateSync(dev);
    if (!s.on) throw new Error('off');
    expect(s.estate.tasks[0]).toMatchObject({ taskId: 't-knock', closed: true });
  });

  it('needs a photo for a holiday watch pass, and a cancelled task leaves the device', async () => {
    const { task, act, out, photo, svc, dev } = await setup();
    await task('t-watch', 'holiday_watch');
    await expect(act('task_step', { taskId: 't-watch', step: 'done' })).rejects.toThrow(/Take a photo/);
    await act('task_step', { taskId: 't-watch', step: 'done', photo: photo(1) });
    expect(out('task.result')[0].photoRef).toMatch(/^ps-photo:/);
    await task('t-esc', 'escort', { how: 'walk' });
    await task('t-esc', 'escort', { how: 'walk', cancelled: true }, 2);
    const s = await svc.primaHomeGateSync(dev);
    if (!s.on) throw new Error('off');
    expect(s.estate.tasks.map((t) => t.taskId)).toEqual(['t-watch']);
  });

  it('records a child stopped at the gate and sends child.stopped urgently', async () => {
    const { act, out, ds } = await setup();
    await expect(act('child_stop', { childId: 'nobody', outcome: 'held_at_gate' })).rejects.toThrow(/Child on the list/);
    await expect(act('child_stop', { childId: '11111111-1111-4111-8111-111111111111', outcome: 'ran' })).rejects.toThrow(/what happened/);
    await act('child_stop', { childId: '11111111-1111-4111-8111-111111111111', outcome: 'held_at_gate', gate: 'Main gate' });
    expect(out('child.stopped')).toEqual([
      expect.objectContaining({ childId: '11111111-1111-4111-8111-111111111111', outcome: 'held_at_gate', gate: 'Main gate' }),
    ]);
    expect(ds.primaHomeOutbox.find((r) => r.kind === 'child.stopped')!.urgent).toBe(true);
    const off = await setup(['holiday_watch']);
    await expect(off.act('child_stop', { childId: '11111111-1111-4111-8111-111111111111', outcome: 'held_at_gate' })).rejects.toThrow(
      /not a job agreed/,
    );
  });

  it('sends the guard face check once per entry, only while face match is on and within the hour', async () => {
    const { act, out, ds, site, clock } = await setup();
    const entry = {
      id: 'ge-b4-1',
      ref: 'GE-B4-1',
      companyId: site.companyId,
      siteId: site.id,
      inAt: myt(TODAY, '10:20'),
      home: { estateId: 'est-sasa' },
    } as unknown as GateEntry;
    ds.gateEntries.push(entry);
    await expect(act('face_check', { gateRef: 'GE-B4-1', result: 'maybe' })).rejects.toThrow(/match, no match or unsure/);
    await act('face_check', { gateRef: 'GE-B4-1', result: 'no_match' });
    expect(out('gate.face_check')).toEqual([expect.objectContaining({ gateRef: 'GE-B4-1', result: 'no_match' })]);
    await expect(act('face_check', { gateRef: 'GE-B4-1', result: 'match' })).rejects.toThrow(/already has a face check/);
    ds.gateEntries.push({ ...entry, id: 'ge-b4-2', ref: 'GE-B4-2', inAt: myt(TODAY, '08:00') } as GateEntry);
    await expect(act('face_check', { gateRef: 'GE-B4-2', result: 'match' })).rejects.toThrow(/Too late/);
    clock.now = NOW;
    const off = await setup(ALL, { faceMatch: false });
    await expect(off.act('face_check', { gateRef: 'GE-B4-1', result: 'match' })).rejects.toThrow(/not switched on/);
  });

  it('sends hardware.status and cms.event only where the OM switched them on, and keeps the signed summary', async () => {
    const { ds, site, svc, send, out } = await setup();
    const link = await svc.user('u-primahome-link');
    ds.siteSystems.push(
      {
        id: 'sys-b4-cctv',
        companyId: site.companyId,
        siteId: site.id,
        kind: 'CCTV',
        name: 'NVR',
        linked: true,
        status: 'offline',
        cameras: 8,
        camerasOnline: 0,
        lastHeartbeatAt: myt(TODAY, '09:00'),
      } as SiteSystem,
      {
        id: 'sys-b4-cam',
        companyId: site.companyId,
        siteId: site.id,
        kind: 'BODYCAM',
        name: 'Bodycam',
        linked: true,
        status: 'online',
        cameras: 1,
        camerasOnline: 1,
        lastHeartbeatAt: myt(TODAY, '10:00'),
      } as SiteSystem,
    );
    const alarm = {
      id: 'cms-B4EVENT0001',
      companyId: site.companyId,
      siteId: site.id,
      kind: 'INTRUSION',
      source: 'CMS app',
      at: myt(TODAY, '10:00'),
      status: 'acknowledged',
      ackAt: myt(TODAY, '10:02'),
      ackBy: 'Operator Synthetic',
      verdict: null,
      caseId: null,
      note: 'Synthetic note with a name',
      detection: { system: 'cctv', device: 'CAM-07 rear fence', label: 'Person', confidence: 0.8, verified: false },
    } as SiteAlarm;
    ds.siteAlarms.push(alarm);
    let r = await svc.homeFeedsSweep(link);
    expect(r).toMatchObject({ hardware: 0, cmsEvents: 0 });
    await svc.gateSettingsSet(await svc.user('u-om-klang'), site.id, {
      homeFeeds: { dutyCoverage: false, patrolRounds: false, incidentSummary: false, hardwareStatus: true, cmsEvents: true },
    });
    r = await svc.homeFeedsSweep(link);
    expect(r.hardware).toBe(1);
    const mine = () => out('cms.event').filter((p) => p.eventId === 'cms-B4EVENT0001');
    expect(mine()).toHaveLength(1);
    const hw = out('hardware.status')[0].items as Record<string, unknown>[];
    expect(hw.find((i) => i.hwId === 'sys-b4-cctv')).toMatchObject({ kind: 'camera', online: false });
    expect(hw.some((i) => i.hwId === 'sys-b4-cam')).toBe(false);
    expect(hw[hw.length - 1]).toMatchObject({ kind: 'guard_device' });
    const ev = mine()[0];
    expect(ev).toMatchObject({ eventId: 'cms-B4EVENT0001', kind: 'Intrusion', place: 'CAM-07 rear fence', closed: false });
    expect(JSON.stringify(ev)).not.toContain('Operator Synthetic');
    expect(JSON.stringify(ev)).not.toContain('Synthetic note');
    // Not sent again until it closes; then once more.
    await svc.homeFeedsSweep(link);
    expect(mine()).toHaveLength(1);
    alarm.status = 'closed';
    alarm.verdict = 'false';
    await svc.homeFeedsSweep(link);
    await svc.homeFeedsSweep(link);
    expect(mine()).toHaveLength(2);
    expect(mine()[1].steps).toHaveLength(3);
    expect(mine()[1].closed).toBe(true);
    // The summary back: kept only for an event we sent.
    expect(
      (await send('cms.summary', 'cms:other', { eventId: 'cms-OTHER', summary: 'x', signedAt: NOW, draftedBy: 'arisha', checkedBy: 'om' }))
        .reason,
    ).toBe('unknown_cms_event');
    expect(
      (
        await send('cms.summary', 'cms:b4', {
          eventId: 'cms-B4EVENT0001',
          summary: 'Intrusion alarm at the rear fence; CMS checked the camera; false alarm.',
          signedAt: NOW,
          draftedBy: 'arisha',
          checkedBy: 'om',
        })
      ).status,
    ).toBe('saved');
    const om = await svc.user('u-om-klang');
    const list = await svc.homeCmsSummaries(om, site.id);
    expect(list).toEqual([expect.objectContaining({ eventId: 'cms-B4EVENT0001', alarmId: 'cms-B4EVENT0001', alarmKind: 'INTRUSION' })]);
  });

  it('keeps helper outputs inside the contract limits', () => {
    expect(cmsEventIdOf('short-id')).toBe('short-id');
    const long = cmsEventIdOf(`cms-${'x'.repeat(100)}`);
    expect(long.length).toBeLessThanOrEqual(80);
    expect(long).toMatch(/^[A-Za-z0-9._:-]+$/);
    expect(cmsEventIdOf(`cms-${'x'.repeat(100)}`)).toBe(long);
    expect(cmsEventIdOf(`cms-${'x'.repeat(99)}y`)).not.toBe(long);
    const items = homeHardwareItems(
      [{ id: 'a', siteId: 's', kind: 'ALARM_PANEL', linked: true, status: 'unknown', lastHeartbeatAt: null }],
      's',
      null,
      Date.parse(NOW),
    );
    expect(items).toEqual([{ hwId: 'device:s', kind: 'guard_device', online: false }]);
    const p = cmsEventPayload({ id: 'cms-1', kind: 'FIRE', at: NOW, ackAt: null, status: 'new', verdict: null }, NOW);
    expect(p.steps).toHaveLength(1);
  });
});
