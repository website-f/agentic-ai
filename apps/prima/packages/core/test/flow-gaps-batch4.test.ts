// Flow gaps batch 4 (Fauzan, 29 Nov 2026 "find any more gap then proceed then merge"). Synthetic data only.
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, addDays, generateDataset, myt } from '../src';

let n = 0;
const doc = () => ({
  kind: 'document' as const,
  name: `Paper ${++n}.pdf`,
  data: `data:application/pdf;base64,${Buffer.from(`%PDF-1.4 paper ${n}`).toString('base64')}`,
});

function fresh(today: string) {
  const ds = generateDataset({ today, now: myt(today, '10:00') });
  const store = new MemoryStore(ds);
  let tick = Date.parse(myt(today, '10:00'));
  return { ds, store, svc: new PrimaService(store, () => new Date((tick += 1000)).toISOString()) };
}

describe('flow gaps batch 4: the way back', () => {
  it('a trip is withdrawn while waiting or cancelled once approved, never by someone else and never once claimed', async () => {
    const { svc } = fresh('2026-10-26');
    const cm = await svc.user('u-cm-inas');
    const cos = await svc.user('u-cos');
    const a = await svc.requestTrip(cm, { date: '2026-10-28', destination: 'Client site, Seremban', purpose: 'Quarterly client review' });
    await expect(svc.callOffTrip(cos, a.id, 'Not needed')).rejects.toThrow();
    await expect(svc.callOffTrip(cm, a.id, '')).rejects.toThrow(/Say why/);
    expect(await svc.callOffTrip(cm, a.id, 'Meeting moved online')).toMatchObject({
      status: 'withdrawn',
      called: expect.objectContaining({ reason: 'Meeting moved online' }),
    });
    await expect(svc.decideTrip(cos, a.id, true, 'ok')).rejects.toThrow(/already decided/);
    const b = await svc.requestTrip(cm, { date: '2026-10-29', destination: 'Client site, Klang', purpose: 'Site audit with client' });
    await svc.decideTrip(cos, b.id, true, 'Needed for the audit');
    expect((await svc.callOffTrip(cm, b.id, 'Client postponed the audit')).status).toBe('cancelled');
    await expect(svc.callOffTrip(cm, b.id, 'Again')).rejects.toThrow(/waiting or approved/);
  });

  it('an office request is withdrawn by the person who prepared it before the final approval', async () => {
    const { svc } = fresh('2026-10-26');
    const [ae, cm, cos] = await Promise.all(['u-ae-arsh', 'u-cm-arsh', 'u-cos'].map((id) => svc.user(id)));
    const r = await svc.saveExpense(
      ae,
      { kind: 'OFFICE', companyId: 'co-arsh', period: '2026-10', category: 'UTILITIES', lines: [{ item: 'Electricity', amount: 412.5 }] },
      [doc()],
    );
    await svc.submitExpense(ae, r.id);
    expect((await svc.expenseBoard(ae)).requests.find((x) => x.id === r.id)!.canWithdraw).toBe(true);
    await expect(svc.withdrawExpense(cm, r.id, 'Not mine')).rejects.toThrow();
    const w = await svc.withdrawExpense(ae, r.id, 'Bill was paid by the landlord');
    expect(w).toMatchObject({ status: 'withdrawn', withdrawn: expect.objectContaining({ reason: 'Bill was paid by the landlord' }) });
    await expect(svc.decideExpense(cm, r.id, 'approve', 'ok')).rejects.toThrow();
    await expect(svc.withdrawExpense(ae, r.id, 'Again')).rejects.toThrow(/already withdrawn/);
    expect((await svc.expenseBoard(cos)).requests.find((x) => x.id === r.id)!.canCos).toBe(false);
  });

  it('an arms request is withdrawn before the company authorises it, and not after', async () => {
    const { svc } = fresh('2026-10-26');
    const gm = await svc.user('u-gm-sasa');
    const arms = await svc.user('u-pwvsb-arms');
    const cm = await svc.user('u-cm-sasa');
    const a = await svc.raiseArmsRequest(gm, {
      companyId: 'co-sasa',
      kind: 'ACQUIRE',
      title: 'Buy cartridges (synthetic)',
      note: 'Synthetic',
      quantity: 400,
      estCost: 1200,
    });
    await expect(svc.armsRequestStep(arms, a.id, 'withdraw', 'Not ours to withdraw')).rejects.toThrow();
    await expect(svc.armsRequestStep(gm, a.id, 'withdraw', 'no')).rejects.toThrow(/Say why/);
    await svc.armsRequestStep(gm, a.id, 'withdraw', 'Range booking cancelled');
    const w = (await svc.store.get('armsRequests', a.id))!;
    expect(w.state).toBe('closed');
    expect(w.log!.at(-1)).toMatchObject({
      action: 'withdraw',
      reason: expect.stringMatching(/Range booking cancelled; withdrawn before authorisation/),
    });
    const b = await svc.raiseArmsRequest(gm, {
      companyId: 'co-sasa',
      kind: 'ACQUIRE',
      title: 'Buy cartridges again (synthetic)',
      note: 'Synthetic',
      quantity: 400,
      estCost: 1200,
    });
    const dealer = (await svc.store.list('armsSuppliers', {}))[0];
    await svc.armsRequestStep(arms, b.id, 'pass', 'Checked', dealer ? { supplierId: dealer.id } : {});
    // The company manager may withdraw at its own authorisation step too.
    await svc.armsRequestStep(cm, b.id, 'withdraw', 'Budget moved to next quarter');
    expect((await svc.store.get('armsRequests', b.id))!.state).toBe('closed');
  });

  it('a closed client complaint is opened again when the client says it is not fixed, keeping the earlier answer', async () => {
    const { svc, store } = fresh('2026-11-02');
    const om = await svc.user('u-om-klang');
    const acct = (await svc.clientBoard(om)).accounts.find((a) => a.canAct && a.stage === 'active')!;
    await store.update('clientAccounts', acct.id, { complaints: [] });
    await svc.clientComplaint(om, acct.id, { from: 'Synthetic PIC', via: 'call', what: 'Gate left open at night' });
    const id = (await store.get('clientAccounts', acct.id))!.complaints![0].id;
    await expect(svc.reopenClientComplaint(om, acct.id, id, { via: 'call', reason: 'Still open last night' })).rejects.toThrow(
      /still open/,
    );
    await svc.resolveClientComplaint(om, acct.id, id, 'Guard briefed; gate check added to patrol');
    await expect(svc.reopenClientComplaint(om, acct.id, id, { via: 'fax', reason: 'Still open last night' })).rejects.toThrow(
      /how the client/,
    );
    await svc.reopenClientComplaint(om, acct.id, id, { via: 'email', reason: 'Gate found open again on Friday night' });
    const c = (await store.get('clientAccounts', acct.id))!.complaints![0];
    expect(c.resolvedAt).toBeNull();
    expect(c.reopened).toEqual([
      expect.objectContaining({
        via: 'email',
        earlier: expect.objectContaining({ resolution: 'Guard briefed; gate check added to patrol' }),
      }),
    ]);
    // It can be resolved again.
    await svc.resolveClientComplaint(om, acct.id, id, 'Gate alarm fitted; client checked it');
    expect((await store.get('clientAccounts', acct.id))!.complaints![0].resolvedAt).toBeTruthy();
  });
});

