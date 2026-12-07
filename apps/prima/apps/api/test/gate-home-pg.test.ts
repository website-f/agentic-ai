// Gate records at Prima Home sites against the real local PostgreSQL 16 with row-level security (docs/prima-home/03;
// Fauzan, 5 Dec 2026 "Go"; module gate-home-v1 over site-log-lock-v1 and primahome-link-v1). Synthetic data only; the
// test resets the throwaway database. Prima Home is never called.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { demoPin, gateKit, type User } from '@prima/core';
import { Client } from 'pg';
import { Db } from '../src/db';
import { createApp } from '../src/main';
import { resetDb } from '../src/reset-db';

const URL_ = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL_;
const SECRET = 'synthetic-ph-gate-secret-0123456789abcdef';
const moduleSql = (f: string) => readFileSync(resolve(__dirname, '../../../../db/modules', f), 'utf8');
const jpeg = (n: number) => `data:image/jpeg;base64,${Buffer.from(`synthetic pg gate photo ${n}`).toString('base64')}`;
let ref = 0;
const cref = () => `pg-ph-gate-${String(++ref).padStart(6, '0')}`;

describe('Prima Home gate records on PostgreSQL', () => {
  let db: Db;
  let owner: Client;
  let app: INestApplication;
  let base: string;
  let site: { id: string; companyId: string; lat: number; lng: number };
  let sign: { staffNo: string; pin: string };
  const saved = { ...process.env };
  const photo = (n: number) => ({ image: jpeg(n), lat: site.lat, lng: site.lng, accuracyM: 8 });
  const home = (over: Record<string, unknown> = {}) => ({
    unitLabel: 'B-3-1',
    answer: 'no_answer' as const,
    peopleCount: 2,
    companions: [{ name: 'Sample Companion', idKind: 'mykad' as const, idLast4: '1234' }],
    visitKind: 'guest' as const,
    qr: 'valid' as const,
    ...over,
  });
  const visitor = {
    name: 'Sample Visitor',
    idKind: 'driving_licence' as const,
    idLast4: '5678',
    idRead: 'scan' as const,
    host: '',
    purpose: 'Family visit',
    face: { score: 0.95, live: true },
  };
  const dev = <R>(fn: Parameters<Db['asUser']>[1]) => db.asUser('u-dev-sasa-001', fn) as Promise<R>;

  before(async () => {
    await resetDb(URL_);
    owner = new Client({ connectionString: URL_ });
    await owner.connect();
    for (const f of ['site-log-lock-v1.sql', 'primahome-link-v1.sql', 'gate-home-v1.sql', 'gate-home-v1.sql'])
      await owner.query(moduleSql(f));
    const d = (await owner.query("SELECT data FROM prima.users WHERE id = 'u-dev-sasa-001'")).rows[0].data as User;
    site = (await owner.query('SELECT data FROM prima.sites WHERE id = $1', [d.siteIds[0]])).rows[0].data;
    const guard = (
      await owner.query(
        "SELECT data FROM prima.people WHERE data->>'companyId' = $1 AND data->>'status' = 'active' AND data->>'staffNo' IS NOT NULL AND data->>'pinHash' IS NOT NULL LIMIT 1",
        [site.companyId],
      )
    ).rows[0].data as { staffNo: string };
    sign = { staffNo: guard.staffNo, pin: demoPin(guard.staffNo) };
    await owner.query('INSERT INTO prima.grants (id, company_id, data) VALUES ($1, $2, $3)', [
      'gr-ph-gate',
      site.companyId,
      {
        id: 'gr-ph-gate',
        userId: 'u-primahome-link',
        companyId: site.companyId,
        scope: 'monitor',
        basis: 'Synthetic link test only',
        validFrom: '2026-01-01',
        validTo: '2027-12-31',
      },
    ]);
    const tie = {
      id: 'phs-GATEPGXX',
      companyId: site.companyId,
      siteId: site.id,
      siteCode: 'S',
      siteName: 'Site',
      estateId: 'est-pg',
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
    const keys = [
      {
        keyId: 'ph-test-in-gate',
        secret: SECRET,
        companyId: site.companyId,
        sites: [{ siteId: site.id, estateId: 'est-pg' }],
        notAfter: null,
      },
    ];
    Object.assign(process.env, { PRIMAHOME_LINK: 'on', PRIMAHOME_IN_KEYS_JSON: JSON.stringify(keys) });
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

  it('keeps unit, pass and answer write-once; only the count out is added once, and flags only grow', async () => {
    const r = await dev<{ entry: { id: string; keepUntil: string } }>((svc, u) =>
      svc.gateIn(u, { ...sign, kind: 'visitor', clientRef: cref(), visitor, photo: photo(1), home: home() }),
    );
    const id = r.entry.id;
    const row = (await owner.query('SELECT data FROM prima.gate_entries WHERE id = $1', [id])).rows[0].data;
    assert.equal(row.home.unitLabel, 'B-3-1');
    // No photo bytes in the gate record: ids only.
    assert.ok(!JSON.stringify(row).includes('data:image'));
    for (const bad of [
      `jsonb_set(data, '{home,unitLabel}', '"B-9-9"')`,
      `jsonb_set(data, '{home,peopleCount}', '5')`,
      `jsonb_set(data, '{flags}', '[]')`,
      // A flag the gate did not write cannot be added later (PATTERN_FLAG may already be there at night, so use another).
      `jsonb_set(data, '{flags}', (data->'flags') || '["PLATE_ON_WATCH"]')`,
      `jsonb_set(data, '{keepUntil}', '"2028-01-01"')`,
    ])
      await assert.rejects(owner.query(`UPDATE prima.gate_entries SET data = ${bad} WHERE id = $1`, [id]), /never changed/);
    await owner.query(`UPDATE prima.gate_entries SET data = jsonb_set(data, '{flags}', (data->'flags') || '["OVERSTAY"]') WHERE id = $1`, [
      id,
    ]);
    const out = await dev<{ home: { peopleCountOut: number }; flags: string[] }>((svc, u) =>
      svc.gateOut(u, id, { ...sign, peopleCountOut: 1 }),
    );
    assert.equal(out.home.peopleCountOut, 1);
    assert.ok(out.flags.includes('PEOPLE_COUNT_DIFFERS'));
    await assert.rejects(
      owner.query(`UPDATE prima.gate_entries SET data = jsonb_set(data, '{home,peopleCountOut}', '2') WHERE id = $1`, [id]),
      /never changed/,
    );
    // A plain entry cannot gain a Prima Home part later.
    const plain = await dev<{ entry: { id: string } }>((svc, u) =>
      svc.gateIn(u, { ...sign, kind: 'vehicle', clientRef: cref(), vehicle: { plate: 'WXY 1234', plateRead: 'scan' }, photo: photo(2) }),
    );
    await assert.rejects(
      owner.query(`UPDATE prima.gate_entries SET data = jsonb_set(data, '{home}', '{"unitLabel":"X"}') WHERE id = $1`, [plain.entry.id]),
      /never changed/,
    );
  });

  it('a refusal is write-once except the OM seen mark, once; an inside check never changes', async () => {
    const r = await dev<{ refusal: { id: string } }>((svc, u) =>
      svc.gateRefuse(u, {
        ...sign,
        clientRef: cref(),
        reason: 'id_name_mismatch',
        visitor: { name: 'Sample Visitor', idKind: 'mykad', idLast4: '4321' },
        unitLabel: 'B-3-1',
        photo: photo(3),
      }),
    );
    await assert.rejects(
      owner.query(`UPDATE prima.gate_refusals SET data = jsonb_set(data, '{reason}', '"other"') WHERE id = $1`, [r.refusal.id]),
      /never changed/,
    );
    await assert.rejects(owner.query('DELETE FROM prima.gate_refusals WHERE id = $1', [r.refusal.id]), /2 years/);
    const out = (
      await owner.query(
        `SELECT count(*)::int AS n FROM prima.primahome_outbox WHERE data->>'kind' = 'gate.refused' AND data->>'subjectId' = $1`,
        [r.refusal.id],
      )
    ).rows[0].n;
    assert.equal(out, 1);
    const payload = (
      await owner.query(`SELECT data->'envelope'->'payload' AS p FROM prima.primahome_outbox WHERE data->>'subjectId' = $1`, [r.refusal.id])
    ).rows[0].p;
    assert.ok(!JSON.stringify(payload).includes(sign.staffNo));
    await owner.query(
      `UPDATE prima.gate_refusals SET data = data || '{"omSeenAt":"2026-12-05T10:00:00+08:00","omSeenBy":"OM"}' WHERE id = $1`,
      [r.refusal.id],
    );
    await assert.rejects(
      owner.query(`UPDATE prima.gate_refusals SET data = data || '{"omSeenBy":"Someone else"}' WHERE id = $1`, [r.refusal.id]),
      /seen once/,
    );
    const e = await dev<{ entry: { id: string } }>((svc, u) =>
      svc.gateIn(u, { ...sign, kind: 'visitor', clientRef: cref(), visitor, photo: photo(4), home: home() }),
    );
    const c = await dev<{ check: { id: string } }>((svc, u) =>
      svc.gateInsideCheck(u, e.entry.id, { ...sign, clientRef: cref(), outcome: 'staying' }),
    );
    await assert.rejects(
      owner.query(`UPDATE prima.gate_inside_checks SET data = jsonb_set(data, '{outcome}', '"left_unseen"') WHERE id = $1`, [c.check.id]),
      /written once/,
    );
    assert.equal((await owner.query('SELECT data FROM prima.gate_entries WHERE id = $1', [e.entry.id])).rows[0].data.outAt, null);
  });

  it('a site keep period changes new records only, and keeps its history', async () => {
    const first = await dev<{ entry: { id: string; keepUntil: string } }>((svc, u) =>
      svc.gateIn(u, { ...sign, kind: 'visitor', clientRef: cref(), visitor, photo: photo(5), home: home() }),
    );
    await db.asUser('u-pdpa', (svc, u) => svc.gateKeepSet(u, site.id, { keepYears: 3, reason: 'Client and lawyer agreed 3 years' }));
    await assert.rejects(
      owner.query(`UPDATE prima.gate_keep_settings SET data = jsonb_set(data, '{history}', '[]') WHERE id = $1`, [`gks-${site.id}`]),
      /history/,
    );
    const second = await dev<{ entry: { keepUntil: string } }>((svc, u) =>
      svc.gateIn(u, { ...sign, kind: 'visitor', clientRef: cref(), visitor, photo: photo(6), home: home() }),
    );
    assert.equal(Number(second.entry.keepUntil.slice(0, 4)) - Number(first.entry.keepUntil.slice(0, 4)), -4);
    assert.equal(
      (await owner.query('SELECT data->>$2 AS k FROM prima.gate_entries WHERE id = $1', [first.entry.id, 'keepUntil'])).rows[0].k,
      first.entry.keepUntil,
    );
  });

  it('the still-inside list uses its index under the company wall (200,000 synthetic rows)', async () => {
    await owner.query('ALTER TABLE prima.gate_entries DISABLE TRIGGER USER');
    await owner.query(
      `INSERT INTO prima.gate_entries (id, company_id, data)
       SELECT 'gate-synthetic-' || g, $1::text, jsonb_build_object('id', 'gate-synthetic-' || g, 'companyId', $1::text, 'siteId', 'site-synthetic-' || (g % 50), 'inAt', '2026-01-01T00:00:00+08:00', 'receivedAt', '2026-01-01T00:00:00+08:00', 'outAt', CASE WHEN g % 400 = 0 THEN 'null'::jsonb ELSE '"2026-01-01T01:00:00+08:00"'::jsonb END)
       FROM generate_series(1, 200000) g`,
      [site.companyId],
    );
    await owner.query('ALTER TABLE prima.gate_entries ENABLE TRIGGER USER');
    await owner.query('ANALYZE prima.gate_entries');
    await owner.query('BEGIN');
    try {
      await owner.query('SET LOCAL ROLE prima_app');
      await owner.query(
        `SELECT set_config('app.company_ids', $1, true), set_config('app.user_id', 'u-dev-sasa-001', true), set_config('app.group_user', 'off', true), set_config('app.walls', '', true)`,
        [site.companyId],
      );
      const plan = (
        await owner.query(
          `EXPLAIN SELECT data FROM prima.gate_entries WHERE company_id = $1 AND data->>'siteId' = $2 AND data->'outAt' = 'null'::jsonb`,
          [site.companyId, 'site-synthetic-7'],
        )
      ).rows
        .map((r) => r['QUERY PLAN'])
        .join('\n');
      assert.match(plan, /gate_entries_inside/, plan);
      const n = (
        await owner.query(
          `SELECT count(*)::int AS n FROM prima.gate_entries WHERE company_id = $1 AND data->>'siteId' = $2 AND data->'outAt' = 'null'::jsonb`,
          [site.companyId, 'site-synthetic-0'],
        )
      ).rows[0].n;
      assert.equal(n, 500);
    } finally {
      await owner.query('ROLLBACK');
    }
  });

  it('Prima Home gets a face photo through a signed 10-minute link, only for its own estate', async () => {
    const r = await dev<{ entry: { photoIds: string[] } }>((svc, u) =>
      svc.gateIn(u, { ...sign, kind: 'visitor', clientRef: cref(), visitor, photo: photo(7), home: home() }),
    );
    const call = async (body: unknown) => {
      const text = JSON.stringify(body);
      const path = '/api/integrations/primahome/v1/photo-link';
      const headers = await gateKit.signFeedRequest({
        method: 'POST',
        path,
        body: text,
        keyId: 'ph-test-in-gate',
        secret: gateKit.utf8(SECRET),
      });
      const res = await fetch(`${base}${path}`, { method: 'POST', headers, body: text });
      return { status: res.status, body: (res.status === 200 ? await res.json() : null) as { url: string; expiresAt: string } };
    };
    const ok = await call({ photoRef: `ps-photo:${r.entry.photoIds[0]}`, estateId: 'est-pg' });
    assert.equal(ok.status, 200);
    const got = await fetch(`${base}${ok.body.url}`);
    assert.equal(got.status, 200);
    assert.equal(got.headers.get('content-type'), 'image/jpeg');
    assert.equal(Buffer.from(await got.arrayBuffer()).toString(), 'synthetic pg gate photo 7');
    // Another estate, a tampered link, a longer expiry and an unsigned call are all refused.
    assert.equal((await call({ photoRef: `ps-photo:${r.entry.photoIds[0]}`, estateId: 'est-other' })).status, 404);
    assert.equal((await fetch(`${base}${ok.body.url.replace('e=est-pg', 'e=est-other')}`)).status, 404);
    const u = new URL(ok.body.url, base);
    u.searchParams.set('x', String(Number(u.searchParams.get('x')) + 3600));
    assert.equal((await fetch(u)).status, 404);
    assert.equal(
      (
        await fetch(`${base}/api/integrations/primahome/v1/photo-link`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        })
      ).status,
      401,
    );
  });
});
