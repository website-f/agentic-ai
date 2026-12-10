// Who sets staff posts, on PostgreSQL (Fauzan, 9 Dec 2026: "Let hr admin and it team also can do this. Let act director
// turn on and off for which person can do this" and "For now, no need approval"). Module post-setters-v1 starts with
// HR and IT on and no money-post approval; only the ACT Director changes it, never naming themselves. Synthetic data only.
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
const NOW = myt('2026-12-09', '10:00');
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

describe('Who sets staff posts (PostgreSQL)', () => {
  let db: Db;
  before(async () => {
    await resetDb(URL, NOW);
    db = new Db();
    await admin(mod('accounts-access-v1'));
    await admin(mod('staff-posts-v1'));
    await admin(mod('staff-posts-hr-admin-v1'));
  });
  after(async () => {
    await db.onModuleDestroy();
  });
  const as = (uid: string, fn: (svc: any, u: any) => Promise<any>): Promise<any> => db.asUser(uid, fn, () => NOW);

  it('needs staff-posts-hr-admin-v1, installs repeat-safe, and the IT team sets a plain and a money post at once', async () => {
    await admin(mod('post-setters-v1'));
    await admin(mod('post-setters-v1'));
    const m = await as('u-it-mgr', (svc, u) => svc.posts.map(u));
    assert.equal(m.canSetPost, true);
    assert.deepEqual(m.secondPosts, []);
    const r = await as('u-it-mgr', (svc, u) => svc.posts.setPost(u, { userId: 'u-it-ex2', post: 'it_lead', reason: 'Synthetic' }));
    assert.equal(r.post, 'it_lead');
    const r2 = await as('u-it-mgr', (svc, u) =>
      svc.posts.setPost(u, { userId: 'u-it-ex3', post: 'admin_exec', companyId: 'co-arsh', reason: 'Synthetic' }),
    );
    assert.equal(r2.post, 'admin_exec');
    assert.deepEqual((await userRow('u-it-ex3')).companyIds, ['co-arsh']);
  });

  it('only the ACT Director changes it, as themselves, never naming themselves; the database holds the line', async () => {
    await assert.rejects(
      as('u-pwvsb-hr', (svc, u) => svc.posts.tuneSetters(u, { hrAdmin: true, itTeam: false, reason: 'Synthetic' })),
      /ACT Director/,
    );
    const raw = (uid: string, data: Record<string, unknown>) =>
      as(uid, (svc) => svc.store.transaction((tx: any) => tx.update('postSetters', 'post-setters', data)));
    const { id: _id, ...row } = (await admin(`SELECT data FROM prima.post_setters WHERE id = 'post-setters'`)).rows[0].data;
    await assert.rejects(raw('u-pwvsb-hr', { ...row, itTeam: false, byId: 'u-pwvsb-hr' }));
    await assert.rejects(raw('u-audit', { ...row, userIds: ['u-audit'], byId: 'u-audit' }), /never naming themselves/);
    const saved = await as('u-audit', (svc, u) =>
      svc.posts.tuneSetters(u, { hrAdmin: true, itTeam: false, moneyNeedsSecond: true, reason: 'Synthetic: settled' }),
    );
    assert.equal(saved.itTeam, false);
    await assert.rejects(
      as('u-it-mgr', (svc, u) => svc.posts.setPost(u, { userId: 'u-it-ex4', post: 'it_lead', reason: 'Synthetic' })),
      /ACT Director/,
    );
    // The database refuses IT and a money post from HR, past the app.
    const call = (uid: string, userId: string, post: string, n: number) =>
      as(uid, (svc) =>
        svc.store.setStaffPost({
          id: `post-${'c'.repeat(15)}${n}`,
          userId,
          post,
          detail: { companyId: 'co-sasa' },
          title: 'Synthetic',
          reason: 'Synthetic bypass',
        }),
      );
    await assert.rejects(call('u-it-mgr', 'u-it-ex4', 'it_lead', 1), /Chief of Staff/);
    await assert.rejects(call('u-pwvsb-hr', 'u-it-ex4', 'admin_exec', 2), /Chief of Staff/);
    const ok = (await call('u-pwvsb-hr', 'u-it-ex4', 'it_lead', 3)) as { post: string };
    assert.equal(ok.post, 'it_lead');
  });
});
