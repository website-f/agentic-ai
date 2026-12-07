/** Recruitment steps module table: actual FORCE-RLS company wall in disposable localhost PostgreSQL. Synthetic rows only. */
import assert from 'node:assert/strict';
import { before, after, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client, type PoolClient } from 'pg';
import { PgStore } from '../src/pg-store';
import { migrationSql } from '../src/schema';
import { fwRecruitProblems } from '../src/fw-recruit-readiness';
const base = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(base).hostname)) throw Error('Disposable localhost database required');
const DB = 'prima_fw_recruit_test',
  OWNER = 'prima_fw_recruit_owner';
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
    resolve(process.cwd(), process.cwd().endsWith('/apps/api') ? '../../db/modules/fw-recruit-v1.sql' : 'db/modules/fw-recruit-v1.sql'),
    'utf8',
  );
const row = (id: string, companyId: string) => ({
  id,
  companyId,
  candidateName: 'Synthetic Candidate',
  passportLast4: '0000',
  country: 'NP',
  agency: 'Synthetic Agency',
  plannedTravelOn: null,
  steps: {},
  history: [],
  status: 'open',
  clearedBy: null,
  clearedById: null,
  clearedAt: null,
  arrivedOn: null,
  personId: null,
  stopReason: null,
  stoppedBy: null,
  stoppedAt: null,
  by: 'Synthetic',
  byId: 'u-synthetic',
  at: '2026-11-06T01:00:00.000Z',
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
      (await a.query("SELECT to_regclass('prima.fw_recruit_files') IS NULL AS missing")).rows[0].missing,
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
        "SELECT relrowsecurity AND relforcerowsecurity AS forced, has_table_privilege('prima_app','prima.fw_recruit_files','DELETE') AS del FROM pg_class WHERE oid='prima.fw_recruit_files'::regclass",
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
    await s.insert('fwRecruitFiles', row('fwr-a', 'co-a') as any);
  });
  assert.equal((await as('co-a', (c) => new PgStore(c as unknown as PoolClient).list('fwRecruitFiles' as any))).length, 1);
  assert.equal((await as('co-b', (c) => new PgStore(c as unknown as PoolClient).list('fwRecruitFiles' as any))).length, 0);
  await assert.rejects(as('co-a', (c) => new PgStore(c as unknown as PoolClient).insert('fwRecruitFiles', row('fwr-b', 'co-b') as any)));
  await assert.rejects(as('co-a', (c) => c.query("DELETE FROM prima.fw_recruit_files WHERE id='fwr-a'")));
});
const bad = (id: string, data: unknown) =>
  assert.rejects(as('co-a', (c) => c.query('INSERT INTO prima.fw_recruit_files(id,company_id,data)VALUES($1,$2,$3)', [id, 'co-a', data])));
it('table checks refuse a mismatched company, unknown status or a full passport number', async () => {
  await bad('fwr-x', row('fwr-x', 'co-b'));
  await bad('fwr-y', { ...row('fwr-y', 'co-a'), status: 'OTHER' });
  await bad('fwr-z', { ...row('fwr-z', 'co-a'), passportLast4: 'A1234567' });
});
it('catalogue check fwRecruitProblems passes on the installed module and fails closed on drift', async () => {
  const a = await connect();
  try {
    assert.deepEqual(await fwRecruitProblems(a), []);
    for (const ddl of [
      'GRANT DELETE ON prima.fw_recruit_files TO prima_app',
      'DROP POLICY company_wall ON prima.fw_recruit_files',
      'ALTER TABLE prima.fw_recruit_files NO FORCE ROW LEVEL SECURITY',
      'CREATE POLICY extra ON prima.fw_recruit_files USING (true)',
      'ALTER TABLE prima.fw_recruit_files DROP CONSTRAINT fw_recruit_files_check',
      'DROP TABLE prima.fw_recruit_files',
    ]) {
      await a.query('BEGIN');
      try {
        await a.query(ddl);
        assert.notDeepEqual(await fwRecruitProblems(a), [], ddl);
      } finally {
        await a.query('ROLLBACK');
      }
    }
    assert.deepEqual(await fwRecruitProblems(a), []);
  } finally {
    await a.end();
  }
});
