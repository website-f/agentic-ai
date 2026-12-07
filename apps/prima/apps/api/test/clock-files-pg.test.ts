// Clocking files on PostgreSQL (Fauzan, 2 Dec 2026): module clocking-files-v1. Before it is installed the upload says
// so; after, the company office uploads, the file fills the site's attendance under the company wall, another company
// reads none of it, and the app login cannot delete a file. Synthetic data only.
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
const NOW = myt('2026-12-04', '10:00');

async function admin(sql: string, params: unknown[] = []) {
  const c = new Client({ connectionString: URL });
  await c.connect();
  try {
    return await c.query(sql, params);
  } finally {
    await c.end();
  }
}
const mod = (f: string) => readFileSync(resolve(__dirname, `../../../../db/modules/${f}`), 'utf8');

describe('Clocking files (PostgreSQL)', () => {
  let db: Db;
  before(async () => {
    await resetDb(URL, NOW);
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
  });
  const as = <T>(uid: string, fn: (svc: any, u: any) => Promise<T>) => db.asUser(uid, fn, () => NOW);
  const act = (uid: string, op: string, i: Record<string, unknown> = {}) => as(uid, (svc, u) => svc.clockFilesAct(u, op, i));

  it('refuses with a clear message before the module is installed', async () => {
    const opts = (await act('u-cm-sasa', 'options')) as { installed: boolean; sites: { id: string }[] };
    assert.equal(opts.installed, false);
    await assert.rejects(
      act('u-cm-sasa', 'upload', { siteId: opts.sites[0].id, month: '2026-11', source: 'gep', lines: ['x'] }),
      /clocking-files-v1/,
    );
  });

  it('uploads, fills attendance under the company wall, hides it from another company and never deletes', async () => {
    await admin(mod('clocking-files-v1.sql'));
    const opts = (await act('u-cm-sasa', 'options')) as { installed: boolean; sites: { id: string }[] };
    assert.equal(opts.installed, true);
    const siteId = opts.sites[0].id;
    const { rows } = await admin(
      `SELECT data FROM prima.people WHERE company_id = 'co-sasa' AND data->>'role' <> 'office' AND data->>'status' = 'active' LIMIT 1`,
    );
    const guard = rows[0].data as { id: string; staffNo: string };
    const post = (await admin(`SELECT id FROM prima.posts WHERE data->>'siteId' = $1 LIMIT 1`, [siteId])).rows[0].id as string;
    const shift = {
      id: 'pg-cf-1',
      companyId: 'co-sasa',
      siteId,
      postId: post,
      personId: guard.id,
      date: '2026-11-03',
      start: myt('2026-11-03', '07:00'),
      end: myt('2026-11-03', '19:00'),
      status: 'published',
    };
    await admin(`INSERT INTO prima.shifts (id, company_id, data) VALUES ($1, 'co-sasa', $2)`, [shift.id, JSON.stringify(shift)]);
    const r = (await act('u-cm-sasa', 'upload', {
      siteId,
      month: '2026-11',
      source: 'trackerhero',
      fileName: 'th.csv',
      lines: [`${guard.staffNo},03/11/2026,07:02,19:00`],
    })) as { filled: { attendance: number } };
    assert.equal(r.filled.attendance, 1);
    const att = (await admin(`SELECT data FROM prima.attendance WHERE id = 'clockfile:pg-cf-1'`)).rows[0]?.data as {
      flags: string[];
      deviceId: string;
    };
    assert.deepEqual(att.flags, ['FROM_FILE']);
    assert.equal(att.deviceId, 'file:trackerhero');
    const mine = (await as('u-cm-sasa', (svc) => svc.store.list('clockFiles', {}))) as unknown[];
    assert.equal(mine.length, 1);
    const other = (await as('u-cm-arsh', (svc) => svc.store.list('clockFiles', {}))) as unknown[];
    assert.equal(other.length, 0, 'another company reads none of it');
    await assert.rejects(
      act('u-cm-arsh', 'upload', { siteId, month: '2026-11', source: 'gep', lines: [`${guard.staffNo},03/11/2026,07:02,19:00`] }),
    );
    // Each guard's numbers file: kept under the same wall; a waiting line is read again once the number is keyed in.
    const g2 = await act('u-cm-sasa', 'upload', {
      siteId,
      month: '2026-11',
      source: 'gep',
      fileName: 'gep.csv',
      lines: ['GX-9 Zz Qq 04/11/2026 07:00 19:00'],
    });
    assert.ok(g2);
    const set = (await act('u-cm-sasa', 'setNumber', { personId: guard.id, system: 'gep', value: 'GX-9' })) as { linesRead: number };
    assert.equal(set.linesRead, 1);
    assert.equal(((await as('u-cm-sasa', (svc) => svc.store.list('clockNumbers', {}))) as unknown[]).length, 1);
    assert.equal(
      ((await as('u-cm-arsh', (svc) => svc.store.list('clockNumbers', {}))) as unknown[]).length,
      0,
      'another company reads no numbers',
    );
    const c = new Client({ connectionString: URL });
    await c.connect();
    try {
      await c.query('BEGIN');
      await c.query('SET LOCAL ROLE prima_app');
      await assert.rejects(c.query(`DELETE FROM prima.clock_files`), /permission denied/);
      await c.query('ROLLBACK');
      await c.query('BEGIN');
      await c.query('SET LOCAL ROLE prima_app');
      await assert.rejects(c.query(`DELETE FROM prima.clock_numbers`), /permission denied/);
      await c.query('ROLLBACK');
    } finally {
      await c.end();
    }
  });
});
