import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
let code = ts.transpileModule(fs.readFileSync(new URL('../apps/web/src/views/ItImportReview.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
code = code
  .replaceAll('"react/jsx-runtime"', JSON.stringify(pathToFileURL(require.resolve('react/jsx-runtime')).href))
  .replaceAll("'react'", JSON.stringify(pathToFileURL(require.resolve('react')).href));
// P90: the searchable pick-list is a separate module; a plain select stands in for it in this offline render.
code = code.replace("import { Select } from '../SearchSelect';", "const Select='select';");
const { ItImportReview } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
const row = {
  row: 1,
  fields: {
    title: { value: '<script>bad()</script>', edited: true, evidence: { raw: '<img src=x onerror=bad()>', start: 0, end: 25 } },
    doer: { value: 'staff-a', edited: true, evidence: { raw: null, start: null, end: null } },
  },
  errors: [],
  warnings: [],
};
function render(patch = {}) {
  const state = {
    capability: { reason: 'Backend review unavailable' },
    directory: [
      { id: 'staff-a', name: 'Synthetic Exact Name', itRole: 'executive' },
      { id: 'staff-b', name: 'Synthetic Exact Name', itRole: 'lead' },
    ],
    rows: [row],
    phase: 'editing',
    skipRows: [],
    extraction: null,
    snapshot: null,
    message: null,
    receipt: null,
    ...patch,
  };
  return renderToStaticMarkup(
    React.createElement(ItImportReview, {
      session: { subscribe: () => () => {}, getSnapshot: () => state, ready: () => false, locked: () => false, canApprove: () => false },
      onBack: () => {},
    }),
  );
}
test('disabled approval and readiness reason are visible; retention no erasure promise', () => {
  const html = render();
  assert.match(html, /Backend review unavailable/);
  assert.match(html, /<button[^>]*disabled=""[^>]*>Approve this batch once/);
  assert.match(html, /24 hours/);
  assert.match(html, /30 days/);
  assert.match(html, /not deletion of imported work records/);
  assert.match(html, /enforcement is pending verification/);
});
test('HTML escapes source and user edits; labels preserve exact directory names and IDs', () => {
  const html = render();
  assert(!html.includes('<script>'));
  assert(!html.includes('<img src=x'));
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /Human-edited/);
  assert.match(html, /value="staff-a"/);
  assert.match(html, /Synthetic Exact Name, executive \(staff-a\)/);
  assert.match(html, /Synthetic Exact Name, lead \(staff-b\)/);
});
test('unknown network result clearly says not to retry or duplicate batch', () => {
  const html = render({ phase: 'uncertain' });
  assert.match(html, /Do not re-extract or approve another copy/);
  assert.match(html, /Closing this screen cannot undo/);
});
test('receipt reports skipped rows without falsely calling all successful', () => {
  const html = render({ phase: 'done', receipt: { created: ['job-a'], skipped: [{ row: 2, why: 'duplicate' }], already: true } });
  assert.match(html, /Existing batch receipt/);
  assert.match(html, /Created 1; skipped 1/);
  assert.match(html, /Proposal 2: duplicate/);
});
test('uncertain approval exposes recovery input without a collapsed disclosure', () => {
  const html = render({ phase: 'uncertain' });
  assert.match(html, /aria-expanded="true"/);
  assert.match(html, /<input[^>]*aria-label="Review ID"/);
  assert(!html.includes('<details'));
  const idle = render();
  assert(!idle.includes('aria-label="Review ID"'));
});
