// Guard needs look-ahead (idea 4, Fauzan 12 Dec 2026) on PostgreSQL with row-level security: read only, own company
// for the company head. Synthetic data only; DATABASE_URL points at a throwaway local database (the test resets it).
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;

describe('guard needs on PostgreSQL', () => {
  let db: Db;
  before(async () => {
    await resetDb(URL);
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  it('the company manager reads own company; another company manager is refused', async () => {
    const r = await db.asUser('u-cm-sasa', (svc, u) => svc.guardNeeds(u, 'co-sasa'));
    assert.ok(r.months.length >= 1);
    assert.ok(r.months[0].have > 0);
    await assert.rejects(db.asUser('u-cm-inas', (svc, u) => svc.guardNeeds(u, 'co-sasa')));
  });
});
