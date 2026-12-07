// Camera clips for Prima Home (docs/prima-home/11; Fauzan, 5 Dec 2026: "Yes. Store for 6 month").
// Synthetic data only, in memory: a made-up "video" is a few bytes with an MP4 box header.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  MemoryStore,
  PrimaService,
  RULES,
  assembleClip,
  clipKeepDate,
  clipPartIn,
  generateDataset,
  myt,
  videoKindOf,
  type CmsClip,
  type GateEntry,
  type PrimaHomeSite,
  type SiteAlarm,
} from '../src';

const TODAY = '2026-12-05';
const NOW = myt(TODAY, '10:30');
let seq = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
const iso = (ms: number) => new Date(ms).toISOString();
const PART = RULES.cmsClips.value.partBytes;

/** A synthetic MP4: 'ftyp' at byte 4, then filler. */
function fakeMp4(size: number, fill = 7): Buffer {
  const b = Buffer.alloc(size, fill);
  b.writeUInt32BE(24, 0);
  b.write('ftypisom', 4, 'latin1');
  return b;
}

function partsOf(bytes: Buffer, meta: Record<string, unknown>) {
  const parts = Math.ceil(bytes.length / PART);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  return Array.from({ length: parts }, (_, n) => ({
    ...meta,
    mime: 'video/mp4',
    sizeBytes: bytes.length,
    sha256,
    parts,
    n,
    data: bytes.subarray(n * PART, (n + 1) * PART).toString('base64'),
  }));
}

async function setup(tied = true) {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const clock = { now: NOW };
  const svc = new PrimaService(new MemoryStore(ds), () => clock.now);
  svc.primaHomeLinkOn = true;
  const dev = await svc.user('u-dev-sasa-001');
  const site = ds.sites.find((s) => s.id === dev.siteIds[0])!;
  ds.grants.push({
    id: 'gr-ph-clip',
    userId: 'u-primahome-link',
    companyId: site.companyId,
    scope: 'monitor',
    basis: 'Synthetic test',
    validFrom: TODAY,
    validTo: '2027-12-31',
  } as (typeof ds.grants)[number]);
  svc.primaHomeInKeys = [
    {
      keyId: 'ph-test-in-clip',
      secret: 'x'.repeat(40),
      companyId: site.companyId,
      sites: [{ siteId: site.id, estateId: 'est-sasa' }],
      notAfter: null,
    },
  ];
  if (tied)
    ds.primaHomeSites.push({
      id: 'phs-CLIPSXXX',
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
  const cms = await svc.user('u-cms-link');
  const send = async (kind: string, subjectId: string, payload: Record<string, unknown>, revision = 1) => {
    const at = iso(Date.parse(clock.now));
    const r = await svc.primaHome.receive(link, 'ph-test-in-clip', {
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
          keyId: 'ph-test-in-clip',
          payload,
        },
      ],
    });
    return r.results[0];
  };
  const entry = {
    id: 'ge-clip-1',
    ref: 'GE-CLIP-1',
    companyId: site.companyId,
    siteId: site.id,
    inAt: myt(TODAY, '10:00'),
    outAt: null,
    home: { estateId: 'est-sasa' },
  } as unknown as GateEntry;
  ds.gateEntries.push(entry);
  const out = (kind: string) => ds.primaHomeOutbox.filter((r) => r.kind === kind).map((r) => r.envelope.payload as Record<string, unknown>);
  const meta = (over: Record<string, unknown> = {}) => ({
    clipId: `clip${String(++seq).padStart(8, '0')}`,
    siteId: site.id,
    gateRef: 'GE-CLIP-1',
    deviceId: 'cam-gate-1',
    from: '2026-12-05T02:00:00.000Z',
    to: '2026-12-05T02:01:00.000Z',
    reason: 'Household says nobody was let in',
    exportedBy: 'Operator Synthetic',
    ...over,
  });
  return { ds, svc, clock, site, link, cms, send, out, meta, entry };
}

