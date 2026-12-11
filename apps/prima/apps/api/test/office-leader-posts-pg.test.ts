// Agentic Office P189 on PostgreSQL (Fitri, 11 Dec 2026: "make it the IT, HR, ACTs, CEO and system dev can do add
// people in each posts"; leader posts too; "for IT can add but need approval from ACT Director"; and a global admin's
// own account holds its post). Module office-leader-posts-v1. Synthetic data only.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client } from 'pg';
import { myt, postOf, type User } from '@prima/core';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;
const NOW = myt('2026-12-11', '10:00');
const mod = (name: string) => readFileSync(resolve(__dirname, `../../../../db/modules/${name}.sql`), 'utf8');
const FULL = 'u-off-us_p189admin';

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

describe('leader posts, global admins and IT asks on Staff posts (PostgreSQL)', () => {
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
    ])
      await admin(mod(m));
    const full: User = {
      id: FULL,
      name: 'Synthetic Global Admin',
      title: 'Admin',
      role: 'director',
      opsTier: 'ceo',
      companyIds: ['pwvsb'],
      siteIds: [],
    };
    await admin(`INSERT INTO prima.users (id, data) VALUES ($1, $2)`, [FULL, full]);
  });
  after(async () => {
    await db.onModuleDestroy();
  });
  const as = (uid: string, fn: (svc: any, u: any) => Promise<any>): Promise<any> => db.asUser(uid, fn, () => NOW);
  const setPost = (uid: string, input: Record<string, unknown>) => as(uid, (svc, u) => svc.posts.setPost(u, input));
  const direct = (uid: string, userId: string, post: string, n: number) =>
    as(uid, (svc) =>
      svc.store.setStaffPost({
        id: `post-${'c'.repeat(15)}${n}`,
        userId,
        post,
        detail: {},
        title: 'Synthetic',
        reason: 'Synthetic bypass',
      }),
    );

  it('before the module the database refuses a leader post and a global admin; after it, HR fills them', async () => {
    await assert.rejects(
      setPost('u-pwvsb-hr', { userId: 'u-it-ex2', post: 'finance_director', reason: 'Synthetic' }),
      /Not a post Prima can set/,
    );
    await assert.rejects(setPost('u-pwvsb-hr', { userId: FULL, post: 'act_director', reason: 'Synthetic' }), /not set here/);
    await admin(mod('office-leader-posts-v1'));
    await admin(mod('office-leader-posts-v1'));
    const r = await setPost('u-pwvsb-hr', { userId: 'u-it-ex2', post: 'finance_director', reason: 'Synthetic: new FD' });
    assert.equal(r.post, 'finance_director');
    const fd = await userRow('u-it-ex2');
    assert.equal(fd.leadership, 'finance_director');
    assert.equal(postOf(fd), 'finance_director');
  });

  it('a global admin takes the post name only; their full access stays; never the CEO post; taken out again', async () => {
    const r = await setPost('u-audit', { userId: FULL, post: 'act_director', reason: 'Synthetic: she is the ACT Director' });
    assert.equal(r.post, 'act_director');
    const u = await userRow(FULL);
    assert.equal(u.heldPost, 'act_director');
    assert.equal(u.role, 'director');
    assert.equal(u.opsTier, 'ceo');
    assert.equal(postOf(u), 'act_director');
    await assert.rejects(direct('u-pwvsb-hr', FULL, 'ceo', 1), /CEO post stays|Not a post|not set here/);
    await as('u-pwvsb-hr', (svc, me) => svc.posts.clearPost(me, { userId: FULL, reason: 'Synthetic: wrong post' }));
    const c = await userRow(FULL);
    assert.equal(c.heldPost, undefined);
    assert.equal(c.opsTier, 'ceo');
    assert.equal(postOf(c), null);
  });

  it('the IT team asks, HR cannot approve it, the ACT Director does; IT never writes directly nor takes people out', async () => {
    await admin(mod('integrity-v1'));
    const ask = (await setPost('u-it-mgr', { userId: 'u-it-ex4', post: 'it_lead', reason: 'Synthetic: IT asks' })) as {
      pending?: boolean;
      askId?: string;
    };
    assert.equal(ask.pending, true);
    assert.notEqual((await userRow('u-it-ex4')).itRole, 'lead');
    await assert.rejects(
      setPost('u-pwvsb-hr', { userId: 'u-it-ex4', post: 'it_lead', askId: ask.askId, reason: 'Synthetic' }),
      /ACT Director approves/,
    );
    const r = await setPost('u-audit', { userId: 'u-it-ex4', post: 'it_lead', askId: ask.askId, reason: 'Synthetic: approved' });
    assert.equal(r.post, 'it_lead');
    assert.equal((await userRow('u-it-ex4')).itRole, 'lead');
    await assert.rejects(direct('u-it-mgr', 'u-it-ex3', 'it_lead', 2), /ACT Director approves/);
    await assert.rejects(
      as('u-it-mgr', (svc) =>
        svc.store.transaction((tx: any) =>
          tx.clearStaffPost({ id: `post-${'c'.repeat(15)}3`, userId: 'u-it-ex4', reason: 'Synthetic bypass' }),
        ),
      ),
      /ACT Director approves|take people out/,
    );
  });
  it('P190: a global admin holding the ACT Director post switches the post setters on and off', async () => {
    await admin(`UPDATE prima.users SET data = data || '{"heldPost":"act_director"}' WHERE id = $1`, [FULL]);
    await assert.rejects(
      as(FULL, (svc, u) => svc.posts.tuneSetters(u, { hrAdmin: true, itTeam: false, moneyNeedsSecond: false, reason: 'Synthetic' })),
    );
    await admin(mod('office-act-tune-v1'));
    await admin(mod('office-act-tune-v1'));
    const m = await as(FULL, (svc, u) => svc.posts.map(u));
    assert.equal(m.setters.canTune, true);
    await as(FULL, (svc, u) =>
      svc.posts.tuneSetters(u, { hrAdmin: true, itTeam: false, moneyNeedsSecond: false, reason: 'Synthetic: IT off' }),
    );
    assert.equal((await as('u-it-mgr', (svc, u) => svc.posts.map(u))).canSetPost, false);
    await as(FULL, (svc, u) =>
      svc.posts.tuneSetters(u, { hrAdmin: true, itTeam: true, moneyNeedsSecond: false, reason: 'Synthetic: IT on' }),
    );
    assert.equal((await as('u-it-mgr', (svc, u) => svc.posts.map(u))).canSetPost, true);
  });
});
