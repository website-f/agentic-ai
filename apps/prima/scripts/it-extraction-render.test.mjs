import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const source = fs.readFileSync(new URL('../apps/web/src/views/ItExtraction.tsx', import.meta.url), 'utf8');
let code = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
code = code
  .replaceAll('"react/jsx-runtime"', JSON.stringify(pathToFileURL(require.resolve('react/jsx-runtime')).href))
  .replaceAll("'react'", JSON.stringify(pathToFileURL(require.resolve('react')).href));
code = code
  .replace("import { api } from '../api';", 'const api={};')
  .replace(
    "import { ExtractionSession } from './it-extraction-state';",
    'class ExtractionSession { constructor(){this.subscribe=()=>()=>{};this.getSnapshot=()=>globalThis.__extractionRenderFixture;} }',
  );
const { ItExtractionView } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
const base = {
  status: null,
  kind: 'tickets',
  label: 'Synthetic',
  text: '',
  dataClass: 'synthetic',
  consent: false,
  busy: false,
  preview: null,
  edits: {},
  error: null,
};
test('disabled screen has source/consent controls, no save/import action', () => {
  globalThis.__extractionRenderFixture = base;
  const html = renderToStaticMarkup(React.createElement(ItExtractionView, { userId: 'u-fauzan' }));
  assert.match(html, /AI extraction is disabled/);
  assert.match(html, /Azure OpenAI Global/);
  assert.match(html, /Generate AI preview/);
  assert(!/<button[^>]*>\s*(Save|Import|Approve)/.test(html));
});
test('proposal renders plain evidence and marks local edits unvalidated', () => {
  globalThis.__extractionRenderFixture = {
    ...base,
    preview: {
      source: { sha256: 'a'.repeat(64) },
      rows: [
        {
          row: 1,
          fields: { title: { raw: '<script>bad()</script>', start: 0, end: 22 } },
          errors: ['MISSING_priority'],
          warnings: ['HUMAN_REVIEW_REQUIRED'],
        },
      ],
    },
    edits: { '1:title': 'User edit' },
  };
  const html = renderToStaticMarkup(React.createElement(ItExtractionView, { userId: 'u-fauzan' }));
  assert(!html.includes('<script>'));
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /Edited locally/);
  assert.match(html, /MISSING_priority/);
  assert.match(html, /User edit/);
});
test('handoff stays disabled while authorized review directory is loading', () => {
  globalThis.__extractionRenderFixture = {
    ...base,
    preview: {
      source: { sha256: 'a'.repeat(64) },
      rows: [{ row: 1, fields: { title: { raw: 'Synthetic', start: 0, end: 9 } }, errors: [], warnings: [] }],
    },
  };
  const html = renderToStaticMarkup(
    React.createElement(ItExtractionView, { userId: 'u-fauzan', onReview: () => {}, reviewDisabled: true }),
  );
  assert.match(html, /<button[^>]*disabled=""[^>]*>Review with Arisha/);
});
