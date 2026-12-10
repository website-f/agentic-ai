// Staff postings step 2 on PostgreSQL (Fauzan, 9 Dec 2026, card "Only that site or branch"). A posting opens no company
// access: the posted person reads their own posted site through prima.posted_place only, and the company's other rows
// stay closed to them. Synthetic data only.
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

describe('Staff postings posted place (PostgreSQL)', () => {
  let db: Db;
  let site: { id: string; code: string };
  const as = <T>(uid: string, fn: (svc: any, u: any) => Promise<T>) => db.asUser(uid, fn as any, () => NOW) as Promise<T>;
  before(async () => {
    await resetDb(URL, NOW);
    db = new Db();
    site = (await admin(`SELECT id, data->>'code' AS code FROM prima.sites WHERE company_id = 'co-sasa' ORDER BY id LIMIT 1`)).rows[0];
    await admin(mod('staff-postings-v1'));
    const p: any = await as('u-pwvsb-hr', (svc, u) =>
      svc.staffPostings.propose(u, {
        userId: 'u-it-ex2',
        placeKind: 'site',
        placeId: site.id,
        from: '2026-12-09',
        reason: 'Synthetic posting',
      }),
    );
    await as('u-cm-sasa', (svc, u) => svc.staffPostings.decide(u, { id: p.id, approve: true, note: 'Synthetic ok' }));
    await as('u-cos', (svc, u) => svc.staffPostings.decide(u, { id: p.id, approve: true, note: 'Synthetic ok' }));
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  it('without the module, the board shows no posted place and nothing breaks', async () => {
    const b: any = await as('u-it-ex2', (svc, u) => svc.staffPostings.board(u));
    assert.equal(b.mine, null);
  });

  it('installs repeat-safe; the posted person sees their site, and still none of the company rows', async () => {
    await admin(mod('staff-postings-place-v1'));
    await admin(mod('staff-postings-place-v1'));
    const b: any = await as('u-it-ex2', (svc, u) => svc.staffPostings.board(u));
    assert.equal(b.mine.kind, 'site');
    assert.equal(b.mine.site.code, site.code);
    assert.ok(Array.isArray(b.mine.site.openCases));
    const sites: any[] = await as('u-it-ex2', (svc) => svc.store.list('sites', { companyId: 'co-sasa' }));
    assert.equal(sites.length, 0);
    assert.equal(
      (await admin(`SELECT count(*)::int n FROM prima.grants WHERE data->>'userId' = 'u-it-ex2' AND company_id = 'co-sasa'`)).rows[0].n,
      0,
    );
  });

  it('answers only for the person signed in', async () => {
    const other: any = await as('u-it-ex3', (svc, u) => svc.staffPostings.board(u));
    assert.equal(other.mine, null);
  });
});
