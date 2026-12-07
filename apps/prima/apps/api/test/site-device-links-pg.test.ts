// Site phone sign-in by a Prima device code and the site log lock (Shahirah's OPS test, 30 Nov 2026; Fauzan, decision
// card "Prima device code"; rule SITE-DEVICE-LINK; modules site-device-links-v1 and site-log-lock-v1). Under the real
// walls: the OM asks, IT approves (never their own), the OM shows the code once, the phone sets itself up, a wrong code
// counts, a cut-off phone stops; post log lines and task sign-offs are never changed or deleted, and a gate record only
// gains its exit once. Synthetic data only.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client } from 'pg';
import { enrolSitePhone, myt, openSitePhoneSession, type PrimaService, type User } from '@prima/core';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';
import { siteDeviceAdmits, siteDeviceLineOpen } from '../src/auth';
import { issueSiteDeviceToken, siteDeviceConfig, verifySiteDeviceToken } from '../src/site-device';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;
const TODAY = '2026-11-30';
const NOW = myt(TODAY, '10:00');
const KEY = 'A'.repeat(43);
const moduleSql = (f: string) => readFileSync(resolve(__dirname, '../../../../db/modules', f), 'utf8');

describe('Site phone device code and site log lock (PostgreSQL)', () => {
  let db: Db;
  let siteId = '';
  let linkId = '';
  const as = <T>(id: string, fn: (svc: PrimaService, u: User) => Promise<T>) => db.asUser(id, fn, () => NOW);
  const sql = async (q: string, p: unknown[] = []) => {
    const c = new Client({ connectionString: URL });
    await c.connect();
    try {
      return await c.query(q, p);
    } finally {
      await c.end();
    }
  };
  before(async () => {
    await resetDb(URL, myt(TODAY, '08:00'));
    db = new Db();
    siteId = (await sql(`SELECT data FROM prima.users WHERE id = 'u-dev-sasa-001'`)).rows[0].data.siteIds[0];
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  it('shows nothing installed and refuses a request before the module runs', async () => {
    const b = (await as('u-om-klang', (svc, u) => svc.siteDeviceAct(u, 'board', { siteId }))) as { installed: boolean };
    assert.equal(b.installed, false);
    await assert.rejects(
      as('u-om-klang', (svc, u) => svc.siteDeviceAct(u, 'request', { siteId, reason: 'New phone for the main gate' })),
      /not (set up|switched on)/,
    );
    for (const f of ['site-device-links-v1.sql', 'site-device-links-v1.sql', 'site-log-lock-v1.sql', 'site-log-lock-v1.sql'])
      await sql(moduleSql(f));
    await db.onModuleDestroy();
    db = new Db();
  });

  it('lets the OM ask, refuses others, and IT approves (never the OM) with a comment', async () => {
    const board = (await as('u-om-klang', (svc, u) => svc.siteDeviceAct(u, 'board', { siteId }))) as { canRequest: boolean };
    assert.equal(board.canRequest, true);
    await assert.rejects(
      as('u-om-klang', (svc, u) => svc.siteDeviceAct(u, 'request', { siteId, reason: 'x' })),
      /Say why/,
    );
    await assert.rejects(as('u-it-lead', (svc, u) => svc.siteDeviceAct(u, 'request', { siteId, reason: 'New phone for the main gate' })));
    const l = (await as('u-om-klang', (svc, u) => svc.siteDeviceAct(u, 'request', { siteId, reason: 'New phone for the main gate' }))) as {
      id: string;
      status: string;
    };
    linkId = l.id;
    assert.match(linkId, /^sdl-[2-9A-HJKMNP-Z]{6}$/);
    assert.equal(l.status, 'requested');
    await assert.rejects(
      as('u-om-klang', (svc, u) => svc.siteDeviceAct(u, 'decide', { id: linkId, approve: true, note: 'ok' })),
      /IT Manager or IT Lead/,
    );
    await assert.rejects(
      as('u-om-klang', (svc, u) => svc.siteDeviceAct(u, 'showCode', { id: linkId })),
      /not approved/,
    );
    await assert.rejects(
      as('u-it-mgr', (svc, u) => svc.siteDeviceAct(u, 'decide', { id: linkId, approve: true, note: '' })),
      /comment/,
    );
    const it = (await as('u-it-mgr', (svc, u) => svc.siteDeviceAct(u, 'itBoard', {}))) as { links: { id: string }[] };
    assert.ok(it.links.some((x) => x.id === linkId));
    const d = (await as('u-it-mgr', (svc, u) => svc.siteDeviceAct(u, 'decide', { id: linkId, approve: true, note: 'Phone checked' }))) as {
      status: string;
      userId: string;
    };
    assert.equal(d.status, 'approved');
    assert.equal(d.userId, `u-dev-${siteId}`);
    const acct = (await sql(`SELECT data FROM prima.users WHERE id = $1`, [d.userId])).rows[0].data;
    assert.equal(acct.role, 'site_device');
    assert.deepEqual(acct.siteIds, [siteId]);
    assert.deepEqual(acct.grants ?? [], []);
    // The account function refuses anyone but the approver.
    await assert.rejects(
      db.asUser(
        'u-om-klang',
        async (_svc, _u, store) => store.siteDeviceAccount!(linkId),
        () => NOW,
      ),
      /IT Manager or IT Lead/,
    );
    // No fingerprint is ever shown on a screen.
    assert.equal(JSON.stringify(it).includes('Hash'), false);
  });

  it('shows the code only to the OM who asked; a wrong code counts; the right one sets the phone up once', async () => {
    await assert.rejects(
      as('u-it-mgr', (svc, u) => svc.siteDeviceAct(u, 'showCode', { id: linkId })),
      /only the person who asked/,
    );
    const shown = (await as('u-om-klang', (svc, u) => svc.siteDeviceAct(u, 'showCode', { id: linkId }))) as { code: string };
    assert.match(shown.code, /^[2-9A-HJKMNP-Z]{6}-[2-9A-HJKMNP-Z]{8}$/);
    const row = (await sql(`SELECT data FROM prima.site_device_links WHERE id = $1`, [linkId])).rows[0].data;
    assert.equal(JSON.stringify(row).includes(shown.code.slice(7)), false, 'the code itself is never kept');
    const now = NOW;
    const wrong = shown.code.slice(0, 7) + (shown.code[7] === '2' ? '3' : '2') + shown.code.slice(8);
    const w = await db.asSiteDeviceLink(linkId, (store) => enrolSitePhone(store, now, { code: wrong, phoneKey: KEY }));
    assert.equal(w.ok, false);
    assert.equal((await sql(`SELECT data->>'tries' AS t FROM prima.site_device_links WHERE id = $1`, [linkId])).rows[0].t, '1');
    const r = await db.asSiteDeviceLink(linkId, (store) =>
      enrolSitePhone(store, now, { code: shown.code.toLowerCase(), phoneKey: KEY, label: 'Main gate phone' }),
    );
    assert.equal(r.ok, true);
    const again = await db.asSiteDeviceLink(linkId, (store) => enrolSitePhone(store, now, { code: shown.code, phoneKey: KEY }));
    assert.equal(again.ok, false, 'a used code never works twice');
  });

  it('opens a session only with the phone key and lets the phone read only its own line', async () => {
    const now = NOW;
    assert.equal(
      (await db.asSiteDeviceLink(linkId, (store) => openSitePhoneSession(store, now, { linkId, phoneKey: 'B'.repeat(43) }))).ok,
      false,
    );
    const s = await db.asSiteDeviceLink(linkId, (store) => openSitePhoneSession(store, now, { linkId, phoneKey: KEY }));
    assert.equal(s.ok, true);
    const other = await sql(
      `INSERT INTO prima.site_device_links (id, company_id, data) SELECT 'sdl-ZZZZZZ', company_id, jsonb_set(jsonb_set(data, '{id}', '"sdl-ZZZZZZ"'), '{userId}', 'null') FROM prima.site_device_links WHERE id = $1 RETURNING id`,
      [linkId],
    );
    assert.equal(other.rowCount, 1);
    const seen = await db.asSiteDeviceLink(linkId, async (store) => (await store.list('siteDeviceLinks', {})).map((x) => x.id));
    assert.deepEqual(seen, [linkId]);
    process.env.PRIMA_ROLLOUTS = 'site_devices';
    await siteDeviceAdmits(db, `u-dev-${siteId}`);
    await siteDeviceLineOpen(db, `u-dev-${siteId}`, linkId);
    await assert.rejects(siteDeviceLineOpen(db, 'u-om-klang', linkId), /not (set up|switched on)/);
    await assert.rejects(siteDeviceAdmits(db, 'u-om-klang'), /not (set up|switched on)/);
  });

  it('signs and checks the phone token, and refuses a weak or shared secret', () => {
    const secret = 's'.repeat(40);
    const t = issueSiteDeviceToken(secret, 'u-dev-x', linkId, Date.now() + 60_000);
    assert.deepEqual(verifySiteDeviceToken(secret, t), { userId: 'u-dev-x', linkId });
    assert.equal(verifySiteDeviceToken('t'.repeat(40), t), null);
    assert.equal(verifySiteDeviceToken(secret, issueSiteDeviceToken(secret, 'u-dev-x', linkId, Date.now() - 1)), null);
    assert.throws(() => siteDeviceConfig({ SITE_DEVICE_SIGNIN: 'on', SITE_DEVICE_SECRET: 'short' }), /at least 32/);
    assert.throws(
      () => siteDeviceConfig({ SITE_DEVICE_SIGNIN: 'on', SITE_DEVICE_SECRET: secret, GUARD_PHONE_SECRET: secret }),
      /must not be the same/,
    );
    assert.equal(siteDeviceConfig({}).on, false);
  });

  it('cuts a phone off with a reason; it stops at once and stays off', async () => {
    await assert.rejects(
      as('u-it-mgr', (svc, u) => svc.siteDeviceAct(u, 'revoke', { id: linkId, reason: '' })),
      /reason/,
    );
    await as('u-it-mgr', (svc, u) => svc.siteDeviceAct(u, 'revoke', { id: linkId, reason: 'Phone lost at the post' }));
    await assert.rejects(siteDeviceLineOpen(db, `u-dev-${siteId}`, linkId), /cut off/);
    const s = await db.asSiteDeviceLink(linkId, (store) =>
      openSitePhoneSession(store, new Date().toISOString(), { linkId, phoneKey: KEY }),
    );
    assert.equal(s.ok, false);
    await assert.rejects(
      sql(`UPDATE prima.site_device_links SET data = jsonb_set(data, '{status}', '"enrolled"') WHERE id = $1`, [linkId]),
      /stays cut off/,
    );
    await assert.rejects(sql(`DELETE FROM prima.site_device_links WHERE id = $1`, [linkId]), /never deleted/);
  });

  it('never changes or deletes a post log line or task sign-off, even as the owner', async () => {
    const pl = (await sql(`SELECT id FROM prima.post_logs LIMIT 1`)).rows[0];
    assert.ok(pl, 'the seed has post log lines');
    await assert.rejects(
      sql(`UPDATE prima.post_logs SET data = jsonb_set(data, '{text}', '"changed"') WHERE id = $1`, [pl.id]),
      /never changed/,
    );
    await assert.rejects(sql(`DELETE FROM prima.post_logs WHERE id = $1`, [pl.id]), /never deleted/);
    await sql(
      `INSERT INTO prima.site_task_logs (id, company_id, data) VALUES ('stl-synthetic', 'co-sasa', '{"id":"stl-synthetic","companyId":"co-sasa","result":"done"}')`,
    );
    await assert.rejects(
      sql(`UPDATE prima.site_task_logs SET data = jsonb_set(data, '{result}', '"not_done"') WHERE id = 'stl-synthetic'`),
      /never changed/,
    );
    await assert.rejects(sql(`DELETE FROM prima.site_task_logs WHERE id = 'stl-synthetic'`), /never deleted/);
  });

  it('lets a gate record gain its exit once, keeps what was written at the gate, and keeps it 2 years', async () => {
    const at = new Date().toISOString();
    const row = {
      id: 'ge-synthetic',
      companyId: 'co-sasa',
      inAt: at,
      outAt: null,
      outBy: null,
      inhouse: { status: 'queued', at: null },
      visitor: { name: 'Synthetic Visitor' },
    };
    await sql(`INSERT INTO prima.gate_entries (id, company_id, data) VALUES ('ge-synthetic', 'co-sasa', $1)`, [row]);
    await assert.rejects(
      sql(`UPDATE prima.gate_entries SET data = jsonb_set(data, '{visitor,name}', '"Someone Else"') WHERE id = 'ge-synthetic'`),
      /never changed/,
    );
    await sql(`UPDATE prima.gate_entries SET data = data || $1::jsonb WHERE id = 'ge-synthetic'`, [
      { outAt: at, outBy: { personId: 'p', staffNo: 'S1', name: 'Guard' } },
    ]);
    await assert.rejects(
      sql(`UPDATE prima.gate_entries SET data = data || '{"outAt":"2026-12-01T00:00:00Z"}'::jsonb WHERE id = 'ge-synthetic'`),
      /written once/,
    );
    await sql(
      `UPDATE prima.gate_entries SET data = data || '{"inhouse":{"status":"delivered","at":"2026-12-01T00:00:00Z"}}'::jsonb WHERE id = 'ge-synthetic'`,
    );
    await assert.rejects(
      sql(`UPDATE prima.gate_entries SET data = data || '{"inhouse":{"status":"queued","at":null}}'::jsonb WHERE id = 'ge-synthetic'`),
      /written once/,
    );
    await assert.rejects(sql(`DELETE FROM prima.gate_entries WHERE id = 'ge-synthetic'`), /2 years/);
    const old = { ...row, id: 'ge-synthetic-old', inAt: '2018-01-01T00:00:00Z' };
    await sql(`INSERT INTO prima.gate_entries (id, company_id, data) VALUES ('ge-synthetic-old', 'co-sasa', $1)`, [old]);
    assert.equal((await sql(`DELETE FROM prima.gate_entries WHERE id = 'ge-synthetic-old'`)).rowCount, 1);
  });
});
