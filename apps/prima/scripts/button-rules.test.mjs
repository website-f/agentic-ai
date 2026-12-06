// Button research (Fauzan, 5 Dec 2026): which buttons ask once before acting, and the folded zero tiles.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const read = (p) => fs.readFileSync(new URL('../apps/web/src/' + p, import.meta.url), 'utf8');
const js = ts.transpileModule(read('button-rules.ts'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText;
const { kindOf } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));

test('steps that cannot be undone ask once; plain closing never does', () => {
  for (const s of ['End access', 'Terminate contract', 'Revoke', 'Withdraw', 'Cancel leave', 'Delete', 'Void invoice', 'Sign Ali out', 'Tamatkan akses', 'Batalkan permohonan', 'Tarik balik'])
    assert.equal(kindOf(s), 'final', s);
  for (const s of ['Cancel', 'Batal', 'Close', 'Tutup', 'Back', 'Sign out', 'Approve', 'Send back', 'Save', 'Endorse', 'Pay formulas', 'Payroll'])
    assert.equal(kindOf(s), null, s);
});

test('money buttons get the review sheet', () => {
  for (const s of ['Pay', 'Bayar', 'Pay now', 'Pay RM 1,200.00', 'Release payment', 'Send to bank', 'Hantar ke bank']) assert.equal(kindOf(s), 'money', s);
});

test('zero tiles fold into one All clear line; warnings and UNKNOWN never fold', () => {
  const module = { exports: {} };
  const code = ts.transpileModule(read('kpis.tsx'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React } }).outputText;
  new Function('require', 'module', 'exports', 'React', code)((n) => (n === 'react' ? React : (() => { throw Error(n); })()), module, module.exports, React);
  const Kpi = ({ label, value }) => React.createElement('div', { className: 'kpi' }, `${label} ${value}`);
  const html = renderToStaticMarkup(
    React.createElement(
      module.exports.Kpis,
      null,
      React.createElement(Kpi, { label: 'Open cases', value: 3, tone: 'warn' }),
      React.createElement(Kpi, { label: 'Vault exceptions', value: 0, tone: 'ok' }),
      React.createElement(Kpi, { label: 'Ammo exceptions', value: 0, tone: 'ok' }),
      React.createElement(Kpi, { label: 'Late returns', value: 0, tone: 'crit' }),
      React.createElement(Kpi, { label: 'Licences', value: 'UNKNOWN' }),
    ),
  );
  assert.match(html, /All clear: Vault exceptions · Ammo exceptions/);
  assert.match(html, /Open cases 3/);
  assert.match(html, /Late returns 0/);
  assert.match(html, /Licences UNKNOWN/);
  assert.doesNotMatch(html, /Vault exceptions 0/);
});
