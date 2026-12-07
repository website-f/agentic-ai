// Camera clips for Prima Home against the real local PostgreSQL 16 with row-level security (docs/prima-home/11; Fauzan,
// 5 Dec 2026: "Yes. Store for 6 month"; tables cms_clips and cms_clip_parts in module primahome-link-v1). The CMS side
// calls the signed CMS feed routes; Prima Home calls its signed link routes. Synthetic data only: the "video" is a few
// bytes with an MP4 box header, and the test resets the throwaway database. Neither CMS nor Prima Home is called.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { RULES, gateKit } from '@prima/core';
import { Client } from 'pg';
import { Db } from '../src/db';
import { createApp } from '../src/main';
import { purgeRetention } from '../src/purge-retention';
import { resetDb } from '../src/reset-db';

const URL_ = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL_;
const SECRET = 'synthetic-ph-clip-secret-0123456789abcdefgh';
const KEY = 'ph-test-in-clip';
const CMS_KEY = 'cms-feed-key-synthetic';
const CMS_SECRET = 'cms-feed-secret-synthetic-0123456789';
const PART = RULES.cmsClips.value.partBytes;
const moduleSql = (f: string) => readFileSync(resolve(__dirname, '../../../../db/modules', f), 'utf8');

function fakeMp4(size: number): Buffer {
  const b = Buffer.alloc(size, 3);
  b.writeUInt32BE(24, 0);
  b.write('ftypisom', 4, 'latin1');
  return b;
}

