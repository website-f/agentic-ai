// Tender filling and submission made shorter (Fauzan, 1 Dec 2026: "Perkemaskan flow untuk pengisian tender. And
// submission."; decision card "Build all 8"). Synthetic records only.
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  AccessDenied,
  MemoryStore,
  NotFound,
  PrimaService,
  addDays,
  generateDataset,
  primaTicks,
  TENDER_ANCHORS,
  tenderClosesAt,
  type Tender,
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
const ARAHAN = ['Petender hendaklah berdaftar dengan MOF kod bidang 220801.', 'Penyata bank tiga bulan terkini.'];
const base = {
  kind: 'TENDER' as const,
  ref: 'FL-0001',
  title: 'Guarding services, flow zone (mock)',
  buyer: 'Test Council (mock)',
  channel: 'GOVERNMENT' as const,
  source: 'Tender watcher',
  closesOn: addDays(TODAY, 20),
  guards: 8,
  note: '',
};

function fresh() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const clock = { now: NOW };
  const svc = new PrimaService(new MemoryStore(ds), () => clock.now);
  return { ds, svc, clock };
}

/** The Director Office shares a brief; returns the opportunity id. */
async function sharedBrief(svc: PrimaService, ref = base.ref) {
  const doa = await svc.user('u-pwvsb-doa');
  const o = await svc.recordTenderOpportunity(doa, { ...base, ref, companyIds: [] });
  await svc.addOpportunityPapers(doa, o.id, 'ARAHAN', [pdf('Arahan.pdf', ARAHAN)]);
  await svc.reviewOpportunityChecklist(doa, o.id, { remove: [], add: [], note: 'Checked against the arahan' });
  await svc.shareOpportunityBrief(doa, o.id, {});
  return o.id;
}

