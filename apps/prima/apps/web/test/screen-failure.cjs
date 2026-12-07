// Screen failure wording (apps/web/src/screen-failure.ts, retest of 6 Dec 2026), evaluated from the exact TS and the
// plain refusal wording beside it. Synthetic errors only.
const fs = require('node:fs'),
  vm = require('node:vm'),
  assert = require('node:assert/strict'),
  path = require('node:path'),
  ts = require('typescript');
const load = (f) => {
  const out = {};
  vm.runInNewContext(
    ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src', f), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } })
      .outputText,
    { exports: out, Error, TypeError, String },
  );
  return out;
};
const sf = load('screen-failure.ts');
// A screen file that could not be fetched is the signal; anything else is a fault in Prima.
assert.equal(
  sf.screenFailureKind(new TypeError('Failed to fetch dynamically imported module: https://x/assets/Reports-abc.js')),
  'network',
);
assert.equal(sf.screenFailureKind(new Error('Loading chunk 12 failed.')), 'network');
assert.equal(sf.screenFailureKind(new TypeError("Cannot read properties of undefined (reading 'map')")), 'fault');
// The report carries the first line only, with long numbers taken out.
assert.equal(sf.screenFailureLine(new Error('IC 900101145678 missing\n    at Screen (x.js:1:1)')), 'Error: IC # missing');
assert.ok(sf.screenFailureLine(new Error('x'.repeat(900))).length <= 300);
console.log('screen-failure: ok');
