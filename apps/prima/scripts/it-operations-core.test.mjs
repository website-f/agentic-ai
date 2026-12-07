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
  }).outputText;
const url = (s) => 'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
const { decodeOperationalBoard, billingSelection } = await import(
  url(compile('it-operations/client.ts').replace("'./display'", JSON.stringify(url(compile('it-operations/display.ts')))))
);
const { ManualSession } = await import(url(compile('it-manual/session.ts')));
let n = 20000;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const now = '2026-11-01T03:00:00Z';
function fixture(clearBills = false) {
  const ds = core.generateDataset({ today: '2026-11-01', now });
  if (clearBills) ds.itRentalBills = [];
  const store = new core.MemoryStore(ds),
    svc = new core.PrimaService(store, () => now),
    manager = ds.users.find((u) => u.id === 'u-it-mgr'),
    staff = ds.users.find((u) => u.id === 'u-it-ex1');
  return { ds, store, svc, manager, staff };
}
const actions = {
  rental_rates: 'setRentalRates',
  rental_bill: 'prepareRentalBill',
  rental_history: 'recordRentalHistory',
  asset_inspection: 'recordAssetInspection',
};
function session(f, u, lose = false) {
  let pending = null;
  const marker = { read: () => pending, write: (p) => (pending = p), remove: () => (pending = null), claim: (fn) => fn() };
  return new ManualSession(
    {
      save: async (e) => {
        const result = await f.svc.itAct(u, actions[e.kind], { ...e.payload, requestId: e.requestId });
        if (lose) throw Error('lost');
        return result;
      },
      receipt: (requestId, kind) => f.svc.itAct(u, 'operationalReceipt', { requestId, kind }),
      abandon: (requestId, kind) => f.svc.itAct(u, 'operationalAbandon', { requestId, kind }),
    },
    marker,
    () => {},
    uuid,
  );
}
test('unmodified dataset legacy bills decode explicitly unverified without blocking new operational board', async () => {
  const f = fixture();
  const raw = await f.svc.itAct(f.staff, 'operationalBoard', {}),
    b = decodeOperationalBoard(raw, f.staff.id);
  assert.ok(b.bills.every((x) => x.source === 'legacy_unverified'));
  assert.ok(b.assets.every((x) => x.inspectionState === 'initial_check_needed'));
  assert.equal(b.canSetRates, false);
  assert.equal(b.canPrepareBill, true);
});
test('Manager rates and staff billing frontend receipt/selection agree with actual core, immutable snapshot recovers once', async () => {
  const f = fixture(true);
  let s = session(f, f.manager);
  await s.save('rental_rates', {
    expectedVersion: 0,
    effectiveOn: '2026-11-01',
    currency: 'MYR',
    monthly: Object.fromEntries(['LAPTOP', 'DESKTOP', 'PHONE', 'TABLET', 'PRINTER', 'NETWORK', 'CCTV', 'OTHER'].map((k) => [k, 15.15])),
    evidence: 'Synthetic rate approval',
    note: 'Synthetic actual rates',
  });
  assert.equal(s.snapshot().phase, 'done');
  const b = decodeOperationalBoard(await f.svc.itAct(f.staff, 'operationalBoard', {}), f.staff.id),
    a = b.assets.find((a) => a.billingEligible);
  assert.ok(a);
  const preview = billingSelection(b, a.ownerId, '2026-11', [a.id]);
  s = session(f, f.staff, true);
  await s.save('rental_bill', {
    companyId: a.ownerId,
    period: '2026-11',
    invoiceRef: 'SYN-INV-1',
    rateId: preview.rate.id,
    assetRefs: preview.assetRefs,
    evidence: 'Synthetic billing selection',
  });
  assert.equal(s.snapshot().phase, 'uncertain');
  await s.recover();
  assert.equal(s.snapshot().phase, 'done');
  const latest = decodeOperationalBoard(await f.svc.itAct(f.staff, 'operationalBoard', {}), f.staff.id);
  assert.equal(latest.bills.length, 1);
  assert.equal(latest.bills[0].total, 15.15);
  assert.equal(latest.bills[0].paid, null);
  assert.equal(latest.bills[0].source, 'configured_rates');
});
test('inspection author records assigned-job evidence; board labels pending check and exact six calendar month date', async () => {
  const f = fixture();
  const b = decodeOperationalBoard(await f.svc.itAct(f.staff, 'operationalBoard', {}), f.staff.id);
  const a = b.assets.find((a) => a.status !== 'disposed');
  const job = b.jobs[0];
  assert.ok(job, 'Synthetic fixture must include assigned eligible job');
  const s = session(f, f.staff);
  await s.save('asset_inspection', {
    assetId: a.id,
    jobId: job.id,
    expectedVersion: a.inspectionVersion,
    inspectedOn: '2026-08-31',
    condition: 'attention',
    findings: 'Synthetic fan noise',
    evidence: 'Synthetic health checklist',
    followUp: 'Inspect cooling fan',
  });
  assert.equal(s.snapshot().phase, 'done');
  const updated = decodeOperationalBoard(await f.svc.itAct(f.staff, 'operationalBoard', {}), f.staff.id),
    record = updated.assets.find((x) => x.id === a.id);
  assert.equal(record.nextInspectionOn, '2027-02-28');
  assert.equal(record.inspectionReviewStatus, 'recorded_unreviewed');
  assert.equal(record.lastCondition, 'attention');
  assert.equal(updated.inspections[0].jobId, job.id);
});
