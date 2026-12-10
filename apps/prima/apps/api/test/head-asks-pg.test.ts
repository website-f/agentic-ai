// Heads asked by the HR Administrator on PostgreSQL (Fauzan, 9 Dec 2026: "So can hr admin do this and cos or hr director
// approve?"). Synthetic data only.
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

describe('Heads asked by HR (PostgreSQL)', () => {
  let db: Db;
  const as = <T>(uid: string, fn: (svc: any, u: any) => Promise<T>) => db.asUser(uid, fn as any, () => NOW) as Promise<T>;
  before(async () => {
    await resetDb(URL, NOW);
    db = new Db();
    await admin(mod('org-lines-v1'));
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  it('before the module, the HR Administrator is told in words', async () => {
    await assert.rejects(
      as('u-pwvsb-hr', (svc, u) => svc.org.setHead(u, { unit: 'd_pdpa', headId: 'u-legal', reason: 'Synthetic' })),
      /head-asks-v1/,
    );
  });

  it('installs repeat-safe; HR asks, the CoS approves, and the head is named', async () => {
    await admin(mod('head-asks-v1'));
    await admin(mod('head-asks-v1'));
    const a: any = await as('u-pwvsb-hr', (svc, u) => svc.org.setHead(u, { unit: 'd_pdpa', headId: 'u-legal', reason: 'Synthetic ask' }));
    assert.equal(a.status, 'waiting');
    await as('u-cos', (svc, u) => svc.org.decideHeadAsk(u, { id: a.id, action: 'approve', note: 'Synthetic ok' }));
    const row = (await admin(`SELECT data FROM prima.org_lines WHERE id = 'head-d_pdpa'`)).rows[0].data;
    assert.equal(row.headId, 'u-legal');
    assert.equal(row.byId, 'u-cos');
    const ask = (await admin(`SELECT data FROM prima.head_asks WHERE id = $1`, [a.id])).rows[0].data;
    assert.equal(ask.status, 'approved');
  });

  it('the database refuses bypasses', async () => {
    const store = (uid: string, fn: (s: any) => Promise<unknown>) => as(uid, (svc) => fn(svc.store));
    const row = {
      id: 'hda-' + 'b'.repeat(16),
      unit: 'd_legal',
      headId: 'u-transport',
      deputyId: null,
      until: null,
      reason: 'Synthetic',
      status: 'waiting',
      decided: null,
      by: 'Synthetic',
      byId: 'u-it-mgr',
      at: NOW,
    };
    // Not HR; HR as someone else; HR already approved; the CoS asks.
    await assert.rejects(
      store('u-it-mgr', (s) => s.insert('headAsks', row)),
      /row-level security|permission denied/,
    );
    await assert.rejects(
      store('u-pwvsb-hr', (s) => s.insert('headAsks', row)),
      /as themselves/,
    );
    await assert.rejects(
      store('u-pwvsb-hr', (s) => s.insert('headAsks', { ...row, byId: 'u-pwvsb-hr', status: 'approved' })),
      /as themselves/,
    );
    await assert.rejects(
      store('u-cos', (s) => s.insert('headAsks', { ...row, byId: 'u-cos' })),
      /row-level security|permission denied/,
    );
    await store('u-pwvsb-hr', (s) => s.insert('headAsks', { ...row, byId: 'u-pwvsb-hr' }));
    const decided = (by: string) => ({ by, byId: by, at: NOW, note: 'Synthetic' });
    // HR approves its own ask; the CoS changes the person asked; the CoS records someone else as decider.
    await assert.rejects(
      store('u-pwvsb-hr', (s) => s.update('headAsks', row.id, { status: 'approved', decided: decided('u-pwvsb-hr') })),
      /CoS, the DCoS or the CEO/,
    );
    await assert.rejects(
      store('u-cos', (s) => s.update('headAsks', row.id, { headId: 'u-legal' })),
      /stays as asked/,
    );
    await assert.rejects(
      store('u-cos', (s) => s.update('headAsks', row.id, { status: 'refused', decided: decided('u-dcos') })),
      /signed in/,
    );
    await store('u-cos', (s) => s.update('headAsks', row.id, { status: 'refused', decided: decided('u-cos') }));
    await assert.rejects(
      store('u-dcos', (s) => s.update('headAsks', row.id, { status: 'approved', decided: decided('u-dcos') })),
      /decided once/,
    );
  });
});
