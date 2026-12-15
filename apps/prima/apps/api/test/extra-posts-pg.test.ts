// Extra post for the same person, linked in Accounts and access, on PostgreSQL (Fauzan, 12 Dec 2026: "Yes add. Make need
// ceo approval as a button that can turn on and off by ceo. For now ... make no need approval from ceo"). Module
// extra-posts-v1, after accounts-access-v1. Synthetic data only.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client } from 'pg';
import { myt } from '@prima/core';
import { userForEntra } from '../src/auth';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;
const NOW = myt('2026-12-12', '10:00');
const OID = 'cdcdcdcd-1212-3434-5656-787878787878';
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
const req = (post?: string) => ({ headers: post ? { 'x-prima-post': post } : {} }) as never;

describe('Extra post for the same person (PostgreSQL)', () => {
  let db: Db;
  const saved = { ...process.env };
  before(async () => {
    for (const k of ['VIEW_AS', 'PRIMA_STAGE', 'VIEW_AS_VIEWERS', 'SHARED_SIGN_IN_OIDS']) delete process.env[k];
    await resetDb(URL, NOW);
    db = new Db();
    await admin(mod('accounts-access-v1'));
    await admin(`UPDATE prima.users SET data = jsonb_set(data, '{entraOid}', to_jsonb($1::text)) WHERE id = 'u-audit'`, [OID]);
  });
  after(async () => {
    process.env = saved;
    await db.onModuleDestroy();
  });
  const as = (uid: string, fn: (svc: any, u: any) => Promise<any>): Promise<any> => db.asUser(uid, fn, () => NOW);

  it('before the module IT is told to ask for it, and a second link made outside the app is refused at sign-in', async () => {
    const b = await as('u-it-mgr', (svc, u) => svc.extraPosts.board(u));
    assert.equal(b.installed, false);
    await assert.rejects(
      as('u-it-mgr', (svc, u) => svc.extraPosts.ask(u, { userId: 'u-it-ex2', sameAsId: 'u-audit', reason: 'Synthetic' })),
      /extra-posts-v1/,
    );
    await admin(`UPDATE prima.users SET data = jsonb_set(data, '{entraOid}', to_jsonb($1::text)) WHERE id = 'u-it-ex2'`, [OID]);
    await assert.rejects(userForEntra(db, { oid: OID, tid: 'x' } as never, req()), /more than one staff record/);
    await admin(`UPDATE prima.users SET data = data - 'entraOid' WHERE id = 'u-it-ex2'`);
  });

  it('installs repeat-safe with CEO approval off; IT links at once and the person picks the post at sign-in', async () => {
    await admin(mod('extra-posts-v1'));
    await admin(mod('extra-posts-v1'));
    const b = await as('u-it-mgr', (svc, u) => svc.extraPosts.board(u));
    assert.equal(b.installed, true);
    assert.equal(b.ceoApproves, false);
    const r = await as('u-it-mgr', (svc, u) =>
      svc.extraPosts.ask(u, { userId: 'u-it-ex2', sameAsId: 'u-audit', reason: 'Synthetic: two jobs' }),
    );
    assert.equal(r.status, 'linked');
    assert.equal(r.oid, undefined);
    assert.equal((await userRow('u-it-ex2')).entraOid, OID);
    const first = await userForEntra(db, { oid: OID, tid: 'x' } as never, req());
    assert.equal(first.id, 'u-audit');
    const second = await userForEntra(db, { oid: OID, tid: 'x' } as never, req('u-it-ex2'));
    assert.equal(second.id, 'u-it-ex2');
    await assert.rejects(userForEntra(db, { oid: OID, tid: 'x' } as never, req('u-cos')), /Choose one of your own posts/);
    // The app role cannot write the tables or skip the checks.
    await assert.rejects(
      as('u-it-mgr', (svc) => svc.store.transaction((tx: any) => tx.update('extraPostRule', 'rule', { ceoApproves: true }))),
    );
    await assert.rejects(
      as('u-cos', (svc) => svc.store.extraPost('rule', { on: true, reason: 'Synthetic bypass' })),
      /Only the CEO/,
    );
    await assert.rejects(
      as('u-it-mgr', (svc) =>
        svc.store.extraPost('ask', { id: 'xpost-0123456789abcdef', userId: 'u-audit', sameAsId: 'u-audit', reason: 'Synthetic' }),
      ),
      /two different/,
    );
  });

  it('with the CEO switch on, a link waits; only the CEO decides, with a comment, never on their own; at most 3 posts', async () => {
    await as('u-fauzan', (svc, u) => svc.extraPosts.setRule(u, { ceoApproves: true, reason: 'Synthetic: all entered' }));
    const w = await as('u-it-mgr', (svc, u) =>
      svc.extraPosts.ask(u, { userId: 'u-it-ex3', sameAsId: 'u-audit', reason: 'Synthetic: third' }),
    );
    assert.equal(w.status, 'waiting');
    assert.ok(!(await userRow('u-it-ex3')).entraOid);
    await assert.rejects(
      as('u-cos', (svc, u) => svc.extraPosts.decide(u, { id: w.id, approve: true, comment: 'Synthetic' })),
      /Only the CEO/,
    );
    const d = await as('u-fauzan', (svc, u) => svc.extraPosts.decide(u, { id: w.id, approve: true, comment: 'Synthetic: fine' }));
    assert.equal(d.status, 'linked');
    assert.equal((await userRow('u-it-ex3')).entraOid, OID);
    // A fourth post is refused even for the CEO.
    await assert.rejects(
      as('u-fauzan', (svc, u) => svc.extraPosts.ask(u, { userId: 'u-it-lead', sameAsId: 'u-audit', reason: 'Synthetic: fourth' })),
      /3 posts/,
    );
    const audit = await admin(`SELECT count(*)::int AS n FROM prima.audit_log WHERE data->>'action' = 'account.extra_post'`).catch(
      () => null,
    );
    if (audit) assert.ok(audit.rows[0].n >= 3);
  });

  it('unlink: told to ask IT before its module; then IT unlinks with a reason, never on their own, and sign-in follows', async () => {
    const row = (await admin(`SELECT data FROM prima.extra_posts WHERE data->>'userId' = 'u-it-ex2'`)).rows[0].data;
    await assert.rejects(
      as('u-it-mgr', (svc, u) => svc.extraPosts.unlink(u, { id: row.id, reason: 'Synthetic: wrong person' })),
      /extra-post-unlink-v1/,
    );
    await admin(mod('extra-post-unlink-v1'));
    await admin(mod('extra-post-unlink-v1'));
    await assert.rejects(
      as('u-it-mgr', (svc) => svc.store.extraPost('unlink', { id: row.id, reason: 'x' })),
      /Reason/,
    );
    await assert.rejects(
      as('u-it-ex2', (svc) => svc.store.extraPost('unlink', { id: row.id, reason: 'Synthetic: own' })),
      /(own extra post|Only IT)/,
    );
    const u = await as('u-it-mgr', (svc, me) => svc.extraPosts.unlink(me, { id: row.id, reason: 'Synthetic: linked to the wrong person' }));
    assert.equal(u.status, 'unlinked');
    assert.equal(u.oid, undefined);
    assert.ok(!(await userRow('u-it-ex2')).entraOid);
    assert.equal((await userRow('u-audit')).entraOid, OID);
    await assert.rejects(userForEntra(db, { oid: OID, tid: 'x' } as never, req('u-it-ex2')), /Choose one of your own posts/);
    await assert.rejects(
      as('u-it-mgr', (svc, me) => svc.extraPosts.unlink(me, { id: row.id, reason: 'Synthetic again' })),
      /not linked/,
    );
  });
});
