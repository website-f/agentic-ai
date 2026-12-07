/** Actual non-superuser/FORCE-RLS lifecycle in disposable localhost PostgreSQL only. No opt-in skip. */
import assert from 'node:assert/strict';
import { before, after, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Client, type PoolClient } from 'pg';
import { ItProcurementService, procurementHash, procurementPurchaseHash, dateOf, type User, type ItPurchase } from '@prima/core';
import { PgStore } from '../src/pg-store';
import { migrationSql } from '../src/schema';
import { procurementProblems } from '../src/procurement-readiness';
const base = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(base).hostname)) throw Error('Disposable localhost database required');
const DB = 'prima_procurement_reconstruction_test',
  OWNER = 'prima_procurement_reconstruction_owner';
const url = new URL(base);
url.pathname = '/' + DB;
url.username = OWNER;
url.password = 'local-test-only';
async function connect(cs = url.toString()) {
  const c = new Client({ connectionString: cs });
  await c.connect();
  return c;
}
const now = () => new Date().toISOString(),
  today = () => dateOf(now());
const users: User[] = [
  { id: 'it', role: 'pwvsb_officer', department: 'it', itRole: 'executive' },
  { id: 'lead', role: 'pwvsb_officer', department: 'it', itRole: 'lead' },
  { id: 'fin', role: 'pwvsb_officer', department: 'finance', financeRole: 'data_entry', financeTeam: 7 },
  { id: 'wrong-fin', role: 'pwvsb_officer', department: 'finance', financeRole: 'leader', financeTeam: 8 },
  { id: 'coo', role: 'pwvsb_officer', opsTier: 'coo' },
  { id: 'ceo', role: 'director', opsTier: 'ceo' },
  { id: 'hr', role: 'pwvsb_officer', department: 'hr' },
].map((x) => ({ name: x.id, title: 'Synthetic', companyIds: ['co-a'], siteIds: [], ...x })) as User[];
const user = (id: string) => users.find((u) => u.id === id)!;
function purchase(id: string, ownerId = 'merdeka'): ItPurchase {
  const step = { by: 'Synthetic', at: now(), note: 'Synthetic approval', decision: 'approve', source: 'prima' };
  return {
    id,
    ref: id,
    ownerId,
    requestedBy: 'it',
    requestedById: 'it',
    at: now(),
    reason: 'Synthetic equipment',
    items: [
      { kind: 'LAPTOP', description: 'Laptop', qty: 2, unitPrice: 10 },
      { kind: 'DESKTOP', description: 'Desktop', qty: 1, unitPrice: 20 },
    ],
    total: 40,
    status: 'finance',
    managerStep: step,
    cooStep: step,
    ceoStep: step,
    quotes: ['Supplier A', 'Supplier B', 'Supplier C'].map((supplier) => ({
      supplier,
      amount: 40,
      ref: 'QUOTE',
      proof: [{ name: 'Synthetic evidence', url: 'https://example.invalid/evidence' }],
      by: 'it',
      at: now(),
    })),
    online: [
      {
        source: 'Online',
        amount: 40,
        ref: 'https://example.invalid/compare',
        proof: [{ name: 'Synthetic', url: 'https://example.invalid/proof' }],
        by: 'it',
        at: now(),
      },
    ],
    chosen: { index: 0, reason: 'Approved' },
    finance: { sentBy: 'it', sentAt: now(), ref: 'HANDOFF', paidRef: null, paidOn: null, recordedBy: null },
    purRequestId: null,
    received: null,
  } as unknown as ItPurchase;
}
const p = purchase('purchase-main'),
  advancePurchase = purchase('purchase-advance'),
  rollbackPurchase = purchase('purchase-rollback'),
  otherPurchase = purchase('purchase-other', 'co-a'),
  sameClockPurchase = purchase('purchase-same-clock');
