import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const compile = (p) =>
    ts.transpileModule(fs.readFileSync(new URL('../apps/web/src/' + p, import.meta.url), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
    }).outputText,
  url = (s) => 'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
const { decodeCleanupBoard, createCleanupSession, cleanupPayload } = await import(
  url(compile('it-cleanup/client.ts').replace("'../it-manual/session'", JSON.stringify(url(compile('it-manual/session.ts')))))
);
const hash = 'a'.repeat(64),
  uuid = '12345678-1234-4123-8123-123456789abc',
  record = () => ({
    kind: 'system',
    id: 's1',
    label: 'Synthetic system',
    recordHash: hash,
    archived: false,
    archiveVersion: 0,
    provenance: 'unknown',
    canNominate: true,
    blockedReasons: [],
    dependencyCompleteness: 'complete',
  }),
  nomination = () => ({
    id: 'n1',
    kind: 'system',
    recordId: 's1',
    companyId: 'co1',
    recordHash: hash,
    creatorId: 'creator',
    originSummary: 'Synthetic documented origin',
    originProof: 'Synthetic documentary reference',
    nominatedById: 'author',
    at: '2026-11-01T00:00:00Z',
    version: 1,
    status: 'pending',
    classification: 'unknown',
    decision: null,
    history: [],
    canDecide: true,
    canArchive: true,
    canRestore: false,
    blockedReasons: [],
    activeArchive: null,
  }),
  board = () => ({
    serviceId: 'it-cleanup',
    userId: 'lead',
    configuration: 'ready',
    problems: [],
    scopeNotice: 'Existing scope only',
    records: [record()],
    nominations: [nomination()],
  });
