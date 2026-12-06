'use strict';
// Production module install for the first Prima Home site (docs/prima-home/08; Fauzan, 5 Dec 2026 "Proceed").
// One-off Azure Container Apps job, started only by infra/production-install.sh after a person types the site's name.
// Never imported by the API, its startup or db-setup. Production only: the target is checked before any connection,
// and a staging server is refused. The steps are the reviewed staging catch-up steps (ops/staging-catch-up/catch-up.cjs):
// owner handover to prima_owner, a check that the database is at the current base (no upgrade here), the release list, then ops/production/modules.json, then the owner's
// sign-in is closed. Installing switches nothing on. Output is one JSON line per step with fixed fields only.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const steps = require('../staging-catch-up/catch-up.cjs');

const { Refusal, ADMIN, OWNER, DATABASE } = steps;
const CONFIRM = 'INSTALL_PRODUCTION';
/** Production servers are named psql-prima-prod-<region>; anything with "staging" in it is refused. */
const HOST_PATTERN = /^psql-prima-prod-[a-z0-9-]{2,40}\.postgres\.database\.azure\.com$/;
const ROOT = path.resolve(__dirname, '../..');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const need = (ok, code) => { if (!ok) throw new Refusal(code); };

function parseTarget(env) {
  need(env.PRIMA_STAGE === 'production', 'STAGE_NOT_PRODUCTION');
  let u;
  try { u = new URL(env.DATABASE_URL || ''); } catch { throw new Refusal('TARGET_REQUIRED'); }
  need(['postgres:', 'postgresql:'].includes(u.protocol), 'TARGET_PROTOCOL');
  need(HOST_PATTERN.test(u.hostname) && !u.hostname.includes('staging') && (!u.port || u.port === '5432') && u.pathname === '/' + DATABASE && !u.hash, 'TARGET_NOT_PRODUCTION');
  need(decodeURIComponent(u.username) === ADMIN && !!u.password, 'TARGET_LOGIN');
  need([...u.searchParams.keys()].every((k) => k === 'sslmode'), 'TARGET_OPTIONS');
  const host = u.hostname;
  const config = (user, password) => ({ host, port: 5432, database: DATABASE, user, password, ssl: { rejectUnauthorized: true, servername: host },
    application_name: 'prima-production-install', connectionTimeoutMillis: 15000 });
  return { host, config, admin: config(ADMIN, decodeURIComponent(u.password)) };
}

/** The pinned production module list, with each file's bytes checked before anything connects. */
function modules(root = ROOT) {
  const list = JSON.parse(fs.readFileSync(path.join(__dirname, 'modules.json'), 'utf8'));
  need(list.version === 1 && Array.isArray(list.install) && Array.isArray(list.heldBack), 'MODULE_LIST_INVALID');
  return list.install.map(({ file, sha256 }) => {
    need(/^db\/modules\/[a-z0-9-]+-v[0-9]+\.sql$/.test(file) && /^[a-f0-9]{64}$/.test(sha256), 'MODULE_LIST_INVALID');
    const p = path.join(root, file);
    need(fs.existsSync(p) && fs.lstatSync(p).isFile() && !fs.lstatSync(p).isSymbolicLink(), 'MODULE_FILE_MISSING');
    const bytes = fs.readFileSync(p);
    need(sha(bytes) === sha256, 'MODULE_FILE_CHANGED');
    return { file, sha256, sql: bytes.toString('utf8') };
  });
}

/**
 * Production starts at the current base, laid down by the API's own db-setup on a new database. It never had staging's
 * older base, so the staging upgrade (pinned to the staging server) is never run here: anything but the current base is
 * refused for review.
 */
async function baseCheck(c, combined) {
  const r = await c.query('SELECT migration_sha256 AS s FROM prima.schema_info WHERE id=1');
  need(r.rows.length === 1, 'BASE_STAMP_MISSING');
  need(r.rows[0].s === combined.NEXT, 'BASE_NOT_CURRENT');
  return { status: 'already_at_base', baseSha256: combined.NEXT };
}

async function run(args = process.argv.slice(2), env = process.env, deps = steps.defaults(), log = (o) => process.stdout.write(JSON.stringify(o) + '\n')) {
  if (args.length === 0 || (args.length === 1 && args[0] === 'plan')) {
    const p = { status: 'plan_only', modules: modules().map((m) => path.basename(m.file, '.sql')) };
    log(p);
    return p;
  }
  if (!(args.length === 2 && args[0] === 'execute' && args[1] === CONFIRM)) {
    const r = { status: 'refused', step: 'preconnect', code: 'USE_EXECUTE_CONFIRM' }; log(r); return r;
  }
  let target, list, artifact, installer;
  try {
    target = parseTarget(env);
    list = modules();
    artifact = deps.artifact();
    installer = deps.installer();
  } catch (e) {
    const r = { status: 'refused', step: 'preconnect', code: e instanceof Refusal ? e.code : 'PACKAGE_INVALID' }; log(r); return r;
  }
  let admin, owner, step = 'handover', result = { status: 'done' };
  try {
    admin = await steps.connect(deps, target.admin);
    const h = await steps.handover(admin);
    log({ step, status: 'done', moved: h.moved });
    step = 'connect_owner';
    owner = await steps.connect(deps, target.config(OWNER, h.password));
    step = 'base';
    log({ step, ...(await baseCheck(owner, deps.combined)) });
    step = 'release';
    log({ step, status: 'done', modules: await steps.release(owner, installer, artifact) });
    step = 'production_modules';
    log({ step, status: 'done', modules: await steps.offListRun(owner, list) });
  } catch (e) {
    result = { status: 'stopped', step, code: e instanceof Refusal ? e.code : 'UNCONFIRMED', automaticRetryAllowed: false };
    log(result);
  } finally {
    if (owner) await owner.end().catch(() => undefined);
    if (admin) {
      try { await steps.close(admin); log({ step: 'close', status: 'done' }); } catch { log({ step: 'close', status: 'failed', code: 'OWNER_LOGIN_MAY_STILL_BE_OPEN' }); result = { ...result, status: 'stopped' }; }
      await admin.end().catch(() => undefined);
    }
  }
  return result;
}

module.exports = { run, parseTarget, modules, CONFIRM, HOST_PATTERN };
if (require.main === module) run().then((r) => { if (r.status !== 'done' && r.status !== 'plan_only') process.exitCode = 1; });
