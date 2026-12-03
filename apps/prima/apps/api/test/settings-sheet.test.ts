// One settings sheet (Agentic Office P174, 3 Dec 2026; go-live checklist W14). The sheet lists every setting the server
// code reads, and the start-up check refuses a differing switch when enforced. Synthetic values only.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { settingsCheck, settingsDiffs } from '../src/settings-check';
import { SETTINGS_SHEET } from '../src/settings-sheet';

const ROOT = join(__dirname, '..', '..', '..', '..');
const READS = /\benv\.([A-Z][A-Z0-9_]{2,})|env\[['"]([A-Z][A-Z0-9_]{2,})['"]\]/g;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [];
  });
}

/** A server that matches the office column exactly (secrets and IDs get a placeholder). */
function officeEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const r of SETTINGS_SHEET) if (r.office && r.office !== '<unset>') env[r.name] = r.office === '<set>' ? 'placeholder' : r.office;
  return env;
}

describe('settings sheet (W14)', () => {
  it('lists every setting the API, core and CMS code reads, once', () => {
    const names = new Set<string>();
    for (const dir of ['apps/api/src', 'packages/core/src', 'apps/cms/src'])
      for (const f of files(join(ROOT, dir))) for (const m of readFileSync(f, 'utf8').matchAll(READS)) names.add(m[1] ?? m[2]);
    const listed = new Set(SETTINGS_SHEET.map((r) => r.name));
    assert.equal(listed.size, SETTINGS_SHEET.length, 'a setting is listed twice');
    const missing = [...names].filter((n) => !listed.has(n)).sort();
    assert.deepEqual(missing, [], `add these to apps/api/src/settings-sheet.ts: ${missing.join(', ')}`);
  });

  it('never records a secret or ID value, only whether it is set', () => {
    for (const r of SETTINGS_SHEET)
      if (r.kind === 'secret' || r.kind === 'id')
        for (const v of [r.office, r.staging, r.production]) assert.ok(v === undefined || v === '<set>' || v === '<unset>', r.name);
  });

  it('a server matching the sheet passes; a changed switch stops it when enforced and is only logged in warn', () => {
    const env = { ...officeEnv(), SETTINGS_SHEET_STAGE: 'office', SETTINGS_SHEET_CHECK: 'enforce' };
    assert.deepEqual(settingsDiffs(env, 'office'), []);
    assert.equal(settingsCheck(env, () => {}).diffs.length, 0);
    const changed = { ...env, SQL_POSTING_ENABLED: 'true', DATABASE_URL: '' };
    assert.throws(() => settingsCheck(changed, () => {}), /DATABASE_URL \(secret\): sheet <set>, server <unset>; SQL_POSTING_ENABLED \(switch\): sheet <unset>, server true/);
    const logged: string[] = [];
    assert.equal(settingsCheck({ ...changed, SETTINGS_SHEET_CHECK: 'warn' }, (m) => logged.push(m)).diffs.length, 2);
    assert.match(logged[0], /2 difference/);
    // A plain setting that differs is logged, never refused.
    assert.equal(settingsCheck({ ...env, PRIMA_PDF_WORKERS: '9' }, () => {}).diffs[0].name, 'PRIMA_PDF_WORKERS');
  });

  it('a secret value never appears in the message', () => {
    const env = { ...officeEnv(), SETTINGS_SHEET_STAGE: 'office', SETTINGS_SHEET_CHECK: 'enforce', ALERTS_CLIENT_SECRET: 'very-secret-value' };
    assert.throws(() => settingsCheck(env, () => {}), (e: Error) => !e.message.includes('very-secret-value') && /ALERTS_CLIENT_SECRET \(secret\): sheet <unset>, server <set>/.test(e.message));
  });

  it('enforce needs a stage; off and the default without a stage check nothing', () => {
    assert.throws(() => settingsCheck({ SETTINGS_SHEET_CHECK: 'enforce' }), /needs SETTINGS_SHEET_STAGE/);
    assert.throws(() => settingsCheck({ SETTINGS_SHEET_CHECK: 'maybe' }), /enforce, warn or off/);
    assert.equal(settingsCheck({ SQL_POSTING_ENABLED: 'true' }).stage, null);
    assert.equal(settingsCheck({ SETTINGS_SHEET_CHECK: 'off', SETTINGS_SHEET_STAGE: 'office', SQL_POSTING_ENABLED: 'true' }).diffs.length, 0);
    // A column not recorded yet (staging) compares nothing.
    assert.deepEqual(settingsDiffs({ SQL_POSTING_ENABLED: 'true' }, 'staging'), []);
  });
});
