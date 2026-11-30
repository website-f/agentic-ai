'use strict';
// Staging office account (Fauzan, 30 Nov 2026: "do it for me", for the HR staff account that uses staging View as).
// One-off Azure Container Apps job step, started only by infra/staging-office-account.sh. Never imported by the API, its
// startup or db-setup. Staging only: the target is checked before any connection, exactly as the staging catch-up does.
//
//   plan <object id>                                       read only: who that Microsoft account is linked to, if anyone
//   execute OFFICE_ACCOUNT_STAGING <object id> new-hr-admin  a central HR Admin account linked to that Microsoft account
//     new-hr-admin also works when that Microsoft account already has one account: the HR Admin becomes its second post
//     (Fauzan, 30 Nov 2026, decision card "Switch posts, staging only"; apps/api/src/posts.ts).
//   execute OFFICE_ACCOUNT_STAGING <object id> link <user id> link that Microsoft account to an existing office account
// (Positional only: the az CLI takes any job argument starting with "--" as its own option.)
//
// execute runs in one transaction as the restricted owner prima_owner (row walls apply; prima.users has none), with one
// audit entry. An account already linked to that Microsoft account is left as it is, so a second run changes nothing.
// A Microsoft account linked elsewhere, a system feed, a guard or a site device is refused.
// Output is one JSON line per step with fixed fields only: never a URL, password, server message or object ID.
const path = require('node:path');
const { parseTarget, Refusal, ADMIN, OWNER } = require('../staging-catch-up/catch-up.cjs');

const CONFIRM = 'OFFICE_ACCOUNT_STAGING';
const ROOT = path.resolve(__dirname, '../..');
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/;
const NEW_ID = 'u-hr-nurshahirah';
/** At most this many accounts (posts) on one Microsoft account (she is the ACT Director and also the HR Admin). */
const MAX_POSTS = 2;
const need = (ok, code) => { if (!ok) throw new Refusal(code); };
const q = async (c, sql, args) => (await c.query(sql, args)).rows;

/** The central HR Admin account: the same shape as the HR Admin in the made-up data (packages/core/src/seed.ts). */
function hrAdmin(oid) {
  return {
    id: NEW_ID, name: 'Nurshahirah', title: 'HR Admin, central HR', role: 'pwvsb_officer', department: 'hr',
    companyIds: [], siteIds: [], entraOid: oid,
  };
}

function parseArgs(args) {
  const [mode, ...rest] = args;
  if (mode === 'plan') {
    need(rest.length === 1 && GUID.test(String(rest[0]).toLowerCase()), 'OBJECT_ID');
    return { mode, oid: rest[0].toLowerCase() };
  }
  need(mode === 'execute' && rest[0] === CONFIRM, 'USE_EXECUTE_CONFIRM');
  need(GUID.test(String(rest[1] ?? '').toLowerCase()), 'OBJECT_ID');
  const oid = rest[1].toLowerCase();
  if (rest[2] === 'new-hr-admin' && rest.length === 3) return { mode, oid, kind: 'new' };
  need(rest[2] === 'link' && rest.length === 4 && ID.test(rest[3]), 'USE_NEW_OR_LINK');
  return { mode, oid, kind: 'link', userId: rest[3] };
}

async function asOwner(c, readOnly) {
  await c.query(readOnly ? 'BEGIN READ ONLY' : 'BEGIN');
  await c.query("SET LOCAL lock_timeout='10s'");
  await c.query("SET LOCAL statement_timeout='60s'");
  const [me] = await q(c, 'SELECT session_user=$1 AS admin_ok', [ADMIN]);
  need(me && me.admin_ok, 'ADMIN_IDENTITY');
  await c.query(`SET LOCAL ROLE ${OWNER}`);
  const [r] = await q(c, 'SELECT current_user=$1 AS owner_ok, NOT rolbypassrls AND NOT rolsuper AS walls_apply FROM pg_roles WHERE rolname=current_user', [OWNER]);
  need(r && r.owner_ok && r.walls_apply, 'OWNER_ROLE');
  await c.query("SELECT set_config('app.company_ids', '', true)");
}

const linkedTo = (c, oid) => q(c, `SELECT data FROM prima.users WHERE lower(data->>'entraOid') = $1 ORDER BY id`, [oid]);
const summary = (u) => ({ user: u.id, name: u.name, title: u.title, role: u.role, department: u.department ?? null });

