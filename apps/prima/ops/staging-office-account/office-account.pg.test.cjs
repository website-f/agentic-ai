'use strict';
// Disposable PostgreSQL rehearsal ONLY. Never run against Azure/staging. Synthetic records only.
// Builds the staging state of 30 Nov 2026 the same way ops/staging-catch-up/catch-up.pg.test.cjs does (admin login that
// bypasses row walls, then the whole catch-up and owner handover), then adds or links an office account as the owner.
// Build @prima/core and @prima/api first. This is NOT Azure TLS verification.
const { before, after, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { Client, Pool } = require('pg');
const { run: catchUp, HOST, ADMIN, OWNER, CONFIRM: CATCH_UP } = require('../staging-catch-up/catch-up.cjs');
const { run, CONFIRM, NEW_ID, SYSDEV_ID } = require('./office-account.cjs');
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



const OID = 'abcdefab-1234-4321-8888-0123456789ab';
const OTHER = '22222222-2222-4222-8222-222222222222';
const one = async (sql, p) => (await obs.query(sql, p)).rows;

it('refuses without the exact confirmation, a valid object ID or a staging target, before connecting', async () => {
  for (const args of [['execute', OID, 'new-hr-admin'], ['execute', 'yes', OID, 'new-hr-admin'], ['execute', CONFIRM, 'not-a-guid', 'new-hr-admin'], ['execute', CONFIRM, OID, 'make-ceo'], ['execute', CONFIRM, OID, 'link', "x'; drop"], ['plan'], ['delete', OID]]) {
    const d = acctDeps(deps()), l = quiet();
    const r = await run(args, env, d, l.log);
    assert.equal(r.status, 'stopped', JSON.stringify(args));
    assert.equal(d.calls.connects.length, 0);
  }
  const d = acctDeps(deps());
  const r = await run(['plan', OID], { DATABASE_URL: 'postgresql://primaadmin:x@elsewhere.example:5432/appdb' }, d, quiet().log);
  assert.deepEqual([r.status, r.code, d.calls.connects.length], ['stopped', 'TARGET_NOT_STAGING', 0]);
});

it('plan says the Microsoft account is not linked yet and writes nothing', async () => {
  const before = (await one('SELECT (SELECT count(*) FROM prima.users)+(SELECT count(*) FROM prima.audit) n'))[0].n;
  const l = quiet();
  assert.equal((await run(['plan', OID.toUpperCase()], env, acctDeps(deps()), l.log)).status, 'plan_only', JSON.stringify(l.lines));
  assert.equal(l.lines[0].linked, false);
  assert.equal(l.lines[1].newIdTaken, false);
  assert.equal((await one('SELECT (SELECT count(*) FROM prima.users)+(SELECT count(*) FROM prima.audit) n'))[0].n, before);
});

it('new-hr-admin adds one HR Admin account linked to the Microsoft account as the owner, once, with an audit line', async () => {
  const l = quiet();
  const r = await run(['execute', CONFIRM, OID, 'new-hr-admin'], env, acctDeps(deps()), l.log);
  assert.equal(r.status, 'done', JSON.stringify(l.lines));
  assert.equal(r.made, 1);
  const [u] = await one('SELECT data FROM prima.users WHERE id=$1', [NEW_ID]);
  assert.deepEqual([u.data.role, u.data.department, u.data.entraOid, u.data.companyIds, u.data.integration], ['pwvsb_officer', 'hr', OID, [], undefined]);
  // The API's sign-in lookup finds exactly this account, and the all_office rollout lets it in.
  assert.deepEqual((await one(`SELECT id FROM prima.users WHERE lower(data->>'entraOid') = $1`, [OID])).map((x) => x.id), [NEW_ID]);
  const core = require(path.join(ROOT, 'packages/core/dist/index.js'));
  assert.equal(core.rolloutAdmits(u.data, core.rolloutsOn({ PRIMA_ROLLOUTS: 'all_office' })), true);
  assert.equal((await one(`SELECT count(*)::int n FROM prima.audit WHERE data->>'action'='STAGING_OFFICE_ACCOUNT' AND data->>'entityId'=$1`, [NEW_ID]))[0].n, 1);
  // Again: nothing changes, no second audit line.
  const r2 = await run(['execute', CONFIRM, OID, 'new-hr-admin'], env, acctDeps(deps()), quiet().log);
  assert.deepEqual([r2.status, r2.made], ['done', 0]);
  assert.equal((await one(`SELECT count(*)::int n FROM prima.audit WHERE data->>'action'='STAGING_OFFICE_ACCOUNT'`))[0].n, 1);
  // The plan now shows the link; nothing printed carries the object ID or a password.
  const l3 = quiet();
  await run(['plan', OID], env, acctDeps(deps()), l3.log);
  assert.deepEqual([l3.lines[0].linked, l3.lines[0].user], [true, NEW_ID]);
  assert.ok(!JSON.stringify([...l.lines, ...l3.lines]).includes(OID));
  assert.ok(!JSON.stringify([...l.lines, ...l3.lines]).includes('local-test-only'));
  assert.equal((await one('SELECT rolcanlogin FROM pg_roles WHERE rolname=$1', [OWNER]))[0].rolcanlogin, false);
});

it('refuses a Microsoft account already linked elsewhere, and linking over another Microsoft account', async () => {
  let r = await run(['execute', CONFIRM, OID, 'link', 'u-ceo'], env, acctDeps(deps()), quiet().log);
  assert.deepEqual([r.status, r.code], ['stopped', 'OBJECT_ID_LINKED_ELSEWHERE']);
  r = await run(['execute', CONFIRM, OTHER, 'link', 'u-kept'], env, acctDeps(deps()), quiet().log);
  assert.deepEqual([r.status, r.code], ['stopped', 'USER_HAS_ANOTHER_MICROSOFT_ACCOUNT']);
  r = await run(['execute', CONFIRM, OTHER, 'link', 'u-nobody'], env, acctDeps(deps()), quiet().log);
  assert.deepEqual([r.status, r.code], ['stopped', 'USER_NOT_FOUND']);
  r = await run(['execute', CONFIRM, OTHER, 'link', 'u-guard-co-a-TEST-GUARD-1'], env, acctDeps(deps()), quiet().log);
  assert.equal(r.status, 'stopped');
});

it('new-hr-admin as a second post on a Microsoft account that already has one account, once; at most two posts', async () => {
  const KEPT = '11111111-1111-4111-8111-111111111111'; // linked to u-kept, like her ACT account on staging
  await obs.query('DELETE FROM prima.users WHERE id=$1', [NEW_ID]); // a fresh start for this case only
  const l = quiet();
  const r = await run(['execute', CONFIRM, KEPT, 'new-hr-admin'], env, acctDeps(deps()), l.log);
  assert.deepEqual([r.status, r.made], ['done', 1], JSON.stringify(l.lines));
  assert.deepEqual((await one(`SELECT id FROM prima.users WHERE lower(data->>'entraOid') = $1 ORDER BY id`, [KEPT])).map((x) => x.id), [NEW_ID, 'u-kept']);
  // Again: nothing changes.
  const r2 = await run(['execute', CONFIRM, KEPT, 'new-hr-admin'], env, acctDeps(deps()), quiet().log);
  assert.deepEqual([r2.status, r2.made], ['done', 0]);
  // A link to a third account is still refused: links stay one to one.
  const x = await run(['execute', CONFIRM, KEPT, 'link', 'u-ceo'], env, acctDeps(deps()), quiet().log);
  assert.equal(x.status, 'stopped');
  const l2 = quiet();
  await run(['plan', KEPT], env, acctDeps(deps()), l2.log);
  assert.deepEqual(l2.lines.filter((y) => y.linked).map((y) => y.user), [NEW_ID, 'u-kept']);
  // Put the earlier case back for the tests after this one.
  await obs.query(`UPDATE prima.users SET data = jsonb_set(data, '{entraOid}', to_jsonb($2::text)) WHERE id = $1`, [NEW_ID, OID]);
});

it('link puts the Microsoft account on an existing office account that has none', async () => {
  const r = await run(['execute', CONFIRM, OTHER, 'link', 'u-ceo'], env, acctDeps(deps()), quiet().log);
  assert.deepEqual([r.status, r.made], ['done', 1]);
  assert.equal((await one(`SELECT data->>'entraOid' o FROM prima.users WHERE id='u-ceo'`))[0].o, OTHER);
  assert.equal((await one(`SELECT count(*)::int n FROM prima.audit WHERE data->>'action'='ENTRA_LINK' AND data->>'entityId'='u-ceo'`))[0].n, 1);
});

it('new-sysdev adds the System Developer and Integrator with the IT Lead rights, once, and no acting for others', async () => {
  const DEV = '33333333-3333-4333-8333-333333333333';
  const l = quiet();
  const r = await run(['execute', CONFIRM, DEV, 'new-sysdev'], env, acctDeps(deps()), l.log);
  assert.deepEqual([r.status, r.made], ['done', 1], JSON.stringify(l.lines));
  const [u] = await one('SELECT data FROM prima.users WHERE id=$1', [SYSDEV_ID]);
  assert.deepEqual([u.data.title, u.data.role, u.data.department, u.data.itRole, u.data.entraOid, u.data.companyIds], ['System Developer and Integrator, IT', 'pwvsb_officer', 'it', 'lead', DEV, []]);
  const core = require(path.join(ROOT, 'packages/core/dist/index.js'));
  assert.equal(core.rolloutAdmits(u.data, core.rolloutsOn({ PRIMA_ROLLOUTS: 'all_office' })), true);
  assert.equal(core.isGroupLeader(u.data), false);
  assert.equal((await one(`SELECT count(*)::int n FROM prima.audit WHERE data->>'action'='STAGING_OFFICE_ACCOUNT' AND data->>'entityId'=$1`, [SYSDEV_ID]))[0].n, 1);
  const r2 = await run(['execute', CONFIRM, DEV, 'new-sysdev'], env, acctDeps(deps()), quiet().log);
  assert.deepEqual([r2.status, r2.made], ['done', 0]);
  const l2 = quiet();
  await run(['plan', DEV], env, acctDeps(deps()), l2.log);
  assert.deepEqual([l2.lines[0].user, l2.lines[1].sysdevIdTaken], [SYSDEV_ID, true]);
  assert.ok(!JSON.stringify([...l.lines, ...l2.lines]).includes(DEV));
});

it('new-sysdev gives data loading: the flag and one access line per company, added once; an older account is topped up', async () => {
  const DEV = '33333333-3333-4333-8333-333333333333';
  const [u] = await one('SELECT data FROM prima.users WHERE id=$1', [SYSDEV_ID]);
  assert.equal(u.data.dataLoader, true);
  const companies = (await one(`SELECT count(*)::int n FROM prima.companies`))[0].n;
  const lines = async () => (await one(`SELECT count(*)::int n FROM prima.grants WHERE data->>'userId'=$1`, [SYSDEV_ID]))[0].n;
  assert.ok(companies > 0);
  assert.equal(await lines(), companies);
  // An account made before data loading (as on staging, 1 Dec 2026): the flag and lines go, the run adds them once.
  await obs.query(`UPDATE prima.users SET data = data - 'dataLoader' WHERE id=$1`, [SYSDEV_ID]);
  await obs.query(`DELETE FROM prima.grants WHERE data->>'userId'=$1`, [SYSDEV_ID]);
  const l = quiet();
  const r = await run(['execute', CONFIRM, DEV, 'new-sysdev'], env, acctDeps(deps()), l.log);
  assert.deepEqual([r.status, r.made], ['done', companies + 1], JSON.stringify(l.lines));
  assert.equal((await one('SELECT data FROM prima.users WHERE id=$1', [SYSDEV_ID]))[0].data.dataLoader, true);
  assert.equal(await lines(), companies);
  assert.equal((await one(`SELECT count(*)::int n FROM prima.audit WHERE data->>'action'='STAGING_DATA_LOADER' AND data->>'entityId'=$1`, [SYSDEV_ID]))[0].n, 1);
  const r2 = await run(['execute', CONFIRM, DEV, 'new-sysdev'], env, acctDeps(deps()), quiet().log);
  assert.deepEqual([r2.status, r2.made], ['done', 0]);
  assert.equal((await one(`SELECT count(*)::int n FROM prima.audit WHERE data->>'action'='STAGING_DATA_LOADER'`))[0].n, 1);
});

it('hr-access gives the linked HR Admin a monitor line to one company, once, with that company\'s audit line', async () => {
  const [co] = await one(`SELECT company_id AS id FROM prima.grants WHERE data->>'userId' <> $1 ORDER BY company_id LIMIT 1`, [SYSDEV_ID]);
  const l = quiet();
  const r = await run(['execute', CONFIRM, OID, 'hr-access', co.id], env, acctDeps(deps()), l.log);
  assert.deepEqual([r.status, r.made], ['done', 1], JSON.stringify(l.lines));
  const [g] = await one(`SELECT company_id, data FROM prima.grants WHERE id=$1`, [`g-hr-nurshahirah-${co.id}`]);
  assert.deepEqual([g.company_id, g.data.userId, g.data.scope, g.data.validFrom, g.data.validTo], [co.id, NEW_ID, 'monitor', '2026-11-30', '2027-11-30']);
  assert.equal((await one(`SELECT count(*)::int n FROM prima.audit WHERE data->>'action'='STAGING_HR_ACCESS' AND company_id=$1`, [co.id]))[0].n, 1);
  // Again: nothing changes.
  const r2 = await run(['execute', CONFIRM, OID, 'hr-access', co.id], env, acctDeps(deps()), quiet().log);
  assert.deepEqual([r2.status, r2.made], ['done', 0]);
  assert.equal((await one(`SELECT count(*)::int n FROM prima.audit WHERE data->>'action'='STAGING_HR_ACCESS'`))[0].n, 1);
  // Refused: a Microsoft account with no HR Admin post, an unknown company, a bad company id.
  let x = await run(['execute', CONFIRM, OTHER, 'hr-access', co.id], env, acctDeps(deps()), quiet().log);
  assert.deepEqual([x.status, x.code], ['stopped', 'HR_ADMIN_NOT_LINKED']);
  x = await run(['execute', CONFIRM, OID, 'hr-access', 'co-nowhere'], env, acctDeps(deps()), quiet().log);
  assert.deepEqual([x.status, x.code], ['stopped', 'COMPANY_NOT_FOUND']);
  const d = acctDeps(deps());
  x = await run(['execute', CONFIRM, OID, 'hr-access', "x'; drop"], env, d, quiet().log);
  assert.deepEqual([x.status, d.calls.connects.length], ['stopped', 0]);
  assert.ok(!JSON.stringify(l.lines).includes(OID));
});
