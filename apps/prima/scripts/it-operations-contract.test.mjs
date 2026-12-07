import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const compile = (p) =>
  ts.transpileModule(fs.readFileSync(new URL('../apps/web/src/' + p, import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  }).outputText;
const data = (s) => 'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
const display = data(compile('it-operations/display.ts'));
const { decodeOperationalBoard, billingSelection, effectiveRate } = await import(
  data(compile('it-operations/client.ts').replace("'./display'", JSON.stringify(display)))
);
const board = () => ({
  serviceId: 'it-manual',
  userId: 'u1',
  configuration: 'ready',
  canSetRates: false,
  canPrepareBill: true,
  canRecordHistory: true,
  canInspect: true,
  ratesVersion: 1,
  rentRule: { months: 36, noPriceMonthly: 300 },
  rateVersions: [
    { id: 'rate-1', version: 1, effectiveOn: '2026-11-01', currency: 'MYR', monthly: { LAPTOP: 15.15 }, byId: 'manager', at: '2026-11-01' },
  ],
  companies: [{ id: 'c1', name: 'Synthetic Company' }],
  jobs: [{ id: 'j1', title: 'Assigned inspection job' }],
  assets: [
    {
      id: 'a1',
      tag: 'SYN-1',
      model: 'Synthetic',
      kind: 'LAPTOP',
      ownerId: 'c1',
      status: 'in_use',
      billingVersion: 'asset-v1',
      billingEligible: true,
      buyingPrice: null,
      inspectionVersion: 0,
      inspectionReviewStatus: null,
      lastInspectionOn: null,
      nextInspectionOn: null,
      inspectionState: 'initial_check_needed',
      lastCondition: null,
    },
  ],
  bills: [],
  inspections: [],
});
test('operational owner identity/capabilities and unknown inspection are strictly decoded', () => {
  const b = board();
  assert.equal(decodeOperationalBoard(b, 'u1').assets[0].lastInspectionOn, null);
  for (const patch of [{ userId: 'u2' }, { canSetRates: 'yes' }, { ratesVersion: NaN }, { configuration: 'setup_required' }])
    assert.throws(() => decodeOperationalBoard({ ...b, ...patch }, 'u1'));
});
test('unconfigured rates, foreign/unlinked/ineligible assets and duplicates cannot preview a bill', () => {
  const b = board();
  for (const ids of [[], ['other'], ['a1', 'a1']]) assert.throws(() => billingSelection(b, 'c1', '2026-11', ids));
  assert.throws(() => billingSelection({ ...b, rateVersions: [] }, 'c1', '2026-11', ['a1']));
  for (const patch of [{ ownerId: 'unlinked' }, { billingEligible: false }, { status: 'spare' }, { kind: 'PHONE' }])
    assert.throws(() => billingSelection({ ...b, assets: [{ ...b.assets[0], ...patch }] }, 'c1', '2026-11', ['a1']));
});
test('preview binds exact asset hash and latest effective rate, computes decimal cents without fallback', () => {
  const b = board();
  const p = billingSelection(b, 'c1', '2026-11', ['a1']);
  assert.equal(p.totalCents, 1515);
  assert.deepEqual(p.assetRefs, [{ id: 'a1', version: 'asset-v1' }]);
  assert.equal(p.rate.id, 'rate-1');
  assert.equal(effectiveRate(b, '2026-10'), null);
  b.rateVersions.push({ ...b.rateVersions[0], id: 'future', version: 2, effectiveOn: '2026-12-01', monthly: { LAPTOP: 99 } });
  assert.equal(billingSelection(b, 'c1', '2026-11', ['a1']).totalCents, 1515);
  assert.equal(billingSelection(b, 'c1', '2026-12', ['a1']).totalCents, 9900);
});
test('malformed monetary snapshots never render valid bills or rates', () => {
  for (const value of [NaN, Infinity, Number.MAX_SAFE_INTEGER, -1, 1.001, '10']) {
    const b = board();
    b.rateVersions[0].monthly.LAPTOP = value;
    assert.throws(() => decodeOperationalBoard(b, 'u1'));
  }
});
const { ManualSession, manualMarker } = await import(data(compile('it-manual/session.ts')));
const id = '12345678-1234-4123-8123-123456789abc';
test('all operational kinds preserve identity through unknown outcome and exact receipt recovery', async () => {
  for (const kind of ['rental_rates', 'rental_bill', 'rental_history', 'asset_inspection']) {
    let pending = null;
    const marker = { read: () => pending, write: (x) => (pending = x), remove: () => (pending = null), claim: (f) => f() };
    let attempts = 0;
    const t = {
      save: async () => {
        attempts++;
        throw Error('lost');
      },
      receipt: async () => ({ serviceId: 'it-manual', requestId: id, kind, terminal: 'committed', recordId: 'r1', version: 1 }),
    };
    const s = new ManualSession(
      t,
      marker,
      () => {},
      () => id,
    );
    await s.save(kind, { private: 'not persisted' });
    assert.deepEqual(pending, { requestId: id, kind });
    await s.save(kind, {});
    assert.equal(attempts, 1);
    s.dispose();
    const restored = new ManualSession(
      t,
      marker,
      () => {},
      () => id,
    );
    await restored.recover();
    assert.equal(pending, null);
    assert.equal(restored.snapshot().phase, 'done');
  }
});
test('operational marker uses separate owner-scoped namespace without payload', () => {
  const old = global.localStorage;
  const m = new Map();
  global.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
  try {
    const a = manualMarker('owner', 'it-operations');
    a.write({ requestId: id, kind: 'rental_bill' });
    assert.deepEqual(a.read(), { requestId: id, kind: 'rental_bill' });
    assert.equal(manualMarker('owner').read(), null);
    assert.equal(manualMarker('other', 'it-operations').read(), null);
  } finally {
    global.localStorage = old;
  }
});
test('explicit legacy provenance is readable but never mistaken for a configured monetary snapshot', () => {
  const b = board();
  b.bills = [
    {
      id: 'old',
      companyId: 'c1',
      period: '2026-10',
      invoiceRef: 'OLD',
      total: 100000000,
      currency: null,
      source: 'legacy_unverified',
      rateId: null,
      rateVersion: null,
      lines: [],
      assetSnapshot: [],
    },
  ];
  assert.equal(decodeOperationalBoard(b, 'u1').bills[0].source, 'legacy_unverified');
  b.bills[0].source = 'configured_rates';
  assert.throws(() => decodeOperationalBoard(b, 'u1'));
});
