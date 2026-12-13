// IT guard look-up across the group on PostgreSQL (db/modules/it-guard-names-v1.sql; lost-features fix F4, Fauzan
// 12 Dec 2026 card "F1, F2, F3 and F4"). Before the module: IT sees only companies it already covers. After it: names,
// staff numbers and company of every company's guards, nothing else; a supervisor gets none; the people wall is unchanged.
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
const moduleSql = readFileSync(resolve(__dirname, '../../../../db/modules/it-guard-names-v1.sql'), 'utf8');

describe('IT guard look-up across the group on PostgreSQL', () => {
  let owner: Client;
  before(async () => {
    await resetDb(URL);
    owner = new Client({ connectionString: URL });
    await owner.connect();
  });
  after(async () => {
    await owner.end();
  });

  it('shows IT the names and staff numbers of every company, once the module is installed', async () => {
    const companies = Number(
      (
        await owner.query(
          "SELECT count(DISTINCT company_id) AS n FROM prima.people WHERE coalesce(data->>'role','') <> 'office' AND coalesce(data->>'status','') <> 'left'",
        )
      ).rows[0].n,
    );
    const db = new Db();
    let before: { company?: string }[];
    try {
      before = await db.asUser('u-it-ex1', (svc, u) => svc.guardNames(u, '*', ''));
    } finally {
      await db.onModuleDestroy();
    }
    await owner.query(moduleSql);
    await owner.query(moduleSql); // repeat-safe
    const db2 = new Db();
    try {
      const rows = await db2.asUser('u-it-ex1', (svc, u) => svc.guardNames(u, '*', ''));
      assert.ok(rows.length > 0);
      assert.ok(rows.length >= before.length);
      const seen = new Set(rows.map((r) => r.company));
      assert.ok(seen.size >= Math.min(companies, 2), 'guards from more than one company');
      for (const r of rows) assert.deepEqual(Object.keys(r).sort(), ['company', 'id', 'name', 'staffNo']);
      const one = rows[0];
      const found = await db2.asUser('u-it-ex1', (svc, u) => svc.guardNames(u, '*', one.staffNo || one.name));
      assert.ok(
        found.some((r) => r.id === one.id),
        'search by staff number or name',
      );
      const raw = await db2.asUser('u-sv-sasa', async (_svc, _u, store) => store.itGuardNames!(''));
      assert.deepEqual(raw, [], 'a supervisor gets none from the raw function');
      const wall = await db2.asUser('u-it-ex1', async (_svc, _u, store) => store.list('people', {}));
      assert.ok(wall.length < rows.length || rows.length === 0, 'reading prima.people directly is still walled');
    } finally {
      await db2.onModuleDestroy();
    }
  });
});
