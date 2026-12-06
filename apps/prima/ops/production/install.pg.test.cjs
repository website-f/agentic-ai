'use strict';
// Disposable PostgreSQL rehearsal ONLY of the production install (docs/prima-home/08). Never run against Azure.
// Synthetic records only. Builds a new production database as db-setup lays it down (the current base, owned by a primaadmin
// that bypasses row walls, as on Azure), then drives ops/production/install.cjs through
// a code-only client that talks to localhost but reports a production server name. This is NOT Azure TLS verification.
// Build @prima/core and @prima/api first.
const { before, after, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { Client, Pool } = require('pg');
const { ADMIN, OWNER } = require('../staging-catch-up/catch-up.cjs');
const { run, CONFIRM } = require('./install.cjs');
const combined = require('../combined-upgrade/runner.cjs');

const HOST = 'psql-prima-prod-sea.postgres.database.azure.com';
const ROOT = path.resolve(__dirname, '../..');
const base = new URL(process.env.TEST_POSTGRES_URL || 'postgres://postgres:localdev@localhost:5432/postgres');
if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(base.hostname)) throw Error('Disposable localhost PostgreSQL required');
const { releaseState } = require(path.join(ROOT, 'apps/api/dist/src/release-state.js'));
const PW = 'local-test-only-admin';
const APIPW = 'local-test-only-api-login-0001';
let su, obs, created = false;

const url = (user, password, database = 'appdb') => { const u = new URL(base); u.pathname = '/' + database; u.username = user; u.password = password; return u.toString(); };
const env = { PRIMA_STAGE: 'production', DATABASE_URL: `postgresql://${ADMIN}:${encodeURIComponent(PW)}@${HOST}:5432/appdb?sslmode=require` };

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
    // A new production database: the current base, as the API's db-setup lays it down.
    await a.query(fs.readFileSync(path.join(ROOT, 'db/migrations/001_init.sql'), 'utf8'));
    await a.query('INSERT INTO prima.schema_info VALUES(1,$1,now())', [combined.NEXT]);
    await a.query('GRANT USAGE ON SCHEMA prima TO prima_api');
    await a.query('GRANT SELECT ON prima.users,prima.grants,prima.schema_info TO prima_api');
    await a.query(`
      INSERT INTO prima.users VALUES('u-kept','{"id":"u-kept","entraOid":"11111111-1111-4111-8111-111111111111"}');
      INSERT INTO prima.grants VALUES('g-kept','co-a','{"id":"g-kept","userId":"u-kept","companyId":"co-a"}');
      INSERT INTO prima.people VALUES('p-kept','co-a','{"id":"p-kept","companyId":"co-a","name":"Synthetic only"}');
      INSERT INTO prima.sites VALUES('s-kept','co-a','{"id":"s-kept","companyId":"co-a","name":"Synthetic site"}');`);
  } finally { await a.end(); }
  obs = new Client({ connectionString: url('postgres', base.password) });
  await obs.connect();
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

it('production install: owner handover, base, release list and the four production modules; nothing more; owner closed', async () => {
  const d = deps(), l = quiet();
  const r = await run(['execute', CONFIRM], env, d, l.log);
  assert.equal(r.status, 'done', JSON.stringify(l.lines));
  assert.equal((await obs.query('SELECT migration_sha256 FROM prima.schema_info')).rows[0].migration_sha256, combined.NEXT);
  const list = JSON.parse(fs.readFileSync(path.join(__dirname, 'modules.json'), 'utf8')).install.map((m) => m.file);
  const ran = (await obs.query('SELECT file FROM prima_ops.module_runs ORDER BY installed_at, file')).rows.map((x) => x.file);
  assert.deepEqual([...ran].sort(), [...list].sort());
  for (const t of ['primahome_outbox', 'primahome_sites', 'home_figures', 'home_reports', 'gate_site_settings', 'site_device_links']) {
    assert.ok((await obs.query('SELECT to_regclass($1) t', ['prima.' + t])).rows[0].t, t);
  }
  const [o] = (await obs.query('SELECT rolbypassrls, rolcanlogin FROM pg_roles WHERE rolname=$1', [OWNER])).rows;
  assert.deepEqual(o, { rolbypassrls: false, rolcanlogin: false });
  const kept = (await obs.query("SELECT count(*)::int n FROM prima.sites WHERE id='s-kept'")).rows[0].n;
  assert.equal(kept, 1);
  assert.ok(!JSON.stringify(l.lines).includes(PW));
  const prev = process.env.PRIMA_API_DB_USER;
  process.env.PRIMA_API_DB_USER = 'prima_api';
  const pool = new Pool({ connectionString: url('prima_api', APIPW) });
  try {
    const state = await releaseState(pool);
    assert.equal(state.ready, true, JSON.stringify(state));
  } finally { await pool.end(); if (prev === undefined) delete process.env.PRIMA_API_DB_USER; else process.env.PRIMA_API_DB_USER = prev; }
});

it('a second production run changes nothing', async () => {
  const d = deps(), l = quiet();
  const r = await run(['execute', CONFIRM], env, d, l.log);
  assert.equal(r.status, 'done', JSON.stringify(l.lines));
  const by = Object.fromEntries(l.lines.map((x) => [x.step, x]));
  assert.equal(by.base.status, 'already_at_base');
  assert.ok(by.production_modules.modules.every((m) => m.status === 'already_run'));
});
