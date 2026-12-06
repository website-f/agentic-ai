'use strict';
// Staging catch-up (Fauzan, 30 Nov 2026: "now we on mac. do it for me"; decision card "New restricted owner").
// One-off Azure Container Apps job, started only by infra/staging-catch-up.sh after a person types MIGRATE.
// Never imported by the API, its startup or db-setup. Staging only: the target is checked before any connection.
//
// Steps, each its own transaction, stopping at the first refusal or failure (no automatic retry):
//  1. handover  (as the Azure admin login primaadmin): make or refresh the restricted owner prima_owner (no superuser,
//               no RLS bypass, no role or database making) with a one-time password that never leaves this process,
//               and move the prima schema, its tables, views, sequences, functions and types and the owner's own
//               row-wall policies from primaadmin to prima_owner. Nothing in any table is read or changed.
//  2. base      (as prima_owner): the reviewed ops/combined-upgrade step 4b4cf4d3 -> 970b976b, unchanged, with its own
//               identity, lock, snapshot and preservation checks. Skipped when the database is already at 970b976b.
//  3. release   (as prima_owner): every module on db/release-manifest.json in order, through the reviewed
//               installSelectedModule (exact hashes, prerequisites, catalogue check before commit; a complete
//               module already there is left as it is).
//  4. off-list  (as prima_owner): the pinned list in off-list.json, in order. A run is written to prima_ops.module_runs;
//               a module already run with the same bytes is skipped, one run with different bytes is refused.
//  5. close     (as primaadmin, always attempted): prima_owner can no longer sign in, and its temporary right to make
//               schemas in appdb is taken back.
// Output is one JSON line per step with fixed fields only: never a URL, password, server message or row.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');

const HOST = 'psql-prima-staging-sea.postgres.database.azure.com';
const DATABASE = 'appdb';
const ADMIN = 'primaadmin';
const OWNER = 'prima_owner';
const CONFIRM = 'CATCH_UP_STAGING';
const ROOT = path.resolve(__dirname, '../..');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

class Refusal extends Error { constructor(code) { super(code); this.code = code; } }
const need = (ok, code) => { if (!ok) throw new Refusal(code); };

/** The admin connection from the job's existing secret: exact staging host, port, database and login only. */
function parseTarget(env) {
  let u;
  try { u = new URL(env.DATABASE_URL || ''); } catch { throw new Refusal('TARGET_REQUIRED'); }
  need(['postgres:', 'postgresql:'].includes(u.protocol), 'TARGET_PROTOCOL');
  need(u.hostname === HOST && (!u.port || u.port === '5432') && u.pathname === '/' + DATABASE && !u.hash, 'TARGET_NOT_STAGING');
  need(decodeURIComponent(u.username) === ADMIN && !!u.password, 'TARGET_LOGIN');
  // sslmode may be written in the secret; whatever it says, the connection below always verifies the certificate.
  need([...u.searchParams.keys()].every((k) => k === 'sslmode'), 'TARGET_OPTIONS');
  return { admin: config(ADMIN, decodeURIComponent(u.password)) };
}

function config(user, password) {
  return { host: HOST, port: 5432, database: DATABASE, user, password, ssl: { rejectUnauthorized: true, servername: HOST },
    application_name: 'prima-staging-catch-up', connectionTimeoutMillis: 15000 };
}

/** The pinned off-list modules, with their bytes checked against off-list.json before anything connects. */
function offList(root = ROOT) {
  const list = JSON.parse(fs.readFileSync(path.join(__dirname, 'off-list.json'), 'utf8'));
  need(list.version === 1 && Array.isArray(list.install) && Array.isArray(list.heldBack), 'OFF_LIST_INVALID');
  return list.install.map(({ file, sha256 }) => {
    need(/^db\/modules\/[a-z0-9-]+-v[0-9]+\.sql$/.test(file) && /^[a-f0-9]{64}$/.test(sha256), 'OFF_LIST_INVALID');
    const p = path.join(root, file);
    need(fs.lstatSync(p).isFile() && !fs.lstatSync(p).isSymbolicLink(), 'OFF_LIST_FILE_MISSING');
    const bytes = fs.readFileSync(p);
    need(sha(bytes) === sha256, 'OFF_LIST_FILE_CHANGED');
    return { file, sha256, sql: bytes.toString('utf8') };
  });
}

