'use strict';
// Disposable PostgreSQL rehearsal ONLY. Never run against Azure/staging. Synthetic records only.
// Builds the staging state of 30 Nov 2026 the same way ops/staging-catch-up/catch-up.pg.test.cjs does, then adds the
// tender watcher system sign-in as the restricted owner.
// Build @prima/core and @prima/api first. This is NOT Azure TLS verification.
const { before, after, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { Client, Pool } = require('pg');
const { run: catchUp, HOST, ADMIN, OWNER, CONFIRM: CATCH_UP } = require('../staging-catch-up/catch-up.cjs');
const { run, CONFIRM, WATCHER_ID } = require('./watcher-account.cjs');
const combined = require('../combined-upgrade/runner.cjs');

const ROOT = path.resolve(__dirname, '../..');
const base = new URL(process.env.TEST_POSTGRES_URL || 'postgres://postgres:localdev@localhost:5432/postgres');
if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(base.hostname)) throw Error('Disposable localhost PostgreSQL required');
const { releaseState } = require(path.join(ROOT, 'apps/api/dist/src/release-state.js'));
const PW = 'local-test-only-admin';
const APIPW = 'local-test-only-api-login-0001';
let su, obs, created = false;

const url = (user, password, database = 'appdb') => { const u = new URL(base); u.pathname = '/' + database; u.username = user; u.password = password; return u.toString(); };
const env = { DATABASE_URL: `postgresql://${ADMIN}:${encodeURIComponent(PW)}@${HOST}:5432/appdb?sslmode=require` };

before(async () => {
  su = new Client({ connectionString: base.toString() });
  await su.connect();
  assert.equal((await su.query("SELECT count(*)::int n FROM pg_database WHERE datname='appdb'")).rows[0].n, 0, 'Refuse to replace an existing local appdb');
  assert.equal((await su.query('SELECT count(*)::int n FROM pg_roles WHERE rolname=ANY($1)', [[ADMIN, OWNER, 'prima_app', 'prima_api']])).rows[0].n, 0, 'Fresh disposable cluster required');
  // Like the Azure server admin: not a superuser, but makes roles and databases and bypasses row walls.
  await su.query(`CREATE ROLE ${ADMIN} LOGIN NOSUPERUSER CREATEROLE CREATEDB BYPASSRLS PASSWORD '${PW}'`);
  await su.query(`CREATE DATABASE appdb OWNER ${ADMIN}`);
  created = true;
  const a = new Client({ connectionString: url(ADMIN, PW) });
  await a.connect();
  try {
    await a.query('CREATE ROLE prima_app NOLOGIN NOCREATEDB NOCREATEROLE');
    await a.query(`CREATE ROLE prima_api LOGIN NOINHERIT NOCREATEDB NOCREATEROLE PASSWORD '${APIPW}'`);
    await a.query('GRANT prima_app TO prima_api WITH INHERIT FALSE, SET TRUE');
    await a.query(fs.readFileSync(path.join(ROOT, 'ops/base-transition/candidate.sql'), 'utf8'));
    await a.query('INSERT INTO prima.schema_info VALUES(1,$1,now())', [combined.OLD]);
    await a.query('GRANT USAGE ON SCHEMA prima TO prima_api');
    await a.query('GRANT SELECT ON prima.users,prima.grants,prima.schema_info TO prima_api');
    const frozen = path.join(ROOT, 'ops/existing-admin/modules/working');
    const manifest = JSON.parse(fs.readFileSync(path.join(frozen, 'db/release-manifest.json'), 'utf8'));
    for (const m of manifest.modules) await a.query(fs.readFileSync(path.join(frozen, m.path), 'utf8'));
    await a.query(`
      INSERT INTO prima.users VALUES('u-kept','{"id":"u-kept","entraOid":"11111111-1111-4111-8111-111111111111"}');
      INSERT INTO prima.grants VALUES('g-kept','co-a','{"id":"g-kept","userId":"u-kept","companyId":"co-a"}');
      INSERT INTO prima.people VALUES('p-kept','co-a','{"id":"p-kept","companyId":"co-a","name":"Synthetic only"}');
      INSERT INTO prima.sites VALUES('s-kept','co-a','{"id":"s-kept","companyId":"co-a","name":"Synthetic site"}');
      INSERT INTO prima.companies VALUES('co-a','{"id":"co-a","code":"COA","name":"Synthetic Co A","isPilot":true}');
      INSERT INTO prima.companies VALUES('co-b','{"id":"co-b","code":"COB","name":"Synthetic Co B","isPilot":false}');
      INSERT INTO prima.branches VALUES('b-a','co-a','{"id":"b-a","companyId":"co-a","name":"HQ","model":"B","state":"Selangor"}');
      INSERT INTO prima.sites VALUES('s-a','co-a','{"id":"s-a","companyId":"co-a","branchId":"b-a","code":"SA","name":"Synthetic gate","lat":3.1,"lng":101.6,"geofenceM":150}');
      INSERT INTO prima.posts VALUES('po-a','co-a','{"id":"po-a","companyId":"co-a","siteId":"s-a","name":"Main gate"}');
      INSERT INTO prima.sites VALUES('s-b','co-b','{"id":"s-b","companyId":"co-b","branchId":"b-b","code":"SB","name":"Other company","lat":3.2,"lng":101.7,"geofenceM":150}');
      INSERT INTO prima.users VALUES('u-ceo','{"id":"u-ceo","role":"ceo","companyIds":["co-a","co-b"]}');`);
  } finally { await a.end(); }
  obs = new Client({ connectionString: url('postgres', base.password) });
  await obs.connect();
  // The staging state of 30 Nov 2026: the whole catch-up, owner handover included.
  const lines = [];
  const r = await catchUp(['execute', CATCH_UP], env, deps(), (o) => lines.push(o));
  assert.equal(r.status, 'done', JSON.stringify(lines));
});

