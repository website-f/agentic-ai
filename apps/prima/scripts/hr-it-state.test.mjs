import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const compile = (p) =>
  ts.transpileModule(fs.readFileSync(new URL('../apps/web/src/' + p, import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  }).outputText;
const url = (s) => 'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
const contract = url(compile('hr-it/contract.ts')),
  session = url(compile('it-manual/session.ts'));
const { createHrSession, hrMarker, decodeHrBoard, effectiveDelegations, reviewFingerprint } = await import(
  url(
    compile('hr-it/client.ts').replace("'./contract'", JSON.stringify(contract)).replace("'../it-manual/session'", JSON.stringify(session)),
  )
);
const id = '12345678-1234-4123-8123-123456789abc';
const empty = () => ({
  serviceId: 'hr-it-intake',
  userId: 'u1',
  configuration: 'ready',
  problems: [],
  trustedTenantId: null,
  bindingEnabled: false,
  directoryVerificationConfigured: false,
  capabilities: { canCreate: false, isHr: false, isLead: false, isManager: false, isCos: false },
  companies: [],
  subjects: [],
  executives: [],
  requests: [],
  delegations: [],
});
function fixture(over = {}) {
  let pending = null;
  const calls = [];
  const marker = { read: () => pending, write: (p) => (pending = p), remove: () => (pending = null), claim: (f) => f() };
  const good = (input) => ({
    serviceId: 'hr-it-intake',
    userId: 'u1',
    operationId: input.operationId,
    kind: input.kind ?? 'request',
    terminal: 'committed',
    recordId: 'r1',
    version: 1,
  });
  const call = async (a, i) => {
    calls.push({ a, i });
    if (over.call) return over.call(a, i, good);
    return good(i);
  };
  return {
    marker,
    calls,
    call,
    session: createHrSession(
      'u1',
      call,
      () => {},
      marker,
      () => id,
    ),
  };
}
test('owner and intake-only capability fail closed; empty ordinary board exposes no authority', () => {
  const b = empty();
  assert.equal(decodeHrBoard(b, 'u1').requests.length, 0);
  for (const patch of [
    { userId: 'other' },
    { bindingEnabled: true },
    { directoryVerificationConfigured: true },
    { capabilities: { ...b.capabilities, canCreate: 'yes' } },
  ])
    assert.throws(() => decodeHrBoard({ ...b, ...patch }, 'u1'));
});
test('HR operation adapter stores identity before send and transforms only verified service/owner/operation receipts', async () => {
  const f = fixture();
  await f.session.save('request', { subject: { kind: 'existing_user', id: 'private-id' } });
  assert.equal(f.calls[0].a, 'hrItCreate');
  assert.equal(f.calls[0].i.operationId, id);
  assert.equal('requestId' in f.calls[0].i, false);
  assert.equal(f.marker.read(), null);
  assert.equal(f.session.snapshot().phase, 'done');
  for (const patch of [{ serviceId: 'it-manual' }, { userId: 'other' }, { operationId: 'other' }, { kind: 'edit' }]) {
    const f = fixture({ call: async (a, i, good) => ({ ...good(i), ...patch }) });
    await f.session.save('request', {});
    assert.equal(f.session.snapshot().phase, 'uncertain');
    assert.ok(f.marker.read());
  }
});
test('lost result survives reload and blocks duplicate operations until exact owner receipt recovers', async () => {
  const f = fixture({
    call: async (a, i, good) => {
      if (a === 'hrItCreate') throw Error('lost');
      return good(i);
    },
  });
  await f.session.save('request', {});
  await f.session.save('request', {});
  assert.equal(f.calls.length, 1);
  f.session.dispose();
  const s = createHrSession(
    'u1',
    f.call,
    () => {},
    f.marker,
    () => id,
  );
  await s.recover();
  assert.equal(s.snapshot().phase, 'done');
  assert.equal(f.calls[1].a, 'hrItReceipt');
});
test('found:false and generic failures never clear an uncertain operation; terminal rejection or explicit tombstone can', async () => {
  for (const mode of ['missing', 'rejected', 'abandon']) {
    const f = fixture({
      call: async (a, i, good) => {
        if (a === 'hrItCreate') throw Error('dropped');
        if (mode === 'missing') return { ...good(i), found: false };
        return { ...good(i), terminal: 'rejected', recordId: null, version: null, message: 'Staged attempt not saved' };
      },
    });
    await f.session.save('request', {});
    if (mode === 'abandon') await f.session.cancelPending();
    else await f.session.recover();
    assert.equal(f.session.snapshot().phase, mode === 'missing' ? 'uncertain' : 'editing');
    assert.equal(!!f.marker.read(), mode === 'missing');
  }
});
test('all staged actions map to fixed allowlisted routes including collection separate from technical preparation', async () => {
  const { actions } = await import(contract);
  for (const [kind, action] of Object.entries(actions)) {
    const f = fixture({ call: async (a, i, good) => ({ ...good(i), kind }) });
    await f.session.save(kind, {});
    assert.equal(f.calls[0].a, action);
    assert.equal(f.session.snapshot().phase, 'done');
  }
  assert.notEqual(actions.collection, actions.technical);
});
test('recovery marker contains operation ID/kind only, scoped to actor and separate from manual IT', () => {
  const old = global.localStorage,
    m = new Map();
  global.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
  try {
    const a = hrMarker('u1');
    a.write({ requestId: id, kind: 'scope_review' });
    assert.deepEqual(JSON.parse([...m.values()][0]), { operationId: id, kind: 'scope_review' });
    assert.equal(hrMarker('u2').read(), null);
    assert.match([...m.keys()][0], /hr-it-intake/);
    m.set([...m.keys()][0], JSON.stringify({ operationId: id, kind: 'scope_review', upn: 'private' }));
    assert.throws(() => a.read());
  } finally {
    global.localStorage = old;
  }
});
test('delegation display status is insufficient: requires owner target task authority and live expiry', () => {
  const b = empty(),
    r = { id: 'r1', subject: { kind: 'existing_user', id: 's1' } };
  const d = {
    id: 'd1',
    requestId: 'r1',
    targetKey: 'existing_user:s1',
    delegateId: 'u1',
    status: 'approved',
    authorityCurrent: true,
    expiresAt: '2026-11-02T00:00:00Z',
  };
  b.delegations = [d];
  const now = Date.parse('2026-11-01T00:00:00Z');
  assert.equal(effectiveDelegations(b, r, now).length, 1);
  for (const patch of [
    { authorityCurrent: false },
    { delegateId: 'other' },
    { targetKey: 'existing_user:other' },
    { status: 'revoked' },
    { expiresAt: 'invalid' },
  ]) {
    b.delegations = [{ ...d, ...patch }];
    assert.equal(effectiveDelegations(b, r, now).length, 0);
  }
  assert.equal(effectiveDelegations(b, r, NaN).length, 0);
});
test('scope/version/authority changes alter immutable editor admission fingerprint', () => {
  const b = empty(),
    r = { id: 'r', version: 1, hash: 'a', can: { edit: true }, approvals: { dual: false }, setupProblems: [] };
  assert.notEqual(reviewFingerprint(b, r), reviewFingerprint(b, { ...r, version: 2 }));
  assert.notEqual(reviewFingerprint(b, r), reviewFingerprint({ ...b, trustedTenantId: 'changed' }, r));
});
import { HttpApi } from './http-test-loader.mjs';
function client() {
  const c = new HttpApi('https://synthetic.invalid');
  c.ready = async () => ({
    ms: { account: () => ({ homeAccountId: 'a', tenantId: 't', localAccountId: 'o' }), token: async () => 'token' },
  });
  return c;
}
test('HR transport uses pinned same-owner token and denies arbitrary apply/grant action', async () => {
  const old = global.fetch,
    c = client(),
    calls = [];
  global.fetch = async (path, options) => {
    calls.push({ path, options });
    return { ok: true, json: async () => (path.endsWith('/me') ? { user: { id: 'u1' } } : { serviceId: 'hr-it-intake', userId: 'u1' }) };
  };
  try {
    await c.hrItAct('u1', 'hrItBoard', {});
    assert.equal(calls.length, 2);
    assert.equal(calls[1].options.headers.authorization, 'Bearer token');
    await assert.rejects(c.hrItAct('u1', 'applyIdentity', {}));
    assert.equal(calls.length, 2);
  } finally {
    global.fetch = old;
  }
});
test('wrong/integration user and switching account never deliver HR scoped data or mutation result', async () => {
  const old = global.fetch;
  try {
    for (const mode of ['wrong', 'integration', 'before', 'after']) {
      const c = client();
      let selected = 'a',
        posts = 0;
      c.ready = async () => ({
        ms: {
          account: () => ({ homeAccountId: selected, tenantId: 't', localAccountId: 'o' }),
          token: async () => {
            if (mode === 'before') selected = 'b';
            return 'token';
          },
        },
      });
      global.fetch = async (path, options) => {
        if (options.method === 'POST') posts++;
        return {
          ok: true,
          json: async () => {
            if (path.endsWith('/me')) return { user: { id: mode === 'wrong' ? 'other' : 'u1', integration: mode === 'integration' } };
            if (mode === 'after') selected = 'b';
            return { serviceId: 'hr-it-intake', userId: 'u1' };
          },
        };
      };
      await assert.rejects(c.hrItAct('u1', 'hrItCreate', {}));
      assert.equal(posts, mode === 'after' ? 1 : 0);
    }
  } finally {
    global.fetch = old;
  }
});
