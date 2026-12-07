import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const compile = (p) =>
  ts.transpileModule(fs.readFileSync(new URL('../apps/web/src/' + p, import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  }).outputText;
const data = (s) => 'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
const { ManualSession } = await import(data(compile('it-manual/session.ts')));
const id = '12345678-1234-4123-8123-123456789abc',
  receipt = {
    serviceId: 'it-manual',
    requestId: id,
    kind: 'system',
    terminal: 'committed',
    recordId: 'record-1',
    version: 1,
    userId: 'u1',
  };
function fixture(overrides = {}) {
  let pending = null;
  const calls = [];
  const marker = { read: () => pending, write: (x) => (pending = x), remove: () => (pending = null), claim: async (f) => f() };
  const transport = {
    save: async (input) => {
      calls.push(input);
      assert.equal(marker.read().requestId, id);
      return { ...receipt, kind: input.kind };
    },
    receipt: async (_id, kind) => ({ ...receipt, kind }),
    ...overrides,
  };
  return {
    marker,
    transport,
    calls,
    session: new ManualSession(
      transport,
      marker,
      () => {},
      () => id,
    ),
  };
}
test('records only operation identity before write; no external operation claim', async () => {
  const f = fixture();
  await f.session.save('guidance', { name: 'Synthetic', note: 'Never persisted' });
  assert.equal(f.calls.length, 1);
  assert.equal(f.marker.read(), null);
  assert.equal(f.session.snapshot().phase, 'done');
  assert.match(f.session.snapshot().message, /No external/);
});
test('lost create response survives reload, blocks another create and recovers exact receipt', async () => {
  const f = fixture({
    save: async () => {
      throw Error('lost');
    },
  });
  await f.session.save('intake', { personName: 'Synthetic private' });
  assert.deepEqual(f.marker.read(), { requestId: id, kind: 'intake' });
  assert.equal(f.session.snapshot().phase, 'uncertain');
  f.session.dispose();
  const next = new ManualSession(
    f.transport,
    f.marker,
    () => {},
    () => id,
  );
  await next.save('system', {});
  assert.equal(next.snapshot().phase, 'uncertain');
  await next.recover();
  assert.equal(next.snapshot().phase, 'done');
  assert.equal(f.marker.read(), null);
});
test('missing or mismatched receipt never clears uncertainty', async () => {
  for (const result of [{ ...receipt, found: false }, { ...receipt, requestId: 'other' }, {}]) {
    const f = fixture({
      save: async () => {
        throw Error('lost');
      },
      receipt: async () => result,
    });
    await f.session.save('system', {});
    await f.session.recover();
    assert.equal(f.session.snapshot().phase, 'uncertain');
    assert.equal(f.marker.read().requestId, id);
  }
});
test('double click creates one operation; disposed late response cannot overwrite UI', async () => {
  let resolve;
  const f = fixture({
    save: async (p) => {
      f.calls.push(p);
      return new Promise((r) => (resolve = r));
    },
  });
  const a = f.session.save('system', {});
  await f.session.save('system', {});
  assert.equal(f.calls.length, 1);
  f.session.dispose();
  resolve(receipt);
  await a;
  assert.equal(f.session.snapshot().receipt, null);
});
test('storage write/read or cross-tab claim failure refuses network save', async () => {
  for (const mode of ['write', 'readback', 'claim']) {
    const f = fixture();
    if (mode === 'write')
      f.marker.write = () => {
        throw Error('storage');
      };
    if (mode === 'readback') f.marker.write = () => {};
    if (mode === 'claim')
      f.marker.claim = async () => {
        throw Error('busy');
      };
    await f.session.save('system', {});
    assert.equal(f.calls.length, 0);
  }
});
test('unreadable previous marker cannot be bypassed and new tab marker cannot be overwritten', async () => {
  let writes = 0;
  const marker = {
    read: () => {
      throw Error('broken');
    },
    write: () => writes++,
    remove: () => {},
    claim: async (f) => f(),
  };
  const s = new ManualSession(
    {
      save: async () => {
        throw Error('must not call');
      },
      receipt: async () => null,
    },
    marker,
    () => {},
    () => id,
  );
  await s.save('system', {});
  assert.equal(writes, 0);
  assert.equal(s.snapshot().phase, 'uncertain');
  const f = fixture();
  f.marker.write({ requestId: id, kind: 'guidance' });
  await f.session.save('system', {});
  assert.equal(f.calls.length, 0);
  assert.equal(f.session.snapshot().pending.kind, 'guidance');
});
test('StrictMode remount restores recovery guard instead of remaining disposed', async () => {
  const f = fixture();
  f.session.dispose();
  f.session.start();
  await f.session.save('system', {});
  assert.equal(f.session.snapshot().phase, 'done');
});
test('newer pending identity cannot be retired by an older receipt', async () => {
  const f = fixture({
    save: async () => {
      f.marker.write({ requestId: '22345678-1234-4123-8123-123456789abc', kind: 'asset' });
      return receipt;
    },
  });
  await f.session.save('system', {});
  assert.equal(f.session.snapshot().phase, 'uncertain');
  assert.equal(f.marker.read().requestId, '22345678-1234-4123-8123-123456789abc');
});
import { HttpApi } from './http-test-loader.mjs';
function client() {
  const c = new HttpApi('https://synthetic.invalid');
  c.ready = async () => ({
    ms: { account: () => ({ homeAccountId: 'a', tenantId: 't', localAccountId: 'o' }), token: async () => 'synthetic' },
  });
  return c;
}
test('manual transport pins identity before POST and refuses arbitrary actions', async () => {
  const old = global.fetch,
    c = client(),
    calls = [];
  global.fetch = async (url, opts) => {
    calls.push({ url, opts });
    return { ok: true, json: async () => (url.endsWith('/me') ? { user: { id: 'u1' } } : receipt) };
  };
  try {
    await c.itManualAct('u1', 'createSystem', { requestId: id });
    assert.equal(calls.length, 2);
    assert.equal(calls[1].opts.headers.authorization, 'Bearer synthetic');
    await assert.rejects(c.itManualAct('u1', 'deleteEverything', {}));
    assert.equal(calls.length, 2);
  } finally {
    global.fetch = old;
  }
});
test('wrong or switching account refuses mutation before dispatch', async () => {
  const old = global.fetch;
  try {
    for (const mode of ['wrong', 'switch']) {
      const c = client();
      let posts = 0,
        selected = 'a';
      c.ready = async () => ({
        ms: {
          account: () => ({ homeAccountId: selected, tenantId: 't', localAccountId: 'o' }),
          token: async () => {
            if (mode === 'switch') selected = 'b';
            return 'token';
          },
        },
      });
      global.fetch = async (url, opts) => {
        if (opts.method === 'POST') posts++;
        return { ok: true, json: async () => ({ user: { id: 'other' } }) };
      };
      await assert.rejects(c.itManualAct('u1', 'createSystem', {}));
      assert.equal(posts, 0);
    }
  } finally {
    global.fetch = old;
  }
});

test('disposal before a deferred claim callback prevents marker and POST', async () => {
  const f = fixture();
  let enter;
  f.marker.claim = (fn) =>
    new Promise((resolve) => {
      enter = async () => resolve(await fn());
    });
  const saving = f.session.save('system', {});
  f.session.dispose();
  await enter();
  await saving;
  assert.equal(f.calls.length, 0);
  assert.equal(f.marker.read(), null);
});

test('account switch during response leaves result unaccepted for original-owner recovery', async () => {
  const c = client(),
    old = global.fetch;
  let selected = 'a';
  c.ready = async () => ({
    ms: { account: () => ({ homeAccountId: selected, tenantId: 't', localAccountId: 'o' }), token: async () => 'token' },
  });
  global.fetch = async (url) => ({
    ok: true,
    json: async () => {
      if (url.endsWith('/me')) return { user: { id: 'u1' } };
      selected = 'b';
      return receipt;
    },
  });
  try {
    await assert.rejects(c.itManualAct('u1', 'createSystem', { requestId: id }), /Sign-in changed/);
  } finally {
    global.fetch = old;
  }
});

test('validated durable terminal rejection retires identity for a corrected new attempt', async () => {
  const f = fixture({
    save: async (input) => ({
      ...receipt,
      kind: input.kind,
      terminal: 'rejected',
      recordId: null,
      version: null,
      message: 'Duplicate tag.',
    }),
  });
  await f.session.save('asset', {});
  assert.equal(f.session.snapshot().phase, 'editing');
  assert.equal(f.marker.read(), null);
  assert.match(f.session.snapshot().message, /Not saved.*Duplicate tag/);
});
test('rejection without exact kind, service or null record cannot clear pending operation', async () => {
  for (const patch of [{ kind: 'asset' }, { serviceId: 'other' }, { recordId: 'some-record' }]) {
    const f = fixture({ save: async () => ({ ...receipt, terminal: 'rejected', recordId: null, version: null, ...patch }) });
    await f.session.save('system', {});
    assert.equal(f.session.snapshot().phase, 'uncertain');
    assert.equal(f.marker.read().requestId, id);
  }
});
test('explicit safe abandon retires only a terminal tombstone; an existing commit is shown as saved', async () => {
  for (const committed of [false, true]) {
    const f = fixture({
      save: async () => {
        throw Error('dropped before response');
      },
      abandon: async () =>
        committed ? receipt : { ...receipt, terminal: 'rejected', recordId: null, version: null, message: 'Unresolved attempt cancelled.' },
    });
    await f.session.save('system', {});
    await f.session.cancelPending();
    assert.equal(f.marker.read(), null);
    assert.equal(f.session.snapshot().phase, committed ? 'done' : 'editing');
  }
});
test('failed abandon never clears the operation marker or permits a new write', async () => {
  const f = fixture({
    save: async () => {
      throw Error('lost');
    },
    abandon: async () => {
      throw Error('lost cancel response');
    },
  });
  await f.session.save('system', {});
  await f.session.cancelPending();
  assert.equal(f.marker.read().requestId, id);
  assert.equal(f.session.snapshot().phase, 'uncertain');
});