describe('Tender filling and submission, shorter (Fauzan, 1 Dec 2026)', () => {
  it('the company manager entering with a comment is the teruskan; an admin executive entry still waits for the manager', async () => {
    const { ds, svc } = fresh();
    const id = await sharedBrief(svc);
    await svc.enterTenderOpportunity(await svc.user('u-cm-sasa'), id, ['co-sasa'], 'Our area, guards ready');
    await svc.enterTenderOpportunity(await svc.user('u-ae-arsh'), id, ['co-arsh'], 'We can do it');
    const sasa = ds.tenders.find((t) => t.companyId === 'co-sasa' && t.ref === base.ref)!;
    const arsh = ds.tenders.find((t) => t.companyId === 'co-arsh' && t.ref === base.ref)!;
    expect(sasa.decision).toMatchObject({ choice: 'TERUSKAN', reason: 'Our area, guards ready' });
    expect(arsh.decision ?? null).toBeNull();
    // The brief tender's next step is the real one, not "upload the arahan".
    const row = (await svc.commercial(await svc.user('u-cm-arsh'), 'co-arsh')).tenders.find((r) => r.tender.id === arsh.id)!;
    expect(row.stage).not.toMatch(/Upload papers/);
    expect(row.next).toMatchObject({ who: 'MANAGER', anchor: 'tender-decision' });
    const home = await svc.home(await svc.user('u-cm-arsh'), 'co-arsh');
    const line = home.todo.find((i) => i.go?.tenderId === arsh.id && /^Decide/.test(i.title));
    expect(line?.go).toMatchObject({ view: 'commercial', anchor: 'tender-decision' });
  });

  it('runs a brief tender from entry to the slip with Prima ticks, tick several, the paper library and the closing time', async () => {
    const { ds, svc, clock } = fresh();
    const id = await sharedBrief(svc);
    const cm = await svc.user('u-cm-sasa');
    const ae = await svc.user('u-ae-sasa');
    await svc.enterTenderOpportunity(cm, id, ['co-sasa'], 'Teruskan, within our area');
    const t = () => ds.tenders.find((x) => x.companyId === 'co-sasa' && x.ref === base.ref)!;
    const row = async () => (await svc.commercial(cm, 'co-sasa')).tenders.find((r) => r.tender.id === t().id)!;

    // 02.01: the brief was made from the arahan, so Prima ticks it; staff cannot tick it again.
    let r = await row();
    expect(r.protocol.find((s) => s.step.id === 'g02_01')!.done).toMatchObject({ prima: true, by: 'Prima' });
    expect(r.next).toMatchObject({ who: 'PREPARER', anchor: 'tender-guide' });
    expect(r.next.what).toMatch(/^Section 02: 8 items left/);
    await expect(svc.doTenderStep(ae, t().id, 'g02_01', '')).rejects.toThrow(/Prima already ticks/);
    // Prima's tick is never stored.
    expect((t().protocolDone ?? []).some((d) => d.stepId === 'g02_01')).toBe(false);

    // Tick several: the rules of one tick still apply to each item.
    await expect(svc.doTenderSteps(ae, t().id, ['g05_06'], '')).rejects.toThrow(/the app ticks this itself/);
    await expect(svc.doTenderSteps(ae, t().id, ['g04_09'], '')).rejects.toThrow(/only the company manager/);
    await expect(svc.doTenderSteps(ae, t().id, ['g02_01'], '')).rejects.toThrow(/Prima already ticks/);
    await expect(svc.doTenderSteps(ae, t().id, [], '')).rejects.toThrow(/Choose the items/);
    await expect(svc.doTenderSteps(await svc.user('u-ae-arsh'), t().id, ['g02_02'], '')).rejects.toBeInstanceOf(AccessDenied);
    const s02 = r.protocol.filter((s) => s.step.before === 'preparing' && !s.done && !s.step.auto).map((s) => s.step.id);
    expect(await svc.doTenderSteps(ae, t().id, s02, 'Checked SSM, MOF, KDN')).toEqual({ id: t().id, ok: true, ticked: 8 });
    await expect(svc.doTenderSteps(ae, t().id, ['g02_02'], '')).rejects.toThrow(/already done/);
    r = await row();
    expect(r.next).toMatchObject({ what: 'Start preparing', anchor: 'tender-next' });
    await svc.updateTender(ae, t().id, 'preparing');

    // Fill the rest, leaving the price approval and the items Prima proves.
    r = await row();
    const rest = [
      ...r.protocol
        .filter((s) => !s.done && !s.step.auto && !s.step.managerOnly && !['g05_01', 'g05_04'].includes(s.step.id))
        .map((s) => s.step.id),
      ...r.checklist.filter((c) => !c.done).map((c) => c.item.id),
    ];
    await svc.doTenderSteps(ae, t().id, rest, '');
    r = await row();
    // 05.01: every checklist item done, so Prima ticks it. 05.04 waits for the files.
    expect(r.protocol.find((s) => s.step.id === 'g05_01')!.done?.prima).toBe(true);
    expect(r.protocol.find((s) => s.step.id === 'g05_04')!.done).toBeNull();
    expect(r.next).toMatchObject({ what: 'Bid files: 1 left', who: 'PREPARER', anchor: 'tender-files' });

    await svc.setTenderBidFiles(ae, t().id, [{ part: 'HARGA', required: 'Jadual Harga.pdf' }]);
    await svc.uploadTenderBidFile(ae, t().id, t().bidFiles![0].id, [pdf('Jadual Harga.pdf', ['Harga'])]);
    r = await row();
    expect(r.protocol.find((s) => s.step.id === 'g05_04')!.done).toMatchObject({ prima: true });
    expect(r.next).toMatchObject({ who: 'MANAGER', anchor: 'tender-guide' });
    expect(r.next.what).toMatch(/Approve the final price \(04\.09\)/);
    expect(
      (await svc.home(cm, 'co-sasa')).todo.some(
        (i) => i.go?.tenderId === t().id && i.go.anchor === 'tender-guide' && /Approve the final price/.test(i.title),
      ),
    ).toBe(true);

    // The paper library: current copies of this company's papers only.
    await svc.addCompanyPaper(ae, 'co-sasa', { kind: 'SSM_PROFILE', issuedOn: addDays(TODAY, -10) }, [
      pdf('SSM old.pdf', ['SSM search 1']),
    ]);
    const oldId = (await svc.companyPapers(ae, 'co-sasa')).papers.find((p) => p.kind === 'SSM_PROFILE')!.id;
    await svc.addCompanyPaper(ae, 'co-sasa', { kind: 'SSM_PROFILE', issuedOn: addDays(TODAY, -1) }, [pdf('SSM new.pdf', ['SSM search 2'])]);
    const lib = await svc.companyPapers(ae, 'co-sasa');
    const cur = lib.papers.find((p) => p.kind === 'SSM_PROFILE' && !p.replacedBy)!;
    await expect(svc.doTenderStep(cm, t().id, 'g04_09', 'Approved', [], { paperIds: [oldId] })).rejects.toThrow(/replaced by a newer copy/);
    await expect(svc.doTenderStep(cm, t().id, 'g04_09', 'Approved', [], { paperIds: ['pap-not-ours'] })).rejects.toBeInstanceOf(NotFound);
    await svc.doTenderStep(cm, t().id, 'g04_09', 'Price approved', [], { paperIds: [cur.id] });
    expect(t().protocolDone!.find((d) => d.stepId === 'g04_09')!.proofIds).toEqual(cur.docIds);

    // Signatures, then the slip.
    expect((await row()).next).toMatchObject({ what: 'Sign as the preparer', who: 'PREPARER', anchor: 'tender-sign' });
    await svc.verifyTender(ae, t().id, true, '');
    expect((await row()).next).toMatchObject({ what: 'Sign the bid', who: 'MANAGER' });
    await svc.verifyTender(cm, t().id, true, 'All verified');
    expect((await row()).next).toMatchObject({ who: 'PREPARER', anchor: 'tender-slip' });

    const slip = [pdf('Slip.pdf', ['Resit'])];
    const closes = tenderClosesAt(t());
    expect(closes).toBe(`${base.closesOn}T12:00:00+08:00`);
    await expect(svc.submitTender(ae, t().id, '', slip, { lodgedAt: `${TODAY}T10:00` })).rejects.toThrow(/receipt or transaction number/);
    await expect(svc.submitTender(ae, t().id, '', slip, { receipt: 'EP-1', lodgedAt: `${TODAY}T23:59` })).rejects.toThrow(/future/);
    // The day after closing: a bid lodged after 12 noon is late; one lodged at 11:40 is recorded.
    clock.now = `${addDays(base.closesOn, 1)}T01:00:00.000Z`;
    await expect(svc.submitTender(ae, t().id, '', slip, { receipt: 'EP-1' })).rejects.toThrow(/closed at 12:00/);
    await expect(svc.submitTender(ae, t().id, '', slip, { receipt: 'EP-1', lodgedAt: `${base.closesOn}T12:05` })).rejects.toThrow(/late/);
    await svc.submitTender(ae, t().id, 'Lodged in ePerolehan', slip, { receipt: 'EP-20261213-001', lodgedAt: `${base.closesOn}T11:40` });
    expect(t().status).toBe('submitted');
    expect(t().submission).toMatchObject({ receipt: 'EP-20261213-001', lodgedAt: `${base.closesOn}T11:40:00+08:00` });
  });

  it('uses the closing time on the tender record and ticks 02.07 only when every mandatory slip is on file', () => {
    const t = {
      id: 't1',
      companyId: 'co-x',
      ref: 'R',
      title: 'T',
      buyer: 'B',
      channel: 'GOVERNMENT',
      source: '',
      owner: '',
      closesOn: '2026-12-10',
      guards: 0,
      sites: 0,
      status: 'preparing',
      estMonthly: null,
      record: {
        closesAt: '15:30',
        briefing: { on: '2026-12-01', mandatory: true, place: 'Hall', outcome: '' },
        siteVisit: { on: '2026-12-02', mandatory: false, place: 'Site', outcome: '' },
      },
      attendance: [],
    } as unknown as Tender;
    expect(tenderClosesAt(t)).toBe('2026-12-10T15:30:00+08:00');
    expect(primaTicks(t, '2026-12-03').has('g02_07')).toBe(false);
    const withSlip = { ...t, attendance: [{ kind: 'BRIEFING', attendee: 'A', result: { attended: true } }] } as unknown as Tender;
    expect(primaTicks(withSlip, '2026-12-03').get('g02_07')).toMatch(/attendance slip on file for the briefing/);
    // No arahan and no brief: Prima does not claim 02.01.
    expect(primaTicks(t, '2026-12-03').has('g02_01')).toBe(false);
  });

  it('every part a next step or Home line opens at is marked on the tender screen', () => {
    const dir = resolve(__dirname, '../../../apps/web/src/views');
    const text = readdirSync(dir)
      .filter((f) => /^(Commercial|TenderFlow|TenderProtocol)\.tsx$/.test(f))
      .map((f) => readFileSync(resolve(dir, f), 'utf8'))
      .join('\n');
    expect(TENDER_ANCHORS.filter((a) => !text.includes(`data-anchor="${a}"`))).toEqual([]);
  });
});
