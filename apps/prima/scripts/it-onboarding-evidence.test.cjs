const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('fs'),
  path = require('path'),
  vm = require('vm'),
  ts = require('typescript');
const source = fs.readFileSync(path.resolve(__dirname, '../apps/web/src/views/ItOnboardingStep.tsx'), 'utf8');
function fixture(step = { key: 'closure', label: 'Record external closure', doneAt: null, by: null }) {
  let state = [],
    cursor = 0,
    calls = [];
  const jsx = (type, props) => ({ type, props }),
    exports = {};
  vm.runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText,
    {
      exports,
      require: (id) =>
        id === 'react'
          ? {
              useState: (init) => {
                const i = cursor++;
                if (!(i in state)) state[i] = typeof init === 'function' ? init() : init;
                return [state[i], (v) => (state[i] = v)];
              },
            }
          : { jsx, jsxs: jsx },
    },
  );
  return {
    calls,
    render: (over = {}) => {
      cursor = 0;
      return exports.ItOnboardingStep({ step, canTick: true, busy: false, onSave: (...args) => calls.push(args), ...over });
    },
  };
}
const nodes = (t) => (Array.isArray(t) ? t.flatMap(nodes) : t && typeof t === 'object' ? [t, ...nodes(t.props?.children)] : []);
const text = (t) => (Array.isArray(t) ? t.map(text).join(' ') : t && typeof t === 'object' ? text(t.props?.children) : (t ?? ''));
const put = (t, v) =>
  nodes(t)
    .find((n) => n.type === 'input')
    .props.onChange({ target: { value: v } });
const submit = (t) =>
  nodes(t)
    .find((n) => n.type === 'form')
    .props.onSubmit({ preventDefault() {} });
test('record requires trimmed evidence and sends exact admitted step version', () => {
  const f = fixture();
  let t = f.render();
  put(t, '  ');
  t = f.render();
  submit(t);
  assert.equal(f.calls.length, 0);
  put(t, ' Synthetic receipt ');
  t = f.render();
  submit(t);
  assert.deepEqual(f.calls[0], [true, 'Synthetic receipt', 0]);
});
test('legacy completion is visibly missing evidence, never independently checked', () => {
  const t = fixture({ key: 'a', label: 'Return device', doneAt: '2026-11-01', by: 'Synthetic staff' }).render();
  assert.match(text(t), /Missing legacy evidence/);
  assert.match(text(t), /not independently checked/);
  assert.match(text(t), /Reopening reason/);
});
test('reopen requires reason and submits current recorded version without erasing it client-side', () => {
  const f = fixture({ key: 'a', label: 'Return', doneAt: '2026-11-01', by: 'Synthetic', evidenceRef: 'Old receipt', version: 3 });
  let t = f.render();
  put(t, 'Review receipt again');
  t = f.render();
  submit(t);
  assert.deepEqual(f.calls[0], [false, 'Review receipt again', 3]);
  assert.match(text(t), /Old receipt/);
});
test('old draft cannot silently adopt fresh step version', () => {
  const s = { key: 'a', label: 'Return', doneAt: null, by: null, version: 0 },
    f = fixture(s);
  let t = f.render();
  put(t, 'Old draft receipt');
  t = f.render({ step: { ...s, version: 1, doneAt: '2026-11-01' } });
  submit(t);
  assert.equal(f.calls.length, 0);
  assert.match(text(t), /step changed/);
});
test('observer has no recording controls and busy operation cannot repeat', () => {
  const f = fixture();
  assert.equal(nodes(f.render({ canTick: false })).filter((n) => n.type === 'form').length, 0);
  let t = f.render();
  put(t, 'Receipt');
  t = f.render({ busy: true });
  submit(t);
  assert.equal(f.calls.length, 0);
});

test('explicit review-current clears old draft and admits new version; refresh alone never rebases', () => {
  const s = { key: 'a', label: 'Return', doneAt: null, by: null, version: 0 },
    f = fixture(s);
  let t = f.render();
  put(t, 'Old evidence');
  const changed = { ...s, version: 1, doneAt: '2026-11-01', evidenceRef: 'Saved receipt' };
  t = f.render({ step: changed });
  submit(t);
  assert.equal(f.calls.length, 0);
  nodes(t)
    .find((n) => n.type === 'button' && text(n) === 'Discard draft and review current step')
    .props.onClick();
  t = f.render({ step: changed });
  assert.equal(nodes(t).find((n) => n.type === 'input').props.value, '');
  put(t, 'Review fresh receipt');
  t = f.render({ step: changed });
  submit(t);
  assert.deepEqual(f.calls[0], [false, 'Review fresh receipt', 1]);
});
