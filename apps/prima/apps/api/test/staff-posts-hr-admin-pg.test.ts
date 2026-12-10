// The HR Administrator also sets staff posts, on PostgreSQL (Fauzan, 9 Dec 2026: "Let hr admin also do this"). Before
// module staff-posts-hr-admin-v1 the database refuses the HR Administrator; after it, a plain post is set at once, and a
// post that handles money, pay, stock or controlled items is only asked for and confirmed by the CoS, DCoS or CEO.
// Synthetic data only.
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

describe('HR Administrator sets staff posts (PostgreSQL)', () => {
  let db: Db;
  before(async () => {
    await resetDb(URL, NOW);
    db = new Db();
    await admin(mod('accounts-access-v1'));
    await admin(mod('staff-posts-v1'));
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  const setPost = (uid: string, input: Record<string, unknown>) =>
    db.asUser(
      uid,
      (svc, u) => svc.posts.setPost(u, input),
      () => NOW,
    );

  it('before the module the database refuses the HR Administrator', async () => {
    await assert.rejects(setPost('u-pwvsb-hr', { userId: 'u-it-ex2', post: 'it_lead', reason: 'Synthetic' }), /Chief of Staff/);
    assert.equal((await userRow('u-it-ex2')).itRole, 'executive');
  });

  it('needs staff-posts-v1, installs repeat-safe, and the HR Administrator sets a plain post', async () => {
    await admin(mod('staff-posts-hr-admin-v1'));
    await admin(mod('staff-posts-hr-admin-v1'));
    const r = await setPost('u-pwvsb-hr', { userId: 'u-it-ex2', post: 'it_lead', reason: 'Synthetic: new IT Lead' });
    assert.equal(r.post, 'it_lead');
    assert.equal((await userRow('u-it-ex2')).itRole, 'lead');
    const ch = (await admin(`SELECT data FROM prima.post_changes WHERE data->>'userId' = 'u-it-ex2'`)).rows;
    assert.equal(ch.length, 1);
    assert.equal(ch[0].data.byId, 'u-pwvsb-hr');
  });

  it('the database refuses the HR Administrator a money post, their own post, and anyone else outside HR', async () => {
    const call = (uid: string, userId: string, post: string, n: number) =>
      db.asUser(
        uid,
        (svc) =>
          (svc as any).store.setStaffPost({
            id: `post-${'b'.repeat(15)}${n}`,
            userId,
            post,
            detail: { companyId: 'co-sasa' },
            title: 'Synthetic',
            reason: 'Synthetic bypass',
          }),
        () => NOW,
      );
    await assert.rejects(call('u-pwvsb-hr', 'u-it-ex4', 'admin_exec', 1), /Chief of Staff/);
    await assert.rejects(call('u-pwvsb-hr', 'u-it-ex4', 'finance_leader', 2), /Chief of Staff/);
    await assert.rejects(call('u-pwvsb-hr', 'u-pwvsb-hr', 'it_lead', 3), /not set here/);
    await assert.rejects(call('u-pwvsb-hr', 'u-cos', 'it_lead', 4), /not set here/);
    await assert.rejects(call('u-it-mgr', 'u-it-ex4', 'it_lead', 5), /Chief of Staff/);
    assert.equal((await userRow('u-it-ex4')).role, 'pwvsb_officer');
    // The CoS still sets a money post (no integrity module here, so straight away).
    const r = (await call('u-cos', 'u-it-ex4', 'admin_exec', 6)) as { post: string };
    assert.equal(r.post, 'admin_exec');
  });

  it('with the integrity checks, the HR Administrator asks for a money post and the CoS confirms it', async () => {
    await admin(mod('integrity-v1'));
    const ask = (await setPost('u-pwvsb-hr', {
      userId: 'u-it-ex3',
      post: 'admin_exec',
      companyId: 'co-arsh',
      reason: 'Synthetic move',
    })) as { pending?: boolean; askId?: string };
    assert.equal(ask.pending, true);
    assert.notEqual((await userRow('u-it-ex3')).role, 'admin_exec');
    await assert.rejects(
      setPost('u-pwvsb-hr', { userId: 'u-it-ex3', post: 'admin_exec', askId: ask.askId, reason: 'Own ask' }),
      /another of the CoS|confirms it/,
    );
    const r = await setPost('u-cos', { userId: 'u-it-ex3', post: 'admin_exec', askId: ask.askId, reason: 'Synthetic second check' });
    assert.equal(r.post, 'admin_exec');
    assert.deepEqual((await userRow('u-it-ex3')).companyIds, ['co-arsh']);
  });
});