describe('camera clips for Prima Home (11)', () => {
  it('checks parts, the video kind and the keep date in pure helpers', () => {
    const bytes = fakeMp4(PART + 10);
    const [p0, p1] = partsOf(bytes, {
      clipId: 'abcdefgh12',
      siteId: 's1',
      gateRef: 'G1',
      deviceId: 'cam',
      from: '2026-12-05T02:00:00Z',
      to: '2026-12-05T02:01:00Z',
      reason: 'Dispute',
    });
    expect(typeof clipPartIn(p0, RULES.cmsClips.value)).toBe('object');
    expect(clipPartIn({ ...p0, to: '2026-12-05T02:05:00Z' }, RULES.cmsClips.value)).toMatch(/1 to 120 seconds/);
    expect(clipPartIn({ ...p0, gateRef: null }, RULES.cmsClips.value)).toMatch(/Say which/);
    expect(clipPartIn({ ...p1, data: p1.data.slice(4) }, RULES.cmsClips.value)).toMatch(/should be 10 bytes/);
    expect(videoKindOf(bytes)).toBe('video/mp4');
    expect(videoKindOf(Buffer.from('not a video at all'))).toBeNull();
    const c = { sizeBytes: bytes.length, sha256: (p0 as { sha256: string }).sha256, mime: 'video/mp4' as const, parts: 2 };
    expect('bytes' in assembleClip(c, [p1, p0])).toBe(true);
    expect(assembleClip({ ...c, sha256: '0'.repeat(64) }, [p0, p1])).toEqual({ problem: 'sha256 does not match' });
    expect(clipKeepDate('2026-08-31', 6)).toBe('2027-02-28');
    expect(RULES.clipKeep.label).toBe('Policy');
  });

  it('takes a gate clip in parts (a part sent twice is kept once), sends gate.clip without the operator, and serves it to the estate', async () => {
    const { ds, svc, cms, link, out, meta } = await setup();
    const bytes = fakeMp4(PART * 2 + 500);
    const ps = partsOf(bytes, meta());
    expect(await svc.cmsClipPart(cms, ps[0], 'Operator Synthetic')).toMatchObject({ status: 'arriving', partsIn: 1, parts: 3 });
    expect(await svc.cmsClipPart(cms, ps[0], 'Operator Synthetic')).toMatchObject({ status: 'arriving', partsIn: 1 });
    await svc.cmsClipPart(cms, ps[2], 'Operator Synthetic');
    expect(await svc.cmsClipPart(cms, ps[1], 'Operator Synthetic')).toMatchObject({ status: 'sent', partsIn: 3 });
    expect(await svc.cmsClipPart(cms, ps[1], 'Operator Synthetic')).toMatchObject({ status: 'sent' });
    const sent = out('gate.clip');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      gateRef: 'GE-CLIP-1',
      clipRef: `cms-clip:${ps[0].clipId}`,
      at: '2026-12-05T02:00:00.000Z',
      seconds: 60,
    });
    const wire = JSON.stringify(ds.primaHomeOutbox.filter((r) => r.kind === 'gate.clip'));
    expect(wire).not.toContain('Operator Synthetic');
    expect(wire).not.toContain('nobody was let in');
    const clip = ds.cmsClips[0];
    expect(clip.keepUntil).toBe('2026-06-05'.replace('2026', '2027'));
    const got = await svc.primaHomeClip(link, 'est-sasa', String(ps[0].clipId));
    expect(got?.mime).toBe('video/mp4');
    expect(Buffer.from(got!.bytes).equals(bytes)).toBe(true);
    expect(await svc.primaHomeClip(link, 'est-other', String(ps[0].clipId))).toBeNull();
    await expect(svc.cmsClipPart(cms, { ...ps[0], reason: 'Something else' }, 'x')).resolves.toMatchObject({ status: 'sent' });
    await expect(svc.cmsClipPart(cms, { ...ps[0], deviceId: 'cam-other' }, 'x')).rejects.toThrow(/already used/);
  });

  it('clears its copy once Prima Home stores the clip, and holds clip.stored for a clip it never sent', async () => {
    const { ds, svc, cms, link, send, meta } = await setup();
    const ps = partsOf(fakeMp4(3000), meta());
    await svc.cmsClipPart(cms, ps[0], 'Operator Synthetic');
    expect(await send('clip.stored', 'clip:x', { clipRef: 'cms-clip:nosuchclip1', storedAt: NOW, keepUntil: '2027-06-05' })).toMatchObject({
      status: 'held',
      reason: 'unknown_clip',
    });
    expect(
      (await send('clip.stored', `clip:${ps[0].clipId}`, { clipRef: `cms-clip:${ps[0].clipId}`, storedAt: NOW, keepUntil: '2027-06-05' }))
        .status,
    ).toBe('saved');
    const c = ds.cmsClips[0] as CmsClip;
    expect(c).toMatchObject({ status: 'stored', homeKeepUntil: '2027-06-05' });
    expect(c.bytesGoneAt).not.toBeNull();
    expect(ds.cmsClipParts.every((p) => p.data === '')).toBe(true);
    expect(await svc.primaHomeClip(link, 'est-sasa', c.id)).toBeNull();
  });

  it('refuses a clip whose bytes do not match, and stops serving after the relay days', async () => {
    const { ds, svc, cms, link, clock, meta, out } = await setup();
    const good = fakeMp4(2000);
    const ps = partsOf(good, meta());
    const bad = { ...ps[0], data: Buffer.from(fakeMp4(2000, 9)).toString('base64') };
    expect(await svc.cmsClipPart(cms, bad, 'Operator Synthetic')).toMatchObject({ status: 'refused', reason: 'sha256 does not match' });
    expect(out('gate.clip')).toHaveLength(0);
    expect(ds.cmsClipParts.every((p) => p.data === '')).toBe(true);
    const notVideo = Buffer.from('x'.repeat(500));
    const ps2 = partsOf(notVideo, meta());
    expect(await svc.cmsClipPart(cms, ps2[0], 'Operator Synthetic')).toMatchObject({
      status: 'refused',
      reason: 'not a video of the kind named',
    });
    const ps3 = partsOf(good, meta());
    await svc.cmsClipPart(cms, ps3[0], 'Operator Synthetic');
    expect(await svc.primaHomeClip(link, 'est-sasa', String(ps3[0].clipId))).not.toBeNull();
    clock.now = iso(Date.parse(NOW) + (RULES.cmsClips.value.relayDays + 1) * 86_400_000);
    expect(await svc.primaHomeClip(link, 'est-sasa', String(ps3[0].clipId))).toBeNull();
  });

  it('refuses a site not tied to an estate, a gate entry that is not a Prima Home one, and anyone but the CMS link', async () => {
    const untied = await setup(false);
    await expect(untied.svc.cmsClipPart(untied.cms, partsOf(fakeMp4(800), untied.meta())[0], 'x')).rejects.toThrow(
      /not tied to a Prima Home estate/,
    );
    const { svc, cms, link, meta, ds, site } = await setup();
    ds.gateEntries.push({ id: 'ge-plain', ref: 'GE-PLAIN', companyId: site.companyId, siteId: site.id, inAt: NOW } as unknown as GateEntry);
    await expect(svc.cmsClipPart(cms, partsOf(fakeMp4(800), meta({ gateRef: 'GE-PLAIN' }))[0], 'x')).rejects.toThrow(
      /not a Prima Home entry/,
    );
    await expect(svc.cmsClipPart(link, partsOf(fakeMp4(800), meta())[0], 'x')).rejects.toThrow();
  });

  it('lists clip requests for the CMS desk, answers them with a clip or with no clip, and sends cms.clip for a CMS event', async () => {
    const { ds, svc, cms, send, out, meta, site } = await setup();
    expect(await send('clip.request', 'cr:1', { requestId: 'CR-1', gateRef: 'GE-NOPE', reason: 'dispute' })).toMatchObject({
      status: 'held',
      reason: 'unknown_gate_ref',
    });
    expect(await send('clip.request', 'cr:2', { requestId: 'CR-2', reason: 'fight' })).toMatchObject({
      status: 'held',
      reason: 'bad_payload',
    });
    expect((await send('clip.request', 'cr:3', { requestId: 'CR-3', gateRef: 'GE-CLIP-1', reason: 'dispute' })).status).toBe('saved');
    expect(
      (await send('clip.request', 'cr:4', { requestId: 'CR-4', at: '2026-12-05T01:00:00Z', place: 'Lobby', reason: 'incident' })).status,
    ).toBe('saved');
    expect((await send('clip.request', 'cr:5', { requestId: 'CR-5', at: '2026-12-05T01:00:00Z', reason: 'police' })).status).toBe('saved');
    expect(
      (await send('clip.request', 'cr:5', { requestId: 'CR-5', at: '2026-12-05T01:00:00Z', reason: 'police', withdrawn: true }, 2)).status,
    ).toBe('saved');
    let reqs = (await svc.cmsClipRequests(cms)).requests;
    expect(reqs.map((r) => r.requestId)).toEqual(['CR-3', 'CR-4']);
    expect(reqs[0]).toMatchObject({ siteId: site.id, gateRef: 'GE-CLIP-1', entryIn: myt(TODAY, '10:00'), reason: 'dispute' });
    // Answer CR-3 with a clip: the gate entry comes from the request.
    await svc.cmsClipPart(cms, partsOf(fakeMp4(900), meta({ gateRef: null, requestId: 'CR-3' }))[0], 'Operator Synthetic');
    expect(out('gate.clip')[0]).toMatchObject({ gateRef: 'GE-CLIP-1', requestId: 'CR-3' });
    // Answer CR-4 with no clip.
    await expect(svc.cmsClipNone(cms, { siteId: site.id, requestId: 'CR-4', reason: 'lost', note: 'checked' }, 'x')).rejects.toThrow(
      /reason is one of/,
    );
    await svc.cmsClipNone(
      cms,
      { siteId: site.id, requestId: 'CR-4', reason: 'overwritten', note: 'Recorder keeps 14 days only' },
      'Operator Synthetic',
    );
    expect(out('cms.clip')[0]).toMatchObject({ clipRef: null, requestId: 'CR-4', noneReason: 'overwritten' });
    expect(JSON.stringify(out('cms.clip'))).not.toContain('Recorder keeps');
    reqs = (await svc.cmsClipRequests(cms)).requests;
    expect(reqs).toEqual([]);
    // A clip for a CMS alarm at the site goes as cms.clip with the same event id as cms.event.
    ds.siteAlarms.push({
      id: 'cms-ev-clip-1',
      companyId: site.companyId,
      siteId: site.id,
      kind: 'INTRUSION',
      source: 'CMS app',
      at: NOW,
      status: 'new',
    } as unknown as SiteAlarm);
    await svc.cmsClipPart(cms, partsOf(fakeMp4(900), meta({ gateRef: null, eventId: 'ev-clip-1' }))[0], 'Operator Synthetic');
    const ev = out('cms.clip')[1];
    expect(ev.clipRef).toMatch(/^cms-clip:/);
    expect(typeof ev.eventId).toBe('string');
    await expect(svc.cmsClipPart(cms, partsOf(fakeMp4(900), meta({ gateRef: null, eventId: 'ev-nope' }))[0], 'x')).rejects.toThrow(
      /no CMS alarm/,
    );
    const board = await svc.homeClipsBoard(await svc.user('u-om-klang'), site.id);
    expect(board.installed && board.clips.length).toBe(3);
  });
});
