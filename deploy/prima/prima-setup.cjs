// Prima's database setup, run by the one-shot `prima-setup` service before every start of `prima-api` (same image).
// P200 (Fitri, 15 Dec 2026: "make all our prima side exactly the same as the demo side"): apps/prima is upstream
// verbatim, and so is its database. This does what upstream's staging catch-up job does (apps/prima/ops/staging-catch-up),
// minus the Azure-only ownership handover, as the schema owner, each step repeat-safe:
//   1. db-setup: the base schema (idempotent), first settings on an empty database, the runtime login prima_api.
//   2. module-install, for each module of the release manifest (db/release-manifest.json), with the exact release and
//      module hashes it prints itself. An installed module is a no-op; a drifted one is refused, and so is this start
//      (prima-api then stays down rather than run on a wrong schema).
//   3. The off-list modules upstream's staging runs (ops/staging-catch-up/off-list.json, sha256 pinned there), in its
//      order, each in its own transaction, written to the same ledger staging keeps (prima_ops.module_runs: file +
//      sha256). A module already run with the same bytes is skipped; one run with different bytes stops this start.
//      Modules the office installed before P200 are adopted into the ledger, not re-run: offlist-markers.json names
//      each one's marker (a table, function or policy only it makes). A new upstream off-list module that is not yet in
//      the ledger and has no marker is installed (staging has it).
// Nothing office-made goes into Prima's database any more: office features live in the office's own database.
'use strict';
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const cwd = process.env.PRIMA_API_DIR || '/app/apps/api';
const ROOT = path.resolve(cwd, '../..');
const run = (args) => execFileSync('node', args, { cwd, stdio: 'inherit', env: process.env });
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

function installRelease() {
  const plan = JSON.parse(execFileSync('node', ['dist/src/module-install.js'], { cwd, env: process.env }).toString());
  for (const m of plan.manifest.modules) {
    console.log(`prima-setup: release module ${m.id}`);
    run(['dist/src/module-install.js', '--module', m.id, '--release-sha', plan.releaseSha256, '--module-sha', m.sha256, '--confirm', 'INSTALL_SELECTED_MODULE']);
  }
}

/** Upstream's pinned off-list, each file's bytes checked against its pin (as catch-up.cjs offList()). */
function offList() {
  const list = JSON.parse(fs.readFileSync(path.join(ROOT, 'ops/staging-catch-up/off-list.json'), 'utf8'));
  if (list.version !== 1 || !Array.isArray(list.install)) throw new Error('off-list.json is not version 1');
  return list.install.map(({ file, sha256 }) => {
    if (!/^db\/modules\/[a-z0-9-]+-v[0-9]+\.sql$/.test(file) || !/^[a-f0-9]{64}$/.test(sha256)) throw new Error(`off-list.json entry ${file} is not valid`);
    const bytes = fs.readFileSync(path.join(ROOT, file));
    if (sha(bytes) !== sha256) throw new Error(`${file} does not match its pin in off-list.json`);
    return { file, sha256, sql: bytes.toString('utf8') };
  });
}

/** A module file as one batch for our own transaction: its outer BEGIN/COMMIT, if any, is taken off (as catch-up.cjs body()). */
function body(sql) {
  const m = /^\s*(?:--[^\n]*\n\s*)*BEGIN;([\s\S]*)\bCOMMIT;\s*$/.exec(sql);
  if (m) return m[1];
  if (/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/im.test(sql)) throw new Error('a module holds a transaction in an unexpected place');
  return sql;
}

