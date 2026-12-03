// LHDN CP39 text file (Agentic Office P174, 3 Dec 2026; go-live checklist W9). Layout and examples from LHDN's 2026
// computerised MTD specification, Exhibits 4 and 5. Synthetic people only.
import { describe, expect, it } from 'vitest';
import { AccessDenied, GROUP_EMPLOYER_ID, MemoryStore, PrimaService, cp39Detail, cp39EmployerNo, cp39File, cp39Filename, cp39Header, cp39Sen, cp39TaxNo, generateDataset, myt } from '../src';

describe('CP39 layout (LHDN Exhibit 4 and 5)', () => {
  it("writes LHDN's own examples", () => {
    expect(cp39EmployerNo('E 908915-10')).toBe('0090891510');
    expect(cp39EmployerNo('E 90002135-00')).toBe('9000213500');
    expect(cp39TaxNo('IG 531367-080')).toBe('00531367080');
    expect(cp39TaxNo('IG 10544355-081')).toBe('10544355081');
    expect(cp39Sen(8350, 10)).toBe('0000835000');
    expect(cp39Sen(900, 8)).toBe('00090000');
    expect(cp39Sen(500.5, 8)).toBe('00050050');
    expect(cp39Filename('E 908915-10', '2026-08')).toBe('009089151008_2026.txt');
  });

  it('puts every field at its column: header 57, detail 136', () => {
    const local = { taxNo: 'IG 531367-080', name: 'Synthetic Person Satu', newIc: '530706-01-5641', mtd: 900, employeeNo: 'AB012283' };
    const foreign = { taxNo: 'SG 12345678-090', name: 'Synthetic Worker Dua', newIc: null, passport: 'J 1294567', country: 'NP', mtd: 500.5, employeeNo: 'FW-0002' };
    const d = cp39Detail(local);
    expect(d).toHaveLength(136);
    expect(d.slice(0, 1)).toBe('D');
    expect(d.slice(1, 12)).toBe('00531367080');
    expect(d.slice(12, 72).trimEnd()).toBe('SYNTHETIC PERSON SATU');
    expect(d.slice(72, 84)).toBe(' '.repeat(12));
    expect(d.slice(84, 96)).toBe('530706015641');
    expect(d.slice(96, 108)).toBe(' '.repeat(12));
    expect(d.slice(108, 110)).toBe('  ');
    expect(d.slice(110, 118)).toBe('00090000');
    expect(d.slice(118, 126)).toBe('00000000');
    expect(d.slice(126, 136)).toBe('AB012283  ');
    const f = cp39Detail(foreign);
    expect([f.slice(84, 96), f.slice(96, 108), f.slice(108, 110), f.slice(110, 118)]).toEqual([' '.repeat(12), 'J1294567    ', 'NP', '00050050']);
    const h = cp39Header({ employerHq: 'E 908915-10', employer: 'E 908915-10', period: '2026-08', lines: [local, foreign] });
    expect(h).toHaveLength(57);
    expect([h[0], h.slice(1, 11), h.slice(11, 21), h.slice(21, 25), h.slice(25, 27), h.slice(27, 37), h.slice(37, 42), h.slice(42, 52), h.slice(52, 57)]).toEqual([
      'H', '0090891510', '0090891510', '2026', '08', '0000140050', '00002', '0000000000', '00000',
    ]);
    const file = cp39File({ employerHq: 'E 908915-10', employer: 'E 908915-10', period: '2026-08', lines: [local, foreign, { ...local, mtd: 0, employeeNo: 'ZERO' }] });
    expect(file.split('\r\n').filter(Boolean)).toHaveLength(3);
    expect(file.endsWith('\r\n')).toBe(true);
  });

  it('refuses what LHDN would reject', () => {
    expect(() => cp39Detail({ taxNo: null, name: 'X Y', newIc: '530706015641', mtd: 1, employeeNo: '1' })).toThrow(/TIN/);
    expect(() => cp39Detail({ taxNo: 'IG1', name: 'X Y', newIc: '5307', mtd: 1, employeeNo: '1' })).toThrow(/12 digits/);
    expect(() => cp39Detail({ taxNo: 'IG1', name: 'X Y', newIc: null, passport: 'A1', mtd: 1, employeeNo: '1' })).toThrow(/country code/);
    expect(() => cp39EmployerNo('')).toThrow(/E number/);
    expect(() => cp39Sen(1_000_000, 8)).toThrow(/does not fit/);
  });
});

describe('CP39 from an approved staff payroll', () => {
  it('HR takes it once every PCB is keyed from LHDN; an Estimate line stops it; Finance cannot', async () => {
    const today = '2026-10-26';
    const ds = generateDataset({ today, now: myt(today, '09:00') });
    let t = Date.parse(myt(today, '09:00'));
    const store = new MemoryStore(ds);
    const svc = new PrimaService(store, () => new Date((t += 1000)).toISOString());
    const run = 'sp-pwvsb-2026-10';
    await svc.staffPayStep(await svc.user('u-cos'), run, 'approve', { note: 'Checked' });
    await svc.staffPayStep(await svc.user('u-coo'), run, 'coo_approve', { note: 'Approved' });
    const hr = await svc.user('u-pwvsb-hr');
    await expect(svc.staffPayExport(await svc.user('u-fin-t1-lead'), run, 'cp39')).rejects.toBeInstanceOf(AccessDenied);
    const lines = (await store.get('staffPayRuns', run))!.lines;
    const due = lines.filter((l) => l.pcb > 0);
    expect(due.length).toBeGreaterThan(0);
    // Prima's own figures are estimates until HR keys them from LHDN's calculator.
    due.forEach((l) => (l.pcbSource = 'estimate'));
    await expect(svc.staffPayExport(hr, run, 'cp39')).rejects.toThrow(/still an Estimate/);
    due.forEach((l) => (l.pcbSource = 'entered'));
    await expect(svc.staffPayExport(hr, run, 'cp39')).rejects.toThrow(/CP39 file needs: the employer E number/);
    await svc.setEmployerNos(hr, GROUP_EMPLOYER_ID, { lhdnE: 'E 908915-10' });
    await expect(svc.staffPayExport(hr, run, 'cp39')).rejects.toThrow(/a new IC number|TIN/);
    lines.forEach((l, i) => {
      ds.staffIds.push({ id: l.personId, personId: l.personId, companyId: GROUP_EMPLOYER_ID, idFull: `900101-14-${String(1000 + i)}` } as never);
      l.taxNo = `IG ${String(20000000 + i)}-0${String(i % 10)}0`;
      if (l.nationality !== 'MY') ds.staffIds.at(-1)!.idFull = `P${String(1000000 + i)}`;
    });
    const f = await svc.staffPayExport(hr, run, 'cp39');
    expect(f.filename).toBe('009089151010_2026.txt');
    const rows = f.body.split('\r\n').filter(Boolean);
    expect(rows[0]).toHaveLength(57);
    expect(rows.slice(1)).toHaveLength(due.length);
    for (const r of rows.slice(1)) expect(r).toHaveLength(136);
    const total = due.reduce((s, l) => s + Math.round(l.pcb * 100), 0);
    expect(Number(rows[0].slice(27, 37))).toBe(total);
    expect(ds.audit.at(-1)!.summary).toMatch(/LHDN CP39 file taken/);
  });
});