after(async () => {
  await obs?.end();
  if (created) await su.query('DROP DATABASE appdb WITH (FORCE)');
  if (su) for (const r of ['prima_api', 'prima_app', OWNER, ADMIN]) await su.query(`DROP ROLE IF EXISTS ${r}`).catch(() => {});
  await su?.end();
});

function deps({ breakModule } = {}) {
  const calls = { connects: [] };
  const dist = path.join(ROOT, 'apps/api/dist/src');
  return {
    calls,
    combined,
    upgradeSql: () => fs.readFileSync(path.join(ROOT, 'ops/combined-upgrade/upgrade.sql'), 'utf8'),
    installer: () => require(path.join(dist, 'module-install.js')),
    artifact: () => require(path.join(dist, 'release-artifact.js')).releaseArtifact(ROOT),
    makeClient(config) {
      assert.equal(config.host, HOST); assert.equal(config.database, 'appdb');
      assert.deepEqual(config.ssl, { rejectUnauthorized: true, servername: HOST });
      calls.connects.push(config.user);
      const db = new Client({ connectionString: url(config.user, config.password) });
      return {
        connectionParameters: { host: config.host, port: config.port, database: config.database, user: config.user },
        connection: { stream: { encrypted: true, authorized: true } },
        on(e, h) { db.on(e, h); },
        connect: () => db.connect(),
        async query(sql, params) {
          if (breakModule && typeof sql === 'string' && sql.includes(breakModule)) throw Error('synthetic-private-error');
          return db.query(sql, params);
        },
        end: () => db.end(),
      };
    },
  };
}
const quiet = () => { const lines = []; return { lines, log: (o) => lines.push(o) }; };
const NOW = Date.parse('2026-11-30T06:00:00Z'); // 14:00 Malaysia time

function acctDeps(d) {
  return { ...d, core: () => require(path.join(ROOT, 'packages/core/dist/index.js')), PgStore: () => require(path.join(ROOT, 'apps/api/dist/src/pg-store.js')).PgStore, now: () => NOW };
}

const one = async (sql, p) => (await obs.query(sql, p)).rows;

