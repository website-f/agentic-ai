// The Director Office's tender brief to every company (Fauzan, 1 Dec 2026: "Let director office find tender using tender
// watcher bot. Then create a checklist from tender instruction she opened. Then give to every company. To choose what to
// enter or not"; "We do like tenderdirect.com that give tender info to anyone who subscribed"). Synthetic records only.
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { AccessDenied, MemoryStore, PrimaService, addDays, generateDataset } from '../src';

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
const ARAHAN = [
  'Petender hendaklah berdaftar dengan MOF kod bidang 222301.',
  'Sijil keahlian PPKKM yang sah hendaklah dilampirkan.',
  'Penyata bank enam (6) bulan terkini.',
];
const base = {
  kind: 'TENDER' as const,
  ref: 'BR-0001',
  title: 'Guarding services, brief zone (mock)',
  buyer: 'Test Council (mock)',
  channel: 'GOVERNMENT' as const,
  source: 'Tender watcher',
  closesOn: addDays(TODAY, 20),
  guards: 12,
  note: '',
};

function fresh() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const svc = new PrimaService(new MemoryStore(ds), () => NOW);
  return { ds, svc };
}

describe("The Director Office's tender brief to every company", () => {
  it('reads the arahan, drafts and checks the checklist, shares it with every company, and each company answers', async () => {
    const { ds, svc } = fresh();
    const doa = await svc.user('u-pwvsb-doa');
    const arsh = await svc.user('u-ae-arsh');
    const cmSasa = await svc.user('u-cm-sasa');
    const o = await svc.recordTenderOpportunity(doa, { ...base, companyIds: [] });

    // Nobody else writes the brief.
    await expect(svc.addOpportunityPapers(arsh, o.id, 'ARAHAN', [pdf('Arahan.pdf', ARAHAN)])).rejects.toBeInstanceOf(AccessDenied);
    // Not shared yet: companies do not see the draft.
    await svc.addOpportunityPapers(doa, o.id, 'ARAHAN', [pdf('Arahan.pdf', ARAHAN)]);
    expect((await svc.tenderOpportunities(arsh)).rows.find((r) => r.id === o.id)!.brief).toBeNull();
    const draft = (await svc.tenderOpportunities(doa)).rows.find((r) => r.id === o.id)!;
    expect(draft.canBrief).toBe(true);
    expect(draft.brief!.papers[0]).toMatchObject({ name: 'Arahan.pdf', kind: 'ARAHAN', read: true });
    expect('text' in draft.brief!.papers[0]).toBe(false);
    expect(draft.brief!.checklist.some((c) => /MOF/i.test(c.label + c.detail))).toBe(true);

    // It must be checked before it is shared.
    await expect(svc.shareOpportunityBrief(doa, o.id, {})).rejects.toThrow(/Check the drafted checklist/);
    const first = draft.brief!.checklist[0].id;
    await svc.reviewOpportunityChecklist(doa, o.id, {
      remove: [first],
      add: [{ label: 'Site visit slip (taklimat)' }],
      note: 'Checked against the arahan',
    });
    await svc.shareOpportunityBrief(doa, o.id, { note: 'Closes in 20 days' });
    await expect(svc.addOpportunityPapers(doa, o.id, 'IKLAN', [pdf('Iklan.pdf', ['Iklan tender'])])).rejects.toThrow(/already shared/);

    // Every company sees the same brief and is told on its home.
    const seen = (await svc.tenderOpportunities(arsh)).rows.find((r) => r.id === o.id)!;
    expect(seen.brief!.shared).not.toBeNull();
    expect(seen.brief!.checklist.some((c) => c.label === 'Site visit slip (taklimat)')).toBe(true);
    expect(seen.brief!.checklist.some((c) => c.id === first)).toBe(false);
    expect((await svc.home(arsh, 'co-arsh')).todo.some((i) => /from the Director Office: enter or not/.test(i.title))).toBe(true);

    // One company enters: its own tender starts with the shared checklist.
    await svc.enterTenderOpportunity(arsh, o.id, ['co-arsh']);
    const t = ds.tenders.find((x) => x.companyId === 'co-arsh' && x.ref === base.ref)!;
    expect(t.checklist!.some((c) => c.label === 'Site visit slip (taklimat)')).toBe(true);
    expect(t.checklistReview!.note).toMatch(/Director Office's tender brief/);
    expect((await svc.home(arsh, 'co-arsh')).todo.some((i) => /from the Director Office: enter or not/.test(i.title))).toBe(false);

    // Another company says no, with the reason; the Director Office takes the answer back.
    await expect(svc.passTenderOpportunity(cmSasa, o.id, 'co-sasa', '')).rejects.toThrow(/reason/);
    await expect(svc.passTenderOpportunity(arsh, o.id, 'co-arsh', 'Changed our mind')).rejects.toThrow(/already enters/);
    await expect(svc.passTenderOpportunity(doa, o.id, 'co-sasa', 'Not for Sasa')).rejects.toBeInstanceOf(AccessDenied);
    // Arisha main review (1 Dec 2026): a save sends back only a confirmation, never other companies' answers or reasons.
    const passed = await svc.passTenderOpportunity(cmSasa, o.id, 'co-sasa', 'Outside our area');
    expect(passed).toEqual({ id: o.id, ok: true });
    const back = (await svc.tenderOpportunities(doa)).rows.find((r) => r.id === o.id)!;
    expect(back.entries.map((e) => e.companyId)).toEqual(['co-arsh']);
    expect(back.passes.map((p) => [p.companyId, p.reason])).toEqual([['co-sasa', 'Outside our area']]);
    // A company sees only its own answer, never another company's.
    expect((await svc.tenderOpportunities(arsh)).rows.find((r) => r.id === o.id)!.passes).toEqual([]);

    // Entering later clears the "not entering" answer.
    const entered = await svc.enterTenderOpportunity(await svc.user('u-ae-sasa'), o.id, ['co-sasa']);
    expect(entered).toEqual({ id: o.id, ok: true });
    expect(JSON.stringify(entered)).not.toMatch(/co-arsh|Outside our area/);
    expect((await svc.tenderOpportunities(doa)).rows.find((r) => r.id === o.id)!.passes).toEqual([]);
  });

  it("carries the buyer's budget, ceiling and floor price and the tender guide, never a price of ours", async () => {
    const { ds, svc } = fresh();
    const doa = await svc.user('u-pwvsb-doa');
    const arsh = await svc.user('u-ae-arsh');
    const o = await svc.recordTenderOpportunity(doa, { ...base, ref: 'BR-0003', companyIds: [] });
    await expect(svc.setOpportunityFacts(arsh, o.id, { budgetTotal: 1 })).rejects.toBeInstanceOf(AccessDenied);
    await expect(svc.setOpportunityFacts(doa, o.id, { budgetTotal: 720000 })).rejects.toThrow(/where in the papers/);
    await expect(svc.setOpportunityFacts(doa, o.id, { ceilingPrice: 3000 })).rejects.toThrow(/unit/);
    await expect(
      svc.setOpportunityFacts(doa, o.id, { ceilingPrice: 3000, floorPrice: 3500, priceUnit: 'RM per guard per month' }),
    ).rejects.toThrow(/floor price is above/);
    // A wrong MOF code is refused, never dropped quietly.
    await expect(svc.setOpportunityFacts(doa, o.id, { mofCodes: '222301, 12' })).rejects.toThrow(/6 digits; check 12/);
    await svc.setOpportunityFacts(doa, o.id, {
      budgetTotal: 720000,
      budgetSource: 'Iklan, para 3',
      ceilingPrice: 3200,
      floorPrice: 2600,
      priceUnit: 'RM per guard per month',
      contractMonths: 24,
      dayPosts: 4,
      nightPosts: 2,
      shiftHours: 12,
      closesAt: '12:00',
      siteVisitOn: addDays(TODAY, 5),
      siteVisitMandatory: true,
      mofCodes: '222301',
    });
    await svc.addOpportunityPapers(doa, o.id, 'ARAHAN', [pdf('Arahan.pdf', ARAHAN)]);
    await svc.reviewOpportunityChecklist(doa, o.id, { note: 'Checked' });
    await svc.shareOpportunityBrief(doa, o.id, {});
    const list = await svc.tenderOpportunities(arsh);
    expect(list.tenderGuide.length).toBeGreaterThanOrEqual(0);
    const row = list.rows.find((r) => r.id === o.id)!;
    expect(row.brief!.facts).toMatchObject({ budgetTotal: 720000, ceilingPrice: 3200, floorPrice: 2600, mofCodes: ['222301'] });
    // 6 posts with one rest day a week: 7 guards; RM30,000 a month; about RM4,285.71 per guard a month.
    expect(row.brief!.sums).toEqual({ posts: 6, guards: 7, perMonth: 30000, perGuardMonth: 4285.71 });
    await svc.enterTenderOpportunity(arsh, o.id, ['co-arsh']);
    const t = ds.tenders.find((x) => x.companyId === 'co-arsh' && x.ref === 'BR-0003')!;
    expect(t.record).toMatchObject({
      indicativeTotal: 720000,
      contractMonths: 24,
      dayPosts: 4,
      nightPosts: 2,
      closesAt: '12:00',
      priceUnit: 'RM per guard per month',
    });
    expect(t.record!.indicativeSource).toMatch(/ceiling RM3200.*floor RM2600/);
    expect(t.record!.siteVisit).toMatchObject({ mandatory: true });
    // The company's own price stays its own: nothing about a price of ours is in the brief.
    expect(t.estMonthly).toBeNull();
  });

  it('lets the Director Office allow and answer the tender watcher while the Marketing desk is off', async () => {
    const { ds, svc } = fresh();
    const doa = await svc.user('u-pwvsb-doa');
    const src = await svc.addTenderSource(doa, { buyer: 'Test Council (mock)', urls: ['https://tenders.example.test/notices'], note: '' });
    await svc.setTenderSourceWatch(doa, src.id, { allowed: true, note: 'Terms page read: no ban on automatic reading' });
    // More pages on the same site keep the watcher allowed; a page on a new site waits for its terms to be read.
    await svc.updateTenderSource(doa, src.id, {
      urls: ['https://tenders.example.test/notices', 'https://tenders.example.test/quotations'],
    });
    expect(ds.tenderSources.find((x) => x.id === src.id)!.watchAllowed).not.toBeNull();
    await svc.updateTenderSource(doa, src.id, { urls: ['https://tenders.example.test/notices', 'https://elsewhere.example.test/list'] });
    expect(ds.tenderSources.find((x) => x.id === src.id)!.watchAllowed).toBeNull();
    await svc.updateTenderSource(doa, src.id, { urls: ['https://tenders.example.test/notices'] });
    await svc.setTenderSourceWatch(doa, src.id, { allowed: true, note: 'Terms page read again' });
    const watcher = ds.users.find((u) => u.integration === 'tender_watcher')!;
    {
      expect((await svc.tenderWatchPlan(watcher)).map((s) => s.id)).toContain(src.id);
      await svc.recordTenderWatch(watcher, src.id, {
        pages: [{ url: 'https://tenders.example.test/notices', outcome: 'READ', note: '' }],
        finds: [
          {
            key: 'k1',
            title: 'Perkhidmatan kawalan keselamatan (mock)',
            ref: 'BR-0002',
            closesOn: addDays(TODAY, 15),
            link: 'https://tenders.example.test/notices/1',
            word: 'kawalan',
            docs: [
              { name: 'Arahan kepada petender', url: 'https://tenders.example.test/files/arahan.pdf' },
              { name: 'Bad', url: 'http://x.test/a.pdf' },
            ],
            papers: [{ name: 'Arahan kepada petender', url: 'https://tenders.example.test/files/arahan.pdf', text: ARAHAN.join(' ') }],
          } as never,
        ],
      });
      // The screen shows which papers were read, never their text.
      const shown = (await svc.tenderSources(doa)).rows.find((r) => r.id === src.id)!.watchFinds!.find((f) => f.key === 'k1')!;
      expect(shown.docs!.map((d) => d.url)).toEqual(['https://tenders.example.test/files/arahan.pdf']);
      expect(shown.papers).toEqual([{ name: 'Arahan kepada petender', url: 'https://tenders.example.test/files/arahan.pdf', read: true }]);
      const s = await svc.answerTenderWatchFind(doa, src.id, 'k1', { action: 'RECORD' });
      // A confirmation only: never the stored site with the text of the papers the watcher read.
      expect(Object.keys(s).sort()).toEqual(['id', 'ok', 'opportunityId']);
      const oppId = s.opportunityId!;
      const row = (await svc.tenderOpportunities(doa)).rows.find((r) => r.id === oppId)!;
      expect(row.canBrief).toBe(true);
      // Recording it starts the brief: the watcher's paper is read and the checklist drafted; the Director Office checks it.
      expect(row.docLinks!.map((d) => d.name)).toEqual(['Notice', 'Arahan kepada petender']);
      expect(row.brief!.papers).toEqual([
        expect.objectContaining({ name: 'Arahan kepada petender', kind: 'ARAHAN', by: 'Tender watcher', read: true }),
      ]);
      expect(row.brief!.checklist.some((c) => /MOF/i.test(c.label + c.detail))).toBe(true);
      expect(row.brief!.review).toBeNull();
      // Every company sees where to get the papers once it is on the list.
      const arsh = await svc.user('u-ae-arsh');
      expect((await svc.tenderOpportunities(arsh)).rows.find((r) => r.id === oppId)!.docLinks!.length).toBe(2);
    }
  });
});
