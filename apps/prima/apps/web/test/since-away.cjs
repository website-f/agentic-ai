// Since you were away on Home (staging, 16 Dec 2026): the server sends an empty body when it has no answer, which the
// client reads as {}. That must hide the line, not stop Home with "Cannot read properties of undefined (reading 'length')".
// Synthetic values only; no browser or data.
const fs = require('node:fs'),
  vm = require('node:vm'),
  assert = require('node:assert/strict'),
  path = require('node:path'),
  ts = require('typescript');
const src = fs.readFileSync(path.join(__dirname, '../src/SinceAway.tsx'), 'utf8');
const js = ts.transpileModule(src, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2020 },
}).outputText;
const out = {};
vm.runInNewContext(js, { exports: out, require: (id) => (id === 'react' ? { useState: (x) => [x, () => {}], useEffect: () => {} } : {}) });
const { sinceAwayResult } = out;

assert.equal(sinceAwayResult({}), null, 'empty body read as {}');
assert.equal(sinceAwayResult(null), null);
assert.equal(sinceAwayResult(undefined), null);
assert.equal(sinceAwayResult({ added: [] }), null, 'one list missing');
assert.equal(sinceAwayResult({ added: 'x', finished: [] }), null, 'not a list');
const good = { since: null, added: [{ title: 'A' }], finished: [] };
assert.equal(sinceAwayResult(good), good, 'a proper answer is kept as it is');
// A copy kept in the tab from before the check ("{}") is dropped the same way.
assert.equal(sinceAwayResult(JSON.parse('{}')), null);
console.log('since-away: 7 checks passed');
