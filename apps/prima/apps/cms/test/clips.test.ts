// Camera clips for Prima Home from the CMS desk (clips.ts). Synthetic data only: the "recorder" and "Prima Secure" are
// stand-ins in the test, and the "video" is a few bytes with an MP4 box header.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { CLIP_MAX_SEC, CLIP_PART_BYTES, clipUrls, exportClip, exportProblem, recorderConfig, recorderUrl } from '../src/clips';
import { demoDirectory } from '../src/demo';
import { makeEvent, verify } from '../src/event';
import { Hub } from '../src/hub';
import { GateLists } from '../src/adaptors/anpr';
import { handler, type ServerConfig } from '../src/server';

const T0 = new Date('2026-12-05T02:00:00Z');
const LINK = {
  url: 'https://prima.example.invalid/api/integrations/cms/v1/events',
  directoryUrl: 'https://prima.example.invalid/api/integrations/cms/v1/directory',
  key: 'cms-key',
  secret: 'cms-secret-synthetic',
};
const OP = 'k'.repeat(30);

function fakeMp4(size: number): Buffer {
  const b = Buffer.alloc(size, 5);
  b.writeUInt32BE(24, 0);
  b.write('ftypisom', 4, 'latin1');
  return b;
}

function recorder(bytes: Buffer, seen: string[] = []) {
  return async (url: string) => {
    seen.push(url);
    return {
      ok: true,
      status: 200,
      headers: { get: (n: string) => (n === 'content-length' ? String(bytes.length) : null) },
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer,
    };
  };
}

function prima(got: Record<string, unknown>[], failFirst = 0) {
  let fails = failFirst;
  return async (url: string, init: RequestInit) => {
    const body = String(init.body);
    assert.ok(verify(init.headers as Record<string, unknown>, body, LINK.key, LINK.secret, T0.getTime()), 'signed');
    if (fails-- > 0) throw new Error('line dropped');
    const b = JSON.parse(body) as Record<string, unknown>;
    got.push({ url, ...b });
    const last = typeof b.n === 'number' && b.n === (b.parts as number) - 1;
    return {
      ok: true,
      status: 200,
      json: async () => (url.endsWith('/clip-requests') ? { requests: [{ requestId: 'CR-1' }] } : { status: last ? 'sent' : 'arriving' }),
    };
  };
}

const ask = {
  siteId: 'site-jbk-plaza',
  deviceId: 'cam-gate-1',
  from: '2026-12-05T01:59:30Z',
  to: '2026-12-05T02:00:30Z',
  reason: 'Prima Home request: dispute',
  requestId: 'CR-1',
};
const REC = { template: 'https://nvr-gw.site.example.invalid/clip?camera={device}&start={from}&end={to}', auth: 'Basic synthetic' };

