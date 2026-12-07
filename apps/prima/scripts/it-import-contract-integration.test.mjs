import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
function uri(path) {
  let code = ts.transpileModule(fs.readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  }).outputText;
  for (const name of ['it-import-review-contract', 'it-import-review-recovery'])
    if (code.includes(`'./${name}'`)) code = code.replaceAll(`'./${name}'`, JSON.stringify(uri(`../apps/web/src/api/${name}.ts`)));
  return 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
}
const { syntheticContractReviewClient } = await import(uri('../apps/web/src/api/it-import-review-contract-client.ts'));
const { ImportReviewSession } = await import(uri('../apps/web/src/views/it-import-review-state.ts'));
const id = '11111111-1111-4111-8111-111111111111',
  eid = '22222222-2222-4222-8222-222222222222',
  token = 'a'.repeat(64),
  ownerId = 'u-fauzan';
function fixture() {
  let marker = null,
    saved = null,
    lost = false;
  const calls = [];
  const fields = {
    title: 'Synthetic task',
    kind: 'task',
    priority: 'P3',
    technical: 'no',
    doer: 'staff-a',
    dueOn: '2026-11-02',
    detail: null,
  };
  const directory = async () => [{ id: 'staff-a', name: 'Synthetic Exact Staff', itRole: 'executive' }];
  const options = {
    syntheticOnly: true,
    ownerId,
    directory,
    requestId: () => id,
    markers: {
      read: async () => marker,
      save: async (m) => {
        marker = structuredClone(m);
      },
      clearConfirmed: async () => {
        marker = null;
      },
    },
    transport: {
      request: async (method, path, body) => {
        calls.push({ method, path, body });
        if (path === '/api/arisha/it-import') return { enabled: true, ready: true, problems: [] };
        if (method === 'GET') {
          if (!saved) throw Error('not found');
          return structuredClone(saved);
        }
        assert.equal(marker?.requestId, id, 'marker must exist before any POST');
        if (path.endsWith('/approve')) {
          assert.deepEqual(Object.keys(body).sort(), ['previewToken', 'skipRows', 'version']);
          saved.review.status = 'committed';
          saved.review.receipt = { created: ['job-synthetic'], skipped: [], skipRows: [] };
          saved.preview = null;
          return { reviewId: id, already: false, created: ['job-synthetic'], skipped: [], skipRows: [] };
        }
        if (path.endsWith('/refresh')) {
          saved.review.version++;
          saved.review.previewToken = token;
          saved.preview.previewToken = token;
          saved.stale = false;
          return structuredClone(saved);
        }
        if (path.endsWith('/reviews')) {
          assert.equal(body.requestId, id);
          assert.deepEqual(Object.keys(body).sort(), ['kind', 'parts', 'requestId']);
          saved = {
            review: {
              id,
              actorId: ownerId,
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
                  rows: [{ rowId: 'p1-r1', fields: body.parts[0].rows[0].fields, quoted: ['title'], typed: ['doer'], cleared: [] }],
                },
              ],
              receipt: null,
            },
            preview: {
              kind: 'jobs',
              previewToken: token,
              problems: [],
              missingColumns: [],
              rows: [{ row: 2, errors: [], warnings: [], duplicateOf: null }],
            },
            stale: false,
            replayed: false,
          };
          if (lost) throw Error('lost create response');
          return structuredClone(saved);
        }
        assert.equal(body.parts[0].rows[0].rowId, 'p1-r1');
        assert.equal(Object.hasOwn(body.parts[0], 'source'), false);
        saved.review.parts[0].rows[0].fields = body.parts[0].rows[0].fields;
        saved.review.version++;
        return structuredClone(saved);
      },
    },
  };
  const extraction = {
    extractionId: eid,
    kind: 'jobs',
    source: { label: 'Synthetic source', sha256: 'b'.repeat(64), canonicalText: 'Synthetic task' },
    rows: [
      {
        row: 1,
        fields: Object.fromEntries(
          Object.entries(fields).map(([k, raw]) => [k, { raw, start: k === 'title' ? 0 : null, end: k === 'title' ? 14 : null }]),
        ),
        errors: [],
        warnings: [],
      },
    ],
    expiresAt: '2026-10-31T14:15:00Z',
    operationalWrites: 0,
    readyForT9Preview: false,
    warnings: [],
  };
  return {
    options,
    calls,
    extraction,
    lose: () => (lost = true),
    getMarker: () => marker,
    close: (status) => {
      saved.review.status = status;
      saved.preview = null;
      saved.stale = false;
    },
    setStale: () => {
      saved.stale = true;
      saved.preview.previewToken = 'c'.repeat(64);
    },
  };
}
const makeSession = (client) => new ImportReviewSession(client, { id: ownerId, opsTier: 'ceo' }, () => Date.parse('2026-10-31T14:00:00Z'));
test('UI session uses exact create/update/approval contract with stable CSV row and staff IDs', async () => {
  const f = fixture(),
    client = syntheticContractReviewClient(f.options),
    session = makeSession(client);
  await session.load();
  session.handoff(f.extraction);
  await session.preview();
  assert.equal(session.getSnapshot().phase, 'review');
  assert.equal(session.getSnapshot().rows[0].row, 2);
  assert.equal(session.getSnapshot().rows[0].fields.doer.value, 'staff-a');
  session.edit(2, 'title', 'Human change');
  await session.preview();
  assert.equal(session.getSnapshot().snapshot.version, 2);
  assert(session.canApprove());
  await session.approve();
  assert.equal(session.getSnapshot().phase, 'done');
  assert.deepEqual(session.getSnapshot().receipt.created, ['job-synthetic']);
  assert.equal(f.calls.filter((c) => c.path.endsWith('/reviews')).length, 1);
});
test('lost create survives new adapter with marker only and uses GET, never second create', async () => {
  const f = fixture();
  f.lose();
  let client = syntheticContractReviewClient(f.options),
    session = makeSession(client);
  await session.load();
  session.handoff(f.extraction);
  await session.preview();
  assert.equal(session.getSnapshot().phase, 'uncertain');
  assert.equal(session.getSnapshot().pendingReviewId, id);
  assert.deepEqual(Object.keys(f.getMarker()).sort(), ['ownerId', 'requestId', 'schema']);
  client = syntheticContractReviewClient(f.options);
  assert.equal(await client.pendingReviewId(), id);
  const recovered = await client.resume(id);
  assert.equal(recovered.id, id);
  assert.equal(f.calls.filter((c) => c.path.endsWith('/reviews')).length, 1);
  await assert.rejects(() => client.resume(eid));
});
test('stale GET cannot approve until explicit refresh then fresh UI confirmation', async () => {
  const f = fixture(),
    client = syntheticContractReviewClient(f.options),
    session = makeSession(client);
  await session.load();
  session.handoff(f.extraction);
  await session.preview();
  f.setStale();
  await session.resume(id);
  assert.equal(session.canApprove(), false);
  await session.refresh();
  assert.equal(session.getSnapshot().snapshot.version, 2);
  assert(session.canApprove());
  assert.equal(f.calls.filter((c) => c.path.endsWith('/approve')).length, 0);
});
test('failed marker persistence prevents POST completely', async () => {
  const f = fixture();
  f.options.markers.save = async () => {
    throw Error('storage denied');
  };
  const client = syntheticContractReviewClient(f.options),
    session = makeSession(client);
  await session.load();
  session.handoff(f.extraction);
  await session.preview();
  assert.equal(session.getSnapshot().phase, 'uncertain');
  assert.equal(
    f.calls.some((c) => c.method === 'POST'),
    false,
  );
});