test('owner/configuration/duplicate identity/capability fail closed', () => {
  assert.equal(decodeCleanupBoard(board(), 'lead').records.length, 1);
  for (const mutate of [
    (b) => (b.userId = 'other'),
    (b) => (b.configuration = 'setup_required'),
    (b) => b.records.push(record()),
    (b) => b.nominations.push(nomination()),
    (b) => (b.records[0].canNominate = 'yes'),
    (b) => (b.nominations[0].canArchive = 'yes'),
    (b) => (b.nominations[0].nominatedById = 'lead'),
    (b) => (b.nominations[0].creatorId = 'lead'),
  ]) {
    const b = board();
    mutate(b);
    assert.throws(() => decodeCleanupBoard(b, 'lead'));
  }
});
test('hold review never implies archive clearance; real/mixed cannot advertise archive', () => {
  const b = board();
  b.nominations[0].canArchive = false;
  b.nominations[0].blockedReasons = ['dependency_itJobs'];
  assert.equal(decodeCleanupBoard(b, 'lead').nominations[0].canDecide, true);
  assert.throws(() =>
    cleanupPayload('decide', b.nominations[0], { classification: 'verified_demo', decision: 'archive', reason: 'Proof read' }, true),
  );
  assert.equal(
    cleanupPayload('decide', b.nominations[0], { classification: 'unknown', decision: 'hold', reason: 'Need evidence' }, false).decision,
    'hold',
  );
  for (const classification of ['real', 'mixed']) {
    const b = board();
    b.nominations[0].classification = classification;
    assert.throws(() => decodeCleanupBoard(b, 'lead'));
  }
});
test('archive requires explicit documentary attestation and exact nomination version', () => {
  const n = nomination();
  assert.throws(() => cleanupPayload('decide', n, { classification: 'unknown', decision: 'archive', reason: 'Evidence' }, true));
  assert.throws(() => cleanupPayload('decide', n, { classification: 'verified_demo', decision: 'archive', reason: 'Evidence' }, false));
  assert.deepEqual(cleanupPayload('decide', n, { classification: 'verified_demo', decision: 'archive', reason: ' Evidence ' }, true), {
    nominationId: 'n1',
    expectedVersion: 1,
    classification: 'verified_demo',
    decision: 'archive',
    reason: 'Evidence',
    evidenceReviewed: true,
  });
});
test('restore binds active nomination version and exact source hash, not a guessed latest archive', () => {
  const b = board(),
    n = b.nominations[0];
  Object.assign(n, {
    status: 'archived',
    canDecide: false,
    canArchive: false,
    canRestore: true,
    activeArchive: { nominationId: 'n1', version: 3, recordHash: hash },
  });
  Object.assign(b.records[0], { archived: true, canNominate: false, archiveVersion: 3 });
  decodeCleanupBoard(b, 'lead');
  assert.deepEqual(cleanupPayload('restore', n, { reason: 'Restore reviewed record' }, false), {
    nominationId: 'n1',
    expectedVersion: 1,
    expectedArchiveVersion: 3,
    expectedHash: hash,
    reason: 'Restore reviewed record',
  });
  n.activeArchive.nominationId = 'old';
  assert.throws(() => decodeCleanupBoard(b, 'lead'));
  assert.throws(() => cleanupPayload('restore', n, { reason: 'Restore' }, false));
});
test('nomination preserves exact hash with trimmed documentary evidence and no classification grant', () => {
  const p = cleanupPayload('nominate', record(), { summary: ' Synthetic origin document ', proof: ' Synthetic origin reference ' }, false);
  assert.equal(p.expectedHash, hash);
  assert.equal(p.originProof, 'Synthetic origin reference');
  assert.equal(p.classification, undefined);
  assert.throws(() => cleanupPayload('nominate', record(), { summary: 'seed', proof: 'demo' }, false));
});
function fixture(reply) {
  let pending = null;
  const calls = [],
    marker = { read: () => pending, write: (p) => (pending = p), remove: () => (pending = null), claim: (fn) => fn() },
    call = async (a, i) => {
      calls.push({ a, i });
      return reply(a, i);
    },
    session = createCleanupSession(
      'lead',
      call,
      () => {},
      marker,
      () => uuid,
    );
  return { calls, marker, session, call };
}
const receipt = (i, extra = {}) => ({
  serviceId: 'it-cleanup',
  userId: 'lead',
  requestId: i.requestId,
  kind: 'nominate',
  terminal: 'committed',
  found: true,
  recordId: 'n1',
  version: 1,
  ...extra,
});
test('same-page repeat and another panel cannot dispatch a second unresolved mutation', async () => {
  let finish;
  const f = fixture((a, i) => new Promise((r) => (finish = () => r(receipt(i)))));
  const p = f.session.save('nominate', {});
  await f.session.save('nominate', {});
  await createCleanupSession('lead', f.call, () => {}, f.marker).save('nominate', {});
  assert.equal(f.calls.length, 1);
  finish();
  await p;
  assert.equal(f.marker.read(), null);
});
test('wrong owner/kind/service receipt retains pending identity', async () => {
  for (const bad of [{ userId: 'other' }, { kind: 'restore' }, { serviceId: 'it-manual' }, { requestId: 'other' }]) {
    const f = fixture((a, i) => receipt(i, bad));
    await f.session.save('nominate', {});
    assert.equal(f.session.snapshot().phase, 'uncertain');
    assert.equal(f.marker.read().requestId, uuid);
  }
});
test('reload lost response reconciles original UUID; missing receipt cannot clear marker', async () => {
  const f = fixture((a, i) =>
    a === 'cleanupNominate'
      ? Promise.reject(Error('Lost'))
      : a === 'cleanupReceipt'
        ? receipt(i, { found: false, terminal: null })
        : receipt(i, { terminal: 'rejected', recordId: null, version: null }),
  );
  await f.session.save('nominate', {});
  f.session.dispose();
  const s = createCleanupSession('lead', f.call, () => {}, f.marker);
  s.start();
  await s.recover();
  assert.equal(s.snapshot().phase, 'uncertain');
  assert.equal(f.calls[1].i.requestId, uuid);
  await s.cancelPending();
  assert.equal(f.calls[2].a, 'cleanupAbandon');
  assert.equal(f.marker.read(), null);
  assert.equal(s.snapshot().phase, 'editing');
});
test('delayed Web Lock after disposal sends no request', async () => {
  let release;
  const f = fixture((a, i) => receipt(i));
  f.marker.claim = (fn) => new Promise((r) => (release = () => r(fn())));
  const p = f.session.save('nominate', {});
  f.session.dispose();
  release();
  await p;
  assert.equal(f.calls.length, 0);
});
import { HttpApi } from './http-test-loader.mjs';
test('transport pins account and expected owner before mutation and rejects switch during response', async () => {
  const old = global.fetch,
    a = new HttpApi('https://synthetic.invalid');
  let id = 'a',
    calls = [];
  a.ready = async () => ({ ms: { account: () => ({ homeAccountId: id, tenantId: 't', localAccountId: id }) } });
  a.bearer = async () => 'synthetic';
  global.fetch = async (u) => {
    calls.push(u);
    return {
      ok: true,
      json: async () => (u.endsWith('/me') ? { user: { id: 'lead' } } : ((id = 'b'), { serviceId: 'it-cleanup', userId: 'lead' })),
    };
  };
  try {
    await assert.rejects(a.itCleanupAct('lead', 'cleanupNominate', {}), /Sign-in changed/);
    assert.equal(calls.length, 2);
    await assert.rejects(a.itCleanupAct('lead', 'deleteRecord', {}));
    assert.equal(calls.length, 2);
  } finally {
    global.fetch = old;
  }
});

