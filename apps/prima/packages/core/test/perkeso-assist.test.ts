// PERKESO ASSIST combined SOCSO + EIS + LINDUNG text file (Fauzan, 29 Nov 2026: "Yes make that also"). Synthetic only.
import { describe, expect, it } from 'vitest';
import {
  AccessDenied,
  GROUP_EMPLOYER_ID,
  KWSP_HEADING,
  MemoryStore,
  PrimaService,
  assistLayout,
  assistLine,
  bytesToBase64,
  generateDataset,
  hlbBankCode,
  hlbPayrollXlsx,
  hlbRow,
  kwspRow,
  maybankBankName,
  maybankCsv,
  maybankCsvParts,
  maybankRow,
  myt,
} from '../src';

const base = {
  employerCode: 'E1234567890X',
  ssmNo: '201901000001',
  id: '900101-14-5555',
  name: 'Synthetic Person',
  period: '2026-10',
  wage: 3250.5,
  socsoEr: 56.15,
  socsoEe: 16.25,
  eisEr: 6.4,
  eisEe: 6.4,
  lindungEe: 24.38,
};

describe('PERKESO ASSIST line (Versi 2.0 layout)', () => {
  it('writes 278 characters with every field at its PERKESO position', () => {
    const line = assistLine(base);
    expect(line).toHaveLength(278);
    const at = (field: string) => {
      const f = assistLayout().find((x) => x.field === field)!;
      return line.slice(f.start - 1, f.start - 1 + f.length);
    };
    expect(assistLayout().find((x) => x.field === 'SKBBK employee')).toMatchObject({ start: 239, length: 6 });
    expect(at('Employer Code')).toBe('E1234567890X');
    expect(at('Identification Number')).toBe('900101145555');
    expect(at('Employee Name').trimEnd()).toBe('SYNTHETIC PERSON');
    expect(at('Month Contribution')).toBe('102026');
    expect(at('Employee Salary')).toBe('00000000325050');
    expect(at('SOCSO employer')).toBe('005615');
    expect(at('EIS employee')).toBe('000640');
    expect(at('SKBBK employee')).toBe('002438');
    expect(line.slice(244)).toBe(' '.repeat(34));
  });

  it('refuses what PERKESO would reject', () => {
    expect(() => assistLine({ ...base, employerCode: 'E1234567890XYZ' })).toThrow(/Employer code/);
    expect(() => assistLine({ ...base, id: '' })).toThrow(/IC/);
    expect(() => assistLine({ ...base, socsoEr: 100000 })).toThrow(/too large/);
    expect(() => assistLine({ ...base, period: '10/2026' })).toThrow(/YYYY-MM/);
  });
});

describe('Staff payroll ASSIST file', () => {
  it('HR takes it with the full IC; Finance cannot; a missing employer code is named', async () => {
    const today = '2026-10-26';
    const ds = generateDataset({ today, now: myt(today, '09:00') });
    let t = Date.parse(myt(today, '09:00'));
    const store = new MemoryStore(ds);
    const svc = new PrimaService(store, () => new Date((t += 1000)).toISOString());
    const hr = await svc.user('u-pwvsb-hr');
    const run = 'sp-pwvsb-2026-10';
    await svc.staffPayStep(await svc.user('u-cos'), run, 'approve', { note: 'Checked' });
    await svc.staffPayStep(await svc.user('u-coo'), run, 'coo_approve', { note: 'Approved' });
    await expect(svc.staffPayExport(await svc.user('u-fin-t1-lead'), run, 'assist')).rejects.toBeInstanceOf(AccessDenied);
    await expect(svc.staffPayExport(hr, run, 'assist')).rejects.toThrow(/employer code/);
    await svc.setEmployerNos(await svc.user('u-fd'), GROUP_EMPLOYER_ID, {
      epf: 'EPF 12345678',
      socso: 'E1234567890X',
      lhdnE: 'E 9876543210',
      hrd: null,
    });
    const lines = (await store.get('staffPayRuns', run))!.lines;
    // Synthetic full IC and SOCSO numbers, so every line can be written.
    lines.forEach((l, i) => {
      ds.staffIds.push({ id: l.personId, personId: l.personId, companyId: GROUP_EMPLOYER_ID, idFull: `900101-14-${String(1000 + i)}` });
      const p = ds.people.find((x) => x.id === l.personId)!;
      if (p.nationality !== 'MY') p.socsoNo = `SSFW${String(10000000 + i)}`;
    });
    const f = await svc.staffPayExport(hr, run, 'assist');
    expect(f.filename).toMatch(/perkeso-assist\.txt$/);
    const rows = f.body.split('\r\n').filter(Boolean);
    expect(rows).toHaveLength(lines.length);
    for (const r of rows) expect(r).toHaveLength(278);
    const my = lines.findIndex((l) => l.nationality === 'MY');
    expect(rows[my].slice(32, 44)).toBe(`90010114${1000 + my}`);
  });
});

