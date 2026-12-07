// Group board pay (Fauzan, 29 Nov 2026: "group board like ceo, coo, chairman, vc, act director, fd, aset director,
// operation director. Dont have deduction of epf, epf born by company"; later "No need to pay or op out as directors no
// need socso" and "Just put the flag on my view only").
// Synthetic people and pay only.
import { describe, expect, it } from 'vitest';
import { GROUP_EMPLOYER_ID, MemoryStore, PrimaService, generateDataset, myt, staffPaySums } from '../src';

const TODAY = '2026-11-05';
const NOW = myt(TODAY, '10:00');
const PERIOD = '2026-10';

function fresh() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  ds.staffPayRuns = ds.staffPayRuns.filter((r) => r.id !== `sp-${GROUP_EMPLOYER_ID}-${PERIOD}`);
  const svc = new PrimaService(new MemoryStore(ds), () => NOW);
  return { ds, svc };
}

/** The seeded months already past draft would refuse a board pay change; the settings tests start from drafts. */
function unlocked() {
  const f = fresh();
  for (const r of f.ds.staffPayRuns) if (r.period >= PERIOD) r.stage = 'draft';
  return f;
}

describe('group board pay', () => {
  it('the company pays the EPF employee share: net pay is not reduced, KWSP still gets both shares', () => {
    const base = {
      basic: 20000,
      allowances: [],
      unpaidDays: 0,
      unpaidDivisor: 26,
      claims: 0,
      age: 50,
      nationality: 'MY' as const,
      pcbEntered: 0,
      period: PERIOD,
      lindungOptedOut: true,
    };
    const staff = staffPaySums(base);
    const board = staffPaySums({ ...base, epfBorne: true });
    expect(board.epfEe).toBe(staff.epfEe);
    expect(board.epfEeBorne).toBe(staff.epfEe);
    expect(board.net).toBe(Math.round((staff.net + staff.epfEe) * 100) / 100);
    const noSocso = staffPaySums({ ...base, lindungOptedOut: false, epfBorne: true, socsoOff: true });
    expect([noSocso.socsoEe, noSocso.socsoEr, noSocso.eisEe, noSocso.eisEr, noSocso.lindungEe]).toEqual([0, 0, 0, 0, 0]);
  });

  it('the payroll run applies it to the board posts only, with no SOCSO, and the PCB note shows only to the CEO', async () => {
    const { svc, ds } = fresh();
    const hr = await svc.user('u-pwvsb-hr');
    const fdPerson = ds.users.find((u) => u.id === 'u-fd')!.personId!;
    const run = await svc.prepareStaffPay(hr, GROUP_EMPLOYER_ID, PERIOD);
    const fd = run.lines.find((l) => l.personId === fdPerson)!;
    expect(fd.epfEeBorne).toBe(fd.epfEe);
    expect(fd.epfEe).toBeGreaterThan(0);
    expect([fd.socsoEe, fd.socsoEr, fd.eisEe, fd.eisEr, fd.lindungEe, fd.socsoOff]).toEqual([0, 0, 0, 0, 0, true]);
    // The PCB note is never on the line HR, the approvers and Finance see.
    expect(fd.flags.some((f) => /EPF employee share|SOCSO/.test(f))).toBe(false);
    const other = run.lines.find((l) => l.personId !== fdPerson && l.epfEe > 0 && !l.epfEeBorne)!;
    expect(other.socsoEe).toBeGreaterThan(0);

    const ceo = ds.users.find((u) => u.opsTier === 'ceo')!;
    const forCeo = await svc.staffPayRun(await svc.user(ceo.id), run.id);
    expect(forCeo.ceoChecks.some((c) => c.key === `board-epf:${fdPerson}` && /e-PCB/.test(c.text))).toBe(true);
    const forHr = await svc.staffPayRun(hr, run.id);
    expect(forHr.ceoChecks).toEqual([]);
    expect('setBoardSocso' in svc).toBe(false);
  });
});

