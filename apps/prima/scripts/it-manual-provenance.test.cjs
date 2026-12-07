const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm'),
  ts = require('typescript');
const source = fs.readFileSync(path.resolve(__dirname, '../apps/web/src/views/It.tsx'), 'utf8');
function fixture(mode = 'server') {
  const exports = {},
    jsx = (type, props) => ({ type, props: props || {} });
  const code = ts.transpileModule(source + '\nexport {assetProvenance as TestAssetProvenance};', {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(code, {
    exports,
    require: (id) => {
      if (id === 'react') return { useState: (v) => [v, () => {}] };
      if (id === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
      if (id === '../api') return { api: { mode } };
      if (id === '../ui')
        return {
          useAction: () => ({
            busy: false,
            error: null,
            run: () => {
              throw Error('Unexpected write');
            },
          }),
          Chip: 'Chip',
          Kpi: 'Kpi',
          ErrorNotice: 'ErrorNotice',
        };
      return {};
    },
  });
  return exports;
}
function nodes(x) {
  if (!x || typeof x !== 'object') return [];
  if (Array.isArray(x)) return x.flatMap(nodes);
  return [x, ...nodes(x.props?.children)];
}
function text(x) {
  if (typeof x === 'string') return x;
  if (Array.isArray(x)) return x.map(text).join('');
  return x && typeof x === 'object' ? text(x.props?.children) : '';
}
const rental = {
  billingMode: 'setup_required',
  canBill: false,
  rows: [
    {
      companyId: 'c1',
      companyName: 'Synthetic Company',
      devices: 2,
      total: null,
      lines: [{ kind: 'LAPTOP', count: 2, rate: null, amount: null }],
    },
  ],
  unpaid: null,
  bills: [],
  period: '2026-11',
  owner: 'Recorded owner',
  notBilled: 0,
  billLate: false,
};
test('legacy demo rental/payment UI is replaced by capability-bound operational billing', () => {
  assert.match(source, /current === 'rental'.*ItOperations mode="billing"/);
  assert.doesNotMatch(source, /function Rental|rentPaid|rentBill|demo_simulation/);
});
test('manual existing-stock records do not assert rented ownership or financial provenance', () => {
  const f = fixture();
  const label = f.TestAssetProvenance({
    ownerName: 'unlinked',
    asset: { manual: { kind: 'asset', companyId: null, unitLabel: 'Unverified unit' } },
  });
  assert.match(label, /Existing-stock record.*Unverified unit.*registration alone does not establish rental charges/);
  assert.doesNotMatch(label, /Rented to|owned by Merdeka/);
});
