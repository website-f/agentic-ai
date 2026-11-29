// Office P150e: a salary sheet read on the server for the Agentic Office's AI (contrib-read.ts), the same reading the
// Contribution files screen does on the device. Synthetic people and numbers only. The fixture the office's own tests
// use as Prima's answer (test/fixtures/contrib-read-office.json) is checked here against Prima's own counting, so the
// office never carries figures Prima would not give (UPDATE_FIXTURE=1 writes it again).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AccessDenied,
  GROUP_EMPLOYER_ID,
  MemoryStore,
  PrimaService,
  contribPreview,
  contribRow,
  eisShare,
  epfShare,
  generateDataset,
  myt,
  parseCsv,
  pcbEstimate,
  readContribSheet,
  socsoShare,
} from '../src';

const TODAY = '2026-11-24';
const NOW = myt(TODAY, '10:00');
const fresh = () => {
  const ds = generateDataset({ today: TODAY, now: NOW });
  return { ds, svc: new PrimaService(new MemoryStore(ds), () => NOW) };
};

// Malay headings, a title with the company and month, a remarks column nobody reads, a totals line.
export const CSV_MS = [
  'PWVSB (CENTRAL STAFF) - SYNTHETIC',
  'GAJI BULAN NOVEMBER 2026',
  'BIL,NAMA,NO. K/P,WARGANEGARA,GAJI POKOK,ELAUN,KERJA LEBIH MASA,ELAUN PERJALANAN,KWSP (PEKERJA),PERKESO (PEKERJA),PCB,CATATAN',
  '1,ALI BIN ABU,900101-01-5555,MALAYSIA,3000.00,200.00,150.00,100.00,352.00,15.75,40.00,',
  '2,SITI BINTI AHMAD,650305-10-5432,MALAYSIA,2500.00,0,0,0,0,0,0,',
  '3,RAJ KUMAR A/L MUTHU,A1234567,NEPAL,1800.00,0,300.00,0,36.00,0,0,',
  '4,TAN MEI LING,,MALAYSIA,7000.00,500.00,0,0,825.00,29.75,300.00,baru',
  'JUMLAH,,,,14300.00,700.00,450.00,100.00,1213.00,45.50,340.00,',
].join('\r\n');

// English headings, no title: the month and the employer must come from elsewhere.
const CSV_EN = [
  'No,Employee Name,IC No,Basic Salary,Allowance,Overtime,EPF Employee,SOCSO Employee,PCB,Net Pay',
  '1,AMINAH BINTI YUSOF,880202-14-5678,4200.00,300.00,0,495.00,22.25,0,3982.75',
  '2,LEE CHONG WEI,950505-07-1235,2800.00,0,120.00,308.00,14.25,0,2597.75',
].join('\r\n');

const FIXTURE = join(__dirname, 'fixtures', 'contrib-read-office.json');

