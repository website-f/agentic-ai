// Company names for forms on PostgreSQL (db/modules/company-names-v1.sql; Fauzan, 28 Nov 2026: "Ok").
// Before the module: an office account sees only its own companies' names. After it: every company's id and name,
// nothing else; a supervisor still gets none, and the company wall on prima.companies is unchanged.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;
const moduleSql = readFileSync(resolve(__dirname, '../../../../db/modules/company-names-v1.sql'), 'utf8');

describe('Company names for forms on PostgreSQL', () => {
  let owner: Client;
  before(async () => {
    await resetDb(URL);
    owner = new Client({ connectionString: URL });
    await owner.connect();
  });
  after(async () => {
    await owner.end();
  });

  it('lists every company by id and name only for office accounts, once the module is installed', async () => {
    const total = Number((await owner.query('SELECT count(*) AS n FROM prima.companies')).rows[0].n);
    const db = new Db();
    let seenBefore: number;
    try {
      const before = await db.asUser('u-asset-mm', (svc, u) => svc.companyNames(u));
      const visible = await db.asUser('u-asset-mm', (svc, u) => svc.visibleCompanies(u));
      seenBefore = before.length;
      assert.equal(before.length, visible.length, 'before the module only the companies already seen');
      assert.ok(before.length < total);
    } finally {
      await db.onModuleDestroy();
    }
    await owner.query(moduleSql);
    await owner.query(moduleSql); // repeat-safe
    const db2 = new Db();
    try {
      const names = await db2.asUser('u-asset-mm', (svc, u) => svc.companyNames(u));
      assert.equal(names.length, total);
      assert.ok(names.length > seenBefore);
      for (const n of names) assert.deepEqual(Object.keys(n).sort(), ['id', 'name']);
      assert.deepEqual(await db2.asUser('u-sv-sasa', (svc, u) => svc.companyNames(u)), [], 'a supervisor gets none');
      // The raw function also refuses non-office sessions, and the company wall itself is unchanged.
      const raw = await db2.asUser('u-sv-sasa', async (_svc, _u, store) => store.companyNames!());
      assert.deepEqual(raw, []);
      const wall = await db2.asUser('u-asset-mm', async (_svc, _u, store) => store.list('companies', {}));
      assert.equal(wall.length, seenBefore, 'reading prima.companies directly still shows only the companies already seen');
    } finally {
      await db2.onModuleDestroy();
    }
  });
});
