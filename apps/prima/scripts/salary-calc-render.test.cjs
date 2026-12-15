const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm'),
  ts = require('typescript');
const core = require('../packages/core/dist/index.js');
function fixture() {
  let cursor = 0,
    state = [],
    effect,
    cleanup,
    resolve,
    reject,
    reads = 0;
  const promise = new Promise((a, b) => {
      resolve = a;
      reject = b;
    }),
    jsx = (type, props) => ({ type, props: props || {} });
  const exports = {};
  vm.runInNewContext(
    ts.transpileModule(fs.readFileSync(path.join(__dirname, '../apps/web/src/views/SalaryCalc.tsx'), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText,
    {
      exports,
      require: (id) => {
        if (id === 'react')
          return {
            useState: (v) => {
              const i = cursor++;
              if (!(i in state)) state[i] = v;
              return [state[i], (v) => (state[i] = v)];
            },
            useEffect: (f) => {
              effect ??= f;
            },
          };
        if (id === 'react/jsx-runtime') return { jsx, jsxs: jsx };
        if (id === '@prima/core') return core;
        if (id === '../api')
          return {
            api: {
              salaryCalcData: () => {
                reads++;
                return promise;
              },
            },
          };
        throw Error(id);
      },
    },
  );
  return {
    render() {
      cursor = 0;
      const tree = exports.SalaryCalcView();
      if (effect && !cleanup) cleanup = effect();
      return tree;
    },
    resolve,
    reject,
    unmount: () => cleanup(),
    get reads() {
      return reads;
    },
  };
}
const text = (x) =>
  Array.isArray(x)
    ? x.map(text).join(' ')
    : x == null || typeof x === 'boolean'
      ? ''
      : typeof x === 'object'
        ? text(x.props?.children)
        : String(x);
const tick = () => new Promise((r) => setImmediate(r));
test('salary calculator warns while current settings are pending', () => {
  const f = fixture();
  assert.match(text(f.render()), /Checking current pay settings.*estimates using default settings/);
  assert.equal(f.reads, 1);
});
test('failed current settings remain explicitly estimate-only, never authoritative', async () => {
  const f = fixture();
  f.render();
  f.reject(Error('unavailable'));
  await tick();
  const t = text(f.render());
  assert.match(t, /Current pay settings are unavailable/);
  assert.match(t, /not the approved current pay law or site formula/);
  assert.match(t, /Do not use this estimate to approve or pay wages/);
  assert.equal(f.reads, 1);
});
test('successful scoped settings clear fallback warning while retaining not-a-payslip disclosure', async () => {
  const f = fixture();
  f.render();
  f.resolve({ law: core.DEFAULT_PAY_LAW, formulas: [] });
  await tick();
  const t = text(f.render());
  assert.doesNotMatch(t, /settings are unavailable|Checking current pay settings/);
  assert.match(t, /Not a payslip/);
});
test('late failure after unmount cannot replace current component state', async () => {
  const f = fixture();
  f.render();
  f.unmount();
  f.reject(Error('late'));
  await tick();
  assert.doesNotMatch(text(f.render()), /Current pay settings are unavailable/);
});
