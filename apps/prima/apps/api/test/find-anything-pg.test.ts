// Find anything (idea 1, Fauzan 12 Dec 2026) on PostgreSQL with row-level security: each person finds only records of
// companies they may open. Synthetic data only; DATABASE_URL points at a throwaway local database (the test resets it).
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { after, before, describe, it } from 'node:test';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;

describe('find anything on PostgreSQL', () => {
  let db: Db;
  before(async () => {
    await resetDb(URL);
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  it('a company manager finds own sites and people; another company manager does not', async () => {
    const site = await db.asUser('u-cm-sasa', async (svc, u) => (await svc.sites(u, 'co-sasa'))[0].site);
    const own = await db.asUser('u-cm-sasa', (svc, u) => svc.findAnything(u, site.name));
    assert.ok(own.hits.some((h) => h.kind === 'site' && h.id === site.id));
    const other = await db.asUser('u-cm-inas', (svc, u) => svc.findAnything(u, site.name));
    assert.ok(!other.hits.some((h) => h.id === site.id));
    const short = await db.asUser('u-cm-sasa', (svc, u) => svc.findAnything(u, 'ab'));
    assert.deepEqual(short.hits, []);
  });
});
