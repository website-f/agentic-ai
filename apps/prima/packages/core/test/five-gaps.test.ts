// The last five gaps (Fauzan, 29 Nov 2026): acting head, split purchases, mandatory leave, keys register, lost and
// found. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, addDays, generateDataset, myt } from '../src';

const TODAY = '2026-11-30';
let n = 0;
const pdf = (name: string) => [
  {
    kind: 'document' as const,
    name: `${name}-${++n}.pdf`,
    data: `data:application/pdf;base64,${Buffer.from(`%PDF-1.4 ${name} ${n}`).toString('base64')}`,
  },
];

function fresh(today = TODAY) {
  const ds = generateDataset({ today, now: myt(today, '10:00') });
  const store = new MemoryStore(ds);
  let tick = Date.parse(myt(today, '10:00'));
  const svc = new PrimaService(store, () => new Date((tick += 1000)).toISOString());
  return { ds, store, svc, as: (id: string) => svc.user(id) };
}

describe('acting head', () => {
  it('a company head names an admin executive, who holds the head approvals for those dates only', async () => {
    const { svc, as } = fresh();
    const cm = await as('u-cm-arsh');
    await expect(svc.nameActing(cm, { actingId: 'u-cm-arsh', from: TODAY, to: TODAY, reason: 'Annual leave' })).rejects.toThrow(
      /other than yourself/,
    );
    await expect(svc.nameActing(cm, { actingId: 'u-ae-sasa', from: TODAY, to: TODAY, reason: 'Annual leave' })).rejects.toThrow(
      /only in your companies/,
    );
    await expect(svc.nameActing(cm, { actingId: 'u-bm-arsh-1', from: TODAY, to: TODAY, reason: 'Annual leave' })).rejects.toThrow(/branch/);
    await expect(
      svc.nameActing(cm, { actingId: 'u-ae-arsh', from: addDays(TODAY, -1), to: TODAY, reason: 'Annual leave' }),
    ).rejects.toThrow(/today or later/);
    await expect(
      svc.nameActing(cm, { actingId: 'u-ae-arsh', from: TODAY, to: addDays(TODAY, 30), reason: 'Annual leave' }),
    ).rejects.toThrow(/at most 30 days/);
    await expect(svc.nameActing(cm, { actingId: 'u-ae-arsh', from: TODAY, to: TODAY, reason: 'x' })).rejects.toThrow(/Say why/);
    expect((await svc.actingBoard(cm)).people.map((p) => p.id)).toEqual(expect.arrayContaining(['u-ae-arsh', 'u-ae-arsh-2']));
    const line = await svc.nameActing(cm, {
      actingId: 'u-ae-arsh',
      from: TODAY,
      to: addDays(TODAY, 4),
      reason: 'Annual leave 30 Nov to 4 Dec',
    });
    expect(line).toMatchObject({ post: 'Company Manager', grant: { role: 'company_manager' } });
    await expect(
      svc.nameActing(cm, { actingId: 'u-ae-arsh-2', from: addDays(TODAY, 2), to: addDays(TODAY, 3), reason: 'Overlap try' }),
    ).rejects.toThrow(/already have someone/);

    const acting = await as('u-ae-arsh');
    expect(acting.role).toBe('company_manager');
    expect(acting.acting).toMatchObject({ holderName: cm.name, post: 'Company Manager' });
    // The acting person cannot name another acting, or approve their own request.
    await expect(svc.nameActing(acting, { actingId: 'u-ae-arsh-2', from: TODAY, to: TODAY, reason: 'Pass it on' })).rejects.toThrow(
      /only the head/,
    );
    const other = await svc.saveExpense(
      await as('u-ae-arsh-2'),
      { kind: 'OFFICE', companyId: 'co-arsh', period: '2026-11', category: 'UTILITIES', lines: [{ item: 'Water bill', amount: 88 }] },
      pdf('bill'),
    );
    await svc.submitExpense(await as('u-ae-arsh-2'), other.id);
    expect((await svc.decideExpense(acting, other.id, 'approve', 'Checked against the bill')).headCheck).toMatchObject({
      userId: 'u-ae-arsh',
    });
    const mine = await svc.saveExpense(
      acting,
      { kind: 'OFFICE', companyId: 'co-arsh', period: '2026-11', category: 'UTILITIES', lines: [{ item: 'Phone bill', amount: 120 }] },
      pdf('phone'),
    );
    await svc.submitExpense(acting, mine.id);
    await expect(svc.decideExpense(acting, mine.id, 'approve', 'Mine')).rejects.toThrow();

    // Ended early by the head: back to the admin executive's own job.
    await expect(svc.endActing(await as('u-ae-arsh'), line.id, 'Back early')).rejects.toThrow();
    await svc.endActing(cm, line.id, 'Back early');
    expect((await as('u-ae-arsh')).role).toBe('admin_exec');
    await expect(svc.endActing(cm, line.id, 'Again')).rejects.toThrow(/already ended/);
  });

  it('a line in the future holds nothing until its first day; a department head hands over the department role', async () => {
    const { svc, as } = fresh();
    const it = await as('u-it-mgr');
    await expect(svc.nameActing(it, { actingId: 'u-ae-arsh', from: TODAY, to: TODAY, reason: 'Annual leave' })).rejects.toThrow(
      /own department/,
    );
    await svc.nameActing(it, { actingId: 'u-it-lead', from: addDays(TODAY, 1), to: addDays(TODAY, 2), reason: 'Training course' });
    expect((await as('u-it-lead')).itRole).toBe('lead');
    const later = new PrimaService(svc.store, () => myt(addDays(TODAY, 1), '09:00'));
    const lead = await later.user('u-it-lead');
    expect(lead.itRole).toBe('manager');
    expect(lead.acting?.post).toBe('IT Manager');
  });

  it('group leaders and staff who head nothing cannot name an acting', async () => {
    const { svc, as } = fresh();
    for (const id of ['u-cos', 'u-fauzan', 'u-it-ex1'])
      await expect(svc.nameActing(await as(id), { actingId: 'u-it-ex2', from: TODAY, to: TODAY, reason: 'Away on leave' })).rejects.toThrow(
        /delegation register|department head/,
      );
    expect((await svc.actingBoard(await as('u-it-ex1'))).canName).toBe(false);
  });
});

