const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('fs'),
  path = require('path'),
  vm = require('vm'),
  ts = require('typescript');
const source = fs.readFileSync(path.resolve(__dirname, '../apps/web/src/views/ItPurchaseDecision.tsx'), 'utf8'),
  jsx = (type, props) => ({ type, props }),
  out = {};
vm.runInNewContext(
  ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText,
  { exports: out, require: () => ({ jsx, jsxs: jsx }) },
);
const nodes = (t) => (Array.isArray(t) ? t.flatMap(nodes) : t && typeof t === 'object' ? [t, ...nodes(t.props?.children)] : []);
for (const note of ['', '  ', 'a', 'ab', 'x'.repeat(301)])
  test('both decisions blocked for invalid reason ' + JSON.stringify(note), () => {
    const calls = [],
      buttons = nodes(out.ItPurchaseDecision({ note, onNote() {}, busy: false, onDecide: (...a) => calls.push(a) })).filter(
        (x) => x.type === 'button',
      );
    for (const b of buttons) {
      assert.equal(b.props.disabled, true);
      b.props.onClick();
    }
    assert.equal(calls.length, 0);
  });
test('valid reason permits both decisions and sends trimmed reason', () => {
  const calls = [],
    tree = out.ItPurchaseDecision({ note: ' Verified need ', onNote() {}, busy: false, onDecide: (...a) => calls.push(a) });
  for (const b of nodes(tree).filter((x) => x.type === 'button')) {
    assert.equal(b.props.disabled, false);
    b.props.onClick();
  }
  assert.deepEqual(calls, [
    ['approve', 'Verified need'],
    ['reject', 'Verified need'],
  ]);
  const input = nodes(tree).find((x) => x.type === 'input');
  assert.equal(input.props.maxLength, 300);
  assert.match(input.props['aria-label'], /Approval or rejection reason/);
});
test('busy action blocks repeated decisions even with valid reason', () => {
  let n = 0;
  for (const b of nodes(
    out.ItPurchaseDecision({
      note: 'Verified',
      onNote() {},
      busy: true,
      onDecide() {
        n++;
      },
    }),
  ).filter((x) => x.type === 'button')) {
    assert.equal(b.props.disabled, true);
    b.props.onClick();
  }
  assert.equal(n, 0);
});
