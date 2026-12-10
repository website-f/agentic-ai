// Staff postings on PostgreSQL (Fauzan, 9 Dec 2026). Before module staff-postings-v1 posting is refused in words; after
// it, the database itself keeps who reads a posting, who makes one, and that decisions only go forward, one at a time,
// never by the person posted or the one who made it. Synthetic data only.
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

describe('Staff postings (PostgreSQL)', () => {
  let db: Db;
  let siteId: string;
  const as = <T>(uid: string, fn: (svc: any, u: any) => Promise<T>) => db.asUser(uid, fn as any, () => NOW) as Promise<T>;
  before(async () => {
    await resetDb(URL, NOW);
    db = new Db();
    siteId = (await admin(`SELECT id FROM prima.sites WHERE company_id = 'co-sasa' ORDER BY id LIMIT 1`)).rows[0].id;
  });
  after(async () => {
    await db.onModuleDestroy();
  });
  const propose = (uid: string, extra: Record<string, unknown> = {}) =>
    as(uid, (svc, u) =>
      svc.staffPostings.propose(u, {
        userId: 'u-it-ex2',
        placeKind: 'site',
        placeId: siteId,
        from: '2026-12-10',
        until: '2026-12-31',
        reason: 'Synthetic posting',
        ...extra,
      }),
    );

  it('before the module: the board says so, and posting is refused in words', async () => {
    const b = await as('u-pwvsb-hr', (svc, u) => svc.staffPostings.board(u));
    assert.equal((b as any).installed, false);
    await assert.rejects(propose('u-pwvsb-hr'), /staff-postings-v1/);
  });

  it('installs repeat-safe; HR posts, the Sasa head accepts, the HR Director approves', async () => {
    await admin(mod('staff-postings-v1'));
    await admin(mod('staff-postings-v1'));
    const p: any = await propose('u-pwvsb-hr', { hours: 'shift', shiftStart: '20:00', shiftEnd: '08:00' });
    assert.equal(p.status, 'waiting_head');
    assert.ok(p.headIds.includes('u-cm-sasa'));
    const a: any = await as('u-cm-sasa', (svc, u) => svc.staffPostings.decide(u, { id: p.id, approve: true, note: 'Synthetic ok' }));
    assert.equal(a.status, 'waiting_hr');
    const b: any = await as('u-cos', (svc, u) => svc.staffPostings.decide(u, { id: p.id, approve: true, note: 'Synthetic ok' }));
    assert.equal(b.status, 'approved');
    // The person sees it; an unrelated IT executive does not.
    assert.equal(((await as('u-it-ex2', (svc, u) => svc.staffPostings.board(u))) as any).postings.length, 1);
    assert.equal(((await as('u-it-ex3', (svc, u) => svc.staffPostings.board(u))) as any).postings.length, 0);
  });

  it('the database refuses bypasses: non-HR makes one, HR approves its own, a head jumps or changes the place', async () => {
    const store = (uid: string, fn: (s: any) => Promise<unknown>) => as(uid, (svc) => fn(svc.store));
    const row = {
      id: 'spo-' + 'a'.repeat(16),
      userId: 'u-it-ex4',
      userName: 'Synthetic',
      place: { kind: 'site', id: siteId, name: 'Synthetic', companyId: 'co-sasa' },
      from: '2026-12-11',
      until: null,
      hours: { kind: 'office' },
      reason: 'Synthetic',
      headIds: ['u-cm-sasa'],
      status: 'waiting_head',
      steps: [],
      ended: null,
      byId: 'u-it-mgr',
      by: 'Synthetic',
      at: NOW,
    };
    await assert.rejects(
      store('u-it-mgr', (s) => s.insert('staffPostings', row)),
      /row-level security|permission denied/,
    );
    await assert.rejects(
      store('u-pwvsb-hr', (s) => s.insert('staffPostings', row)),
      /made by HR as themselves/,
    );
    await store('u-pwvsb-hr', (s) => s.insert('staffPostings', { ...row, byId: 'u-pwvsb-hr' }));
    const step = (by: string, role: string) => ({ role, approve: true, by, byId: by, at: NOW, note: 'Synthetic' });
    // HR skips the head; the maker decides; the head approves to the end; the head moves the place.
    await assert.rejects(
      store('u-cos', (s) => s.update('staffPostings', row.id, { steps: [step('u-cos', 'hr')], status: 'approved' })),
      /never their own|receiving head/,
    );
    await assert.rejects(
      store('u-cm-sasa', (s) => s.update('staffPostings', row.id, { steps: [step('u-cm-sasa', 'receiving_head')], status: 'approved' })),
      /one step only/,
    );
    await assert.rejects(
      store('u-cm-sasa', (s) => s.update('staffPostings', row.id, { place: { ...row.place, id: 'elsewhere' } })),
      /stay as made/,
    );
    await assert.rejects(
      store('u-cm-sasa', (s) => s.update('staffPostings', row.id, { status: 'approved' })),
      /only by its decisions/,
    );
    const left = (await admin(`SELECT data FROM prima.staff_postings WHERE id = $1`, [row.id])).rows[0].data;
    assert.equal(left.status, 'waiting_head');
    assert.equal(left.steps.length, 0);
  });
});