describe('flow gaps batch 4: the hand-offs', () => {
  it('ending a contract takes the published shifts after its last day off the roster', async () => {
    const { ds, store, svc } = fresh('2026-10-31');
    const c = ds.contracts.find(
      (x) =>
        x.state === 'active' &&
        x.endOn > '2026-12-31' &&
        x.siteIds.length > 0 &&
        !ds.contracts.some((y) => y.id !== x.id && y.siteIds.some((s) => x.siteIds.includes(s))),
    )!;
    const siteId = c.siteIds[0];
    const tmpl = ds.shifts.find((s) => s.siteId === siteId) ?? ds.shifts[0];
    const shift = (id: string, date: string, status: 'draft' | 'published') => ({
      ...tmpl,
      id,
      siteId,
      companyId: c.companyId,
      date,
      start: myt(date, '08:00'),
      end: myt(date, '20:00'),
      status,
    });
    await store.insert('shifts', shift('sh-test-before', '2026-10-31', 'published'));
    await store.insert('shifts', shift('sh-test-after', addDays('2026-10-31', 3), 'published'));
    const cm = ds.users.find((u) => u.role === 'company_manager' && u.companyIds.includes(c.companyId))!;
    await svc.contractStep(cm, c.id, 'terminate', 'Client ended the service (synthetic)');
    expect((await store.get('shifts', 'sh-test-after'))!.status).toBe('draft');
    expect((await store.get('shifts', 'sh-test-before'))!.status).toBe('published');
    const ended = (await store.get('contracts', c.id))!;
    expect(ended.rosterCleared).toMatchObject({ after: '2026-10-31', siteIds: expect.arrayContaining([siteId]) });
    expect(ended.rosterCleared!.count).toBeGreaterThanOrEqual(1);
    expect((await store.list('audit', {})).some((a) => a.action === 'roster.contract_end' && a.entityId === c.id)).toBe(true);
  });

  it('a hired applicant pre-fills the new staff record and is linked when it is saved (3 Dec 2026)', async () => {
    const { svc, store } = fresh('2026-10-26');
    const hr = await svc.user('u-pwvsb-hr');
    const cm = await svc.user('u-cm-arsh');
    const v = await svc.raiseVacancy(cm, {
      companyId: 'co-arsh',
      title: 'Synthetic clerk',
      department: 'Admin',
      headcount: 1,
      reason: 'Synthetic vacancy',
      payFrom: 1800,
      payTo: 2100,
      category: 'staff',
    });
    await svc.vacancyStep(await svc.user('u-fauzan'), v.id, 'ceo_approve', 'Approved');
    await svc.vacancyStep(cm, v.id, 'sign', 'Signed');
    const a = await svc.addApplicant(hr, v.id, {
      name: 'Synthetic joiner',
      email: 'joiner@example.test',
      source: 'other',
      appliedOn: '2026-10-26',
    });
    const form = await svc.recordForm(hr, 'officeStaff', null, 'co-arsh');
    const hire = {
      staffNo: 'ARS-SYN-77',
      name: 'Synthetic joiner',
      jobTitle: 'Synthetic clerk',
      branchId: form.options.branchId[0][0],
      employmentType: 'permanent',
      hiredOn: '2026-11-01',
      nationality: 'MY',
      idFull: '900101-14-5679',
      gender: 'F',
      dob: '1990-01-01',
      email: 'joiner@example.test',
      phone: '012-345 6780',
      bankName: 'Maybank',
      bankAccountFull: '1122 3344 5567',
      basicPay: 2000,
      payReason: 'Offer letter',
      status: 'active',
      fromApplicantId: a.id,
    };
    // Not hired yet: refused, nothing saved.
    await expect(svc.saveRecord(hr, 'officeStaff', null, 'co-arsh', hire)).rejects.toThrow(/hired applicant/);
    for (const st of ['shortlisted', 'interview', 'offered', 'hired'] as const)
      await svc.applicantStep(hr, a.id, st, st === 'interview' ? '' : 'Synthetic', st === 'interview' ? '2026-10-28T02:00:00Z' : undefined);
    const p = (await svc.saveRecord(hr, 'officeStaff', null, 'co-arsh', hire)) as { id: string };
    expect((await store.get('applicants', a.id))!.joined).toMatchObject({ personId: p.id, staffNo: 'ARS-SYN-77', startOn: '2026-11-01' });
    await expect(
      svc.saveRecord(hr, 'officeStaff', null, 'co-arsh', { ...hire, staffNo: 'ARS-SYN-78', idFull: '900101-14-5670' }),
    ).rejects.toThrow(/waiting for a staff record/);
  });

  it('a hired applicant is linked to the staff record HR added, once', async () => {
    const { ds, store, svc } = fresh('2026-10-26');
    const hr = await svc.user('u-pwvsb-hr');
    const cm = await svc.user('u-cm-arsh');
    const v = await svc.raiseVacancy(cm, {
      companyId: 'co-arsh',
      title: 'Synthetic clerk',
      department: 'Admin',
      headcount: 1,
      reason: 'Synthetic vacancy',
      payFrom: 1800,
      payTo: 2100,
      category: 'staff',
    });
    await svc.vacancyStep(await svc.user('u-fauzan'), v.id, 'ceo_approve', 'Approved');
    await svc.vacancyStep(cm, v.id, 'sign', 'Signed');
    const a = await svc.addApplicant(hr, v.id, {
      name: 'Synthetic person',
      email: 'synthetic@example.test',
      source: 'other',
      appliedOn: '2026-10-26',
    });
    const p = ds.people.find((x) => x.companyId === 'co-arsh' && x.status !== 'left')!;
    await expect(svc.linkHiredApplicant(hr, a.id, { personId: p.id, startOn: '2026-11-01' })).rejects.toThrow(/Only a hired/);
    await svc.applicantStep(hr, a.id, 'shortlisted', '');
    await svc.applicantStep(hr, a.id, 'interview', '', '2026-10-28T02:00:00Z');
    await svc.applicantStep(hr, a.id, 'offered', 'Synthetic offer');
    await svc.applicantStep(hr, a.id, 'hired', 'Synthetic acceptance');
    expect((await svc.vacancies(hr)).rows.find((r) => r.id === v.id)!.hiredNotJoined).toBe(1);
    expect((await svc.applicants(hr, v.id)).rows[0].canLink).toBe(true);
    const other = ds.people.find((x) => x.companyId !== 'co-arsh')!;
    await expect(svc.linkHiredApplicant(hr, a.id, { personId: other.id, startOn: '2026-11-01' })).rejects.toThrow(/same employer/);
    await expect(svc.linkHiredApplicant(cm, a.id, { personId: p.id, startOn: '2026-11-01' })).rejects.toThrow();
    await expect(svc.linkHiredApplicant(hr, a.id, { staffNo: 'NOPE-0', startOn: '2026-11-01' })).rejects.toThrow(/staff number/);
    const linked = await svc.linkHiredApplicant(hr, a.id, { staffNo: p.staffNo, startOn: '2026-11-01' });
    expect(linked.joined).toMatchObject({ personId: p.id, staffNo: p.staffNo, startOn: '2026-11-01' });
    expect((await svc.vacancies(hr)).rows.find((r) => r.id === v.id)!.hiredNotJoined).toBe(0);
    await expect(svc.linkHiredApplicant(hr, a.id, { personId: p.id, startOn: '2026-11-01' })).rejects.toThrow(/already linked/);
    expect((await store.list('audit', {})).some((x) => x.action === 'hr.applicant_joined')).toBe(true);
  });
});
