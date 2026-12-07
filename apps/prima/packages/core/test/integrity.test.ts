// Integrity checks (recheck, Fauzan 28 Nov 2026: "find the way anyone to try fool the sistem"; decision card "All three
// batches"; 11:21Z: the company manager confirms client slips, extra site hours stay with the OD or OGM). Synthetic data only.
import { describe, expect, it } from 'vitest';
import {
  AccessDenied,
  GROUP_EMPLOYER_ID,
  MemoryStore,
  PrimaService,
  generateDataset,
  matchBankResult,
  myt,
  sampleSize,
  samplePick,
} from '../src';
import type { Dataset, Person } from '../src';

const TODAY = '2026-11-28';
const NOW = myt(TODAY, '10:00');
const setup = (now = NOW) => {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const store = new MemoryStore(ds);
  const svc = new PrimaService(store, () => now);
  return { ds, svc, store };
};
const pdf = (t: string) => ({
  kind: 'document' as const,
  name: `${t}.pdf`,
  data: `data:application/pdf;base64,${Buffer.from(`%PDF-1.4 ${t}`).toString('base64')}`,
});

describe('integrity: pure helpers', () => {
  it('matches the bank file by account digits and amount and names each problem', () => {
    const run = [
      { staffNo: 'A1', name: 'One', account: '1122-3344-55', net: 3000 },
      { staffNo: 'A2', name: 'Two', account: '9988776655', net: 2500 },
      { staffNo: 'A3', name: 'Three', account: '5555666677', net: 1800 },
      { staffNo: 'A4', name: 'Four', account: '1212121212', net: 2000 },
    ];
    const lines = matchBankResult(run, [
      { account: '11 2233 4455', amount: '3,000.00' },
      { account: '9988776655', amount: 2600 },
      { account: '0000111122', amount: 1800, staffNo: 'A3' },
      { account: '4444333322', amount: 900 },
    ]);
    const by = (n: string) => lines.find((l) => l.staffNo === n);
    expect(by('A1')!.problem).toBeNull();
    expect(by('A2')!.problem).toBe('amount');
    expect(by('A3')!.problem).toBe('account');
    expect(by('A4')!.problem).toBe('missing');
    expect(lines.find((l) => l.problem === 'extra')!.bankAccount4).toBe('3322');
    // Only the last 4 digits are kept.
    expect(JSON.stringify(lines)).not.toContain('9988776655');
  });

  it('draws the same sample every time, so nobody draws again until it suits them', () => {
    const items = Array.from({ length: 40 }, (_, i) => `p${i}`);
    const a = samplePick(items, (x) => x, 'seed-1', 5);
    expect(samplePick(items, (x) => x, 'seed-1', 5)).toEqual(a);
    expect(samplePick(items, (x) => x, 'seed-2', 5)).not.toEqual(a);
    expect(sampleSize(40, 5, 3)).toBe(3);
    expect(sampleSize(200, 5, 3)).toBe(10);
    expect(sampleSize(2, 5, 3)).toBe(2);
  });
});

describe('integrity: bank result (T1/W2)', () => {
  it('another Finance person loads the file; mismatches go to the FD and to ACT', async () => {
    const { svc, store } = setup();
    const fin = await svc.user('u-fin-t1-de1');
    const mine = await svc.visibleCompanyIdsOf(fin);
    const run = (await store.list('staffPayRuns', {})).find(
      (r) => r.stage === 'paid' && r.lines.length >= 2 && mine.includes(r.companyId) && r.paid?.byId !== fin.id,
    )!;
    for (const l of run.lines)
      await store.insert('staffAccounts', {
        id: l.personId,
        personId: l.personId,
        companyId: run.companyId,
        accountFull: `77${l.staffNo.replace(/\D/g, '').padStart(8, '0')}`,
        pending: null,
        updatedAt: NOW,
        updatedBy: 'test',
      });
    const rows = run.lines.map((l, i) => ({
      account: `77${l.staffNo.replace(/\D/g, '').padStart(8, '0')}`,
      amount: i === 0 ? l.net + 100 : l.net,
    }));
    await expect(
      svc.integrityAct(await svc.user('u-it-ex2'), 'bank_result', { runKind: 'staff_pay', runId: run.id, rows }),
    ).rejects.toBeInstanceOf(AccessDenied);
    const rec = (await svc.integrityAct(fin, 'bank_result', { runKind: 'staff_pay', runId: run.id, rows, fileName: 'bank.csv' })) as {
      id: string;
      problems: number;
      matched: number;
    };
    expect(rec.problems).toBe(1);
    expect(rec.matched).toBe(run.lines.length - 1);
    await expect(svc.integrityAct(fin, 'bank_review', { id: rec.id, outcome: 'explained', note: 'Bank error' })).rejects.toBeInstanceOf(
      AccessDenied,
    );
    const groups = await svc.integrity.anomalies();
    expect(groups.find((g) => g.key === 'bank_result_mismatch')!.items.length).toBe(1);
    const fd = await svc.user('u-fd');
    expect((await svc.integrity.homeItems(fd)).some((h) => h.tag === 'Bank')).toBe(true);
    await svc.integrityAct(fd, 'bank_review', { id: rec.id, outcome: 'refer_act', note: 'Extra RM100 needs a look' });
    await expect(svc.integrityAct(fd, 'bank_review', { id: rec.id, outcome: 'explained', note: 'Again please' })).rejects.toThrow(
      /Already reviewed/,
    );
  });
});

