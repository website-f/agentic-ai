/** Recruitment cost module: actual FORCE-RLS company wall and money checks in disposable localhost PostgreSQL. Synthetic rows only. */
import assert from 'node:assert/strict';
import { before, after, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client, type PoolClient } from 'pg';
import { PgStore } from '../src/pg-store';
import { migrationSql } from '../src/schema';
const base = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(base).hostname)) throw Error('Disposable localhost database required');
const DB = 'prima_fw_cost_test',
  OWNER = 'prima_fw_cost_owner';
const url = new URL(base);
url.pathname = '/' + DB;
url.username = OWNER;
url.password = 'local-test-only';
async function connect(cs = url.toString()) {
  const c = new Client({ connectionString: cs });
  await c.connect();
  return c;
}
const moduleSql = () =>
  readFileSync(
    resolve(
      process.cwd(),
      process.cwd().endsWith('/apps/api') ? '../../db/modules/fw-recruitment-cost-v1.sql' : 'db/modules/fw-recruitment-cost-v1.sql',
    ),
    'utf8',
  );
const charge = (id: string, companyId: string, over: Record<string, unknown> = {}) => ({
  id,
  direction: 'host_pays_fwm',
  companyId,
  branchId: null,
  month: '2026-11',
  rate: 100,
  lines: [],
  total: 100,
  status: 'draft',
  draftedBy: 'Synthetic',
  draftedById: 'u-a',
  draftedAt: '2026-12-01T01:00:00.000Z',
  decidedBy: null,
  decidedById: null,
  decidedAt: null,
  decisionNote: null,
  invoiceRef: null,
  invoicedOn: null,
  billedBy: null,
  billedAt: null,
  paidRef: null,
  paidOn: null,
  paidDocIds: [],
  paidBy: null,
  paidAt: null,
  ...over,
});
async function as<T>(companies: string, fn: (c: Client) => Promise<T>) {
  const c = await connect();
  try {
    await c.query('BEGIN');
    await c.query('SET LOCAL ROLE prima_app');
    await c.query("SELECT set_config('app.company_ids',$1,true)", [companies]);
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    await c.end();
  }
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
    assert.equal(
      (await a.query("SELECT to_regclass('prima.fw_cost_charges') IS NULL AS missing")).rows[0].missing,
      true,
      'base schema stays unchanged',
    );
    await a.query(moduleSql());
    await a.query(moduleSql());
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
it('four tables, idempotent, forced RLS and no DELETE', async () => {
  const a = await connect();
  try {
    for (const t of ['fw_placements', 'fw_placement_hosts', 'fw_cost_rates', 'fw_cost_charges']) {
      const r = (
        await a.query(
          `SELECT relrowsecurity AND relforcerowsecurity AS forced, has_table_privilege('prima_app','prima.${t}','DELETE') AS del FROM pg_class WHERE oid='prima.${t}'::regclass`,
        )
      ).rows[0];
      assert.equal(r.forced, true, t);
      assert.equal(r.del, false, t);
    }
  } finally {
    await a.end();
  }
});
it('company wall: the host reads its bill, another company reads nothing and cannot write it', async () => {
  await as('co-a', (c) => new PgStore(c as unknown as PoolClient).insert('fwCostCharges', charge('fwcc-a', 'co-a') as any));
  assert.equal((await as('co-a', (c) => new PgStore(c as unknown as PoolClient).list('fwCostCharges' as any))).length, 1);
  assert.equal((await as('co-b', (c) => new PgStore(c as unknown as PoolClient).list('fwCostCharges' as any))).length, 0);
  await assert.rejects(as('co-b', (c) => new PgStore(c as unknown as PoolClient).insert('fwCostCharges', charge('fwcc-b', 'co-a') as any)));
  await assert.rejects(as('co-a', (c) => c.query("DELETE FROM prima.fw_cost_charges WHERE id='fwcc-a'")));
});
it('money checks: no self-approval, no paid without a slip, no unknown status or bad month', async () => {
  for (const over of [
    { status: 'approved', decidedById: 'u-a' },
    { status: 'paid', decidedById: 'u-b', paidDocIds: [] },
    { status: 'settled' },
    { month: '2026-13' },
    { direction: 'sideways' },
    { total: -1 },
  ]) {
    await assert.rejects(
      as('co-m', (c) =>
        new PgStore(c as unknown as PoolClient).insert('fwCostCharges', charge(`fwcc-x-${Math.random()}`, 'co-m', over) as any),
      ),
      JSON.stringify(over),
    );
  }
  await as('co-m', (c) =>
    new PgStore(c as unknown as PoolClient).insert(
      'fwCostCharges',
      charge('fwcc-ok', 'co-m', { status: 'paid', decidedById: 'u-b', paidDocIds: ['d1'] }) as any,
    ),
  );
});
it('one live charge per payer and month: a second live row is refused, a rejected one does not count', async () => {
  const mk = (id: string, over: Record<string, unknown> = {}) =>
    as('co-c', (c) =>
      new PgStore(c as unknown as PoolClient).insert('fwCostCharges', charge(id, 'co-c', { month: '2026-09', ...over }) as any),
    );
  await mk('fwcc-live-1');
  await assert.rejects(mk('fwcc-live-1-r1'));
  await mk('fwcc-live-0', { status: 'rejected', decidedById: 'u-b' });
  await mk('fwcc-live-br', { branchId: 'br-c-1' });
  await mk('fwcc-live-own', { direction: 'fwm_pays_owner' });
});
