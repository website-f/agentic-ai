// Tender filling and submission, shorter (Fauzan, 1 Dec 2026), on PostgreSQL under the real walls: the company
// manager's entry with a comment is the teruskan; Prima's ticks are worked out, never stored; tick several works only on
// the company's own bid; a paper from the company's own library is used as it is, and another company's is refused.
// Synthetic data only.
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

describe('Tender filling, shorter (PostgreSQL)', () => {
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

  it('enters with the teruskan, ticks several, uses the own paper library, and keeps other companies out', async () => {
    const base = {
      kind: 'TENDER' as const,
      ref: 'PGF-0001',
      title: 'Guarding services, PG flow (mock)',
      buyer: 'Test Council (mock)',
      channel: 'GOVERNMENT' as const,
      source: 'Tender watcher',
      closesOn: addDays(TODAY, 20),
      guards: 8,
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
      (await as('u-cm-sasa', (svc, u) => svc.commercial(u, 'co-sasa'))).tenders.find((r) => r.tender.ref === base.ref)!;
    let r = await row();
    const tid = r.tender.id;
    assert.equal(r.tender.decision?.choice, 'TERUSKAN');
    assert.equal(r.protocol.find((s) => s.step.id === 'g02_01')!.done?.prima, true);
    assert.equal(
      (r.tender.protocolDone ?? []).some((d) => d.stepId === 'g02_01'),
      false,
    );
    assert.equal(r.next.who, 'PREPARER');

    // Tick several on the own bid; another company's admin cannot.
    const s02 = r.protocol.filter((s) => s.step.before === 'preparing' && !s.done && !s.step.auto).map((s) => s.step.id);
    await assert.rejects(as('u-ae-arsh', (svc, u) => svc.doTenderSteps(u, tid, s02, '')));
    assert.deepEqual(await as('u-ae-sasa', (svc, u) => svc.doTenderSteps(u, tid, s02, 'Checked (mock)')), {
      id: tid,
      ok: true,
      ticked: s02.length,
    });
    r = await row();
    assert.equal(r.next.what, 'Start preparing');

    // The paper library: own company's current paper only.
    await as('u-ae-sasa', (svc, u) =>
      svc.addCompanyPaper(u, 'co-sasa', { kind: 'SSM_PROFILE', issuedOn: addDays(TODAY, -2) }, [pdf('SSM.pdf', ['SSM search (mock)'])]),
    );
    await as('u-ae-arsh', (svc, u) =>
      svc.addCompanyPaper(u, 'co-arsh', { kind: 'SSM_PROFILE', issuedOn: addDays(TODAY, -2) }, [
        pdf('SSM Arsh.pdf', ['SSM search Arsh (mock)']),
      ]),
    );
    const own = (await as('u-ae-sasa', (svc, u) => svc.companyPapers(u, 'co-sasa'))).papers[0];
    const other = (await as('u-ae-arsh', (svc, u) => svc.companyPapers(u, 'co-arsh'))).papers[0];
    await as('u-ae-sasa', (svc, u) => svc.updateTender(u, tid, 'preparing'));
    await assert.rejects(
      as('u-ae-sasa', (svc, u) => svc.doTenderStep(u, tid, 'g03_08', '', [], { paperIds: [other.id] })),
      /not found/i,
    );
    await as('u-ae-sasa', (svc, u) => svc.doTenderStep(u, tid, 'g03_08', 'From the library', [], { paperIds: [own.id] }));
    r = await row();
    const done = r.protocol.find((s) => s.step.id === 'g03_08')!;
    assert.deepEqual(done.done!.proofIds, own.docIds);
    assert.deepEqual(
      done.docs.map((d) => d.name),
      ['SSM.pdf'],
    );

    // The tender bot (card "Build A to D"): reads the brief's arahan, lists the files, makes and gathers them.
    await assert.rejects(as('u-ae-arsh', (svc, u) => svc.tenderBotRead(u, tid)));
    const read = await as('u-ae-sasa', (svc, u) => svc.tenderBotRead(u, tid));
    assert.equal(read.ok, true);
    assert.ok(read.filled.includes('mofCodes'), read.filled.join(', '));
    await as('u-ae-sasa', (svc, u) =>
      svc.setTenderBidFiles(u, tid, [
        { part: 'TEKNIKAL', required: 'Pelan Operasi.pdf' },
        { part: 'LAIN', required: 'Profil SSM.pdf' },
      ]),
    );
    r = await row();
    const [plan, ssm] = r.bidFiles;
    assert.deepEqual(await as('u-ae-sasa', (svc, u) => svc.tenderBotFile(u, tid, plan.id, { kind: 'OPERATION_PLAN' })), {
      id: tid,
      ok: true,
    });
    await assert.rejects(
      as('u-ae-sasa', (svc, u) => svc.tenderBotFile(u, tid, ssm.id, { paperId: other.id })),
      /not found/i,
    );
    await as('u-ae-sasa', (svc, u) => svc.tenderBotFile(u, tid, ssm.id, { paperId: own.id }));
    r = await row();
    assert.deepEqual(
      r.bidFiles.map((f) => [f.doc?.name, !!f.made]),
      [
        ['Pelan Operasi.pdf', true],
        ['Profil SSM.pdf', true],
      ],
    );
    assert.equal(r.bidFiles[1].docId, own.docIds[0]);
    await assert.rejects(as('u-cm-arsh', (svc, u) => svc.tenderBidPack(u, tid)));
    await assert.rejects(as('u-pwvsb-doa', (svc, u) => svc.tenderBidPack(u, tid)));
    const pack = await as('u-cm-sasa', (svc, u) => svc.tenderBidPack(u, tid));
    assert.equal(pack.files, 2);
    const zip = Buffer.from(pack.data.split(',')[1], 'base64').toString('latin1');
    for (const n of ['1 Teknikal/Pelan Operasi.pdf', '4 Lain-lain/Profil SSM.pdf', '0 SENARAI FAIL - file list.txt'])
      assert.ok(zip.includes(n), n);
  });
});
