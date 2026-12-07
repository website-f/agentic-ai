import { describe, expect, it } from 'vitest';
import {
  isKkmBuyer,
  KKM_CHECKLIST,
  KKM_WAJIB_IDS,
  kkmEnvelopeWarnings,
  kkmHij,
  kkmPriceCheck,
  kkmRetender,
  kkmScore,
} from '../src/kkm-tender';
import { RULES } from '../src/rules';

describe('KKM tender guide (Fauzan, 2 Dec 2026, "All four")', () => {
  it('rule KKM-TENDER is Policy with the guide values', () => {
    expect(RULES.kkmTender.label).toBe('Policy');
    expect(RULES.kkmTender.value.passPct).toBe(70);
    expect(RULES.kkmTender.value.wageMonth).toBe(1700);
  });

  it('knows a KKM buyer', () => {
    for (const b of [
      'Kementerian Kesihatan Malaysia',
      'JKN Negeri Sembilan',
      'Hospital Tuanku Jaafar',
      'Pejabat Kesihatan Daerah Seremban',
      'Klinik Kesihatan Ampangan',
      'PKD Kuala Pilah',
    ])
      expect(isKkmBuyer(b)).toBe(true);
    for (const b of ['Jabatan Kerja Raya', 'Majlis Bandaraya', '', null]) expect(isKkmBuyer(b)).toBe(false);
  });

  it('the checklist carries TCC, 10 technical, 7 financial and the name cover', () => {
    expect(KKM_CHECKLIST.length).toBe(19);
    expect(KKM_CHECKLIST.filter((c) => c.id.startsWith('kkm_t')).length).toBe(11); // t1..t10 + tcc
    expect(KKM_CHECKLIST.filter((c) => c.id.startsWith('kkm_f')).length).toBe(7);
    for (const id of KKM_WAJIB_IDS) expect(KKM_CHECKLIST.some((c) => c.id === id)).toBe(true);
    expect(KKM_CHECKLIST.find((c) => c.id === 'kkm_t1')!.label).toContain('(Am)');
    expect(KKM_CHECKLIST.find((c) => c.id === 'kkm_t4')!.label).toContain('(Wajib)');
  });

  it('works out the HIJ as Jadual 1 does at RM1,700', () => {
    const h = kkmHij({ guards: 10, months: 36 });
    expect(h.hourly).toBe(8.72);
    expect(h.lines.map((l) => l.amount)).toEqual([1700, 1530.36, 228.9, 206.01, 130.8, 117.72]);
    expect(h.netWage).toBe(3913.79);
    expect(h.overheads).toBe(298.65);
    expect(h.monthly).toBe(4212.44);
    expect(h.wageHour).toBe(10.69);
    expect(h.marginHour).toBe(1.15);
    expect(h.hourlyHij).toBe(11.84);
    expect(h.total).toBe(1516478.4);
    expect(h.totalWithTax).toBe(1637796.67);
  });

  it('a full answer set scores 100 and passes; nothing known fails both', () => {
    const hij = kkmHij({ guards: 10 });
    const full = kkmScore(
      {
        tcc: true,
        specOk: true,
        hq: 'same',
        insurance: true,
        kwsp: true,
        perkeso: true,
        uniformSets: 2,
        equipment: ['gts', 'cone', 'walkie', 'raincoat', 'table', 'clamping', 'punch', 'other'],
        vehicles: 2,
        computer: true,
        phoneFax: true,
        staff: 8,
        vettingMonths: 3,
        firearm: true,
        cit: true,
        priceInRange: true,
        bankAvg: 60_000,
        liquidityRatio: 1.2,
        currentRatio: 1.5,
        credit: true,
        experience5y: 6,
        kdn: true,
        csg: true,
        pikm: true,
      },
      hij.total,
    );
    expect(full.technical.score).toBe(100);
    expect(full.financial.score).toBe(100);
    expect(full.technical.pass && full.financial.pass && !full.tccFails).toBe(true);
    expect(full.technical.lines.every((l) => l.note === '')).toBe(true);
    const none = kkmScore({}, null);
    expect(none.tccFails).toBe(true);
    expect(none.technical.score).toBe(0);
    expect(none.financial.pass).toBe(false);
  });

  it('marks lost show where, and a bank balance of 1-3% stands in for credit', () => {
    const hij = kkmHij({ guards: 10 });
    const s = kkmScore(
      {
        tcc: true,
        hq: 'neighbour',
        uniformSets: 1,
        equipment: ['gts', 'walkie'],
        vehicles: 1,
        staff: 2,
        vettingMonths: 9,
        bankAvg: hij.total * 0.02,
        liquidityRatio: 0.8,
        experience5y: 3,
        kdn: true,
      },
      hij.total,
    );
    const t = Object.fromEntries(s.technical.lines.map((l) => [l.key, l]));
    expect(t.hq.got).toBe(8);
    expect(t.uniform.got).toBe(5);
    expect(t.equipment.got).toBe(4);
    expect(t.equipment.note).toContain('cone');
    expect(t.vehicles.got).toBe(2);
    expect(t.staff.got).toBe(2);
    expect(t.vetting.got).toBe(5);
    const f = Object.fromEntries(s.financial.lines.map((l) => [l.key, l]));
    expect(s.bankPct).toBe(2);
    expect(f.bank.got).toBe(20);
    expect(f.credit.got).toBe(15);
    expect(f.liquidity.got).toBe(5);
    expect(f.current.got).toBe(0);
    expect(f.experience.got).toBe(10);
    expect(s.financial.score).toBe(55);
    expect(s.financial.pass).toBe(false);
  });

  it('price check shows the gap and the variance', () => {
    const hij = kkmHij();
    expect(kkmPriceCheck(4212.44, hij, 5).inRange).toBe(true);
    const low = kkmPriceCheck(3600, hij, 10);
    expect(low.diffPct).toBeCloseTo(-14.54, 2);
    expect(low.inRange).toBe(false);
    expect(kkmPriceCheck(4300, hij).inRange).toBeNull();
  });

  it('warns on named papers in the technical envelope only', () => {
    const w = kkmEnvelopeWarnings([
      { part: 'TEKNIKAL', required: 'Lesen KDN.pdf' },
      { part: 'TEKNIKAL', required: 'Sijil_CSG.pdf' },
      { part: 'TEKNIKAL', required: 'Dokumen Teknikal.pdf' },
      { part: 'KEWANGAN', required: 'Sijil PIKM.pdf' },
    ]);
    expect(w.length).toBe(2);
    expect(w[0]).toContain('Lesen KDN.pdf');
  });

  it('lists KKM contracts ending within 8 months', () => {
    const rows = kkmRetender(
      [
        { id: 'c1', ref: 'K1', clientName: 'Hospital Kuala Pilah', state: 'active', endOn: '2027-06-30', endedOn: null },
        { id: 'c2', ref: 'K2', clientName: 'Hospital Rembau', state: 'active', endOn: '2028-06-30', endedOn: null },
        { id: 'c3', ref: 'P1', clientName: 'Mydin Mall', state: 'active', endOn: '2027-03-31', endedOn: null },
        { id: 'c4', ref: 'K3', clientName: 'JKN Melaka', state: 'terminated', endOn: '2027-03-31', endedOn: '2026-11-01' },
      ],
      '2026-12-02',
    );
    expect(rows.map((r) => r.id)).toEqual(['c1']);
    expect(rows[0].monthsLeft).toBeGreaterThan(6);
  });
});

