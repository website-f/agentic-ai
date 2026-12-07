import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const code = ts.transpileModule(fs.readFileSync(new URL('../apps/web/src/offline/outbox.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
}).outputText;
const {
  emptyOutbox,
  enqueue: rawEnqueue,
  visibleOperations: rawVisible,
  offlineAccessAllowed,
  OFFLINE_ACCESS_MS,
  nextCommand,
  claim,
  settle,
  interrupted,
  sessionChanged,
  discardQueued: rawDiscard,
  permittedPayload,
} = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
const enqueue = (s, owner, id, payload) => rawEnqueue(s, owner, id, payload, 1);
const visibleOperations = (s) => rawVisible(s, 1);
const discardQueued = (s, id) => rawDiscard(s, id, 1);
const A = { tenantId: 'synthetic-tenant', userId: 'synthetic-staff-a' },
  B = { tenantId: 'synthetic-tenant', userId: 'synthetic-staff-b' };
const payload = () => ({
  kind: 'helpRequest',
  fields: { title: 'Synthetic printer check', category: 'DEVICE', priority: 'P3', detail: 'Synthetic test note' },
});
const ready = () => ({
  ...emptyOutbox(),
  enabled: true,
  appOpen: true,
  online: true,
  accessLease: { owner: A, verifiedAt: 0, expiresAt: OFFLINE_ACCESS_MS },
  session: { owner: A, expiresAt: 100, generation: 1 },
});
const queued = () => enqueue(ready(), A, 'operation-1', payload());
const outcome = (kind, extra = {}) => ({ kind, operationId: 'operation-1', owner: A, ...extra });
test('default has no sync permission', () => assert.equal(nextCommand(emptyOutbox(), 0), null));
test('offline draft stays queued; only foreground online valid session permits autosync', () => {
  for (const patch of [
    { online: false },
    { appOpen: false },
    { enabled: false },
    { session: null },
    { session: { owner: A, expiresAt: 0, generation: 1 } },
  ])
    assert.equal(nextCommand({ ...queued(), ...patch }, 1), null);
  assert.equal(nextCommand(queued(), 1).kind, 'send');
});
test('explicit submit locks one stable operation ID, no double enqueue', () => {
  const s = queued();
  assert.equal(enqueue(s, A, 'operation-1', payload()), s);
  assert.throws(() => enqueue(s, A, 'operation-1', { ...payload(), fields: { ...payload().fields, title: 'Changed' } }));
});
test('payload copied, original edits cannot alter queued operation', () => {
  const p = payload();
  const s = enqueue(ready(), A, 'operation-1', p);
  p.fields.title = 'Changed';
  assert.equal(s.operations[0].payload.fields.title, 'Synthetic printer check');
});
test('whitelist rejects approval/import/AI and arbitrary sensitive fields', () => {
  for (const p of [
    { kind: 'approval', fields: {} },
    { kind: 'ai', fields: {} },
    { kind: 'import', fields: {} },
    { ...payload(), password: 'x' },
    { ...payload(), fields: { ...payload().fields, payroll: 'x' } },
    { ...payload(), fields: { ...payload().fields, detail: 'password = synthetic' } },
  ])
    assert.equal(permittedPayload(p), false);
});
test('work note requires stable target and base version', () => {
  assert(permittedPayload({ kind: 'jobNote', targetId: 'job-test', baseVersion: 1, fields: { note: 'Synthetic progress' } }));
  assert(permittedPayload({ kind: 'jobNote', targetId: 'job-test', baseVersion: 0, fields: { note: 'Synthetic' } }));
  assert(!permittedPayload({ kind: 'jobNote', targetId: 'job-test', baseVersion: -1, fields: { note: 'Synthetic' } }));
  assert(!permittedPayload({ kind: 'jobNote', targetId: 'job-test', baseVersion: 0, fields: { note: 'x'.repeat(501) } }));
});
test('repeated sync triggers cannot claim another operation while one is sending', () => {
  const s = queued(),
    cmd = nextCommand(s, 1);
  const sending = claim(s, cmd, 1);
  assert.equal(nextCommand(sending, 1), null);
  assert.equal(claim(sending, cmd, 1), sending);
});
test('network timeout becomes reconcile-only, never blind resend', () => {
  const s = queued(),
    cmd = nextCommand(s, 1);
  const u = settle(claim(s, cmd, 1), cmd, outcome('unknown'));
  assert.equal(nextCommand(u, 1).kind, 'reconcile');
  assert.equal(discardQueued(u, 'operation-1').operations.length, 1);
});
test('lost response followed by receipt marks synced without second write', () => {
  const s = queued(),
    cmd = nextCommand(s, 1);
  let u = settle(claim(s, cmd, 1), cmd, outcome('unknown'));
  const rc = nextCommand(u, 1);
  u = settle(claim(u, rc, 1), rc, outcome('receipt', { receiptId: 'receipt-1' }));
  assert.equal(u.operations[0].state, 'synced');
  assert.equal(nextCommand(u, 1), null);
});
test('only reconciliation absence permits resend with SAME ID', () => {
  const s = queued(),
    cmd = nextCommand(s, 1);
  let u = settle(claim(s, cmd, 1), cmd, outcome('not-found'));
  assert.equal(u.operations[0].state, 'uncertain');
  const rc = nextCommand(u, 1);
  u = settle(claim(u, rc, 1), rc, outcome('not-found'));
  assert.equal(nextCommand(u, 1).operationId, 'operation-1');
  assert.equal(nextCommand(u, 1).kind, 'send');
});
test('conflict and rejection never overwrite or autoadjust version', () => {
  for (const kind of ['conflict', 'refused']) {
    const s = queued(),
      cmd = nextCommand(s, 1);
    const u = settle(claim(s, cmd, 1), cmd, outcome(kind));
    assert.equal(nextCommand(u, 1), null);
    assert.equal(u.operations[0].state, kind === 'conflict' ? 'conflict' : 'blocked');
  }
});
test('sign-out hides all payloads, stops sync and retains uncertain identity', () => {
  const s = queued(),
    cmd = nextCommand(s, 1);
  const out = sessionChanged(claim(s, cmd, 1), null);
  assert.deepEqual(visibleOperations(out), []);
  assert.equal(nextCommand(out, 1), null);
  assert.equal(out.operations[0].state, 'uncertain');
});
test('switch account cannot submit/read/reconcile previous account queue', () => {
  const s = sessionChanged(queued(), { owner: B, expiresAt: 100, generation: 2 });
  assert.deepEqual(visibleOperations(s), []);
  assert.equal(nextCommand(s, 1), null);
  assert.throws(() => enqueue(s, A, 'new', payload()));
});
test('tenant separation even with same staff ID', () => {
  const s = sessionChanged(queued(), { owner: { ...A, tenantId: 'other' }, expiresAt: 100, generation: 2 });
  assert.deepEqual(visibleOperations(s), []);
});
test('wrong owner or operation receipt refused', () => {
  const s = queued(),
    cmd = nextCommand(s, 1);
  const sending = claim(s, cmd, 1);
  assert.equal(settle(sending, cmd, outcome('receipt', { owner: B, receiptId: 'r' })), sending);
  assert.equal(settle(sending, cmd, outcome('receipt', { operationId: 'other', receiptId: 'r' })), sending);
});
test('late receipt cannot unlock new login generation', () => {
  const s = queued(),
    cmd = nextCommand(s, 1);
  const changed = sessionChanged(claim(s, cmd, 1), { owner: A, expiresAt: 100, generation: 2 });
  const u = settle(changed, cmd, outcome('receipt', { receiptId: 'r' }));
  assert.equal(u.operations[0].state, 'uncertain');
});
test('restart converts sending to uncertain not queued', () => {
  const s = queued(),
    cmd = nextCommand(s, 1);
  assert.equal(interrupted(claim(s, cmd, 1)).operations[0].state, 'uncertain');
});
test('discard allowed only unsent own queued work; no server delete', () => {
  assert.equal(discardQueued(queued(), 'operation-1').operations.length, 0);
  const s = queued(),
    cmd = nextCommand(s, 1);
  assert.equal(discardQueued(claim(s, cmd, 1), 'operation-1').operations.length, 1);
});

test('late old-account outcome cannot interrupt current account sending', () => {
  const first = queued(),
    a = nextCommand(first, 1);
  let s = sessionChanged(claim(first, a, 1), { owner: B, expiresAt: 100, generation: 2 });
  s = { ...s, accessLease: { owner: B, verifiedAt: 0, expiresAt: OFFLINE_ACCESS_MS } };
  s = enqueue(s, B, 'operation-b', payload());
  const b = nextCommand(s, 1);
  s = claim(s, b, 1);
  const result = settle(s, a, outcome('unknown'));
  assert.equal(result.operations.find((o) => o.id === 'operation-b').state, 'sending');
});
test('old-attempt response cannot overwrite newer reconciliation attempt', () => {
  let s = queued();
  const a = nextCommand(s, 1);
  s = settle(claim(s, a, 1), a, outcome('unknown'));
  const b = nextCommand(s, 1);
  s = claim(s, b, 1);
  s = settle(s, a, outcome('conflict'));
  assert.equal(s.operations[0].state, 'sending');
  assert.equal(s.operations[0].attempt, b.attempt);
});

test('bounded prototype queue refuses overflow without deleting unsynced work', () => {
  let s = ready();
  for (let n = 0; n < 50; n++) s = enqueue(s, A, `operation-${n}`, payload());
  assert.throws(() => enqueue(s, A, 'overflow', payload()));
  assert.equal(s.operations.length, 50);
});

test('72-hour offline lease boundary; no implicit token lifetime extension', () => {
  const s = queued();
  assert(offlineAccessAllowed(s.accessLease, A, OFFLINE_ACCESS_MS - 1));
  assert(!offlineAccessAllowed(s.accessLease, A, OFFLINE_ACCESS_MS));
  assert(!offlineAccessAllowed({ ...s.accessLease, expiresAt: OFFLINE_ACCESS_MS + 1 }, A, 1));
  assert.equal(nextCommand(s, 101), null);
});
test('expired local access hides and refuses editing but preserves unsynced work', () => {
  const s = queued();
  assert.deepEqual(rawVisible(s, OFFLINE_ACCESS_MS), []);
  assert.throws(() => rawEnqueue(s, A, 'new', payload(), OFFLINE_ACCESS_MS));
  assert.equal(s.operations.length, 1);
  assert.equal(s.operations[0].state, 'queued');
});
test('lease refuses another account, backwards clock, NaN and absent lease', () => {
  const s = ready();
  assert(!offlineAccessAllowed(s.accessLease, B, 1));
  assert(!offlineAccessAllowed(s.accessLease, A, -1));
  assert(!offlineAccessAllowed(s.accessLease, A, NaN));
  assert(!offlineAccessAllowed(null, A, 1));
});

test('NaN/Infinity session expiry cannot authorize sync', () => {
  for (const expiresAt of [NaN, Infinity, -Infinity]) {
    const s = queued();
    assert.equal(nextCommand({ ...s, session: { ...s.session, expiresAt } }, 1), null);
  }
});
test('expired local access cannot discard retained unsynced operations', () => {
  const s = queued();
  assert.equal(rawDiscard(s, 'operation-1', OFFLINE_ACCESS_MS).operations.length, 1);
});

test('expired offline lease blocks fresh sends but not metadata-only receipt reconciliation after online sign-in', () => {
  const s = queued(),
    cmd = nextCommand(s, 1);
  let u = settle(claim(s, cmd, 1), cmd, outcome('unknown'));
  u = { ...u, accessLease: { ...u.accessLease, expiresAt: 2 }, session: { ...u.session, expiresAt: 100 } };
  assert.equal(nextCommand(u, 3).kind, 'reconcile');
  assert.equal(visibleOperations({ ...u, accessLease: { ...u.accessLease, expiresAt: 1 } }).length, 0);
  assert.equal(nextCommand({ ...queued(), accessLease: { ...u.accessLease, expiresAt: 2 } }, 3), null);
});

test('nonfinite clock cannot authorize metadata reconciliation', () => {
  const s = queued(),
    cmd = nextCommand(s, 1),
    u = settle(claim(s, cmd, 1), cmd, outcome('unknown'));
  for (const now of [NaN, Infinity, -Infinity]) assert.equal(nextCommand(u, now), null);
});
