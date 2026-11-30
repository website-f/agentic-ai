'use strict';
// Disposable PostgreSQL rehearsal ONLY. Never run against Azure/staging. Synthetic records only.
// Builds what staging holds on 30 Nov 2026: base 4b4c… and the five 2 Nov modules, all owned by an admin login named
// primaadmin that bypasses row walls (as on Azure), then drives the whole catch-up through a code-only client that
// talks to localhost but reports the staging target. This is NOT Azure TLS verification.
// Build @prima/core and @prima/api first (the compiled installer and release catalogue are used).
const { before, after, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { Client, Pool } = require('pg');
const { run, HOST, ADMIN, OWNER, CONFIRM } = require('./catch-up.cjs');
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

it('refuses without the exact confirmation or a staging target, before connecting', async () => {
  const d = deps(), l = quiet();
  assert.equal((await run(['execute', '--confirm', 'yes'], env, d, l.log)).code, 'USE_EXECUTE_CONFIRM');
  assert.equal((await run(['execute', '--confirm', CONFIRM], { DATABASE_URL: `postgresql://${ADMIN}:x@localhost:5432/appdb` }, d, l.log)).code, 'TARGET_NOT_STAGING');
  assert.equal((await run(['execute', '--confirm', CONFIRM], { DATABASE_URL: `postgresql://prima_api:x@${HOST}:5432/appdb` }, d, l.log)).code, 'TARGET_LOGIN');
  assert.equal(d.calls.connects.length, 0);
});

it('a failing off-list module stops the run, rolls that module back and still closes the owner login', async () => {
  const d = deps({ breakModule: 'prima-ai-budget-v1' }), l = quiet();
  const r = await run(['execute', CONFIRM], env, d, l.log);
  assert.equal(r.status, 'stopped'); assert.equal(r.code, 'OFF_LIST_MODULE_FAILED:ai-budget-v1');
  // Everything before the failing module stays done: the base upgrade and the release list committed.
  assert.equal(l.lines.find((x) => x.step === 'base').status, 'committed');
  assert.equal(l.lines.find((x) => x.step === 'release').modules.length, 32);
  assert.ok(!JSON.stringify(l.lines).includes('synthetic-private') && !JSON.stringify(l.lines).includes(PW));
  assert.equal((await obs.query("SELECT to_regclass('prima.ai_spend') t")).rows[0].t, null);
  const [o] = (await obs.query('SELECT rolcanlogin FROM pg_roles WHERE rolname=$1', [OWNER])).rows;
  assert.equal(o.rolcanlogin, false);
});

it('the whole catch-up hands over ownership, upgrades the base, installs every module and passes the API release check', async (t) => {
  const d = deps(), l = quiet();
  const r = await run(['execute', CONFIRM], env, d, l.log);
  assert.equal(r.status, 'done', JSON.stringify(l.lines));
  assert.equal((await obs.query('SELECT migration_sha256 FROM prima.schema_info')).rows[0].migration_sha256, combined.NEXT);
  // Nothing left with the admin; the owner is restricted and cannot sign in now.
  const left = (await obs.query(`SELECT (SELECT count(*) FROM pg_class WHERE relnamespace='prima'::regnamespace AND relowner=a.oid)+(SELECT count(*) FROM pg_proc WHERE pronamespace='prima'::regnamespace AND proowner=a.oid)
    +(SELECT count(*) FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid WHERE c.relnamespace='prima'::regnamespace AND a.oid=ANY(p.polroles)) n FROM pg_roles a WHERE rolname=$1`, [ADMIN])).rows[0].n;
  assert.equal(Number(left), 0);
  const [o] = (await obs.query('SELECT rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolcanlogin, has_database_privilege(oid, \'appdb\', \'CREATE\') mk FROM pg_roles WHERE rolname=$1', [OWNER])).rows;
  assert.deepEqual(o, { rolsuper: false, rolbypassrls: false, rolcreaterole: false, rolcreatedb: false, rolcanlogin: false, mk: false });
  assert.equal((await obs.query("SELECT pg_get_userbyid(nspowner) o FROM pg_namespace WHERE nspname='prima'")).rows[0].o, OWNER);
  // Old records kept.
  const kept = (await obs.query("SELECT (SELECT count(*) FROM prima.users WHERE id='u-kept')::int u,(SELECT count(*) FROM prima.people WHERE id='p-kept')::int p,(SELECT count(*) FROM prima.sites WHERE id='s-kept')::int s")).rows[0];
  assert.deepEqual(kept, { u: 1, p: 1, s: 1 });
  // Every off-list module ran once.
  const offList = JSON.parse(fs.readFileSync(path.join(__dirname, 'off-list.json'), 'utf8'));
  assert.equal((await obs.query('SELECT count(*)::int n FROM prima_ops.module_runs')).rows[0].n, offList.install.length);
  for (const h of offList.heldBack) assert.equal((await obs.query('SELECT count(*)::int n FROM prima_ops.module_runs WHERE file=$1', [h.file])).rows[0].n, 0);
  // The new API's own startup check, with the restricted API login.
  const prev = process.env.PRIMA_API_DB_USER;
  process.env.PRIMA_API_DB_USER = 'prima_api';
  const pool = new Pool({ connectionString: url('prima_api', APIPW) });
  try {
    const state = await releaseState(pool);
    assert.equal(state.ready, true, JSON.stringify(state));
  } finally { await pool.end(); if (prev === undefined) delete process.env.PRIMA_API_DB_USER; else process.env.PRIMA_API_DB_USER = prev; }
  t.diagnostic(JSON.stringify(l.lines.map((x) => ({ step: x.step, status: x.status, n: x.modules?.length }))));
});

it('a second run changes nothing and reports every step as already done', async () => {
  const d = deps(), l = quiet();
  const r = await run(['execute', CONFIRM], env, d, l.log);
  assert.equal(r.status, 'done', JSON.stringify(l.lines));
  const by = Object.fromEntries(l.lines.map((x) => [x.step, x]));
  assert.equal(by.base.status, 'already_at_base');
  assert.ok(by.release.modules.every((m) => m.status === 'already_installed'), JSON.stringify(by.release));
  assert.ok(by.off_list.modules.every((m) => m.status === 'already_run'));
});
