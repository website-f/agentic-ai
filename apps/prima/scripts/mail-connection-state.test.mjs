import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const compile = (p) =>
    ts.transpileModule(fs.readFileSync(new URL('../apps/web/src/' + p, import.meta.url), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
    }).outputText,
  url = (s) => 'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
const { MailConnectionSession } = await import(
  url(
    compile('connections/mail/connection-session.ts').replace(
      "'./setup-request'",
      JSON.stringify(url(compile('connections/mail/setup-request.ts'))),
    ),
  )
);
const tick = () => new Promise((r) => setTimeout(r, 0)),
  deferred = () => {
    let resolve, reject;
    const promise = new Promise((r, j) => {
      resolve = r;
      reject = j;
    });
    return { promise, resolve, reject };
  },
  uuid = '12345678-1234-4123-8123-123456789abc';
function fixture(extra = {}) {
  let id = null;
  const calls = [],
    marker = { get: () => id, set: (v) => (id = v), remove: () => (id = null), claim: (fn) => fn() },
    client = {
      status: async (owner, signal) => {
        calls.push({ kind: 'status', owner, signal });
        return { configured: false, keepDays: 30 };
      },
      setup: async (owner, id) => {
        calls.push({ kind: 'setup', owner, id });
        return { ticketRef: 'IT-SYN', ticketId: 'ticket-syn' };
      },
    };
  Object.assign(client, extra);
  return {
    calls,
    marker,
    client,
    get pending() {
      return id;
    },
    session: new MailConnectionSession('u1', client, marker),
  };
}
test('opening reads only Prima setup status and never marks mailbox verified', async () => {
  const f = fixture();
  assert.equal(f.calls.length, 0);
  f.session.start();
  await tick();
  assert.deepEqual(
    f.calls.map((x) => x.kind),
    ['status'],
  );
  assert.equal(f.session.snapshot().configured, false);
  assert.equal('providerVerified' in f.session.snapshot(), false);
});
test('server configured remains configuration only and no generic check is offered', async () => {
  const f = fixture({ status: async () => ({ configured: true, keepDays: 30 }) });
  f.session.start();
  await tick();
  await f.session.request();
  assert.equal(f.session.snapshot().configured, true);
  assert.equal(f.calls.length, 0);
});
test('cancelled and late previous status responses cannot resurrect configuration', async () => {
  const d = deferred(),
    f = fixture({ status: () => d.promise });
  f.session.start();
  f.session.cancelRead();
  d.resolve({ configured: true, keepDays: 30 });
  await tick();
  assert.equal(f.session.snapshot().configured, null);
  assert.equal(f.session.snapshot().phase, 'idle');
});
test('status error can be explicitly retried, without retained previous verification', async () => {
  let fail = true;
  const f = fixture({
    status: async () => {
      if (fail) throw Error('Private provider string');
      return { configured: false, keepDays: 30 };
    },
  });
  f.session.start();
  await tick();
  assert.equal(f.session.snapshot().failure, true);
  assert.equal(JSON.stringify(f.session.snapshot()).includes('Private'), false);
  fail = false;
  await f.session.refresh();
  assert.equal(f.session.snapshot().failure, false);
});
test('setup repeated click and confirmed same-screen repeat never create duplicate operations', async () => {
  const d = deferred(),
    f = fixture({
      setup: async (owner, id) => {
        f.calls.push({ kind: 'setup', owner, id });
        return d.promise;
      },
    });
  f.session.start();
  await tick();
  const first = f.session.request();
  await f.session.request();
  assert.equal(f.calls.filter((x) => x.kind === 'setup').length, 1);
  d.resolve({ ticketRef: 'IT-SYN', ticketId: 'id' });
  await first;
  await f.session.request();
  assert.equal(f.calls.filter((x) => x.kind === 'setup').length, 1);
  assert.equal(f.session.snapshot().ticketRef, 'IT-SYN');
});
test('lost setup response preserves UUID across reopen and reconciles same request only', async () => {
  let fail = true;
  const f = fixture({
    setup: async (owner, id) => {
      f.calls.push({ kind: 'setup', owner, id });
      if (fail) throw Error('Lost');
      return { ticketRef: 'IT-SYN', ticketId: 'id' };
    },
  });
  f.session.start();
  await tick();
  await f.session.request();
  const saved = f.pending;
  assert.ok(saved);
  f.session.dispose();
  fail = false;
  const newer = new MailConnectionSession('u1', f.client, f.marker);
  newer.start();
  await tick();
  assert.equal(newer.snapshot().pending, true);
  await newer.request();
  assert.deepEqual(
    f.calls.filter((x) => x.kind === 'setup').map((x) => x.id),
    [saved, saved],
  );
  assert.equal(f.pending, null);
});
test('unreadable/corrupt recovery storage blocks writes and never clears identity', async () => {
  for (const get of [
    () => {
      throw Error('Blocked');
    },
    () => 'not-a-uuid',
  ]) {
    const f = fixture();
    f.marker.get = get;
    f.session.start();
    await tick();
    await f.session.request();
    assert.equal(f.session.snapshot().storageBlocked, true);
    assert.equal(f.calls.filter((x) => x.kind === 'setup').length, 0);
  }
});
test('dispose before delayed cross-tab claim prevents POST and preserves safe recovery identity', async () => {
  const f = fixture();
  let claim;
  f.marker.claim = (fn) => new Promise((resolve) => (claim = () => resolve(fn())));
  f.session.start();
  await tick();
  const pending = f.session.request();
  f.session.dispose();
  claim();
  await pending;
  assert.equal(f.calls.filter((x) => x.kind === 'setup').length, 0);
  assert.ok(f.pending);
});

test('server open setup request survives reopened screen without offering duplicate submission', async () => {
  const f = fixture({
    status: async () => ({
      configured: false,
      keepDays: 30,
      setupReason: 'StorageNotReady',
      setupRequest: { ticketId: 'saved', ticketRef: 'IT-EXISTING', status: 'open' },
    }),
  });
  f.session.start();
  await tick();
  assert.equal(f.session.snapshot().ticketRef, 'IT-EXISTING');
  assert.equal(f.session.snapshot().setupReason, 'StorageNotReady');
  await f.session.request();
  assert.equal(f.calls.length, 0);
});

test('explicit null retires closed setup status, while older omitted field preserves known receipt', async () => {
  let request = { ticketId: 'saved', ticketRef: 'IT-OLD', status: 'open' };
  const f = fixture({ status: async () => ({ configured: false, keepDays: 30, setupReason: 'StorageNotReady', setupRequest: request }) });
  f.session.start();
  await tick();
  request = null;
  await f.session.refresh();
  assert.equal(f.session.snapshot().ticketRef, null);
  await f.session.request();
  assert.equal(f.calls.filter((c) => c.kind === 'setup').length, 1);
  f.client.status = async () => ({ configured: false, keepDays: 30 });
  await f.session.refresh();
  assert.equal(f.session.snapshot().ticketRef, 'IT-SYN');
});
test('refresh drops old setup reason immediately and failure never restores it', async () => {
  const f = fixture({ status: async () => ({ configured: true, keepDays: 30, setupReason: 'ReadyForSelectedPreview' }) });
  f.session.start();
  await tick();
  const d = deferred();
  f.client.status = () => d.promise;
  const p = f.session.refresh();
  assert.equal(f.session.snapshot().setupReason, undefined);
  d.reject(Error('unavailable'));
  await p;
  assert.equal(f.session.snapshot().setupReason, undefined);
  assert.equal(f.session.snapshot().configured, null);
});
