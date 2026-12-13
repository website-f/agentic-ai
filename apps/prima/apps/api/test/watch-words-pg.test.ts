// Watch words (idea 6, Fauzan 12 Dec 2026) on PostgreSQL with row-level security: CMS marks seen and mutes in the
// shared CMS settings row; a company manager cannot. Synthetic data only; the test resets the throwaway database.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;

describe('watch words on PostgreSQL', () => {
  let db: Db;
  before(async () => {
    await resetDb(URL);
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  it('CMS reads, marks seen and mutes; a company manager is refused', async () => {
    const v = await db.asUser('u-cms-head', (svc, u) => svc.watchWordsView(u));
    assert.ok(v.words.length > 0);
    await db.asUser('u-cms-head', (svc, u) => svc.watchWordSeen(u, 'postlog:pl-synthetic'));
    await db.asUser('u-cms-head', (svc, u) => svc.muteWatchWord(u, v.words[0], true));
    const after = await db.asUser('u-cms-head', (svc, u) => svc.watchWordsView(u));
    assert.deepEqual(
      after.muted.map((m) => m.word),
      [v.words[0]],
    );
    await assert.rejects(db.asUser('u-cm-sasa', (svc, u) => svc.watchWordsView(u)));
  });
});
