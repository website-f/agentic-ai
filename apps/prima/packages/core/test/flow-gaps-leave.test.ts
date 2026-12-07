import { describe, expect, it } from 'vitest';
import { generateDataset, MemoryStore, PrimaService, myt } from '../src';
import type { LeaveRequest } from '../src/types';

// Flow gap 1 (Fauzan, 28 Nov 2026 "All 9 gaps"): leave can be withdrawn, cancelled before it starts, or cut short.
const today = '2026-11-07',
  now = myt(today, '10:00');

function fixture() {
  const ds = generateDataset({ today, now, daysBack: 2 });
  const person = ds.people.find((p) => p.companyId === 'co-sasa' && p.role === 'guard' && p.status === 'active')!;
  person.hiredOn = '2026-01-01';
  ds.leaveRequests = ds.leaveRequests.filter((q) => q.personId !== person.id);
  const add = (
    id: string,
    kind: LeaveRequest['kind'],
    days: number,
    from: string,
    to: string,
    status: LeaveRequest['status'] = 'approved',
  ) => {
    const q = {
      id,
      personId: person.id,
      companyId: person.companyId,
      kind,
      days,
      from,
      to,
      status,
      proofIds: [],
      requestedAt: now,
      requestedBy: 'Synthetic',
      reason: 'Synthetic request',
      via: 'company',
      decidedBy: status === 'pending' ? null : 'Synthetic OM',
      decidedAt: status === 'pending' ? null : now,
      decisionNote: null,
    } as LeaveRequest;
    ds.leaveRequests.push(q);
    return q;
  };
  const store = new MemoryStore(ds);
  const svc = new PrimaService(store, () => now);
  const actorId = ds.users.find((u) => u.branchId === person.branchId)?.id ?? 'u-fauzan';
  return { ds, person, add, store, svc, actorId };
}

describe('flow gap 1: change leave after it was sent', () => {
  it('cancels approved leave before it starts, with the reason, and the days stop counting', async () => {
    const f = fixture();
    f.add('a', 'ANNUAL', 3, '2026-11-20', '2026-11-22');
    const actor = await f.svc.user(f.actorId);
    const before = (await f.svc.guardProfile(actor, f.person.id)).leave.balances.annual.taken;
    await expect(f.svc.changeLeave(actor, 'a', 'cancelled', { note: '' })).rejects.toThrow('reason');
    const q = await f.svc.changeLeave(actor, 'a', 'cancelled', { note: 'Client asked for him on those days' });
    expect(q.status).toBe('cancelled');
    expect(q.changes?.[0]).toMatchObject({ kind: 'cancelled', before: { to: '2026-11-22', days: 3, status: 'approved' } });
    expect((await f.svc.guardProfile(actor, f.person.id)).leave.balances.annual.taken).toBe(before - 3);
    expect((await f.store.list('audit')).some((a) => a.action === 'leave.cancel' && a.entityId === f.person.id)).toBe(true);
    await expect(f.svc.changeLeave(actor, 'a', 'cancelled', { note: 'Again' })).rejects.toThrow();
  });

  it('cuts leave short from the day the person came back, never giving back days already taken', async () => {
    const f = fixture();
    f.add('b', 'ANNUAL', 8, '2026-11-05', '2026-11-12');
    const actor = await f.svc.user(f.actorId);
    await expect(f.svc.changeLeave(actor, 'b', 'cancelled', { note: 'Called back' })).rejects.toThrow('started');
    await expect(f.svc.changeLeave(actor, 'b', 'cut_short', { note: 'Called back', lastDay: '2026-11-05' })).rejects.toThrow('yesterday');
    await expect(f.svc.changeLeave(actor, 'b', 'cut_short', { note: 'Called back', lastDay: '2026-11-12' })).rejects.toThrow('between');
    const q = await f.svc.changeLeave(actor, 'b', 'cut_short', { note: 'Called back for an event', lastDay: '2026-11-07' });
    expect(q).toMatchObject({ status: 'approved', to: '2026-11-07', days: 3 });
    expect(q.changes?.[0]).toMatchObject({
      kind: 'cut_short',
      before: { to: '2026-11-12', days: 8 },
      after: { to: '2026-11-07', days: 3 },
    });
  });

  it('withdraws only a waiting request, and only by someone who may ask for that leave', async () => {
    const f = fixture();
    f.add('c', 'ANNUAL', 2, '2026-11-20', '2026-11-21', 'pending');
    f.add('d', 'ANNUAL', 2, '2026-11-24', '2026-11-25');
    const actor = await f.svc.user(f.actorId);
    const outsider = await f.svc.user('u-cm-inas');
    await expect(f.svc.changeLeave(outsider, 'c', 'withdrawn', { note: 'Not mine' })).rejects.toThrow();
    await expect(f.svc.changeLeave(actor, 'd', 'withdrawn', { note: 'Plans changed' })).rejects.toThrow('waiting');
    const list = await f.svc.leaveRequests(actor, { status: 'all' });
    expect(list.rows.find((r) => r.request.id === 'c')?.canChange).toEqual({ withdraw: true, cancel: false, cutShort: false });
    expect(list.rows.find((r) => r.request.id === 'd')?.canChange).toEqual({ withdraw: false, cancel: true, cutShort: false });
    expect((await f.svc.changeLeave(actor, 'c', 'withdrawn', { note: 'Plans changed' })).status).toBe('cancelled');
    expect((await f.svc.leaveRequests(actor)).rows.some((r) => r.request.id === 'c')).toBe(false);
  });

  it('office staff withdraw their own request; a colleague cannot', async () => {
    const ds = generateDataset({ today, now, daysBack: 2 });
    const staff = ds.users.filter(
      (u) => u.department === 'it' && u.personId && ds.people.some((p) => p.id === u.personId && p.role === 'office'),
    );
    const [asker, colleague] = staff;
    const store = new MemoryStore(ds),
      svc = new PrimaService(store, () => now);
    const q = await svc.requestLeave(asker, {
      personId: asker.personId!,
      kind: 'ANNUAL',
      from: '2026-11-16',
      to: '2026-11-17',
      reason: 'Family matter',
    });
    if (colleague) await expect(svc.changeLeave(colleague, q.id, 'withdrawn', { note: 'Not mine' })).rejects.toThrow();
    const w = await svc.changeLeave(asker, q.id, 'withdrawn', { note: 'Trip called off' });
    expect(w.status).toBe('cancelled');
    // A withdrawn request cannot be decided afterwards.
    await expect(svc.decideLeave(await svc.user('u-pwvsb-hr'), q.id, true, 'Cover arranged')).rejects.toThrow();
  });
});
