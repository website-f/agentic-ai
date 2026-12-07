// Prima Home gate screens against the real local PostgreSQL 16 with row-level security (docs/prima-home/04; Fauzan,
// 5 Dec 2026 "Go"; module gate-home-v1 over site-log-lock-v1 and primahome-link-v1). Messages arrive over the signed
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
const SECRET = 'synthetic-ph-screens-secret-0123456789abcdef';
const KEY = 'ph-test-in-screens';
const moduleSql = (f: string) => readFileSync(resolve(__dirname, '../../../../db/modules', f), 'utf8');
const jpeg = (n: number) => `data:image/jpeg;base64,${Buffer.from(`synthetic pg gate screen photo ${n}`).toString('base64')}`;
let ref = 0;
const cref = () => `pg-ph-scr-${String(++ref).padStart(6, '0')}`;
const iso = (ms: number) => new Date(ms).toISOString();

describe('Prima Home gate screens on PostgreSQL', () => {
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
      'gr-ph-scr',
      site.companyId,
      {
        id: 'gr-ph-scr',
        userId: 'u-primahome-link',
        companyId: site.companyId,
        scope: 'monitor',
        basis: 'Synthetic link test only',
        validFrom: '2026-01-01',
        validTo: '2027-12-31',
      },
    ]);
    const tie = {
      id: 'phs-SCRPGXXX',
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

  it('passes, keys and the roll arrive signed; the device holds them; a used pass is refused', async () => {
    assert.equal(
      (
        await send('passkeys.update', 'keys', {
          keys: [{ qrKeyId: 'qk-pg', alg: 'Ed25519', publicKey: 'AAAA', validFrom: iso(Date.now() - 86_400_000) }],
        })
      ).status,
      'saved',
    );
    assert.equal(
      (
        await send('units.roll', 'roll', {
          units: [{ unitLabel: 'B-3-1', noApp: false, empty: false, plates: [] }],
          serviceVehicles: [],
          services: ['gate'],
        })
      ).status,
      'saved',
    );
    assert.equal((await send('pass.upserted', 'pg-p1', pass('pg-p1'))).status, 'saved');
    const s = await dev<{
      on: boolean;
      passes: { passId: string }[];
      units: { unitLabel: string }[];
      keys: unknown[];
      passUses: Record<string, number>;
    }>((svc, u) => svc.primaHomeGateSync(u, {}));
    assert.equal(s.on, true);
    assert.deepEqual(
      s.passes.map((p) => p.passId),
      ['pg-p1'],
    );
    assert.equal(s.units[0].unitLabel, 'B-3-1');
    assert.equal(s.keys.length, 1);
    // Nothing about residents beyond the gate's needs: no phone numbers.
    assert.ok(!/phone/i.test(JSON.stringify(s.passes)));
    const home = { unitLabel: 'B-3-1', passId: 'pg-p1', peopleCount: 1, companions: [], visitKind: 'guest' as const, qr: 'valid' as const };
    const e = await dev<{ entry: { id: string; home: { passId: string } } }>((svc, u) =>
      svc.gateIn(u, { ...sign, kind: 'visitor', clientRef: cref(), visitor: visitor(), photo: photo(1), home }),
    );
    assert.equal(e.entry.home.passId, 'pg-p1');
    const out = (
      await owner.query(
        `SELECT data->'envelope'->'payload' AS p FROM prima.primahome_outbox WHERE data->>'kind' = 'gate.entered' AND data->>'subjectId' = $1`,
        [e.entry.id],
      )
    ).rows;
    assert.equal(out.length, 1);
    assert.ok(!JSON.stringify(out[0].p).includes(sign.staffNo));
    const s2 = await dev<{ passUses: Record<string, number> }>((svc, u) => svc.primaHomeGateSync(u, {}));
    assert.equal(s2.passUses['pg-p1'], 1);
    await assert.rejects(
      dev((svc, u) => svc.gateIn(u, { ...sign, kind: 'visitor', clientRef: cref(), visitor: visitor(), photo: photo(2), home })),
      /used/,
    );
  });

  it('a walk-in waits for the household; the first answer stands and the yes lets the guard press In', async () => {
    const ask = await dev<{ requestId: string; expiresAt: string }>((svc, u) =>
      svc.gateWalkinAsk(u, {
        ...sign,
        clientRef: cref(),
        unitLabel: 'B-3-1',
        visitorName: 'Sample Walker',
        purpose: 'Delivery of documents',
        idKind: 'mykad',
        idLast4: '1111',
        peopleCount: 1,
        photo: photo(3),
      }),
    );
    const row = (
      await owner.query(`SELECT data FROM prima.primahome_outbox WHERE data->>'kind' = 'walkin.request' AND data->>'subjectId' = $1`, [
        ask.requestId,
      ])
    ).rows;
    assert.equal(row.length, 1);
    const at = new Date().toISOString();
    assert.equal(
      (await send('walkin.answer', ask.requestId, { requestId: ask.requestId, answer: 'yes', answeredByRole: 'owner', answeredAt: at }))
        .status,
      'saved',
    );
    await send('walkin.answer', ask.requestId, { requestId: ask.requestId, answer: 'no', answeredByRole: 'tenant', answeredAt: at }, 2);
    const s = await dev<{ walkinAnswers: { requestId: string; answer: string; later: unknown[] }[] }>((svc, u) =>
      svc.primaHomeGateSync(u, {}),
    );
    const a = s.walkinAnswers.find((x) => x.requestId === ask.requestId)!;
    assert.equal(a.answer, 'yes');
    const e = await dev<{ entry: { home: { answer: string; answeredByRole: string } } }>((svc, u) =>
      svc.gateIn(u, {
        ...sign,
        kind: 'visitor',
        clientRef: cref(),
        visitor: visitor('Sample Walker'),
        photo: photo(4),
        home: {
          unitLabel: 'B-3-1',
          requestId: ask.requestId,
          answer: 'yes',
          peopleCount: 1,
          companions: [],
          visitKind: 'party',
          qr: 'none',
        },
      }),
    );
    assert.equal(e.entry.home.answer, 'yes');
    assert.equal(e.entry.home.answeredByRole, 'owner');
  });

  it('goods leaving are written once at Out; settings keep their history; a gate check is written once', async () => {
    const e = await dev<{ entry: { id: string } }>((svc, u) =>
      svc.gateIn(u, {
        ...sign,
        kind: 'visitor',
        clientRef: cref(),
        visitor: visitor('Sample Mover'),
        photo: photo(5),
        home: {
          unitLabel: 'B-3-1',
          answer: 'no_answer',
          peopleCount: 2,
          companions: [{ name: 'Sample Helper', idKind: 'mykad', idLast4: '2222' }],
          visitKind: 'contractor',
          qr: 'none',
        },
      }),
    );
    await assert.rejects(
      dev((svc, u) => svc.gateOut(u, e.entry.id, { ...sign, peopleCountOut: 2, goodsOut: { what: 'Sofa' } })),
      /pass|call/i,
    );
    const out = await dev<{ home: { goodsOut: { calledWho: string } } }>((svc, u) =>
      svc.gateOut(u, e.entry.id, { ...sign, peopleCountOut: 2, goodsOut: { calledWho: 'Management office, said yes', what: 'Sofa' } }),
    );
    assert.equal(out.home.goodsOut.calledWho, 'Management office, said yes');
    await assert.rejects(
      owner.query(`UPDATE prima.gate_entries SET data = jsonb_set(data, '{home,goodsOut,what}', '"Piano"') WHERE id = $1`, [e.entry.id]),
      /never changed|written once/,
    );

    await office((svc, u) =>
      svc.gateSettingsSet(u, site.id, {
        noAnswerRule: 'turn_back',
        callbacks: [{ id: '', name: 'Sample Utility', org: 'Sample Water Co', phone: '0300000000' }],
      }),
    );
    const sid = `gss-${site.id}`;
    const s = (await owner.query('SELECT data FROM prima.gate_site_settings WHERE id = $1', [sid])).rows[0].data;
    assert.equal(s.noAnswerRule, 'turn_back');
    assert.equal(s.history.length, 1);
    await assert.rejects(
      owner.query(`UPDATE prima.gate_site_settings SET data = jsonb_set(data, '{history}', '[]') WHERE id = $1`, [sid]),
      /history/,
    );
    await assert.rejects(owner.query('DELETE FROM prima.gate_site_settings WHERE id = $1', [sid]), /never deleted/);
    // The call-back phone shows only on the main device, never in what the device is sent for other devices.
    const dsync = await dev<{ callbackPhones: { phone: string }[]; settings: { callbacks: Record<string, unknown>[] } }>((svc, u) =>
      svc.primaHomeGateSync(u, {}),
    );
    assert.ok(!('phone' in dsync.settings.callbacks[0]));

    const yesterday = new Date(Date.now() + 8 * 3_600_000 - 86_400_000).toISOString().slice(0, 10);
    const c = await office<{ id: string }>((svc, u) =>
      svc.gateDayCheck(u, site.id, { date: yesterday, barrierOpenings: 3, note: 'Synthetic check' }),
    );
    await assert.rejects(
      owner.query(`UPDATE prima.gate_checks SET data = jsonb_set(data, '{note}', '"changed"') WHERE id = $1`, [c.id]),
      /written once/,
    );
    await assert.rejects(
      office((svc, u) => svc.gateDayCheck(u, site.id, { date: yesterday, barrierOpenings: 3 })),
      /already|once/i,
    );
  });
});
