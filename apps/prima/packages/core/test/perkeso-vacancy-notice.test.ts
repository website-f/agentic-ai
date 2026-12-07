// EIS Act s.45F from 2 January 2027 (Fauzan, 29 Nov 2026: "Yes do"). Rule HR-PERKESO-VACANCY. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, myt } from '../src';

function setup(today: string) {
  const ds = generateDataset({ today, now: myt(today, '09:00') });
  let clock = Date.parse(myt(today, '09:00'));
  const svc = new PrimaService(new MemoryStore(ds), () => new Date((clock += 1000)).toISOString());
  return { ds, svc, jump: (day: string) => (clock = Date.parse(myt(day, '09:00'))) };
}

async function openVacancy(svc: PrimaService, headcount = 1) {
  const cm = await svc.user('u-cm-arsh');
  const ceo = await svc.user('u-fauzan');
  const v = await svc.raiseVacancy(cm, {
    companyId: 'co-arsh',
    title: 'Admin executive',
    department: 'Admin',
    headcount,
    reason: 'Synthetic replacement',
    payFrom: 2200,
    payTo: 2600,
  });
  await svc.vacancyStep(ceo, v.id, 'ceo_approve', 'Approved synthetic');
  await svc.vacancyStep(cm, v.id, 'sign', 'Signed synthetic');
  return { v, cm };
}

describe('PERKESO vacancy notice (EIS Act s.45F)', () => {
  it('holds offers until the vacancy notice is recorded, then shows the filled notice due 7 days after the hire', async () => {
    const { svc, jump } = setup('2027-01-04');
    const { v, cm } = await openVacancy(svc);
    const hr = await svc.user('u-pwvsb-hr');
    let row = (await svc.vacancies(hr)).rows.find((r) => r.id === v.id)!;
    expect(row.perkesoVacancyNeeded).toBe(true);
    expect(row.canPerkesoVacancy).toBe(true);
    const a = await svc.addApplicant(hr, v.id, {
      name: 'Synthetic person',
      email: 'synthetic@example.test',
      source: 'other',
      appliedOn: '2027-01-04',
    });
    await svc.applicantStep(hr, a.id, 'shortlisted', '');
    await svc.applicantStep(hr, a.id, 'interview', '', '2027-01-06T02:00:00Z');
    await expect(svc.applicantStep(hr, a.id, 'offered', 'Synthetic offer')).rejects.toThrow(/PERKESO/);
    await expect(svc.vacancyStep(cm, v.id, 'close', 'Filled')).rejects.toThrow(/PERKESO/);
    await expect(svc.vacancyStep(cm, v.id, 'perkeso_vacancy', 'x')).rejects.toThrow(/reference/);
    // The company manager may record it too.
    await svc.vacancyStep(cm, v.id, 'perkeso_vacancy', 'MYFJ-SYN-001');
    await expect(svc.vacancyStep(hr, v.id, 'perkeso_vacancy', 'MYFJ-SYN-002')).rejects.toThrow();
    await svc.applicantStep(hr, a.id, 'offered', 'Synthetic offer');
    await svc.applicantStep(hr, a.id, 'hired', 'Synthetic acceptance');
    row = (await svc.vacancies(hr)).rows.find((r) => r.id === v.id)!;
    expect(row.perkeso?.vacancy?.ref).toBe('MYFJ-SYN-001');
    expect(row.perkesoFilledDue).toBe('2027-01-11');
    expect(row.perkesoFilledLate).toBe(false);
    expect(row.canPerkesoFilled).toBe(true);
    jump('2027-01-12');
    row = (await svc.vacancies(hr)).rows.find((r) => r.id === v.id)!;
    expect(row.perkesoFilledLate).toBe(true);
    await svc.vacancyStep(hr, v.id, 'perkeso_filled', 'MYFJ-SYN-001-F');
    row = (await svc.vacancies(hr)).rows.find((r) => r.id === v.id)!;
    expect(row.perkeso?.filled?.ref).toBe('MYFJ-SYN-001-F');
    expect(row.perkesoFilledDue).toBeNull();
    expect(row.canPerkesoFilled).toBe(false);
    // Another company's manager cannot record it.
    await expect(svc.vacancyStep(await svc.user('u-cm-sasa'), v.id, 'perkeso_filled', 'MYFJ-X')).rejects.toThrow();
  });

  it('asks for nothing before 2 January 2027', async () => {
    const { svc } = setup('2026-12-28');
    const { v, cm } = await openVacancy(svc);
    const hr = await svc.user('u-pwvsb-hr');
    const row = (await svc.vacancies(hr)).rows.find((r) => r.id === v.id)!;
    expect(row.perkesoInForce).toBe(false);
    expect(row.perkesoVacancyNeeded).toBe(false);
    expect((await svc.vacancyStep(cm, v.id, 'close', 'Filled synthetic')).status).toBe('filled');
    expect((await svc.vacancies(hr)).rows.find((r) => r.id === v.id)!.perkesoFilledDue).toBeNull();
  });
});