test('new UI session detects durable pending ID and blocks fresh handoff before recovery', async () => {
  const f = fixture();
  f.lose();
  let client = syntheticContractReviewClient(f.options),
    s = makeSession(client);
  await s.load();
  s.handoff(f.extraction);
  await s.preview();
  client = syntheticContractReviewClient(f.options);
  s = makeSession(client);
  await s.load();
  assert.equal(s.getSnapshot().phase, 'uncertain');
  s.handoff(f.extraction);
  assert.equal(s.getSnapshot().extraction, null);
  assert(s.getSnapshot().message.includes(id));
  await s.resume(id);
  assert.equal(s.getSnapshot().phase, 'review');
});
test('explicit start-another retires only server-confirmed receipt marker', async () => {
  const f = fixture(),
    client = syntheticContractReviewClient(f.options),
    s = makeSession(client);
  await s.load();
  s.handoff(f.extraction);
  await s.preview();
  await assert.rejects(() => client.finishConfirmed());
  assert(f.getMarker());
  await s.approve();
  assert(f.getMarker());
  assert.equal(await s.startAnother(), true);
  assert.equal(f.getMarker(), null);
  assert.equal(s.getSnapshot().phase, 'idle');
});
test('recovered review can be edited and updated without original source or fresh extraction', async () => {
  const f = fixture();
  let client = syntheticContractReviewClient(f.options),
    s = makeSession(client);
  await s.load();
  s.handoff(f.extraction);
  await s.preview();
  client = syntheticContractReviewClient(f.options);
  s = makeSession(client);
  await s.load();
  await s.resume(id);
  assert.equal(s.getSnapshot().extraction, null);
  s.edit(2, 'title', 'Recovered human edit');
  assert.equal(s.getSnapshot().rows[0].fields.title.support, 'human-entered');
  await s.preview();
  assert.equal(s.getSnapshot().phase, 'review');
  assert.equal(s.getSnapshot().snapshot.version, 2);
  const update = f.calls.at(-1);
  assert.equal(Object.hasOwn(update.body.parts[0], 'source'), false);
});
test('admitted review remains editable after extraction TTL but inside review lifetime', async () => {
  const f = fixture(),
    client = syntheticContractReviewClient(f.options);
  let now = Date.parse('2026-10-31T14:00:00Z');
  const s = new ImportReviewSession(client, { id: ownerId, opsTier: 'ceo' }, () => now);
  await s.load();
  s.handoff(f.extraction);
  await s.preview();
  now += 16 * 60000;
  s.edit(2, 'title', 'Later edit');
  await s.preview();
  assert.equal(s.getSnapshot().phase, 'review');
  assert.equal(s.getSnapshot().snapshot.version, 2);
});

