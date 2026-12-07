import test from 'node:test';
import assert from 'node:assert/strict';
import { HttpApi } from './http-test-loader.mjs';
function client() {
  const api = new HttpApi('https://synthetic.invalid');
  api.ready = async () => ({ ms: { account: () => ({}), token: async () => 'synthetic-ms-token' } });
  api.token = 'synthetic-dev-token';
  return api;
}
test('review transport uses Microsoft bearer only and sends only requested route', async () => {
  const api = client(),
    calls = [];
  const prior = global.fetch;
  global.fetch = async (url, options) => {
    calls.push({ url, options });
    return {
      ok: true,
      json: async () =>
        url.endsWith('/me') ? { user: { id: 'u-fauzan', opsTier: 'ceo' } } : { enabled: false, ready: false, problems: [] },
    };
  };
  try {
    await api.itImportReviewRequest('GET', '/api/arisha/it-import');
    assert.equal(calls.length, 2);
    assert(calls.every((c) => c.options.headers.authorization === 'Bearer synthetic-ms-token'));
    assert(calls.every((c) => !c.options.body));
  } finally {
    global.fetch = prior;
  }
});
test('missing Microsoft account or empty token never falls back to dev bearer', async () => {
  for (const ms of [
    { account: () => null, token: async () => '' },
    { account: () => ({}), token: async () => '' },
  ]) {
    const api = client();
    api.ready = async () => ({ ms });
    const prior = global.fetch;
    let calls = 0;
    global.fetch = async () => {
      calls++;
      throw Error('unexpected');
    };
    try {
      await assert.rejects(() => api.itImportReviewRequest('POST', '/api/arisha/it-import/reviews', {}));
      assert.equal(calls, 0);
    } finally {
      global.fetch = prior;
    }
  }
});
test('another signed-in user and unapproved route are refused before mutation', async () => {
  const api = client(),
    prior = global.fetch;
  let calls = 0;
  global.fetch = async () => {
    calls++;
    return { ok: true, json: async () => ({ user: { id: 'other', opsTier: 'ceo' } }) };
  };
  try {
    await assert.rejects(() => api.itImportReviewRequest('POST', '/api/arisha/it-import/reviews', {}));
    assert.equal(calls, 1);
    await assert.rejects(() => api.itImportReviewRequest('POST', '/api/it/jobs', {}));
    assert.equal(calls, 1);
  } finally {
    global.fetch = prior;
  }
});