describe('integrity: shared salary account and supplier match (T2)', () => {
  it('refuses a salary account that is already another person’s', async () => {
    const { svc, ds } = setup();
    const hr = await svc.user('u-pwvsb-hr');
    const cos = await svc.user('u-cos');
    const other = ds.people.find((p) => p.companyId === GROUP_EMPLOYER_ID && p.role === 'office' && p.status === 'active')!;
    other.bankAccountFull = '112233445566';
    const form = await svc.recordForm(hr, 'officeStaff', null, GROUP_EMPLOYER_ID);
    const hire = {
      staffNo: 'PWV901',
      name: 'Twin Hire',
      jobTitle: 'HR Executive',
      branchId: form.options.branchId[0][0],
      employmentType: 'probation',
      hiredOn: TODAY,
      probationEndsOn: '2027-04-26',
      nationality: 'MY',
      idFull: '900101-14-5679',
      gender: 'F',
      dob: '1990-01-01',
      phone: '012-345 6780',
      email: 'twin@example.com',
      bankName: 'Maybank',
      bankAccountFull: '1122 3344 5566',
      basicPay: 3500,
      status: 'active',
      payReason: 'Offer letter',
    };
    const added = (await svc.saveRecord(hr, 'officeStaff', null, GROUP_EMPLOYER_ID, hire)) as Person;
    const bc = ds.payChanges.find((c) => c.personId === added.id && c.kind === 'BANK')!;
    await svc.decidePayChange(cos, bc.id, true, 'Bank letter seen');
    await expect(svc.decidePayChange(await svc.user('u-fd'), bc.id, true, 'Account checked')).rejects.toThrow(/already the salary account/);
  });

  it('catches a supplier paid into a staff account even with spaces or dashes', async () => {
    const { svc, ds } = setup();
    const ex = await svc.user('u-proc-exec');
    const staff = ds.people.find((p) => p.companyId === 'co-arsh' && p.status === 'active')!;
    staff.bankAccountFull = '5566-7788 99';
    const s = await svc.addPurSupplier(ex, 'co-arsh', {
      name: 'Shell Two',
      ssmNo: 'SSM-2',
      categories: ['OTHER'],
      bankName: 'Maybank',
      bankAccount: '5566778899',
      coiDeclared: true,
      abcAck: true,
    });
    await expect(svc.purSupplierStep(await svc.user('u-fd'), s.id, 'verify_bank', 'ok')).rejects.toThrow(/salary account/);
  });
});

describe('integrity: COI and ABC forms (T20)', () => {
  it('sets the date only with the signed form', async () => {
    const { svc } = setup();
    const ex = await svc.user('u-proc-exec');
    const s = await svc.addPurSupplier(ex, 'co-arsh', {
      name: 'Fresh Supplier',
      ssmNo: 'SSM-3',
      categories: ['OTHER'],
      bankName: 'Maybank',
      bankAccount: '1010101010',
    });
    await expect(svc.purSupplierStep(ex, s.id, 'coi', '')).rejects.toThrow(/signed conflict-of-interest/);
    const r = await svc.purSupplierStep(ex, s.id, 'coi', '', [pdf('coi')]);
    expect(r.coiDeclaredOn).toBe(TODAY);
    expect(r.coiFormIds).toHaveLength(1);
  });
});

