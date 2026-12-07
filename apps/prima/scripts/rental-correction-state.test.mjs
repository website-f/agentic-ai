import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const compile = (p) =>
    ts.transpileModule(fs.readFileSync(new URL('../apps/web/src/' + p, import.meta.url), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
    }).outputText,
  url = (s) => 'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
const contract = url(compile('rental-correction/contract.ts')),
  session = url(compile('it-manual/session.ts'));
const { decodeRentalCorrectionBoard, createRentalSession, replacementEstimate, rentalFingerprint } = await import(
  url(
    compile('rental-correction/client.ts')
      .replace("'../it-manual/session'", JSON.stringify(session))
      .replace("'./contract'", JSON.stringify(contract)),
  )
);
const hash = 'a'.repeat(64),
  uuid = '12345678-1234-4123-8123-123456789abc';
const board = () => ({
  serviceId: 'it-rental-correction',
  userId: 'u1',
  configuration: 'ready',
  problems: [],
  scopeNotice: 'Scoped',
  capabilities: { canPropose: true, isManager: false, isFinance: false },
  bills: [
    {
      id: 'b1',
      companyId: 'c1',
      period: '2026-11',
      invoiceRef: 'INV-1',
      total: 100,
      source: 'configured_rates',
      paid: false,
      expectedHash: hash,
      canPropose: true,
      blockedReason: null,
      replacementId: null,
    },
  ],
  assets: [{ id: 'a1', companyId: 'c1', tag: 'A1', kind: 'LAPTOP', status: 'in_use', billingVersion: hash }],
  rates: [{ id: 'rate1', version: 1, effectiveOn: '2026-11-01', currency: 'MYR', monthly: { LAPTOP: 100 } }],
  requests: [],
  replacements: [],
});
test('board validates owner, exact capabilities, protected readiness and money', () => {
  assert.equal(decodeRentalCorrectionBoard(board(), 'u1').bills.length, 1);
  for (const p of [
    { userId: 'other' },
    { capabilities: { canPropose: 'yes', isManager: false, isFinance: false } },
    { configuration: 'setup_required' },
  ])
    assert.throws(() => decodeRentalCorrectionBoard({ ...board(), ...p }, 'u1'));
  for (const total of [NaN, Infinity, -1, 0.001]) {
    const b = board();
    b.bills[0].total = total;
    assert.throws(() => decodeRentalCorrectionBoard(b, 'u1'));
  }
});
test('estimate binds exact bill, rate and eligible company asset versions; absent rates are not free', () => {
  const b = board(),
    p = replacementEstimate(b, 'b1', 'rate1', ['a1']);
  assert.equal(p.cents, 10000);
  assert.deepEqual(p.refs, [{ id: 'a1', version: hash }]);
  for (const ids of [[], ['a1', 'a1'], ['foreign']]) assert.throws(() => replacementEstimate(b, 'b1', 'rate1', ids));
  b.assets[0].companyId = 'other';
  assert.throws(() => replacementEstimate(b, 'b1', 'rate1', ['a1']));
  b.assets[0].companyId = 'c1';
  delete b.rates[0].monthly.LAPTOP;
  assert.throws(() => replacementEstimate(b, 'b1', 'rate1', ['a1']));
  b.rates[0].monthly.LAPTOP = 0;
  assert.equal(replacementEstimate(b, 'b1', 'rate1', ['a1']).cents, 0);
});
test('superseded, paid and stale effective rates cannot create replacement preview', () => {
  for (const patch of [{ replacementId: 'replacement1' }, { paid: true }, { canPropose: false }]) {
    const b = board();
    Object.assign(b.bills[0], patch);
    assert.throws(() => replacementEstimate(b, 'b1', 'rate1', ['a1']));
  }
  const b = board();
  b.rates.push({ ...b.rates[0], id: 'rate2', version: 2 });
  assert.throws(() => replacementEstimate(b, 'b1', 'rate1', ['a1']));
  assert.equal(replacementEstimate(b, 'b1', 'rate2', ['a1']).cents, 10000);
});
function fixture(call) {
  let pending = null;
  const calls = [],
    marker = { read: () => pending, write: (p) => (pending = p), remove: () => (pending = null), claim: (fn) => fn() };
  const wire = async (a, i) => {
    calls.push({ a, i });
    return call(a, i);
  };
  return {
    marker,
    calls,
    wire,
    session: createRentalSession(
      'u1',
      wire,
      () => {},
      marker,
      () => uuid,
    ),
  };
}
const receipt = (i, kind = 'payment', extra = {}) => ({
  serviceId: 'it-rental-correction',
  userId: 'u1',
  requestId: i.requestId,
  kind,
  terminal: 'committed',
  recordId: 'record1',
  version: 1,
  ...extra,
});
test('payment transport uses exact replacement identity/hash only and retires matched receipt', async () => {
  const f = fixture((a, i) => receipt(i));
  await f.session.save('payment', { replacementId: 'r1', expectedHash: hash, ref: 'Actual bank reference' });
  assert.equal(f.calls[0].a, 'rentalCorrectionRecordPayment');
  assert.equal(f.calls[0].i.replacementId, 'r1');
  assert.equal(f.calls[0].i.expectedHash, hash);
  assert.equal(f.marker.read(), null);
  assert.equal(f.session.snapshot().phase, 'done');
});
test('lost response persists minimal identity; reopen does not submit again; unknown receipt is not clearable', async () => {
  const f = fixture((a, i) => {
    if (a === 'rentalCorrectionRecordPayment') throw Error('Lost');
    return receipt(i, 'payment', { found: false });
  });
  await f.session.save('payment', {});
  assert.deepEqual(Object.keys(f.marker.read()).sort(), ['kind', 'requestId']);
  f.session.dispose();
  const s = createRentalSession('u1', f.wire, () => {}, f.marker);
  await s.recover();
  assert.equal(s.snapshot().phase, 'uncertain');
  assert.equal(f.calls.length, 2);
  assert.ok(f.marker.read());
});
test('wrong owner/kind/service cannot retire marker; explicit abandon requires terminal tombstone', async () => {
  for (const extra of [{ userId: 'other' }, { kind: 'propose' }, { serviceId: 'it-manual' }]) {
    const f = fixture((a, i) => receipt(i, 'payment', extra));
    await f.session.save('payment', {});
    assert.equal(f.session.snapshot().phase, 'uncertain');
    assert.ok(f.marker.read());
  }
  const f = fixture((a, i) =>
    a === 'rentalCorrectionAbandon'
      ? receipt(i, 'payment', { terminal: 'rejected', recordId: null, version: null })
      : Promise.reject(Error('Uncertain')),
  );
  await f.session.save('payment', {});
  await f.session.cancelPending();
  assert.equal(f.calls.at(-1).a, 'rentalCorrectionAbandon');
  assert.equal(f.marker.read(), null);
  assert.equal(f.session.snapshot().phase, 'editing');
});
test('immutable review fingerprint changes with owner, capabilities, hash, rates or asset version', () => {
  const b = board(),
    before = rentalFingerprint(b);
  for (const p of [
    { userId: 'u2' },
    { capabilities: { ...b.capabilities, isFinance: true } },
    { assets: [{ ...b.assets[0], billingVersion: 'b'.repeat(64) }] },
  ])
    assert.notEqual(rentalFingerprint({ ...b, ...p }), before);
});
import { HttpApi } from './http-test-loader.mjs';
test('rental transport pins owner and token before mutation and denies late switched receipts', async () => {
  const old = global.fetch;
  try {
    for (const mode of ['good', 'wrong', 'early-switch', 'late-switch']) {
      const c = new HttpApi('https://synthetic.invalid');
      let selected = 'a',
        posts = 0;
      c.ready = async () => ({
        ms: {
          account: () => ({ homeAccountId: selected, tenantId: 't', localAccountId: 'o' }),
          token: async () => {
            if (mode === 'early-switch') selected = 'b';
            return 'synthetic';
          },
        },
      });
      global.fetch = async (path, options) => ({
        ok: true,
        json: async () => {
          assert.equal(options.headers.authorization, 'Bearer synthetic');
          if (path.endsWith('/me')) return { user: { id: mode === 'wrong' ? 'other' : 'u1' } };
          posts++;
          if (mode === 'late-switch') selected = 'b';
          return { serviceId: 'it-rental-correction', userId: 'u1' };
        },
      });
      if (mode === 'good')
        await c.itFinanceAct('u1', 'rentalCorrectionRecordPayment', { replacementId: 'r1', expectedHash: hash, ref: 'Reference' });
      else await assert.rejects(c.itFinanceAct('u1', 'rentalCorrectionRecordPayment', {}));
      assert.equal(posts, ['good', 'late-switch'].includes(mode) ? 1 : 0);
    }
  } finally {
    global.fetch = old;
  }
});
test('rental transport refuses arbitrary action names without network', async () => {
  const c = new HttpApi('https://synthetic.invalid');
  await assert.rejects(c.itFinanceAct('u1', 'rentPaid', {}), /Unsupported/);
});
test('same-tab recovery and editor share a held claim; no second POST or marker retirement during uncertain receipt', async () => {
  let pending = { requestId: uuid, kind: 'payment' },
    locked = false,
    release,
    lookups = 0,
    writes = 0;
  const marker = {
    read: () => pending,
    write: (p) => (pending = p),
    remove: () => (pending = null),
    claim: async (fn) => {
      if (locked) throw Error('Another operation holds the claim');
      locked = true;
      try {
        return await fn();
      } finally {
        locked = false;
      }
    },
  };
  const call = async (a, i) => {
    if (a === 'rentalCorrectionReceipt') {
      lookups++;
      await new Promise((r) => (release = r));
      return receipt(i);
    }
    writes++;
    return receipt(i);
  };
  const recovery = createRentalSession('u1', call, () => {}, marker),
    editor = createRentalSession('u1', call, () => {}, marker);
  const first = recovery.recover();
  await Promise.resolve();
  await editor.cancelPending();
  await editor.save('payment', {});
  assert.equal(lookups, 1);
  assert.equal(writes, 0);
  assert.equal(pending.requestId, uuid);
  release();
  await first;
  assert.equal(pending, null);
  assert.equal(recovery.snapshot().phase, 'done');
  assert.equal(editor.snapshot().phase, 'uncertain');
  await editor.recover();
  assert.equal(writes, 0);
  assert.equal(pending, null);
});
test('recovery cannot retire a newer marker even if hostile storage changes during awaited receipt', async () => {
  let pending = { requestId: uuid, kind: 'payment' },
    release;
  const next = '22345678-1234-4123-8123-123456789abc',
    marker = { read: () => pending, write: (p) => (pending = p), remove: () => (pending = null), claim: (fn) => fn() };
  const s = createRentalSession(
    'u1',
    async (a, i) => {
      await new Promise((r) => (release = r));
      return receipt(i);
    },
    () => {},
    marker,
  );
  const task = s.recover();
  await Promise.resolve();
  pending = { requestId: next, kind: 'propose' };
  release();
  await task;
  assert.equal(pending.requestId, next);
  assert.equal(s.snapshot().phase, 'uncertain');
});
test('replacement payment projection requires its bound operation UUID', () => {
  const b = board();
  b.replacements = [
    {
      replacement: { id: 'r1', bill: { total: 100 } },
      expectedHash: hash,
      payment: { ref: 'Recorded reference' },
      canRecordPayment: false,
    },
  ];
  assert.throws(() => decodeRentalCorrectionBoard(b, 'u1'));
  b.replacements[0].payment.requestId = uuid;
  assert.equal(decodeRentalCorrectionBoard(b, 'u1').replacements[0].payment.requestId, uuid);
});
