// Agentic Office P192 on PostgreSQL (Fitri, 13 Dec 2026: "why I cant people in some posts?", then "yes proceed"): the
// credit officer and Branch Managers are put in and taken off on Staff posts. Module office-addon-posts-v1.
// Synthetic data only.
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
const NOW = myt('2026-12-13', '10:00');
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
const userRow = async (id: string) => (await admin(`SELECT data FROM prima.users WHERE id = $1`, [id])).rows[0].data as User;

describe('the credit officer and Branch Managers on Staff posts (PostgreSQL)', () => {
  let db: Db;
  let branch: { id: string; company: string };
  let staff: string[];
  let outsider: string;
  before(async () => {
    await resetDb(URL, NOW);
    db = new Db();
    for (const m of ['accounts-access-v1', 'staff-posts-v1']) await admin(mod(m));
    // A branch with its seeded manager taken off, two office staff of its company with no branch, and one of another company.
    const b = (await admin(`SELECT id, data->>'companyId' AS company FROM prima.branches ORDER BY id LIMIT 1`)).rows[0];
    branch = { id: b.id, company: b.company };
    await admin(`UPDATE prima.users SET data = data - 'branchId' WHERE data->>'branchId' = $1`, [branch.id]);
    staff = ['u-p192a', 'u-p192b'];
    for (const id of staff)
      await admin(`INSERT INTO prima.users (id, data) VALUES ($1, $2)`, [
        id,
        { id, name: `Synthetic ${id}`, title: 'Admin executive', role: 'admin_exec', companyIds: [branch.company], siteIds: [] },
      ]);
    outsider = 'u-p192c';
    await admin(`INSERT INTO prima.users (id, data) VALUES ($1, $2)`, [
      outsider,
      { id: outsider, name: 'Synthetic outsider', title: 'Admin executive', role: 'admin_exec', companyIds: ['co-p192-none'], siteIds: [] },
    ]);
  });
  after(async () => {
    await db.onModuleDestroy();
  });
  const as = (uid: string, fn: (svc: any, u: any) => Promise<any>): Promise<any> => db.asUser(uid, fn, () => NOW);
  const addOn = (uid: string, input: Record<string, unknown>) =>
    as(uid, (svc, u) => svc.posts.setAddOn(u, { reason: 'Synthetic', ...input }));

  it('waits for the module, then the CoS takes the credit officer off and puts them back; HR may not', async () => {
    await assert.rejects(addOn('u-cos', { post: 'credit_officer', userId: 'u-credit', on: false }), /not switched on yet/);
    await admin(mod('office-addon-posts-v1'));
    await admin(mod('office-addon-posts-v1'));
    await addOn('u-cos', { post: 'credit_officer', userId: 'u-credit', on: false });
    assert.equal((await userRow('u-credit')).creditOfficer, undefined);
    const ch = (await admin(`SELECT data FROM prima.post_changes WHERE data->>'userId' = 'u-credit'`)).rows.map((r) => r.data);
    assert.equal(ch.length, 1);
    assert.equal(ch[0].before.fields.creditOfficer, true);
    assert.notEqual(ch[0].post, 'credit_officer');
    await assert.rejects(addOn('u-cos', { post: 'credit_officer', userId: 'u-credit', on: false }), /not a credit officer/);
    await addOn('u-cos', { post: 'credit_officer', userId: 'u-credit', on: true });
    assert.equal((await userRow('u-credit')).creditOfficer, true);
    // HR sets posts but not these; and the database refuses HR even past the app's own check.
    await assert.rejects(addOn('u-pwvsb-hr', { post: 'credit_officer', userId: staff[0], on: true }), /sets the credit officer/);
    await assert.rejects(
      as('u-pwvsb-hr', (svc) =>
        svc.store.setStaffAddOn({
          id: `post-${'d'.repeat(16)}`,
          userId: staff[0],
          post: 'credit_officer',
          on: true,
          branchId: null,
          after: 'none',
          reason: 'Synthetic bypass',
        }),
      ),
      /Only the CEO, the Chief of Staff or the Deputy/,
    );
    await assert.rejects(addOn('u-cos', { post: 'credit_officer', userId: 'u-cos', on: true }), /nobody sets their own post/);
  });

  it('a Branch Manager runs one branch of their own company, one to a branch, and is taken off again', async () => {
    await assert.rejects(
      addOn('u-cos', { post: 'branch_manager', userId: outsider, on: true, branchId: branch.id }),
      /does not work for the company/,
    );
    await assert.rejects(
      addOn('u-cos', { post: 'branch_manager', userId: staff[0], on: true, branchId: 'br-none' }),
      /Choose an open branch/,
    );
    await addOn('u-cos', { post: 'branch_manager', userId: staff[0], on: true, branchId: branch.id });
    assert.equal((await userRow(staff[0])).branchId, branch.id);
    const map = await as('u-cos', (svc, u) => svc.posts.map(u));
    assert.equal(map.addOns.branches.find((b: { id: string }) => b.id === branch.id).managerId, staff[0]);
    assert.ok(map.rows.find((r: { key: string }) => r.key === 'branch_manager').holders.some((h: { id: string }) => h.id === staff[0]));
    await assert.rejects(addOn('u-cos', { post: 'branch_manager', userId: staff[1], on: true, branchId: branch.id }), /manages/);
    await assert.rejects(addOn('u-cos', { post: 'credit_officer', userId: staff[0], on: true }), /Branch Manager/);
    // The database refuses a second manager even past the app's own check.
    await assert.rejects(
      as('u-cos', (svc) =>
        svc.store.setStaffAddOn({
          id: `post-${'e'.repeat(16)}`,
          userId: staff[1],
          post: 'branch_manager',
          on: true,
          branchId: branch.id,
          after: 'none',
          reason: 'Synthetic bypass',
        }),
      ),
      /has a manager already/,
    );
    await addOn('u-cos', { post: 'branch_manager', userId: staff[0], on: false });
    assert.equal((await userRow(staff[0])).branchId, undefined);
    await addOn('u-cos', { post: 'branch_manager', userId: staff[1], on: true, branchId: branch.id });
    assert.equal((await userRow(staff[1])).branchId, branch.id);
    // Only the CEO, the CoS or the Deputy get the pickers' data.
    assert.equal((await as('u-pwvsb-hr', (svc, u) => svc.posts.map(u))).addOns, null);
  });
});
