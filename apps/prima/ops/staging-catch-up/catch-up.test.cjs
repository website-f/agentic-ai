'use strict';
// No database: the pinned off-list order covers every module file, and the target checks refuse anything but staging.
const { it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { parseTarget, offList, body, run, HOST, CONFIRM } = require('./catch-up.cjs');

const ROOT = path.resolve(__dirname, '../..');
const list = JSON.parse(fs.readFileSync(path.join(__dirname, 'off-list.json'), 'utf8'));

it('every module file is on the release list, the install list or the held-back list, exactly once', () => {
  const release = JSON.parse(fs.readFileSync(path.join(ROOT, 'db/release-manifest.json'), 'utf8')).modules.map((m) => m.path);
  const all = fs.readdirSync(path.join(ROOT, 'db/modules')).filter((f) => f.endsWith('.sql')).map((f) => 'db/modules/' + f);
  const listed = [...release.filter((p) => p.startsWith('db/modules/')), ...list.install.map((m) => m.file), ...list.heldBack.map((m) => m.file)];
  assert.deepEqual([...listed].sort(), [...all].sort());
  assert.equal(new Set(listed).size, listed.length);
});

it('every pinned off-list file matches its bytes (a changed module needs this list and staging reviewed again)', () => {
  for (const m of list.install) assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, m.file))).digest('hex'), m.sha256, m.file);
  assert.equal(offList().length, list.install.length);
});

it('modules that must run after another one come after it', () => {
  const at = (n) => list.install.findIndex((m) => m.file === `db/modules/${n}.sql`);
  for (const [first, then] of [['accounts-access-v1', 'marketing-accounts-v1'], ['accounts-access-v1', 'staff-posts-v1'], ['staff-posts-v1', 'staff-posts-hr-admin-v1'], ['staff-posts-hr-admin-v1', 'post-setters-v1'], ['post-setters-v1', 'act-director-v1'], ['accounts-access-v1', 'extra-posts-v1'], ['extra-posts-v1', 'extra-post-unlink-v1'], ['staff-postings-v1', 'staff-postings-place-v1'], ['org-lines-v1', 'head-asks-v1'], ['marketing-accounts-v1', 'finance-account-manager-v1'], ['finance-account-manager-v1', 'finance-account-manager-retire-v1'],
    ['accounts-access-v1', 'shared-logins-v1'], ['office-am-v1', 'office-am-buy-v1'], ['archive-v1', 'archive-keep-v1'],
    ['more-walls-v1', 'group-lists-walls-v1'], ['m365-usage-v1', 'group-lists-walls-v1'], ['business-walls-v1', 'tender-brief-walls-v1']]) {
    assert.ok(at(first) >= 0 && at(first) < at(then), `${first} before ${then}`);
  }
  // Fauzan (CEO), 30 Nov 2026: "proceed" on the three modules held for his go-ahead; installing them switches nothing on.
  for (const gated of ['guard-roster-v1', 'guard-pay-preparers-v1', 'sql-posting-v1']) assert.ok(at(gated) >= 0, gated);
});

it('only the staging host, database and admin login are accepted', () => {
  assert.ok(parseTarget({ DATABASE_URL: `postgresql://primaadmin:pw@${HOST}:5432/appdb?sslmode=require` }).admin.ssl.rejectUnauthorized);
  for (const [u, code] of [[`postgresql://primaadmin:pw@localhost:5432/appdb`, 'TARGET_NOT_STAGING'], [`postgresql://primaadmin:pw@${HOST}:5432/other`, 'TARGET_NOT_STAGING'],
    [`postgresql://prima_api:pw@${HOST}:5432/appdb`, 'TARGET_LOGIN'], [`postgresql://primaadmin@${HOST}:5432/appdb`, 'TARGET_LOGIN'],
    [`postgresql://primaadmin:pw@${HOST}:5432/appdb?options=-c%20role%3Dx`, 'TARGET_OPTIONS'], ['', 'TARGET_REQUIRED']]) {
    assert.throws(() => parseTarget({ DATABASE_URL: u }), (e) => e.code === code, u);
  }
});

it('a module body keeps its own statements and loses only its outer transaction', () => {
  assert.equal(body('-- note\nBEGIN;\nSELECT 1;\nCOMMIT;\n').trim(), 'SELECT 1;');
  assert.equal(body('SELECT 1;'), 'SELECT 1;');
  assert.throws(() => body('SELECT 1;\nCOMMIT;\nSELECT 2;'), (e) => e.code === 'MODULE_TRANSACTION_SHAPE');
});

it('execute without the exact confirmation never connects', async () => {
  let made = 0;
  const r = await run(['execute', '--confirm', 'MIGRATE'], {}, { makeClient: () => { made++; } }, () => {});
  assert.equal(r.code, 'USE_EXECUTE_CONFIRM'); assert.equal(made, 0);
  for (const a of [['execute'], ['execute', 'MIGRATE'], ['execute', '--confirm'], ['execute', CONFIRM, 'extra'], ['run', CONFIRM]]) {
    assert.equal((await run(a, {}, { makeClient: () => { made++; } }, () => {})).code, 'USE_EXECUTE_CONFIRM', a.join(' '));
  }
  assert.equal(made, 0);
  assert.equal(CONFIRM, 'CATCH_UP_STAGING');
});

it('the Azure job command has no argument starting with "--", which the az CLI would take as its own option', () => {
  const sh = fs.readFileSync(path.join(ROOT, 'infra/staging-catch-up.sh'), 'utf8');
  const line = sh.split('\n').find((l) => l.includes('catch-up.cjs execute'));
  assert.ok(line, 'job args line');
  const jobArgs = line.trim().replace(/^--args\s+/, '').replace(/\s*\\$/, '').split(/\s+/);
  assert.deepEqual(jobArgs, ['/app/ops/staging-catch-up/catch-up.cjs', 'execute', CONFIRM]);
  assert.ok(jobArgs.every((a) => !a.startsWith('-')));
});