describe('purchases split to stay under the limit', () => {
  it('a second purchase of the same item within 14 days that takes the total over the limit goes to the CEO too', async () => {
    const { svc, as, ds } = fresh();
    await svc.setApprovalLimits(await as('u-fauzan'), { purchasesMax: 2000, comment: 'Small purchases' });
    const buy = async (title: string, item: string, unitPrice: number) => {
      const pr = await svc.raisePurRequest(await as('u-ae-sasa'), 'co-sasa', {
        title,
        category: 'OTHER',
        lines: [{ item, stockItemId: null, qty: 10, unitPrice }],
      } as never);
      const sups = ds.purSuppliers.filter((s) => s.companyId === 'co-sasa').slice(0, 3);
      for (const [k, s] of sups.entries())
        await svc.purStep(await as('u-proc-exec'), pr.id, 'quote', {
          supplierId: s.id,
          amount: unitPrice * 10 + k * 10,
          ref: `Q-${k}`,
          note: 'quote',
          proof: pdf(`q${unitPrice}-${k}`),
        } as never);
      await svc.purStep(await as('u-proc-exec'), pr.id, 'online', {
        source: 'Marketplace',
        ref: 'listing',
        amount: unitPrice * 10,
        proof: pdf(`online-${unitPrice}`),
      } as never);
      await svc.purStep(await as('u-proc-exec'), pr.id, 'submit', { supplierId: sups[0].id, note: 'cheapest' } as never);
      return ds.purRequests.find((x) => x.id === pr.id)!;
    };
    const a = await buy('Raincoats batch 1 (synthetic)', 'Raincoat', 150);
    expect(a.tiers).toEqual(['inventory', 'coo']);
    expect(a.splitWith ?? null).toBeNull();
    const b = await buy('Raincoats batch 2 (synthetic)', 'Raincoat', 150);
    expect(b.tiers).toEqual(['inventory', 'coo', 'ceo']);
    expect(b.splitWith).toMatchObject({ refs: [a.ref], together: 3000, limit: 2000 });
  });
});

describe('mandatory leave for money posts', () => {
  it('only the Chief of Staff sets it; the board shows who has not taken it', async () => {
    const { svc, as, ds } = fresh();
    await expect(svc.setMandatoryLeave(await as('u-fauzan'), { year: '2026', days: 5, staff: [], reason: 'Try' })).rejects.toThrow(
      /Chief of Staff/,
    );
    const cos = await as('u-cos');
    await expect(svc.setMandatoryLeave(cos, { year: '2026', days: 1, staff: [], reason: 'Money posts' })).rejects.toThrow(/3 to 15/);
    await expect(
      svc.setMandatoryLeave(cos, { year: '2026', days: 5, staff: [{ userId: 'nope', post: '' }], reason: 'Money posts' }),
    ).rejects.toThrow(/staff list/);
    const fin = ds.users.filter((u) => u.department === 'finance' && u.personId && !u.integration).slice(0, 2);
    expect(fin.length).toBe(2);
    await svc.setMandatoryLeave(cos, {
      year: '2026',
      days: 5,
      staff: fin.map((u) => ({ userId: u.id, post: 'Payments' })),
      reason: 'Money posts take a block of leave',
    });
    // Give the first one an approved 5-day block that is over.
    ds.leaveRequests.push({
      ...ds.leaveRequests[0],
      id: 'lv-ml-test',
      personId: fin[0].personId!,
      kind: 'ANNUAL',
      from: '2026-10-05',
      to: '2026-10-09',
      days: 5,
      status: 'approved',
    } as never);
    const board = await svc.mandatoryLeaveBoard(cos);
    expect(board.days).toBe(5);
    expect(board.rows.find((r) => r.userId === fin[0].id)).toMatchObject({ state: 'taken', done: 5 });
    expect(board.rows.find((r) => r.userId === fin[1].id)!.state).toBe('not_yet');
    // A listed person sees only their own line; someone not listed sees nothing.
    const own = await svc.mandatoryLeaveBoard(await as(fin[1].id));
    expect(own.rows.map((r) => r.userId)).toEqual([fin[1].id]);
    expect((await svc.mandatoryLeaveBoard(await as('u-ae-sasa'))).rows).toEqual([]);
  });
});

