// The Director Office's tender brief on PostgreSQL (Fauzan, 1 Dec 2026), under the real walls. Arisha main review
// (1 Dec 2026): a company's save sends back only a confirmation, and each company reads only its own answer, never
// another company's entry or reason. Synthetic data only.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { after, before, describe, it } from 'node:test';
import { Client } from 'pg';
import { addDays, myt, type PrimaService, type User } from '@prima/core';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;
const TODAY = '2026-11-23';
const NOW = myt(TODAY, '10:00');

function pdf(name: string, lines: string[]) {
  const content = deflateSync(Buffer.from(lines.map((l, i) => `BT /F1 12 Tf 20 ${700 - i * 14} Td (${l}) Tj ET`).join('\n')));
  const body = Buffer.concat([
    Buffer.from(
      `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/Contents 4 0 R>>endobj\n4 0 obj<</Length ${content.length}/Filter/FlateDecode>>stream\n`,
    ),
    content,
    Buffer.from('\nendstream\nendobj\ntrailer<</Root 1 0 R>>\n%%EOF'),
  ]);
  return { kind: 'document' as const, name, data: 'data:application/pdf;base64,' + body.toString('base64') };
}

describe('Tender brief (PostgreSQL)', () => {
  let db: Db;
  const as = <T>(id: string, fn: (svc: PrimaService, u: User) => Promise<T>) => db.asUser(id, fn, () => NOW);
  before(async () => {
    await resetDb(URL, NOW);
    const c = new Client({ connectionString: URL });
    await c.connect();
    try {
      for (const m of ['tender-opportunities-v1.sql', 'business-walls-v1.sql', 'tender-brief-walls-v1.sql'])
        await c.query(readFileSync(resolve(__dirname, '../../../../db/modules', m), 'utf8'));
    } finally {
      await c.end();
    }
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  it('every save returns a confirmation only, and each company reads only its own answer', async () => {
    const base = {
      kind: 'TENDER' as const,
      ref: 'PGB-0001',
      title: 'Guarding services, PG brief (mock)',
      buyer: 'Test Council (mock)',
      channel: 'GOVERNMENT' as const,
      source: 'Tender watcher',
      closesOn: addDays(TODAY, 20),
      guards: 8,
      note: '',
    };
    const rec = await as('u-pwvsb-doa', (svc, u) => svc.recordTenderOpportunity(u, { ...base, companyIds: [] }));
    assert.deepEqual(Object.keys(rec).sort(), ['id', 'ok']);
    const id = rec.id;
    const papers = await as('u-pwvsb-doa', (svc, u) =>
      svc.addOpportunityPapers(u, id, 'ARAHAN', [
        pdf('Arahan.pdf', ['Petender hendaklah berdaftar dengan MOF kod bidang 222301.', 'Penyata bank enam bulan terkini.']),
      ]),
    );
    assert.deepEqual(papers, { id, ok: true });
    assert.deepEqual(
      await as('u-pwvsb-doa', (svc, u) =>
        svc.setOpportunityFacts(u, id, { budgetTotal: 480000, budgetSource: 'Iklan', contractMonths: 24, dayPosts: 2, nightPosts: 2 }),
      ),
      { id, ok: true },
    );
    assert.deepEqual(await as('u-pwvsb-doa', (svc, u) => svc.reviewOpportunityChecklist(u, id, { note: 'Checked against the arahan' })), {
      id,
      ok: true,
    });
    assert.deepEqual(await as('u-pwvsb-doa', (svc, u) => svc.shareOpportunityBrief(u, id, { note: '' })), { id, ok: true });

    const entered = await as('u-ae-arsh', (svc, u) => svc.enterTenderOpportunity(u, id, ['co-arsh']));
    assert.deepEqual(entered, { id, ok: true });
    const passed = await as('u-cm-sasa', (svc, u) => svc.passTenderOpportunity(u, id, 'co-sasa', 'Outside our area (mock)'));
    assert.deepEqual(passed, { id, ok: true });
    assert.doesNotMatch(JSON.stringify(passed), /co-arsh/);

    const arsh = (await as('u-ae-arsh', (svc, u) => svc.tenderOpportunities(u))).rows.find((r) => r.id === id)!;
    assert.deepEqual(
      arsh.entries.map((e) => e.companyId),
      ['co-arsh'],
    );
    assert.deepEqual(arsh.passes, []);
    assert.doesNotMatch(JSON.stringify(arsh), /Outside our area/);
    const sasa = (await as('u-cm-sasa', (svc, u) => svc.tenderOpportunities(u))).rows.find((r) => r.id === id)!;
    assert.deepEqual(sasa.entries, []);
    assert.deepEqual(
      sasa.passes.map((p) => p.companyId),
      ['co-sasa'],
    );
    // The papers' text never leaves the server, not even to the Director Office (the checklist quotes only the line it found).
    const doa = (await as('u-pwvsb-doa', (svc, u) => svc.tenderOpportunities(u))).rows.find((r) => r.id === id)!;
    assert.deepEqual(
      doa.passes.map((p) => [p.companyId, p.reason]),
      [['co-sasa', 'Outside our area (mock)']],
    );
    assert.ok(doa.brief!.papers.every((p) => !('text' in p)));
    assert.ok([arsh, sasa].every((r) => r.brief!.papers.every((p) => !('text' in p))));
  });
});