async function plan(c, oid, log) {
  await asOwner(c, true);
  try {
    const rows = await linkedTo(c, oid);
    if (!rows.length) log({ step: 'plan', linked: false });
    for (const r of rows) log({ step: 'plan', linked: true, ...summary(r.data) });
    const [n] = await q(c, `SELECT count(*)::int AS n FROM prima.users WHERE NOT (data ? 'integration') AND data->>'role' <> 'guard' AND data->>'role' <> 'site_device'`);
    const [taken] = await q(c, 'SELECT count(*)::int AS n FROM prima.users WHERE id=$1', [NEW_ID]);
    log({ step: 'plan', officeAccounts: n.n, newIdTaken: taken.n > 0 });
  } finally {
    await c.query('ROLLBACK');
  }
  return { status: 'plan_only' };
}

async function execute(c, core, PgStore, a, nowMs, log) {
  await asOwner(c, false);
  try {
    await c.query('SELECT pg_advisory_xact_lock(4177003)');
    const linked = await linkedTo(c, a.oid);
    const want = a.kind === 'new' ? NEW_ID : a.userId;
    const mine = linked.find((r) => r.data.id === want);
    if (mine) {
      await c.query('ROLLBACK');
      log({ step: 'execute', status: 'done', made: 0, ...summary(mine.data) });
      return { status: 'done', made: 0, user: mine.data };
    }
    // A new HR Admin account may be a second post on a Microsoft account that has one account already (staging post
    // switch); a link to an existing account stays one to one.
    if (a.kind === 'new') need(linked.length < MAX_POSTS, 'TOO_MANY_POSTS');
    else {
      need(linked.length <= 1, 'OBJECT_ID_LINKED_TWICE');
      need(linked.length === 0, 'OBJECT_ID_LINKED_ELSEWHERE');
    }
    let user;
    if (a.kind === 'new') {
      need(!(await q(c, 'SELECT 1 FROM prima.users WHERE id=$1', [NEW_ID])).length, 'NEW_ID_TAKEN');
      user = hrAdmin(a.oid);
      await c.query('INSERT INTO prima.users (id, data) VALUES ($1, $2)', [user.id, user]);
    } else {
      const [u] = await q(c, 'SELECT data FROM prima.users WHERE id=$1 FOR UPDATE', [a.userId]);
      need(u, 'USER_NOT_FOUND');
      need(!u.data.integration && !['guard', 'site_device'].includes(u.data.role), 'NOT_AN_OFFICE_ACCOUNT');
      need(!u.data.entraOid, 'USER_HAS_ANOTHER_MICROSOFT_ACCOUNT');
      await c.query(`UPDATE prima.users SET data = jsonb_set(data, '{entraOid}', to_jsonb($2::text)) WHERE id = $1`, [a.userId, a.oid]);
      user = { ...u.data, entraOid: a.oid };
    }
    await new PgStore(c).audit({
      at: core.fromMs(nowMs), actor: 'Staging office account job', companyId: null, action: a.kind === 'new' ? 'STAGING_OFFICE_ACCOUNT' : 'ENTRA_LINK', entity: 'user', entityId: user.id,
      summary: a.kind === 'new' ? `${user.name} (${user.title}) added and linked to a Microsoft account (staging only)` : `${user.name} linked to a Microsoft account (staging only)`,
    });
    await c.query('COMMIT');
    log({ step: 'execute', status: 'done', made: 1, ...summary(user) });
    return { status: 'done', made: 1, user };
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  }
}

function defaults() {
  return {
    core: () => require(path.join(ROOT, 'packages/core/dist/index.js')),
    PgStore: () => require(path.join(ROOT, 'apps/api/dist/src/pg-store.js')).PgStore,
    makeClient: (cfg) => new (require('pg').Client)(cfg),
    now: () => Date.now(),
  };
}

async function run(args = process.argv.slice(2), env = process.env, deps = defaults(), log = (o) => process.stdout.write(JSON.stringify(o) + '\n')) {
  let c;
  try {
    const a = parseArgs(args);
    const { admin } = parseTarget(env);
    c = deps.makeClient({ ...admin, application_name: 'prima-staging-office-account' });
    c.on('error', () => undefined); // never print raw server errors
    await c.connect();
    const tls = c.connection && c.connection.stream;
    need(tls && tls.encrypted && tls.authorized, 'TLS_NOT_VERIFIED');
    if (a.mode === 'plan') return await plan(c, a.oid, log);
    return await execute(c, deps.core(), deps.PgStore(), a, deps.now(), log);
  } catch (e) {
    const code = e instanceof Refusal ? e.code : 'FAILED';
    log({ step: 'office-account', status: 'stopped', code, ...(code === 'FAILED' && e && e.code && /^[0-9A-Z]{5}$/.test(e.code) ? { sqlstate: e.code } : {}) });
    return { status: 'stopped', code };
  } finally {
    if (c) await c.end().catch(() => {});
  }
}

module.exports = { run, parseArgs, hrAdmin, CONFIRM, NEW_ID, MAX_POSTS };
if (require.main === module) run().then((r) => { if (r.status !== 'done' && r.status !== 'plan_only') process.exitCode = 1; });
