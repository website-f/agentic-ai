// The last five gaps on PostgreSQL (Fauzan, 29 Nov 2026; module five-gaps-v1). Under the real walls: not installed
// until the module runs; the acting person carries the head's job for the dates; keys and lost items stay behind the
// company wall; mandatory leave is set by the Chief of Staff and read by the people it names. Synthetic data only.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client } from 'pg';
import { addDays, myt, type PrimaService, type User } from '@prima/core';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;
const TODAY = '2026-11-30';
const NOW = myt(TODAY, '10:00');
const pdf = (name: string) => [
  {
    kind: 'document' as const,
    name: `${name}.pdf`,
    data: `data:application/pdf;base64,${Buffer.from(`%PDF-1.4 ${name}`).toString('base64')}`,
  },
];

describe('The last five gaps (PostgreSQL)', () => {
  let db: Db;
  const as = <T>(id: string, fn: (svc: PrimaService, u: User) => Promise<T>) => db.asUser(id, fn, () => NOW);
  const sql = async (q: string) => {
    const c = new Client({ connectionString: URL });
    await c.connect();
    try {
      return await c.query(q);
    } finally {
      await c.end();
    }
  };
  before(async () => {
    await resetDb(URL, myt(TODAY, '08:00'));
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  it('refuses to save before the module runs', async () => {
    await assert.rejects(
      as('u-cm-arsh', (svc, u) => svc.nameActing(u, { actingId: 'u-ae-arsh', from: TODAY, to: TODAY, reason: 'Annual leave' })),
      /not set up|not installed|not switched on/,
    );
    assert.equal((await as('u-cm-arsh', (svc, u) => svc.actingBoard(u))).installed, false);
    await sql(readFileSync(resolve(__dirname, '../../../../db/modules/five-gaps-v1.sql'), 'utf8'));
    await db.onModuleDestroy();
    db = new Db();
  });

  it('an acting Company Manager carries the role for the dates, under the walls', async () => {
    await as('u-cm-arsh', (svc, u) =>
      svc.nameActing(u, { actingId: 'u-ae-arsh', from: TODAY, to: addDays(TODAY, 2), reason: 'Annual leave 30 Nov to 2 Dec' }),
    );
    const acting = await as('u-ae-arsh', async (_svc, u) => u);
    assert.equal(acting.role, 'company_manager');
    assert.equal(acting.acting?.post, 'Company Manager');
    // Another company's head sees no line of Arshad's.
    assert.equal((await as('u-cm-sasa', (svc, u) => svc.actingBoard(u))).rows.length, 0);
    // A department head's line sits under the group employer and passes the walls too.
    await as('u-it-mgr', (svc, u) => svc.nameActing(u, { actingId: 'u-it-lead', from: TODAY, to: TODAY, reason: 'Training course' }));
    assert.equal((await as('u-it-lead', async (_svc, u) => u)).itRole, 'manager');
    // After the line ends, the job is back.
    const line = (await as('u-cm-arsh', (svc, u) => svc.actingBoard(u))).rows[0].line;
    await as('u-cm-arsh', (svc, u) => svc.endActing(u, line.id, 'Back early'));
    assert.equal((await as('u-ae-arsh', async (_svc, u) => u)).role, 'admin_exec');
  });

  it('keys and lost items stay behind the company wall', async () => {
    const site = (await sql(`SELECT id FROM prima.sites WHERE company_id = 'co-sasa' LIMIT 1`)).rows[0].id as string;
    await as('u-ae-sasa', (svc, u) => svc.addKey(u, 'co-sasa', { siteId: site, label: 'Main gate padlock', copies: 2 }));
    await as('u-ae-sasa', (svc, u) =>
      svc.logLostItem(
        u,
        'co-sasa',
        { siteId: site, what: 'Black wallet', where: 'Guard house', foundOn: TODAY, foundBy: 'Synthetic guard', keptAt: 'Office safe' },
        pdf('wallet'),
      ),
    );
    assert.equal((await as('u-ae-sasa', (svc, u) => svc.keysBoard(u, 'co-sasa'))).rows.length, 1);
    assert.equal((await as('u-ae-sasa', (svc, u) => svc.lostBoard(u, 'co-sasa'))).rows.length, 1);
    await assert.rejects(as('u-ae-arsh', (svc, u) => svc.keysBoard(u, 'co-sasa')));
    const seen = await sql(`SELECT count(*)::int AS n FROM prima.site_keys`);
    assert.equal(seen.rows[0].n, 1);
  });

  it('mandatory leave is set by the Chief of Staff and read by the person it names', async () => {
    const fin = (
      await sql(
        `SELECT id FROM prima.users WHERE data->>'department' = 'finance' AND data ? 'personId' AND NOT coalesce((data->>'integration')::boolean, false) ORDER BY id LIMIT 1`,
      )
    ).rows[0].id as string;
    await assert.rejects(
      as('u-fauzan', (svc, u) =>
        svc.setMandatoryLeave(u, { year: '2026', days: 5, staff: [{ userId: fin, post: 'Payments' }], reason: 'Money posts' }),
      ),
      /Chief of Staff/,
    );
    await as('u-cos', (svc, u) =>
      svc.setMandatoryLeave(u, {
        year: '2026',
        days: 5,
        staff: [{ userId: fin, post: 'Payments' }],
        reason: 'Money posts take a block of leave',
      }),
    );
    const own = await as(fin, (svc, u) => svc.mandatoryLeaveBoard(u, '2026'));
    assert.deepEqual(
      own.rows.map((r) => r.userId),
      [fin],
    );
    assert.equal((await as('u-pwvsb-hr', (svc, u) => svc.mandatoryLeaveBoard(u, '2026'))).rows.length, 1);
  });
});
