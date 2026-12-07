// Rule TENDER-COMPANY-ONLY (Fauzan, 1 Dec 2026: "So for now off the marketing department first. Let tender agent be in
// each company"; "Continue the director office. It just give the information and take back information. Company still
// choose enter or not."). Synthetic records only.
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { AccessDenied, MemoryStore, PrimaService, RULES, addDays, can, generateDataset, type TenderAiCheckInput } from '../src';

const TODAY = '2026-11-23';
const NOW = '2026-11-23T03:00:00.000Z';

function pdf(name: string, lines: string[]) {
  const content = deflateSync(
    Buffer.from(lines.map((l, i) => `BT /F1 12 Tf 20 ${700 - i * 14} Td (${l.replace(/[()\\]/g, (c) => `\\${c}`)}) Tj ET`).join('\n')),
  );
  const body = Buffer.concat([
    Buffer.from(
      `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/Contents 4 0 R>>endobj\n4 0 obj<</Length ${content.length}/Filter/FlateDecode>>stream\n`,
    ),
    content,
    Buffer.from('\nendstream\nendobj\ntrailer<</Root 1 0 R>>\n%%EOF'),
  ]);
  return { kind: 'document' as const, name, data: 'data:application/pdf;base64,' + body.toString('base64') };
}
let n = 0;
const file = (name?: string) => pdf(name ?? `File ${++n}.pdf`, [`Synthetic file ${++n} (mock)`]);
const ARAHAN = [
  'Petender hendaklah berdaftar dengan MOF kod bidang 222301.',
  'Sijil keahlian PPKKM yang sah hendaklah dilampirkan.',
  'Penyata bank enam (6) bulan terkini.',
];
const base = {
  kind: 'TENDER' as const,
  ref: 'CO-0001',
  title: 'Guarding services, test zone (mock)',
  buyer: 'Test Utility (mock)',
  channel: 'GOVERNMENT' as const,
  source: 'Public portal',
  closesOn: addDays(TODAY, 20),
  guards: 10,
  note: '',
};

function fresh() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const svc = new PrimaService(new MemoryStore(ds), () => NOW);
  return { ds, svc };
}