/** A module file as one statement batch for our own transaction: its outer BEGIN/COMMIT, if any, is taken off. */
function body(sql) {
  const m = /^\s*(?:--[^\n]*\n\s*)*BEGIN;([\s\S]*)\bCOMMIT;\s*$/.exec(sql);
  if (m) return m[1];
  need(!/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/im.test(sql), 'MODULE_TRANSACTION_SHAPE');
  return sql;
}

const q = async (c, sql, args) => (await c.query(sql, args)).rows;

/** Step 1, as primaadmin. Returns the one-time owner password. */
async function handover(c) {
  const password = crypto.randomBytes(32).toString('base64url');
  await c.query('BEGIN');
  try {
    await c.query("SET LOCAL lock_timeout='10s'");
    await c.query("SET LOCAL statement_timeout='300s'");
    await c.query('SELECT pg_advisory_xact_lock(4177001)');
    const [me] = await q(c, `SELECT current_user=session_user AS session_ok, current_user=$1 AS admin_ok, current_database()=$2 AS db_ok,
      NOT r.rolsuper AS not_super, r.rolcreaterole AS can_make_roles FROM pg_roles r WHERE r.rolname=current_user`, [ADMIN, DATABASE]);
    need(me && Object.values(me).every((v) => v === true), 'ADMIN_IDENTITY');
    const [schema] = await q(c, `SELECT pg_get_userbyid(nspowner) AS owner FROM pg_namespace WHERE nspname='prima'`);
    need(schema && [ADMIN, OWNER].includes(schema.owner), 'SCHEMA_OWNER_UNEXPECTED');
    const apps = await q(c, `SELECT rolname FROM pg_roles WHERE rolname IN ('prima_app','prima_api') AND NOT rolsuper AND NOT rolbypassrls`);
    need(apps.length === 2, 'APPLICATION_ROLES_MISSING');

    const lit = (await q(c, 'SELECT quote_literal($1) AS l', [password]))[0].l;
    const [existing] = await q(c, 'SELECT rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication FROM pg_roles WHERE rolname=$1', [OWNER]);
    if (existing) {
      need(Object.values(existing).every((v) => v === false), 'OWNER_ROLE_TOO_STRONG');
      await c.query(`ALTER ROLE ${OWNER} LOGIN NOINHERIT CONNECTION LIMIT 2 PASSWORD ${lit}`);
    } else {
      await c.query(`CREATE ROLE ${OWNER} LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION CONNECTION LIMIT 2 PASSWORD ${lit}`);
    }
    // primaadmin may hand objects to prima_owner (SET), but never acts with its rights (no INHERIT).
    await c.query(`GRANT ${OWNER} TO ${ADMIN} WITH INHERIT FALSE, SET TRUE`);
    // The installers check their catalogue as prima_app (SET LOCAL ROLE); prima_owner never inherits its rights.
    await c.query(`GRANT prima_app TO ${OWNER} WITH INHERIT FALSE, SET TRUE`);
    // Needed to become the schema's owner and for modules that say CREATE SCHEMA IF NOT EXISTS; taken back in step 5.
    await c.query(`GRANT CONNECT, CREATE ON DATABASE ${DATABASE} TO ${OWNER}`);
    const defaults = await q(c, `SELECT 1 FROM pg_default_acl WHERE defaclrole=(SELECT oid FROM pg_roles WHERE rolname=$1)`, [OWNER]);
    need(defaults.length === 0, 'OWNER_DEFAULT_PRIVILEGES');

    // The new owner needs CREATE on the schema to receive its objects; the schema itself moves last (after it moves,
    // primaadmin can no longer reach the objects by name). Once it owns the schema, that grant is simply its own owner right.
    if (schema.owner === ADMIN) await c.query(`GRANT USAGE, CREATE ON SCHEMA prima TO ${OWNER}`);
    const moved = { tables: 0, sequences: 0, routines: 0, types: 0, policies: 0 };
    // Owner policies written "TO <the installing login>" follow the owner, so the catalogue checks still match. They
    // move first: changing a policy needs the table's owner.
    for (const p of await q(c, `SELECT quote_ident(p.polname) AS pol, quote_ident(c.relname) AS tab,
        (SELECT string_agg(CASE WHEN r=0 THEN 'PUBLIC' WHEN r=a.oid THEN quote_ident($2) ELSE quote_ident(pg_get_userbyid(r)) END, ', ' ORDER BY o) FROM unnest(p.polroles) WITH ORDINALITY u(r, o)) AS roles
        FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid, pg_roles a
        WHERE c.relnamespace='prima'::regnamespace AND a.rolname=$1 AND a.oid=ANY(p.polroles) ORDER BY 2, 1`, [ADMIN, OWNER])) {
      await c.query(`ALTER POLICY ${p.pol} ON prima.${p.tab} TO ${p.roles}`);
      moved.policies++;
    }
    for (const t of await q(c, `SELECT c.relname, c.relkind FROM pg_class c WHERE c.relnamespace='prima'::regnamespace AND c.relowner=(SELECT oid FROM pg_roles WHERE rolname=$1)
        AND (c.relkind IN ('r','p','v','m') OR (c.relkind='S' AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.deptype IN ('a','i'))))
        ORDER BY c.relkind, c.relname`, [ADMIN])) {
      const kind = t.relkind === 'S' ? 'SEQUENCE' : t.relkind === 'v' ? 'VIEW' : t.relkind === 'm' ? 'MATERIALIZED VIEW' : 'TABLE';
      await c.query(`ALTER ${kind} prima.${(await q(c, 'SELECT quote_ident($1) AS i', [t.relname]))[0].i} OWNER TO ${OWNER}`);
      if (t.relkind === 'S') moved.sequences++; else moved.tables++;
    }
    const aggregates = await q(c, `SELECT 1 FROM pg_proc WHERE pronamespace='prima'::regnamespace AND prokind NOT IN ('f','p')`);
    need(aggregates.length === 0, 'UNREVIEWED_ROUTINE_KIND');
    for (const f of await q(c, `SELECT p.oid::regprocedure::text AS sig FROM pg_proc p WHERE p.pronamespace='prima'::regnamespace AND p.proowner=(SELECT oid FROM pg_roles WHERE rolname=$1) ORDER BY 1`, [ADMIN])) {
      await c.query(`ALTER ROUTINE ${f.sig} OWNER TO ${OWNER}`);
      moved.routines++;
    }
    for (const t of await q(c, `SELECT t.oid::regtype::text AS name, t.typtype FROM pg_type t WHERE t.typnamespace='prima'::regnamespace AND t.typowner=(SELECT oid FROM pg_roles WHERE rolname=$1)
        AND t.typrelid=0 AND NOT (t.typcategory='A' AND t.typelem<>0) ORDER BY 1`, [ADMIN])) {
      await c.query(`ALTER ${t.typtype === 'd' ? 'DOMAIN' : 'TYPE'} ${t.name} OWNER TO ${OWNER}`);
      moved.types++;
    }
    if (schema.owner === ADMIN) {
      await c.query(`ALTER SCHEMA prima OWNER TO ${OWNER}`);
    }
    const left = await q(c, `SELECT (SELECT count(*) FROM pg_class WHERE relnamespace='prima'::regnamespace AND relowner=a.oid)
        + (SELECT count(*) FROM pg_proc WHERE pronamespace='prima'::regnamespace AND proowner=a.oid)
        + (SELECT count(*) FROM pg_type WHERE typnamespace='prima'::regnamespace AND typowner=a.oid)
        + (SELECT count(*) FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid WHERE c.relnamespace='prima'::regnamespace AND a.oid=ANY(p.polroles)) AS n
        FROM pg_roles a WHERE a.rolname=$1`, [ADMIN]);
    need(Number(left[0].n) === 0, 'HANDOVER_INCOMPLETE');
    await c.query('COMMIT');
    return { password, moved };
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  }
}