test('expired and abandoned reviews retire only after explicit server-confirmed closed state', async () => {
  for (const status of ['expired', 'abandoned']) {
    const f = fixture(),
      client = syntheticContractReviewClient(f.options),
      s = makeSession(client);
    await s.load();
    s.handoff(f.extraction);
    await s.preview();
    f.close(status);
    await s.resume(id);
    assert.equal(s.getSnapshot().phase, 'closed');
    assert.equal(s.canApprove(), false);
    assert(f.getMarker());
    assert.equal(await s.startAnother(), true);
    assert.equal(f.getMarker(), null);
    assert.equal(
      f.calls.some((c) => c.path.endsWith('/approve')),
      false,
    );
  }
});
test('back from admitted review cannot erase its marker and replace source with new extraction', async () => {
  const f = fixture(),
    client = syntheticContractReviewClient(f.options),
    s = makeSession(client);
  await s.load();
  s.handoff(f.extraction);
  await s.preview();
  assert.equal(s.cancel(), false);
  assert.equal(s.getSnapshot().phase, 'uncertain');
  s.handoff({ ...f.extraction, extractionId: '33333333-3333-4333-8333-333333333333' });
  assert.equal(s.getSnapshot().extraction.extractionId, eid);
  assert(f.getMarker());
});
test('pending identity keeps recovered workspace visible through loading, review and receipt', async () => {
  const f = fixture();
  let client = syntheticContractReviewClient(f.options),
    s = makeSession(client);
  await s.load();
  s.handoff(f.extraction);
  await s.preview();
  client = syntheticContractReviewClient(f.options);
  s = makeSession(client);
  await s.load();
  assert.equal(s.getSnapshot().pendingReviewId, id);
  const seen = [];
  s.subscribe(() => seen.push({ phase: s.getSnapshot().phase, pending: s.getSnapshot().pendingReviewId }));
  await s.resume(id);
  await s.approve();
  assert(seen.some((x) => x.phase === 'loading'));
  assert(seen.some((x) => x.phase === 'review'));
  assert(seen.some((x) => x.phase === 'done'));
  assert(seen.every((x) => x.pending === id));
  await s.startAnother();
  assert.equal(s.getSnapshot().pendingReviewId, null);
});