describe('Tender work inside each company (rule TENDER-COMPANY-ONLY)', () => {
  it('is on, as Policy', () => {
    expect(RULES.tenderCompanyOnly.value).toEqual({ on: true });
    expect(RULES.tenderCompanyOnly.label).toBe('Policy');
  });

  it('switches the Marketing desk off without deleting it: no start, no Marketing access, no proposals', async () => {
    const { ds, svc } = fresh();
    const ceo = await svc.user('u-fauzan');
    await expect(svc.startMarketingDesk(ceo, TODAY, 'Marketing does all from today')).rejects.toThrow(/switched off/);
    const board = await svc.marketingBoard(ceo);
    expect(board.switchedOff).toBe(true);
    expect(board.canStart).toBe(false);
    expect(board.deskOn).toBe(false);
    const exec = ds.users.find((u) => u.marketingRole === 'executive' && ds.grants.some((g) => g.userId === u.id))!;
    const cid = ds.grants.find((g) => g.userId === exec.id)!.companyId;
    expect(can(exec, ds.grants, TODAY, 'tender.work', cid)).toBe(false);
    expect(can(exec, ds.grants, TODAY, 'commercial.view', cid)).toBe(false);
    await expect(svc.marketingBoard(exec)).rejects.toBeInstanceOf(AccessDenied);
    await expect(svc.commercial(exec, cid)).rejects.toBeInstanceOf(AccessDenied);
    await expect(
      svc.startProposal(exec, {
        companyId: cid,
        client: 'Client (mock)',
        title: 'Guarding offer',
        scope: 'Guards',
        contact: '',
        sendBy: addDays(TODAY, 5),
      }),
    ).rejects.toBeInstanceOf(AccessDenied);
  });

  it('keeps the Director Office giving and taking back information, while each company chooses to enter and to bid', async () => {
    const { ds, svc } = fresh();
    const doa = await svc.user('u-pwvsb-doa');
    const arsh = await svc.user('u-ae-arsh');
    const sasa = await svc.user('u-ae-sasa');
    // The Director Office shares what it found, but cannot put a company into it.
    await expect(svc.recordTenderOpportunity(doa, { ...base, companyIds: ['co-arsh'] })).rejects.toThrow(/Each company chooses/);
    const o = await svc.recordTenderOpportunity(doa, { ...base, companyIds: [] });
    expect((await svc.tenderOpportunities(doa)).canSetCompanies).toBe(false);
    await expect(svc.enterTenderOpportunity(doa, o.id, ['co-arsh'])).rejects.toThrow(/Each company chooses/);
    // Each company enters by itself; two group companies may both enter.
    await svc.enterTenderOpportunity(arsh, o.id, ['co-arsh']);
    await svc.enterTenderOpportunity(sasa, o.id, ['co-sasa']);
    expect(
      ds.tenders
        .filter((t) => t.ref === base.ref)
        .map((t) => t.companyId)
        .sort(),
    ).toEqual(['co-arsh', 'co-sasa']);
    // The Director Office still sees every entry and the board.
    expect((await svc.tenderOpportunities(doa)).rows.find((r) => r.id === o.id)!.entries).toHaveLength(2);
    const board = await svc.tenderBoard(doa);
    expect(board.canSetCompanies).toBe(false);
    expect(board.rows.some((r) => r.tender.ref === base.ref)).toBe(true);

    // It still checks the drafted checklist, but the company manager alone decides whether to bid.
    const t = ds.tenders.find((x) => x.companyId === 'co-arsh' && x.ref === base.ref)!;
    await svc.addTenderPapers(arsh, t.id, 'ARAHAN', [pdf('Arahan.pdf', ARAHAN)]);
    await svc.draftTenderChecklist(arsh, t.id);
    const reviewed = await svc.reviewTenderChecklist(doa, t.id, { note: 'Checked against the arahan' });
    expect(reviewed.checklistReview!.by).toBe(doa.name);
    await expect(svc.decideTender(doa, t.id, 'TERUSKAN', 'go')).rejects.toBeInstanceOf(AccessDenied);
    expect((await svc.decideTender(await svc.user('u-cm-arsh'), t.id, 'TERUSKAN', 'We bid')).decision!.choice).toBe('TERUSKAN');
    // No joint entries made by the Director Office.
    await expect(svc.createTenderGroup(doa, t.id, ['co-pwvsb'])).rejects.toThrow(/Each company chooses/);
  });

  it('keeps each company bid behind a wall from the Director Office when two group companies enter the same tender', async () => {
    const { ds, svc } = fresh();
    const doa = await svc.user('u-pwvsb-doa');
    const arsh = await svc.user('u-ae-arsh');
    const sasa = await svc.user('u-ae-sasa');
    const o = await svc.recordTenderOpportunity(doa, { ...base, ref: 'WALL-1', companyIds: [] });
    await svc.enterTenderOpportunity(arsh, o.id, ['co-arsh']);
    const cur = () => ds.tenders.find((x) => x.companyId === 'co-arsh' && x.ref === 'WALL-1')!;
    const t = cur();
    await svc.addTenderPapers(arsh, t.id, 'ARAHAN', [pdf('Arahan.pdf', ARAHAN)]);
    await svc.setTenderBidFiles(arsh, t.id, [{ part: 'HARGA', required: 'Jadual Harga.pdf' }]);
    await svc.uploadTenderBidFile(arsh, t.id, cur().bidFiles![0].id, [file('Jadual Harga.pdf')]);
    cur().estMonthly = 50_000;
    const seen = async (u: typeof doa) => (await svc.commercial(u, 'co-arsh')).tenders.find((r) => r.tender.id === t.id)!;
    // Only one company in it: the Director Office sees the bid as before.
    expect((await seen(doa)).bidWall).toBe(false);
    expect((await seen(doa)).bidFiles[0].doc).not.toBeNull();
    // A second group company enters: the first company's own files and price are hidden from the Director Office.
    await svc.enterTenderOpportunity(sasa, o.id, ['co-sasa']);
    const walled = await seen(doa);
    expect(walled.bidWall).toBe(true);
    expect(walled.bidFiles[0].doc).toBeNull();
    expect(walled.tender.estMonthly).toBeNull();
    // The buyer's papers and the progress stay visible.
    expect(walled.papers.some((p) => p.doc)).toBe(true);
    // The company itself and the group leaders still see everything.
    expect((await seen(await svc.user('u-cm-arsh'))).bidFiles[0].doc).not.toBeNull();
    const ceo = await seen(await svc.user('u-fauzan'));
    expect(ceo.bidWall).toBe(false);
    expect(ceo.tender.estMonthly).toBe(50_000);
  });

  it('runs the tender agent inside the company: AI check at the preparer, the company manager answers before signing', async () => {
    const { ds, svc } = fresh();
    for (const l of ds.licences.filter((x) => x.companyId === 'co-sasa')) l.expiresOn = addDays(TODAY, 400);
    const ae = await svc.user('u-ae-sasa');
    const cm = await svc.user('u-cm-sasa');
    const doa = await svc.user('u-pwvsb-doa');
    await svc.recordTenderOpportunity(ae, { ...base, ref: 'AIC-CO', companyId: 'co-sasa' });
    const id = ds.tenders.find((x) => x.ref === 'AIC-CO')!.id;
    const t = () => ds.tenders.find((x) => x.id === id)!;
    await svc.addTenderPapers(ae, id, 'ARAHAN', [pdf('Arahan.pdf', ARAHAN)]);
    await svc.draftTenderChecklist(ae, id);
    await svc.reviewTenderChecklist(doa, id, { note: 'Checklist matches the arahan' });
    const row = async () => (await svc.commercial(ae, 'co-sasa')).tenders.find((r) => r.tender.id === id)!;
    for (const s of (await row()).protocol.filter((s) => !s.done && !s.step.auto && s.step.before === 'preparing'))
      await svc.doTenderStep(s.step.managerOnly ? cm : ae, id, s.step.id, 'ok', s.step.needsDocument ? [file()] : []);
    await svc.decideTender(cm, id, 'TERUSKAN', 'We bid for this one');
    await svc.updateTender(ae, id, 'preparing');
    for (const s of (await row()).protocol.filter((s) => !s.done && !s.step.auto))
      await svc.doTenderStep(s.step.managerOnly ? cm : ae, id, s.step.id, 'ok', s.step.needsDocument ? [file()] : []);
    for (const c of (await row()).checklist.filter((c) => !c.done))
      await svc.doTenderStep(ae, id, c.item.id, 'ok', c.item.needsDocument ? [file()] : []);
    await svc.setTenderBidFiles(ae, id, [{ part: 'HARGA', required: 'Jadual Harga.pdf' }]);
    await svc.uploadTenderBidFile(ae, id, t().bidFiles![0].id, [file('Jadual Harga.pdf')]);

    const calls: TenderAiCheckInput[] = [];
    const ai = async (input: TenderAiCheckInput) => {
      calls.push(input);
      return {
        flags: [{ kind: 'MISSING', what: 'PPKKM membership certificate', quote: 'Sijil keahlian PPKKM yang sah', paper: 'Arahan.pdf' }],
      };
    };
    await svc.verifyTender(ae, id, true, 'All done by the guide', ai);
    expect(calls).toHaveLength(1);
    expect(t().aiCheck!.flags).toHaveLength(1);
    await expect(svc.verifyTender(cm, id, true, 'Approved, price checked', ai)).rejects.toThrow(/Answer every point/);
    // Only the company manager answers, never the preparer or anyone outside the company.
    await expect(svc.answerTenderAiFlag(ae, id, 'aif-1', 'FIXED', 'Added the certificate')).rejects.toBeInstanceOf(AccessDenied);
    await expect(svc.answerTenderAiFlag(doa, id, 'aif-1', 'FIXED', 'Added')).rejects.toBeInstanceOf(AccessDenied);
    await svc.answerTenderAiFlag(cm, id, 'aif-1', 'FIXED', 'Added the PPKKM certificate');
    const signed = await svc.verifyTender(cm, id, true, 'Approved, price checked', ai);
    expect(signed.verifications!.map((v) => v.level)).toEqual(['PREPARER', 'MANAGER']);
    expect(calls).toHaveLength(1);
  });
});