describe('reading a salary sheet on the server (office P150e)', () => {
  it('gives each Malay and English heading its meaning and lists the headings left out', () => {
    const ms = readContribSheet([parseCsv(CSV_MS)], { fileName: 'gaji.csv', employers: [{ id: 'co-a', name: 'PWVSB (central staff)' }, { id: 'co-b', name: 'Lain Security Sdn Bhd' }] });
    expect(ms.columns.map((c) => c.key)).toEqual(['bil', 'name', 'id', 'nationality', 'basic', 'allowance', 'ot', 'travel', 'epfEe', 'socsoEe', 'pcb', null]);
    expect(ms.unmatched).toEqual(['CATATAN']);
    expect(ms).toMatchObject({ period: '2026-11', periodFrom: 'sheet', companyId: 'co-a', companyFrom: 'sheet', lines: 5 });
    expect(ms.people.map((p) => [p.id, p.nationality, p.socsoWage, p.epfWage])).toEqual([
      ['900101015555', 'MY', 3350, 3200],
      ['650305105432', 'MY', 2500, 2500],
      ['A1234567', 'FOREIGN', 2100, 1800],
      ['', 'MY', 7500, 7500],
    ]);
    // PCB is worked on every earning but travel allowance; the file's own PCB is kept beside it.
    expect(ms.taxable).toEqual([3350, 2500, 2100, 7500]);
    expect(ms.pcbFile).toEqual([40, 0, 0, 300]);

    const en = readContribSheet([parseCsv(CSV_EN)], { fileName: 'payroll.csv', employers: [{ id: 'co-a', name: 'A' }, { id: 'co-b', name: 'B' }] });
    expect(en.columns.map((c) => c.key)).toEqual(['bil', 'name', 'id', 'basic', 'allowance', 'ot', 'epfEe', 'socsoEe', 'pcb', 'net']);
    expect(en).toMatchObject({ period: null, periodFrom: null, companyId: null, companyFrom: null });
    // The month from the file name, the only employer the person makes files for.
    expect(readContribSheet([parseCsv(CSV_EN)], { fileName: 'Payroll Oct 2026.csv', employers: [{ id: 'co-a', name: 'A' }] })).toMatchObject({ period: '2026-10', periodFrom: 'file name', companyId: 'co-a', companyFrom: 'only employer' });
  });

  it('takes the person’s own column meanings, and refuses a sheet with no people', () => {
    const csv = 'NAMA,NO. K/P,GAJI POKOK,ELAUN KHAS TAMBAHAN 9\r\nALI BIN ABU,900101-01-5555,3000,250';
    const plain = readContribSheet([parseCsv(csv)], { fileName: 'x.csv', employers: [] });
    expect(plain.people[0].epfWage).toBe(3250); // "ELAUN" is an allowance already
    const set = readContribSheet([parseCsv(csv)], { fileName: 'x.csv', employers: [], overrides: { 'elaun khas tambahan 9': 'travel' } });
    expect(set.people[0].epfWage).toBe(3000);
    expect(set.unmatched).toEqual([]);
    expect(() => readContribSheet([parseCsv(csv)], { fileName: 'x.csv', employers: [], overrides: { NOPE: 'basic' } })).toThrow(/No column/);
    expect(() => readContribSheet([parseCsv('A,B\r\n1,2')], { fileName: 'x.csv', employers: [] })).toThrow(/No name or IC column/);
  });

  it('counts every share with Prima’s own engine, and the PCB with the staff pay estimate', () => {
    const ms = readContribSheet([parseCsv(CSV_MS)], { fileName: 'gaji.csv', employers: [] });
    const pv = contribPreview(ms, '2026-11');
    pv.rows.forEach((r, i) => {
      const p = ms.people[i];
      const age = p.age ?? 30;
      const nat = p.nationality === 'MY' ? 'MY' : 'NP';
      expect(r).toMatchObject(contribRow(p, '2026-11'));
      expect(r.epfEe).toBe(epfShare(p.epfWage, age, nat).ee);
      expect(r.socsoEr).toBe(socsoShare(p.socsoWage, age).er);
      expect(r.eisEe).toBe(eisShare(p.socsoWage, age, nat).ee);
      expect(r.pcb).toBe(pcbEstimate(ms.taxable[i], r.epfEe, r.socsoEe + r.eisEe, '2026-11'));
    });
    expect(pv.totals).toMatchObject({ people: 4, problems: 1, age60: 1, foreign: 1, noId: 1, pcbFile: 340 });
    expect(pv.rows[3].problems).toContain('No IC or SOCSO number');
    expect(pv.rows[1]).toMatchObject({ category: 2, socsoEe: 0, eisEe: 0, epfEe: 0 });
  });

  it('is only for the people who make contribution files, and keeps nothing', async () => {
    const { svc, ds } = fresh();
    const [hr, guard] = await Promise.all(['u-pwvsb-hr', 'u-guard-sasa-1'].map((id) => svc.user(id)));
    const input = { grids: [parseCsv(CSV_MS)], fileName: 'gaji.csv', companyId: GROUP_EMPLOYER_ID };
    await expect(svc.contributionFileRead(guard, input)).rejects.toBeInstanceOf(AccessDenied);
    await expect(svc.contributionFileRead(hr, { ...input, companyId: 'nope' })).rejects.toThrow(/Employer/);
    await expect(svc.contributionFileRead(hr, { ...input, period: '2026-13' })).rejects.toThrow(/YYYY-MM/);
    await expect(svc.contributionFileRead(hr, { ...input, grids: [[['x']]] })).rejects.toThrow(/No list/);
    const before = JSON.stringify(ds.finStatus);
    const audits = ds.audit.length;
    const read = await svc.contributionFileRead(hr, input);
    expect(read.preview?.totals.people).toBe(4);
    expect(read.employers.some((e) => e.companyId === GROUP_EMPLOYER_ID)).toBe(true);
    expect(JSON.stringify(ds.finStatus)).toBe(before);
    expect(ds.audit.length).toBe(audits);
  });

  it('gives the same figures the kept record gives, and the office fixture is Prima’s own answer', async () => {
    const { svc } = fresh();
    const hr = await svc.user('u-pwvsb-hr');
    const read = await svc.contributionFileRead(hr, { grids: [parseCsv(CSV_MS)], fileName: 'gaji.csv', companyId: GROUP_EMPLOYER_ID });
    const saved = await svc.saveContributionFile(hr, { companyId: GROUP_EMPLOYER_ID, period: read.period, fileName: 'AI draft: gaji.csv', employerCode: 'E12345678901', mycoid: '', rows: read.people });
    for (const [i, r] of saved.rows!.entries()) {
      const p = read.preview!.rows[i];
      for (const k of ['epfEe', 'epfEr', 'socsoEe', 'socsoEr', 'eisEe', 'eisEr', 'skbbk'] as const) expect(r[k]).toBe(p[k]);
    }
    expect(saved.totals).toEqual(Object.fromEntries(Object.keys(saved.totals).map((k) => [k, (read.preview!.totals as unknown as Record<string, number>)[k]])));
    const got = { csv: CSV_MS, fileName: 'gaji.csv', read, saved: { ...saved, id: 'cf-fixture' } };
    const text = JSON.stringify(got, null, 1) + '\n';
    if (process.env.UPDATE_FIXTURE) writeFileSync(FIXTURE, text);
    expect(JSON.parse(readFileSync(FIXTURE, 'utf8'))).toEqual(JSON.parse(text));
  });
});
