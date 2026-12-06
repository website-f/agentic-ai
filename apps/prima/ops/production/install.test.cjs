'use strict';
// Production install and go-live scripts (docs/prima-home/08). No network, no Azure, no database: refusals and lists only.
const { it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { parseTarget, modules, run, CONFIRM } = require('./install.cjs');
const { parseTarget: stagingTarget, HOST: STAGING_HOST } = require('../staging-catch-up/catch-up.cjs');

const ROOT = path.resolve(__dirname, '../..');
const PROD_HOST = 'psql-prima-prod-sea.postgres.database.azure.com';
const sh = (script, env, input = '') => spawnSync('bash', [path.join(ROOT, script)], { cwd: ROOT, env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env }, input, encoding: 'utf8' });

it('the production target needs PRIMA_STAGE=production and a production server; a staging server is refused', () => {
  const url = (h) => `postgresql://primaadmin:pw@${h}:5432/appdb?sslmode=require`;
  assert.throws(() => parseTarget({ DATABASE_URL: url(PROD_HOST) }), (e) => e.code === 'STAGE_NOT_PRODUCTION');
  assert.throws(() => parseTarget({ PRIMA_STAGE: 'staging', DATABASE_URL: url(PROD_HOST) }), (e) => e.code === 'STAGE_NOT_PRODUCTION');
  for (const h of [STAGING_HOST, 'localhost', 'psql-prima-prod-staging.postgres.database.azure.com', 'psql-prima-staging-sea.postgres.database.azure.com']) {
    assert.throws(() => parseTarget({ PRIMA_STAGE: 'production', DATABASE_URL: url(h) }), (e) => e.code === 'TARGET_NOT_PRODUCTION', h);
  }
  const t = parseTarget({ PRIMA_STAGE: 'production', DATABASE_URL: url(PROD_HOST) });
  assert.equal(t.admin.host, PROD_HOST);
  assert.equal(t.admin.ssl.rejectUnauthorized, true);
  // And the staging catch-up refuses the production server.
  assert.throws(() => stagingTarget({ DATABASE_URL: url(PROD_HOST) }), (e) => e.code === 'TARGET_NOT_STAGING');
});

it('run refuses before connecting without the exact confirmation or without PRIMA_STAGE=production', async () => {
  let made = 0;
  const deps = { makeClient: () => { made++; }, artifact: () => ({}), installer: () => ({}), upgradeSql: () => '' };
  for (const a of [['execute'], ['execute', 'MIGRATE'], ['execute', 'CATCH_UP_STAGING'], ['execute', CONFIRM, 'x']]) {
    assert.equal((await run(a, {}, deps, () => {})).code, 'USE_EXECUTE_CONFIRM');
  }
  assert.equal((await run(['execute', CONFIRM], { DATABASE_URL: `postgresql://primaadmin:pw@${PROD_HOST}:5432/appdb` }, deps, () => {})).code, 'STAGE_NOT_PRODUCTION');
  assert.equal(made, 0);
});

it('the module list is pinned by hash and holds every module the Prima Home pieces and the site phone name', () => {
  const list = modules();
  const files = list.map((m) => m.file);
  for (const m of list) assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, m.file))).digest('hex'), m.sha256, m.file);
  const named = new Set();
  for (const doc of fs.readdirSync(path.join(ROOT, 'docs')).filter((f) => /^PRIMAHOME_.*\.md$/.test(f))) {
    for (const m of fs.readFileSync(path.join(ROOT, 'docs', doc), 'utf8').matchAll(/db\/modules\/[a-z0-9-]+-v[0-9]+\.sql/g)) named.add(m[0]);
  }
  for (const f of ['db/modules/site-device-links-v1.sql', 'db/modules/site-log-lock-v1.sql']) named.add(f);
  for (const f of named) assert.ok(files.includes(f), `ops/production/modules.json lacks ${f}`);
  // site-log-lock-v1 comes before gate-home-v1.
  assert.ok(files.indexOf('db/modules/site-log-lock-v1.sql') < files.indexOf('db/modules/gate-home-v1.sql'));
  // None is on the release list: installing them in production is this list's job.
  const release = JSON.parse(fs.readFileSync(path.join(ROOT, 'db/release-manifest.json'), 'utf8')).modules.map((m) => m.path);
  for (const f of files) assert.ok(!release.includes(f), `${f} is on the release list`);
});

it('the README lists every production module', () => {
  const readme = fs.readFileSync(path.join(__dirname, 'README.md'), 'utf8');
  for (const m of modules()) assert.ok(readme.includes(path.basename(m.file)), `README lacks ${m.file}`);
});

it('the production scripts refuse without PRIMA_STAGE=production or with a staging name, and change nothing', () => {
  let r = sh('infra/production-install.sh', {});
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /PRIMA_STAGE=production/);
  r = sh('infra/production-install.sh', { PRIMA_STAGE: 'production', RG: 'rg-prima-staging-sea', ACR: 'acrprimaprod', SETUP_JOB: 'caj-prod' });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /staging name/);
  r = sh('infra/production-env.sh', {});
  assert.equal(r.status, 2);
  const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'prod-env-'));
  const env = path.join(tmp, 'production.env');
  fs.writeFileSync(env, fs.readFileSync(path.join(ROOT, 'infra/production.env.example'), 'utf8').replace('RG=rg-prima-prod-sea', 'RG=rg-prima-staging-sea'));
  r = sh('infra/production-env.sh', { PRIMA_STAGE: 'production', PRODUCTION_ENV_FILE: env });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /staging name/);
  fs.writeFileSync(env, fs.readFileSync(path.join(ROOT, 'infra/production.env.example'), 'utf8'));
  r = sh('infra/production-env.sh', { PRIMA_STAGE: 'production', PRODUCTION_ENV_FILE: env });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^PG=psql-prima-prod-sea$/m);
});

it('the staging scripts refuse when PRIMA_STAGE=production', () => {
  for (const s of ['infra/staging-env.sh', 'infra/staging-catch-up.sh', 'infra/staging-all-on.sh']) {
    const r = sh(s, { PRIMA_STAGE: 'production' });
    assert.notEqual(r.status, 0, s);
    assert.match(r.stdout + r.stderr, /staging only/, s);
  }
});

it('the job command has no argument starting with "--"', () => {
  const text = fs.readFileSync(path.join(ROOT, 'infra/production-install.sh'), 'utf8');
  const line = text.split('\n').find((l) => l.includes('install.cjs execute'));
  const args = line.trim().replace(/^--args\s+/, '').replace(/\s*\\$/, '').split(/\s+/);
  assert.deepEqual(args, ['/app/ops/production/install.cjs', 'execute', CONFIRM]);
});

it('check-golive.sh refuses a bad site id before touching Azure', () => {
  const r = spawnSync('bash', [path.join(ROOT, 'infra/check-golive.sh'), '--site', 'bad id;rm'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stdout, /Bad site id/);
});