/** Step 5, as primaadmin: prima_owner cannot sign in again until the next catch-up run sets a new password. */
async function close(c) {
  await c.query(`ALTER ROLE ${OWNER} NOLOGIN PASSWORD NULL`);
  await c.query(`REVOKE CREATE ON DATABASE ${DATABASE} FROM ${OWNER}`);
}

async function base(c, combined, upgradeSql) {
  const [stamp] = await q(c, 'SELECT migration_sha256 AS s FROM prima.schema_info WHERE id=1');
  need(!!stamp, 'BASE_STAMP_MISSING');
  if (stamp.s === combined.NEXT) return { status: 'already_at_base', baseSha256: combined.NEXT };
  need(stamp.s === combined.OLD, 'BASE_NOT_REVIEWED_START');
  const r = await combined.migrateCombined(c, { expectedOwner: OWNER, oldSha: combined.OLD, newSha: combined.NEXT, confirm: combined.CONFIRM }, upgradeSql);
  need(r.status === 'committed', 'BASE_' + (r.code || r.status).toUpperCase());
  return { status: 'committed', baseSha256: combined.NEXT };
}

async function release(c, installer, artifact) {
  const out = [];
  for (const m of artifact.manifest.modules) {
    let r;
    try {
      r = await installer.installSelectedModule(c, { id: m.id, releaseSha256: artifact.sha256, moduleSha256: m.sha256, confirm: 'INSTALL_SELECTED_MODULE' }, ROOT);
    } catch { throw new Refusal('RELEASE_MODULE_FAILED:' + m.id); }
    out.push({ module: m.id, status: r.status });
  }
  return out;
}

