// The Prima Home parcel desk against the real local PostgreSQL 16 with row-level security (docs/prima-home/05; Fauzan,
// 5 Dec 2026 "Go"; table home_parcel_events in module primahome-link-v1). Messages arrive over the signed
// link route; the device and office steps run as their users under the company wall. Synthetic data only; the test
// resets the throwaway database. Prima Home is never called.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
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
const SECRET = 'synthetic-ph-parcels-secret-0123456789abcdef';
const KEY = 'ph-test-in-parcels';
const moduleSql = (f: string) => readFileSync(resolve(__dirname, '../../../../db/modules', f), 'utf8');
const jpeg = (n: number) => `data:image/jpeg;base64,${Buffer.from(`synthetic pg parcel label ${n}`).toString('base64')}`;
let ref = 0;
const cref = () => `pg-ph-pcl-${String(++ref).padStart(6, '0')}`;
const iso = (ms: number) => new Date(ms).toISOString();

describe('Prima Home parcel desk on PostgreSQL', () => {
  let db: Db;
  let owner: Client;
  let app: INestApplication;
  let base: string;
  let site: { id: string; companyId: string; lat: number; lng: number };
  let sign: { staffNo: string; pin: string };
  const saved = { ...process.env };
  const photo = (n: number) => ({ image: jpeg(n), lat: site.lat, lng: site.lng, accuracyM: 8 });
  const visitor = (name = 'Sample Guest') => ({
    name,
    idKind: 'driving_licence' as const,
    idLast4: '5678',
    idRead: 'scan' as const,
    host: '',
    purpose: 'Dinner',
    face: { score: 0.95, live: true },
  });
  const dev = <R>(fn: Parameters<Db['asUser']>[1]) => db.asUser('u-dev-sasa-001', fn) as Promise<R>;
  const office = <R>(fn: Parameters<Db['asUser']>[1]) => db.asUser('u-fauzan', fn) as Promise<R>;

  /** Sends one message from Prima Home over the signed link route. */
  const send = async (kind: string, subjectId: string, payload: Record<string, unknown>, revision = 1) => {
    const now = new Date().toISOString();
    const body = JSON.stringify({
      messages: [
        {
          messageId: randomUUID(),
          kind,
          version: 1,
          estateId: 'est-pg',
          companyId: site.companyId,
          siteId: site.id,
          source: 'prima-home',
          subjectId,
          revision,
          correlationId: null,
          occurredAt: now,
          sentAt: now,
          keyId: KEY,
          payload,
        },
      ],
    });
    const path = '/api/integrations/primahome/v1/messages';
    const headers = await gateKit.signFeedRequest({ method: 'POST', path, body, keyId: KEY, secret: gateKit.utf8(SECRET) });
    const res = await fetch(`${base}${path}`, { method: 'POST', headers, body });
    assert.equal(res.status, 200);
    return ((await res.json()) as { results: { status: string; reason?: string }[] }).results[0];
  };
  const pass = (id: string, over: Record<string, unknown> = {}) => ({
    passId: id,
    unitLabel: 'B-3-1',
    guestName: 'Sample Guest',
    plate: null,
    purpose: 'Dinner',
    kind: 'guest',
    validFrom: iso(Date.now() - 3_600_000),
    validTo: iso(Date.now() + 6 * 3_600_000),
    entriesAllowed: 1,
    qrKeyId: 'qk-pg',
    rotationSeed: 'c2VlZC1zZWVkLXNlZWQtc2VlZA',
    codeSalt: 'salt-pg',
    codeHash: 'b'.repeat(64),
    flags: [],
    ...over,
  });

  before(async () => {
    await resetDb(URL_);
    owner = new Client({ connectionString: URL_ });
    await owner.connect();
    for (const f of ['site-log-lock-v1.sql', 'primahome-link-v1.sql', 'gate-home-v1.sql']) await owner.query(moduleSql(f));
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
      'gr-ph-pcl',
      site.companyId,
      {
        id: 'gr-ph-pcl',
        userId: 'u-primahome-link',
        companyId: site.companyId,
        scope: 'monitor',
        basis: 'Synthetic link test only',
        validFrom: '2026-01-01',
        validTo: '2027-12-31',
      },
    ]);
    const tie = {
      id: 'phs-PCPGXXXX',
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

  it('a parcel in, its code and the hand-over; records are written once and never sent with the guard', async () => {
    assert.equal(
      (
        await send('units.roll', 'roll', {
          units: [{ unitLabel: 'B-3-1', noApp: false, empty: false, plates: [] }],
          serviceVehicles: [],
          services: ['parcels'],
        })
      ).status,
      'saved',
    );
    const r = await dev<{ events: { id: string; parcelId: string }[] }>((svc, u) =>
      svc.homeParcelAct(u, 'in', { ...sign, clientRef: cref(), unitLabel: 'B-3-1', shelf: 'S1', photo: photo(1) }),
    );
    const e = r.events[0];
    const salt = 'pg-salt';
    assert.equal(
      (
        await send('parcel.code', 'ph-pg-1', {
          parcelId: 'ph-pg-1',
          intakeId: e.parcelId,
          unitLabel: 'B-3-1',
          salt,
          codeHash: await gateKit.hashPassCode(salt, '246810'),
          attemptsLeft: 5,
        })
      ).status,
      'saved',
    );
    const s = await dev<{ parcels: { id: string; code: { codeHash: string } | null }[] }>((svc, u) => svc.primaHomeGateSync(u, {}));
    assert.equal(s.parcels[0].id, 'ph-pg-1');
    assert.equal(s.parcels[0].code?.codeHash, await gateKit.hashPassCode(salt, '246810'));
    await dev((svc, u) =>
      svc.homeParcelAct(u, 'collect', {
        ...sign,
        clientRef: cref(),
        parcelId: 'ph-pg-1',
        collectedByRole: 'resident',
        collectedByName: 'Sample Owner',
      }),
    );
    await assert.rejects(
      dev((svc, u) =>
        svc.homeParcelAct(u, 'collect', {
          ...sign,
          clientRef: cref(),
          parcelId: 'ph-pg-1',
          collectedByRole: 'resident',
          collectedByName: 'Sample Owner',
        }),
      ),
      /already left/,
    );
    const out = (await owner.query(`SELECT data->'envelope' AS e FROM prima.primahome_outbox WHERE data->>'kind' = 'parcel.event'`)).rows;
    assert.equal(out.length, 2);
    for (const o of out) assert.ok(!JSON.stringify(o.e).includes(sign.staffNo));
    await assert.rejects(
      owner.query(`UPDATE prima.home_parcel_events SET data = jsonb_set(data, '{shelf}', '"S9"') WHERE id = $1`, [e.id]),
      /written once/,
    );
    await assert.rejects(owner.query('DELETE FROM prima.home_parcel_events WHERE id = $1', [e.id]), /keep date/);
    // Past its keep date the clean-up job may delete it.
    await owner.query('ALTER TABLE prima.home_parcel_events DISABLE TRIGGER home_parcel_events_guard');
    await owner.query(`UPDATE prima.home_parcel_events SET data = jsonb_set(data, '{keepUntil}', '"2020-01-01"') WHERE id = $1`, [e.id]);
    await owner.query('ALTER TABLE prima.home_parcel_events ENABLE TRIGGER home_parcel_events_guard');
    assert.equal((await owner.query('DELETE FROM prima.home_parcel_events WHERE id = $1', [e.id])).rowCount, 1);
  });

  it("another company never sees the site's parcels; its own manager does", async () => {
    const mineSeen = await db.asUser('u-cm-sasa', (_svc, _u, store) => store.list('homeParcelEvents', {}));
    assert.ok(mineSeen.length > 0);
    const seen = await db.asUser('u-cm-arsh', (_svc, _u, store) => store.list('homeParcelEvents', {}));
    assert.equal(seen.length, 0);
  });
});
