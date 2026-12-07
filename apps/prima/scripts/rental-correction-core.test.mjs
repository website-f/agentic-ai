import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import ts from 'typescript';
const core = createRequire(import.meta.url)(process.env.PRIMA_REVIEWED_CORE_MODULE || path.resolve('packages/core/dist/index.js'));
const compile = (p) =>
    ts.transpileModule(fs.readFileSync(new URL('../apps/web/src/' + p, import.meta.url), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
    }).outputText,
  url = (s) => 'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
const { decodeRentalCorrectionBoard, createRentalSession, replacementEstimate } = await import(
  url(
    compile('rental-correction/client.ts')
      .replace("'../it-manual/session'", JSON.stringify(url(compile('it-manual/session.ts'))))
      .replace("'./contract'", JSON.stringify(url(compile('rental-correction/contract.ts')))),
  )
);
const now = '2026-11-01T10:00:00Z';
let n = 70000;
const uuid = () => `11111111-1111-4111-8111-${String(++n).padStart(12, '0')}`;
async function fresh() {
  const ds = core.generateDataset({ today: '2026-11-01', now });
  ds.itRentalBills = [];
  const u = ds.users.find((x) => x.id === 'u-it-ex1'),
    mgr = ds.users.find((x) => x.id === 'u-it-mgr'),
    fd = ds.users.find((x) => x.id === 'u-fd'),
    a = ds.itAssets[0];
  a.ownerId = ds.companies[0].id;
  a.status = 'in_use';
  for (const x of [u, mgr, fd]) x.companyIds = [a.ownerId];
  const store = new core.MemoryStore(ds),
    svc = new core.PrimaService(store, () => now);
  const rate = await svc.itAct(mgr, 'setRentalRates', {
    requestId: uuid(),
    expectedVersion: 0,
    effectiveOn: '2026-11-01',
    currency: 'MYR',
    monthly: { [a.kind]: 100 },
    evidence: 'Synthetic rate evidence',
    note: 'Synthetic recorded rate',
  });
  assert.equal(rate.terminal, 'committed');
  const saved = await svc.itAct(u, 'prepareRentalBill', {
    requestId: uuid(),
    companyId: a.ownerId,
    period: '2026-11',
    invoiceRef: 'ORIGINAL-UI',
    rateId: rate.recordId,
    assetRefs: [{ id: a.id, version: core.assetBillingVersion(a) }],
    evidence: 'Synthetic original bill',
  });
  assert.equal(saved.terminal, 'committed');
  return { ds, u, mgr, fd, a, store, svc, original: ds.itRentalBills[0] };
}
const board = async (f, u = f.u) => decodeRentalCorrectionBoard(await f.svc.itAct(u, 'rentalCorrectionBoard', {}), u.id);
function session(f, u = f.u, lose = false) {
  let pending = null;
  const marker = { read: () => pending, write: (p) => (pending = p), remove: () => (pending = null), claim: (fn) => fn() };
  return createRentalSession(
    u.id,
    async (a, i) => {
      const r = await f.svc.itAct(u, a, i);
      if (lose && a === 'rentalCorrectionPropose') throw Error('Lost response');
      return r;
    },
    () => {},
    marker,
    uuid,
  );
}
async function propose(f, u = f.u, lose = false) {
  const b = await board(f, u),
    p = replacementEstimate(b, f.original.id, b.rates[0].id, [f.a.id]),
    s = session(f, u, lose);
  await s.save('propose', {
    originalId: p.original.id,
    expectedOriginalHash: p.original.expectedHash,
    rateId: p.rate.id,
    assetRefs: p.refs,
    invoiceRef: 'REPLACEMENT-UI',
    reason: 'Synthetic correction',
    evidence: 'Synthetic comparison evidence',
  });
  if (lose) {
    assert.equal(s.snapshot().phase, 'uncertain');
    await s.recover();
  }
  assert.equal(s.snapshot().phase, 'done');
  return s.snapshot().receipt.recordId;
}
async function review(f, u, id, kind, decision = 'approve') {
  const b = await board(f, u),
    r = b.requests.find((x) => x.request.id === id),
    s = session(f, u);
  await s.save(kind, { id, expectedHash: r.request.hash, expectedRevision: r.revision, decision, note: 'Synthetic independent review' });
  return s;
}
test('real-core owner-scoped adapter completes separate IT/Manager/Finance review and exact replacement reference', async () => {
  const f = await fresh(),
    original = JSON.stringify(f.original),
    id = await propose(f, f.u, true);
  assert.equal(f.ds.itRentalCorrectionRequests.length, 1);
  assert.equal((await review(f, f.mgr, id, 'manager_review')).snapshot().phase, 'done');
  assert.equal((await review(f, f.fd, id, 'finance_review')).snapshot().phase, 'done');
  const b = await board(f, f.fd),
    r = b.replacements[0];
  assert.equal(b.bills[0].replacementId, r.replacement.id);
  assert.equal(b.bills[0].canPropose, false);
  const s = session(f, f.fd);
  await s.save('payment', { replacementId: r.replacement.id, expectedHash: r.expectedHash, ref: 'ACTUAL-REFERENCE-ONLY' });
  assert.equal(s.snapshot().phase, 'done');
  assert.equal(JSON.stringify(f.original), original);
  const displayed = (await f.svc.itAct(f.fd, 'operationalBoard', {})).bills;
  assert.equal(displayed.length, 1);
  assert.equal(displayed[0].originalBillId, f.original.id);
  assert.equal(displayed[0].correctionReplacementId, r.replacement.id);
  assert.equal(displayed[0].paid.ref, 'ACTUAL-REFERENCE-ONLY');
});
test('actual Manager requester cannot selfcheck; Finance cannot jump ahead; stale state is terminal rejected', async () => {
  const f = await fresh(),
    id = await propose(f, f.mgr);
  assert.equal((await board(f, f.mgr)).requests[0].canManagerReview, false);
  assert.equal((await review(f, f.mgr, id, 'manager_review')).snapshot().receipt.terminal, 'rejected');
  assert.equal((await review(f, f.fd, id, 'finance_review')).snapshot().receipt.terminal, 'rejected');
});
test('actual updated asset invalidates review and current scope loss hides all original/request data', async () => {
  const f = await fresh(),
    id = await propose(f);
  f.a.model = 'Changed after request';
  assert.equal((await review(f, f.mgr, id, 'manager_review')).snapshot().receipt.terminal, 'rejected');
  f.u.companyIds = [];
  const b = await board(f);
  assert.equal(b.bills.length, 0);
  assert.equal(b.requests.length, 0);
  assert.equal(b.assets.length, 0);
});
test('real-core paid or historical bill is blocked before frontend proposal preview', async () => {
  for (const mode of ['paid', 'historical']) {
    const f = await fresh();
    if (mode === 'paid') await f.svc.itRentPaid(f.fd, f.original.id, 'ACTUAL-PAYMENT-REFERENCE');
    else f.original.source = 'historical_record';
    const b = await board(f);
    assert.equal(b.bills[0].canPropose, false);
    assert.throws(() => replacementEstimate(b, f.original.id, b.rates[0].id, [f.a.id]));
  }
});
