// ONVIF cameras and access-control doors (Fauzan, 29 Nov 2026: "Ok"). Sample messages only, no device or network.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { DirectoryIndex, type Directory } from '../src/directory';
import { demoDirectory } from '../src/demo';
import { classify, onvifEvents, parseOnvif } from '../src/adaptors/onvif';
import { DOOR_PROFILES, doorEvent, readDoor } from '../src/adaptors/doors';
import { sign } from '../src/event';
import { Hub } from '../src/hub';
import { GateLists } from '../src/adaptors/anpr';
import { handler, type ServerConfig } from '../src/server';

const T0 = new Date('2026-11-30T02:00:00Z');
const dir = (): Directory => {
  const d = demoDirectory(T0);
  d.devices.push({ id: 'door-plaza-back', siteId: 'site-jbk-plaza', kind: 'door', silentAfterMin: 30 });
  d.devices.push({ id: 'vault-door-1', siteId: 'site-jbk-vault', kind: 'vault_sensor', silentAfterMin: 30 });
  return d;
};

/** A notification as an ONVIF camera sends it (prefixes vary by brand; these are the usual ones). */
const note = (
  topic: string,
  op: string,
  data: string,
  time = '2026-11-30T02:00:05Z',
  source = '<tt:SimpleItem Name="VideoSourceConfigurationToken" Value="VideoSourceToken_1"/>',
) => `
<env:Envelope xmlns:env="http://www.w3.org/2003/05/soap-envelope" xmlns:wsnt="http://docs.oasis-open.org/wsn/b-2" xmlns:tns1="http://www.onvif.org/ver10/topics" xmlns:tt="http://www.onvif.org/ver10/schema">
 <env:Body><wsnt:Notify><wsnt:NotificationMessage>
  <wsnt:Topic Dialect="http://www.onvif.org/ver10/tev/topicExpression/ConcreteSet">${topic}</wsnt:Topic>
  <wsnt:Message><tt:Message UtcTime="${time}" PropertyOperation="${op}">
   <tt:Source>${source}</tt:Source>
   <tt:Data>${data}</tt:Data>
  </tt:Message></wsnt:Message>
 </wsnt:NotificationMessage></wsnt:Notify></env:Body></env:Envelope>`;

describe('ONVIF cameras', () => {
  it('reads the topic, time, operation and items of a notification', () => {
    const m = parseOnvif(note('tns1:RuleEngine/FieldDetector/ObjectsInside', 'Changed', '<tt:SimpleItem Name="IsInside" Value="true"/>'));
    assert.equal(m.length, 1);
    assert.deepEqual(m[0], {
      topic: 'tns1:RuleEngine/FieldDetector/ObjectsInside',
      utcTime: '2026-11-30T02:00:05Z',
      operation: 'Changed',
      source: { VideoSourceConfigurationToken: 'VideoSourceToken_1' },
      data: { IsInside: 'true' },
    });
  });

  it('raises INTRUSION for a watched area or a crossed line, TAMPER for a blocked view, and restores; plain motion is not an alarm', () => {
    const d = new DirectoryIndex(dir());
    const area = onvifEvents(
      'cam-gate-1',
      note('tns1:RuleEngine/FieldDetector/ObjectsInside', 'Changed', '<tt:SimpleItem Name="IsInside" Value="true"/>'),
      d,
    );
    assert.ok(!('refused' in area));
    assert.equal(area.events[0].kind, 'INTRUSION');
    assert.equal(area.events[0].severity, 'critical');
    assert.equal(area.events[0].siteId, 'site-jbk-plaza');
    const line = onvifEvents(
      'cam-gate-1',
      note('tns1:RuleEngine/LineDetector/Crossed', 'Changed', '<tt:SimpleItem Name="ObjectId" Value="7"/>'),
      d,
    );
    assert.ok(!('refused' in line) && line.events[0].kind === 'INTRUSION');
    const covered = onvifEvents(
      'cam-vault-1',
      note('tns1:VideoSource/GlobalSceneChange/ImagingService', 'Changed', '<tt:SimpleItem Name="State" Value="true"/>'),
      d,
    );
    assert.ok(!('refused' in covered));
    assert.equal(covered.events[0].kind, 'TAMPER');
    assert.match(covered.events[0].summary, /moved or covered/);
    const back = onvifEvents(
      'cam-vault-1',
      note(
        'tns1:VideoSource/GlobalSceneChange/ImagingService',
        'Changed',
        '<tt:SimpleItem Name="State" Value="false"/>',
        '2026-11-30T02:03:00Z',
      ),
      d,
    );
    assert.ok(!('refused' in back) && back.events[0].kind === 'ALARM_RESTORED');
    const motion = onvifEvents(
      'cam-gate-1',
      note('tns1:RuleEngine/CellMotionDetector/Motion', 'Changed', '<tt:SimpleItem Name="IsMotion" Value="true"/>'),
      d,
    );
    assert.deepEqual(motion, { events: [], ignored: 1 });
    // The state a camera repeats when the subscription starts is not a new alarm.
    const init = onvifEvents(
      'cam-gate-1',
      note('tns1:RuleEngine/FieldDetector/ObjectsInside', 'Initialized', '<tt:SimpleItem Name="IsInside" Value="true"/>'),
      d,
    );
    assert.deepEqual(init, { events: [], ignored: 1 });
  });

  it('gives the same id to a resent notification and refuses a camera not in the directory', () => {
    const d = new DirectoryIndex(dir());
    const x = note('tns1:RuleEngine/LineDetector/Crossed', 'Changed', '<tt:SimpleItem Name="ObjectId" Value="7"/>');
    const a = onvifEvents('cam-gate-1', x, d);
    const b = onvifEvents('cam-gate-1', x, d);
    assert.ok(!('refused' in a) && !('refused' in b));
    assert.equal(a.events[0].id, b.events[0].id);
    assert.deepEqual(onvifEvents('cam-nowhere', x, d), { refused: 'camera cam-nowhere not in the directory' });
    assert.deepEqual(onvifEvents('panel-plaza', x, d), { refused: 'camera panel-plaza not in the directory' });
    assert.deepEqual(onvifEvents('cam-gate-1', '<nothing/>', d), { refused: 'no ONVIF notification message in the body' });
  });

  it('knows signal loss and the image checks as tamper, whatever the namespace prefix', () => {
    const m = (topic: string) => ({ topic, utcTime: null, operation: 'Changed', source: {}, data: { State: 'true' } });
    for (const t of [
      'tns1:VideoSource/SignalLoss',
      'ns2:VideoSource/ImageTooDark/AnalyticsService',
      'tns1:VideoSource/ImageTooBlurry/ImagingService',
      'tns1:VideoSource/ImageTooBright/RecordingService',
    ])
      assert.equal((classify(m(t)) as { kind: string }).kind, 'TAMPER', t);
    assert.equal(classify(m('tns1:Device/Trigger/DigitalInput')), null);
  });
});

