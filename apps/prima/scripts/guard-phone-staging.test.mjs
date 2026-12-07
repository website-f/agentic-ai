// Guard phone trial on staging, and switching it off again (review, 30 Nov 2026): the trial adds the Prima Guard test
// app's origins to WEB_ORIGIN, which the old staging check refused, and switching guard phones off left them behind
// instead of the website-only setting. Offline only: az and curl are inert fakes that keep the API's settings in a
// temporary file. No Azure, no network, no real secret.
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('..', import.meta.url));
const script = join(root, 'infra/guard-phone-staging-on.sh');
const origins = join(root, 'infra/guard-phone-origins.sh');
const check = readFileSync(join(root, 'infra/check-staging.sh'), 'utf8');
const temporary = mkdtempSync(join(tmpdir(), 'prima-guard-phone-'));
after(() => rmSync(temporary, { recursive: true, force: true }));

const WEB = 'https://web-prima-staging.example.net';
const STATE = join(temporary, 'state.json');
const CALLS = join(temporary, 'calls.log');

// A fake az: answers only the calls the script makes, from and into state.json.
writeFileSync(
  join(temporary, 'az'),
  `#!/usr/bin/env node
const fs = require('fs');
const st = JSON.parse(fs.readFileSync(${JSON.stringify(STATE)}, 'utf8'));
const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(CALLS)}, a.join(' ') + '\\n');
const opt = (k) => { const i = a.indexOf(k); return i < 0 ? undefined : a[i + 1]; };
const many = (k) => { const i = a.indexOf(k); if (i < 0) return []; const out = []; for (let j = i + 1; j < a.length && !a[j].startsWith('-'); j++) out.push(a[j]); return out; };
const save = () => fs.writeFileSync(${JSON.stringify(STATE)}, JSON.stringify(st));
const w = a.slice(0, 3).join(' ');
if (a[0] === 'account' || a[0] === 'extension') process.exit(0);
if (w.startsWith('containerapp show')) {
  const q = opt('--query');
  if (q === 'properties.configuration.ingress.fqdn') console.log('ca-prima-api-staging.example.net');
  else if (q.endsWith('.image')) console.log('acrprima.example/api:test');
  else console.log(JSON.stringify(st.env));
  process.exit(0);
}
if (w === 'containerapp secret list') { for (const s of st.secrets) console.log(s); process.exit(0); }
if (w === 'containerapp secret set') { st.secretRef = opt('--secrets'); const n = opt('--secrets').split('=')[0]; if (!st.secrets.includes(n)) st.secrets.push(n); save(); process.exit(0); }
if (w === 'containerapp secret remove') {
  const n = opt('--secret-names');
  if (st.env.some((e) => e.secretRef === n)) { console.error('secret still in use'); process.exit(1); }
  st.secrets = st.secrets.filter((s) => s !== n); save(); process.exit(0);
}
if (w === 'containerapp update -n') {
  for (const k of many('--remove-env-vars')) st.env = st.env.filter((e) => e.name !== k);
  for (const kv of many('--set-env-vars')) {
    const i = kv.indexOf('='); const name = kv.slice(0, i); const v = kv.slice(i + 1);
    const e = v.startsWith('secretref:') ? { name, secretRef: v.slice(10) } : { name, value: v };
    const at = st.env.findIndex((x) => x.name === name);
    if (at < 0) st.env.push(e); else st.env[at] = e;
  }
  save(); process.exit(0);
}
if (w === 'identity show -n') { console.log(opt('--query') === 'id' ? '/subscriptions/x/resourceGroups/rg/providers/Microsoft.ManagedIdentity/userAssignedIdentities/id-prima-staging-app' : '00000000-0000-4000-8000-000000000001'); process.exit(0); }
if (w === 'keyvault show -n') { console.log('/subscriptions/x/resourceGroups/rg/providers/Microsoft.KeyVault/vaults/kv'); process.exit(0); }
if (w === 'role assignment list') { console.log(st.readGranted === false ? '0' : '1'); process.exit(0); }
if (w === 'keyvault secret show') { if (!st.kv) process.exit(3); console.log('https://kv.example/secrets/guard-phone-secret/' + 'a'.repeat(32)); process.exit(0); }
if (w === 'keyvault secret set') { st.kv = true; save(); process.exit(0); }
console.error('unexpected az call: ' + a.join(' ')); process.exit(9);
`,
);
// A fake curl: the API reports guard phones on only while GUARD_PHONE=on is set.
writeFileSync(
  join(temporary, 'curl'),
  `#!/usr/bin/env node
const st = JSON.parse(require('fs').readFileSync(${JSON.stringify(STATE)}, 'utf8'));
const url = process.argv[process.argv.length - 1];
if (url.endsWith('/api/auth/config')) console.log(JSON.stringify({ guardPhone: st.env.some((e) => e.name === 'GUARD_PHONE' && e.value === 'on') }));
else console.log('{"ok":true}');
`,
);
chmodSync(join(temporary, 'az'), 0o755);
chmodSync(join(temporary, 'curl'), 0o755);

