import { describe, expect, it } from 'vitest';
import { GROUP_EMPLOYER_ID, MemoryStore, PrimaService, generateDataset, myt, type SqlConnectorTask } from '../src';
type FinStatusT = import('../src').FinStatus;

// The office connector for SQL Account (Fauzan, 29 Nov 2026: "Can we tunnel to on premise server that host the sql?").
// The connector on the office PC asks Prima for work and answers; Prima never calls the office. Synthetic data only.
const TODAY = '2026-10-31';
const NOW = myt(TODAY, '10:00');
const T1 = GROUP_EMPLOYER_ID;
const BOOK = 'BOOK-PWVSB-TEST';
const COPY = 'SYN-COPY-BOOK';
const PAYEE = 'payee-pwvsb-001';
const NAME = 'SYARIKAT BEKALAN PEJABAT';
const sign = (byId = 'u-x') => ({ by: byId, byId, at: '2026-10-01T02:00:00.000Z', comment: 'synthetic' });

const fresh = () => {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const store = new MemoryStore(ds);
  let now = NOW;
  const svc = new PrimaService(store, () => now);
  const F = () => ds.finStatus.find((x) => x.companyId === T1)!;
  const job = (id: string) => ds.sqlPostings.find((j) => j.sourceId === id)!;
  return { ds, svc, F, job, at: (day: string, time = '10:00') => (now = myt(day, time)) };
};
const who = (svc: PrimaService, ...ids: string[]) => Promise.all(ids.map((id) => svc.user(id)));
const setUp = (f: FinStatusT) => {
  f.sqlDiscovery = {
    companyFile: BOOK,
    copyBook: COPY,
    deployment: 'on_premises',
    version: '5.2025.1038.875',
    modules: { restApi: 'yes', asset: 'unknown', project: 'unknown', consolidation: 'unknown', bankFeed: 'unknown' },
    partnerDoc: 'synthetic-partner-letter.pdf',
    recorded: sign('u-fin-t1-de1'),
    confirmed: sign('u-fd'),
  };
  f.coaMaps = [
    {
      version: 1,
      from: '2026-01',
      accounts: [],
      na: [],
      banks: f.banks.map((b, i) => ({ bankId: b.id, code: `310-00${i}` })),
      projects: [],
      note: '',
      proposed: sign('u-fin-t1-de1'),
      approved: sign('u-fd'),
      returned: null,
    },
  ];
};
let seq = 0;
async function release(svc: PrimaService, F: () => FinStatusT, amount: number) {
  const [de, de2, dep, fd] = await who(svc, 'u-fin-t1-de1', 'u-fin-t1-de2', 'u-fin-t1-dep', 'u-fd');
  seq += 1;
  const p = await svc.finance.createPayment(de, T1, {
    payeeId: PAYEE,
    purpose: `Synthetic connector ${seq}`,
    amount,
    dueOn: '2026-09-20',
    bankId: F().banks[0].id,
    sqlRef: `PI-CON-${seq}`,
    evidence: ['i.pdf'],
    invoiceNo: `CON-${seq}`,
  });
  await svc.finance.paymentStep(dep, T1, p.id, 'review', { comment: 'ok' });
  await svc.finance.paymentStep(fd, T1, p.id, 'approve', { comment: 'Synthetic supplies approved.' });
  F()
    .payments!.find((x) => x.id === p.id)!
    .steps.find((x) => x.step === 'approved')!.at = myt('2026-09-18', '09:00');
  await svc.finance.paymentStep(de2, T1, p.id, 'release', {
    bankRef: `M2U-C${seq}`,
    releasedOn: '2026-09-18',
    accountLast4: '1000',
    accountName: NAME,
  });
  return p.id;
}
/** Posting on, through the office connector only (no adapter in the API). */
async function switchOn(svc: PrimaService, F: () => FinStatusT) {
  const [de, dep, fd] = await who(svc, 'u-fin-t1-de1', 'u-fin-t1-dep', 'u-fd');
  setUp(F());
  svc.sqlPostingEnabled = true;
  svc.sqlConnector = true;
  await svc.financeSqlPosting.setSwitch(fd, T1, {
    on: true,
    docTypes: { GL_PV: true },
    reason: 'Parallel month on the copy book (synthetic).',
  });
  await svc.financeSqlPosting.codeAction(de, T1, 'payeeCode', { payeeId: PAYEE, code: '400-S001' });
  await svc.financeSqlPosting.codeAction(dep, T1, 'payeeCodeCheck', { payeeId: PAYEE, comment: 'Matches the SQL supplier list' });
}
const posts = (t: SqlConnectorTask[]) => t.filter((x) => x.kind === 'post');