describe('integrity: first salary (T3)', () => {
  it('holds a new staff member’s first salary until the HR Director confirms a real person', async () => {
    const now = myt('2026-12-03', '10:00');
    const { svc, ds } = setup(now);
    const base = ds.people.find((x) => x.companyId === 'co-sasa' && x.role === 'office' && x.status === 'active')!;
    const p = { ...base, id: 'pr-sasa-new1', staffNo: 'SASAO900', name: 'New Office Hire', hiredOn: '2026-12-02' };
    ds.people.push(p);
    expect((await svc.integrity.firstPayMissing('co-sasa', '2026-12', [p.id])).map((x) => x.id)).toEqual([p.id]);
    await expect(svc.integrityAct(await svc.user('u-pwvsb-hr'), 'first_pay', { personId: p.id, note: 'Seen' })).rejects.toBeInstanceOf(
      AccessDenied,
    );
    const cos = await svc.user('u-cos');
    await expect(svc.integrityAct(cos, 'first_pay', { personId: p.id, how: 'in_person', note: 'Seen him' })).rejects.toThrow(/Attach/);
    await svc.integrityAct(cos, 'first_pay', { personId: p.id, how: 'in_person', proof: [pdf('photo')], note: 'Seen in the office today' });
    expect(await svc.integrity.firstPayMissing('co-sasa', '2026-12', [p.id])).toEqual([]);
    // Staff hired before the start date are not held.
    const old = ds.people.find((x) => x.companyId === 'co-sasa' && x.role === 'office' && x.id !== p.id)!;
    expect(await svc.integrity.firstPayMissing('co-sasa', '2026-12', [old.id])).toEqual([]);
  });
});

describe('integrity: exit clearance (W1) and overpayments (W3)', () => {
  it('holds final pay while a device is still assigned, unless the HR Director releases it', async () => {
    const { svc, ds } = setup();
    const p = ds.people.find((x) => x.companyId === GROUP_EMPLOYER_ID && x.role === 'office' && x.status === 'active' && !x.leaving)!;
    (p as Dataset['people'][number]).leaving = { lastDayOn: '2026-12-05', reason: 'resigned' } as never;
    ds.itAssets[0].assignedTo = p.name;
    ds.itAssets[0].status = 'in_use';
    expect(await svc.integrity.exitBlock(p)).toMatch(/IT device/);
    await expect(svc.setFinalPay(await svc.user('u-pwvsb-hr'), p.id, { reason: 'save it' })).rejects.toThrow(/Exit clearance/);
    await expect(
      svc.integrityAct(await svc.user('u-pwvsb-hr'), 'exit.release', { personId: p.id, note: 'Laptop comes back next week' }),
    ).rejects.toBeInstanceOf(AccessDenied);
    await svc.integrityAct(await svc.user('u-cos'), 'exit.release', { personId: p.id, note: 'Laptop comes back next week by courier' });
    expect(await svc.integrity.exitBlock(p)).toBeNull();
  });

  it('records an overpayment, a signed plan and repayments', async () => {
    const { svc, ds } = setup();
    const hr = await svc.user('u-pwvsb-hr');
    const p = ds.people.find(
      (x) => x.companyId === GROUP_EMPLOYER_ID && x.role === 'office' && x.status === 'active' && x.id !== hr.personId,
    )!;
    const r = (await svc.integrityAct(hr, 'overpay.add', {
      personId: p.id,
      amount: 300,
      cause: 'Allowance paid twice in October',
      foundOn: TODAY,
    })) as { id: string };
    await expect(
      svc.integrityAct(hr, 'overpay.plan', { id: r.id, monthly: 100, fromMonth: '2026-12', agreedOn: TODAY, note: 'Agreed' }),
    ).rejects.toThrow(/Attach/);
    await svc.integrityAct(hr, 'overpay.plan', {
      id: r.id,
      monthly: 100,
      fromMonth: '2026-12',
      agreedOn: TODAY,
      proof: [pdf('agreement')],
      note: 'Agreed in writing',
    });
    const fin = await svc.user('u-fin-t1-de1');
    for (const ref of ['PS-12', 'PS-01', 'PS-02']) await svc.integrityAct(fin, 'overpay.repay', { id: r.id, amount: 100, ref, on: TODAY });
    const rec = (await svc.integrity.recs()).find((x) => x.id === r.id) as { status: string };
    expect(rec.status).toBe('repaid');
  });
});

