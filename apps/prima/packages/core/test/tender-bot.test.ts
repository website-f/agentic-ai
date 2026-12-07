// The tender bot (Fauzan, 1 Dec 2026: "Let ai or tender bot do more work. Like filling form or creating file. Make sure
// files name correctly follow"; card "Build A to D"; 2 Dec 2026: "helper to rake files, enter edge to help in opening
// eperolehan"). Fixed reading rules, files made from Prima's records, and one ZIP of the bid files. Synthetic data only.
import { inflateRawSync, deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import {
  AccessDenied,
  MemoryStore,
  NotFound,
  PrimaService,
  addDays,
  generateDataset,
  joinPdfs,
  namedAsAsked,
  readTenderPapers,
  timeIn,
} from '../src';

const TODAY = '2026-11-23';
const NOW = '2026-11-23T03:00:00.000Z';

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

const CLOSES = addDays(TODAY, 20);
const [y, m, d] = CLOSES.split('-');
const ARAHAN = [
  `Tarikh tutup tender ialah ${d}/${m}/${y} jam 12.00 tengah hari.`,
  `Taklimat tender adalah wajib dan akan diadakan pada ${addDays(TODAY, 5).split('-').reverse().join('/')}.`,
  'Petender hendaklah berdaftar dengan MOF kod bidang 220801 dan 220802.',
  'Tempoh kontrak ialah 24 bulan.',
  'Tawaran hendaklah dihantar melalui ePerolehan.',
  'Fail yang perlu dimuat naik: Dokumen Teknikal.pdf, Penyata Kewangan.pdf dan Jadual Harga.pdf.',
];
const base = {
  kind: 'TENDER' as const,
  ref: 'BOT-0001',
  title: 'Guarding services, bot zone (mock)',
  buyer: 'Test Council (mock)',
  channel: 'GOVERNMENT' as const,
  source: 'Tender watcher',
  closesOn: CLOSES,
  guards: 8,
  note: '',
};

function fresh() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const svc = new PrimaService(new MemoryStore(ds), () => NOW);
  return { ds, svc };
}

/** Reads the names and bytes out of a stored ZIP (method 0 or 8). */
function unzip(bytes: Uint8Array) {
  const b = Buffer.from(bytes);
  const out: { name: string; data: Buffer }[] = [];
  let at = 0;
  while (b.readUInt32LE(at) === 0x04034b50) {
    const method = b.readUInt16LE(at + 8);
    const size = b.readUInt32LE(at + 18);
    const nameLen = b.readUInt16LE(at + 26);
    const extra = b.readUInt16LE(at + 28);
    const name = b.subarray(at + 30, at + 30 + nameLen).toString('utf8');
    const raw = b.subarray(at + 30 + nameLen + extra, at + 30 + nameLen + extra + size);
    out.push({ name, data: method === 8 ? inflateRawSync(raw) : raw });
    at += 30 + nameLen + extra + size;
  }
  return out;
}

describe('The tender bot reads the papers (rules, no AI)', () => {
  it('finds the closing time, briefing, MOF codes, contract length, how to submit and the file names, each with its words', () => {
    const r = readTenderPapers([{ name: 'Arahan.pdf', text: ARAHAN.join('\n') }]);
    expect(r.closesOn).toBe(CLOSES);
    expect(r.record).toMatchObject({
      closesAt: '12:00',
      mofCodes: ['220801', '220802'],
      contractMonths: 24,
      submissionMethod: 'ePerolehan online',
    });
    expect(r.record.briefing).toMatchObject({ on: addDays(TODAY, 5), mandatory: true });
    expect(r.bidFiles).toEqual([
      { part: 'TEKNIKAL', required: 'Dokumen Teknikal.pdf' },
      { part: 'KEWANGAN', required: 'Penyata Kewangan.pdf' },
      { part: 'HARGA', required: 'Jadual Harga.pdf' },
    ]);
    for (const f of r.finds) expect(ARAHAN.join(' ')).toContain(f.quote.replace(/\.\.\.$/, '').slice(0, 30));
    expect(timeIn('jam 2.30 petang')).toBe('14:30');
    expect(timeIn('no time here')).toBeNull();
  });

  it('saves every file under the name the tender asks for and refuses a different kind of file', () => {
    expect(namedAsAsked(pdf('scan 0001 final v2.pdf', ['x']), 'Jadual Harga.pdf').name).toBe('Jadual Harga.pdf');
    expect(() =>
      namedAsAsked(
        {
          kind: 'document',
          name: 'harga.docx',
          data: 'data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,UEsDBA==',
        },
        'Jadual Harga.pdf',
      ),
    ).toThrow(/\.pdf/);
  });
});

