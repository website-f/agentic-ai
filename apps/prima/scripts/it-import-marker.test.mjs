import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
function uri(path) {
  let code = ts.transpileModule(fs.readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  }).outputText;
  if (code.includes("'./it-import-review-recovery'"))
    code = code.replaceAll("'./it-import-review-recovery'", JSON.stringify(uri('../apps/web/src/api/it-import-review-recovery.ts')));
  return 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
}
const { durableReviewMarker } = await import(uri('../apps/web/src/api/it-import-review-marker.ts'));
const ownerId = 'u-fauzan',
  m = { schema: 1, ownerId, requestId: '11111111-1111-4111-8111-111111111111' };
function host() {
  const values = new Map();
  let held = false,
    allowed = true;
  const options = {
    ownerId,
    namespace: 'https://synthetic.invalid',
    storage: { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v), removeItem: (k) => values.delete(k) },
    locks: {
      request: async (name, options, fn) => {
        if (held) return fn(null);
        held = true;
        try {
          return await fn({ name });
        } finally {
          held = false;
        }
      },
    },
    assertOwner: async () => {
      if (!allowed) throw Error('session ended');
    },
  };
  return { options, values, end: () => (allowed = false) };
}
test('marker durable across new instances stores only owner/request identity', async () => {
  const h = host(),
    a = durableReviewMarker(h.options);
  await a.claim(() => a.store.save(m));
  const b = durableReviewMarker(h.options);
  assert.deepEqual(await b.store.read(ownerId), m);
  assert.deepEqual(Object.keys(JSON.parse([...h.values.values()][0])).sort(), ['ownerId', 'requestId', 'schema']);
});
test('other account and ended session cannot read/send/clear through host', async () => {
  const h = host(),
    a = durableReviewMarker(h.options);
  await a.claim(() => a.store.save(m));
  await assert.rejects(() => a.store.read('other'));
  h.end();
  await assert.rejects(() => a.store.read(ownerId));
  await assert.rejects(() => a.claim(async () => true));
  assert.equal(h.values.size, 1);
});
test('cross-tab claim rejects concurrent operation; preserves original marker', async () => {
  const h = host(),
    a = durableReviewMarker(h.options),
    b = durableReviewMarker(h.options);
  let release;
  const gate = new Promise((r) => (release = r));
  const first = a.claim(async () => {
    await a.store.save(m);
    await gate;
  });
  await new Promise((r) => setTimeout(r, 0));
  await assert.rejects(() => b.claim(() => b.store.save({ ...m, requestId: '22222222-2222-4222-8222-222222222222' })));
  release();
  await first;
  assert.deepEqual(await b.store.read(ownerId), m);
});
test('marker cannot be overwritten or removed using another review ID', async () => {
  const h = host(),
    a = durableReviewMarker(h.options);
  await a.claim(() => a.store.save(m));
  const other = { ...m, requestId: '22222222-2222-4222-8222-222222222222' };
  await assert.rejects(() => a.claim(() => a.store.save(other)));
  await assert.rejects(() => a.claim(() => a.store.clearConfirmed(other)));
  assert.equal(h.values.size, 1);
  await a.claim(() => a.store.clearConfirmed(m));
  assert.equal(h.values.size, 0);
});
test('malformed or secret-bearing marker fails closed', async () => {
  const h = host(),
    a = durableReviewMarker(h.options);
  await assert.rejects(() => a.store.save({ ...m, token: 'never-store' }));
  assert.equal(h.values.size, 0);
  h.options.storage.setItem('prima-review-pending:v1:https%3A%2F%2Fsynthetic.invalid:u-fauzan', 'invalid');
  await assert.rejects(() => a.store.read(ownerId));
});