test('incoherent source/archive capability and coercible configuration are rejected', () => {
  for (const mutate of [
    (b) => (b.configuration = ['ready']),
    (b) => (b.records[0].recordHash = 'b'.repeat(64)),
    (b) => {
      b.records[0].archived = true;
      b.records[0].canNominate = false;
    },
  ]) {
    const b = board();
    mutate(b);
    assert.throws(() => decodeCleanupBoard(b, 'lead'));
  }
  const b = board(),
    n = b.nominations[0];
  Object.assign(n, {
    status: 'archived',
    canDecide: false,
    canArchive: false,
    canRestore: true,
    activeArchive: { nominationId: n.id, version: 3, recordHash: hash },
  });
  Object.assign(b.records[0], { archived: true, canNominate: false, archiveVersion: 4 });
  assert.throws(() => decodeCleanupBoard(b, 'lead'));
  b.records[0].archiveVersion = 3;
  b.records[0].recordHash = 'b'.repeat(64);
  assert.throws(() => decodeCleanupBoard(b, 'lead'));
});

test('real/mixed hold cannot change prior classification even without archive', () => {
  for (const classification of ['real', 'mixed']) {
    const n = { ...nomination(), classification, canArchive: false };
    assert.throws(() => cleanupPayload('decide', n, { classification: 'unknown', decision: 'hold', reason: 'Reclassify' }, false));
    assert.equal(
      cleanupPayload('decide', n, { classification, decision: 'hold', reason: 'Retain provenance' }, false).classification,
      classification,
    );
  }
});

test('credentials and control characters are refused before network preparation', () => {
  for (const proof of ['Synthetic proof password=never-send', 'Synthetic proof\nsecond line', 'Bearer synthetic-secret'])
    assert.throws(() => cleanupPayload('nominate', record(), { summary: 'Synthetic training evidence exists', proof }, false));
});

test('source-changed hold or incomplete dependency archive capabilities are rejected', () => {
  for (const mutate of [
    (b) => {
      b.records[0].recordHash = 'b'.repeat(64);
      b.nominations[0].canArchive = false;
    },
    (b) => (b.records[0].dependencyCompleteness = 'unknown'),
    (b) => (b.nominations[0].blockedReasons = ['dependency_itJobs']),
  ]) {
    const b = board();
    mutate(b);
    assert.throws(() => decodeCleanupBoard(b, 'lead'));
  }
});
