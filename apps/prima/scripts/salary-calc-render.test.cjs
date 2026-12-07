const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm'),
  ts = require('typescript');
const core = require('../packages/core/dist/index.js');
const load = (file, req) => {
  const exports = {};
  vm.runInNewContext(
    ts.transpileModule(fs.readFileSync(path.join(__dirname, '../apps/web/src/views', file), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText,
    { exports, require: req },
  );
  return exports;
};
const model = load('salary-calc-model.ts', (id) => {
  if (id === '@prima/core') return core;
  throw Error(id);
});
// P97: the screen also uses the kit's Select, the translator, the print helper and its own stylesheet; stand-ins here.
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
      Date,
      document: { getElementById: () => null },
      require: (id) => {
        if (id === 'react')
          return {
            useState: (v) => {
              const i = cursor++;
              if (!(i in state)) state[i] = typeof v === 'function' ? v() : v;
              return [state[i], (v) => (state[i] = typeof v === 'function' ? v(state[i]) : v)];
            },
            useEffect: (f) => {
              effect ??= f;
            },
          };
        if (id === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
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
        if (id === './salary-calc-model') return model;
        if (id === '../SearchSelect') return { Select: (p) => ({ type: 'select', props: p }) };
        if (id === '../native') return { printHtml: () => Promise.resolve() };
        if (id === '../i18n') return { tr: (s) => s, useLang: () => ({ lang: 'en' }) };
        if (id.endsWith('.css')) return {};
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
        ? typeof x.type === 'function'
          ? text(x.type(x.props))
          : text(x.props?.children)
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
  assert.match(t, /Try again/);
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

// P97: the redesign shows the same gross pay as before for the same inputs. `before` is the pre-P97 screen's sum, copied
// verbatim from SalaryCalc.tsx at 49706fc: amounts with the typed basic when above 0, each day field Math.max(0, Number(x) || 0).
function before(formula, basic, v, law) {
  const amounts = { ...formula, basicMonthly: Number(basic) > 0 ? Number(basic) : formula.basicMonthly };
  const n = (k) => Math.max(0, Number(v[k]) || 0);
  return core.guardSalaryCalc(
    amounts,
    {
      daysWorked: n('daysWorked'),
      trainingDays: n('trainingDays'),
      annualLeaveDays: n('annualLeaveDays'),
      mcDays: n('mcDays'),
      holidaysOff: n('holidaysOff'),
      restDaysWorked: n('restDaysWorked'),
      publicHolidaysWorked: n('publicHolidaysWorked'),
    },
    law,
  );
}
const D = (o) => ({ ...model.START_DAYS, ...o });
const allowance = { ...core.standardGuardAmounts(2), basicMonthly: 2100, fixedAllowances: [{ label: 'Site allowance', amount: 150 }] };
const cases = [
  ['standard, full month', core.standardGuardAmounts(2), '1700', D({}), core.DEFAULT_PAY_LAW],
  ['2.5 h rest, short month', core.standardGuardAmounts(2.5), '1700', D({ daysWorked: '22' }), core.DEFAULT_PAY_LAW],
  [
    '3 h rest, leave and MC',
    core.standardGuardAmounts(3),
    '1850',
    D({ daysWorked: '20', annualLeaveDays: '3', mcDays: '2', trainingDays: '1' }),
    core.DEFAULT_PAY_LAW,
  ],
  [
    'rest days and holidays worked',
    core.standardGuardAmounts(2),
    '1700',
    D({ daysWorked: '25', holidaysOff: '0', restDaysWorked: '4', publicHolidaysWorked: '1' }),
    core.DEFAULT_PAY_LAW,
  ],
  ['ACT formula with an allowance', allowance, '', D({ daysWorked: '24', holidaysOff: '2' }), core.DEFAULT_PAY_LAW],
  [
    'odd typing counts as before',
    core.standardGuardAmounts(2),
    '-5',
    D({ daysWorked: 'abc', mcDays: '-2', restDaysWorked: '1.5' }),
    core.DEFAULT_PAY_LAW,
  ],
  [
    'CEO day divisor 30',
    core.standardGuardAmounts(2),
    '1700',
    D({ daysWorked: '26', restDaysWorked: '2' }),
    { ...core.DEFAULT_PAY_LAW, ordinaryRateDivisor: 30 },
  ],
  ['days past the month', core.standardGuardAmounts(2), '1700', D({ daysWorked: '28', annualLeaveDays: '1' }), core.DEFAULT_PAY_LAW],
];
for (const [name, formula, basic, days, law] of cases)
  test(`same gross as before P97: ${name}`, () => {
    const a = before(formula, basic, days, law),
      b = model.salaryCalcModel(formula, basic, days, law, model.START_ABOUT, '2026-11').calc;
    assert.deepEqual(b, a);
  });
test('the basic typed with commas or RM counts the same as the plain number', () => {
  const f = core.standardGuardAmounts(2);
  for (const s of ['1,850.00', 'RM 1,850', 'rm1850', ' 1850 '])
    assert.deepEqual(
      model.salaryCalcModel(f, s, D({}), core.DEFAULT_PAY_LAW, model.START_ABOUT, '2026-11').calc,
      before(f, '1850', D({}), core.DEFAULT_PAY_LAW),
    );
});
test('amounts read as RM 1,234.50 with the minus before RM', () => {
  assert.equal(model.rm(2550), 'RM 2,550.00');
  assert.equal(model.rm(-261.54), '-RM 261.54');
  assert.equal(model.rm(1234.5), 'RM 1,234.50');
});
test('inline problems name what to fix; good values have none', () => {
  assert.equal(model.basicProblem('1,700.00'), null);
  assert.match(model.basicProblem(''), /Enter the basic pay/);
  assert.match(model.basicProblem('abc'), /amount in ringgit/);
  assert.match(model.basicProblem('0'), /above RM 0/);
  assert.equal(model.dayProblem('26'), null);
  assert.equal(model.dayProblem(''), null);
  assert.match(model.dayProblem('x'), /number of days/);
  assert.match(model.dayProblem('-1'), /below 0/);
  assert.match(model.dayProblem('32'), /More than 31/);
  assert.match(model.dayProblem('1.5'), /whole days/);
});
test('the screen makes the same single read of current settings and nothing else', async () => {
  const f = fixture();
  f.render();
  f.resolve({
    month: '2026-11',
    law: core.DEFAULT_PAY_LAW,
    formulas: [{ id: 'pf1', code: 'ACT-1', name: 'Site A', effectiveFrom: '2026-11', amounts: allowance }],
  });
  await tick();
  const t = text(f.render());
  f.render();
  assert.equal(f.reads, 1);
  assert.match(t, /Earnings.*Deductions.*Employer pays on top/);
  assert.match(t, /Net pay/);
});
