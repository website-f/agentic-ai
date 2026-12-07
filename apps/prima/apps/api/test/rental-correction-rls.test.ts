/** Restricted-role integration in disposable localhost PG only; no opt-in skip. */
import assert from 'node:assert/strict';
import { before, after, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Client, type PoolClient } from 'pg';
import { RentalCorrectionService, rentalCorrectionHash, assetBillingVersion, type User } from '@prima/core';
import { PgStore } from '../src/pg-store';
import { migrationSql } from '../src/schema';
import { rentalCorrectionProblems } from '../src/rental-correction-readiness';
const base = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(base).hostname)) throw Error('Disposable localhost database required');
const DB = 'prima_rental_correction_test',
  OWNER = 'prima_rental_correction_owner';
const url = new URL(base);
url.pathname = '/' + DB;
url.username = OWNER;
url.password = 'local-test-only';
async function connect(cs = url.toString()) {
  const c = new Client({ connectionString: cs });
  await c.connect();
  return c;
}
const users: User[] = [
  { id: 'it', role: 'pwvsb_officer', department: 'it', itRole: 'executive' },
  { id: 'mgr', role: 'pwvsb_officer', department: 'it', itRole: 'manager' },
  { id: 'fd', role: 'pwvsb_officer', leadership: 'finance_director' },
  { id: 'hr', role: 'pwvsb_officer', department: 'hr' },
  { id: 'fd-none', role: 'pwvsb_officer', leadership: 'finance_director', companyIds: [] },
].map((x) => ({ name: x.id, title: 'Synthetic', companyIds: ['co-a'], siteIds: [], ...x })) as User[];
const asset: any = {
  id: 'asset',
  tag: 'REAL-FIXTURE',
  kind: 'LAPTOP',
  ownerId: 'co-a',
  status: 'in_use',
  assignedTo: null,
  serial: 'SYNTHETIC',
  model: 'Synthetic',
  location: '',
  boughtOn: '2026-01-01',
  warrantyTo: null,
  lastCheckedOn: null,
};
const rate: any = {
  id: 'rates-1',
  version: 1,
  effectiveOn: '2026-01-01',
  currency: 'MYR',
  monthly: { LAPTOP: 10 },
  byId: 'mgr',
  at: '2026-01-01T00:00:00Z',
  evidence: 'Synthetic rate evidence',
  note: 'Synthetic',
};
const bill: any = {
  id: 'bill',
  companyId: 'co-a',
  period: '2026-01',
  lines: [{ kind: 'LAPTOP', count: 1, rate: 10, amount: 10 }],
  total: 10,
  invoiceRef: 'OLD-INVOICE',
  issuedBy: 'it',
  issuedAt: '2026-01-01T00:00:00Z',
  paid: null,
  source: 'configured_rates',
  currency: 'MYR',
  rateId: rate.id,
  rateVersion: 1,
  rateEffectiveOn: rate.effectiveOn,
  assetSnapshot: [
    { id: asset.id, tag: asset.tag, kind: asset.kind, ownerId: asset.ownerId, status: asset.status, version: assetBillingVersion(asset) },
  ],
  evidence: 'Synthetic',
  note: '',
  requestId: randomUUID(),
  createdById: 'it',
};
async function as<T>(uid: string, fn: (c: Client, s: RentalCorrectionService) => Promise<T>) {
  const c = await connect();
  try {
    await c.query('BEGIN');
    await c.query('SET LOCAL ROLE prima_app');
    await c.query(
      "SELECT set_config('app.user_id',$1,true),set_config('app.company_ids','co-a',true),set_config('app.walls','asset_read,asset_write,act,offboard',true)",
      [uid],
    );
    const v = await fn(c, new RentalCorrectionService(new PgStore(c as unknown as PoolClient), () => new Date().toISOString()));
    await c.query('COMMIT');
    return v;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    await c.end();
  }
}
const user = (id: string) => users.find((x) => x.id === id)!;
const input = (requestId = randomUUID()) => ({
  requestId,
  originalId: bill.id,
  expectedOriginalHash: rentalCorrectionHash(bill),
  rateId: rate.id,
  assetRefs: [{ id: asset.id, version: assetBillingVersion(asset) }],
  invoiceRef: 'NEW-INVOICE',
  reason: 'Correct actual recorded facts',
  evidence: 'Verified synthetic evidence',
});
async function insert(c: Client, t: string, d: any) {
  return c.query(`INSERT INTO prima.${t}(id,data)VALUES($1,$2)`, [d.id, d]);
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
    await insert(a, 'it_assets', asset);
    await insert(a, 'it_rental_rates', rate);
    await insert(a, 'it_rental_bills', bill);
    const path = resolve(
      process.cwd(),
      process.cwd().endsWith('/apps/api') ? '../../db/modules/rental-correction-v1.sql' : 'db/modules/rental-correction-v1.sql',
    );
    await a.query(readFileSync(path, 'utf8'));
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
it('real restricted catalog readiness and internal function denial', async () => {
  assert.deepEqual(await as('it', (c) => rentalCorrectionProblems(c as unknown as PoolClient)), []);
  await assert.rejects(as('it', (c) => c.query("SELECT prima.rc_current('{}')")));
});
it('raw forged success, wrong owner, extra payload and malformed receipts rejected', async () => {
  const id = randomUUID();
  const r = {
    id: 'it:' + id,
    userId: 'it',
    requestId: id,
    kind: 'propose',
    hash: 'a'.repeat(64),
    outcome: 'committed',
    recordId: 'missing',
    version: 1,
    message: null,
    at: new Date().toISOString(),
  };
  for (const patch of [{}, { userId: 'mgr' }, { privateSource: 'must not persist' }, { version: '1' }])
    await assert.rejects(as('it', (c) => insert(c, 'it_rental_correction_receipts', { ...r, ...patch })));
});
it('abandon is durable, other owners cannot read it, delayed service cannot commit', async () => {
  const i = input();
  await as('it', (_, s) => s.abandon(user('it'), { requestId: i.requestId, kind: 'propose' }));
  assert.equal((await as('mgr', (c) => c.query('SELECT * FROM prima.it_rental_correction_receipts'))).rowCount, 0);
  await assert.rejects(as('it', (_, s) => s.save(user('it'), 'propose', i)));
});
let request: any;
let replacement: any;
it('real service proposal commits with actual owner receipt and audit atomically', async () => {
  const i = input();
  const result = await as('it', (_, s) => s.save(user('it'), 'propose', i));
  assert.equal(result.terminal, 'committed');
  request = (await as('it', (c) => c.query('SELECT data FROM prima.it_rental_correction_requests WHERE id=$1', [result.recordId]))).rows[0]
    .data;
  assert.equal((await as('it', (_, s) => s.save(user('it'), 'propose', i))).replayed, true);
});
it('raw malformed review, self-check, unknown actor and wrong scope cannot approve', async () => {
  const v = {
    id: 'rental-review:' + randomUUID(),
    requestId: request.id,
    companyId: 'co-a',
    revision: 1,
    requestHash: request.hash,
    kind: 'manager_review',
    decision: 'approve',
    actorId: 'it',
    at: new Date().toISOString(),
    note: 'Synthetic check',
    managerReviewId: null,
  };
  for (const [uid, patch] of [
    ['it', {}],
    ['mgr', { actorId: 'mgr', revision: '1' }],
    ['mgr', { actorId: 'mgr', note: 123 }],
    ['mgr', { actorId: 'mgr', extra: true }],
    ['fd-none', { actorId: 'fd-none', kind: 'finance_review' }],
  ] as const)
    await assert.rejects(as(uid, (c) => insert(c, 'it_rental_correction_reviews', { ...v, ...patch })));
});
it('independent Manager then Finance produces immutable replacement and matching receipts', async () => {
  const m = await as('mgr', (_, s) =>
    s.save(user('mgr'), 'manager_review', {
      requestId: randomUUID(),
      id: request.id,
      expectedHash: request.hash,
      expectedRevision: 0,
      decision: 'approve',
      note: 'Checked source facts',
    }),
  );
  assert.equal(m.terminal, 'committed');
  const f = await as('fd', (_, s) =>
    s.save(user('fd'), 'finance_review', {
      requestId: randomUUID(),
      id: request.id,
      expectedHash: request.hash,
      expectedRevision: 1,
      decision: 'approve',
      note: 'Approved replacement record',
    }),
  );
  assert.equal(f.terminal, 'committed');
  replacement = (await as('fd', (c) => c.query('SELECT data FROM prima.it_rental_replacements WHERE id=$1', [f.recordId]))).rows[0].data;
  await assert.rejects(as('fd', (c) => c.query('UPDATE prima.it_rental_replacements SET data=data||\'{"extra":true}\'')));
});
it('original supersession and explicit Finance company scope block old payment', async () => {
  for (const uid of ['fd', 'fd-none'])
    await assert.rejects(
      as(uid, (c) =>
        c.query("UPDATE prima.it_rental_bills SET data=jsonb_set(data,'{paid}',$1::jsonb) WHERE id='bill'", [
          JSON.stringify({ by: uid, at: new Date().toISOString(), ref: 'NO-OLD-PAYMENT' }),
        ]),
      ),
    );
});
it('exact replacement payment race has one immutable payment and recoverable receipts', async () => {
  const body = { replacementId: replacement.id, expectedHash: rentalCorrectionHash(replacement), ref: 'SYNTHETIC-PAYMENT-REFERENCE' };
  const results = await Promise.all(
    [randomUUID(), randomUUID()].map((requestId) => as('fd', (_, s) => s.save(user('fd'), 'payment', { ...body, requestId }))),
  );
  assert.equal(results.filter((r) => r.terminal === 'committed').length, 1);
  assert.equal((await as('fd', (c) => c.query('SELECT * FROM prima.it_rental_replacement_payments'))).rowCount, 1);
});
