// The document desk on PostgreSQL (Fauzan, 29 Nov 2026; decision card "Build all four parts"): Prima tags each paper
// to the unit's own records, files the sure ones itself, and the unit's people sort the rest; another company's office
// sees none of it, with the database's own walls. Synthetic data on the throwaway test database.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client } from 'pg';
import { myt, type PrimaService, type User } from '@prima/core';
import { BackendArchiveBytes } from '../src/archive-bytes';
import { Db } from '../src/db';
import { MemoryFiles } from '../src/file-store';
import { resetDb } from '../src/reset-db';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;
const NOW = myt('2026-11-29', '10:00');

async function admin(sql: string, params: unknown[] = []) {
  const c = new Client({ connectionString: URL });
  await c.connect();
  try {
    return await c.query(sql, params);
  } finally {
    await c.end();
  }
}

describe('Document desk (PostgreSQL)', () => {
  let db: Db;
  const bytes = new BackendArchiveBytes(new MemoryFiles());
  const as = <R>(id: string, fn: (svc: PrimaService, u: User) => Promise<R>) =>
    db.asUser(
      id,
      (svc, u) => {
        svc.archiveBytes = bytes;
        return fn(svc, u);
      },
      () => NOW,
    );
  const add = (id: string, fileName: string, words: string, folder: string) =>
    as(id, async (svc, u) => {
      const data = Buffer.from(`%PDF-1.4 ${words}`);
      const s = await svc.archive.start(u, { fileName, size: data.length, folder, words });
      await svc.archive.part(u, s.id, 0, data.toString('base64'));
      return (await svc.archive.finish(u, s.id, { checked: true })).file;
    });

  before(async () => {
    await resetDb(URL, NOW);
    await admin(readFileSync(resolve(__dirname, '../../../../db/modules/archive-v1.sql'), 'utf8'));
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  it('files a paper with a staff number itself, and the unit sorts a name-only paper', async () => {
    const p = (
      await admin(
        `SELECT data FROM prima.people WHERE data->>'companyId' = 'co-sasa' AND data->>'idMasked' IS NOT NULL ORDER BY id LIMIT 1`,
      )
    ).rows[0].data as { id: string; name: string; staffNo: string; idMasked: string };
    const ic = `${p.idMasked.slice(0, 6)}-10-123${p.idMasked.slice(-1)}`;
    const sure = await add('u-cm-sasa', 'offer letter.pdf', `SURAT TAWARAN ${p.name} No. Pekerja ${p.staffNo} No. KP ${ic}`, 'staff');
    assert.ok(sure.about?.some((a) => a.kind === 'person' && a.id === p.id && a.confirmed));
    assert.equal(sure.toSort, false);
    const unsure = await add('u-ae-sasa', 'memo.pdf', `Memo about ${p.name}`, 'letters');
    assert.equal(unsure.toSort, true);
    const queue = await as('u-cm-sasa', (svc, u) => svc.archive.list(u, { status: 'to_sort' }));
    assert.ok(
      queue.files.some((f) => f.id === unsure.id),
      "the Company Manager sees the executive's paper to sort",
    );
    assert.equal((await as('u-cm-arsh', (svc, u) => svc.archive.list(u, { status: 'to_sort' }))).total, 0);
    await assert.rejects(
      as('u-cm-arsh', (svc, u) => svc.archive.setAbout(u, unsure.id, { about: [] })),
      /not found/i,
    );
    const sorted = await as('u-cm-sasa', (svc, u) => svc.archive.setAbout(u, unsure.id, { about: [{ kind: 'person', id: p.id }] }));
    assert.equal(sorted.toSort, false);
    const file = await as('u-cm-sasa', (svc, u) => svc.archive.list(u, { about: `person:${p.id}` }));
    assert.equal(file.total, 2, "both papers are in the person's file");
  });
});
