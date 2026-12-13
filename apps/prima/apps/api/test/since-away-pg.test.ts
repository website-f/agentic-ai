// Since you were away (idea 7, Fauzan 12 Dec 2026) on PostgreSQL with row-level security: the starting point is kept on
// the person's own record. Synthetic data only; the test resets the throwaway database.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;

describe('since you were away on PostgreSQL', () => {
  let db: Db;
  before(async () => {
    await resetDb(URL);
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  it('first sign-in keeps the starting point; the next sees no change', async () => {
    const first = await db.asUser('u-it-ex3', (svc, u) => svc.sinceAway(u));
    assert.ok(first);
    assert.equal(first.since, null);
    const next = await db.asUser('u-it-ex3', (svc, u) => svc.sinceAway(u));
    assert.ok(next?.since);
    assert.deepEqual(next.added, []);
    assert.deepEqual(next.finished, []);
  });
});
