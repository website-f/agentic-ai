// P181c (office, Fitri 9 Dec 2026: "move to Fauzan's custom posts"): the office reads Fauzan's added posts (module
// custom-posts-v1) with its signed system call, and which added post each account is in, so the office's roles follow
// them. Before the module: nothing to list and no account is in one. Synthetic data only.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client } from 'pg';
import { myt } from '@prima/core';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';
import { OfficeController } from '../src/controllers';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;
const NOW = myt('2026-12-09', '10:00');
const mod = (name: string) => readFileSync(resolve(__dirname, `../../../../db/modules/${name}.sql`), 'utf8');

async function admin(sql: string) {
  const c = new Client({ connectionString: URL });
  await c.connect();
  try {
    return await c.query(sql);
  } finally {
    await c.end();
  }
}

describe('the office reads the added posts (PostgreSQL)', () => {
  let db: Db;
  before(async () => {
    await resetDb(URL, NOW);
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  it('before the module: not installed, an empty list and nobody in an added post', async () => {
    const office = new OfficeController(db);
    assert.deepEqual(await office.postCustomsList(), { installed: false, customs: [] });
    const staff = await office.staff();
    assert.ok(staff.length > 0);
    assert.ok(staff.every((s) => s.customPost === null));
  });

  it('after it: every added post with its holders, and each account says the added post it is in', async () => {
    await admin(mod('accounts-access-v1'));
    await admin(mod('staff-posts-v1'));
    await admin(mod('custom-posts-v1'));
    const r = await db.asUser(
      'u-dcos',
      (svc, u) =>
        svc.posts.setCustom(u, {
          label: 'Assistant',
          basedOn: 'admin_exec',
          companyId: 'co-sasa',
          unit: 'Company office',
          reportsTo: 'company_manager',
          duties: ['Keys in office records'],
          reason: 'Synthetic',
        }),
      () => NOW,
    );
    await db.asUser(
      'u-dcos',
      (svc, u) => svc.posts.holdCustom(u, { id: r.id, userId: 'u-ae-sasa', reason: 'Synthetic' }),
      () => NOW,
    );
    const office = new OfficeController(db);
    const list = await office.postCustomsList();
    assert.equal(list.installed, true);
    assert.deepEqual(list.customs, [
      {
        id: r.id,
        label: 'Assistant',
        unit: 'Company office',
        companyId: 'co-sasa',
        basedOn: 'admin_exec',
        reportsTo: 'company_manager',
        holderIds: ['u-ae-sasa'],
        endedAt: null,
      },
    ]);
    const staff = await office.staff();
    assert.equal(staff.find((s) => s.id === 'u-ae-sasa')?.customPost, r.id);
    assert.equal(staff.find((s) => s.id === 'u-ae-sasa')?.post, 'admin_exec');
    assert.deepEqual(
      staff.filter((s) => s.customPost).map((s) => s.id),
      ['u-ae-sasa'],
    );
    // Taken out, then the post ended: still listed (kept on record) with its end, and nobody is in it.
    await db.asUser(
      'u-dcos',
      (svc, u) => svc.posts.holdCustom(u, { id: r.id, userId: 'u-ae-sasa', hold: false, reason: 'Synthetic' }),
      () => NOW,
    );
    await db.asUser(
      'u-dcos',
      (svc, u) => svc.posts.endCustom(u, { id: r.id, reason: 'Synthetic' }),
      () => NOW,
    );
    const ended = (await office.postCustomsList()).customs[0];
    assert.equal(ended.id, r.id);
    assert.ok(ended.endedAt);
    assert.deepEqual(ended.holderIds, []);
    assert.ok((await office.staff()).every((s) => s.customPost === null));
  });
});
