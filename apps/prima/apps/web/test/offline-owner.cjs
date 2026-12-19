// Offline survey owner (staging, 16 Dec 2026): a staging View as session must not keep the person viewed as this
// phone's owner, or the offline screen greets the real user by a made-up person's name. Synthetic values only.
const fs = require('node:fs'),
  vm = require('node:vm'),
  assert = require('node:assert/strict'),
  path = require('node:path'),
  ts = require('typescript');
const src = fs.readFileSync(path.join(__dirname, '../src/survey/offline.ts'), 'utf8');
const js = ts.transpileModule(src, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

async function run(viewing) {
  const out = {};
  const stubs = {
    '@prima/core': { sha256Hex: async () => 'x' },
    '../api': { ApiError: class extends Error {}, api: {} },
    '../api/view-as': { viewAsTarget: () => viewing },
  };
  // No indexedDB here, so the module keeps what it remembers in memory.
  vm.runInNewContext(js, {
    exports: out,
    require: (id) => stubs[id] ?? {},
    console,
    setTimeout,
    clearTimeout,
    TextEncoder,
    TextDecoder,
    crypto: globalThis.crypto,
  });
  await out.rememberSetup({ user: { id: 'u-person-a', name: 'Person A' }, companies: [{ id: 'co-x' }] });
  return { owner: await out.lastOwner(), out };
}

(async () => {
  assert.equal((await run('u-made-up')).owner, null, 'nothing kept while viewing as someone');
  assert.equal(
    JSON.stringify((await run(null)).owner),
    JSON.stringify({ id: 'u-person-a', name: 'Person A' }),
    'own sign-in is kept as before',
  );
  // An owner kept before the fix (another person) is read by number and forgotten when someone else signs in.
  const { out } = await run(null);
  assert.equal(await out.ownerId(), 'u-person-a');
  await out.forgetOwner();
  assert.equal(await out.ownerId(), null, 'old owner forgotten');
  assert.equal(await out.lastOwner(), null);
  // App.tsx does this on every sign-in as yourself, before keeping your own setup.
  const app = fs.readFileSync(path.join(__dirname, '../src/App.tsx'), 'utf8');
  assert.match(app, /if \(kept && kept !== me\.user\.id\) await forgetOwner\(\)/);
  console.log('offline-owner: 6 checks passed');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
