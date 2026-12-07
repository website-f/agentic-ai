// Fix plan item 1 (Fauzan, 6 Dec 2026): main's branch protection requires the one check ci_passed, so it must wait for
// every other CI job. A job added to ci.yml without listing it under ci_passed would be skipped by the merge rule.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const ci = fs.readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
const jobsAt = ci.indexOf('\njobs:\n');
const jobs = [...ci.slice(jobsAt).matchAll(/^  ([A-Za-z0-9_-]+):\s*$/gm)].map((m) => m[1]);
const gate = ci.slice(ci.indexOf('\n  ci_passed:\n'));
const needs = [...gate.slice(gate.indexOf('needs:'), gate.indexOf('runs-on:')).matchAll(/^      - ([A-Za-z0-9_-]+)\s*$/gm)].map(
  (m) => m[1],
);

test('ci_passed waits for every other CI job, and always runs', () => {
  assert.ok(jobs.includes('ci_passed'));
  assert.deepEqual([...needs].sort(), jobs.filter((j) => j !== 'ci_passed').sort());
  assert.match(gate, /if: always\(\)/);
});
