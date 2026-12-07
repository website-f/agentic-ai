/** IT device rent from the buying price (module it-rent-price-v1, Fauzan 2 Dec 2026). Disposable local PostgreSQL only; never Azure. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { before, after, describe, it } from 'node:test';
import { Client, type PoolClient } from 'pg';

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { migrationSql } from '../src/schema';
import { itOperationsProblems } from '../src/it-operations-readiness';
const BASE = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
const root = new URL(BASE);
if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(root.hostname))
  throw Error('Manual RLS tests require a disposable localhost database');
const DB = 'prima_it_rent_price_test',
  ADMIN = 'prima_it_rent_price_owner_test';
const url = new URL(BASE);
url.pathname = '/' + DB;
url.username = ADMIN;
url.password = 'local-test-only';
async function connect(cs: string) {
  const c = new Client({ connectionString: cs });
  await c.connect();
  return c;
}
async function as<T>(id: string, fn: (c: Client) => Promise<T>) {
  const c = await connect(url.toString());
  try {
    await c.query('BEGIN');
    await c.query('SET LOCAL ROLE prima_app');
    await c.query(
      "SELECT set_config('app.user_id',$1,true),set_config('app.company_ids','co-a',true),set_config('app.walls','asset_read,asset_write,act,offboard',true)",
      [id],
    );
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    await c.end();
  }
}
const users = [
  { id: 'it-a', role: 'pwvsb_officer', department: 'it', itRole: 'executive' },
  { id: 'it-b', role: 'pwvsb_officer', department: 'it', itRole: 'executive' },
  { id: 'it-lead', role: 'pwvsb_officer', department: 'it', itRole: 'lead' },
  { id: 'it-mgr', role: 'pwvsb_officer', department: 'it', itRole: 'manager' },
  { id: 'ceo', role: 'pwvsb_officer', opsTier: 'ceo' },
  { id: 'coo', role: 'pwvsb_officer', opsTier: 'coo' },
  { id: 'audit', role: 'pwvsb_officer', department: 'audit' },
  { id: 'hr', role: 'pwvsb_officer', department: 'hr' },
  { id: 'chief', role: 'pwvsb_officer', department: 'chief_of_staff', leadership: 'chief_of_staff' },
  { id: 'wrong-it-role', role: 'company_manager', department: 'it', itRole: 'lead' },
  { id: 'fd', role: 'pwvsb_officer', leadership: 'finance_director' },
  { id: 'company', role: 'company_manager', companyIds: ['co-a'] },
  { id: 'integration', role: 'pwvsb_officer', department: 'it', itRole: 'lead', integration: { kind: 'test' } },
  { id: 'closed', role: 'pwvsb_officer', department: 'it', itRole: 'lead', accessClosedFrom: '2020-01-01' },
];
const request = '11111111-1111-4111-8111-111111111111';
function receipt(userId = 'it-a', rid = request) {
  return {
    id: `${userId}:${rid}`,
    userId,
    requestId: rid,
    kind: 'system',
    hash: 'a'.repeat(64),
    outcome: 'committed',
    recordId: 'acc',
    version: 1,
    message: null,
    at: '2026-11-01T00:00:00Z',
  };
}
async function insertReceipt(c: Client, r = receipt()) {
  return c.query('INSERT INTO prima.it_manual_receipts(id,data) VALUES($1,$2)', [r.id, r]);
}
async function update(c: Client, table: string, id: string, patch: object) {
  return c.query(`UPDATE prima.${table} SET data=data || $2::jsonb WHERE id=$1`, [id, JSON.stringify(patch)]);
}

const ver = (id: string, tag: string, kind: string) =>
  createHash('sha256')
    .update(JSON.stringify([id, tag, kind, 'co-a', 'in_use', null, 0]))
    .digest('hex');
describe('IT device rent from the buying price (PostgreSQL)', () => {
  before(async () => {
    const c = await connect(BASE);
    try {
      await c.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
      const r = await c.query('SELECT 1 FROM pg_roles WHERE rolname=$1', [ADMIN]);
      if (!r.rowCount) await c.query(`CREATE ROLE ${ADMIN} LOGIN CREATEDB CREATEROLE PASSWORD 'local-test-only'`);
      if ((await c.query("SELECT 1 FROM pg_roles WHERE rolname='prima_app'")).rowCount)
        await c.query(`GRANT prima_app TO ${ADMIN} WITH ADMIN OPTION`);
      await c.query(`CREATE DATABASE ${DB} OWNER ${ADMIN}`);
    } finally {
      await c.end();
    }
    const a = await connect(url.toString());
    try {
      await a.query(migrationSql());
      await a.query(`GRANT prima_app TO ${ADMIN}`);
      await a.query(readFileSync(resolve(__dirname, '../../../../db/modules/it-rent-price-v1.sql'), 'utf8'));
      await a.query('INSERT INTO prima.companies(id,data) VALUES(\'co-a\',\'{"id":"co-a","name":"Synthetic"}\')');
      for (const u of users) await a.query('INSERT INTO prima.users(id,data) VALUES($1,$2)', [u.id, { ...u, name: u.id }]);
      await a.query('INSERT INTO prima.it_purchases(id,data) VALUES($1,$2)', [
        'pur-1',
        {
          id: 'pur-1',
          ownerId: 'pwvsb',
          status: 'received',
          items: [
            { kind: 'LAPTOP', description: 'Synthetic', qty: 1, unitPrice: 3600 },
            { kind: 'LAPTOP', description: 'Synthetic dearer', qty: 1, unitPrice: 4000 },
          ],
          total: 7600,
        },
      ]);
      for (const row of [
        {
          id: 'laptop',
          tag: 'LAP',
          serial: 'LAP',
          model: 'Synthetic',
          kind: 'LAPTOP',
          ownerId: 'co-a',
          boughtOn: '2026-01-01',
          status: 'in_use',
          assignedTo: null,
          purchaseId: 'pur-1',
        },
        {
          id: 'phone',
          tag: 'PHN',
          serial: 'PHN',
          model: 'Synthetic',
          kind: 'PHONE',
          ownerId: 'co-a',
          boughtOn: '2020-01-01',
          status: 'in_use',
          assignedTo: null,
        },
        {
          id: 'old',
          tag: 'OLD',
          serial: 'OLD',
          model: 'Synthetic',
          kind: 'PHONE',
          ownerId: 'co-a',
          boughtOn: '2019-01-01',
          status: 'in_use',
          assignedTo: null,
        },
      ])
        await a.query('INSERT INTO prima.it_assets(id,data) VALUES($1,$2)', [row.id, row]);
      // 36 earlier months already charged the old phone (inserted by the owner, as history).
      for (let i = 0; i < 36; i++) {
        const p = `${2023 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
        await a.query('INSERT INTO prima.it_rental_bills(id,data) VALUES($1,$2)', [
          `hist-${i}`,
          { id: `hist-${i}`, companyId: 'co-a', period: p, source: 'buying_price', lines: [], total: 0, assetSnapshot: [{ id: 'old' }] },
        ]);
      }
    } finally {
      await a.end();
    }
  });
  after(async () => {
    const c = await connect(BASE);
    try {
      await c.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    } finally {
      await c.end();
    }
  });
  const now = () => new Date().toISOString();
  const insert = (c: Client, r: any) => c.query('INSERT INTO prima.it_rental_bills(id,data) VALUES($1,$2)', [r.id, r]);
  const bill = (over: Record<string, unknown> = {}) => ({
    id: 'rent-co-a-2026-11',
    companyId: 'co-a',
    period: '2026-11',
    total: 400,
    invoiceRef: 'SYN-PRICE-1',
    issuedBy: 'it-a',
    issuedAt: now(),
    paid: null,
    source: 'buying_price',
    currency: 'MYR',
    rateId: null,
    rateVersion: null,
    rateEffectiveOn: null,
    lines: [
      { kind: 'LAPTOP', basis: 'buying_price', count: 1, rate: 100, amount: 100 },
      { kind: 'PHONE', basis: 'no_price', count: 1, rate: 300, amount: 300 },
    ],
    assetSnapshot: [
      { id: 'laptop', tag: 'LAP', kind: 'LAPTOP', ownerId: 'co-a', status: 'in_use', version: ver('laptop', 'LAP', 'LAPTOP') },
      { id: 'phone', tag: 'PHN', kind: 'PHONE', ownerId: 'co-a', status: 'in_use', version: ver('phone', 'PHN', 'PHONE') },
    ],
    evidence: 'Synthetic assignment',
    note: '',
    requestId: request,
    createdById: 'it-a',
    ...over,
  });
  it('the IT operations readiness accepts the replaced guard', async () =>
    assert.deepEqual(await as('it-a', (c) => itOperationsProblems(c)), []));
  it('works out the monthly rent in the database: price / 36, the 36th month the rest, RM300 with no price, none after 36', async () => {
    const r = await as('it-a', (c) => c.query(`SELECT prima.it_rent_month(a.data,'2026-11')::text m FROM prima.it_assets a ORDER BY a.id`));
    // Ordered by id: laptop (3600 / 36), old (36 months billed: paid in full), phone (no buying price).
    assert.deepEqual(
      r.rows.map((x) => (x.m === null ? null : Number(x.m))),
      [100, null, 300],
    );
    const last = await as('it-a', (c) =>
      c.query(`SELECT prima.it_rent_month(jsonb_build_object('id','x','kind','LAPTOP','purchaseId','pur-1'),'2026-11')::text m`),
    );
    assert.equal(Number(last.rows[0].m), 100);
  });
  it("keeps a bill only when every line is the database's own sum", async () => {
    for (const patch of [
      { total: 401 },
      { lines: [...bill().lines].reverse() },
      { lines: [{ kind: 'LAPTOP', basis: 'buying_price', count: 1, rate: 111.11, amount: 111.11 }, bill().lines[1]], total: 411.11 },
      { rateId: 'rate-x' },
      { assetSnapshot: [] },
    ])
      await assert.rejects(as('it-a', (c) => insert(c, bill(patch))));
    await assert.rejects(
      as('it-a', (c) =>
        insert(
          c,
          bill({
            assetSnapshot: [
              ...(bill().assetSnapshot as any[]),
              { id: 'old', tag: 'OLD', kind: 'PHONE', ownerId: 'co-a', status: 'in_use', version: ver('old', 'OLD', 'PHONE') },
            ],
            lines: [bill().lines[0], { kind: 'PHONE', basis: 'no_price', count: 2, rate: 300, amount: 600 }],
            total: 700,
          }),
        ),
      ),
      /paid in full/,
    );
    assert.equal((await as('it-a', (c) => insert(c, bill()))).rowCount, 1);
  });
});