async function insert(c: Client, t: string, d: any) {
  return c.query(`INSERT INTO prima.${t}(id,data)VALUES($1,$2)`, [d.id, d]);
}
async function as<T>(uid: string, fn: (c: Client, s: ItProcurementService) => Promise<T>) {
  const c = await connect();
  try {
    await c.query('BEGIN');
    await c.query('SET LOCAL ROLE prima_app');
    await c.query(
      "SELECT set_config('app.user_id',$1,true),set_config('app.company_ids','co-a',true),set_config('app.walls','asset_read,asset_write,act,offboard',true)",
      [uid],
    );
    const result = await fn(c, new ItProcurementService(new PgStore(c as unknown as PoolClient), now));
    await c.query('COMMIT');
    return result;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    await c.end();
  }
}
const save = (uid: string, kind: any, input: any) => as(uid, (_, s) => s.save(user(uid), kind, input));
const po = (q: ItPurchase, requestId = randomUUID()) => ({
  requestId,
  purchaseId: q.id,
  expectedVersion: 0,
  purchaseHash: procurementPurchaseHash(q),
  poRef: 'PO-' + q.id,
  issuedOn: today(),
  evidence: 'Actual synthetic PO evidence',
});
const packet = async (id = p.id) =>
  (await as('fin', (c) => c.query('SELECT data FROM prima.it_procurement_packets WHERE id=$1', [id]))).rows[0]?.data;