describe('keys register and lost and found', () => {
  it('a key is handed over, returned and reported lost with what was done; only the company keeps it', async () => {
    const { svc, as, ds } = fresh();
    const ae = await as('u-ae-sasa');
    const site = ds.sites.find((s) => s.companyId === 'co-sasa')!;
    await expect(svc.addKey(await as('u-ae-arsh'), 'co-sasa', { siteId: site.id, label: 'Main gate padlock' })).rejects.toThrow();
    const k = await svc.addKey(ae, 'co-sasa', { siteId: site.id, label: 'Main gate padlock', copies: 2 });
    await expect(svc.addKey(ae, 'co-sasa', { siteId: site.id, label: 'main gate padlock' })).rejects.toThrow(/already on the register/);
    await expect(svc.keyStep(ae, k.id, 'hand_over', { to: '' })).rejects.toThrow(/who takes/);
    expect((await svc.keyStep(ae, k.id, 'hand_over', { to: 'Synthetic guard A' })).status).toBe('out');
    await expect(svc.keyStep(ae, k.id, 'hand_over', { to: 'Someone else' })).rejects.toThrow(/is out/);
    expect((await svc.keyStep(ae, k.id, 'return')).status).toBe('in_office');
    await expect(svc.keyStep(ae, k.id, 'lost', { note: 'lost' })).rejects.toThrow(/what was done/);
    expect((await svc.keyStep(ae, k.id, 'lost', { note: 'Padlock changed, client told by phone' })).status).toBe('lost');
    const board = await svc.keysBoard(ae, 'co-sasa');
    expect(board.rows[0].key.status).toBe('lost');
    expect(board.rows[0].key.log.map((l) => l.action)).toEqual(['add', 'hand_over', 'return', 'lost']);
    await expect(svc.keysBoard(await as('u-ae-arsh'), 'co-sasa')).rejects.toThrow();
  });

  it('a found item is logged with a photo and handed back only against the signed slip', async () => {
    const { svc, as, ds } = fresh();
    const ae = await as('u-ae-sasa');
    const site = ds.sites.find((s) => s.companyId === 'co-sasa')!;
    const input = {
      siteId: site.id,
      what: 'Black wallet with IC',
      where: 'Guard house counter',
      foundOn: TODAY,
      foundBy: 'Synthetic guard B',
      keptAt: 'Company office safe',
    };
    await expect(svc.logLostItem(ae, 'co-sasa', input, [])).rejects.toThrow(/photo/);
    const item = await svc.logLostItem(ae, 'co-sasa', input, pdf('wallet'));
    expect(item).toMatchObject({ status: 'held', ref: expect.stringMatching(/^LF-/) });
    await expect(svc.closeLostItem(ae, item.id, { action: 'returned', to: 'Synthetic owner', note: 'IC matched' }, [])).rejects.toThrow(
      /signed/,
    );
    await expect(
      svc.closeLostItem(await as('u-cm-sasa'), item.id, { action: 'disposed', to: '', note: 'Too early to dispose' }),
    ).rejects.toThrow(/at least 90 days/);
    const done = await svc.closeLostItem(
      ae,
      item.id,
      { action: 'returned', to: 'Synthetic owner', note: 'IC matched the card in the wallet' },
      pdf('slip'),
    );
    expect(done.status).toBe('returned');
    await expect(
      svc.closeLostItem(ae, item.id, { action: 'returned', to: 'Synthetic owner', note: 'Again please' }, pdf('slip2')),
    ).rejects.toThrow(/already closed/);
    expect((await svc.lostBoard(ae, 'co-sasa')).rows[0].item.closed).toMatchObject({ to: 'Synthetic owner' });
    expect(ds.audit.some((a) => a.action === 'lost.returned' && a.entityId === item.id)).toBe(true);
  });
});
