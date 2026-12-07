import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const src = fs.readFileSync(new URL('../apps/web/src/views/it-extraction-state.ts', import.meta.url), 'utf8');
const code = ts.transpileModule(src, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText;
const { ExtractionSession } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
const status = { enabled: true, configured: true, permitted: true, sourceTypes: ['paste'], dataClasses: ['synthetic'], previewOnly: true };
const response = (input) => ({
  extractionId: 'fixture',
  kind: input.kind,
  source: { label: input.source.label, sha256: 'a'.repeat(64), canonicalText: input.source.text.replace(/\r\n?/g, '\n') },
  rows: [{ row: 1, fields: { title: { raw: 'Dummy', start: 0, end: 5 } }, errors: [], warnings: [] }],
  readyForT9Preview: false,
  operationalWrites: 0,
  expiresAt: '2030-01-01T00:00:00Z',
  warnings: [],
});
function fixture(overrides = {}) {
  let calls = 0;
  const client = {
    itExtractionStatus: async () => status,
    itExtractionPreview: async (input) => {
      calls++;
      return response(input);
    },
    ...overrides,
  };
  return { session: new ExtractionSession(client, 'u-fauzan'), calls: () => calls };
}
async function ready(f) {
  await f.session.load();
  f.session.change({ text: 'Dummy' });
  f.session.consent(true);
}
test('disabled setup never invokes AI', async () => {
  let calls = 0;
  const f = fixture({
    itExtractionStatus: async () => ({ ...status, enabled: false }),
    itExtractionPreview: async () => {
      calls++;
      throw Error();
    },
  });
  await ready(f);
  await f.session.extract();
  assert.equal(calls, 0);
});
test('one-use consent; preview edits preserve original evidence', async () => {
  const f = fixture();
  await f.session.load();
  f.session.change({ text: 'Dummy' });
  await f.session.extract();
  assert.equal(f.calls(), 0);
  f.session.consent(true);
  await f.session.extract();
  assert.equal(f.calls(), 1);
  assert.equal(f.session.getSnapshot().consent, false);
  f.session.edit(1, 'title', 'Edited');
  assert.equal(f.session.getSnapshot().edits['1:title'], 'Edited');
  assert.equal(f.session.getSnapshot().preview.rows[0].fields.title.raw, 'Dummy');
  await f.session.extract();
  assert.equal(f.calls(), 1);
});
test('source edit invalidates consent and late response', async () => {
  let finish;
  const f = fixture({ itExtractionPreview: (input) => new Promise((r) => (finish = () => r(response(input)))) });
  await ready(f);
  const pending = f.session.extract();
  f.session.change({ text: 'New' });
  finish();
  await pending;
  assert.equal(f.session.getSnapshot().preview, null);
  assert.equal(f.session.getSnapshot().consent, false);
});
test('double-click one request; cancel ignores late result', async () => {
  let calls = 0,
    finish;
  const f = fixture({
    itExtractionPreview: (input) => {
      calls++;
      return new Promise((r) => (finish = () => r(response(input))));
    },
  });
  await ready(f);
  const pending = f.session.extract();
  await f.session.extract();
  f.session.cancel();
  finish();
  await pending;
  assert.equal(calls, 1);
  assert.equal(f.session.getSnapshot().preview, null);
});
test('disposed old-user session cannot receive result', async () => {
  let finish;
  const f = fixture({ itExtractionPreview: (input) => new Promise((r) => (finish = () => r(response(input)))) });
  await ready(f);
  const pending = f.session.extract();
  f.session.dispose();
  finish();
  await pending;
  assert.equal(f.session.getSnapshot().preview, null);
});
test('changed-source/write-bearing response refused', async () => {
  for (const patch of [{ operationalWrites: 1 }, { readyForT9Preview: true }, { source: { canonicalText: 'Other' } }]) {
    const f = fixture({ itExtractionPreview: async (input) => ({ ...response(input), ...patch }) });
    await ready(f);
    await f.session.extract();
    assert.equal(f.session.getSnapshot().preview, null);
    assert(f.session.getSnapshot().error);
  }
});

test('StrictMode cleanup/reactivation reloads setup without retaining preview', async () => {
  const f = fixture();
  await ready(f);
  await f.session.extract();
  f.session.dispose();
  await f.session.load();
  assert.equal(f.session.getSnapshot().preview, null);
  f.session.activate();
  await f.session.load();
  assert.equal(f.session.getSnapshot().status.enabled, true);
  assert.equal(f.session.getSnapshot().consent, false);
});
