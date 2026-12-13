// The CEO names the ACT Director and also chooses who sets staff posts, on PostgreSQL (Fauzan, 11 Dec 2026, card "ACT
// Director and CEO"). Module act-director-v1, after post-setters-v1. Synthetic data only.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client } from 'pg';
import { myt } from '@prima/core';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;
const NOW = myt('2026-12-11', '10:00');
const mod = (name: string) => readFileSync(resolve(__dirname, `../../../../db/modules/${name}.sql`), 'utf8');

async function admin(sql: string, params: unknown[] = []) {
  const c = new Client({ connectionString: URL });
  await c.connect();
  try {
    return await c.query(sql, params);
  } finally {
    await c.end();
  }
}
const userRow = async (id: string) => (await admin(`SELECT data FROM prima.users WHERE id = $1`, [id])).rows[0].data;

describe('The CEO names the ACT Director (PostgreSQL)', () => {
  let db: Db;
  before(async () => {
    await resetDb(URL, NOW);
    db = new Db();
    await admin(mod('accounts-access-v1'));
    await admin(mod('staff-posts-v1'));
    await admin(mod('staff-posts-hr-admin-v1'));
    await admin(mod('post-setters-v1'));
  });
  after(async () => {
    await db.onModuleDestroy();
  });
  const as = (uid: string, fn: (svc: any, u: any) => Promise<any>): Promise<any> => db.asUser(uid, fn, () => NOW);

  it('before the module the CEO is told to ask IT, and the database refuses the CEO tuning the list', async () => {
    await assert.rejects(
      as('u-fauzan', (svc, u) => svc.posts.setActDirector(u, { userId: 'u-it-ex2', reason: 'Synthetic' })),
      /act-director-v1/,
    );
    const { id: _id, ...row } = (await admin(`SELECT data FROM prima.post_setters WHERE id = 'post-setters'`)).rows[0].data;
    await assert.rejects(
      as('u-fauzan', (svc) =>
        svc.store.transaction((tx: any) => tx.update('postSetters', 'post-setters', { ...row, itTeam: false, byId: 'u-fauzan' })),
      ),
    );
  });

  it('installs repeat-safe; the CEO tunes the list and names the ACT Director; others are refused by the database', async () => {
    await admin(mod('act-director-v1'));
    await admin(mod('act-director-v1'));
    const saved = await as('u-fauzan', (svc, u) => svc.posts.tuneSetters(u, { hrAdmin: true, itTeam: false, reason: 'Synthetic: CEO' }));
    assert.equal(saved.itTeam, false);
    assert.equal(saved.byId, 'u-fauzan');
    const raw = (uid: string, n: number) =>
      as(uid, (svc) => svc.store.setActDirector({ id: `post-${'d'.repeat(15)}${n}`, userId: 'u-it-ex2', reason: 'Synthetic bypass' }));
    await assert.rejects(raw('u-cos', 1), /Only the CEO/);
    await assert.rejects(raw('u-audit', 2), /Only the CEO/);
    await assert.rejects(
      as('u-fauzan', (svc) => svc.store.setActDirector({ id: `post-${'d'.repeat(15)}3`, userId: 'u-cos', reason: 'Synthetic' })),
      /cannot be named/,
    );
    const r = await as('u-fauzan', (svc, u) => svc.posts.setActDirector(u, { userId: 'u-it-ex2', reason: 'Synthetic: new head' }));
    assert.equal(r.post, 'act_director');
    const now = await userRow('u-it-ex2');
    assert.equal(now.department, 'audit');
    assert.equal(now.actRole, 'lead');
    assert.equal(now.itRole, undefined);
    assert.equal((await userRow('u-audit')).actRole, undefined);
    // The new ACT Director tunes the list; the old one no longer can.
    await as('u-it-ex2', (svc, u) => svc.posts.tuneSetters(u, { hrAdmin: true, itTeam: true, reason: 'Synthetic: new head' }));
    await assert.rejects(as('u-audit', (svc, u) => svc.posts.tuneSetters(u, { hrAdmin: false, itTeam: true, reason: 'Synthetic' })));
  });
});