describe('The tender bot on a company bid', () => {
  async function entered() {
    const { ds, svc } = fresh();
    const doa = await svc.user('u-pwvsb-doa');
    const o = await svc.recordTenderOpportunity(doa, { ...base, companyIds: [] });
    await svc.addOpportunityPapers(doa, o.id, 'ARAHAN', [pdf('Arahan.pdf', ARAHAN)]);
    await svc.reviewOpportunityChecklist(doa, o.id, { remove: [], add: [], note: 'Checked against the arahan' });
    await svc.shareOpportunityBrief(doa, o.id, {});
    const cm = await svc.user('u-cm-sasa');
    await svc.enterTenderOpportunity(cm, o.id, ['co-sasa'], 'Teruskan');
    const t = () => ds.tenders.find((x) => x.companyId === 'co-sasa' && x.ref === base.ref)!;
    return { ds, svc, cm, ae: await svc.user('u-ae-sasa'), doa, t };
  }

  it('fills only what is empty from the brief papers, lists the bid files, and keeps other companies and the Director Office out', async () => {
    const { svc, ae, doa, t } = await entered();
    await expect(svc.tenderBotRead(await svc.user('u-ae-arsh'), t().id)).rejects.toBeInstanceOf(AccessDenied);
    await expect(svc.tenderBotRead(doa, t().id)).rejects.toBeInstanceOf(AccessDenied);
    await svc.setTenderRecord(ae, t().id, { ...(t().record ?? {}), contractMonths: 36 } as never);
    const r = await svc.tenderBotRead(ae, t().id);
    expect(r).toMatchObject({ id: t().id, ok: true, warnings: [] });
    expect(r.filled).toEqual(expect.arrayContaining(['closesAt', 'mofCodes', 'submissionMethod', 'briefing', '3 bid file names']));
    expect(r.filled).not.toContain('contractMonths');
    expect(t().record).toMatchObject({ closesAt: '12:00', contractMonths: 36, mofCodes: ['220801', '220802'] });
    expect(t().bidFiles!.map((f) => [f.part, f.required])).toEqual([
      ['TEKNIKAL', 'Dokumen Teknikal.pdf'],
      ['KEWANGAN', 'Penyata Kewangan.pdf'],
      ['HARGA', 'Jadual Harga.pdf'],
    ]);
    expect(t().botRead!.read).toEqual(['Arahan.pdf (Director Office brief)']);
    // A second read keeps what a person already set and the file list.
    const again = await svc.tenderBotRead(ae, t().id);
    expect(again.filled).toEqual([]);
    expect(t().bidFiles).toHaveLength(3);
  });

  it('warns when the papers give another closing date, and never changes the date itself', async () => {
    const { ds, svc, ae, t } = await entered();
    ds.tenders.find((x) => x.id === t().id)!.closesOn = addDays(CLOSES, 2);
    const r = await svc.tenderBotRead(ae, t().id);
    expect(r.warnings[0]).toMatch(new RegExp(`papers give the closing date ${CLOSES}`));
    expect(t().closesOn).toBe(addDays(CLOSES, 2));
  });

  it('makes files from Prima records and the library, under the asked name, marked for a person to check', async () => {
    const { svc, ae, t } = await entered();
    await svc.tenderBotRead(ae, t().id);
    const [tek, kew, harga] = t().bidFiles!;
    await expect(svc.tenderBotFile(ae, t().id, 'bf-none', { kind: 'GUARDS' })).rejects.toBeInstanceOf(NotFound);
    await expect(svc.tenderBotFile(ae, t().id, harga.id, { kind: 'PRICES' })).rejects.toThrow(/Choose a library paper/);
    await expect(svc.tenderBotFile(await svc.user('u-ae-arsh'), t().id, harga.id, { kind: 'GUARDS' })).rejects.toBeInstanceOf(AccessDenied);

    expect(await svc.tenderBotFile(ae, t().id, tek.id, { kind: 'OPERATION_PLAN' })).toEqual({ id: t().id, ok: true });
    const made = t().bidFiles!.find((f) => f.id === tek.id)!;
    expect(made.made).toMatchObject({ what: expect.stringMatching(/^Operation and supervision plan/) });
    const doc = await svc['store'].get('evidenceDocs', made.docId!);
    expect(doc!.name).toBe('Dokumen Teknikal.pdf');

    // The library: own current paper only; another company's paper is not found.
    await svc.addCompanyPaper(ae, 'co-sasa', { kind: 'AUDITED_ACCOUNTS', period: '2025', issuedOn: addDays(TODAY, -30) }, [
      pdf('Akaun 2025.pdf', ['Akaun beraudit 2025 mock']),
    ]);
    const arshAe = await svc.user('u-ae-arsh');
    await svc.addCompanyPaper(arshAe, 'co-arsh', { kind: 'AUDITED_ACCOUNTS', period: '2025', issuedOn: addDays(TODAY, -30) }, [
      pdf('Akaun Arsh.pdf', ['Akaun Arsh mock']),
    ]);
    const own = (await svc.companyPapers(ae, 'co-sasa')).papers.find((p) => p.kind === 'AUDITED_ACCOUNTS')!;
    const other = (await svc.companyPapers(arshAe, 'co-arsh')).papers.find((p) => p.kind === 'AUDITED_ACCOUNTS')!;
    await expect(svc.tenderBotFile(ae, t().id, kew.id, { paperId: other.id })).rejects.toBeInstanceOf(NotFound);
    await svc.tenderBotFile(ae, t().id, kew.id, { paperId: own.id });
    const fromLib = t().bidFiles!.find((f) => f.id === kew.id)!;
    expect(fromLib.made!.what).toMatch(/^library: /);
    // The slot points to the library's own copy (stored once); the screen and the ZIP use the asked name.
    expect(fromLib.docId).toBe(own.docIds[0]);
    const row = (await svc.commercial(ae, 'co-sasa')).tenders.find((x) => x.tender.id === t().id)!;
    expect(row.bidFiles.find((f) => f.id === kew.id)!.doc!.name).toBe('Penyata Kewangan.pdf');
    expect(row.bidFiles.filter((f) => f.made).length).toBe(2);
  });

  it('gathers the uploaded bid files into one ZIP, a folder per envelope, with the upload list; own team and manager only', async () => {
    const { svc, ae, cm, doa, t } = await entered();
    await svc.tenderBotRead(ae, t().id);
    await expect(svc.tenderBidPack(ae, t().id)).rejects.toThrow(/No bid file is uploaded yet/);
    const [tek, , harga] = t().bidFiles!;
    await svc.uploadTenderBidFile(ae, t().id, harga.id, [pdf('my prices v3.pdf', ['Harga mock'])]);
    await svc.tenderBotFile(ae, t().id, tek.id, { kind: 'OPERATION_PLAN' });
    await expect(svc.tenderBidPack(doa, t().id)).rejects.toBeInstanceOf(AccessDenied);
    await expect(svc.tenderBidPack(await svc.user('u-cm-arsh'), t().id)).rejects.toBeInstanceOf(AccessDenied);
    const pack = await svc.tenderBidPack(cm, t().id);
    expect(pack).toMatchObject({ name: 'BOT-0001 bid files.zip', files: 2, missing: ['Penyata Kewangan.pdf'] });
    expect(pack.data.startsWith('data:application/zip;base64,')).toBe(true);
    const entries = unzip(Buffer.from(pack.data.split(',')[1], 'base64'));
    expect(entries.map((e) => e.name)).toEqual([
      '1 Teknikal/Dokumen Teknikal.pdf',
      '3 Harga/Jadual Harga.pdf',
      '0 SENARAI FAIL - file list.txt',
    ]);
    expect(entries[1].data.subarray(0, 5).toString()).toBe('%PDF-');
    const list = entries[2].data.toString('utf8');
    expect(list).toMatch(/BOT-0001/);
    expect(list).toMatch(/1\. \[Teknikal\] Dokumen Teknikal\.pdf \(NOT YET CHECKED for the company name\)/);
    expect(list).toMatch(/Not uploaded yet: Penyata Kewangan\.pdf/);
  });

  it('joins several PDFs into one bid file, from uploads or the library, pages in the order given', async () => {
    const { ds, svc, ae, t } = await entered();
    await svc.tenderBotRead(ae, t().id);
    const [tek, kew, harga] = t().bidFiles!;
    const pages = async (docId: string) =>
      (await PDFDocument.load(Buffer.from((await svc['store'].get('evidenceDocs', docId))!.data!.split(',')[1], 'base64'))).getPageCount();

    // Uploads: two PDFs become one file under the asked name.
    await svc.uploadTenderBidFile(ae, t().id, harga.id, [
      pdf('harga 1.pdf', ['Harga bahagian 1']),
      pdf('harga 2.pdf', ['Harga bahagian 2']),
    ]);
    const h = t().bidFiles!.find((f) => f.id === harga.id)!;
    expect(h.made!.what).toBe('joined from 2 files: harga 1.pdf, harga 2.pdf');
    expect((await svc['store'].get('evidenceDocs', h.docId!))!.name).toBe('Jadual Harga.pdf');
    expect(await pages(h.docId!)).toBe(2);
    // A file that is not a PDF is refused by its name.
    const notPdf = {
      kind: 'document' as const,
      name: 'nota.pdf',
      data: 'data:application/pdf;base64,' + Buffer.from('hello').toString('base64'),
    };
    await expect(svc.uploadTenderBidFile(ae, t().id, tek.id, [pdf('a.pdf', ['A']), notPdf])).rejects.toThrow(/"nota\.pdf" is not a PDF/);
    await expect(joinPdfs([pdf('a.pdf', ['A'])])).rejects.toThrow(/at least two/);
    // A joined technical file is still read for the company name, on every page.
    const name = ds.companies.find((c) => c.id === 'co-sasa')!.name;
    await expect(
      svc.uploadTenderBidFile(ae, t().id, tek.id, [pdf('p1.pdf', ['Pelan operasi']), pdf('p2.pdf', [`Disediakan oleh ${name}`])]),
    ).rejects.toThrow(/company name is in this technical file/);

    // The library: two papers joined, in the order ticked.
    await svc.addCompanyPaper(ae, 'co-sasa', { kind: 'SSM_PROFILE', issuedOn: addDays(TODAY, -2) }, [
      pdf('SSM join.pdf', ['SSM join mock']),
    ]);
    await svc.addCompanyPaper(ae, 'co-sasa', { kind: 'AUDITED_ACCOUNTS', period: '2025', issuedOn: addDays(TODAY, -30) }, [
      pdf('Akaun join.pdf', ['Akaun join mock']),
    ]);
    const lib = (await svc.companyPapers(ae, 'co-sasa')).papers.filter((p) => !p.replacedBy);
    const ssm = lib.find((p) => p.kind === 'SSM_PROFILE')!;
    const acc = lib.find((p) => p.kind === 'AUDITED_ACCOUNTS' && p.period === '2025')!;
    await svc.tenderBotFile(ae, t().id, kew.id, { paperIds: [acc.id, ssm.id] });
    const k = t().bidFiles!.find((f) => f.id === kew.id)!;
    expect(k.made!.what).toBe(`library: ${acc.title} + ${ssm.title}`);
    expect(k.docId).not.toBe(acc.docIds[0]);
    expect(await pages(k.docId!)).toBe(acc.docIds.length + ssm.docIds.length);
    await expect(svc.tenderBotFile(await svc.user('u-ae-arsh'), t().id, kew.id, { paperIds: [acc.id, ssm.id] })).rejects.toBeInstanceOf(
      AccessDenied,
    );
  });
});
