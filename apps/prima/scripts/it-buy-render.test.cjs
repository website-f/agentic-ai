const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm'),
  ts = require('typescript');
const source = fs.readFileSync(path.resolve(__dirname, '../apps/web/src/views/ItPilot.tsx'), 'utf8');
function render(missing) {
  const exports = {},
    jsx = (type, props) => ({ type, props: props || {} });
  vm.runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText,
    {
      exports,
      require: (id) =>
        id === '../App'
          ? { useApp: () => ({ go() {} }) }
          : id === 'react'
            ? { useState: (v) => [v, () => {}] }
            : id === 'react/jsx-runtime'
              ? { jsx, jsxs: jsx }
              : id === '../ui'
                ? {
                    useAction: () => ({
                      busy: false,
                      error: null,
                      run() {
                        throw Error('Unexpected write');
                      },
                    }),
                    dateTimeLabel: (v) => v,
                    dateLabel: (v) => v,
                    Chip: 'Chip',
                    ErrorNotice: 'ErrorNotice',
                  }
                : id === './Proof'
                  ? { ProofPicker: 'ProofPicker' }
                  : id === '../money'
                    ? {
                        rm: (n) => `RM${Number(n).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                        rmOr: () => (n) => `RM${n}`,
                      }
                    : {},
    },
  );
  const quote = { supplier: 'Synthetic supplier', amount: 100, ref: 'Q', proof: [{ name: 'quote.pdf' }] };
  const online = [1].map((i) => ({
    source: 'Source ' + i,
    amount: 90,
    ref: 'https://source.example/item/' + i,
    at: '2026-11-01T00:00:00Z',
    proof: [{ name: 'evidence' + i + '.pdf' }],
  }));
  return exports.BuyFlow({
    row: {
      purchase: { id: 'p', status: 'quoting', quotes: [quote, quote, quote], online },
      buy: { quotesMissing: 0, onlineMissing: missing, lowestQuote: 100 },
      canBuy: true,
    },
    data: { buyRule: { quotesNeeded: 3, onlineChecksNeeded: 1, onlineTolerancePct: 5 } },
  });
}
function nodes(x) {
  if (!x || typeof x !== 'object') return [];
  if (Array.isArray(x)) return x.flatMap(nodes);
  return [x, ...nodes(x.props?.children)];
}
function text(x) {
  if (typeof x === 'string' || typeof x === 'number') return String(x);
  if (Array.isArray(x)) return x.map(text).join('');
  return x && typeof x === 'object' ? text(x.props?.children) : '';
}
test('raw duplicate records do not enable submission when server reports an online comparison missing', () => {
  const t = render(1);
  assert.match(text(t), /distinct online comparisons \(0 of 1 required\)/);
  assert.equal(
    nodes(t).some((n) => n.type === 'button' && text(n).includes('Send for COO')),
    false,
  );
});
test('three quotes and one server-validated comparison expose approval route and source dates', () => {
  const t = render(0);
  assert.equal(nodes(t).filter((n) => n.type === 'button' && text(n) === 'Send for COO then CEO approval').length, 1);
  assert.match(text(t), /https:\/\/source.example\/item\/1/);
  assert.match(text(t), /recorded 2026-11-01T00:00:00Z/);
});
