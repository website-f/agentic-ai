// Office P150e: a salary sheet's rows on the server for the Agentic Office's AI (contrib-file-read.ts), read like the
// Contribution files screen reads them on the device. Synthetic people and numbers only; no database.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { exportXlsx, readContribSheet } from '@prima/core';
import { CONTRIB_READ_MAX_BYTES, ContribFileError, contribFileGrids, contribTextRows } from '../src/contrib-file-read';

const enc = (s: string) => new TextEncoder().encode(s);
const HEAD = ['BIL', 'NAMA', 'NO. K/P', 'GAJI POKOK', 'ELAUN', 'KWSP (PEKERJA)', 'PERKESO (PEKERJA)'];
const ROWS = [
  ['1', 'ALI BIN ABU', '900101-01-5555', '3000.00', '200.00', '352.00', '15.75'],
  ['2', 'SITI BINTI AHMAD', '650305-10-5432', '2500.00', '0', '0', '0'],
];

describe('salary sheet rows on the server (office P150e)', () => {
  it('reads an Excel workbook with its title, the same as a CSV of it', async () => {
    const xlsx = exportXlsx([{ name: 'Gaji', header: HEAD, rows: ROWS }], { title: 'GAJI BULAN NOVEMBER 2026', ref: 'T-1', at: '2026-11-30T01:00:00Z', by: 'Test', sensitivity: null });
    const grids = await contribFileGrids(xlsx, 'gaji.xlsx');
    const fromX = readContribSheet(grids, { fileName: 'gaji.xlsx', employers: [] });
    assert.equal(fromX.period, '2026-11');
    const csv = [HEAD, ...ROWS].map((r) => r.join(',')).join('\r\n');
    const fromC = readContribSheet(await contribFileGrids(enc('﻿' + csv), 'gaji.csv'), { fileName: 'gaji.csv', period: '2026-11', employers: [] });
    assert.deepEqual(
      fromX.people.map((p) => [p.name, p.id, p.socsoWage, p.epfWage, p.age]),
      fromC.people.map((p) => [p.name, p.id, p.socsoWage, p.epfWage, p.age]),
    );
    assert.deepEqual(fromC.people.map((p) => p.epfWage), [3200, 2500]);
  });

  it('reads tab-separated text and a printed list', () => {
    assert.deepEqual(contribTextRows('NAMA\tGAJI\r\nALI\t3000'), [['NAMA', 'GAJI'], ['ALI', '3000']]);
    assert.deepEqual(contribTextRows('NAMA      GAJI POKOK\nALI BIN ABU   3000'), [['NAMA', 'GAJI POKOK'], ['ALI BIN ABU', '3000']]);
  });

  it('refuses a file too large, a PDF with no text and a kind it does not read, in plain words', async () => {
    await assert.rejects(contribFileGrids(new Uint8Array(CONTRIB_READ_MAX_BYTES + 1), 'big.xlsx'), (e: unknown) => e instanceof ContribFileError && /too large/.test(e.message));
    await assert.rejects(contribFileGrids(enc('%PDF-1.4\n%%EOF'), 'scan.pdf'), (e: unknown) => e instanceof ContribFileError && /PDF/.test(e.message));
    await assert.rejects(contribFileGrids(enc('hello'), 'photo.jpg'), (e: unknown) => e instanceof ContribFileError && /Excel/.test(e.message));
    await assert.rejects(contribFileGrids(enc('PK\u0003\u0004broken'), 'gaji.xlsx'), (e: unknown) => e instanceof ContribFileError && /could not be read/.test(e.message));
  });
});