describe('Camera clips for Prima Home on PostgreSQL', () => {
  let db: Db;
  let owner: Client;
  let app: INestApplication;
  let base: string;
  let site: { id: string; companyId: string };
  const saved = { ...process.env };

  const cms = async (path: string, payload: unknown) => {
    const body = JSON.stringify(payload);
    const ts = new Date().toISOString();
    const sig = createHmac('sha256', CMS_SECRET).update(`${ts}.`).update(body).digest('hex');
    const res = await fetch(`${base}/api/integrations/cms/v1/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': CMS_KEY, 'x-timestamp': ts, 'x-signature': sig },
      body,
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const home = async (path: string, payload: unknown) => {
    const body = JSON.stringify(payload);
    const p = `/api/integrations/primahome/v1/${path}`;
    const headers = await gateKit.signFeedRequest({ method: 'POST', path: p, body, keyId: KEY, secret: gateKit.utf8(SECRET) });
    const res = await fetch(`${base}${p}`, { method: 'POST', headers, body });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const send = async (kind: string, subjectId: string, payload: Record<string, unknown>) => {
    const now = new Date().toISOString();
    const r = await home('messages', {
      messages: [
        {
          messageId: randomUUID(),
          kind,
          version: 1,
          estateId: 'est-clip',
          companyId: site.companyId,
          siteId: site.id,
          source: 'prima-home',
          subjectId,
          revision: 1,
          correlationId: null,
          occurredAt: now,
          sentAt: now,
          keyId: KEY,
          payload,
        },
      ],
    });
    return (r.body.results as { status: string; reason?: string }[])[0];
  };
  const parts = (bytes: Buffer, over: Record<string, unknown> = {}) => {
    const n = Math.ceil(bytes.length / PART);
    const meta = {
      clipId: `pgclip${randomUUID().replace(/-/g, '').slice(0, 20)}`,
      siteId: site.id,
      gateRef: 'GE-PG-CLIP',
      deviceId: 'cam-gate-1',
      from: '2026-12-05T02:00:00.000Z',
      to: '2026-12-05T02:00:45.000Z',
      reason: 'Disputed entry',
      mime: 'video/mp4',
      sizeBytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      parts: n,
      exportedBy: 'Operator Synthetic',
      ...over,
    };
    return Array.from({ length: n }, (_, i) => ({ ...meta, n: i, data: bytes.subarray(i * PART, (i + 1) * PART).toString('base64') }));
  };

  before(async () => {
    await resetDb(URL_);
    owner = new Client({ connectionString: URL_ });
    await owner.connect();
    for (const f of ['site-log-lock-v1.sql', 'primahome-link-v1.sql', 'gate-home-v1.sql']) await owner.query(moduleSql(f));
    const d = (await owner.query("SELECT data FROM prima.users WHERE id = 'u-dev-sasa-001'")).rows[0].data as { siteIds: string[] };
    site = (await owner.query('SELECT data FROM prima.sites WHERE id = $1', [d.siteIds[0]])).rows[0].data;
    await owner.query('INSERT INTO prima.grants (id, company_id, data) VALUES ($1, $2, $3)', [
      'gr-ph-clip',
      site.companyId,
      {
        id: 'gr-ph-clip',
        userId: 'u-primahome-link',
        companyId: site.companyId,
        scope: 'monitor',
        basis: 'Synthetic link test only',
        validFrom: '2026-01-01',
        validTo: '2027-12-31',
      },
    ]);
    const tie = {
      id: 'phs-CKPGXXXX',
      companyId: site.companyId,
      siteId: site.id,
      siteCode: 'S',
      siteName: 'Site',
      estateId: 'est-clip',
      from: '2026-01-01',
      until: null,
      status: 'active',
      reason: 'Synthetic tie',
      requestedBy: 'OM',
      requestedById: 'u-om',
      requestedAt: '2026-01-01T09:00:00+08:00',
      decidedBy: 'CM',
      decidedById: 'u-cm',
      decidedAt: '2026-01-01T10:00:00+08:00',
      decisionNote: 'ok',
      screensOn: true,
      screensLog: [],
      endedBy: null,
      endedById: null,
      endedAt: null,
      endReason: null,
      keyScopeRemovedAt: null,
      keyScopeRemovedBy: null,
    };
    await owner.query('INSERT INTO prima.primahome_sites (id, company_id, data) VALUES ($1, $2, $3)', [tie.id, site.companyId, tie]);
    const entry = {
      id: 'ge-pg-clip',
      ref: 'GE-PG-CLIP',
      companyId: site.companyId,
      siteId: site.id,
      inAt: new Date().toISOString(),
      outAt: null,
      kind: 'visitor',
      home: { estateId: 'est-clip' },
    };
    await owner.query('INSERT INTO prima.gate_entries (id, company_id, data) VALUES ($1, $2, $3)', [entry.id, site.companyId, entry]);
    const keys = [
      { keyId: KEY, secret: SECRET, companyId: site.companyId, sites: [{ siteId: site.id, estateId: 'est-clip' }], notAfter: null },
    ];
    Object.assign(process.env, {
      PRIMAHOME_LINK: 'on',
      PRIMAHOME_IN_KEYS_JSON: JSON.stringify(keys),
      CMS_FEED_API_KEY: CMS_KEY,
      CMS_FEED_SIGNING_SECRET: CMS_SECRET,
    });
    db = new Db();
    app = await createApp();
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });

  after(async () => {
    await app?.close();
    await owner?.end();
    await db?.onModuleDestroy();
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  });

  it('takes a clip in signed parts, sends gate.clip, serves it once behind the signed link, and clears it on clip.stored', async () => {
    const bytes = fakeMp4(PART + 4321);
    const ps = parts(bytes);
    const clipId = String(ps[0].clipId);
    assert.equal((await cms('clips', { ...ps[0], data: 'x' })).status, 400);
    const unsigned = await fetch(`${base}/api/integrations/cms/v1/clips`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(ps[0]),
    });
    assert.equal(unsigned.status, 401);
    assert.equal((await cms('clips', ps[0])).body.status, 'arriving');
    assert.equal((await cms('clips', ps[1])).body.status, 'sent');
    const out = (await owner.query(`SELECT data->'envelope'->'payload' AS p FROM prima.primahome_outbox WHERE data->>'kind' = 'gate.clip'`))
      .rows;
    assert.equal(out.length, 1);
    assert.equal(out[0].p.clipRef, `cms-clip:${clipId}`);
    assert.ok(!JSON.stringify(out[0].p).includes('Operator Synthetic'));
    // Prima Home: the link, then the clip.
    const link = await home('clip-link', { clipRef: `cms-clip:${clipId}`, estateId: 'est-clip' });
    assert.equal(link.status, 200);
    const got = await fetch(`${base}${link.body.url}`);
    assert.equal(got.status, 200);
    assert.equal(got.headers.get('content-type'), 'video/mp4');
    assert.ok(Buffer.from(await got.arrayBuffer()).equals(bytes));
    const tampered = String(link.body.url).replace(/s=[0-9a-f]{4}/, 's=0000');
    assert.equal((await fetch(`${base}${tampered}`)).status, 404);
    assert.equal((await home('clip-link', { clipRef: 'cms-clip:nosuchclip', estateId: 'est-clip' })).status, 404);
    // Stored at Prima Home: the bytes here are emptied, a part can never be changed back, and the link is gone.
    assert.equal(
      (
        await send('clip.stored', `clip:${clipId}`, {
          clipRef: `cms-clip:${clipId}`,
          storedAt: new Date().toISOString(),
          keepUntil: '2027-06-05',
        })
      ).status,
      'saved',
    );
    const rows = (await owner.query(`SELECT data->>'data' AS d FROM prima.cms_clip_parts WHERE data->>'clipId' = $1`, [clipId])).rows;
    assert.ok(rows.length === 2 && rows.every((r) => r.d === ''));
    await assert.rejects(
      owner.query(`UPDATE prima.cms_clip_parts SET data = jsonb_set(data, '{data}', '"AAAA"') WHERE data->>'clipId' = $1`, [clipId]),
      /only ever emptied/,
    );
    await assert.rejects(
      owner.query(`UPDATE prima.cms_clips SET data = jsonb_set(data, '{sha256}', '"x"') WHERE id = $1`, [clipId]),
      /keeps what it is for/,
    );
    await assert.rejects(owner.query(`DELETE FROM prima.cms_clips WHERE id = $1`, [clipId]), /kept until its keep date/);
    assert.equal((await home('clip-link', { clipRef: `cms-clip:${clipId}`, estateId: 'est-clip' })).status, 404);
  });

  it('lists a Prima Home request for the CMS desk and takes a "no clip" answer', async () => {
    assert.equal(
      (await send('clip.request', 'cr:pg', { requestId: 'CR-PG-1', at: new Date().toISOString(), place: 'Lobby', reason: 'incident' }))
        .status,
      'saved',
    );
    const list = await cms('clip-requests', {});
    assert.equal(list.status, 200);
    assert.deepEqual(
      (list.body.requests as { requestId: string }[]).map((r) => r.requestId),
      ['CR-PG-1'],
    );
    assert.equal(
      (
        await cms('clip-none', {
          siteId: site.id,
          requestId: 'CR-PG-1',
          reason: 'not_recorded',
          note: 'Camera was off',
          exportedBy: 'Operator Synthetic',
        })
      ).status,
      200,
    );
    assert.deepEqual((await cms('clip-requests', {})).body.requests, []);
    const none = (await owner.query(`SELECT data->'envelope'->'payload' AS p FROM prima.primahome_outbox WHERE data->>'kind' = 'cms.clip'`))
      .rows;
    assert.equal(none[0].p.noneReason, 'not_recorded');
  });

  it("another company never sees the site's clips; the clean-up removes emptied parts and keeps records to their date", async () => {
    const mine = await db.asUser('u-cm-sasa', (_svc, _u, store) => store.list('cmsClips', {}));
    assert.ok(mine.length >= 2);
    const theirs = await db.asUser('u-cm-arsh', (_svc, _u, store) => store.list('cmsClips', {}));
    assert.equal(theirs.length, 0);
    const r = await purgeRetention(owner as unknown as Parameters<typeof purgeRetention>[0], 'synthetic test', false);
    assert.equal(r.clipParts, 2);
    assert.equal(r.clips, 0);
  });
});