describe('group board pay: PERKESO, PCB and EA (gap round, 29 Nov 2026)', () => {
  it('counts the company-paid EPF share as income for the PCB estimate and the EA form', async () => {
    const base = {
      basic: 20000,
      allowances: [],
      unpaidDays: 0,
      unpaidDivisor: 26,
      claims: 0,
      age: 50,
      nationality: 'MY' as const,
      period: PERIOD,
      lindungOptedOut: true,
    };
    const staff = staffPaySums(base);
    const board = staffPaySums({ ...base, epfBorne: true, socsoOff: true });
    expect(board.pcb).toBeGreaterThan(staff.pcb);
    const { eaFigures } = await import('../src/hr-joining');
    const line = {
      personId: 'p1',
      staffNo: 'S1',
      name: 'Synthetic Director',
      gross: 20000,
      epfEe: 2200,
      epfEeBorne: 2200,
      socsoEe: 0,
      eisEe: 0,
      pcb: 0,
    };
    const ea = eaFigures([{ companyId: 'c1', period: '2026-10', stage: 'paid', lines: [line] } as never], 'c1', '2026');
    expect(ea.rows[0].gross).toBe(22200);
  });

  it('keeps SOCSO reporting open for a board member, with a cover check on the accident month (review, 30 Nov 2026)', async () => {
    const { ds } = unlocked();
    let t = Date.parse(NOW);
    const svc = new PrimaService(new MemoryStore(ds), () => new Date((t += 1000)).toISOString());
    const hr = await svc.user('u-pwvsb-hr');
    const fd = await svc.user('u-fd');
    const fdPerson = fd.personId!;
    const start = (day: string) =>
      svc.startSocsoClaim(hr, fdPerson, {
        type: 'WORK_ACCIDENT' as never,
        incidentAt: `${day}T08:00:00+08:00`,
        toldAt: `${day}T09:00:00+08:00`,
        place: 'Office',
        description: 'Synthetic fall at the office stairs',
      });
    // The default settings take no SOCSO for the board: the claim opens with a note for HR.
    const a = await start('2026-11-03');
    expect(a.coverageNote).toMatch(/2026-11 board pay settings.*no SOCSO.*Verify SOCSO cover/);
    // SOCSO taken for the board in October: an October accident carries no note, even though today's setting takes none.
    await svc.setBoardPay(fd, { effectiveFrom: '2026-10', settings: { socso: true }, reason: 'SOCSO taken in October (synthetic)' });
    await svc.setBoardPay(fd, { effectiveFrom: '2026-11', settings: { socso: false }, reason: 'SOCSO stopped from November (synthetic)' });
    const b = await start('2026-10-20');
    expect(b.coverageNote).toBeUndefined();
  });

  it('leaves board lines out of both PERKESO files', async () => {
    const today = '2026-10-26';
    const ds = generateDataset({ today, now: myt(today, '09:00') });
    let t = Date.parse(myt(today, '09:00'));
    const store = new MemoryStore(ds);
    const svc = new PrimaService(store, () => new Date((t += 1000)).toISOString());
    const hr = await svc.user('u-pwvsb-hr');
    const run = 'sp-pwvsb-2026-10';
    await svc.staffPayStep(await svc.user('u-cos'), run, 'approve', { note: 'Checked' });
    await svc.staffPayStep(await svc.user('u-coo'), run, 'coo_approve', { note: 'Approved' });
    await svc.setEmployerNos(await svc.user('u-fd'), GROUP_EMPLOYER_ID, {
      epf: 'EPF 12345678',
      socso: 'E1234567890X',
      lhdnE: 'E 9876543210',
      hrd: null,
    });
    const lines = (await store.get('staffPayRuns', run))!.lines;
    lines.forEach((l, i) => {
      ds.staffIds.push({ id: l.personId, personId: l.personId, companyId: GROUP_EMPLOYER_ID, idFull: `900101-14-${String(1000 + i)}` });
      const p = ds.people.find((x) => x.id === l.personId)!;
      if (p.nationality !== 'MY') p.socsoNo = `SSFW${String(10000000 + i)}`;
    });
    const board = lines.find((l) => l.nationality === 'MY')!;
    Object.assign(board, { socsoOff: true, socsoEe: 0, socsoEr: 0, eisEe: 0, eisEr: 0, lindungEe: 0 });
    const assist = await svc.staffPayExport(hr, run, 'assist');
    expect(assist.body.split('\r\n').filter(Boolean)).toHaveLength(lines.length - 1);
    const list = await svc.staffPayExport(hr, run, 'socso');
    expect(list.body.includes(board.staffNo)).toBe(false);
    expect(list.body.includes(lines.find((l) => l !== board)!.staffNo)).toBe(true);
  });
});