it('refuses without the exact confirmation or a staging target, before connecting', async () => {
  for (const args of [['execute'], ['execute', 'yes'], ['execute', CONFIRM, 'extra'], ['plan', 'x'], ['delete'], []]) {
    const d = acctDeps(deps()), l = quiet();
    const r = await run(args, env, d, l.log);
    assert.equal(r.status, 'stopped', JSON.stringify(args));
    assert.equal(d.calls.connects.length, 0);
  }
  const d = acctDeps(deps());
  const r = await run(['execute', CONFIRM], { DATABASE_URL: 'postgresql://primaadmin:x@example.com:5432/appdb' }, d, quiet().log);
  assert.deepEqual([r.status, r.code], ['stopped', 'TARGET_NOT_STAGING']);
  assert.equal(d.calls.connects.length, 0);
});

it('plans read only, adds the watcher once as the owner, and a second run changes nothing', async () => {
  const p = quiet();
  assert.equal((await run(['plan'], env, acctDeps(deps()), p.log)).status, 'plan_only');
  assert.deepEqual(p.lines, [{ step: 'plan', present: false, watcher: null }]);
  const l = quiet();
  const r = await run(['execute', CONFIRM], env, acctDeps(deps()), l.log);
  assert.deepEqual([r.status, r.made], ['done', 1], JSON.stringify(l.lines));
  const [u] = await one('SELECT data FROM prima.users WHERE id=$1', [WATCHER_ID]);
  assert.deepEqual([u.data.integration, u.data.role, u.data.companyIds, u.data.siteIds, u.data.entraOid], ['tender_watcher', 'pwvsb_officer', [], [], undefined]);
  assert.equal((await one(`SELECT count(*)::int n FROM prima.audit WHERE data->>'action'='STAGING_SYSTEM_ACCOUNT' AND data->>'entityId'=$1`, [WATCHER_ID]))[0].n, 1);
  const r2 = await run(['execute', CONFIRM], env, acctDeps(deps()), quiet().log);
  assert.deepEqual([r2.status, r2.made], ['done', 0]);
  assert.equal((await one(`SELECT count(*)::int n FROM prima.audit WHERE data->>'action'='STAGING_SYSTEM_ACCOUNT'`))[0].n, 1);
  const p2 = quiet();
  await run(['plan'], env, acctDeps(deps()), p2.log);
  assert.deepEqual(p2.lines, [{ step: 'plan', present: true, watcher: true }]);
  // Nothing printed names a URL, password or server message.
  assert.ok(!JSON.stringify([...l.lines, ...p2.lines]).match(/postgres|password|local-test/i));
});

it('the API login runs the watcher as that sign-in under the row walls', async () => {
  const saved = process.env.DATABASE_URL;
  process.env.DATABASE_URL = url('prima_api', APIPW);
  const { Db } = require(path.join(ROOT, 'apps/api/dist/src/db.js'));
  const { runTenderWatcher } = require(path.join(ROOT, 'apps/api/dist/src/tender-watcher-online.js'));
  const db = new Db();
  try {
    // No site allowed yet: nothing is read, nothing fetched.
    const fetched = [];
    const out = await runTenderWatcher(db, async (u) => { fetched.push(u); return { status: 404, body: '' }; }, async () => {});
    assert.deepEqual([out, fetched], [[], []]);
  } finally {
    await db.pool.end();
    if (saved === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = saved;
  }
});

it('refuses an account with that id that is not the tender watcher, and leaves it as it is', async () => {
  await obs.query(`UPDATE prima.users SET data = data || '{"integration":"whatsapp"}'::jsonb WHERE id=$1`, [WATCHER_ID]);
  const r = await run(['execute', CONFIRM], env, acctDeps(deps()), quiet().log);
  assert.deepEqual([r.status, r.code], ['stopped', 'ID_TAKEN_BY_ANOTHER_ACCOUNT']);
  assert.equal((await one('SELECT data FROM prima.users WHERE id=$1', [WATCHER_ID]))[0].data.integration, 'whatsapp');
});
