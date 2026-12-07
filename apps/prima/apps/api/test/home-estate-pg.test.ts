// Prima Home estate life against the real local PostgreSQL 16 with row-level security (link additions 14 to 23, Build 2;
// Fauzan, 5 Dec 2026 "Go"; table home_estate_events in module primahome-link-v1). Messages arrive over the signed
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
const SECRET = 'synthetic-ph-estate-secret-0123456789abcdefg';
const KEY = 'ph-test-in-estate';
const moduleSql = (f: string) => readFileSync(resolve(__dirname, '../../../../db/modules', f), 'utf8');
const jpeg = (n: number) => `data:image/jpeg;base64,${Buffer.from(`synthetic pg estate photo ${n}`).toString('base64')}`;
let ref = 0;
const cref = () => `pg-ph-est-${String(++ref).padStart(6, '0')}`;
const iso = (ms: number) => new Date(ms).toISOString();

describe('Prima Home estate life on PostgreSQL', () => {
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
      'gr-ph-est',
      site.companyId,
      {
        id: 'gr-ph-est',
        userId: 'u-primahome-link',
        companyId: site.companyId,
        scope: 'monitor',
        basis: 'Synthetic link test only',
        validFrom: '2026-01-01',
        validTo: '2027-12-31',
      },
    ]);
    const tie = {
      id: 'phs-ESPGXXXX',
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

  it('estate steps are saved once under the wall, sent without the guard, and written once', async () => {
    assert.equal(
      (
        await send('units.roll', 'roll', {
          units: [{ unitLabel: 'B-3-1', block: 'B', floor: '3' }],
          guardDuties: ['returns', 'lobby_food', 'parking'],
          gates: [{ name: 'Main gate', kind: 'gate' }],
        })
      ).status,
      'saved',
    );
    assert.equal(
      (
        await send('booking.upserted', 'booking:b1', {
          bookingId: 'b1',
          facility: 'BBQ',
          unitLabel: 'B-3-1',
          startsAt: iso(Date.now()),
          endsAt: iso(Date.now() + 3_600_000),
          guests: 4,
        })
      ).reason,
      'duty_not_agreed',
    );
    const codeHash = await gateKit.hashPassCode('pg-ret', '135790');
    assert.equal(
      (
        await send('return.upserted', 'return:r1', {
          returnId: 'r1',
          unitLabel: 'B-3-1',
          courier: 'Pos Laju',
          codeSalt: 'pg-ret',
          codeHash,
        })
      ).status,
      'saved',
    );
    await dev((svc, u) => svc.homeEstateAct(u, 'return_dropped', { ...sign, clientRef: cref(), returnId: 'r1' }));
    await dev((svc, u) => svc.homeEstateAct(u, 'return_collected', { ...sign, clientRef: cref(), returnId: 'r1', codeChecked: true }));
    const food = await dev<{ event: { id: string } }>((svc, u) =>
      svc.homeEstateAct(u, 'lobby_food', { ...sign, clientRef: cref(), unitLabel: 'B-3-1', note: 'Food' }),
    );
    const pk = await dev<{ event: { id: string; photoId: string } }>((svc, u) =>
      svc.homeEstateAct(u, 'parking_offence', { ...sign, clientRef: cref(), plate: 'ABC 123', place: 'Fire lane', photo: photo(1) }),
    );
    assert.ok(pk.event.photoId);
    await assert.rejects(
      dev((svc, u) =>
        svc.homeEstateAct(u, 'lost_item', { ...sign, clientRef: cref(), step: 'posted', title: 'Keys', place: 'Lobby', photo: photo(2) }),
      ),
      /not a job agreed/,
    );
    const out = (
      await owner.query(
        `SELECT data->>'kind' AS k, data->'envelope' AS e FROM prima.primahome_outbox WHERE data->>'kind' IN ('return.event', 'lobby.food', 'parking.offence') ORDER BY data->>'createdAt'`,
      )
    ).rows;
    assert.deepEqual(out.map((o) => o.k).sort(), ['lobby.food', 'parking.offence', 'return.event', 'return.event']);
    for (const o of out) assert.ok(!JSON.stringify(o.e).includes(sign.staffNo));
    assert.ok(!JSON.stringify(out).includes('135790'));
    await assert.rejects(
      owner.query(`UPDATE prima.home_estate_events SET data = jsonb_set(data, '{op}', '"thanks"') WHERE id = $1`, [food.event.id]),
      /written once/,
    );
    await assert.rejects(owner.query('DELETE FROM prima.home_estate_events WHERE id = $1', [food.event.id]), /keep date/);
    await assert.rejects(
      owner.query(`INSERT INTO prima.home_estate_events (id, company_id, data) VALUES ('x1', $1, $2)`, [
        site.companyId,
        { id: 'x1', companyId: site.companyId, op: 'other' },
      ]),
      /op_known/,
    );
  });

  it('a fire roll call rings the device and a thanks with no guard clocked in is kept without a name, never deleted', async () => {
    assert.equal(
      (
        await send('rollcall.started', 'rc:pg', {
          rollCallId: 'rcpg',
          blocks: ['B'],
          reason: 'Alarm',
          drill: true,
          startedAt: iso(Date.now()),
        })
      ).status,
      'saved',
    );
    const d = (
      await owner.query(`SELECT data FROM prima.site_dispatches WHERE data->>'siteId' = $1 AND data->>'origin' = 'home_estate'`, [site.id])
    ).rows;
    assert.equal(d.length, 1);
    await dev((svc, u) =>
      svc.homeEstateAct(u, 'rollcall_mark', {
        ...sign,
        clientRef: cref(),
        rollCallId: 'rcpg',
        unitLabel: 'B-3-1',
        answer: 'safe',
        peopleCount: 2,
      }),
    );
    assert.equal(
      (
        await send('guard.thanks', 'thanks:pg', {
          thanksId: 'pg1',
          about: 'general',
          happenedAt: '2026-01-02T03:00:00Z',
          text: 'Thank you',
        })
      ).status,
      'saved',
    );
    const t = (await owner.query(`SELECT id, data FROM prima.home_estate_events WHERE data->>'op' = 'thanks'`)).rows[0];
    assert.equal(t.data.by, null);
    await assert.rejects(owner.query('DELETE FROM prima.home_estate_events WHERE id = $1', [t.id]), /keep date/);
    const board = await office<{ thanks: unknown[] }>((svc, u) => svc.homeThanksBoard(u, site.id));
    assert.equal(board.thanks.length, 1);
  });

  it('Build 4: a task step and a child stop are saved under the wall and sent with roles only; clip-link answers 404', async () => {
    const child = '22222222-2222-4222-8222-222222222222';
    assert.equal(
      (
        await send(
          'units.roll',
          'roll',
          {
            units: [{ unitLabel: 'B-3-1', block: 'B', floor: '3' }],
            guardDuties: ['returns', 'lobby_food', 'parking', 'elderly_check', 'child_alone'],
            gates: [{ name: 'Main gate', kind: 'gate' }],
            children: [{ childId: child, unitLabel: 'B-3-1', firstName: 'Sample', until: '2099-01-01' }],
            access: { faceMatch: true },
          },
          2,
        )
      ).status,
      'saved',
    );
    assert.equal(
      (
        await send('guard.task', 'task:pg', {
          taskId: 'pgtask1',
          what: 'knock',
          unitLabel: 'B-3-1',
          where: 'B-3-1',
          by: iso(Date.now() + 3_600_000),
          cancelled: false,
        })
      ).status,
      'saved',
    );
    assert.equal(
      (await send('guard.task', 'task:pg-watch', { taskId: 'pgtask2', what: 'holiday_watch', unitLabel: 'B-3-1' })).reason,
      'duty_not_agreed',
    );
    await dev((svc, u) => svc.homeEstateAct(u, 'task_step', { ...sign, clientRef: cref(), taskId: 'pgtask1', step: 'answered' }));
    await dev((svc, u) =>
      svc.homeEstateAct(u, 'child_stop', { ...sign, clientRef: cref(), childId: child, outcome: 'parent_came', gate: 'Main gate' }),
    );
    const out = (
      await owner.query(
        `SELECT data->>'kind' AS k, data->'envelope' AS e, data->>'urgent' AS urgent FROM prima.primahome_outbox WHERE data->>'kind' IN ('task.result', 'child.stopped')`,
      )
    ).rows;
    assert.deepEqual(out.map((o) => o.k).sort(), ['child.stopped', 'task.result']);
    for (const o of out) {
      assert.equal(o.urgent, 'true');
      assert.ok(!JSON.stringify(o.e).includes(sign.staffNo));
    }
    const ops = (
      await owner.query(`SELECT data->>'op' AS op FROM prima.home_estate_events WHERE data->>'op' IN ('task_step', 'child_stop')`)
    ).rows
      .map((r) => r.op)
      .sort();
    assert.deepEqual(ops, ['child_stop', 'task_step']);
    const path = '/api/integrations/primahome/v1/clip-link';
    const body = JSON.stringify({ clipRef: 'cms-clip:abc', estateId: 'est-pg' });
    const headers = await gateKit.signFeedRequest({ method: 'POST', path, body, keyId: KEY, secret: gateKit.utf8(SECRET) });
    assert.equal((await fetch(`${base}${path}`, { method: 'POST', headers, body })).status, 404);
    assert.equal((await fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body })).status, 401);
  });

  it("another company never sees the site's estate records; its own manager does", async () => {
    const mineSeen = await db.asUser('u-cm-sasa', (_svc, _u, store) => store.list('homeEstateEvents', {}));
    assert.ok(mineSeen.length > 0);
    const seen = await db.asUser('u-cm-arsh', (_svc, _u, store) => store.list('homeEstateEvents', {}));
    assert.equal(seen.length, 0);
  });
});