describe('camera clips for Prima Home', () => {
  it('checks the ask and builds the recorder address', () => {
    assert.equal(exportProblem(ask), null);
    assert.match(exportProblem({ ...ask, to: '2026-12-05T02:05:00Z' }) ?? '', new RegExp(`1 to ${CLIP_MAX_SEC} seconds`));
    assert.match(exportProblem({ ...ask, requestId: null }) ?? '', /Say which/);
    assert.equal(
      recorderUrl(ask, REC),
      'https://nvr-gw.site.example.invalid/clip?camera=cam-gate-1&start=2026-12-05T01%3A59%3A30.000Z&end=2026-12-05T02%3A00%3A30.000Z',
    );
    assert.equal(recorderUrl({ ...ask, clipUrl: 'https://nvr/event/9.mp4' }, REC), 'https://nvr/event/9.mp4');
    assert.equal(recorderUrl(ask, { template: null, auth: null }), null);
    assert.throws(() => recorderConfig({ CMS_RECORDER_CLIP_URL: 'https://nvr/clip?camera={device}' }), /\{from\}/);
    assert.deepEqual(clipUrls(LINK), {
      clips: 'https://prima.example.invalid/api/integrations/cms/v1/clips',
      none: 'https://prima.example.invalid/api/integrations/cms/v1/clip-none',
      requests: 'https://prima.example.invalid/api/integrations/cms/v1/clip-requests',
    });
  });

  it('sends the clip in signed parts that join back to the same bytes, retrying a dropped part', async () => {
    const bytes = fakeMp4(CLIP_PART_BYTES * 2 + 123);
    const got: Record<string, unknown>[] = [];
    const r = await exportClip(ask, 'Operator A', LINK, REC, { fetch: recorder(bytes), send: prima(got, 1), now: () => T0.getTime() });
    assert.equal(r.status, 'sent');
    assert.equal(got.length, 3);
    const whole = Buffer.concat(got.sort((a, b) => (a.n as number) - (b.n as number)).map((p) => Buffer.from(String(p.data), 'base64')));
    assert.ok(whole.equals(bytes));
    assert.equal(got[0].sha256, createHash('sha256').update(bytes).digest('hex'));
    assert.equal(got[0].mime, 'video/mp4');
    assert.equal(got[0].exportedBy, 'Operator A');
    assert.ok(got.every((p) => p.clipId === r.clipId && p.parts === 3));
  });

  it('refuses what is not a video, and reports a recorder that does not answer', async () => {
    const got: Record<string, unknown>[] = [];
    const r = await exportClip(ask, 'Operator A', LINK, REC, {
      fetch: recorder(Buffer.from('<html>login</html>')),
      send: prima(got),
      now: () => T0.getTime(),
    });
    assert.equal(r.status, 'refused');
    assert.match(r.reason ?? '', /MP4 or WebM/);
    assert.equal(got.length, 0);
    const down = await exportClip(ask, 'Operator A', LINK, REC, {
      fetch: async () => {
        throw new Error('timeout');
      },
      send: prima(got),
      now: () => T0.getTime(),
    });
    assert.equal(down.status, 'failed');
  });

  it('serves the desk routes to a signed-in operator only, and is off without the Prima link', async () => {
    const hub = new Hub(demoDirectory(T0), () => T0);
    hub.ingest(
      makeEvent({
        id: 'ev-clip-9',
        kind: 'INTRUSION',
        companyId: 'co-jbk',
        siteId: 'site-jbk-plaza',
        deviceId: 'cam-gate-1',
        source: 'test',
        occurredAt: T0.toISOString(),
        summary: 'Synthetic intrusion',
        clipUrl: 'https://nvr/event/9.mp4',
        detail: {},
        receivedAt: T0.toISOString(),
      }),
    );
    const got: Record<string, unknown>[] = [];
    const seen: string[] = [];
    const cfg = (link: boolean): ServerConfig => ({
      operators: new Map([[OP, 'Operator A']]),
      gateway: { key: 'gw', secret: 'gw-secret' },
      prima: { key: 'pr', secret: 'pr-secret' },
      primaLink: link ? LINK : null,
      recorder: REC,
      clipFetch: recorder(fakeMp4(4000), seen),
      clipSend: prima(got),
    });
    for (const on of [true, false]) {
      const srv = createServer(
        (req, res) => void handler(cfg(on), { hub, lists: new GateLists(), routes: new Map() }, () => T0.getTime())(req, res),
      );
      await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
      const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
      const call = (path: string, body?: unknown, key = OP) =>
        fetch(base + path, {
          method: body ? 'POST' : 'GET',
          headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
          body: body ? JSON.stringify(body) : undefined,
        });
      try {
        assert.equal((await call('/api/clips/requests', undefined, 'wrong'.repeat(6))).status, 401);
        if (!on) {
          assert.equal((await call('/api/clips/requests')).status, 404);
          continue;
        }
        assert.deepEqual(await (await call('/api/clips/requests')).json(), { requests: [{ requestId: 'CR-1' }] });
        const ex = await call('/api/clips/export', {
          eventId: 'ev-clip-9',
          from: '2026-12-05T01:59:50Z',
          to: '2026-12-05T02:00:20Z',
          reason: 'Intrusion at the gate',
        });
        assert.equal(ex.status, 200);
        assert.equal(seen[0], 'https://nvr/event/9.mp4');
        const part = got.find((g) => String(g.url).endsWith('/clips'))!;
        assert.equal(part.siteId, 'site-jbk-plaza');
        assert.equal(part.eventId, 'ev-clip-9');
        assert.equal((await call('/api/clips/export', { eventId: 'ev-nope', from: ask.from, to: ask.to, reason: 'x x x' })).status, 400);
        const none = await call('/api/clips/none', {
          siteId: 'site-jbk-plaza',
          requestId: 'CR-1',
          reason: 'overwritten',
          note: 'Recorder keeps 14 days',
        });
        assert.equal(none.status, 200);
        assert.equal(got.at(-1)!.exportedBy, 'Operator A');
      } finally {
        srv.close();
      }
    }
  });
});
