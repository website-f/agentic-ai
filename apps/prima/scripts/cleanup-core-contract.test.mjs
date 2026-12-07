import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';
const require = createRequire(import.meta.url),
  core = require(process.env.PRIMA_CLEANUP_CORE ?? '../packages/core/dist/index.js');
const compile = (p) =>
    ts.transpileModule(fs.readFileSync(new URL('../apps/web/src/' + p, import.meta.url), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
    }).outputText,
  url = (s) => 'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
const { decodeCleanupBoard, createCleanupSession, cleanupPayload } = await import(
  url(compile('it-cleanup/client.ts').replace("'../it-manual/session'", JSON.stringify(url(compile('it-manual/session.ts')))))
);
let seq = 0;
const uuid = () => `33333333-3333-4333-8333-${String(++seq).padStart(12, '0')}`;
async function fixture() {
  const now = '2026-11-01T14:00:00Z',
    ds = core.generateDataset({ today: '2026-11-01', now }),
    store = new core.MemoryStore(ds),
    svc = new core.PrimaService(store, () => now),
    exec = ds.users.find((u) => u.id === 'u-it-ex1'),
    lead = ds.users.find((u) => u.itRole === 'lead'),
    manager = ds.users.find((u) => u.id === 'u-it-mgr'),
    company = ds.companies[0].id;
  for (const u of [exec, lead, manager]) u.companyIds = [company];
  const made = await new core.ItManualService(store, () => now).create(exec, 'system', {
    requestId: uuid(),
    companyId: company,
    unitLabel: '',
    name: 'Synthetic demo sandbox',
    kind: 'other',
    note: 'Only a synthetic fixture',
  });
  assert.equal(made.terminal, 'committed');
  const board = async (u) => decodeCleanupBoard(await svc.itAct(u, 'cleanupBoard', {}), u.id),
    save = async (u, kind, payload) => {
      let pending = null;
      const session = createCleanupSession(
        u.id,
        (a, i) => svc.itAct(u, a, i),
        () => {},
        { read: () => pending, write: (p) => (pending = p), remove: () => (pending = null), claim: (fn) => fn() },
        uuid,
      );
      await session.save(kind, payload);
      return session.snapshot();
    };
  return { ds, store, svc, exec, lead, manager, board, save, id: made.recordId };
}
async function nominate(f) {
  const r = (await f.board(f.exec)).records.find((r) => r.id === f.id);
  assert.equal(r.canNominate, true);
  const out = await f.save(
    f.exec,
    'nominate',
    cleanupPayload(
      'nominate',
      r,
      { summary: 'Synthetic training-only record documented at creation', proof: 'Synthetic training register proof TEST-001' },
      false,
    ),
  );
  assert.equal(out.phase, 'done');
  return (await f.board(f.lead)).nominations.find((n) => n.recordId === f.id);
}
test('actual gateway nomination to distinct Lead archive and exact restoration preserves original ID', async () => {
  const f = await fixture(),
    original = JSON.stringify(await f.store.get('itAccounts', f.id));
  let n = await nominate(f);
  assert.equal(n.canArchive, true);
  assert.equal(
    (
      await f.save(
        f.lead,
        'decide',
        cleanupPayload(
          'decide',
          n,
          { classification: 'verified_demo', decision: 'archive', reason: 'Independent synthetic documentary evidence reviewed' },
          true,
        ),
      )
    ).phase,
    'done',
  );
  n = (await f.board(f.lead)).nominations.find((n) => n.recordId === f.id);
  assert.equal(n.canRestore, true);
  assert.equal(JSON.stringify(await f.store.get('itAccounts', f.id)), original);
  assert.equal(
    (await f.save(f.lead, 'restore', cleanupPayload('restore', n, { reason: 'Restore the exact original training entry' }, false))).phase,
    'done',
  );
  assert.equal(await f.store.itCleanupArchived('system', f.id), false);
});
test('actual Manager/creator cannot review; real provenance hold stays non-archivable', async () => {
  const f = await fixture();
  await nominate(f);
  for (const u of [f.manager, f.exec]) {
    const n = (await f.board(u)).nominations.find((n) => n.recordId === f.id);
    assert.equal(n.canDecide, false);
    assert.equal(n.canArchive, false);
  }
  let n = (await f.board(f.lead)).nominations.find((n) => n.recordId === f.id);
  assert.equal(
    (
      await f.save(
        f.lead,
        'decide',
        cleanupPayload(
          'decide',
          n,
          { classification: 'real', decision: 'hold', reason: 'Documentary evidence indicates real operational origin' },
          true,
        ),
      )
    ).phase,
    'done',
  );
  n = (await f.board(f.lead)).nominations.find((n) => n.recordId === f.id);
  assert.equal(n.canDecide, true);
  assert.equal(n.canArchive, false);
});
test('actual receipt-only recovery survives IT-role loss without board access', async () => {
  const f = await fixture(),
    r = (await f.board(f.exec)).records.find((r) => r.id === f.id);
  let pending = null,
    drop = true;
  const marker = { read: () => pending, write: (p) => (pending = p), remove: () => (pending = null), claim: (fn) => fn() },
    call = async (a, i) => {
      const out = await f.svc.itAct(f.exec, a, i);
      if (drop && a === 'cleanupNominate') {
        drop = false;
        throw Error('Synthetic lost response');
      }
      return out;
    };
  const s = createCleanupSession(f.exec.id, call, () => {}, marker, uuid);
  await s.save(
    'nominate',
    cleanupPayload(
      'nominate',
      r,
      { summary: 'Synthetic training-only record documented at creation', proof: 'Synthetic training register proof TEST-001' },
      false,
    ),
  );
  assert.equal(s.snapshot().phase, 'uncertain');
  f.exec.department = 'hr';
  await assert.rejects(f.board(f.exec));
  await s.recover();
  assert.equal(s.snapshot().phase, 'done');
  assert.equal(marker.read(), null);
});
