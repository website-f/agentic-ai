// The document desk (Fauzan, 29 Nov 2026: "Who sort and put all document uploaded in the right place. Read the
// document and determine what supposedly data from document sit in"; decision card "Build all four parts").
// Synthetic people, companies and papers only.
import { describe, expect, it } from 'vitest';
import { MemoryArchiveBytes, MemoryStore, PrimaService, archiveMatchAbout, archiveProposals, generateDataset, myt } from '../src';

const NOW = myt('2026-11-29', '10:00');
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
const PDF = (s: string) => new TextEncoder().encode(`%PDF-1.4 ${s}`);

function setup() {
  const ds = generateDataset({ today: '2026-11-29', now: NOW });
  const svc = new PrimaService(new MemoryStore(ds), () => NOW);
  svc.archiveBytes = new MemoryArchiveBytes();
  return { ds, svc, as: (id: string) => svc.user(id) };
}
async function add(svc: PrimaService, user: Awaited<ReturnType<PrimaService['user']>>, fileName: string, words: string, folder = 'staff') {
  const data = PDF(`${fileName} ${words}`);
  const s = await svc.archive.start(user, { fileName, size: data.length, folder, words });
  await svc.archive.part(user, s.id, 0, b64(data));
  return (await svc.archive.finish(user, s.id, { checked: true })).file;
}

describe('document desk: Prima files each paper itself', () => {
  it('tags a paper with a staff number and IC to the person and their company, with no questions', async () => {
    const { svc, as, ds } = setup();
    const p = ds.people.find((x) => x.id === 'pr-sasa-0001')!;
    const cm = await as('u-cm-sasa');
    const f = await add(svc, cm, 'offer letter.pdf', `SURAT TAWARAN\nNama: ${p.name}\nNo. Pekerja: ${p.staffNo}\nNo. KP: 010808-10-1234`);
    expect(f.about?.map((a) => [a.kind, a.id, a.confirmed])).toEqual([
      ['person', p.id, true],
      ['company', 'co-sasa', true],
    ]);
    expect(f.toSort).toBe(false);
    // The person's file and the company's file show it.
    expect((await svc.archive.list(cm, { about: `person:${p.id}` })).total).toBe(1);
    expect((await svc.archive.list(cm, { about: 'company:co-sasa' })).total).toBe(1);
  });

  it('a name alone is only a suggestion: the paper waits in the unit To sort list until someone confirms', async () => {
    const { svc, as, ds } = setup();
    const p = ds.people.find((x) => x.id === 'pr-sasa-0001')!;
    const ae = await as('u-ae-sasa');
    const f = await add(svc, ae, 'note.pdf', `Memo about ${p.name} attendance`, 'letters');
    expect(f.about?.find((a) => a.kind === 'person')).toMatchObject({ id: p.id, confirmed: false });
    expect(f.toSort).toBe(true);
    expect((await svc.archive.list(ae, { about: `person:${p.id}` })).total).toBe(0);
    // Every scan of the unit is seen by its people, whoever uploaded it; the Company Manager is told on Home.
    const cm = await as('u-cm-sasa');
    const queue = await svc.archive.list(cm, { status: 'to_sort' });
    expect(queue.files.map((x) => x.id)).toContain(f.id);
    expect(queue.toSort).toBe(1);
    expect((await svc.archive.homeItems(cm)).some((h) => /could not file surely/.test(h.title))).toBe(true);
    // Another company's office sees nothing of it.
    const other = await as('u-cm-arsh');
    expect((await svc.archive.list(other, { status: 'to_sort' })).total).toBe(0);
    await expect(svc.archive.setAbout(other, f.id, { about: [] })).rejects.toThrow(/not found/i);
    // Tags only point at the unit's own records.
    const arshPerson = ds.people.find((x) => x.companyId === 'co-arsh')!;
    await expect(svc.archive.setAbout(cm, f.id, { about: [{ kind: 'person', id: arshPerson.id }] })).rejects.toThrow(/No person/);
    const sorted = await svc.archive.setAbout(cm, f.id, { about: [{ kind: 'person', id: p.id }] });
    expect(sorted).toMatchObject({ toSort: false });
    expect(sorted.about?.[0]).toMatchObject({ confirmed: true, by: 'prima' });
    expect((await svc.archive.list(cm, { about: `person:${p.id}` })).total).toBe(1);
    expect(ds.audit.some((a) => a.action === 'archive.about' && a.entityId === f.id)).toBe(true);
  });

  it('a paper with no folder waits to be sorted; choosing the folder files it', async () => {
    const { svc, as } = setup();
    const cm = await as('u-cm-sasa');
    const f = await add(svc, cm, 'IMG_0001.pdf', 'nothing readable', 'other');
    expect(f.toSort).toBe(true);
    const moved = (await svc.archive.setDetails(cm, f.id, { folder: 'letters' })) as { toSort?: boolean };
    expect(moved.toSort).toBe(false);
  });

  it('a central department other than HR never matches the group staff', async () => {
    const { svc, as, ds } = setup();
    const p = ds.people.find((x) => x.id === 'pr-sasa-0001')!;
    const it = ds.users.find((u) => u.department === 'it' && u.role === 'pwvsb_officer')!;
    const f = await add(svc, await as(it.id), 'list.pdf', `${p.name} ${p.staffNo}`, 'operations');
    expect((f.about ?? []).some((a) => a.kind === 'person')).toBe(false);
    expect((await svc.archive.aboutSearch(await as(it.id), p.name.split(' ')[0])).some((h) => h.kind === 'person')).toBe(false);
  });

  it('reads a licence paper into the licence record, only as values for its form', async () => {
    const { svc, as, ds } = setup();
    const lic = ds.licences.find((l) => l.id === 'lic-co-sasa-kdn_licence')!;
    const cm = await as('u-cm-sasa');
    const f = await add(
      svc,
      cm,
      'lesen kdn.pdf',
      `LESEN AGENSI PERSENDIRIAN\nNo. Lesen: ${lic.reference}\nTarikh tamat: 26/01/2028`,
      'licences',
    );
    expect(f.about?.find((a) => a.kind === 'licence')).toMatchObject({ id: lic.id, confirmed: true });
    const props = await svc.archive.proposals(cm, f.id);
    expect(props[0]).toMatchObject({ kind: 'licence', id: lic.id, values: { expiresOn: '2028-01-26' } });
    // Nothing was saved into the record.
    expect(ds.licences.find((l) => l.id === lic.id)!.expiresOn).toBe(lic.expiresOn);
  });

  it('matches vehicles and policies on their numbers', () => {
    const about = archiveMatchAbout('roadtax.pdf', 'CUKAI JALAN WXY1234 tamat 01/03/2027', {
      people: [],
      companies: [{ id: 'c1', name: 'Syarikat Contoh Sdn Bhd' }],
      sites: [],
      vehicles: [{ id: 'v1', companyId: 'c1', plate: 'WXY 1234' }],
      policies: [],
      licences: [],
    });
    expect(about.map((a) => [a.kind, a.confirmed])).toEqual([
      ['vehicle', true],
      ['company', true],
    ]);
    const props = archiveProposals({ folder: 'assets', title: 'roadtax', words: 'CUKAI JALAN WXY1234 tarikh tamat 01/03/2027', about });
    expect(props[0]).toMatchObject({ kind: 'vehicle', id: 'v1', values: { roadTax: '2027-03-01' } });
  });
});
