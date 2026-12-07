// Keep periods for papers (Fauzan, 29 Nov 2026, gap round "Build all for"; rule ARCHIVE-KEEP). Synthetic papers only.
import { describe, expect, it } from 'vitest';
import { MemoryArchiveBytes, MemoryStore, PrimaService, archiveKeepEnds, generateDataset, myt } from '../src';

const NOW = myt('2026-11-29', '10:00');
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');

function setup() {
  const ds = generateDataset({ today: '2026-11-29', now: NOW });
  const store = new MemoryStore(ds);
  const svc = new PrimaService(store, () => NOW);
  svc.archiveBytes = new MemoryArchiveBytes();
  return { ds, svc, store, as: (id: string) => svc.user(id) };
}
async function add(svc: PrimaService, user: Awaited<ReturnType<PrimaService['user']>>, fileName: string, folder: string, docDate: string) {
  const data = new TextEncoder().encode(`%PDF-1.4 ${fileName}`);
  const s = await svc.archive.start(user, { fileName, size: data.length, folder, docDate, title: fileName });
  await svc.archive.part(user, s.id, 0, b64(data));
  return (await svc.archive.finish(user, s.id, { checked: true, docDate })).file;
}

describe('keep periods for papers', () => {
  it('counts the period from the date on the paper, and company papers have no end', () => {
    const years = {
      finance: 7,
      clients: 7,
      tenders: 7,
      licences: 7,
      staff: 7,
      pay: 7,
      company: null,
      insurance: 7,
      assets: 7,
      operations: 7,
      letters: 7,
      other: 7,
    };
    expect(archiveKeepEnds({ folder: 'finance', docDate: '2018-03-01', at: '2026-11-29T00:00:00Z', keepUntil: null }, years)).toBe(
      '2025-03-01',
    );
    expect(archiveKeepEnds({ folder: 'company', docDate: '2001-01-01', at: '2026-11-29T00:00:00Z', keepUntil: null }, years)).toBe(null);
    expect(archiveKeepEnds({ folder: 'finance', docDate: '2016-02-29', at: '2026-11-29T00:00:00Z', keepUntil: null }, years)).toBe(
      '2023-02-28',
    );
  });

  it('lists a paper past its period for its unit, who keeps it longer with a reason or takes it out for good', async () => {
    const { svc, as } = setup();
    const cm = await as('u-cm-sasa');
    const old = await add(svc, cm, 'old invoice.pdf', 'finance', '2015-06-01');
    await add(svc, cm, 'new invoice.pdf', 'finance', '2025-06-01');
    await add(svc, cm, 'old board minutes.pdf', 'company', '2001-06-01');
    const list = await svc.archive.list(cm, { status: 'past_keep' });
    expect(list.pastKeep).toBe(1);
    expect(list.files.map((f) => f.id)).toEqual([old.id]);
    expect((await svc.archive.homeItems(cm)).some((h) => /past their keep period/.test(h.title))).toBe(true);

    await expect(svc.archive.keepLonger(cm, old.id, { until: '2027-12-31', reason: '' })).rejects.toThrow(/why/);
    await expect(svc.archive.keepLonger(cm, old.id, { until: '2020-01-01', reason: 'Client dispute open' })).rejects.toThrow(/after today/);
    await svc.archive.keepLonger(cm, old.id, { until: '2027-12-31', reason: 'Client dispute still open (synthetic)' });
    expect((await svc.archive.list(cm, { status: 'past_keep' })).pastKeep).toBe(0);

    // Another unit cannot touch it; a paper inside its period cannot be taken out.
    const fresh = (await svc.archive.list(cm, { q: 'new invoice' })).files[0];
    await expect(svc.archive.takeOutPastKeep(cm, fresh.id, 'No longer needed')).rejects.toThrow(/inside its keep period/);
    await expect(svc.archive.takeOutPastKeep(await as('u-cm-inas'), old.id, 'No longer needed')).rejects.toThrow();
  });

  it('a paper taken out is set aside for good and never opened again', async () => {
    const { svc, as, ds } = setup();
    const cm = await as('u-cm-sasa');
    const old = await add(svc, cm, 'old receipt.pdf', 'finance', '2010-01-15');
    await svc.archive.takeOutPastKeep(cm, old.id, 'Past seven years, no dispute (synthetic)');
    const row = ds.archiveFiles.find((f) => f.id === old.id)!;
    expect(row.status).toBe('set_aside');
    expect(row.disposed?.reason).toMatch(/seven years/);
    await expect(svc.archive.open(cm, old.id)).rejects.toThrow(/taken out after its keep period/);
    expect(ds.audit.some((a) => a.action === 'archive.disposed' && a.entityId === old.id)).toBe(true);
  });

  it('only the PDPA officer or the Chief of Staff changes a folder period, with a reason', async () => {
    const { svc, as, ds } = setup();
    const cm = await as('u-cm-sasa');
    const old = await add(svc, cm, 'old letter.pdf', 'letters', '2022-01-10');
    expect((await svc.archive.list(cm, { status: 'past_keep' })).pastKeep).toBe(0);
    await expect(svc.setArchiveKeep(cm, { folder: 'letters', years: 2 }, 'Letters are short-lived')).rejects.toThrow();
    const pdpa = await as('u-pdpa');
    await expect(svc.setArchiveKeep(pdpa, { folder: 'letters', years: 0 }, 'Too short')).rejects.toThrow(/whole years/);
    await expect(svc.setArchiveKeep(pdpa, { folder: 'letters', years: 2 }, '')).rejects.toThrow(/reason/);
    await svc.setArchiveKeep(pdpa, { folder: 'letters', years: 2 }, 'Letters kept two years (synthetic)');
    const board = await svc.archiveKeepBoard(cm);
    expect(board.years.letters).toBe(2);
    expect(board.canSet).toBe(false);
    expect((await svc.archive.list(cm, { status: 'past_keep' })).files.map((f) => f.id)).toEqual([old.id]);
    expect(ds.audit.some((a) => a.action === 'archive.keep_period')).toBe(true);
  });
});
