// Transform-only regression. Does not launch a browser or contact any provider.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
const root = resolve(fileURLToPath(new URL('..', import.meta.url))),
  source = await readFile(resolve(root, 'scripts/website-policy-browser-smoke.mjs'), 'utf8'),
  ui = source.match(/const ui\s*=\s*`([\s\S]*?)`;/)?.[1];
assert.ok(ui, 'Actual browser harness synthetic UI must exist');
async function transform(code) {
  const dir = await mkdtemp(resolve(root, '.website-transform-'));
  let server;
  try {
    server = await createServer({
      configFile: false,
      root,
      cacheDir: resolve(dir, '.cache'),
      logLevel: 'silent',
      optimizeDeps: { noDiscovery: true, include: [] },
      server: { middlewareMode: true, hmr: false },
      plugins: [
        {
          name: 'actual-harness-transform-probe',
          enforce: 'pre',
          resolveId(id) {
            if (id === '\0review-synthetic-ui') return id;
          },
          load(id) {
            if (id === '\0review-synthetic-ui') return code;
          },
        },
      ],
    });
    return await server.transformRequest('\0review-synthetic-ui');
  } finally {
    await server?.close();
    await rm(dir, { recursive: true, force: true });
  }
}
test('actual website harness virtual UI passes Vite parsing and import analysis without a JSX loader', async () => {
  const result = await transform(ui);
  assert.ok(result?.code.includes('ErrorNotice'));
  assert.ok(result.code.includes('createElement'));
  assert.doesNotMatch(result.code, /<p role=/);
});
test('regression catches original JSX-in-extensionless-virtual-module failure', async () => {
  const old = ui.replace("React.createElement('p',{role:'alert'},error)", '<p role="alert">{error}</p>');
  assert.notEqual(old, ui);
  await assert.rejects(transform(old), /invalid JS syntax|Failed to parse source|Expression expected|Unexpected token/);
});
test('all existing website behavioral assertions remain in the repaired harness', () => {
  for (const text of [
    'assert.equal(await confirm.isDisabled(),true)',
    "assert.equal(await comment.inputValue(),'')",
    "note:'Reviewed replacement synthetic fix',version:3",
    'window.__writes[1].version),0',
    "window.__writes[1].action),'reopen'",
    'assert.deepEqual(errors,[])',
  ])
    assert.ok(source.includes(text), text);
  assert.ok(source.includes("server.transformRequest('\\0review-synthetic-ui')"));
  assert.ok(source.includes('for(const viewport of[{width:1440,height:1000},{width:390,height:844}])'));
});
