/** Section 240 module table: actual FORCE-RLS company wall in disposable localhost PostgreSQL. Synthetic rows only. */
import assert from 'node:assert/strict';
import { before, after, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client, type PoolClient } from 'pg';
import { PgStore } from '../src/pg-store';
import { migrationSql } from '../src/schema';
import { fwWelfareProblems } from '../src/fw-welfare-readiness';
const base = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(base).hostname)) throw Error('Disposable localhost database required');
const DB = 'prima_fw_welfare_test',
  OWNER = 'prima_fw_welfare_owner';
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
    resolve(process.cwd(), process.cwd().endsWith('/apps/api') ? '../../db/modules/fw-welfare-v1.sql' : 'db/modules/fw-welfare-v1.sql'),
    'utf8',
  );
const row = (id: string, companyId: string) => ({
  id,
  companyId,
  personId: 'p-synthetic',
  kind: 'WELFARE',
  checkedOn: '2026-11-03',
  concerns: [],
  note: '',
  docIds: [],
  by: 'Synthetic',
  byId: 'u-synthetic',
  at: '2026-11-03T01:00:00.000Z',
  status: 'clear',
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
      (await a.query("SELECT to_regclass('prima.fw_welfare_checks') IS NULL AS missing")).rows[0].missing,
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
it('module is idempotent, forces RLS and grants no DELETE', async () => {
  const a = await connect();
  try {
    const r = (
      await a.query(
        "SELECT relrowsecurity AND relforcerowsecurity AS forced, has_table_privilege('prima_app','prima.fw_welfare_checks','DELETE') AS del FROM pg_class WHERE oid='prima.fw_welfare_checks'::regclass",
      )
    ).rows[0];
    assert.equal(r.forced, true);
    assert.equal(r.del, false);
  } finally {
    await a.end();
  }
});
it('PgStore writes and reads inside the company wall only', async () => {
  await as('co-a', async (c) => {
    const s = new PgStore(c as unknown as PoolClient);
    await s.insert('fwWelfareChecks', row('fwc-a', 'co-a') as any);
  });
  assert.equal((await as('co-a', (c) => new PgStore(c as unknown as PoolClient).list('fwWelfareChecks' as any))).length, 1);
  assert.equal((await as('co-b', (c) => new PgStore(c as unknown as PoolClient).list('fwWelfareChecks' as any))).length, 0);
  await assert.rejects(as('co-a', (c) => new PgStore(c as unknown as PoolClient).insert('fwWelfareChecks', row('fwc-b', 'co-b') as any)));
  await assert.rejects(as('co-a', (c) => c.query("DELETE FROM prima.fw_welfare_checks WHERE id='fwc-a'")));
});
it('table checks refuse a mismatched company or unknown kind', async () => {
  await assert.rejects(
    as('co-a', (c) =>
      c.query('INSERT INTO prima.fw_welfare_checks(id,company_id,data)VALUES($1,$2,$3)', ['fwc-x', 'co-a', { ...row('fwc-x', 'co-b') }]),
    ),
  );
  await assert.rejects(
    as('co-a', (c) =>
      c.query('INSERT INTO prima.fw_welfare_checks(id,company_id,data)VALUES($1,$2,$3)', [
        'fwc-y',
        'co-a',
        { ...row('fwc-y', 'co-a'), kind: 'OTHER' },
      ]),
    ),
  );
});
it('catalogue check fwWelfareProblems passes on the installed module and fails closed on drift', async () => {
  const a = await connect();
  try {
    assert.deepEqual(await fwWelfareProblems(a), []);
    for (const ddl of [
      'GRANT DELETE ON prima.fw_welfare_checks TO prima_app',
      'DROP POLICY company_wall ON prima.fw_welfare_checks',
      'ALTER TABLE prima.fw_welfare_checks NO FORCE ROW LEVEL SECURITY',
      'CREATE POLICY extra ON prima.fw_welfare_checks USING (true)',
      'ALTER TABLE prima.fw_welfare_checks DROP CONSTRAINT fw_welfare_checks_check',
      'DROP TABLE prima.fw_welfare_checks',
    ]) {
      await a.query('BEGIN');
      try {
        await a.query(ddl);
        assert.notDeepEqual(await fwWelfareProblems(a), [], ddl);
      } finally {
        await a.query('ROLLBACK');
      }
    }
    assert.deepEqual(await fwWelfareProblems(a), []);
  } finally {
    await a.end();
  }
});