import { AccessDenied, MemoryStore, PrimaService, addDays, generateDataset } from '../src';

describe('KKM guide on a company tender', () => {
  const TODAY = '2026-11-23';
  const NOW = '2026-11-23T03:00:00.000Z';
  function fresh() {
    const ds = generateDataset({ today: TODAY, now: NOW });
    const svc = new PrimaService(new MemoryStore(ds), () => NOW);
    return { ds, svc };
  }
  const base = {
    kind: 'TENDER' as const,
    ref: 'KKM-0001',
    title: 'Kawalan keselamatan Hospital Mock',
    buyer: 'Hospital Mock, Kementerian Kesihatan Malaysia',
    channel: 'GOVERNMENT' as const,
    source: 'Tender watcher',
    closesOn: addDays(TODAY, 20),
    guards: 10,
    note: '',
  };

  it('a KKM tender gets the checklist, a score from records, saved answers and the HIJ; another company cannot touch it', async () => {
    const { ds, svc } = fresh();
    const doa = await svc.user('u-pwvsb-doa');
    const o = await svc.recordTenderOpportunity(doa, { ...base, companyIds: [] });
    await svc.shareOpportunityBrief(doa, o.id, {}).catch(() => null);
    const cm = await svc.user('u-cm-sasa');
    await svc.enterTenderOpportunity(cm, o.id, ['co-sasa'], 'Teruskan');
    const t = () => ds.tenders.find((x) => x.companyId === 'co-sasa' && x.ref === base.ref)!;
    expect(isKkmBuyer(t().buyer)).toBe(true);
    // No brief checklist yet: the company adds the KKM checklist itself.
    const ae = await svc.user('u-ae-sasa');
    await expect(svc.addTenderKkmChecklist(ae, t().id)).resolves.toEqual({ id: t().id, ok: true });
    expect(KKM_CHECKLIST.every((c) => t().checklist!.some((x) => x.id === c.id))).toBe(true);
    await expect(svc.addTenderKkmChecklist(ae, t().id)).rejects.toThrow(/already/);
    let row = (await svc.commercial(ae, 'co-sasa')).tenders.find((r) => r.tender.id === t().id)!;
    expect(row.kkm).not.toBeNull();
    expect(row.kkm!.checklistAdded).toBe(true);
    expect(row.kkm!.hij.monthly).toBe(4212.44);
    expect(row.kkm!.hij.guards).toBe(10);
    expect(row.kkm!.score.tccFails).toBe(true);
    expect(row.kkm!.prefilled).toContain('experience5y');
    // Answers and own price saved: confirmation only.
    const saved = await svc.setTenderKkm(ae, t().id, {
      answers: { tcc: true, hq: 'same', equipment: ['gts', 'cone', 'bogus'], uniformSets: 2, experience5y: 5 },
      ourMonthly: 4300,
      variancePct: 5,
    });
    expect(saved).toEqual({ id: t().id, ok: true });
    expect(t().kkm!.answers.equipment).toEqual(['gts', 'cone']);
    row = (await svc.commercial(ae, 'co-sasa')).tenders.find((r) => r.tender.id === t().id)!;
    expect(row.kkm!.score.tccFails).toBe(false);
    expect(row.kkm!.price!.inRange).toBe(true);
    expect(row.kkm!.score.financial.lines.find((l) => l.key === 'experience')!.got).toBe(19);
    await expect(svc.setTenderKkm(ae, t().id, { answers: { hq: 'mars' } })).rejects.toThrow(/Head office/);
    await expect(svc.setTenderKkm(ae, t().id, { answers: {}, ourMonthly: -5 })).rejects.toThrow(/number/);
    // Another company's staff cannot.
    const other = await svc.user('u-ae-arsh');
    await expect(svc.setTenderKkm(other, t().id, { answers: { tcc: true } })).rejects.toBeInstanceOf(AccessDenied);
    await expect(svc.addTenderKkmChecklist(other, t().id)).rejects.toBeInstanceOf(AccessDenied);
  });

  it('a technical file named like the KDN licence is flagged; a non-KKM tender has no KKM part', async () => {
    const { ds, svc } = fresh();
    const ae = await svc.user('u-ae-sasa');
    const kkm = ds.tenders.find(
      (x) => x.companyId === 'co-sasa' && isKkmBuyer(x.buyer) && (x.status === 'open' || x.status === 'preparing'),
    )!;
    expect(kkm).toBeTruthy();
    await svc.setTenderBidFiles(ae, kkm.id, [
      { part: 'TEKNIKAL', required: 'Lesen KDN.pdf' },
      { part: 'KEWANGAN', required: 'Sijil CSG.pdf' },
    ]);
    const rows = (await svc.commercial(ae, 'co-sasa')).tenders;
    expect(rows.find((r) => r.tender.id === kkm.id)!.kkm!.envelope.length).toBe(1);
    const plain = rows.find((r) => !isKkmBuyer(r.tender.buyer))!;
    expect(plain.kkm).toBeNull();
    await expect(svc.setTenderKkm(ae, plain.tender.id, { answers: {} })).rejects.toThrow(/Ministry of Health/);
  });

  it('the company manager sees a KKM re-tender line on Home for a KKM contract ending within 8 months', async () => {
    const { ds, svc } = fresh();
    const c = ds.contracts.find((x) => x.companyId === 'co-sasa' && x.state === 'active')!;
    c.clientName = 'Hospital Mock (KKM)';
    c.endOn = addDays(TODAY, 150);
    const cm = await svc.user('u-cm-sasa');
    const home = await svc.home(cm);
    const line = [...home.todo, ...(home.watch ?? [])].find((i) => i.tag === 'KKM re-tender');
    expect(line).toBeTruthy();
    expect(line!.go.view).toBe('commercial');
  });
});