describe('board pay settings: the Finance Director switches it and sets the formula', () => {
  it('works out the company-paid share as all, a percentage, or up to a fixed amount', async () => {
    const { boardEpfBorne } = await import('../src');
    expect(boardEpfBorne(2200, { epfMode: 'full', epfValue: 100 })).toBe(2200);
    expect(boardEpfBorne(2200, { epfMode: 'percent', epfValue: 50 })).toBe(1100);
    expect(boardEpfBorne(2200, { epfMode: 'fixed', epfValue: 500 })).toBe(500);
    expect(boardEpfBorne(300, { epfMode: 'fixed', epfValue: 500 })).toBe(300);
  });

  it('only the Finance Director or the CEO changes it; the pay run follows, and a stale draft must be redone', async () => {
    const { svc, ds } = unlocked();
    const hr = await svc.user('u-pwvsb-hr');
    const fd = await svc.user('u-fd');
    const fdPerson = fd.personId!;
    await expect(svc.setBoardPay(hr, { effectiveFrom: PERIOD, settings: { on: false }, reason: 'Testing it off' })).rejects.toThrow(
      /Finance Director or the CEO/,
    );
    await expect(
      svc.setBoardPay(fd, { effectiveFrom: PERIOD, settings: { epfMode: 'percent', epfValue: 150 }, reason: 'Half share' }),
    ).rejects.toThrow(/0 to 100/);
    await expect(
      svc.setBoardPay(fd, { effectiveFrom: PERIOD, settings: { epfMode: 'percent', epfValue: 50 }, reason: '' }),
    ).rejects.toThrow(/why/);

    const before = await svc.prepareStaffPay(hr, GROUP_EMPLOYER_ID, PERIOD);
    const full = before.lines.find((l) => l.personId === fdPerson)!;
    await svc.setBoardPay(fd, {
      effectiveFrom: PERIOD,
      settings: { epfMode: 'percent', epfValue: 50, socso: true },
      reason: 'Board agreed half share (synthetic)',
    });
    await expect(svc.staffPayStep(hr, before.id, 'submit', { note: 'Ready' })).rejects.toThrow(/Board pay settings changed/);
    const view = await svc.boardPayBoard(fd);
    expect(view.canSet).toBe(true);
    expect(view.summary).toMatch(/50% of the EPF employee share.*SOCSO, EIS and LINDUNG taken/);
    expect((await svc.boardPayBoard(hr)).canSet).toBe(false);

    const half = (await svc.prepareStaffPay(hr, GROUP_EMPLOYER_ID, PERIOD)).lines.find((l) => l.personId === fdPerson)!;
    expect(half.epfEeBorne).toBe(Math.round(full.epfEe * 50) / 100);
    expect(half.socsoEe).toBeGreaterThan(0);

    // Off: the board are paid like other staff.
    await svc.setBoardPay(fd, { effectiveFrom: PERIOD, settings: { on: false }, reason: 'Board pay stopped (synthetic)' });
    const off = (await svc.prepareStaffPay(hr, GROUP_EMPLOYER_ID, PERIOD)).lines.find((l) => l.personId === fdPerson)!;
    expect(off.epfEeBorne ?? 0).toBe(0);
    expect(off.socsoOff ?? false).toBe(false);
    expect(ds.audit.filter((a) => a.action === 'payroll.board_pay')).toHaveLength(2);
  });
  it('a month already sent for approval or paid is not changed under it (gap round 2)', async () => {
    const { svc, ds } = unlocked();
    const hr = await svc.user('u-pwvsb-hr');
    const fd = await svc.user('u-fd');
    const run = await svc.prepareStaffPay(hr, GROUP_EMPLOYER_ID, PERIOD);
    const row = ds.staffPayRuns.find((r) => r.id === run.id)!;
    row.stage = 'paid';
    expect((await svc.boardPayBoard(fd)).startFrom).toBe('2026-11');
    await expect(
      svc.setBoardPay(fd, { effectiveFrom: PERIOD, settings: { epfMode: 'percent', epfValue: 50 }, reason: 'Half share (synthetic)' }),
    ).rejects.toThrow(/already sent for approval or paid.*from 2026-11/);
    await svc.setBoardPay(fd, {
      effectiveFrom: '2026-11',
      settings: { epfMode: 'percent', epfValue: 50 },
      reason: 'Half share (synthetic)',
    });
    row.stage = 'draft';
    await svc.setBoardPay(fd, {
      effectiveFrom: PERIOD,
      settings: { epfMode: 'percent', epfValue: 40 },
      reason: 'Draft can still change (synthetic)',
    });
  });
});

