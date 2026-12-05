'use strict';
// Disposable PostgreSQL rehearsal ONLY. Never run against Azure/staging. Synthetic records only.
// Builds the staging state of 30 Nov 2026 the same way ops/staging-catch-up/catch-up.pg.test.cjs does (admin login that
// bypasses row walls, then the whole catch-up and owner handover), then makes the test guard as the restricted owner.
// Build @prima/core and @prima/api first. This is NOT Azure TLS verification.
const { before, after, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { Client, Pool } = require('pg');
const { run: catchUp, HOST, ADMIN, OWNER, CONFIRM: CATCH_UP } = require('../staging-catch-up/catch-up.cjs');
const { run, CONFIRM, STAFF_NO } = require('./test-guard.cjs');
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

function guardDeps(d) {
  return { ...d, core: () => require(path.join(ROOT, 'packages/core/dist/index.js')), PgStore: () => require(path.join(ROOT, 'apps/api/dist/src/pg-store.js')).PgStore, now: () => NOW };
}


it('refuses without the exact confirmation or a staging target, before connecting', async () => {
  for (const args of [['execute', 'co-a', 's-a'], ['execute', 'yes', 'co-a', 's-a'], ['execute', CONFIRM, 'co a', 's-a'], ['delete'], ['plan', "x'; drop"], ['execute', CONFIRM, 'co-b', 'new', '101.6', '3.1'], ['execute', CONFIRM, 'co-b', 'new', '3.1'], ['execute', CONFIRM, 'co-b', 'new', '3.1', 'abc']]) {
    const d = guardDeps(deps()), l = quiet();
    const r = await run(args, env, d, l.log);
    assert.equal(r.status, 'stopped');
    assert.equal(d.calls.connects.length, 0);
  }
  const d = guardDeps(deps()), l = quiet();
  const r = await run(['plan'], { DATABASE_URL: 'postgresql://primaadmin:x@elsewhere.example:5432/appdb' }, d, l.log);
  assert.deepEqual([r.status, r.code, d.calls.connects.length], ['stopped', 'TARGET_NOT_STAGING', 0]);
});

it('plan reads companies and usable sites as the owner and writes nothing', async () => {
  const before = (await obs.query('SELECT (SELECT count(*) FROM prima.people)+(SELECT count(*) FROM prima.users)+(SELECT count(*) FROM prima.audit) n')).rows[0].n;
  const l = quiet();
  assert.equal((await run(['plan'], env, guardDeps(deps()), l.log)).status, 'plan_only', JSON.stringify(l.lines));
  const a = l.lines.find((x) => x.company === 'co-a');
  assert.deepEqual([a.usableSites, a.testGuard], [1, false]);
  assert.equal(l.lines.find((x) => x.company === 'co-b').usableSites, 0);
  const l2 = quiet();
  await run(['plan', 'co-a'], env, guardDeps(deps()), l2.log);
  assert.deepEqual(l2.lines.filter((x) => x.site).map((x) => [x.site, x.post]), [['s-a', 'po-a']]);
  const after = (await obs.query('SELECT (SELECT count(*) FROM prima.people)+(SELECT count(*) FROM prima.users)+(SELECT count(*) FROM prima.audit) n')).rows[0].n;
  assert.equal(after, before);
});

it('refuses a site of another company and rolls back', async () => {
  const l = quiet();
  const r = await run(['execute', CONFIRM, 'co-a', 's-b'], env, guardDeps(deps()), l.log);
  assert.deepEqual([r.status, r.code], ['stopped', 'SITE_NOT_FOUND']);
  assert.equal((await obs.query("SELECT count(*)::int n FROM prima.people WHERE id LIKE 'p-test-guard-%'")).rows[0].n, 0);
});

it('makes the synthetic guard, the sign-in and seven published shifts as the restricted owner, once', async () => {
  const l = quiet();
  const r = await run(['execute', CONFIRM, 'co-a', 's-a'], env, guardDeps(deps()), l.log);
  assert.equal(r.status, 'done', JSON.stringify(l.lines));
  assert.deepEqual(r.made, { branch: 0, site: 0, post: 0, person: 1, signIn: 1, shifts: 7, shiftTimes: 0, excused: 7 });
  const [p] = (await obs.query("SELECT company_id, data FROM prima.people WHERE id='p-test-guard-co-a'")).rows;
  assert.equal(p.company_id, 'co-a');
  assert.deepEqual([p.data.staffNo, p.data.role, p.data.status, p.data.branchId, p.data.pinHash], [STAFF_NO, 'guard', 'active', 'b-a', null]);
  const [u] = (await obs.query("SELECT data FROM prima.users WHERE data->>'personId'='p-test-guard-co-a'")).rows;
  assert.deepEqual([u.data.id, u.data.role, u.data.companyIds], ['u-guard-co-a-TEST-GUARD-1', 'guard', ['co-a']]);
  const shifts = (await obs.query("SELECT data FROM prima.shifts WHERE data->>'personId'='p-test-guard-co-a' ORDER BY id")).rows.map((x) => x.data);
  assert.equal(shifts.length, 7);
  assert.deepEqual([shifts[0].date, shifts[0].start, shifts[0].end, shifts[0].status, shifts[0].postId], ['2026-11-30', '2026-11-30T09:00:00+08:00', '2026-11-30T18:00:00+08:00', 'published', 'po-a']);
  assert.equal(shifts[6].date, '2026-12-06');
  // The guard phone's own duty check finds today's shift at 14:00 Malaysia time and none at 19:00.
  const core = require(path.join(ROOT, 'packages/core/dist/index.js'));
  assert.equal(core.dutyShift(shifts, NOW).id, 'sh-test-guard-co-a-2026-11-30');
  assert.equal(core.dutyShift(shifts, Date.parse('2026-11-30T11:00:00Z')), null);
  // Each shift's no-show is excused, so the site's person in charge gets no repeating alert for the test guard.
  const fus = (await obs.query("SELECT data FROM prima.attendance_followups WHERE data->>'personId'='p-test-guard-co-a' ORDER BY id")).rows.map((x) => x.data);
  assert.equal(fus.length, 7);
  assert.deepEqual([fus[0].shiftId, fus[0].issue, fus[0].kind, fus[0].byDesk, fus[0].at], ['sh-test-guard-co-a-2026-11-30', 'NO_SHOW', 'EXCUSED', 'company', '2026-11-30T09:00:00+08:00']);
  const audit = (await obs.query("SELECT data FROM prima.audit WHERE data->>'action'='STAGING_TEST_GUARD'")).rows;
  assert.equal(audit.length, 1);
  assert.equal(audit[0].data.companyId, 'co-a');
  // The API's own role reads them behind co-a's wall, and not behind co-b's.
  const api = new Client({ connectionString: url('prima_api', APIPW) });
  await api.connect();
  try {
    for (const [wall, n] of [['co-a', 1], ['co-b', 0]]) {
      await api.query('BEGIN'); await api.query('SET LOCAL ROLE prima_app');
      await api.query("SELECT set_config('app.company_ids', $1, true)", [wall]);
      assert.equal((await api.query("SELECT count(*)::int n FROM prima.people WHERE id='p-test-guard-co-a'")).rows[0].n, n);
      await api.query('ROLLBACK');
    }
  } finally { await api.end(); }
  // A second run changes nothing and writes no second audit entry.
  const l2 = quiet();
  const r2 = await run(['execute', CONFIRM, 'co-a', 's-a'], env, guardDeps(deps()), l2.log);
  assert.deepEqual(r2.made, { branch: 0, site: 0, post: 0, person: 0, signIn: 0, shifts: 0, shiftTimes: 0, excused: 0 });
  assert.equal((await obs.query("SELECT count(*)::int n FROM prima.audit WHERE data->>'action'='STAGING_TEST_GUARD'")).rows[0].n, 1);
  // The owner still cannot sign in, and no line printed carries anything but fixed fields.
  assert.equal((await obs.query('SELECT rolcanlogin FROM pg_roles WHERE rolname=$1', [OWNER])).rows[0].rolcanlogin, false);
  assert.ok(!JSON.stringify([...l.lines, ...l2.lines]).includes('local-test-only'));
});

it('with "new" makes a synthetic branch, test site and post for a company that has none, then the guard there', async () => {
  const l = quiet();
  const r = await run(['execute', CONFIRM, 'co-b', 'new', '3.1390', '101.6869'], env, guardDeps(deps()), l.log);
  assert.equal(r.status, 'done', JSON.stringify(l.lines));
  assert.deepEqual(r.made, { branch: 1, site: 1, post: 1, person: 1, signIn: 1, shifts: 7, shiftTimes: 0, excused: 7 });
  const [site] = (await obs.query("SELECT company_id, data FROM prima.sites WHERE id='s-test-guard-co-b'")).rows;
  assert.deepEqual([site.company_id, site.data.lat, site.data.lng, site.data.branchId, site.data.geofenceM], ['co-b', 3.139, 101.6869, 'b-test-guard-co-b', 200]);
  assert.equal((await obs.query("SELECT data->>'siteId' s FROM prima.posts WHERE id='po-test-guard-co-b'")).rows[0].s, 's-test-guard-co-b');
  assert.equal((await obs.query("SELECT data->>'branchId' b FROM prima.people WHERE id='p-test-guard-co-b'")).rows[0].b, 'b-test-guard-co-b');
  // The plan now shows the test site as usable; a second run changes nothing.
  const l2 = quiet();
  await run(['plan', 'co-b'], env, guardDeps(deps()), l2.log);
  assert.deepEqual(l2.lines.filter((x) => x.site).map((x) => x.site), ['s-test-guard-co-b']);
  const r2 = await run(['execute', CONFIRM, 'co-b', 'new', '3.1390', '101.6869'], env, guardDeps(deps()), quiet().log);
  assert.ok(Object.values(r2.made).every((n) => n === 0));
});

it('a later run corrects shifts an earlier run wrote in UTC and excuses those days too', async () => {
  // As the first staging run did on 30 Nov 2026: UTC "Z" times, and no excuse.
  const id = 'sh-test-guard-co-a-2026-11-29';
  await obs.query('INSERT INTO prima.shifts (id, company_id, data) VALUES ($1, $2, $3)', [id, 'co-a',
    { id, companyId: 'co-a', siteId: 's-a', postId: 'po-a', personId: 'p-test-guard-co-a', date: '2026-11-29', start: '2026-11-29T01:00:00.000Z', end: '2026-11-29T10:00:00.000Z', status: 'published' }]);
  const l = quiet();
  const r = await run(['execute', CONFIRM, 'co-a', 's-a'], env, guardDeps(deps()), l.log);
  assert.equal(r.status, 'done', JSON.stringify(l.lines));
  assert.deepEqual([r.made.shifts, r.made.shiftTimes, r.made.excused], [0, 1, 1]);
  const [sh] = (await obs.query('SELECT data FROM prima.shifts WHERE id=$1', [id])).rows;
  assert.deepEqual([sh.data.start, sh.data.end, sh.data.status], ['2026-11-29T09:00:00+08:00', '2026-11-29T18:00:00+08:00', 'published']);
  assert.equal((await obs.query("SELECT count(*)::int n FROM prima.attendance_followups WHERE data->>'shiftId'=$1 AND data->>'kind'='EXCUSED'", [id])).rows[0].n, 1);
  // Another guard's shift is never touched.
  assert.equal((await obs.query("SELECT count(*)::int n FROM prima.attendance_followups WHERE data->>'personId' NOT LIKE 'p-test-guard-%'")).rows[0].n, 0);
});
