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

describe('group board pay', () => {
  it('the company pays the EPF employee share: net pay is not reduced, KWSP still gets both shares', () => {
    const base = { basic: 20000, allowances: [], unpaidDays: 0, unpaidDivisor: 26, claims: 0, age: 50, nationality: 'MY' as const, pcbEntered: 0, period: PERIOD, lindungOptedOut: true };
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
