// Sales forecast (idea 9, Fauzan 12 Dec 2026) on PostgreSQL with row-level security: the COO sets a target on the
// company record; the company manager reads own company only. Synthetic data only; the test resets the database.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { after, before, describe, it } from 'node:test';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;

describe('sales forecast on PostgreSQL', () => {
  let db: Db;
  before(async () => {
    await resetDb(URL);
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  it('the COO sets the target once the module is in; the company manager sees it for own company only', async () => {
    const before = await db.asUser('u-cm-sasa', (svc, u) => svc.salesForecast(u));
    const year = before.year;
    assert.equal(before.companies[0].target, null);
    await assert.rejects(
      db.asUser('u-coo', (svc, u) => svc.setSalesTarget(u, 'co-sasa', { year, amount: 1 })),
      /not switched on/,
    );
    const c = new Client({ connectionString: URL });
    await c.connect();
    try {
      await c.query(readFileSync(resolve(__dirname, '../../../../db/modules/sales-targets-v1.sql'), 'utf8'));
    } finally {
      await c.end();
    }
    await db.onModuleDestroy();
    db = new Db();
    await db.asUser('u-coo', (svc, u) => svc.setSalesTarget(u, 'co-sasa', { year, amount: 123000 }));
    const f = await db.asUser('u-cm-sasa', (svc, u) => svc.salesForecast(u));
    assert.deepEqual(
      f.companies.map((c) => c.companyId),
      ['co-sasa'],
    );
    assert.equal(f.companies[0].target, 123000);
    await assert.rejects(db.asUser('u-cm-sasa', (svc, u) => svc.setSalesTarget(u, 'co-sasa', { year, amount: 1 })));
  });
});