describe('access-control doors', () => {
  it('raises a forced door, a held-open door and a forced vault door; a closed door restores; card reads are not alarms', () => {
    const d = new DirectoryIndex(dir());
    const r = (event: string, doorId = 'door-plaza-back', id = event) =>
      readDoor({ doorId, event, time: '2026-11-30T02:10:00Z', eventId: id }, DOOR_PROFILES.generic);
    const ev = (x: ReturnType<typeof r>) => {
      assert.ok(!('refused' in x));
      return doorEvent(x, d);
    };
    assert.equal((ev(r('FORCED_OPEN')) as { kind: string }).kind, 'DOOR_FORCED');
    assert.equal((ev(r('door_held')) as { kind: string }).kind, 'DOOR_HELD_OPEN');
    assert.equal((ev(r('forced', 'vault-door-1')) as { kind: string; severity: string }).kind, 'VAULT_DOOR_UNMATCHED');
    assert.equal((ev(r('closed')) as { kind: string }).kind, 'ALARM_RESTORED');
    assert.equal(ev(r('granted')), null);
    assert.equal(ev(r('denied')), null);
    assert.deepEqual(
      readDoor({ doorId: 'door-plaza-back', event: 'opened_by_magic', time: '2026-11-30T02:10:00Z' }, DOOR_PROFILES.generic),
      { refused: 'door event "opened_by_magic" not known for this profile' },
    );
    const stranger = readDoor({ doorId: 'cam-gate-1', event: 'forced', time: '2026-11-30T02:10:00Z' }, DOOR_PROFILES.generic);
    assert.ok(!('refused' in stranger));
    assert.deepEqual(doorEvent(stranger, d), { refused: 'door cam-gate-1 not in the directory' });
  });
});

describe('the new routes on the CMS server', () => {
  it('take signed ONVIF and door pushes from the site gateway and open alarms', async () => {
    const cfg: ServerConfig = {
      operators: new Map([['operator-key-for-tests-only-0001', 'Test Operator']]),
      gateway: { key: 'gw', secret: 'gw-secret' },
      prima: { key: 'pr', secret: 'pr-secret' },
    };
    const hub = new Hub(dir(), () => T0);
    const srv = createServer(
      (req, res) => void handler(cfg, { hub, lists: new GateLists(), routes: new Map() }, () => T0.getTime())(req, res),
    );
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    const post = (path: string, body: unknown, signed = true) => {
      const text = JSON.stringify(body);
      return fetch(base + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(signed ? sign(text, 'gw', 'gw-secret', T0.getTime()) : {}) },
        body: text,
      });
    };
    try {
      const xml = note('tns1:RuleEngine/LineDetector/Crossed', 'Changed', '<tt:SimpleItem Name="ObjectId" Value="9"/>');
      assert.equal((await post('/ingest/onvif', { cameraId: 'cam-gate-1', xml }, false)).status, 401);
      const r = await post('/ingest/onvif', { cameraId: 'cam-gate-1', xml });
      assert.equal(r.status, 200);
      assert.deepEqual(await r.json(), { events: 1, ignored: 0 });
      assert.equal((await post('/ingest/onvif', { cameraId: 'cam-nowhere', xml })).status, 400);
      const door = await post('/ingest/doors/generic', {
        doorId: 'door-plaza-back',
        event: 'forced',
        time: T0.toISOString(),
        eventId: 'e-1',
      });
      assert.deepEqual(await door.json(), { kind: 'DOOR_FORCED' });
      assert.equal(
        (await post('/ingest/doors/nobrand', { doorId: 'door-plaza-back', event: 'forced', time: T0.toISOString() })).status,
        404,
      );
      assert.ok(hub.alarms.size >= 2);
    } finally {
      srv.closeAllConnections();
      await new Promise<void>((r) => srv.close(() => r()));
    }
  });
});
