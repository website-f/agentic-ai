// Office P150e: a salary sheet's rows on the server, for the Agentic Office's AI working as the person (the Contribution
// files screen reads the same file kinds on the device: ContribFiles.tsx readAnyFile). Excel (.xlsx, .xlsm, .xls), CSV
// or text, a Word table and a PDF printed from Excel with Prima's own PDF reader. A scanned PDF (a picture) is not read
// here (the screen's OCR runs on the device): the person is told to send the Excel copy. Nothing is kept.

import { inflateRawSync, inflateSync } from 'node:zlib';
import { extractPdfPieces, isXlsFile, parseCsv, payGridFromPdf, readDocxTables, readXls, readXlsx } from '@prima/core';

/** The largest file read at once (base64 in the 3 MB JSON body). */
export const CONTRIB_READ_MAX_BYTES = 2_200_000;

export class ContribFileError extends Error {}

/** Text pasted from Excel (tabs), a CSV, or a printed list (columns two or more spaces apart): the screen's pastedRows. */
export function contribTextRows(text: string): string[][] {
  const lines = text.replace(/^﻿/, '').replace(/\r/g, '').split('\n');
  if (lines.some((l) => l.includes('\t'))) return lines.map((l) => l.split('\t'));
  if (lines.filter((l) => l.includes(',')).length >= Math.max(2, lines.filter((l) => l.trim()).length / 2)) return parseCsv(text.replace(/^﻿/, ''));
  return lines.map((l) => l.trim().split(/\s{2,}|\s*\|\s*/));
}

/** Every sheet of a file as rows of cell text. */
export async function contribFileGrids(bytes: Uint8Array, fileName: string): Promise<string[][][]> {
  if (bytes.length > CONTRIB_READ_MAX_BYTES) throw new ContribFileError('The file is too large to read here (over 2 MB). Keep only the sheet with the salaries, or open Contribution files in Prima and upload it there.');
  const name = fileName.toLowerCase();
  const raw = async (b: Uint8Array) => new Uint8Array(inflateRawSync(b));
  try {
    if (name.endsWith('.pdf') || (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)) {
      const pieces = await extractPdfPieces(bytes, async (b) => new Uint8Array(inflateSync(b)));
      const grid = payGridFromPdf(pieces);
      if (grid.filter((r) => r.length >= 3).length < 2)
        throw new ContribFileError('No table could be read from this PDF here (it may be a scan). Send the Excel copy, or upload the PDF in Prima Contribution files, which reads scans with OCR.');
      return [grid];
    }
    if (name.endsWith('.csv') || name.endsWith('.txt') || name.endsWith('.tsv')) return [contribTextRows(new TextDecoder().decode(bytes))];
    if (name.endsWith('.docx')) return (await readDocxTables(bytes, raw)).map((s) => s.rows);
    if (name.endsWith('.xls') || isXlsFile(bytes)) return readXls(bytes).map((s) => s.rows);
    if (name.endsWith('.xlsx') || name.endsWith('.xlsm') || (bytes[0] === 0x50 && bytes[1] === 0x4b)) return (await readXlsx(bytes, raw)).map((s) => s.rows);
  } catch (e) {
    if (e instanceof ContribFileError) throw e;
    throw new ContribFileError(`This file could not be read (${e instanceof Error ? e.message.slice(0, 120) : 'unknown problem'}). Save it again as Excel or CSV.`);
  }
  throw new ContribFileError('Send the salary sheet as Excel (.xlsx, .xls), CSV, Word (.docx) or a PDF printed from Excel.');
}
