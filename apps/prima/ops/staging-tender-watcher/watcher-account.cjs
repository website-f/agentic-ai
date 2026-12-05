'use strict';
// Staging tender watcher sign-in (Fauzan, 1 Dec 2026: "Merge. Than on the tender watcher").
// One-off Azure Container Apps job step, started only by infra/tender-watcher-staging-on.sh. Never imported by the API,
// its startup or db-setup. Staging only: the target is checked before any connection, exactly as the staging catch-up does.
//
//   plan                                   read only: whether the system sign-in u-tender-watcher is there
//   execute WATCHER_ACCOUNT_STAGING        adds it when missing: the same shape as in the made-up data
//                                          (packages/core/src/seed.ts): integration tender_watcher, no companies, no sites
//
// The watcher reads only the tender sites the Director Office allowed in the app, and records what it found; it never
// signs in from a browser (an integration account has no Microsoft link). One transaction as the restricted owner
// prima_owner (row walls apply; prima.users has none), one audit entry. A second run changes nothing. An account with
// that id that is not the tender watcher is refused, never changed.
// Output is one JSON line per step with fixed fields only: never a URL, password or server message.
const path = require('node:path');
const { parseTarget, Refusal, ADMIN, OWNER } = require('../staging-catch-up/catch-up.cjs');

const CONFIRM = 'WATCHER_ACCOUNT_STAGING';
const ROOT = path.resolve(__dirname, '../..');
const WATCHER_ID = 'u-tender-watcher';
const need = (ok, code) => { if (!ok) throw new Refusal(code); };
const q = async (c, sql, args) => (await c.query(sql, args)).rows;

/** The system sign-in, exactly as in the made-up data. */
function watcher() {
  return {
    id: WATCHER_ID, name: 'Tender watcher',
    title: 'System: reads the public pages of the tender sites the Director Office allowed and lists guarding notices',
    role: 'pwvsb_officer', integration: 'tender_watcher', companyIds: [], siteIds: [],
  };
}

function parseArgs(args) {
  if (args.length === 1 && args[0] === 'plan') return { mode: 'plan' };
  need(args.length === 2 && args[0] === 'execute' && args[1] === CONFIRM, 'USE_PLAN_OR_EXECUTE_CONFIRM');
  return { mode: 'execute' };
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

const isWatcher = (d) => d && d.integration === 'tender_watcher' && d.role === 'pwvsb_officer' && !d.entraOid;

async function plan(c, log) {
  await asOwner(c, true);
  try {
    const [u] = await q(c, 'SELECT data FROM prima.users WHERE id=$1', [WATCHER_ID]);
    log({ step: 'plan', present: !!u, watcher: u ? isWatcher(u.data) : null });
  } finally {
    await c.query('ROLLBACK');
  }
  return { status: 'plan_only' };
}

async function execute(c, core, PgStore, nowMs, log) {
  await asOwner(c, false);
  try {
    await c.query('SELECT pg_advisory_xact_lock(4177004)');
    const [u] = await q(c, 'SELECT data FROM prima.users WHERE id=$1 FOR UPDATE', [WATCHER_ID]);
    if (u) {
      need(isWatcher(u.data), 'ID_TAKEN_BY_ANOTHER_ACCOUNT');
      await c.query('ROLLBACK');
      log({ step: 'execute', status: 'done', made: 0, user: WATCHER_ID });
      return { status: 'done', made: 0, user: u.data };
    }
    const user = watcher();
    await c.query('INSERT INTO prima.users (id, data) VALUES ($1, $2)', [user.id, user]);
    await new PgStore(c).audit({
      at: core.fromMs(nowMs), actor: 'Staging tender watcher job', companyId: null, action: 'STAGING_SYSTEM_ACCOUNT', entity: 'user', entityId: user.id,
      summary: 'Tender watcher system sign-in added (staging only); it reads only the tender sites the Director Office allowed',
    });
    await c.query('COMMIT');
    log({ step: 'execute', status: 'done', made: 1, user: WATCHER_ID });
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
    c = deps.makeClient({ ...admin, application_name: 'prima-staging-tender-watcher' });
    c.on('error', () => undefined); // never print raw server errors
    await c.connect();
    const tls = c.connection && c.connection.stream;
    need(tls && tls.encrypted && tls.authorized, 'TLS_NOT_VERIFIED');
    if (a.mode === 'plan') return await plan(c, log);
    return await execute(c, deps.core(), deps.PgStore(), deps.now(), log);
  } catch (e) {
    const code = e instanceof Refusal ? e.code : 'FAILED';
    log({ step: 'tender-watcher', status: 'stopped', code, ...(code === 'FAILED' && e && e.code && /^[0-9A-Z]{5}$/.test(e.code) ? { sqlstate: e.code } : {}) });
    return { status: 'stopped', code };
  } finally {
    if (c) await c.end().catch(() => {});
  }
}

module.exports = { run, parseArgs, watcher, CONFIRM, WATCHER_ID };
if (require.main === module) run().then((r) => { if (r.status !== 'done' && r.status !== 'plan_only') process.exitCode = 1; });
