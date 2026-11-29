// Office P150e on PostgreSQL: a salary sheet read on the server for the Agentic Office's AI, as the person. HR reads it
// with the statutory settings in force and nothing is written; a guard and a company manager are refused. Synthetic data
// only; the test resets the throwaway database.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Client } from 'pg';
import { GROUP_EMPLOYER_ID } from '@prima/core';
import { contribFileGrids } from '../src/contrib-file-read';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;
const CSV = [
  'GAJI BULAN NOVEMBER 2026',
  'BIL,NAMA,NO. K/P,GAJI POKOK,ELAUN,KWSP (PEKERJA),PERKESO (PEKERJA),PCB',
  '1,ALI BIN ABU (SYNTHETIC),900101-01-5555,3000.00,200.00,352.00,15.75,0',
  '2,SITI BINTI AHMAD (SYNTHETIC),650305-10-5432,2500.00,0,0,0,0',
].join('\r\n');

describe('reading a salary sheet for the office AI on PostgreSQL', () => {
  let db: Db;
  let owner: Client;
  const count = async (sql: string) => (await owner.query(sql)).rows[0].n as number;
  before(async () => {
    await resetDb(URL);
    db = new Db();
    owner = new Client({ connectionString: URL });
    await owner.connect();
  });
  after(async () => {
    await owner.end();
    await db.onModuleDestroy();
  });

  it('reads as HR with the month found and every share counted, and writes nothing', async () => {
    const grids = await contribFileGrids(new TextEncoder().encode(CSV), 'gaji.csv');
    const audits = await count(`SELECT count(*)::int AS n FROM prima.audit`);
    const fins = await count(`SELECT count(*)::int AS n FROM prima.fin_status`);
    const read = await db.asUser('u-pwvsb-hr', (svc, u) => svc.contributionFileRead(u, { grids, fileName: 'gaji.csv', companyId: GROUP_EMPLOYER_ID }));
    assert.equal(read.period, '2026-11');
    assert.equal(read.companyId, GROUP_EMPLOYER_ID);
    assert.equal(read.preview?.totals.people, 2);
    assert.deepEqual(read.preview?.rows.map((r) => [r.epfEe, r.category]), [[352, 1], [0, 2]]);
    assert.equal(await count(`SELECT count(*)::int AS n FROM prima.audit`), audits);
    assert.equal(await count(`SELECT count(*)::int AS n FROM prima.fin_status`), fins);
  });

  it('refuses people without a staff payroll step', async () => {
    const grids = await contribFileGrids(new TextEncoder().encode(CSV), 'gaji.csv');
    for (const id of ['u-guard-sasa-1', 'u-cm-sasa'])
      await assert.rejects(db.asUser(id, (svc, u) => svc.contributionFileRead(u, { grids, fileName: 'gaji.csv' })), /Not allowed|contribution files/i, id);
  });
});
