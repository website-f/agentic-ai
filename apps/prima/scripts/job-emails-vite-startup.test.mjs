// Transform/configuration tests only: no browser, listening socket or provider calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
const root = resolve(fileURLToPath(new URL('..', import.meta.url))),
  source = await readFile(resolve(root, 'scripts/job-emails-browser.mjs'), 'utf8');
const harness = source.match(/const harness = `([\s\S]*?)`;/)?.[1];
assert.ok(harness);
function config(dir) {
  const raw = source.match(/server = await createServer\((\{[^\n]+\})\);/)?.[1];
  assert.ok(raw);
  return Function('dir', 'root', 'resolve', `return (${raw})`)(dir, root, resolve);
}
test('actual mailbox harness owns its cache and explicitly prebundles both JSX runtimes', () => {
  const a = config('/tmp/synthetic-a'),
    b = config('/tmp/synthetic-b');
  assert.notEqual(a.cacheDir, b.cacheDir);
  assert.equal(a.cacheDir, resolve('/tmp/synthetic-a', '.vite-cache'));
  assert.deepEqual(a.optimizeDeps.include, ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime']);
  assert.deepEqual(a.optimizeDeps.entries, ['/tmp/synthetic-a/main.tsx']);
});
test('actual mailbox fixture and product imports pass Vite transform before navigation', async () => {
  const dir = await mkdtemp(resolve(root, '.mail-startup-'));
  let server;
  try {
    await writeFile(resolve(dir, 'main.tsx'), harness);
    const actual = config(dir);
    server = await createServer({
      ...actual,
      optimizeDeps: { ...actual.optimizeDeps, entries: [], noDiscovery: true, include: [] },
      server: { middlewareMode: true, hmr: false, preTransformRequests: false, fs: { allow: [root] } },
    });
    const result = await server.transformRequest('/main.tsx');
    assert.ok(result.code.includes('JobEmails'));
    const product = await server.transformRequest('/@fs/' + resolve(root, 'apps/web/src/connections/mail/job-emails.tsx'));
    assert.ok(product.code.includes('No emails attached yet.'));
    assert.doesNotMatch(product.code, /\/src\/App|\/src\/api\/|ItCleanup|ItMetrics/);
    for (const file of ['setup-request', 'job-emails-client']) {
      const dependency = await server.transformRequest('/@fs/' + resolve(root, `apps/web/src/connections/mail/${file}.ts`));
      assert.doesNotMatch(dependency.code, /from ["'][^"']*(?:App|api\/index|ItCleanup|ItMetrics)/);
    }
    assert.ok(source.indexOf("server.transformRequest('/main.tsx')") < source.indexOf('browser = await chromium.launch'));
    assert.ok(source.indexOf('server.waitForRequestsIdle()') < source.indexOf('browser = await chromium.launch'));
  } finally {
    await server?.close();
    await rm(dir, { recursive: true, force: true });
  }
});
test('failure diagnostics do not replace assertions, retry scenarios or weaken timeout', () => {
  for (const s of [
    'assert.deepEqual(errors, [])',
    "assert.equal(outside, 0, 'No request left the local test server')",
    'No emails attached yet.',
    'Synthetic mailbox failure diagnostics',
    "kind:'requestfailed'",
    "kind:'http'",
    'throw error;',
    'width: 390, height: 844',
  ])
    assert.ok(source.includes(s), s);
  assert.doesNotMatch(source, /setDefaultTimeout|setDefaultNavigationTimeout/);
});
