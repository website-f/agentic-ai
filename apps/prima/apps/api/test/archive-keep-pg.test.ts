// Keep periods and board pay settings on PostgreSQL (Fauzan, 29 Nov 2026, gap round "Build all for" and "make sure FD
// have button to on or off about board pay"). Synthetic data on the throwaway test database.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client } from 'pg';
import { GROUP_EMPLOYER_ID, myt, type PrimaService, type User } from '@prima/core';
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

describe('Keep periods and board pay settings (PostgreSQL)', () => {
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

  before(async () => {
    await resetDb(URL, NOW);
    await admin(readFileSync(resolve(__dirname, '../../../../db/modules/archive-v1.sql'), 'utf8'));
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  it('uses the proposed periods until the module runs, then only the PDPA officer changes them', async () => {
    const before = await as('u-cm-sasa', (svc, u) => svc.archiveKeepBoard(u));
    assert.equal(before.installed, false);
    assert.equal(before.years.finance, 7);
    await assert.rejects(
      as('u-pdpa', (svc, u) => svc.setArchiveKeep(u, { folder: 'letters', years: 2 }, 'Letters kept two years')),
      /not (installed|switched on)/,
    );
    const mod = readFileSync(resolve(__dirname, '../../../../db/modules/archive-keep-v1.sql'), 'utf8');
    await admin(mod);
    await admin(mod);
    await as('u-pdpa', (svc, u) => svc.setArchiveKeep(u, { folder: 'letters', years: 2 }, 'Letters kept two years (synthetic)'));
    await assert.rejects(as('u-cm-sasa', (svc, u) => svc.setArchiveKeep(u, { folder: 'letters', years: 1 }, 'Shorter please')));
    const after = await as('u-cm-sasa', (svc, u) => svc.archiveKeepBoard(u));
    assert.equal(after.years.letters, 2, 'every signed-in person reads the periods');
  });

  it('lists a paper past its period for its own unit only, and a taken-out paper is never opened', async () => {
    const f = await as('u-cm-sasa', async (svc, u) => {
      const data = Buffer.from('%PDF-1.4 old letter');
      const s = await svc.archive.start(u, {
        fileName: 'old letter.pdf',
        size: data.length,
        folder: 'letters',
        docDate: '2020-01-10',
        title: 'Old letter',
      });
      await svc.archive.part(u, s.id, 0, data.toString('base64'));
      return (await svc.archive.finish(u, s.id, { checked: true, docDate: '2020-01-10' })).file;
    });
    assert.equal((await as('u-cm-sasa', (svc, u) => svc.archive.list(u, { status: 'past_keep' }))).pastKeep, 1);
    assert.equal((await as('u-cm-arsh', (svc, u) => svc.archive.list(u, { status: 'past_keep' }))).pastKeep, 0);
    await as('u-cm-sasa', (svc, u) => svc.archive.takeOutPastKeep(u, f.id, 'No longer needed (synthetic)'));
    await assert.rejects(
      as('u-cm-sasa', (svc, u) => svc.archive.open(u, f.id)),
      /taken out/,
    );
    const row = (await admin(`SELECT data FROM prima.archive_files WHERE id = $1`, [f.id])).rows[0].data;
    assert.equal(row.status, 'set_aside');
  });

  it("the Finance Director saves board pay on PWVSB's Finance record; HR cannot", async () => {
    await assert.rejects(
      as('u-pwvsb-hr', (svc, u) => svc.setBoardPay(u, { effectiveFrom: '2026-11', settings: { on: false }, reason: 'Testing it off' })),
      /Finance Director or the CEO/,
    );
    // The seeded November staff pay is already sent for approval, so the change starts from December.
    await assert.rejects(
      as('u-fd', (svc, u) =>
        svc.setBoardPay(u, {
          effectiveFrom: '2026-11',
          settings: { epfMode: 'fixed', epfValue: 500 },
          reason: 'Board agreed a cap (synthetic)',
        }),
      ),
      /already sent for approval or paid/,
    );
    await as('u-fd', (svc, u) =>
      svc.setBoardPay(u, {
        effectiveFrom: '2026-12',
        settings: { epfMode: 'fixed', epfValue: 500 },
        reason: 'Board agreed a cap (synthetic)',
      }),
    );
    const row = (await admin(`SELECT data FROM prima.fin_status WHERE id = $1`, [`fin-${GROUP_EMPLOYER_ID}`])).rows[0].data;
    assert.equal(row.boardPay.at(-1).epfMode, 'fixed');
    const view = await as('u-pwvsb-hr', (svc, u) => svc.boardPayBoard(u));
    assert.equal(view.versions[0].effectiveFrom, '2026-12');
    assert.equal(view.versions[0].epfValue, 500);
  });
});