describe('integrity: samples (T4, T13, W6)', () => {
  it('the company manager confirms a picked client slip; a slip they uploaded goes to the COO', async () => {
    const { svc, ds } = setup();
    const a = ds.clientAccounts.find((x) => x.companyId === 'co-sasa')!;
    a.workAcks = [
      {
        period: '2026-10',
        at: myt('2026-11-02', '10:00'),
        by: 'Sasa Manager (mock)',
        docId: 'ev-x',
        signer: 'Client Officer',
        signedOn: '2026-11-01',
        outcome: 'satisfied',
        comment: 'No comment written',
      } as never,
    ];
    const cm = await svc.user('u-cm-sasa');
    const pick = await svc.integrity.callbackSample('co-sasa', '2026-10');
    expect(pick.length).toBe(1);
    const own = pick[0].by === cm.name;
    if (own) {
      await expect(
        svc.integrityAct(cm, 'callback', {
          companyId: 'co-sasa',
          month: '2026-10',
          slipKey: pick[0].key,
          spokeTo: 'Client Officer, Admin',
          confirmed: true,
          note: 'Called',
        }),
      ).rejects.toThrow(/COO/);
      await svc.integrityAct(await svc.user('u-coo'), 'callback', {
        companyId: 'co-sasa',
        month: '2026-10',
        slipKey: pick[0].key,
        spokeTo: 'Client Officer, Admin',
        confirmed: false,
        note: 'Client says not signed',
      });
    } else {
      await svc.integrityAct(cm, 'callback', {
        companyId: 'co-sasa',
        month: '2026-10',
        slipKey: pick[0].key,
        spokeTo: 'Client Officer, Admin',
        confirmed: false,
        note: 'Client says not signed',
      });
    }
    expect((await svc.integrity.anomalies()).find((g) => g.key === 'samples_not_confirmed')!.items.length).toBe(1);
    await expect(
      svc.integrityAct(await svc.user('u-cm-arsh'), 'callback', {
        companyId: 'co-sasa',
        month: '2026-10',
        slipKey: pick[0].key,
        spokeTo: 'x y',
        confirmed: true,
        note: 'x',
      }),
    ).rejects.toBeInstanceOf(AccessDenied);
  });

  it('ACT draws the proof-of-life sample once a quarter; the company manager records each person', async () => {
    const { svc } = setup();
    const act = await svc.user('u-act-aud1');
    await expect(svc.integrityAct(await svc.user('u-cm-sasa'), 'headcount.start', { companyId: 'co-sasa' })).rejects.toBeInstanceOf(
      AccessDenied,
    );
    const h = (await svc.integrityAct(act, 'headcount.start', { companyId: 'co-sasa' })) as { id: string; rows: { personId: string }[] };
    expect(h.rows.length).toBeGreaterThanOrEqual(3);
    await expect(svc.integrityAct(act, 'headcount.start', { companyId: 'co-sasa' })).rejects.toThrow(/already drawn/);
    const cm = await svc.user('u-cm-sasa');
    const row = h.rows.find((r) => r.personId !== cm.personId)!;
    await expect(svc.integrityAct(cm, 'headcount.seen', { id: h.id, personId: row.personId, seen: true, note: 'Seen' })).rejects.toThrow(
      /Attach/,
    );
    await svc.integrityAct(cm, 'headcount.seen', {
      id: h.id,
      personId: row.personId,
      seen: true,
      proof: [pdf('photo')],
      note: 'Seen at the site',
    });
    await expect(
      svc.integrityAct(cm, 'headcount.seen', { id: h.id, personId: row.personId, seen: true, proof: [pdf('photo')], note: 'Again' }),
    ).rejects.toThrow(/Already/);
  });
});

describe('integrity: office code for the day (T12)', () => {
  it('flags a wrong code and a location more exact than a phone gives', async () => {
    const { svc, ds } = setup();
    const exec = ds.users.find((u) => u.role === 'admin_exec' && u.companyIds[0] === 'co-sasa')!;
    const staff = await svc.user(exec.id);
    await svc.staffSessionStart(staff);
    await expect(svc.staffEnterPlaceCode(staff, '123456')).rejects.toThrow(/not shown a code/);
    const cm = await svc.user('u-cm-sasa');
    const shown = (await svc.integrityAct(cm, 'place_code', {})) as { code: string };
    expect(shown.code).toMatch(/^\d{6}$/);
    expect(((await svc.integrityAct(cm, 'place_code', {})) as { code: string }).code).toBe(shown.code);
    const r = await svc.staffEnterPlaceCode(staff, shown.code === '000000' ? '111111' : '000000');
    expect(r.flags).toContain('PLACE_CODE_WRONG');
    await expect(svc.staffEnterPlaceCode(staff, shown.code)).rejects.toThrow(/already entered/);
    expect(await svc.integrity.clockFlags('co-sasa', '999999', 0, true)).toEqual(
      expect.arrayContaining(['GPS_TOO_EXACT', 'PLACE_CODE_WRONG']),
    );
    expect(await svc.integrity.clockFlags('co-sasa', shown.code, 12, true)).toEqual([]);
    expect(await svc.integrity.clockFlags('co-sasa', '', 12, true)).toEqual(['NO_PLACE_CODE']);
  });
});