async function offListRun(c, modules) {
  await c.query('CREATE SCHEMA IF NOT EXISTS prima_ops AUTHORIZATION ' + OWNER);
  await c.query('REVOKE ALL ON SCHEMA prima_ops FROM PUBLIC');
  await c.query(`CREATE TABLE IF NOT EXISTS prima_ops.module_runs (file text PRIMARY KEY, sha256 text NOT NULL, installed_at timestamptz NOT NULL DEFAULT now())`);
  await c.query('REVOKE ALL ON prima_ops.module_runs FROM PUBLIC');
  const out = [];
  for (const m of modules) {
    const [done] = await q(c, 'SELECT sha256 FROM prima_ops.module_runs WHERE file=$1', [m.file]);
    if (done) {
      need(done.sha256 === m.sha256, 'OFF_LIST_CHANGED_SINCE_RUN:' + path.basename(m.file, '.sql'));
      out.push({ module: path.basename(m.file, '.sql'), status: 'already_run' });
      continue;
    }
    await c.query('BEGIN');
    try {
      await c.query("SET LOCAL lock_timeout='10s'");
      await c.query("SET LOCAL statement_timeout='300s'");
      await c.query('SELECT pg_advisory_xact_lock(4177001)');
      await c.query(body(m.sql));
      await c.query('INSERT INTO prima_ops.module_runs (file, sha256) VALUES ($1, $2)', [m.file, m.sha256]);
      const done2 = await c.query('COMMIT');
      need(done2?.command === 'COMMIT', 'COMMIT_NOT_ACKNOWLEDGED');
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e instanceof Refusal && e.code !== 'MODULE_TRANSACTION_SHAPE' ? e : new Refusal('OFF_LIST_MODULE_FAILED:' + path.basename(m.file, '.sql'));
    }
    out.push({ module: path.basename(m.file, '.sql'), status: 'installed' });
  }
  return out;
}

/** Plan without connecting: the fixed target and every step and module in order. */
function plan(deps) {
  const a = deps.artifact();
  return { status: 'plan_only', target: { host: HOST, port: 5432, database: DATABASE, admin: ADMIN, owner: OWNER },
    base: { from: deps.combined.OLD, to: deps.combined.NEXT }, releaseSha256: a.sha256, release: a.manifest.modules.map((m) => m.id),
    offList: offList().map((m) => path.basename(m.file, '.sql')),
    heldBack: JSON.parse(fs.readFileSync(path.join(__dirname, 'off-list.json'), 'utf8')).heldBack.map((h) => path.basename(h.file, '.sql')) };
}