const WEB_ONLY_ENV = [
  { name: 'NODE_ENV', value: 'production' },
  { name: 'DATABASE_URL', secretRef: 'database-url' },
  { name: 'WEB_ORIGIN', value: WEB },
];
function reset() {
  writeFileSync(STATE, JSON.stringify({ env: WEB_ONLY_ENV, secrets: ['database-url'], kv: false }));
  writeFileSync(CALLS, '');
}
const state = () => JSON.parse(readFileSync(STATE, 'utf8'));
const env = (name) => {
  const e = state().env.find((x) => x.name === name);
  return e ? (e.value ?? `secretref:${e.secretRef}`) : '';
};
function run(...args) {
  const r = spawnSync('bash', [script, ...args], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${temporary}:${process.env.PATH}`, GUARD_PHONE_WAIT_SECONDS: '0' },
  });
  return { code: r.status, out: r.stdout + r.stderr };
}
/** The same decision infra/check-staging.sh makes on the API's WEB_ORIGIN. */
function originState() {
  const r = spawnSync(
    'bash',
    ['-c', `. "${origins}"; guard_origin_state "$1" "$2" "$3"`, 'x', WEB, env('WEB_ORIGIN'), env('GUARD_PHONE')],
    { encoding: 'utf8' },
  );
  return r.stdout.trim();
}

describe('guard phone trial on staging, and switching it off', () => {
  it('a dry run changes nothing, on or off', () => {
    reset();
    const on = run();
    assert.equal(on.code, 0, on.out);
    assert.match(on.out, /Nothing changed/);
    const off = run('--off');
    assert.equal(off.code, 0, off.out);
    assert.deepEqual(state().env, WEB_ONLY_ENV);
    assert.doesNotMatch(readFileSync(CALLS, 'utf8'), /update|secret set|secret remove/);
  });

  it('trial on: guard phones on, the app origins after the website, and the staging check accepts it', () => {
    reset();
    assert.equal(originState(), 'web-only');
    const r = run('--apply');
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /Guard phones are ON/);
    assert.equal(env('GUARD_PHONE'), 'on');
    assert.equal(env('GUARD_PHONE_SECRET'), 'secretref:guard-phone-secret');
    assert.equal(env('WEB_ORIGIN'), `${WEB},https://localhost,capacitor://localhost`);
    assert.equal(originState(), 'trial');
    assert.doesNotMatch(r.out, /[A-Za-z0-9]{48}/, 'the secret value is never printed');
    // Running it again adds nothing twice.
    assert.equal(run('--apply').code, 0);
    assert.equal(env('WEB_ORIGIN'), `${WEB},https://localhost,capacitor://localhost`);
  });

  it('the container secret reads Key Vault as the API identity, never a system identity (30 Nov 2026)', () => {
    reset();
    assert.equal(run('--apply').code, 0);
    assert.match(state().secretRef, /,identityref:\/subscriptions\/.*\/userAssignedIdentities\/id-prima-staging-app$/);
    assert.doesNotMatch(state().secretRef, /identityref:system/);
  });

  it('without the read right on that one secret, apply stops and leaves the API unchanged', () => {
    reset();
    const st = state();
    st.readGranted = false;
    writeFileSync(STATE, JSON.stringify(st));
    const r = run('--apply');
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /may not read guard-phone-secret yet/);
    assert.match(r.out, /az role assignment create .*Key Vault Secrets User.*\/secrets\/guard-phone-secret/);
    assert.deepEqual(state().env, WEB_ONLY_ENV);
    assert.doesNotMatch(readFileSync(CALLS, 'utf8'), /containerapp update|containerapp secret set|role assignment create/);
  });

  it('rollback: switching off puts back exactly the website-only settings, and the staging check passes', () => {
    reset();
    assert.equal(run('--apply').code, 0);
    const r = run('--off', '--apply');
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /Guard phones are OFF on staging and WEB_ORIGIN is https:\/\/web-prima-staging/);
    assert.deepEqual(state().env, WEB_ONLY_ENV);
    assert.deepEqual(state().secrets, ['database-url']);
    assert.equal(state().kv, true, 'the Key Vault secret is kept for a later trial');
    assert.equal(originState(), 'web-only');
    // Trial on again after a rollback reuses the Key Vault secret and works the same.
    assert.equal(run('--apply').code, 0);
    assert.equal(originState(), 'trial');
  });

  it('rollback keeps any other origin that was there before the trial', () => {
    reset();
    const st = state();
    st.env = st.env.map((e) => (e.name === 'WEB_ORIGIN' ? { ...e, value: `${WEB},https://other.example.net` } : e));
    writeFileSync(STATE, JSON.stringify(st));
    assert.equal(run('--apply').code, 0);
    assert.equal(env('WEB_ORIGIN'), `${WEB},https://other.example.net,https://localhost,capacitor://localhost`);
    assert.equal(run('--off', '--apply').code, 0);
    assert.equal(env('WEB_ORIGIN'), `${WEB},https://other.example.net`);
  });

  it('the staging check refuses app origins left behind with guard phones off (the old switch-off)', () => {
    reset();
    assert.equal(run('--apply').code, 0);
    // The old way of switching off: GUARD_PHONE=off only.
    const st = state();
    st.env = st.env.map((e) => (e.name === 'GUARD_PHONE' ? { ...e, value: 'off' } : e));
    writeFileSync(STATE, JSON.stringify(st));
    assert.equal(originState(), 'leftover');
    // Anything other than the website followed by the app origins is still wrong.
    const bad = (value, phone = 'on') =>
      spawnSync('bash', ['-c', `. "${origins}"; guard_origin_state "$1" "$2" "$3"`, 'x', WEB, value, phone], {
        encoding: 'utf8',
      }).stdout.trim();
    assert.equal(bad(`https://localhost,${WEB}`), 'wrong');
    assert.equal(bad(`${WEB},https://evil.example.net`), 'wrong');
    assert.equal(bad(`${WEB},https://localhost,https://evil.example.net`), 'wrong');
    assert.equal(bad('https://localhost'), 'wrong');
  });

  it('infra/check-staging.sh uses the shared rule and names the switch-off command', () => {
    assert.match(check, /guard-phone-origins\.sh/);
    assert.match(check, /guard_origin_state "\$WEB_ORIGIN"/);
    assert.match(check, /leftover\) no .*--off --apply/);
    assert.match(check, /trial\)[\s\S]*GUARD_PHONE_SECRET/);
  });
});