describe('integrity: done as the CEO (T6) and the access review (W5)', () => {
  it('the Chairman reads the week of the CEO account; others do not', async () => {
    const { svc } = setup();
    const week = await svc.integrity.ceoWeek(await svc.user('u-chair'));
    expect(week.total).toBeGreaterThanOrEqual(0);
    await expect(svc.integrity.ceoWeek(await svc.user('u-it-ex2'))).rejects.toBeInstanceOf(AccessDenied);
    expect((await svc.integrity.homeItems(await svc.user('u-vchair'))).some((h) => h.tag === 'Weekly')).toBe(true);
  });

  it('the HR Director reviews each account every 90 days, never their own', async () => {
    const { svc } = setup();
    const cos = await svc.user('u-cos');
    const b = (await svc.integrityAct(cos, 'board', {})) as { access: { userId: string; due: boolean }[] };
    expect(b.access.every((x) => x.userId !== cos.id)).toBe(true);
    await svc.integrityAct(cos, 'access_review', { userId: 'u-it-ex2', outcome: 'keep', note: 'Still IT executive' });
    const after = (await svc.integrityAct(cos, 'board', {})) as { access: { userId: string; due: boolean }[] };
    expect(after.access.find((x) => x.userId === 'u-it-ex2')!.due).toBe(false);
    await expect(svc.integrityAct(cos, 'access_review', { userId: cos.id, outcome: 'keep', note: 'Mine' })).rejects.toThrow();
  });
});

describe('integrity: not installed', () => {
  it('skips every hook and refuses the steps with a plain message', async () => {
    const { svc, store, ds } = setup();
    store.hasTable = async (t: string) => t !== 'integrityRecs';
    const p = ds.people.find((x) => x.companyId === 'co-sasa' && x.role === 'office')!;
    expect(await svc.integrity.exitBlock({ ...p, leaving: { lastDayOn: '2026-12-10' } } as never)).toBeNull();
    expect(await svc.integrity.firstPayMissing('co-sasa', '2026-12', [p.id])).toEqual([]);
    await expect(svc.integrityAct(await svc.user('u-act-aud1'), 'headcount.start', { companyId: 'co-sasa' })).rejects.toThrow(
      /integrity-v1/,
    );
    expect(((await svc.integrityAct(await svc.user('u-cos'), 'board', {})) as { installed: boolean }).installed).toBe(false);
  });
});

describe('integrity: ACT lists are flags only', () => {
  it('adds the new pattern groups to the ACT list without changing anything', async () => {
    const { svc } = setup();
    const keys = (await svc.integrity.anomalies()).map((g) => g.key);
    for (const k of [
      'staff_shared_account',
      'bank_result_mismatch',
      'site_hours_big',
      'quote_links',
      'approval_pairs',
      'samples_not_confirmed',
    ])
      expect(keys).toContain(k);
  });
});

describe('integrity: big resort discounts (T17)', () => {
  it('more than 10% under the price list is entered by the Asset Director', async () => {
    const { svc, ds } = setup();
    const tc = ds.amProperties.find((p) => p.kind === 'TRAINING')!;
    const dir = await svc.user('u-asset-dir');
    const team = await svc.user('u-asset-rx1');
    await svc.amExtras.resortRates(dir, tc.id, { capacity: { ROOM: 30 }, rates: { ROOM: 100 } });
    const b = {
      propertyId: tc.id,
      type: 'ROOM',
      qty: 1,
      checkIn: '2026-12-10',
      checkOut: '2026-12-11',
      guest: 'Course guest',
      internal: true,
      billTo: 'Sasa Security Services (mock)',
    };
    await expect(svc.amExtras.bookingAdd(team, { ...b, rate: 80, discountReason: 'Long-time partner' })).rejects.toThrow(
      /Asset Director enters/,
    );
    expect(await svc.amExtras.bookingAdd(team, { ...b, rate: 92, discountReason: 'Small goodwill' })).toMatchObject({ rate: 92 });
    expect(await svc.amExtras.bookingAdd(dir, { ...b, rate: 80, discountReason: 'Director agreed with the partner' })).toMatchObject({
      rate: 80,
    });
  });
});
