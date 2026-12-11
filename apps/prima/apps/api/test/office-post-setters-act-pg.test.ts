// Agentic Office P188 on PostgreSQL (Fitri, 11 Dec 2026: "in staff posts the ceo, act director and IT should be able to
// add people in each posts"). Module office-post-setters-act-v1: the ACT Director always sets posts, and the staff who
// set posts also take people out while no money post waits for a second person. Synthetic data only.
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

describe('ACT Director and IT set and clear staff posts (PostgreSQL)', () => {
  let db: Db;
  before(async () => {
    await resetDb(URL, NOW);
    db = new Db();
    for (const m of ['accounts-access-v1', 'staff-posts-v1', 'office-staff-posts-clear-v1', 'staff-posts-hr-admin-v1', 'post-setters-v1'])
      await admin(mod(m));
  });
  after(async () => {
    await db.onModuleDestroy();
  });
  const as = (uid: string, fn: (svc: any, u: any) => Promise<any>): Promise<any> => db.asUser(uid, fn, () => NOW);
  const marker = async () =>
    (
      await admin(
        `SELECT coalesce(obj_description(to_regprocedure('prima.post_hr_admin(text)'), 'pg_proc'), '') LIKE 'office-post-setters-act-v1%' AS ok`,
      )
    ).rows[0].ok;

  it('installs repeat-safe; the ACT Director adds a person to a post and HR takes them out (P189: IT does not)', async () => {
    assert.equal(await marker(), false);
    await admin(mod('office-post-setters-act-v1'));
    await admin(mod('office-post-setters-act-v1'));
    assert.equal(await marker(), true);
    const m = await as('u-audit', (svc, u) => svc.posts.map(u));
    assert.equal(m.canSetPost, true, 'the ACT Director sets posts');
    const r = await as('u-audit', (svc, u) => svc.posts.setPost(u, { userId: 'u-it-ex2', post: 'it_lead', reason: 'Synthetic' }));
    assert.equal(r.post, 'it_lead');
    await assert.rejects(
      as('u-it-mgr', (svc, u) => svc.posts.clearPost(u, { userId: 'u-it-ex2', reason: 'Synthetic: wrong person' })),
      /take people out of posts/,
    );
    const c = await as('u-pwvsb-hr', (svc, u) => svc.posts.clearPost(u, { userId: 'u-it-ex2', reason: 'Synthetic: wrong person' }));
    assert.ok(c);
    const after = (await admin(`SELECT data FROM prima.users WHERE id = 'u-it-ex2'`)).rows[0].data;
    assert.equal(after.title, 'Staff');
  });

  it('with the money-post approval on, only the CoS, DCoS or CEO take people out, in the app and the database', async () => {
    await as('u-audit', (svc, u) => svc.posts.setPost(u, { userId: 'u-it-ex3', post: 'it_lead', reason: 'Synthetic' }));
    await as('u-audit', (svc, u) =>
      svc.posts.tuneSetters(u, { hrAdmin: true, itTeam: true, moneyNeedsSecond: true, reason: 'Synthetic: settled' }),
    );
    await assert.rejects(
      as('u-it-mgr', (svc, u) => svc.posts.clearPost(u, { userId: 'u-it-ex3', reason: 'Synthetic' })),
      /take people out of posts/,
    );
    await assert.rejects(
      as('u-it-mgr', (svc) =>
        svc.store.transaction((tx: any) =>
          tx.clearStaffPost({ id: `post-${'d'.repeat(16)}`, userId: 'u-it-ex3', reason: 'Synthetic bypass' }),
        ),
      ),
      /take people out of posts/,
    );
  });
});
