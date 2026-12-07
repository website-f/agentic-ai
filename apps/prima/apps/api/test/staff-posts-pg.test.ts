// Staff posts on PostgreSQL (Fauzan, 28 Nov 2026; decision card: "HR Director or CEO sets directly"). Before module
// staff-posts-v1 the map shows and every change is refused in words; after it, only prima.set_staff_post changes a
// person's post, for the Chief of Staff, the Deputy or the CEO, and the database checks the rules again when the
// application is bypassed. Synthetic data only.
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
const NOW = myt('2026-11-28', '10:00');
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

describe('Staff posts (PostgreSQL)', () => {
  let db: Db;
  before(async () => {
    await resetDb(URL, NOW);
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  it('before the module: the map shows, setting a post is refused in words, and the module needs accounts-access-v1', async () => {
    const m = await db.asUser(
      'u-fauzan',
      (svc, u) => svc.posts.map(u),
      () => NOW,
    );
    assert.equal(m.installed, false);
    assert.ok(m.rows.find((r) => r.key === 'it_executive')!.filled >= 1);
    await assert.rejects(
      db.asUser(
        'u-fauzan',
        (svc, u) => svc.posts.setPost(u, { userId: 'u-it-ex2', post: 'it_lead', reason: 'Synthetic' }),
        () => NOW,
      ),
      /staff-posts-v1/,
    );
    await assert.rejects(admin(mod('staff-posts-v1')), /accounts-access-v1/);
  });

  it('installs after accounts-access-v1 and is repeat-safe', async () => {
    await admin(mod('accounts-access-v1'));
    await admin(mod('staff-posts-v1'));
    await admin(mod('staff-posts-v1'));
    const rls = (
      await admin(
        `SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname IN ('post_changes','post_notes','post_plans','post_sectors') ORDER BY relname`,
      )
    ).rows;
    assert.deepEqual(
      rls.map((r) => [r.relname, r.relrowsecurity, r.relforcerowsecurity]),
      [
        ['post_changes', true, true],
        ['post_notes', true, true],
        ['post_plans', true, true],
        ['post_sectors', true, true],
      ],
    );
  });

  it('the CEO sets a post: the account changes, the history and the audit are written', async () => {
    const r = await db.asUser(
      'u-fauzan',
      (svc, u) => svc.posts.setPost(u, { userId: 'u-it-ex2', post: 'it_lead', reason: 'Synthetic promotion' }),
      () => NOW,
    );
    assert.equal(r.post, 'it_lead');
    const u = (await admin(`SELECT data FROM prima.users WHERE id = 'u-it-ex2'`)).rows[0].data;
    assert.equal(u.itRole, 'lead');
    assert.equal(u.title, 'IT Lead');
    const h = (await admin(`SELECT data FROM prima.post_changes WHERE data->>'userId' = 'u-it-ex2'`)).rows.map((x) => x.data);
    assert.equal(h.length, 1);
    assert.equal(h[0].before.fields.itRole, 'executive');
    assert.equal(h[0].byId, 'u-fauzan');
    const a = (await admin(`SELECT count(*)::int AS n FROM prima.audit WHERE data->>'action' = 'org.post_set'`)).rows[0].n;
    assert.equal(a, 1);
    const m = await db.asUser(
      'u-cos',
      (svc, x) => svc.posts.map(x),
      () => NOW,
    );
    assert.equal(m.installed, true);
    assert.equal(m.history[0].to, 'IT Lead');
  });

  it('moving into a company office post sets the one company and ends other company access', async () => {
    const live = async () =>
      (await admin(`SELECT count(*)::int AS n FROM prima.grants WHERE data->>'userId' = 'u-it-ex3' AND data->>'validTo' >= '2026-11-28'`))
        .rows[0].n;
    const before = await live();
    const r = await db.asUser(
      'u-cos',
      (svc, u) => svc.posts.setPost(u, { userId: 'u-it-ex3', post: 'admin_exec', companyId: 'co-arsh', reason: 'Synthetic move' }),
      () => NOW,
    );
    assert.equal(r.endedGrants, before);
    assert.equal(await live(), 0);
    const u = (await admin(`SELECT data FROM prima.users WHERE id = 'u-it-ex3'`)).rows[0].data;
    assert.equal(u.role, 'admin_exec');
    assert.deepEqual(u.companyIds, ['co-arsh']);
    assert.equal(u.department, undefined);
  });

  it('the database refuses a bypass: other people, own account, leaders, direct writes', async () => {
    const call = (uid: string, userId: string, post = 'it_lead') =>
      db.asUser(
        uid,
        (svc) =>
          (svc as any).store.setStaffPost({
            id: `post-${'a'.repeat(15)}${uid.length % 10}`,
            userId,
            post,
            detail: {},
            title: 'IT Lead',
            reason: 'Synthetic bypass',
          }),
        () => NOW,
      );
    await assert.rejects(call('u-it-mgr', 'u-it-ex4'), /Chief of Staff/);
    await assert.rejects(call('u-pwvsb-hr', 'u-it-ex4'), /Chief of Staff/);
    await assert.rejects(call('u-cos', 'u-cos', 'hr'), /not set here/);
    await assert.rejects(call('u-cos', 'u-chair', 'hr'), /not set here/);
    await assert.rejects(call('u-cos', 'u-fauzan', 'hr'), /not set here/);
    await assert.rejects(call('u-cos', 'u-asset-dir', 'hr'), /not set here/);
    await assert.rejects(call('u-cos', 'u-it-ex4', 'chairman'), /Not a post/);
    await assert.rejects(call('u-cos', 'u-it-ex4', 'finance_leader'), /Finance team/);
    // Straight into the tables as the app role: refused.
    await assert.rejects(
      db.asUser(
        'u-cos',
        (svc) => (svc as any).store.insert('postChanges', { id: 'post-x', userId: 'u-it-ex4', byId: 'u-cos' }),
        () => NOW,
      ),
      /permission denied|row-level security/,
    );
    await assert.rejects(
      db.asUser(
        'u-cos',
        (svc) => (svc as any).store.update('users', 'u-it-ex4', { itRole: 'manager' }),
        () => NOW,
      ),
      /permission denied|row-level security|not allowed|0 rows|not found/i,
    );
    const u = (await admin(`SELECT data FROM prima.users WHERE id = 'u-it-ex4'`)).rows[0].data;
    assert.equal(u.itRole, 'executive');
  });

  it('job description lines: the CoS writes them, an IT executive cannot, everyone reads them; history only for HR and leaders', async () => {
    await db.asUser(
      'u-cos',
      (svc, u) => svc.posts.setNote(u, { post: 'it_lead', lines: ['Keeps the domain list current'], reason: 'Synthetic JD' }),
      () => NOW,
    );
    await assert.rejects(
      db.asUser(
        'u-it-ex1',
        (svc) => (svc as any).store.insert('postNotes', { id: 'it_lead', lines: [], reason: 'x', by: 'x', byId: 'u-it-ex1', at: NOW }),
        () => NOW,
      ),
      /row-level security|duplicate|permission/,
    );
    const m = await db.asUser(
      'u-it-ex1',
      (svc, u) => svc.posts.map(u),
      () => NOW,
    );
    assert.deepEqual(m.rows.find((r) => r.key === 'it_lead')!.hrLines, ['Keeps the domain list current']);
    const seen: unknown[] = await db.asUser(
      'u-it-ex1',
      (svc) => (svc as any).store.list('postChanges', {}),
      () => NOW,
    );
    assert.equal(seen.length, 0);
    const hr: unknown[] = await db.asUser(
      'u-pwvsb-hr',
      (svc) => (svc as any).store.list('postChanges', {}),
      () => NOW,
    );
    assert.equal(hr.length, 2);
  });

  it('company sectors (Fauzan, 28 Nov 2026): the CEO sets one, the chart follows, the database refuses bypasses', async () => {
    const s = await db.asUser(
      'u-fauzan',
      (svc, u) =>
        svc.posts.setSector(u, {
          name: 'Central sector',
          companyIds: ['co-sasa', 'co-arsh', 'co-inas'],
          headId: 'u-cm-arsh',
          reason: 'Synthetic sector',
        }),
      () => NOW,
    );
    const m = await db.asUser(
      'u-fauzan',
      (svc, u) => svc.posts.map(u),
      () => NOW,
    );
    const head = m.rows.find((r) => r.key === 'sector_head')!;
    assert.deepEqual(
      head.holders.map((h) => h.id),
      ['u-cm-arsh'],
    );
    assert.ok(head.holders[0].under.some((x) => x.id === 'u-cm-inas'));
    // The IT executive's own view reads the sector rows (chart lines) but names only their own line.
    const ex = await db.asUser(
      'u-it-ex1',
      (svc, u) => svc.posts.map(u),
      () => NOW,
    );
    assert.equal(ex.rows.find((r) => r.key === 'sector_head')!.holders.length, 0);
    // The sector head's own post is refused by the database too.
    await assert.rejects(
      db.asUser(
        'u-cos',
        (svc) =>
          (svc as any).store.setStaffPost({
            id: `post-${'b'.repeat(16)}`,
            userId: 'u-cm-arsh',
            post: 'hr',
            detail: {},
            title: 'HR',
            reason: 'Synthetic bypass',
          }),
        () => NOW,
      ),
      /not set here/,
    );
    // Straight into the table: an IT executive is refused; even the CoS cannot put a company in two sectors or name a head from outside.
    const row = (id: string, by: string, companyIds: string[], headId: string | null) => ({
      id,
      name: 'X',
      companyIds,
      headId,
      reason: 'Synthetic',
      by: 'x',
      byId: by,
      at: NOW,
    });
    await assert.rejects(
      db.asUser(
        'u-it-ex1',
        (svc) => (svc as any).store.insert('postSectors', row('sector-x', 'u-it-ex1', ['co-04'], null)),
        () => NOW,
      ),
      /row-level security|permission/,
    );
    await assert.rejects(
      db.asUser(
        'u-cos',
        (svc) => (svc as any).store.insert('postSectors', row('sector-y', 'u-cos', ['co-inas'], null)),
        () => NOW,
      ),
      /one sector only/,
    );
    await assert.rejects(
      db.asUser(
        'u-cos',
        (svc) => (svc as any).store.insert('postSectors', row('sector-z', 'u-cos', ['co-04'], 'u-it-ex1')),
        () => NOW,
      ),
      /Company Manager/,
    );
    await assert.rejects(
      admin(`INSERT INTO prima.post_sectors (id, data) VALUES ('sector-big', $1)`, [
        JSON.stringify(row('sector-big', 'u-cos', ['a', 'b', 'c', 'd', 'e', 'f'], null)),
      ]),
      /post_sectors_companies|licensed companies only/,
    );
    const a = (
      await admin(`SELECT count(*)::int AS n FROM prima.audit WHERE data->>'action' = 'org.sector_set' AND data->>'entityId' = $1`, [s.id])
    ).rows[0].n;
    assert.equal(a, 1);
  });

  it('planned numbers: the CoS sets one, an IT executive cannot write the table', async () => {
    await db.asUser(
      'u-cos',
      (svc, u) => svc.posts.setPlan(u, { post: 'ops_om', min: 2, max: 3, reason: 'Synthetic plan' }),
      () => NOW,
    );
    const m = await db.asUser(
      'u-it-ex1',
      (svc, u) => svc.posts.map(u),
      () => NOW,
    );
    assert.equal(m.rows.find((r) => r.key === 'ops_om')!.planned, '2 to 3');
    await assert.rejects(
      db.asUser(
        'u-it-ex1',
        (svc) =>
          (svc as any).store.insert('postPlans', {
            id: 'it_lead',
            min: 9,
            max: 9,
            perCompany: false,
            reason: 'x',
            by: 'x',
            byId: 'u-it-ex1',
            at: NOW,
          }),
        () => NOW,
      ),
      /row-level security|permission/,
    );
  });
  it('P178: taking someone out of a post (office-staff-posts-clear-v1): refused in words before, then cleared at once and kept in the history', async () => {
    await assert.rejects(
      db.asUser(
        'u-fauzan',
        (svc, u) => svc.posts.clearPost(u, { userId: 'u-it-ex2', reason: 'Synthetic start again' }),
        () => NOW,
      ),
      /office-staff-posts-clear-v1/,
    );
    await admin(mod('office-staff-posts-clear-v1'));
    await admin(mod('office-staff-posts-clear-v1'));
    const r = await db.asUser(
      'u-fauzan',
      (svc, u) => svc.posts.clearPost(u, { userId: 'u-it-ex2', reason: 'Synthetic start again' }),
      () => NOW,
    );
    assert.equal(r.post, 'none');
    const u = (await admin(`SELECT data FROM prima.users WHERE id = 'u-it-ex2'`)).rows[0].data;
    assert.equal(u.itRole, undefined);
    assert.equal(u.role, 'pwvsb_officer');
    assert.equal(u.title, 'Staff');
    const h = (await admin(`SELECT data FROM prima.post_changes WHERE data->>'userId' = 'u-it-ex2' AND data->>'post' = 'none'`)).rows;
    assert.equal(h.length, 1);
    await assert.rejects(
      db.asUser(
        'u-fauzan',
        (svc, u) => svc.posts.clearPost(u, { userId: 'u-it-ex2', reason: 'Synthetic again' }),
        () => NOW,
      ),
      /holds no post|Holds no post/,
    );
    // A bypass is refused by the database: not the CoS, DCoS or CEO, a leader's account, own account.
    const call = (uid: string, userId: string) =>
      db.asUser(
        uid,
        (svc) => (svc as any).store.clearStaffPost({ id: `post-${'c'.repeat(15)}${uid.length % 10}`, userId, reason: 'Synthetic bypass' }),
        () => NOW,
      );
    await assert.rejects(call('u-it-mgr', 'u-it-ex4'), /Chief of Staff/);
    await assert.rejects(call('u-cos', 'u-chair'), /not set here/);
    await assert.rejects(call('u-cos', 'u-cos'), /not set here/);
    const still = (await admin(`SELECT data FROM prima.users WHERE id = 'u-it-ex4'`)).rows[0].data;
    assert.equal(still.itRole, 'executive');
  });
});
