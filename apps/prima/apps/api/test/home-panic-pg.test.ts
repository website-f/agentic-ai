// Prima Home panic, duress, watch list and resident reports against the real local PostgreSQL 16 with row-level
// security (docs/prima-home/06; Fauzan, 5 Dec 2026 "Proceed"; tables home_panics and home_device_seen in module
// primahome-link-v1, guard_duress_pins in gate-home-v1). Messages arrive over the signed link route; the device and
// office steps run as their users under the company wall. Synthetic data only; the test resets the throwaway database.
// Prima Home is never called.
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
const SECRET = 'synthetic-ph-panic-secret-0123456789abcdef';
const KEY = 'ph-test-in-panic';
const moduleSql = (f: string) => readFileSync(resolve(__dirname, '../../../../db/modules', f), 'utf8');
const jpeg = (n: number) => `data:image/jpeg;base64,${Buffer.from(`synthetic pg panic photo ${n}`).toString('base64')}`;

describe('Prima Home panic and duress on PostgreSQL', () => {
  let db: Db;
  let owner: Client;
  let app: INestApplication;
  let base: string;
  let site: { id: string; companyId: string; lat: number; lng: number };
  let sign: { staffNo: string; pin: string };
  const saved = { ...process.env };
  const dev = <R>(fn: Parameters<Db['asUser']>[1]) => db.asUser('u-dev-sasa-001', fn) as Promise<R>;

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
      'gr-ph-pnc',
      site.companyId,
      {
        id: 'gr-ph-pnc',
        userId: 'u-primahome-link',
        companyId: site.companyId,
        scope: 'monitor',
        basis: 'Synthetic link test only',
        validFrom: '2026-01-01',
        validTo: '2027-12-31',
      },
    ]);
    const tie = {
      id: 'phs-PNPGXXXX',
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

  it('a panic rings the device, opens a P1 case, and the guard steps go back without guard details', async () => {
    const pressedAt = new Date().toISOString();
    assert.equal(
      (
        await send('panic.raised', 'pnc-pg-1', {
          panicId: 'pnc-pg-1',
          unitLabel: 'B-3-1',
          residentName: 'Sample Resident',
          phoneMasked: '01X-XXX 0000',
          callRef: null,
          place: { kind: 'unit', label: 'Block B', lat: null, lng: null },
          silent: false,
          medicalNote: null,
          safeContact: 'call',
          pressedAt,
          test: false,
        })
      ).status,
      'saved',
    );
    const pn = (await owner.query("SELECT data FROM prima.home_panics WHERE data->>'panicId' = 'pnc-pg-1'")).rows[0].data as {
      id: string;
      dispatchId: string;
      caseId: string;
      status: string;
    };
    assert.equal(pn.status, 'ringing');
    const disp = (await owner.query('SELECT data FROM prima.site_dispatches WHERE id = $1', [pn.dispatchId])).rows[0].data as {
      level: string;
      origin: string;
    };
    assert.equal(disp.level, 'urgent');
    assert.equal((await owner.query('SELECT data FROM prima.cases WHERE id = $1', [pn.caseId])).rows[0].data.severity, 'P1');
    // The same message again is one panic.
    await send('panic.raised', 'pnc-pg-1', {
      panicId: 'pnc-pg-1',
      unitLabel: 'B-3-1',
      residentName: 'Sample Resident',
      phoneMasked: null,
      callRef: null,
      place: { kind: 'unit', label: 'Block B', lat: null, lng: null },
      pressedAt,
    });
    assert.equal((await owner.query('SELECT count(*)::int AS n FROM prima.home_panics')).rows[0].n, 1);

    await dev((svc, u) => svc.homePanicStep(u, pn.id, 'arrived', { ...sign }));
    await assert.rejects(
      dev((svc, u) => svc.homePanicStep(u, pn.id, 'resolved', { ...sign, outcome: 'real', note: 'x' })),
      /what you found/,
    );
    await dev((svc, u) =>
      svc.homePanicStep(u, pn.id, 'resolved', {
        ...sign,
        outcome: 'false',
        note: 'Pressed by mistake',
        photo: { image: jpeg(1), lat: site.lat, lng: site.lng, accuracyM: 8 },
      }),
    );
    const after1 = (await owner.query('SELECT data FROM prima.home_panics WHERE id = $1', [pn.id])).rows[0].data as {
      status: string;
      times: { arrived: string | null };
    };
    assert.equal(after1.status, 'resolved');
    assert.ok(after1.times.arrived);
    const out = (await owner.query(`SELECT data->'envelope' AS e FROM prima.primahome_outbox WHERE data->>'kind' = 'panic.progress'`)).rows;
    assert.ok(out.length >= 3);
    for (const o of out) assert.ok(!JSON.stringify(o.e).includes(sign.staffNo), 'no guard details go to Prima Home');
    // The record keeps its unit and steps; it is never deleted.
    await assert.rejects(
      owner.query(`UPDATE prima.home_panics SET data = jsonb_set(data, '{unitLabel}', '"Z-9-9"') WHERE id = $1`, [pn.id]),
      /keeps its unit/,
    );
    await assert.rejects(
      owner.query(`UPDATE prima.home_panics SET data = jsonb_set(data, '{steps}', '[]'::jsonb) WHERE id = $1`, [pn.id]),
      /keeps its unit/,
    );
    await assert.rejects(owner.query('DELETE FROM prima.home_panics WHERE id = $1', [pn.id]), /never deleted/);
  });

  it('a duress PIN at the gate lets the entry through and opens a P1 case for the OM', async () => {
    const duress = sign.pin === '9876' ? '6789' : '9876';
    await dev((svc, u) => svc.setDuressPin(u, { ...sign, duressPin: duress }));
    const row = (await owner.query('SELECT data FROM prima.guard_duress_pins')).rows[0].data as Record<string, unknown>;
    assert.ok(!JSON.stringify(row).includes(`"${duress}"`), 'only the hash is kept');
    const before = (await owner.query("SELECT count(*)::int AS n FROM prima.cases WHERE data->>'severity' = 'P1'")).rows[0].n;
    await dev((svc, u) =>
      svc.gateIn(u, {
        staffNo: sign.staffNo,
        pin: duress,
        kind: 'vehicle',
        vehicle: { plate: 'PGD1234', plateRead: 'typed' },
        photo: { image: jpeg(2), lat: site.lat, lng: site.lng, accuracyM: 8 },
      } as never),
    );
    assert.equal((await owner.query("SELECT count(*)::int AS n FROM prima.cases WHERE data->>'severity' = 'P1'")).rows[0].n, before + 1);
  });

  it('the watch list reaches the device with hashes only; a resident report becomes a case and is answered', async () => {
    const hash = await gateKit.watchIdHash('pg-salt', 'licence', 'D9990001');
    assert.equal(
      (
        await send('watchlist.upserted', 'w-pg-1', {
          entryId: 'w-pg-1',
          plate: 'PGW 999',
          name: null,
          reasonCode: 'banned_by_mc',
          until: null,
          idKind: 'licence',
          idLast4: '0001',
          idSalt: 'pg-salt',
          idHash: hash,
        })
      ).status,
      'saved',
    );
    const s = await dev<{ watch: { entryId: string; idHash: string | null }[] }>((svc, u) => svc.primaHomeGateSync(u, {}));
    assert.equal(s.watch[0].entryId, 'w-pg-1');
    assert.ok(!JSON.stringify(s.watch).includes('D9990001'));
    assert.equal(
      (
        await send('resident.report', 'r-pg-1', {
          reportId: 'r-pg-1',
          unitLabel: 'B-3-1',
          kind: 'suspicious',
          place: 'Car park',
          text: 'Someone trying car doors',
          photoRef: null,
          at: new Date().toISOString(),
        })
      ).status,
      'saved',
    );
    const c = (await owner.query("SELECT data FROM prima.cases WHERE data->'homeReport'->>'reportId' = 'r-pg-1'")).rows[0].data as {
      id: string;
      severity: string;
    };
    assert.equal(c.severity, 'P2');
    await db.asUser('u-fauzan', (svc, u) =>
      svc.homeReportReply(u, c.id, { status: 'in_progress', replyText: 'Patrol sent to the car park' }),
    );
    const replies = (
      await owner.query(`SELECT data->'envelope'->'payload' AS p FROM prima.primahome_outbox WHERE data->>'kind' = 'case.reply'`)
    ).rows.map((r) => r.p.status);
    assert.deepEqual(replies.sort(), ['in_progress', 'received']);
  });

  it("another company never sees the site's panics", async () => {
    const mine = await db.asUser('u-cm-sasa', (_svc, _u, store) => store.list('homePanics', {}));
    assert.ok(mine.length > 0);
    const seen = await db.asUser('u-cm-arsh', (_svc, _u, store) => store.list('homePanics', {}));
    assert.equal(seen.length, 0);
  });
});
