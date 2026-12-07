import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const code = ts.transpileModule(fs.readFileSync(new URL('../apps/web/src/api/it-import-review-contract.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
}).outputText;
const { decodeReviewResponse, decodeApprovalReceipt, inspectReviewReadiness } = await import(
  'data:text/javascript;base64,' + Buffer.from(code).toString('base64')
);
const id = '11111111-1111-1111-1111-111111111111',
  eid = '22222222-2222-2222-2222-222222222222',
  expected = { reviewId: id, actorId: 'u-fauzan' },
  token = 'a'.repeat(64);
function fixture() {
  return {
    review: {
      id,
      actorId: 'u-fauzan',
      kind: 'jobs',
      version: 1,
      previewToken: token,
      status: 'reviewing',
      expiresAt: '2026-11-01T14:00:00Z',
      purged: false,
      counts: { rows: 1 },
      parts: [
        {
          extractionId: eid,
          sourceSha256: 'b'.repeat(64),
          rows: [
            {
              rowId: 'p1-r1',
              fields: {
                title: 'Synthetic task',
                kind: 'task',
                priority: 'P3',
                technical: 'no',
                doer: 'synthetic-staff',
                dueOn: '2026-11-02',
                detail: null,
              },
              quoted: ['title'],
              typed: ['doer'],
              cleared: [],
            },
          ],
        },
      ],
      receipt: null,
    },
    preview: { kind: 'jobs', previewToken: token, rows: [{ row: 2 }] },
    stale: false,
  };
}
test('status enabled+ready never enables write adapter', () => {
  assert.equal(inspectReviewReadiness({ enabled: true, ready: true, problems: [] }).canWrite, false);
  assert.throws(() => inspectReviewReadiness({ enabled: false, ready: true }));
});
test('decode preserves stable IDs, sheet row2 and honest support labels', () => {
  const s = decodeReviewResponse(fixture(), expected);
  assert.equal(s.rows[0].sheetRow, 2);
  assert.equal(s.rows[0].rowId, 'p1-r1');
  assert.equal(s.rows[0].fields.title.support, 'source-supported');
  assert.equal(s.rows[0].fields.doer.support, 'human-entered');
  assert.equal(s.rows[0].fields.detail.support, 'unverified');
  assert.equal(s.canWrite, false);
  assert(!Object.hasOwn(s.rows[0].fields.title, 'evidence'));
});
test('stale GET token never replaces saved approval token', () => {
  const f = fixture();
  f.preview.previewToken = 'c'.repeat(64);
  f.stale = true;
  const s = decodeReviewResponse(f, expected);
  assert.equal(s.savedPreviewToken, token);
  assert.equal(s.displayedPreviewToken, 'c'.repeat(64));
  assert(s.needsRefresh);
});
test('inconsistent stale claim is refused', () => {
  const f = fixture();
  f.preview.previewToken = 'c'.repeat(64);
  assert.throws(() => decodeReviewResponse(f, expected));
});
test('wrong owner/review and nonCEO response refused', () => {
  for (const e of [
    { ...expected, reviewId: eid },
    { ...expected, actorId: 'u-coo' },
  ])
    assert.throws(() => decodeReviewResponse(fixture(), e));
});
test('repeat receipt reason codes normalized without inventing records', () => {
  const r = decodeApprovalReceipt({ reviewId: id, already: true, created: ['job-1'], skipped: [{ row: 2, reason: 'duplicate' }] }, id);
  assert.equal(r.skipped[0].code, 'duplicate');
  assert.equal(r.skipped[0].message, 'Duplicate record');
});
test('first approval detailed why preserved as text', () => {
  const r = decodeApprovalReceipt(
    { reviewId: id, already: false, created: [], skipped: [{ row: 2, why: 'Synthetic detail <b>plain text</b>' }] },
    id,
  );
  assert.equal(r.skipped[0].code, null);
  assert(r.skipped[0].message.includes('<b>'));
});
test('ambiguous or unknown receipt reason and duplicate rows refused', () => {
  for (const skipped of [
    [{ row: 2, why: 'x', reason: 'error' }],
    [{ row: 2, reason: 'new-code' }],
    [
      { row: 2, reason: 'error' },
      { row: 2, reason: 'error' },
    ],
  ])
    assert.throws(() => decodeApprovalReceipt({ reviewId: id, already: true, created: [], skipped }, id));
});
test('purged committed receipt/counts readable without pretending rows remain', () => {
  const f = fixture();
  Object.assign(f.review, { status: 'committed', purged: true, parts: [], receipt: { created: ['job-1'], skipped: [], skipRows: [] } });
  f.preview = null;
  const s = decodeReviewResponse(f, expected);
  assert.equal(s.originalRowCount, 1);
  assert.equal(s.rows.length, 0);
  assert.equal(s.receipt.already, true);
});
test('over20AI rows refused even though manualimport supports200', () => {
  const f = fixture();
  f.review.parts[0].rows = Array.from({ length: 21 }, (_, i) => ({ ...f.review.parts[0].rows[0], rowId: `p1-r${i + 1}` }));
  f.review.counts.rows = 21;
  f.preview.rows = Array.from({ length: 21 }, (_, i) => ({ row: i + 2 }));
  assert.throws(() => decodeReviewResponse(f, expected));
});
test('duplicate stable source IDs, rowIDs and mismatched rowmapping refused', () => {
  for (const change of [
    (f) => f.review.parts.push(f.review.parts[0]),
    (f) => f.review.parts[0].rows.push(f.review.parts[0].rows[0]),
    (f) => (f.preview.rows[0].row = 1),
  ]) {
    const f = fixture();
    change(f);
    assert.throws(() => decodeReviewResponse(f, expected));
  }
});
test('staff quoted provenance cannot masquerade as verified identity', () => {
  const f = fixture();
  f.review.parts[0].rows[0].quoted.push('doer');
  f.review.parts[0].rows[0].typed = [];
  assert.throws(() => decodeReviewResponse(f, expected));
});
test('unknown fields and contradictory provenance refused', () => {
  for (const change of [(f) => (f.review.parts[0].rows[0].fields.secret = 'x'), (f) => f.review.parts[0].rows[0].cleared.push('title')]) {
    const f = fixture();
    change(f);
    assert.throws(() => decodeReviewResponse(f, expected));
  }
});

test('new readiness checks expose problems but never enable writes', () => {
  assert.deepEqual(inspectReviewReadiness({ enabled: true, ready: false, problems: ['missing ledger'] }).databaseProblems, [
    'missing ledger',
  ]);
  for (const raw of [
    { enabled: true, ready: true },
    { enabled: true, ready: true, problems: ['missing ledger'] },
    { enabled: true, ready: false, problems: [null] },
  ])
    assert.throws(() => inspectReviewReadiness(raw));
});
