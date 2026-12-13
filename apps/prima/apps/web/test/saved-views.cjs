// Saved list views (apps/web/src/saved-views.ts), evaluated from the exact TS. Synthetic values only.
const fs = require('node:fs'),
  vm = require('node:vm'),
  assert = require('node:assert/strict'),
  path = require('node:path'),
  ts = require('typescript');
const source = fs.readFileSync(path.join(__dirname, '../src/saved-views.ts'), 'utf8');
const out = {};
vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, {
  exports: out,
  Object,
  Array,
});
const defaults = { status: 'active', waiting: false, q: '' };

// 1. Only known filter keys of the same kind are kept; records or other keys never get in.
assert.equal(
  JSON.stringify(out.cleanValue({ status: 'all', waiting: 'yes', q: 'Klang', rows: [{ id: 'x' }] }, defaults)),
  JSON.stringify({ status: 'all', waiting: false, q: 'Klang' }),
);
assert.equal(out.cleanValue('nope', defaults), null);

// 2. A stored list is read safely: broken entries skipped, names unique, at most 10.
const raw = [{ name: '  Open   cases ', value: { status: 'active' } }, { name: 'open cases', value: {} }, null, { name: '', value: {} }, 5];
const list = out.cleanViews(raw, defaults);
assert.equal(list.length, 1);
assert.equal(list[0].name, 'Open cases');
assert.equal(out.cleanViews('{}', defaults).length, 0);

// 3. Saving the same name replaces it; the cap drops the oldest.
let l = [];
for (let i = 0; i < 12; i++) l = out.addView(l, `View ${i}`, { status: 'all' }, defaults);
assert.equal(l.length, out.SAVED_VIEW_MAX);
assert.equal(l[0].name, 'View 2');
l = out.addView(l, 'view 5', { status: 'active', q: 'KL' }, defaults);
assert.equal(l.filter((v) => v.name.toLowerCase() === 'view 5').length, 1);
assert.equal(l[l.length - 1].value.q, 'KL');
assert.equal(out.addView(l, '   ', { status: 'all' }, defaults), l);
assert.equal(out.removeView(l, 'VIEW 5').length, l.length - 1);

// 4. A view is "in use" only while the screen's filters match it.
assert.ok(out.sameView({ status: 'all', waiting: false, q: '' }, { status: 'all' }, defaults));
assert.ok(!out.sameView({ status: 'all', waiting: true, q: '' }, { status: 'all' }, defaults));
assert.equal(out.viewKey('u-1', 'cases'), 'prima.views.u-1.cases');
console.log('saved-views: ok');
