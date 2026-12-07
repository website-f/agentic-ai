// Added posts on PostgreSQL (Fauzan, 7 Dec 2026, decision card "New post on an existing access"). Before module
// custom-posts-v1 adding a post is refused in words; after it, only the Chief of Staff, the Deputy or the CEO writes
// one as themselves, and no account changes. Synthetic data only.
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
const NOW = myt('2026-12-07', '10:00');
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
async function asApp(userId: string, sql: string, params: unknown[] = []) {
  const c = new Client({ connectionString: URL });
  await c.connect();
  try {
    await c.query('BEGIN');
    await c.query('SET LOCAL ROLE prima_app');
    await c.query(`SELECT set_config('app.company_ids', 'co-sasa', true), set_config('app.user_id', $1, true)`, [userId]);
    const r = await c.query(sql, params);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    await c.end();
  }
}

const ADD = {
  label: 'Assistant',
  basedOn: 'admin_exec',
  companyId: 'co-sasa',
  unit: 'Company office',
  reportsTo: 'company_manager',
  duties: ['Keys in office records'],
  reason: 'Synthetic',
};

describe('Added posts (PostgreSQL)', () => {
  let db: Db;
  before(async () => {
    await resetDb(URL, NOW);
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  it('before the module: the map shows and adding a post is refused in words; it needs staff-posts-v1', async () => {
    await assert.rejects(admin(mod('custom-posts-v1')), /staff-posts-v1/);
    await admin(mod('accounts-access-v1'));
    await admin(mod('staff-posts-v1'));
    const m = await db.asUser(
      'u-dcos',
      (svc, u) => svc.posts.map(u),
      () => NOW,
    );
    assert.equal(m.customs.installed, false);
    await assert.rejects(
      db.asUser(
        'u-dcos',
        (svc, u) => svc.posts.setCustom(u, ADD),
        () => NOW,
      ),
      /custom-posts-v1/,
    );
  });

  it('installs repeat-safe; the DCoS adds a post and puts a person in it; no account changes', async () => {
    await admin(mod('custom-posts-v1'));
    await admin(mod('custom-posts-v1'));
    const t = (await admin(`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'post_customs'`)).rows[0];
    assert.deepEqual([t.relrowsecurity, t.relforcerowsecurity], [true, true]);
    const before = (await admin(`SELECT data FROM prima.users WHERE id = 'u-ae-sasa'`)).rows[0].data;
    const r = await db.asUser(
      'u-dcos',
      (svc, u) => svc.posts.setCustom(u, ADD),
      () => NOW,
    );
    await db.asUser(
      'u-dcos',
      (svc, u) => svc.posts.holdCustom(u, { id: r.id, userId: 'u-ae-sasa', reason: 'Synthetic' }),
      () => NOW,
    );
    assert.deepEqual((await admin(`SELECT data FROM prima.users WHERE id = 'u-ae-sasa'`)).rows[0].data, before);
    const m = await db.asUser(
      'u-gm-sasa',
      (svc, u) => svc.posts.map(u),
      () => NOW,
    );
    assert.deepEqual(
      m.rows.find((x) => x.key === r.id)?.holders.map((h) => h.id),
      ['u-ae-sasa'],
    );
    assert.equal(m.customs.canSet, false);
  });

  it('the database refuses anyone else, and a row written under another name', async () => {
    const row = (by: string) => [
      'cp-aaaaaaaaaaaa',
      {
        id: 'cp-aaaaaaaaaaaa',
        label: 'Forged',
        unit: 'x',
        companyId: null,
        basedOn: 'hr',
        reportsTo: 'cos',
        duties: ['x'],
        holderIds: [],
        endedAt: null,
        reason: 'x',
        by: 'x',
        byId: by,
        at: NOW,
      },
    ];
    await assert.rejects(
      asApp('u-gm-sasa', 'INSERT INTO prima.post_customs (id, data) VALUES ($1, $2)', row('u-gm-sasa')),
      /row-level security/,
    );
    await assert.rejects(asApp('u-cos', 'INSERT INTO prima.post_customs (id, data) VALUES ($1, $2)', row('u-dcos')), /row-level security/);
    await assert.rejects(asApp('u-cos', 'DELETE FROM prima.post_customs'), /permission denied/);
    await asApp('u-cos', 'INSERT INTO prima.post_customs (id, data) VALUES ($1, $2)', row('u-cos'));
  });
});