describe('board pay: a change sets only what it changes (review, 30 Nov 2026)', () => {
  it('changing only EPF for December keeps the SOCSO, EIS and LINDUNG already scheduled for December, through to the ASSIST file', async () => {
    let today = '2026-11-20';
    let t = Date.parse(myt(today, '09:00'));
    const ds = generateDataset({ today, now: myt(today, '09:00') });
    const store = new MemoryStore(ds);
    const svc = new PrimaService(store, () => new Date((t += 1000)).toISOString());
    const fd = await svc.user('u-fd');
    const fdPerson = fd.personId!;
    const { boardPayFor } = await import('../src');
    const versions = async () => (await store.get('finStatus', `fin-${GROUP_EMPLOYER_ID}`))!.boardPay;

    // In November the Finance Director schedules SOCSO for the board from December, then changes only the EPF share.
    await svc.setBoardPay(fd, {
      effectiveFrom: '2026-12',
      settings: { socso: true },
      reason: 'SOCSO for the board from December (synthetic)',
    });
    const epf = (await svc.setBoardPay(fd, {
      effectiveFrom: '2026-12',
      settings: { epfMode: 'percent', epfValue: 50 },
      reason: 'Half EPF share from December (synthetic)',
    })) as { changed?: string[] };
    expect(epf.changed).toEqual(['epfMode', 'epfValue']);
    expect(boardPayFor(await versions(), '2026-12')).toMatchObject({ on: true, epfMode: 'percent', epfValue: 50, socso: true });
    expect(boardPayFor(await versions(), '2026-11')).toMatchObject({ epfMode: 'full', socso: false });
    // An EPF change from November (an earlier month) carries into December but does not undo December's own changes.
    for (const r of ds.staffPayRuns) if (r.period === '2026-11') r.stage = 'draft';
    await svc.setBoardPay(fd, {
      effectiveFrom: '2026-11',
      settings: { epfMode: 'fixed', epfValue: 500 },
      reason: 'Capped EPF share from November (synthetic)',
    });
    expect(boardPayFor(await versions(), '2026-11')).toMatchObject({ epfMode: 'fixed', epfValue: 500, socso: false });
    expect(boardPayFor(await versions(), '2026-12')).toMatchObject({ epfMode: 'percent', epfValue: 50, socso: true });
    expect(boardPayFor(await versions(), '2027-01')).toMatchObject({ epfMode: 'percent', epfValue: 50, socso: true });
    // Sending the December settings unchanged is refused, not saved as a new version.
    await expect(
      svc.setBoardPay(fd, {
        effectiveFrom: '2026-12',
        settings: { socso: true, epfMode: 'percent', epfValue: 50 },
        reason: 'Same again (synthetic)',
      }),
    ).rejects.toThrow(/Nothing changed/);
    const audit = ds.audit.filter((a) => a.action === 'payroll.board_pay');
    expect(audit[1].summary).toMatch(/From 2026-12, changed EPF share: .*50% of the EPF employee share; SOCSO, EIS and LINDUNG taken/);
    expect(audit[2].summary).toMatch(/Changes already scheduled from 2026-12 keep their own settings/);
    // The screen gets every version, so it can show the December settings when December is picked.
    expect((await svc.boardPayBoard(fd)).versions).toHaveLength(3);

    // December's pay run: the board member has SOCSO, EIS and LINDUNG taken and half the EPF share paid by the company.
    today = '2026-12-26';
    t = Date.parse(myt(today, '09:00'));
    const hr = await svc.user('u-pwvsb-hr');
    let run = await svc.prepareStaffPay(hr, GROUP_EMPLOYER_ID, '2026-12');
    const line = run.lines.find((l) => l.personId === fdPerson)!;
    expect(line.socsoOff ?? false).toBe(false);
    expect(line.socsoEe).toBeGreaterThan(0);
    expect(line.eisEe).toBeGreaterThan(0);
    expect(line.epfEeBorne).toBe(Math.round(line.epfEe * 50) / 100);

    await svc.staffPayStep(hr, run.id, 'submit', { note: 'Ready (synthetic)' });
    await svc.staffPayStep(await svc.user('u-cos'), run.id, 'approve', { note: 'Checked' });
    await svc.staffPayStep(await svc.user('u-coo'), run.id, 'coo_approve', { note: 'Approved' });
    await svc.setEmployerNos(fd, GROUP_EMPLOYER_ID, { epf: 'EPF 12345678', socso: 'E1234567890X', lhdnE: 'E 9876543210', hrd: null });
    run = (await store.get('staffPayRuns', run.id))!;
    run.lines.forEach((l, i) => {
      ds.staffIds.push({
        id: `sid-${l.personId}`,
        personId: l.personId,
        companyId: GROUP_EMPLOYER_ID,
        idFull: `900101-14-${String(1000 + i)}`,
      });
      const p = ds.people.find((x) => x.id === l.personId)!;
      if (p.nationality !== 'MY') p.socsoNo = `SSFW${String(10000000 + i)}`;
    });
    const assist = await svc.staffPayExport(hr, run.id, 'assist');
    const rows = assist.body.split('\r\n').filter(Boolean);
    // Every line is in the file, the board member's too, carrying the SOCSO and EIS taken.
    expect(rows).toHaveLength(run.lines.length);
    const fdIc = ds.staffIds.find((s) => s.personId === fdPerson)!.idFull.replace(/-/g, '');
    const fdRow = rows.find((r) => r.includes(fdIc));
    expect(fdRow).toBeDefined();
    const cents = (n: number) => String(Math.round(n * 100));
    expect(fdRow).toContain(cents(line.socsoEe));
    expect(fdRow).toContain(cents(line.eisEe));
  });

  it('a change that would make a later scheduled month invalid is refused; the EPF kind and amount go together', async () => {
    const { svc } = unlocked();
    const fd = await svc.user('u-fd');
    // November: board pay off with no posts. December (already scheduled): back on. Together December would be on with
    // no posts, so the November change is refused.
    await svc.setBoardPay(fd, { effectiveFrom: '2026-11', settings: { on: false }, reason: 'Off in November (synthetic)' });
    await svc.setBoardPay(fd, {
      effectiveFrom: '2026-12',
      settings: { on: true, epfMode: 'percent' },
      reason: 'Back on, percent share from December (synthetic)',
    });
    await expect(
      svc.setBoardPay(fd, { effectiveFrom: '2026-11', settings: { posts: [] }, reason: 'No posts (synthetic)' }),
    ).rejects.toThrow(/From 2026-12 .*at least one board post/);
    // December changed only the kind (percent), but the amount (100) was kept with it, so a ringgit cap set for
    // November does not become a 500% share in December.
    await svc.setBoardPay(fd, {
      effectiveFrom: '2026-11',
      settings: { epfMode: 'fixed', epfValue: 500 },
      reason: 'Capped share in November (synthetic)',
    });
    const { boardPayFor } = await import('../src');
    const view = await svc.boardPayBoard(fd);
    expect(boardPayFor(view.versions, '2026-12')).toMatchObject({ epfMode: 'percent', epfValue: 100 });
    expect(boardPayFor(view.versions, '2026-11')).toMatchObject({ epfMode: 'fixed', epfValue: 500 });
  });
});
