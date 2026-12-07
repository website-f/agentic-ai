import assert from 'node:assert/strict';
import { it, afterEach, mock } from 'node:test';
import * as catalog from '../src/release-catalog';
import { releaseState, assertReleaseCurrent } from '../src/release-state';
afterEach(() => mock.restoreAll());
it('concurrent diagnostics coalesce but completed success is never cached across requests', async () => {
  let n = 0,
    finish!: (v: any) => void;
  mock.method(catalog, 'releaseCatalogState', () => {
    n++;
    return new Promise((r) => {
      finish = r;
    });
  });
  const pool = {
    connect: async () => {
      throw Error('mocked');
    },
  };
  const a = releaseState(pool),
    b = releaseState(pool);
  assert.equal(a, b);
  assert.equal(n, 1);
  finish({ ready: true });
  assert.equal((await a).ready, true);
  const c = releaseState(pool);
  assert.equal(n, 2);
  finish({ ready: false });
  assert.equal((await c).ready, false);
});
it('catalog exceptions return only fixed codes and never imply provider verification', async () => {
  mock.method(catalog, 'releaseCatalogState', async () => {
    throw Error('sensitive synthetic cause');
  });
  const p = {
    connect: async () => {
      throw Error('mocked');
    },
  };
  const s = await releaseState(p);
  assert.equal(s.ready, false);
  assert.equal(s.providerVerified, false);
  assert.ok(!JSON.stringify(s).includes('sensitive'));
  await assert.rejects(assertReleaseCurrent(p), /Complete release SQL\/catalog/);
});