describe('SQL Account office connector', () => {
  it('hands out nothing while posting is off or the connector is not set up', async () => {
    const { svc } = fresh();
    expect((await svc.financeSqlPosting.connectorNext()).off).toMatch(/switched off/);
    svc.sqlPostingEnabled = true;
    expect((await svc.financeSqlPosting.connectorNext()).off).toMatch(/not (set up|switched on)/);
    await expect(svc.financeSqlPosting.connectorReport({ jobId: 'x', kind: 'post', ok: true, docNo: 'PV-1' })).rejects.toThrow(
      /not switched on/,
    );
  });

  it('hands a ready payment voucher out once, then records the document number the connector reports', async () => {
    const { svc, F, job } = fresh();
    await switchOn(svc, F);
    const id = await release(svc, F, 250);
    const first = await svc.financeSqlPosting.connectorNext();
    const t = posts(first.tasks).find((x) => x.jobId === job(id).id)!;
    expect(t).toMatchObject({ kind: 'post', docType: 'GL_PV', book: COPY });
    expect(job(id).status).toBe('sending');
    // Asked again straight away: the same job is not handed out a second time.
    expect((await svc.financeSqlPosting.connectorNext()).tasks.some((x) => x.jobId === t.jobId)).toBe(false);
    expect(
      await svc.financeSqlPosting.connectorReport({ jobId: t.jobId, kind: 'post', ok: true, docNo: 'PV-00012', docKey: '991' }),
    ).toEqual({ result: 'posted' });
    expect(job(id)).toMatchObject({ status: 'posted', sqlDocNo: 'PV-00012' });
    expect(F().payments!.find((p) => p.id === id)!.sqlPost?.docNo).toBe('PV-00012');
    await expect(svc.financeSqlPosting.connectorReport({ jobId: t.jobId, kind: 'post', ok: true, docNo: 'PV-00013' })).rejects.toThrow(
      /not waiting/,
    );
  });

  it('never posts an unanswered or unconfirmed job again: after 10 minutes it is looked up by our reference', async () => {
    const { svc, F, job, at } = fresh();
    await switchOn(svc, F);
    const id = await release(svc, F, 310);
    const t = posts((await svc.financeSqlPosting.connectorNext()).tasks).find((x) => x.jobId === job(id).id)!;
    // The connector said it timed out after sending.
    expect(
      await svc.financeSqlPosting.connectorReport({ jobId: t.jobId, kind: 'post', ok: false, error: 'timeout', message: 'No answer' }),
    ).toEqual({ result: 'unknown' });
    expect(job(id).status).toBe('outcome_unknown');
    at(TODAY, '10:11');
    const next = (await svc.financeSqlPosting.connectorNext()).tasks.filter((x) => x.jobId === t.jobId);
    expect(next).toEqual([{ kind: 'find', jobId: t.jobId, book: COPY, docType: 'GL_PV', ourRef: t.ourRef }]);
    await svc.financeSqlPosting.connectorReport({
      jobId: t.jobId,
      kind: 'find',
      docs: [{ docNo: 'PV-00020', docKey: '20', amount: 310, date: job(id).payload.date, ourRef: t.ourRef, book: COPY }],
      count: 1,
    });
    expect(job(id)).toMatchObject({ status: 'posted', sqlDocNo: 'PV-00020' });

    // A second job the connector never answers comes back as a look-up, never as a second post.
    const id2 = await release(svc, F, 45);
    const t2 = posts((await svc.financeSqlPosting.connectorNext()).tasks).find((x) => x.jobId === job(id2).id)!;
    expect(t2).toBeTruthy();
    at(TODAY, '10:30');
    const again = (await svc.financeSqlPosting.connectorNext()).tasks.filter((x) => x.jobId === t2.jobId);
    expect(again.map((x) => x.kind)).toEqual(['find']);
    await svc.financeSqlPosting.connectorReport({ jobId: t2.jobId, kind: 'find', docs: [], count: 0 });
    expect(job(id2).status).toBe('manual_review');
  });

  it('marks a looked-up job posted only for exactly one document with its reference in its book (Fauzan, 29 Nov 2026)', async () => {
    const { svc, F, job, at } = fresh();
    await switchOn(svc, F);
    const unknownJob = async (amount: number, time: string) => {
      const id = await release(svc, F, amount);
      const t = posts((await svc.financeSqlPosting.connectorNext()).tasks).find((x) => x.jobId === job(id).id)!;
      await svc.financeSqlPosting.connectorReport({ jobId: t.jobId, kind: 'post', ok: false, error: 'timeout', message: 'No answer' });
      at(TODAY, time);
      const f = (await svc.financeSqlPosting.connectorNext()).tasks.find((x) => x.jobId === t.jobId)!;
      expect(f.kind).toBe('find');
      return { id, t };
    };
    const doc = (docNo: string, ourRef: string | null, book = COPY) => ({
      docNo,
      docKey: docNo,
      amount: 1,
      date: '2026-11-30',
      ourRef,
      book,
    });

    // Someone else's document (another reference, or none): not ours, Finance reviews, nothing is sent again.
    const a = await unknownJob(21, '10:20');
    await svc.financeSqlPosting.connectorReport({
      jobId: a.t.jobId,
      kind: 'find',
      docs: [doc('PV-1', 'OTHER-REF'), doc('PV-2', null)],
      count: 2,
    });
    expect(job(a.id).status).toBe('manual_review');
    expect(job(a.id).sqlDocNo ?? null).toBeNull();

    // An older connector sending one document without our reference: also not posted.
    const b = await unknownJob(22, '10:40');
    await svc.financeSqlPosting.connectorReport({
      jobId: b.t.jobId,
      kind: 'find',
      doc: { docNo: 'PV-3', docKey: '3', amount: 22, date: '2026-11-30' },
    });
    expect(job(b.id).status).toBe('manual_review');

    // Two documents carry our reference: Finance picks, nothing is posted again.
    const c = await unknownJob(23, '11:00');
    await svc.financeSqlPosting.connectorReport({
      jobId: c.t.jobId,
      kind: 'find',
      docs: [doc('PV-5', c.t.ourRef), doc('PV-6', c.t.ourRef)],
      count: 2,
    });
    expect(job(c.id).status).toBe('manual_review');
    expect(job(c.id).reasons.join(' ')).toMatch(/2 documents in SQL Account carry our reference .* \(PV-5, PV-6\)/);

    // Our reference but in another company's book: not ours.
    const d = await unknownJob(24, '11:20');
    await svc.financeSqlPosting.connectorReport({
      jobId: d.t.jobId,
      kind: 'find',
      docs: [doc('PV-8', d.t.ourRef, 'OTHER-BOOK')],
      count: 1,
    });
    expect(job(d.id).status).toBe('manual_review');

    // Exactly one, with our reference, in our book: posted with that number.
    const e = await unknownJob(25, '11:40');
    await svc.financeSqlPosting.connectorReport({ jobId: e.t.jobId, kind: 'find', docs: [doc('PV-9', e.t.ourRef)], count: 1 });
    expect(job(e.id)).toMatchObject({ status: 'posted', sqlDocNo: 'PV-9' });
  });

  it('a refused post keeps the reason; a network error is tried again later', async () => {
    const { svc, F, job, at } = fresh();
    await switchOn(svc, F);
    const a = await release(svc, F, 12);
    const b = await release(svc, F, 13);
    const tasks = posts((await svc.financeSqlPosting.connectorNext()).tasks);
    const ta = tasks.find((x) => x.jobId === job(a).id)!;
    const tb = tasks.find((x) => x.jobId === job(b).id)!;
    await svc.financeSqlPosting.connectorReport({
      jobId: ta.jobId,
      kind: 'post',
      ok: false,
      error: 'rejected',
      message: 'Supplier code not found',
    });
    expect(job(a)).toMatchObject({ status: 'rejected', reasons: ['Supplier code not found'] });
    await svc.financeSqlPosting.connectorReport({
      jobId: tb.jobId,
      kind: 'post',
      ok: false,
      error: 'network',
      message: 'SQL API Service not running',
    });
    expect(job(b).status).toBe('retryable_error');
    expect((await svc.financeSqlPosting.connectorNext()).tasks.some((x) => x.jobId === tb.jobId)).toBe(false);
    at(TODAY, '10:20');
    expect(posts((await svc.financeSqlPosting.connectorNext()).tasks).some((x) => x.jobId === tb.jobId)).toBe(true);
  });

  it('reads posted documents back the next day for the daily check, and lists a difference', async () => {
    const { svc, F, job, ds, at } = fresh();
    await switchOn(svc, F);
    const a = await release(svc, F, 500);
    const b = await release(svc, F, 600);
    for (const t of posts((await svc.financeSqlPosting.connectorNext()).tasks))
      await svc.financeSqlPosting.connectorReport({ jobId: t.jobId, kind: 'post', ok: true, docNo: `PV-${t.jobId.slice(-4)}` });
    at('2026-11-02', '06:30');
    const reads = (await svc.financeSqlPosting.connectorNext()).tasks.filter((x) => x.kind === 'fetch');
    expect(reads.map((x) => x.jobId).sort()).toEqual([job(a).id, job(b).id].sort());
    const ja = job(a);
    await svc.financeSqlPosting.connectorReport({
      jobId: ja.id,
      kind: 'fetch',
      doc: {
        docNo: ja.sqlDocNo,
        book: COPY,
        amount: 500,
        date: ja.payload.date,
        codes: [ja.payload.docType === 'GL_PV' ? ja.payload.payeeCode : '', ja.payload.bankCode],
      },
    });
    expect(job(a).status).toBe('checked_ok');
    const jb = job(b);
    await svc.financeSqlPosting.connectorReport({
      jobId: jb.id,
      kind: 'fetch',
      doc: { docNo: jb.sqlDocNo, book: COPY, amount: 650, date: jb.payload.date, codes: [] },
    });
    expect(job(b).status).toBe('check_failed');
    expect(ds.sqlPostingExceptions.some((e) => e.jobId === jb.id && e.kind === 'differs')).toBe(true);
    // Read once a day only.
    expect((await svc.financeSqlPosting.connectorNext()).tasks.some((x) => x.kind === 'fetch')).toBe(false);
  });
});
