// KKM guarding tenders (Fauzan, 2 Dec 2026: "Kkm ruling"; card "All four") on PostgreSQL under the real walls: a KKM
// buyer's brief carries the KKM checklist into the company's tender, the company saves its answers and own price (a
// confirmation only comes back), the score, HIJ and envelope warning show on its row, and another company cannot touch
// it. Synthetic data only.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { after, before, describe, it } from 'node:test';
import { Client } from 'pg';
import { KKM_CHECKLIST, addDays, myt, type PrimaService, type User } from '@prima/core';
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

describe('KKM tender guide (PostgreSQL)', () => {
  let db: Db;
  const as = <T>(id: string, fn: (svc: PrimaService, u: User) => Promise<T>) => db.asUser(id, fn, () => NOW);
  before(async () => {
    await resetDb(URL, NOW);
    const c = new Client({ connectionString: URL });
    await c.connect();
    try {
      for (const m of ['tender-opportunities-v1.sql', 'business-walls-v1.sql', 'tender-brief-walls-v1.sql', 'company-papers-v1.sql'])
        await c.query(readFileSync(resolve(__dirname, '../../../../db/modules', m), 'utf8'));
    } finally {
      await c.end();
    }
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  it('carries the KKM checklist from the brief, scores the bid, and keeps other companies out', async () => {
    const base = {
      kind: 'TENDER' as const,
      ref: 'KKM-PG-0001',
      title: 'Kawalan keselamatan Hospital Mock',
      buyer: 'Hospital Mock, Kementerian Kesihatan Malaysia',
      channel: 'GOVERNMENT' as const,
      source: 'Tender watcher',
      closesOn: addDays(TODAY, 20),
      guards: 10,
      note: '',
    };
    const { id } = await as('u-pwvsb-doa', (svc, u) => svc.recordTenderOpportunity(u, { ...base, companyIds: [] }));
    await as('u-pwvsb-doa', (svc, u) =>
      svc.addOpportunityPapers(u, id, 'ARAHAN', [pdf('Arahan.pdf', ['Petender hendaklah berdaftar dengan MOF kod bidang 220801.'])]),
    );
    await as('u-pwvsb-doa', (svc, u) => svc.reviewOpportunityChecklist(u, id, { note: 'Checked against the arahan' }));
    await as('u-pwvsb-doa', (svc, u) => svc.shareOpportunityBrief(u, id, { note: '' }));
    assert.deepEqual(await as('u-cm-sasa', (svc, u) => svc.enterTenderOpportunity(u, id, ['co-sasa'], 'Within our area (mock)')), {
      id,
      ok: true,
    });
    const row = async () =>
      (await as('u-ae-sasa', (svc, u) => svc.commercial(u, 'co-sasa'))).tenders.find((r) => r.tender.ref === base.ref)!;
    let r = await row();
    for (const c of KKM_CHECKLIST)
      assert.ok(
        r.tender.checklist!.some((x) => x.id === c.id),
        `checklist has ${c.id}`,
      );
    assert.ok(r.kkm);
    assert.equal(r.kkm!.checklistAdded, true);
    assert.equal(r.kkm!.hij.monthly, 4212.44);
    assert.equal(r.kkm!.score.tccFails, true);

    const tid = r.tender.id;
    assert.deepEqual(
      await as('u-ae-sasa', (svc, u) =>
        svc.setTenderKkm(u, tid, {
          answers: { tcc: true, hq: 'same', kdn: true, csg: true, pikm: true },
          ourMonthly: 4100,
          variancePct: 5,
        }),
      ),
      { id: tid, ok: true },
    );
    await as('u-ae-sasa', (svc, u) => svc.setTenderBidFiles(u, tid, [{ part: 'TEKNIKAL', required: 'Sijil PIKM.pdf' }]));
    r = await row();
    assert.equal(r.kkm!.score.tccFails, false);
    assert.equal(r.kkm!.price!.inRange, true);
    assert.equal(r.kkm!.envelope.length, 1);
    assert.equal(r.kkm!.score.financial.lines.find((l) => l.key === 'pikm')!.got, 5);

    await assert.rejects(as('u-ae-arsh', (svc, u) => svc.setTenderKkm(u, tid, { answers: { tcc: false } })));
    await assert.rejects(as('u-ae-arsh', (svc, u) => svc.addTenderKkmChecklist(u, tid)));
    r = await row();
    assert.equal(r.kkm!.answers.tcc, true);
  });
});