describe('KWSP i-Akaun e-Caruman CSV (KWSP Easy Guide, June 2020)', () => {
  it('writes the six columns with the IC as ######-##-####, wages to 2 places and shares in whole ringgit', () => {
    expect(
      kwspRow({ memberNo: '1111111', id: '850927026107', name: 'Synthetic, Person', wage: 10000, employer: 1200, employee: 1100 }),
    ).toBe('1111111,850927-02-6107,SYNTHETIC PERSON,10000.00,1200,1100');
    expect(KWSP_HEADING.join(',')).toBe('Member No,IC No,Name,Wages,EM Share,EMP Share');
    expect(() => kwspRow({ memberNo: '', id: '850927026107', name: 'X', wage: 1, employer: 1, employee: 1 })).toThrow(/member number/);
    expect(() => kwspRow({ memberNo: '1', id: '850927026107', name: 'X', wage: 1, employer: 1.5, employee: 1 })).toThrow(/whole ringgit/);
  });

  it('HR takes it from an approved staff payroll; Finance cannot', async () => {
    const today = '2026-10-26';
    const ds = generateDataset({ today, now: myt(today, '09:00') });
    let t = Date.parse(myt(today, '09:00'));
    const store = new MemoryStore(ds);
    const svc = new PrimaService(store, () => new Date((t += 1000)).toISOString());
    const run = 'sp-pwvsb-2026-10';
    await svc.staffPayStep(await svc.user('u-cos'), run, 'approve', { note: 'Checked' });
    await svc.staffPayStep(await svc.user('u-coo'), run, 'coo_approve', { note: 'Approved' });
    await expect(svc.staffPayExport(await svc.user('u-fin-t1-lead'), run, 'iakaun')).rejects.toBeInstanceOf(AccessDenied);
    const lines = (await store.get('staffPayRuns', run))!.lines;
    lines.forEach((l, i) => {
      ds.staffIds.push({ id: l.personId, personId: l.personId, companyId: GROUP_EMPLOYER_ID, idFull: `900101-14-${String(1000 + i)}` });
      const p = ds.people.find((x) => x.id === l.personId)!;
      p.epfNo = String(20000000 + i);
    });
    const f = await svc.staffPayExport(await svc.user('u-pwvsb-hr'), run, 'iakaun');
    const rows = f.body.split('\r\n').filter(Boolean);
    expect(rows[0]).toBe('Member No,IC No,Name,Wages,EM Share,EMP Share');
    expect(rows.length - 1).toBe(lines.filter((l) => l.epfEe || l.epfEr).length);
    expect(rows[1]).toMatch(/^\d+,900101-14-\d{4},[A-Z .'@/]+,\d+\.\d{2},\d+,\d+$/);
    expect(f.note).toMatch(/contribution month 2026-11/);
  });
});

describe('Hong Leong ConnectPro payroll sheet (FF01 template)', () => {
  it('maps banks to HLB codes, FT for Hong Leong, IBG with a 20-character name otherwise', () => {
    expect(hlbBankCode('Maybank')).toBe('MBBB');
    expect(hlbBankCode('Public Bank')).toBe('PBBB');
    expect(hlbBankCode('CIMB Bank')).toBe('CIMB');
    expect(
      hlbRow({
        bankName: 'Hong Leong Bank',
        account: '123-4567-8901',
        name: 'Synthetic Person',
        amount: 2500.5,
        reference: 'SALARY 2026-10',
        details: 'PWV001',
      }).slice(0, 8),
    ).toEqual(['FT', 'HLBB', '12345678901', 'Synthetic Person', 'MYR', 2500.5, 'SALARY 2026-10', 'PWV001']);
    const ibg = hlbRow({
      bankName: 'Maybank',
      account: '512345678901',
      name: 'Synthetic Person With A Long Name',
      amount: 10,
      reference: 'SALARY 2026-10',
      details: '',
    });
    expect(ibg[0]).toBe('IBG');
    expect(String(ibg[3]).length).toBeLessThanOrEqual(20);
    expect(ibg[8]).toBe('N');
    expect(ibg).toHaveLength(15);
    expect(() => hlbRow({ bankName: 'Hong Leong Bank', account: '1234', name: 'X', amount: 1, reference: 'R', details: '' })).toThrow(
      /11 digits/,
    );
    expect(() =>
      hlbRow({ bankName: 'Unknown Credit Union', account: '123456', name: 'X', amount: 1, reference: 'R', details: '' }),
    ).toThrow(/no IBG code/);
  });

  it('writes an .xlsx whose Data sheet keeps account numbers as text', () => {
    const bytes = hlbPayrollXlsx([
      hlbRow({ bankName: 'Maybank', account: '512345678901234', name: 'Synthetic', amount: 10, reference: 'SALARY', details: '' }),
    ]);
    const text = new TextDecoder().decode(bytes);
    expect(text.slice(0, 2)).toBe('PK');
    expect(text).toContain('<sheet name="Data"');
    expect(text).toContain('<t xml:space="preserve">512345678901234</t>');
    expect(text).toContain('*Payment Mode');
    expect(bytesToBase64(new Uint8Array([77, 97, 110]))).toBe('TWFu');
    expect(bytesToBase64(new Uint8Array([77, 97]))).toBe('TWE=');
  });
});

describe('Staff payroll Hong Leong sheet', () => {
  it('Finance takes it; HR cannot; a missing full account is named', async () => {
    const today = '2026-10-26';
    const ds = generateDataset({ today, now: myt(today, '09:00') });
    let t = Date.parse(myt(today, '09:00'));
    const store = new MemoryStore(ds);
    const svc = new PrimaService(store, () => new Date((t += 1000)).toISOString());
    const run = 'sp-pwvsb-2026-10';
    await svc.staffPayStep(await svc.user('u-cos'), run, 'approve', { note: 'Checked' });
    await svc.staffPayStep(await svc.user('u-coo'), run, 'coo_approve', { note: 'Approved' });
    const fin = await svc.user('u-fin-t1-lead');
    await expect(svc.staffPayExport(await svc.user('u-pwvsb-hr'), run, 'hlb')).rejects.toBeInstanceOf(AccessDenied);
    const lines = (await store.get('staffPayRuns', run))!.lines;
    ds.staffAccounts.length = 0;
    await expect(svc.staffPayExport(fin, run, 'hlb')).rejects.toThrow(/Hong Leong file needs: .*full account/);
    // Synthetic full accounts that match the masked last four digits on each payslip.
    for (const l of lines) {
      if (!l.bank) continue;
      const last4 = l.bank.accountMasked.slice(-4);
      const len = /hong\s*leong/i.test(l.bank.bank) ? 11 : 12;
      ds.staffAccounts.push({
        id: l.personId,
        personId: l.personId,
        companyId: GROUP_EMPLOYER_ID,
        accountFull: `${'1'.repeat(len - 4)}${last4}`,
        pending: null,
      });
    }
    const f = await svc.staffPayExport(fin, run, 'hlb');
    expect(f.encoding).toBe('base64');
    expect(f.filename).toMatch(/hongleong-payroll\.xlsx$/);
    expect(f.body.slice(0, 4)).toBe('UEsD'); // "PK.." zip header
  });
});

describe('Maybank M2U Biz bulk payment CSV (guide layout)', () => {
  it('writes the employer block, the 8 detail columns and refuses what the bank refuses', () => {
    expect(maybankBankName('Maybank')).toBe('MALAYAN BANKING BERHAD');
    expect(maybankBankName('Bank Islam')).toBe('BANK ISLAM BERHAD');
    const row = maybankRow({
      bankName: 'Maybank',
      account: '5123-4567-8901',
      name: "Synthetic O'Person (Test)",
      idKind: 'ic',
      idNumber: '900101-14-5555',
      amount: 2500.5,
      reference: 'SALARY 2026-10',
      description: 'PWV001',
    });
    expect(row).toEqual([
      'Synthetic O Person Test',
      'MALAYAN BANKING BERHAD',
      '512345678901',
      'NRIC',
      '900101145555',
      '2500.50',
      'SALARY 2026 10',
      'PWV001',
    ]);
    expect(() =>
      maybankRow({
        bankName: 'Maybank',
        account: '12345',
        name: 'X',
        idKind: 'ic',
        idNumber: '900101145555',
        amount: 1,
        reference: 'R',
        description: '',
      }),
    ).toThrow(/12 digits/);
    expect(() =>
      maybankRow({
        bankName: 'CIMB',
        account: '123456789',
        name: 'X',
        idKind: 'ic',
        idNumber: '1234',
        amount: 1,
        reference: 'R',
        description: '',
      }),
    ).toThrow(/IC must be 12/);
    const csv = maybankCsv({
      employer: 'Synthetic Sdn Bhd',
      creditOn: '2026-10-27',
      today: '2026-10-26',
      reference: 'SALARY 2026-10',
      description: 'Staff salary',
      rows: [row],
    });
    const lines = csv.split('\r\n');
    expect(lines[1]).toBe('Employer Info :,Synthetic Sdn Bhd');
    expect(lines[2]).toBe('Crediting Date (eg. dd/MM/yyyy),27/10/2026');
    expect(lines[5]).toBe('Bulk Payment Type,Payroll');
    expect(lines[7]).toBe(
      'Beneficiary Name,Beneficiary Bank,Beneficiary Account No,ID Type,ID Number,Payment Amount,Payment Reference,Payment Description',
    );
    expect(lines[8]).toContain(',512345678901,NRIC,900101145555,2500.50,');
    const big = Array.from({ length: 3 }, () => ['A', 'CIMB BANK BERHAD', '123456789', 'NRIC', '900101145555', '90000.00', 'R', '']);
    expect(() =>
      maybankCsv({ employer: 'S', creditOn: '2026-10-26', today: '2026-10-26', reference: 'R', description: 'D', rows: big }),
    ).toThrow(/250,000/);
    const parts = maybankCsvParts({
      employer: 'S',
      creditOn: '2026-10-26',
      today: '2026-10-26',
      reference: 'R',
      description: 'D',
      rows: big,
    });
    expect(parts).toHaveLength(2);
    expect(parts[0]).toContain('Crediting Date (eg. dd/MM/yyyy),26/10/2026');
    expect(() =>
      maybankCsvParts({
        employer: 'S',
        creditOn: '2026-10-26',
        today: '2026-10-26',
        reference: 'R',
        description: 'D',
        rows: [[...big[0].slice(0, 5), '250000.01', 'R', '']],
      }),
    ).toThrow(/One payment/);
    expect(() =>
      maybankCsv({ employer: 'S', creditOn: '2026-12-31', today: '2026-10-26', reference: 'R', description: 'D', rows: [row] }),
    ).toThrow(/30 days/);
  });

  it('Finance takes it from a COO-approved run; HR cannot; a missing full ID is named', async () => {
    const today = '2026-10-26';
    const ds = generateDataset({ today, now: myt(today, '09:00') });
    let t = Date.parse(myt(today, '09:00'));
    const store = new MemoryStore(ds);
    const svc = new PrimaService(store, () => new Date((t += 1000)).toISOString());
    const run = 'sp-pwvsb-2026-10';
    await svc.staffPayStep(await svc.user('u-cos'), run, 'approve', { note: 'Checked' });
    await svc.staffPayStep(await svc.user('u-coo'), run, 'coo_approve', { note: 'Approved' });
    const fin = await svc.user('u-fin-t1-lead');
    await expect(svc.staffPayExport(await svc.user('u-pwvsb-hr'), run, 'maybank')).rejects.toBeInstanceOf(AccessDenied);
    const lines = (await store.get('staffPayRuns', run))!.lines;
    ds.staffAccounts.length = 0;
    ds.staffIds.length = 0;
    for (const l of lines) {
      if (!l.bank) continue;
      const last4 = l.bank.accountMasked.slice(-4);
      ds.staffAccounts.push({
        id: l.personId,
        personId: l.personId,
        companyId: GROUP_EMPLOYER_ID,
        accountFull: `${'1'.repeat(8)}${last4}`,
        pending: null,
      });
    }
    await expect(svc.staffPayExport(fin, run, 'maybank')).rejects.toThrow(/Maybank file needs: .*full IC or passport/);
    for (const [i, l] of lines.entries())
      ds.staffIds.push({
        id: l.personId,
        personId: l.personId,
        companyId: GROUP_EMPLOYER_ID,
        idFull: `9001011${String(i).padStart(5, '0')}`,
      });
    const f = await svc.staffPayExport(fin, run, 'maybank');
    // The synthetic run is over RM250,000, so it comes as a zip of parts that each stay under the limit.
    expect(f.filename).toMatch(/maybank-m2u-biz\.zip$/);
    expect(f.encoding).toBe('base64');
    expect(f.body.slice(0, 4)).toBe('UEsD');
    expect(f.note).toMatch(/in \d parts/);
    expect(f.note).toMatch(/check against the template/);
  });
});
