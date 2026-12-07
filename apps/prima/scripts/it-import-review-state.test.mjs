import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const load = async (path) => {
  const code = ts.transpileModule(fs.readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  }).outputText;
  return import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
};
const { ImportReviewSession } = await load('../apps/web/src/views/it-import-review-state.ts');
const { blockedImportReviewClient } = await load('../apps/web/src/api/it-import-review.ts');
const now = () => Date.parse('2026-10-31T14:00:00Z');
const actor = { id: 'u-fauzan', opsTier: 'ceo' };
const cap = {
  enabled: true,
  permitted: true,
  resumable: true,
  immutableEvidence: true,
  eligibleStaffIds: ['staff-a', 'staff-b'],
  maxProposals: 20,
  reason: '',
};
const extraction = () => ({
  extractionId: 'synthetic-extraction',
  kind: 'jobs',
  source: { label: 'Synthetic fixture', sha256: 'a'.repeat(64), canonicalText: 'Synthetic task' },
  rows: [
    {
      row: 1,
      fields: { title: { raw: 'Synthetic task', start: 0, end: 14 }, doer: { raw: null, start: null, end: null } },
      errors: [],
      warnings: [],
    },
  ],
  expiresAt: '2026-10-31T14:15:00Z',
  operationalWrites: 0,
  readyForT9Preview: false,
  warnings: [],
});
const directory = [
  { id: 'staff-a', name: 'Synthetic Worker', itRole: 'executive' },
  { id: 'staff-b', name: 'Synthetic Worker', itRole: 'lead' },
  { id: 'manager', name: 'Synthetic Manager', itRole: 'manager' },
];
const snapshot = (rows) => ({
  id: 'review-1',
  version: 1,
  previewToken: 'token-1',
  expiresAt: '2026-11-01T14:00:00Z',
  rows,
  errors: [],
  status: 'review',
});
const receipt = { created: ['job-1'], skipped: [], already: false };
function setup(overrides = {}, who = actor, clock = now) {
  let calls = { preview: 0, approve: 0, resume: 0 };
  let saved;
  const client = {
    capability: async () => cap,
    directory: async () => directory,
    preview: async (input) => {
      calls.preview++;
      saved = snapshot(input.rows);
      return saved;
    },
    approve: async () => {
      calls.approve++;
      return receipt;
    },
    resume: async () => {
      calls.resume++;
      return saved;
    },
    ...overrides,
  };
  return { session: new ImportReviewSession(client, who, clock), calls };
}
async function editing(f) {
  await f.session.load();
  f.session.handoff(extraction());
  f.session.selectStaff(1, 'doer', 'staff-a');
}
async function ready(f) {
  await editing(f);
  await f.session.preview();
}
test('default adapter has no writable route even with valid CEO and directory', async () => {
  const s = new ImportReviewSession(
    blockedImportReviewClient(async () => directory),
    actor,
    now,
  );
  await s.load();
  s.handoff(extraction());
  await s.preview();
  assert.equal(s.ready(), false);
  assert.equal(s.getSnapshot().snapshot, null);
  await assert.rejects(blockedImportReviewClient(async () => []).approve({}));
});
test('only exact CEO; spoofed marker and integration identities refused', async () => {
  for (const user of [
    { id: 'other', opsTier: 'ceo' },
    { id: 'u-fauzan', opsTier: 'coo' },
    { ...actor, integration: true },
  ]) {
    const f = setup({}, user);
    await editing(f);
    await f.session.preview();
    assert.equal(f.calls.preview, 0);
    assert.equal(f.session.getSnapshot().rows.length, 0);
  }
});
test('all contract readiness guarantees required; no 200 proposal AI extension', async () => {
  for (const patch of [
    { enabled: false },
    { permitted: false },
    { resumable: false },
    { immutableEvidence: false },
    { maxProposals: 200 },
  ]) {
    const f = setup({ capability: async () => ({ ...cap, ...patch }) });
    await editing(f);
    await f.session.preview();
    assert.equal(f.calls.preview, 0);
  }
});
test('exact names retained; duplicate names use different IDs; manager excluded', async () => {
  const f = setup();
  await editing(f);
  assert.deepEqual(
    f.session.getSnapshot().directory.map((x) => x.id),
    ['staff-a', 'staff-b'],
  );
  f.session.selectStaff(1, 'doer', 'staff-b');
  assert.equal(f.session.getSnapshot().rows[0].fields.doer.value, 'staff-b');
  f.session.selectStaff(1, 'doer', 'Synthetic Worker');
  assert.equal(f.session.getSnapshot().rows[0].fields.doer.value, 'staff-b');
});
test('duplicate IDs fail closed rather than choose first', async () => {
  const f = setup({ directory: async () => [directory[0], { ...directory[0], name: 'Other' }] });
  await editing(f);
  assert.equal(f.session.getSnapshot().directory.length, 0);
});
test('source evidence immutable across human edit and handoff object mutation', async () => {
  const f = setup();
  await f.session.load();
  const p = extraction();
  f.session.handoff(p, { '1:title': 'Edited draft' });
  p.source.canonicalText = 'mutated';
  f.session.edit(1, 'title', 'Human edit');
  const s = f.session.getSnapshot();
  assert.equal(s.extraction.source.canonicalText, 'Synthetic task');
  assert.equal(s.rows[0].fields.title.evidence.raw, 'Synthetic task');
  assert.equal(s.rows[0].fields.title.edited, true);
});
test('source expiry, invalid expiry, >20 rows and write-bearing handoff refused', async () => {
  for (const patch of [
    { expiresAt: '2026-10-31T13:00:00Z' },
    { expiresAt: 'bad' },
    { rows: Array.from({ length: 21 }, () => extraction().rows[0]) },
    { operationalWrites: 1 },
    { readyForT9Preview: true },
  ]) {
    const f = setup();
    await f.session.load();
    f.session.handoff({ ...extraction(), ...patch });
    assert.equal(f.session.getSnapshot().extraction, null);
  }
});
test('edit invalidates preview; cannot approve stale text', async () => {
  const f = setup();
  await ready(f);
  assert(f.session.canApprove());
  f.session.edit(1, 'title', 'new');
  await f.session.approve();
  assert.equal(f.calls.approve, 0);
  assert.equal(f.session.getSnapshot().snapshot, null);
});
test('server eligibility required even if directory includes person', async () => {
  const f = setup({ capability: async () => ({ ...cap, eligibleStaffIds: [] }) });
  await ready(f);
  assert.equal(f.session.canApprove(), false);
});
test('repeat preview clicks create only one review; cancel waits', async () => {
  let finish,
    calls = 0;
  const f = setup({
    preview: (input) => {
      calls++;
      return new Promise((r) => (finish = () => r(snapshot(input.rows))));
    },
  });
  await editing(f);
  const p = f.session.preview();
  await f.session.preview();
  assert.equal(f.session.cancel(), false);
  finish();
  await p;
  assert.equal(calls, 1);
});
test('approval one click, frozen data; same snapshot identity and skips sent', async () => {
  let finish,
    requests = [];
  const f = setup({
    approve: (input) => {
      requests.push(input);
      return new Promise((r) => (finish = () => r(receipt)));
    },
  });
  await ready(f);
  const p = f.session.approve();
  f.session.edit(1, 'title', 'late');
  await f.session.approve();
  assert.equal(f.session.cancel(), false);
  finish();
  await p;
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0], { id: 'review-1', version: 1, previewToken: 'token-1', skipRows: [] });
  assert.equal(f.session.getSnapshot().phase, 'done');
  await f.session.approve();
  assert.equal(requests.length, 1);
});
test('approval network ambiguity blocks retry/new handoff/back', async () => {
  let n = 0;
  const f = setup({
    approve: async () => {
      n++;
      throw Error('network');
    },
  });
  await ready(f);
  await f.session.approve();
  assert.equal(f.session.getSnapshot().phase, 'uncertain');
  await f.session.approve();
  f.session.handoff(extraction());
  assert.equal(f.session.cancel(), false);
  assert.equal(n, 1);
  assert.equal(f.session.getSnapshot().phase, 'uncertain');
});
test('unknown creation outcome does not silently retry', async () => {
  let n = 0;
  const f = setup({
    preview: async () => {
      n++;
      throw Error('lost response');
    },
  });
  await editing(f);
  await f.session.preview();
  await f.session.preview();
  assert.equal(n, 1);
  assert.equal(f.session.getSnapshot().phase, 'uncertain');
});
test('resumption receipt resolves uncertain approval, not new approval', async () => {
  const f = setup({
    approve: async () => {
      throw Error();
    },
    resume: async () => ({ ...snapshot([]), rows: [{ row: 1, fields: {}, errors: [], warnings: [] }], status: 'approved', receipt }),
  });
  await ready(f);
  await f.session.approve();
  await f.session.resume('review-1');
  assert.equal(f.session.getSnapshot().phase, 'done');
  assert.equal(f.session.getSnapshot().receipt.created[0], 'job-1');
});
test('cannot use unrelated review to clear uncertain approval', async () => {
  const f = setup({
    approve: async () => {
      throw Error();
    },
  });
  await ready(f);
  await f.session.approve();
  await f.session.resume('other');
  assert.equal(f.calls.resume, 0);
  assert.equal(f.session.getSnapshot().phase, 'uncertain');
});
test('expired snapshot refuses approval after time advances', async () => {
  let time = now();
  const f = setup({}, actor, () => time);
  await ready(f);
  time += 25 * 60 * 60 * 1000;
  await f.session.approve();
  assert.equal(f.calls.approve, 0);
});
test('resume with stale or abandoned snapshot never enables approval', async () => {
  for (const patch of [{ expiresAt: 'bad' }, { status: 'abandoned' }, { id: 'another' }]) {
    const f = setup({ resume: async () => ({ ...snapshot([{ row: 1, fields: {}, errors: [], warnings: [] }]), ...patch }) });
    await f.session.load();
    await f.session.resume('review-1');
    assert.equal(f.session.canApprove(), false);
    assert.equal(f.session.getSnapshot().phase, patch.status === 'abandoned' ? 'closed' : 'uncertain');
  }
});
test('skip all rows prevents approval', async () => {
  const f = setup();
  await ready(f);
  f.session.skip(1, true);
  assert.equal(f.session.canApprove(), false);
  f.session.skip(1, false);
  assert(f.session.canApprove());
});
test('dispose ignores in-flight result and clears source/directory', async () => {
  let finish;
  const f = setup({ preview: (input) => new Promise((r) => (finish = () => r(snapshot(input.rows)))) });
  await editing(f);
  const p = f.session.preview();
  f.session.dispose();
  finish();
  await p;
  assert.equal(f.session.getSnapshot().extraction, null);
  assert.equal(f.session.getSnapshot().directory.length, 0);
  assert.equal(f.session.getSnapshot().snapshot, null);
});
test('back clears local data, no abandon/delete or import request', async () => {
  const f = setup();
  await ready(f);
  assert(f.session.cancel());
  assert.equal(f.session.getSnapshot().rows.length, 0);
  assert.equal(f.calls.approve, 0);
});
test('approved receipt remains readable after review expiry', async () => {
  const f = setup({ resume: async () => ({ ...snapshot([]), expiresAt: '2026-10-30T00:00:00Z', status: 'approved', receipt }) });
  await f.session.load();
  await f.session.resume('review-1');
  assert.equal(f.session.getSnapshot().phase, 'done');
  assert.equal(f.session.canApprove(), false);
});
test('optional IT person can be cleared without selecting another identity', async () => {
  const f = setup();
  await f.session.load();
  const p = extraction();
  p.rows[0].fields.itPerson = { raw: null, start: null, end: null };
  f.session.handoff(p);
  f.session.selectStaff(1, 'itPerson', 'staff-a');
  f.session.selectStaff(1, 'itPerson', '');
  assert.equal(f.session.getSnapshot().rows[0].fields.itPerson.value, '');
  f.session.selectStaff(1, 'doer', 'staff-a');
  f.session.selectStaff(1, 'doer', '');
  assert.equal(f.session.getSnapshot().rows[0].fields.doer.value, 'staff-a');
});
test('disposing reviewed session clears snapshot evidence and receipts too', async () => {
  const f = setup();
  await ready(f);
  f.session.dispose();
  assert.equal(f.session.getSnapshot().snapshot, null);
  assert.equal(f.session.getSnapshot().receipt, null);
  assert.deepEqual(f.session.getSnapshot().rows, []);
});
test('new review requires confirmed receipt; unknown outcomes cannot be cleared', async () => {
  const f = setup();
  await ready(f);
  assert.equal(f.session.startNew(), false);
  await f.session.approve();
  assert.equal(f.session.startNew(), true);
  assert.equal(f.session.getSnapshot().phase, 'idle');
  assert.equal(f.session.getSnapshot().receipt, null);
  const u = setup({
    approve: async () => {
      throw Error();
    },
  });
  await ready(u);
  await u.session.approve();
  assert.equal(u.session.startNew(), false);
});