async function withClient(fn) {
  const { Client } = require(require.resolve('pg', { paths: [cwd] }));
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

async function offListRun(c) {
  const modules = offList();
  const markers = JSON.parse(fs.readFileSync(path.join(__dirname, 'offlist-markers.json'), 'utf8')).markers;
  await c.query('CREATE SCHEMA IF NOT EXISTS prima_ops');
  await c.query('REVOKE ALL ON SCHEMA prima_ops FROM PUBLIC');
  await c.query('CREATE TABLE IF NOT EXISTS prima_ops.module_runs (file text PRIMARY KEY, sha256 text NOT NULL, installed_at timestamptz NOT NULL DEFAULT now())');
  await c.query('REVOKE ALL ON prima_ops.module_runs FROM PUBLIC');
  let installed = 0;
  let adopted = 0;
  for (const m of modules) {
    const name = path.basename(m.file);
    const done = (await c.query('SELECT sha256 FROM prima_ops.module_runs WHERE file = $1', [m.file])).rows[0];
    if (done) {
      if (done.sha256 !== m.sha256) throw new Error(`${name} changed after it ran (ledger ${done.sha256.slice(0, 12)}, file ${m.sha256.slice(0, 12)}); a person must look at it`);
      continue;
    }
    const marker = markers[name];
    if (marker && (await c.query(`SELECT (${marker}) AS ok`)).rows[0].ok === true) {
      await c.query('INSERT INTO prima_ops.module_runs (file, sha256) VALUES ($1, $2)', [m.file, m.sha256]);
      adopted += 1;
      continue;
    }
    await c.query('BEGIN');
    try {
      await c.query("SET LOCAL lock_timeout = '10s'");
      await c.query("SET LOCAL statement_timeout = '300s'");
      await c.query('SELECT pg_advisory_xact_lock(4177001)');
      await c.query(body(m.sql));
      await c.query('INSERT INTO prima_ops.module_runs (file, sha256) VALUES ($1, $2)', [m.file, m.sha256]);
      await c.query('COMMIT');
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw new Error(`off-list module ${name} failed: ${e.message}`);
    }
    installed += 1;
    console.log(`prima-setup: off-list module ${name} installed`);
  }
  console.log(`prima-setup: off-list ${modules.length} modules (${installed} installed now, ${adopted} adopted into the ledger)`);
  await baseReplacedAgain(c, modules);
}

/**
 * P202 (Fitri, 16 Dec 2026: "follow what in staging ... functions, workflow and all algorithm"): db-setup restates the base
 * schema (db/migrations/001_init.sql) on every start, and with it the base body of a function that an off-list module
 * replaced later (it-rent-price-v1: prima.it_operations_guard, rent from the buying price). Staging runs the base only
 * once, so there the module's body stays. Here every ledgered off-list module that replaces a base function is run
 * again after db-setup, in off-list order (the last one wins, as on staging). Only modules made of nothing but CREATE OR
 * REPLACE FUNCTION, GRANT and REVOKE are re-run (repeat-safe by construction); any other one stops this start.
 */
async function baseReplacedAgain(c, modules) {
  const fnNames = (sql) =>
    new Set([...sql.matchAll(/CREATE\s+OR\s+REPLACE\s+FUNCTION\s+(prima\.[a-z0-9_]+)\s*\(/gi)].map((x) => x[1].toLowerCase()));
  const base = fnNames(fs.readFileSync(path.join(ROOT, 'db/migrations/001_init.sql'), 'utf8'));
  let again = 0;
  for (const m of modules) {
    const replaced = [...fnNames(m.sql)].filter((f) => base.has(f));
    if (!replaced.length) continue;
    const outside = m.sql.replace(/\$([a-z_]*)\$[\s\S]*?\$\1\$/gi, () => "''").replace(/--[^\n]*/g, '');
    const statements = outside.split(';').map((s) => s.trim()).filter(Boolean);
    if (!statements.every((s) => /^(BEGIN|COMMIT|CREATE\s+OR\s+REPLACE\s+FUNCTION|GRANT|REVOKE)\b/i.test(s)))
      throw new Error(`${path.basename(m.file)} replaces base ${replaced.join(', ')} but is not functions only; a person must look at it`);
    await c.query('BEGIN');
    try {
      await c.query("SET LOCAL lock_timeout = '10s'");
      await c.query('SELECT pg_advisory_xact_lock(4177001)');
      await c.query(body(m.sql));
      await c.query('COMMIT');
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw new Error(`off-list module ${path.basename(m.file)} could not restate ${replaced.join(', ')}: ${e.message}`);
    }
    again += 1;
    console.log(`prima-setup: ${path.basename(m.file)} restated after the base (${replaced.join(', ')})`);
  }
  console.log(`prima-setup: ${again} off-list module(s) restated over the base`);
}

(async () => {
  run(['dist/src/db-setup.js']);
  installRelease();
  await withClient(offListRun);
  console.log('prima-setup: base, release and off-list modules in place (staging set)');
})().catch((e) => {
  console.error('prima-setup: stopped:', e.message);
  process.exit(1);
});
