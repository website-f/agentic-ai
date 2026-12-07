// Prima Home go-live page for one site against the real local PostgreSQL 16 with row-level security
// (docs/prima-home/08; Fauzan, 5 Dec 2026 "Proceed"). The page is read as the Prima Home link user under its company
// wall, behind the health key. Synthetic data only; the test resets the throwaway database. Prima Home is never called.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { gateKit, type User } from '@prima/core';
import { Client } from 'pg';
import { Db } from '../src/db';
import { createApp } from '../src/main';
import { resetDb } from '../src/reset-db';

const URL_ = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL_;
const SECRET = 'synthetic-ph-golive-secret-0123456789abcdef';
const KEY = 'ph-test-in-golive';
const HKEY = 'synthetic-health-key-0123456789';
const moduleSql = (f: string) => readFileSync(resolve(__dirname, '../../../../db/modules', f), 'utf8');

type Item = { key: string; state: string; detail: string };

describe('Prima Home go-live page on PostgreSQL', () => {
  let db: Db;
  let owner: Client;
  let app: INestApplication;
  let base: string;
  let site: { id: string; companyId: string; code: string; name: string };
  const saved = { ...process.env };
  const page = async (key: string | null, siteId = site.id) =>
    fetch(`${base}/api/health/primahome-site/${siteId}`, { headers: key ? { 'x-prima-health-key': key } : {} });
  const states = async () =>
    Object.fromEntries(((await (await page(HKEY)).json()) as { items: Item[] }).items.map((i) => [i.key, i.state]));

  before(async () => {
    await resetDb(URL_);
    owner = new Client({ connectionString: URL_ });
    await owner.connect();
    for (const f of ['site-log-lock-v1.sql', 'site-device-links-v1.sql', 'primahome-link-v1.sql', 'gate-home-v1.sql'])
      await owner.query(moduleSql(f));
    const d = (await owner.query("SELECT data FROM prima.users WHERE id = 'u-dev-sasa-001'")).rows[0].data as User;
    site = (await owner.query('SELECT data FROM prima.sites WHERE id = $1', [d.siteIds[0]])).rows[0].data;
    await owner.query('INSERT INTO prima.grants (id, company_id, data) VALUES ($1, $2, $3)', [
      'gr-ph-gl',
      site.companyId,
      {
        id: 'gr-ph-gl',
        userId: 'u-primahome-link',
        companyId: site.companyId,
        scope: 'monitor',
        basis: 'Synthetic link test only',
        validFrom: '2026-01-01',
        validTo: '2027-12-31',
      },
    ]);
    const tie = {
      id: 'phs-GKPGXXXX',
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
      { keyId: KEY, secret: SECRET, companyId: site.companyId, sites: [{ siteId: site.id, estateId: 'est-pg' }], notAfter: null },
    ];
    Object.assign(process.env, { PRIMAHOME_LINK: 'on', PRIMAHOME_IN_KEYS_JSON: JSON.stringify(keys), HEALTH_DETAIL_KEY: HKEY });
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

  it('answers nothing without the health key, and nothing for a site the link cannot see', async () => {
    assert.equal((await page(null)).status, 404);
    assert.equal((await page('wrong-key-0123456789abcdef')).status, 404);
    assert.equal((await page(HKEY, 'no-such-site')).status, 404);
    assert.equal((await page(HKEY, 'bad id')).status, 404);
  });

  it('shows each item pass, fail or unknown, and moves as the heartbeat, phones and drills come in', async () => {
    let s = await states();
    assert.deepEqual(
      {
        link: s.link,
        tie: s.tie,
        keys_in: s.keys_in,
        keys_out: s.keys_out,
        heartbeat_in: s.heartbeat_in,
        device: s.device,
        spare: s.spare,
        drill_offline_1h: s.drill_offline_1h,
        cms: s.cms,
      },
      {
        link: 'pass',
        tie: 'pass',
        keys_in: 'pass',
        keys_out: 'fail',
        heartbeat_in: 'unknown',
        device: 'fail',
        spare: 'fail',
        drill_offline_1h: 'unknown',
        cms: 'pass',
      },
    );
    // A signed heartbeat from Prima Home for the estate.
    const body = JSON.stringify({ sentAt: new Date().toISOString(), estates: ['est-pg'] });
    const path = '/api/integrations/primahome/v1/heartbeat';
    const headers = await gateKit.signFeedRequest({ method: 'POST', path, body, keyId: KEY, secret: gateKit.utf8(SECRET) });
    assert.equal((await fetch(`${base}${path}`, { method: 'POST', headers, body })).status, 200);
    // Two enrolled phones, one seen just now.
    const link = (n: number, seen: string | null) => ({
      id: `sdl-GKPGX${n + 1}`,
      companyId: site.companyId,
      siteId: site.id,
      siteCode: site.code,
      siteName: site.name,
      userId: `u-dev-${site.id}`,
      status: 'enrolled',
      reason: 'Synthetic',
      requestedAt: '2026-12-01T09:00:00+08:00',
      requestedBy: 'OM',
      requestedById: 'u-om',
      decidedAt: '2026-12-01T10:00:00+08:00',
      decidedBy: 'IT',
      decidedById: 'u-it',
      decisionNote: 'ok',
      codeHash: null,
      codeShownAt: null,
      codeExpiresAt: null,
      codeShownCount: 1,
      tries: 0,
      phoneKeyHash: 'a'.repeat(64),
      phoneLabel: `Phone ${n}`,
      enrolledAt: '2026-12-01T11:00:00+08:00',
      lastSeenAt: seen,
      endedAt: null,
      endedBy: null,
      endedById: null,
      endReason: null,
    });
    for (const [n, seen] of [
      [1, new Date().toISOString()],
      [2, '2026-12-01T11:00:00+08:00'],
    ] as const)
      await owner.query('INSERT INTO prima.site_device_links (id, company_id, data) VALUES ($1, $2, $3)', [
        `sdl-GKPGX${n + 1}`,
        site.companyId,
        link(n, seen),
      ]);
    await db.asUser('u-fauzan', (svc, u) =>
      svc.gateDrillRecord(u, site.id, { kind: 'offline_1h', passed: true, note: 'Line pulled one hour; queue synced after' }),
    );
    s = await states();
    assert.equal(s.heartbeat_in, 'pass');
    assert.notEqual(s.heartbeat_out, 'pass');
    assert.equal(s.device, 'pass');
    assert.equal(s.spare, 'pass');
    assert.equal(s.drill_offline_1h, 'pass');
    assert.equal(s.drill_offline_24h, 'unknown');
    // Reading the page changed nothing.
    const n = (await owner.query('SELECT count(*)::int AS n FROM prima.primahome_outbox')).rows[0].n;
    await states();
    assert.equal((await owner.query('SELECT count(*)::int AS n FROM prima.primahome_outbox')).rows[0].n, n);
  });
});