function defaults() {
  const dist = path.join(ROOT, 'apps/api/dist/src');
  return {
    combined: require(path.join(ROOT, 'ops/combined-upgrade/runner.cjs')),
    upgradeSql: () => fs.readFileSync(path.join(ROOT, 'ops/combined-upgrade/upgrade.sql'), 'utf8'),
    installer: () => require(path.join(dist, 'module-install.js')),
    artifact: () => require(path.join(dist, 'release-artifact.js')).releaseArtifact(ROOT),
    makeClient: (cfg) => new (require('pg').Client)(cfg),
  };
}

async function connect(deps, cfg) {
  const c = deps.makeClient(cfg);
  c.on('error', () => undefined); // never print raw server errors
  await c.connect();
  return c;
}

async function run(args = process.argv.slice(2), env = process.env, deps = defaults(), log = (o) => process.stdout.write(JSON.stringify(o) + '\n')) {
  if (args.length === 0 || (args.length === 1 && args[0] === 'plan')) { const p = plan(deps); log(p); return p; }
  // `execute CATCH_UP_STAGING` is the form the Azure job uses: the az CLI takes any job argument starting with "--"
  // as one of its own options and refuses it (30 Nov 2026). `execute --confirm CATCH_UP_STAGING` is also accepted.
  const confirmed = (args.length === 2 && args[0] === 'execute' && args[1] === CONFIRM)
    || (args.length === 3 && args[0] === 'execute' && args[1] === '--confirm' && args[2] === CONFIRM);
  if (!confirmed) {
    const r = { status: 'refused', step: 'preconnect', code: 'USE_EXECUTE_CONFIRM' }; log(r); return r;
  }
  let target, modules, artifact, installer, upgradeSql;
  try {
    target = parseTarget(env);
    modules = offList();
    artifact = deps.artifact();
    installer = deps.installer();
    upgradeSql = deps.upgradeSql();
  } catch (e) {
    const r = { status: 'refused', step: 'preconnect', code: e instanceof Refusal ? e.code : 'PACKAGE_INVALID' }; log(r); return r;
  }
  let admin, owner, step = 'handover', result = { status: 'done' };
  try {
    admin = await connect(deps, target.admin);
    const h = await handover(admin);
    log({ step, status: 'done', moved: h.moved });
    step = 'connect_owner';
    owner = await connect(deps, config(OWNER, h.password));
    step = 'base';
    log({ step, ...(await base(owner, deps.combined, upgradeSql)) });
    step = 'release';
    log({ step, status: 'done', modules: await release(owner, installer, artifact) });
    step = 'off_list';
    log({ step, status: 'done', modules: await offListRun(owner, modules) });
  } catch (e) {
    if (process.env.CATCH_UP_LOCAL_DEBUG === '1') process.stderr.write(`debug ${step}: ${e && e.message}\n`); // local rehearsal only
    result = { status: 'stopped', step, code: e instanceof Refusal ? e.code : 'UNCONFIRMED', automaticRetryAllowed: false };
    log(result);
  } finally {
    if (owner) await owner.end().catch(() => undefined);
    if (admin) {
      try { await close(admin); log({ step: 'close', status: 'done' }); } catch { log({ step: 'close', status: 'failed', code: 'OWNER_LOGIN_MAY_STILL_BE_OPEN' }); result = { ...result, status: 'stopped' }; }
      await admin.end().catch(() => undefined);
    }
  }
  return result;
}

module.exports = { run, parseTarget, offList, body, handover, close, base, release, offListRun, connect, defaults, Refusal, HOST, ADMIN, OWNER, CONFIRM, DATABASE };
if (require.main === module) run().then((r) => { if (r.status !== 'done' && r.status !== 'plan_only') process.exitCode = 1; });
