import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const code = ts.transpileModule(
  fs.readFileSync(new URL('../apps/web/src/connections/sharepoint/request-state.ts', import.meta.url), 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } },
).outputText;
const { SharePointSetupSession } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
const id = '12345678-1234-4123-8123-123456789abc',
  identity = { serviceId: 'sharepoint', userId: 'u1' },
  url = 'https://example.sharepoint.com/sites/IT';
const receipt = { ...identity, requestId: id, id: 'it1', reference: 'IT-1', status: 'open', at: '2026-10-31T00:00:00Z' };
function fixture(overrides = {}) {
  let saved = null;
  const calls = [];
  const marker = {
    get: () => saved,
    set: (x) => {
      saved = x;
    },
    remove: () => {
      saved = null;
    },
    claim: async (fn) => fn(),
  };
  const client = {
    sharePointRequestPreview: async () => ({
      ...identity,
      canonicalUrl: url,
      host: 'example.sharepoint.com',
      kind: 'site',
      status: 'RequestPreview',
    }),
    sharePointRequest: async (_url, rid) => {
      calls.push(rid);
      assert.equal(marker.get(), rid);
      return receipt;
    },
    sharePointRequests: async () => ({ ...identity, requests: [] }),
    ...overrides,
  };
  return { client, marker, calls, session: new SharePointSetupSession(client, 'u1', marker, () => id) };
}
async function preview(f) {
  f.session.edit(url);
  await f.session.preview();
  assert.ok(f.session.getSnapshot().preview);
}
test('no provider call or grant on construction; explicit preview and request receipt only', async () => {
  const f = fixture();
  assert.equal(f.calls.length, 0);
  await preview(f);
  await f.session.submit();
  assert.equal(f.calls.length, 1);
  assert.equal(f.marker.get(), null);
  assert.equal(f.session.getSnapshot().receipt.reference, 'IT-1');
});
test('lost submit preserves only ID, restores uncertainty on reload, blocks new submission and reconciles exact receipt', async () => {
  const f = fixture({
    sharePointRequest: async () => {
      throw Error('lost');
    },
  });
  await preview(f);
  await f.session.submit();
  assert.equal(f.marker.get(), id);
  f.session.dispose();
  const next = new SharePointSetupSession(f.client, 'u1', f.marker, () => id);
  assert.equal(next.getSnapshot().uncertain, true);
  next.edit(url);
  await next.preview();
  assert.equal(next.getSnapshot().preview, null);
  f.client.sharePointRequests = async () => ({ ...identity, requests: [receipt] });
  await next.refresh();
  assert.equal(next.getSnapshot().uncertain, false);
  assert.equal(next.getSnapshot().receipt.reference, 'IT-1');
});
test('missing receipt is not absence and wrong actor never clears pending request', async () => {
  const f = fixture({
    sharePointRequest: async () => {
      throw Error();
    },
  });
  await preview(f);
  await f.session.submit();
  await f.session.refresh();
  assert.equal(f.session.getSnapshot().uncertain, true);
  f.client.sharePointRequests = async () => ({ ...identity, userId: 'other', requests: [receipt] });
  await f.session.refresh();
  assert.equal(f.marker.get(), id);
  assert.equal(f.session.getSnapshot().receipt, null);
});
test('storage failure and cross-tab claim denial refuse POST before I/O', async () => {
  for (const mode of ['storage', 'claim']) {
    const f = fixture();
    await preview(f);
    if (mode === 'storage')
      f.marker.set = () => {
        throw Error();
      };
    else
      f.marker.claim = async () => {
        throw Error();
      };
    await f.session.submit();
    assert.equal(f.calls.length, 0);
  }
});
test('existing other-tab marker cannot be overwritten by a new request', async () => {
  const f = fixture();
  await preview(f);
  f.marker.set(id);
  await f.session.submit();
  assert.equal(f.calls.length, 0);
  assert.equal(f.session.getSnapshot().uncertain, true);
});
test('repeat click and disposed request cannot publish late receipt; StrictMode restart restores pending guard', async () => {
  let resolve;
  const f = fixture({
    sharePointRequest: async () => {
      f.calls.push(id);
      return new Promise((r) => (resolve = r));
    },
  });
  await preview(f);
  const first = f.session.submit();
  await f.session.submit();
  assert.equal(f.calls.length, 1);
  f.session.dispose();
  resolve(receipt);
  await first;
  assert.equal(f.session.getSnapshot().receipt, null);
  f.session.start();
  assert.equal(f.session.getSnapshot().uncertain, true);
});
test('unreadable or corrupt prior marker cannot be overwritten by a fresh submission', async () => {
  for (const bad of [
    () => {
      throw Error();
    },
    () => 'corrupt',
  ]) {
    const f = fixture();
    let writes = 0;
    f.marker.get = bad;
    f.marker.set = () => {
      writes++;
    };
    const s = new SharePointSetupSession(f.client, 'u1', f.marker, () => id);
    s.edit(url);
    await s.preview();
    await s.submit();
    assert.equal(s.getSnapshot().uncertain, true);
    assert.equal(writes, 0);
    assert.equal(f.calls.length, 0);
  }
});
test('late receipt refresh cannot retire another tab newer pending request', async () => {
  let resolve;
  const f = fixture({ sharePointRequests: async () => new Promise((r) => (resolve = r)) });
  f.marker.set(id);
  const s = new SharePointSetupSession(f.client, 'u1', f.marker, () => id);
  const pending = s.refresh();
  const newer = '87654321-4321-4321-8321-cba987654321';
  f.marker.set(newer);
  resolve({ ...identity, requests: [receipt] });
  await pending;
  assert.equal(f.marker.get(), newer);
  assert.equal(s.getSnapshot().pending, newer);
  assert.equal(s.getSnapshot().uncertain, true);
  assert.equal(s.getSnapshot().receipt, null);
});