async function operation(uid: string, kind: string, fields: any, id = p.id) {
  const q = await packet(id);
  return save(uid, kind, { requestId: randomUUID(), purchaseId: id, expectedVersion: q.version, ...fields });
}
before(async () => {
  const c = await connect(base);
  try {
    await c.query(`DROP DATABASE IF EXISTS ${DB} WITH(FORCE)`);
    if (!(await c.query('SELECT 1 FROM pg_roles WHERE rolname=$1', [OWNER])).rowCount)
      await c.query(`CREATE ROLE ${OWNER} LOGIN CREATEDB CREATEROLE PASSWORD 'local-test-only'`);
    if ((await c.query("SELECT 1 FROM pg_roles WHERE rolname='prima_app'")).rowCount)
      await c.query(`GRANT prima_app TO ${OWNER} WITH ADMIN OPTION`);
    await c.query(`CREATE DATABASE ${DB} OWNER ${OWNER}`);
  } finally {
    await c.end();
  }
  const a = await connect();
  try {
    assert.equal((await a.query('SELECT rolsuper FROM pg_roles WHERE rolname=current_user')).rows[0].rolsuper, false);
    await a.query(migrationSql());
    await a.query(`GRANT prima_app TO ${OWNER}`);
    await insert(a, 'companies', { id: 'co-a', name: 'Synthetic' });
    for (const u of users) await insert(a, 'users', u);
    for (const q of [p, advancePurchase, rollbackPurchase, otherPurchase, sameClockPurchase]) await insert(a, 'it_purchases', q);
    await a.query(
      readFileSync(
        resolve(
          process.cwd(),
          process.cwd().endsWith('/apps/api') ? '../../db/modules/it-procurement-v1.sql' : 'db/modules/it-procurement-v1.sql',
        ),
        'utf8',
      ),
    );
    await insert(a, 'it_purchase_finance_authorities', {
      id: 'merdeka',
      version: 1,
      financeTeam: 7,
      configuredBy: 'synthetic-admin',
      configuredAt: now(),
    });
  } finally {
    await a.end();
  }
});
after(async () => {
  const c = await connect(base);
  try {
    await c.query(`DROP DATABASE IF EXISTS ${DB} WITH(FORCE)`);
  } finally {
    await c.end();
  }
});
it('actual restricted catalog, private helper denial and admin-only authority', async () => {
  assert.deepEqual(await as('it', (c) => procurementProblems(c as unknown as PoolClient)), []);
  await assert.rejects(as('it', (c) => c.query("SELECT prima.ip_input('{}','{}')")));
  await assert.rejects(as('fin', (c) => c.query('UPDATE prima.it_purchase_finance_authorities SET data=data')));
  assert.equal((await as('hr', (c) => c.query('SELECT * FROM prima.it_procurement_packets'))).rowCount, 0);
});
it('wrong Finance team and non-Merdeka purchase cannot start PO', async () => {
  await assert.rejects(save('wrong-fin', 'po', po(p)));
  assert.equal((await save('fin', 'po', po(otherPurchase))).terminal, 'rejected');
});
it('committed receipts require real exact domain action, owner and numeric version', async () => {
  const requestId = randomUUID(),
    r = {
      id: 'it:' + requestId,
      userId: 'it',
      requestId,
      kind: 'receipt',
      hash: 'a'.repeat(64),
      outcome: 'committed',
      recordId: 'missing',
      version: 1,
      message: null,
      at: now(),
    };
  for (const patch of [{}, { version: '1' }, { userId: 'lead' }, { privateSource: 'forbidden' }])
    await assert.rejects(as('it', (c) => insert(c, 'it_procurement_receipts', { ...r, ...patch })));
});
it('abandon tombstone blocks delayed original; another actor cannot read it', async () => {
  const input = po(p);
  await as('fin', (_, s) => s.abandon(user('fin'), { requestId: input.requestId, kind: 'po' }));
  await assert.rejects(save('fin', 'po', input));
  assert.equal(
    (await as('it', (c) => c.query('SELECT data FROM prima.it_procurement_receipts WHERE id=$1', ['fin:' + input.requestId]))).rowCount,
    0,
  );
});
it('assigned Finance PO has actual receipt, immutable terms and idempotent replay', async () => {
  const input = po(p),
    r = await save('fin', 'po', input);
  assert.equal(r.terminal, 'committed');
  assert.equal((await save('fin', 'po', input)).replayed, true);
  await assert.rejects(
    as('fin', (c) =>
      c.query("UPDATE prima.it_procurement_packets SET data=jsonb_set(data,'{po,supplier}','\"Forged\"') WHERE id=$1", [p.id]),
    ),
  );
});
it('partial receipt creates only actual stock with unknown health and partial status', async () => {
  assert.equal(
    (
      await operation('it', 'receipt', {
        ref: 'DELIVERY-ONE',
        receivedOn: today(),
        qty: [1, 0],
        location: 'Real stock room',
        evidence: 'Signed synthetic delivery',
      })
    ).terminal,
    'committed',
  );
  const q = await packet();
  assert.equal(q.receipts[0].assetIds.length, 1);
  const data = (await as('it', (c) => c.query('SELECT data FROM prima.it_assets WHERE id=$1', [q.receipts[0].assetIds[0]]))).rows[0].data;
  assert.equal(data.lastCheckedOn, null);
  assert.equal(data.warrantyTo, null);
  assert.equal(data.status, 'spare');
  assert.equal(
    (await as('it', (c) => c.query('SELECT data FROM prima.it_purchases WHERE id=$1', [p.id]))).rows[0].data.status,
    'partially_received',
  );
});
it('early invoice cannot manufacture match and normal payment is rejected', async () => {
  assert.equal(
    (
      await operation('fin', 'invoice', {
        ref: 'INVOICE-EARLY',
        invoiceOn: today(),
        supplier: 'Supplier A',
        amount: 40,
        qty: [2, 1],
        unitPrices: [10, 20],
        evidence: 'Actual invoice',
      })
    ).terminal,
    'committed',
  );
  assert.equal((await packet()).invoiceChecks.at(-1).matched, false);
  assert.equal(
    (await operation('fin', 'payment', { advanceId: null, ref: 'EARLY-PAYMENT', paidOn: today(), amount: 40, evidence: 'Must not record' }))
      .terminal,
    'rejected',
  );
});
it('completed receipt does not revive old mismatch; swapped line prices still mismatch', async () => {
  assert.equal(
    (
      await operation('it', 'receipt', {
        ref: 'DELIVERY-TWO',
        receivedOn: today(),
        qty: [1, 1],
        location: 'Real stock room',
        evidence: 'Signed second delivery',
      })
    ).terminal,
    'committed',
  );
  assert.equal((await packet()).invoiceChecks.at(-1).matched, false);
  await operation('fin', 'invoice', {
    ref: 'INVOICE-WRONG-LINES',
    invoiceOn: today(),
    supplier: 'Supplier A',
    amount: 40,
    qty: [2, 1],
    unitPrices: [20, 10],
    evidence: 'Wrong lines still retained',
  });
  assert.equal((await packet()).invoiceChecks.at(-1).matched, false);
});
it('exact full match then duplicate payment race produces one actual reference', async () => {
  await operation('fin', 'invoice', {
    ref: 'INVOICE-MATCH',
    invoiceOn: today(),
    supplier: 'Supplier A',
    amount: 40,
    qty: [2, 1],
    unitPrices: [10, 20],
    evidence: 'Exact invoice checked',
  });
  const q = await packet(),
    body = {
      purchaseId: p.id,
      expectedVersion: q.version,
      advanceId: null,
      ref: 'PAYMENT-REFERENCE',
      paidOn: today(),
      amount: 40,
      evidence: 'Recorded actual payment reference',
    };
  const rs = await Promise.all([randomUUID(), randomUUID()].map((requestId) => save('fin', 'payment', { requestId, ...body })));
  assert.equal(rs.filter((r) => r.terminal === 'committed').length, 1);
  assert.equal((await packet()).payments.length, 1);
});
it('tracked original paid-before-receive bypass remains blocked', async () => {
  await assert.rejects(
    as('fin', (c) => c.query("UPDATE prima.it_purchases SET data=jsonb_set(data,'{finance,paidRef}','\"BYPASS\"') WHERE id=$1", [p.id])),
  );
});
it('one unresolved advance, fresh COO then CEO, payment does not mark goods received', async () => {
  await save('fin', 'po', po(advancePurchase));
  const q = await packet(advancePurchase.id),
    body = {
      purchaseId: q.id,
      expectedVersion: q.version,
      amount: 10,
      reason: 'Supplier deposit exception',
      terms: 'Separate approved deposit',
    };
  const rs = await Promise.all([randomUUID(), randomUUID()].map((requestId) => save('it', 'advance_request', { requestId, ...body })));
  assert.equal(rs.filter((r) => r.terminal === 'committed').length, 1);
  const a = (await packet(q.id)).advances[0];
  assert.equal(
    (await operation('ceo', 'advance_decision', { advanceId: a.id, decision: 'approve', comment: 'Cannot skip COO' }, q.id)).terminal,
    'rejected',
  );
  await operation('coo', 'advance_decision', { advanceId: a.id, decision: 'approve', comment: 'Exact exception approved' }, q.id);
  await operation('ceo', 'advance_decision', { advanceId: a.id, decision: 'approve', comment: 'Exact exception approved' }, q.id);
  await operation(
    'fin',
    'payment',
    { advanceId: a.id, ref: 'ADVANCE-PAYMENT', paidOn: today(), amount: 10, evidence: 'Actual advance reference' },
    q.id,
  );
  const result = await packet(q.id);
  assert.equal(result.payments.length, 1);
  assert.equal(result.receipts.length, 0);
  assert.equal(result.invoiceChecks.length, 0);
});
it('storage failure after packet write rolls back packet, receipt and stock', async () => {
  await save('fin', 'po', po(rollbackPurchase));
  const q = await packet(rollbackPurchase.id),
    input = {
      requestId: randomUUID(),
      purchaseId: q.id,
      expectedVersion: q.version,
      ref: 'ROLLBACK-RECEIPT',
      receivedOn: today(),
      qty: [1, 0],
      location: 'Stock room',
      evidence: 'Actual signed evidence',
    };
  await assert.rejects(
    as('it', async (c) => {
      const store = new PgStore(c as unknown as PoolClient),
        original = store.insert.bind(store);
      store.insert = async (table: any, row: any) => {
        if (table === 'itAssets') throw Error('synthetic disk failure');
        return original(table, row) as any;
      };
      return new ItProcurementService(store, now).save(user('it'), 'receipt', input);
    }),
  );
  assert.equal((await packet(q.id)).version, q.version);
  assert.equal(
    (await as('it', (c) => c.query('SELECT data FROM prima.it_procurement_receipts WHERE id=$1', ['it:' + input.requestId]))).rowCount,
    0,
  );
});
it('deferred proof rejects a claimed delivery without actual projection and stock rows', async () => {
  const old = await packet(rollbackPurchase.id),
    q = structuredClone(old),
    requestId = randomUUID(),
    at = now();
  const input = {
    requestId,
    purchaseId: q.id,
    expectedVersion: q.version,
    ref: 'FORGED-NO-STOCK',
    receivedOn: today(),
    qty: [1, 0],
    location: 'Stock room',
    evidence: 'Claim without stock rows',
  };
  const hash = procurementHash({ kind: 'receipt', input });
  q.version++;
  q.receipts.push({
    id: requestId,
    ref: input.ref,
    receivedOn: input.receivedOn,
    qty: input.qty,
    location: input.location,
    evidence: input.evidence,
    assetIds: [`ita:${q.id}:${requestId}:0:0`],
    byId: 'it',
    at,
  });
  q.operations.push({ requestId, kind: 'receipt', hash, byId: 'it', version: q.version, at });
  await assert.rejects(
    as('it', async (c) => {
      await c.query('UPDATE prima.it_procurement_packets SET data=$1 WHERE id=$2', [q, q.id]);
      await insert(c, 'it_procurement_receipts', {
        id: 'it:' + requestId,
        userId: 'it',
        requestId,
        kind: 'receipt',
        hash,
        outcome: 'committed',
        recordId: q.id,
        version: q.version,
        message: null,
        at,
      });
    }),
  );
  assert.equal((await packet(q.id)).version, old.version);
});
it('actual conditional trigger and private EXECUTE drift fail readiness', async () => {
  for (const ddl of [
    'DROP TRIGGER ip_stock_guard ON prima.it_assets; CREATE TRIGGER ip_stock_guard BEFORE INSERT ON prima.it_assets FOR EACH ROW WHEN(false) EXECUTE FUNCTION prima.ip_stock_guard()',
    'GRANT EXECUTE ON FUNCTION prima.ip_input(jsonb,jsonb) TO prima_app',
  ]) {
    const c = await connect();
    try {
      await c.query('BEGIN');
      await c.query(ddl);
      await c.query('SET LOCAL ROLE prima_app');
      assert.notDeepEqual(await procurementProblems(c as unknown as PoolClient), []);
      await c.query('ROLLBACK');
    } finally {
      await c.end();
    }
  }
});
it('advance followed by full delivery and match permits exact remaining balance', async () => {
  const id = advancePurchase.id;
  await operation(
    'it',
    'receipt',
    { ref: 'AFTER-ADVANCE-DELIVERY', receivedOn: today(), qty: [2, 1], location: 'Stock room', evidence: 'Actual received goods' },
    id,
  );
  await operation(
    'fin',
    'invoice',
    {
      ref: 'AFTER-ADVANCE-INVOICE',
      invoiceOn: today(),
      supplier: 'Supplier A',
      amount: 40,
      qty: [2, 1],
      unitPrices: [10, 20],
      evidence: 'Exact invoice match',
    },
    id,
  );
  assert.equal(
    (
      await operation(
        'fin',
        'payment',
        { advanceId: null, ref: 'REMAINING-BALANCE', paidOn: today(), amount: 30, evidence: 'Remaining payment reference' },
        id,
      )
    ).terminal,
    'committed',
  );
  assert.equal(
    (await packet(id)).payments.reduce((sum: number, x: any) => sum + x.amount, 0),
    40,
  );
});
it('raw PO cannot claim missing approval object or invalid approval date', async () => {
  for (const corruption of ['manager', 'missing', 'date']) {
    const original = purchase('malformed-' + corruption) as any;
    if (corruption === 'manager') original.managerStep = null;
    else if (corruption === 'missing') delete original.managerStep;
    else original.ceoStep.at = 'not-a-timestamp';
    const a = await connect();
    let purchaseHash: string;
    try {
      await insert(a, 'it_purchases', original);
      purchaseHash = (await a.query('SELECT prima.ip_purchase_hash($1::jsonb) hash', [original])).rows[0].hash;
    } finally {
      await a.end();
    }
    const requestId = randomUUID(),
      at = now(),
      input = { ...po(original, requestId), purchaseHash: purchaseHash! },
      q = {
        id: original.id,
        version: 1,
        po: {
          ...(await packet()).po,
          id: 'po:' + requestId,
          ref: input.poRef,
          issuedOn: today(),
          purchaseHash: purchaseHash!,
          byId: 'fin',
          at,
        },
        receipts: [],
        invoiceChecks: [],
        advances: [],
        payments: [],
        operations: [{ requestId, kind: 'po', hash: procurementHash({ kind: 'po', input }), byId: 'fin', version: 1, at }],
      };
    await assert.rejects(
      as('fin', (c) => insert(c, 'it_procurement_packets', q)),
      /approval|timestamp|date|time/i,
    );
  }
});
it('two same-clock advance decisions remain bound to distinct operation UUIDs', async () => {
  await save('fin', 'po', po(sameClockPurchase));
  const fixed = now();
  for (let round = 0; round < 2; round++) {
    let q = await packet(sameClockPurchase.id);
    await as('it', async (c) =>
      new ItProcurementService(new PgStore(c as unknown as PoolClient), () => fixed).save(user('it'), 'advance_request', {
        requestId: randomUUID(),
        purchaseId: q.id,
        expectedVersion: q.version,
        amount: 10,
        reason: 'Distinct supplier exception',
        terms: 'Exact supplier terms',
      }),
    );
    q = await packet(q.id);
    await as('coo', async (c) =>
      new ItProcurementService(new PgStore(c as unknown as PoolClient), () => fixed).save(user('coo'), 'advance_decision', {
        requestId: randomUUID(),
        purchaseId: q.id,
        expectedVersion: q.version,
        advanceId: q.advances.at(-1).id,
        decision: 'reject',
        comment: 'Exception not approved',
      }),
    );
  }
  const q = await packet(sameClockPurchase.id);
  assert.equal(q.advances.length, 2);
  assert.equal(q.advances[0].coo.at, q.advances[1].coo.at);
  assert.notEqual(q.advances[0].coo.requestId, q.advances[1].coo.requestId);
});
it('raw terminal markers cannot forge historical recording time', async () => {
  const requestId = randomUUID();
  await assert.rejects(
    as('it', (c) =>
      insert(c, 'it_procurement_receipts', {
        id: 'it:' + requestId,
        userId: 'it',
        requestId,
        kind: 'receipt',
        hash: 'a'.repeat(64),
        outcome: 'rejected',
        recordId: null,
        version: null,
        message: 'Synthetic rejection',
        at: '2000-01-01T00:00:00.000Z',
      }),
    ),
    /timestamp|recording/i,
  );
});
it('authority change invalidates old packet without silently granting new authority', async () => {
  const a = await connect();
  try {
    await a.query("UPDATE prima.it_purchase_finance_authorities SET data=data||'{\"version\":2}'::jsonb WHERE id='merdeka'");
  } finally {
    await a.end();
  }
  assert.equal(
    (
      await operation(
        'it',
        'receipt',
        { ref: 'OLD-AUTHORITY', receivedOn: today(), qty: [1, 0], location: 'Stock room', evidence: 'Must re-review' },
        rollbackPurchase.id,
      )
    ).terminal,
    'rejected',
  );
});
