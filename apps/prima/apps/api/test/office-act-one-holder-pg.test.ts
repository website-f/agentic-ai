// Agentic Office P195 on PostgreSQL (audit against upstream bd6b6618): one ACT Director. Filling the ACT Director post on
// Staff posts (P189, any post setter) ends any other holder's ACT Director role, as set_act_director does.
// Module office-act-one-holder-v1. Synthetic data only.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client } from 'pg';
import { myt, type User } from '@prima/core';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;
const NOW = myt('2026-12-14', '10:00');
const mod = (name: string) => readFileSync(resolve(__dirname, `../../../../db/modules/${name}.sql`), 'utf8');
const FULL = 'u-off-us_p195admin';

async function admin(sql: string, params: unknown[] = []) {
  const c = new Client({ connectionString: URL });
  await c.connect();
  try {
    return await c.query(sql, params);
  } finally {
    await c.end();
  }
}
const userRow = async (id: string) => (await admin(`SELECT data FROM prima.users WHERE id = $1`, [id])).rows[0].data as User;
const leads = async () =>
  (await admin(`SELECT id FROM prima.users WHERE data->>'actRole' = 'lead' OR data->>'heldPost' = 'act_director' ORDER BY id`)).rows.map(
    (r) => r.id as string,
  );

describe('one ACT Director when the post is filled on Staff posts (PostgreSQL)', () => {
  let db: Db;
  before(async () => {
    await resetDb(URL, NOW);
    db = new Db();
    for (const m of [
      'accounts-access-v1',
      'staff-posts-v1',
      'office-staff-posts-clear-v1',
      'staff-posts-hr-admin-v1',
      'post-setters-v1',
      'office-post-setters-act-v1',
      'office-leader-posts-v1',
      'office-act-one-holder-v1',
      'office-act-one-holder-v1',
    ])
      await admin(mod(m));
    const full: User = { id: FULL, name: 'Synthetic Global Admin', title: 'Admin', role: 'director', opsTier: 'ceo', companyIds: ['pwvsb'], siteIds: [] };
    await admin(`INSERT INTO prima.users (id, data) VALUES ($1, $2)`, [FULL, full]);
  });
  after(async () => {
    await db.onModuleDestroy();
  });
  const as = (uid: string, fn: (svc: any, u: any) => Promise<any>): Promise<any> => db.asUser(uid, fn, () => NOW);
  const setPost = (uid: string, input: Record<string, unknown>) => as(uid, (svc, u) => svc.posts.setPost(u, input));

  it('HR fills the ACT Director post: the old ACT Director stops being one; a global admin taking the post ends it again', async () => {
    const was = await leads();
    assert.ok(was.length === 1 && was[0] !== 'u-it-ex2');
    const r = await setPost('u-pwvsb-hr', { userId: 'u-it-ex2', post: 'act_director', reason: 'Synthetic: new ACT Director' });
    assert.equal(r.post, 'act_director');
    assert.deepEqual(await leads(), ['u-it-ex2']);
    const old = await userRow(was[0]);
    assert.equal(old.actRole, undefined);
    assert.equal(old.department, 'audit');
    await setPost('u-pwvsb-hr', { userId: FULL, post: 'act_director', reason: 'Synthetic: the admin holds it' });
    assert.deepEqual(await leads(), [FULL]);
    assert.equal((await userRow('u-it-ex2')).actRole, undefined);
  });
});
