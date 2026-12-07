import assert from 'node:assert/strict';
import { it } from 'node:test';
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname } from 'node:path';
import { releaseArtifact, releaseRoot, MODULE_SPECS, OPTIONAL_MODULE_SPECS, selectedModuleSql } from '../src/release-artifact';
import { moduleBody } from '../src/module-install';
// Agentic Office: upstream's 32 plus the office's QR item register part two (item_register_v2).
it('complete artifact pins base and all 33 modules (A3 + H2 speak-up wall + the office item register part two)', () => {
  const a = releaseArtifact();
  assert.equal(a.manifest.modules.length, 33);
  assert.equal(OPTIONAL_MODULE_SPECS.length, 0);
  const seen = new Set<string>();
  for (const m of a.manifest.modules) {
    for (const r of m.requires) assert.ok(seen.has(r), `${m.id} installs before ${r}`);
    seen.add(m.id);
  }
  assert.deepEqual(
    a.manifest.modules.map((x) => x.id),
    MODULE_SPECS.map((x) => x.id),
  );
  assert.match(a.sha256, /^[a-f0-9]{64}$/);
});
it('missing or changed SQL fails closed, not just base hash', () => {
  const d = mkdtempSync(resolve(tmpdir(), 'prima-artifact-'));
  try {
    for (const p of ['db/release-manifest.json', 'db/migrations/001_init.sql', ...MODULE_SPECS.map((x) => x.path)]) {
      mkdirSync(dirname(resolve(d, p)), { recursive: true });
      copyFileSync(resolve(releaseRoot(), p), resolve(d, p));
    }
    assert.ok(releaseArtifact(d));
    writeFileSync(resolve(d, MODULE_SPECS[3].path), 'changed');
    assert.throws(() => releaseArtifact(d), /does not match/);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
it('only pinned outer transaction is removed, inner guarded blocks stay intact', () => {
  assert.equal(moduleBody('-- reviewed\nBEGIN;\nDO $$ BEGIN PERFORM 1; END $$;\nCOMMIT;'), '\nDO $$ BEGIN PERFORM 1; END $$;\n');
  assert.throws(() => moduleBody('CREATE TABLE danger(id text)'), /transactional/);
});

it('an id that is not on the release list is never installable', () => {
  assert.throws(() => selectedModuleSql('not_a_module' as never), /Unknown release module/);
});
