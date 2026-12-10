// Staff postings, step 3 (Fauzan, 9 Dec 2026: "Some office staff have shifts and majority is office hours"): a posting
// on a shift measures that person's clock against the shift; everyone else keeps office hours. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, myt, postingShift, type StaffClock } from '../src';

const DAY = '2026-12-09';
const NEXT = '2026-12-10';
const shot = (day: string, t: string) => ({
  image: '',
  sha256: '',
  capturedAt: myt(day, t),
  receivedAt: myt(day, t),
  lat: null,
  lng: null,
  accuracyM: null,
  distanceM: null,
  face: null,
  source: 'login' as const,
});
const clock = (userId: string, inDay: string, from: string, outDay: string, to: string): StaffClock => ({
  id: `sc-shift-${userId}-${inDay}-${from}`,
  userId,
  userName: userId,
  companyId: null,
  in: shot(inDay, from),
  out: shot(outDay, to),
  flags: [],
  lastPingAt: null,
  pings: 0,
  mode: 'login',
});

describe('staff postings: shifts', () => {
  it('a night-shift posting is measured 20:00 to 08:00 the next morning; office hours stay for others', async () => {
    const ds = generateDataset({ today: DAY, now: myt(DAY, '10:00') });
    const at = { now: myt(DAY, '10:00') };
    const svc = new PrimaService(new MemoryStore(ds), () => at.now);
    const hr = await svc.user('u-pwvsb-hr');
    const p = await svc.staffPostings.propose(hr, {
      userId: 'u-it-ex2',
      placeKind: 'department',
      placeId: 'finance',
      from: DAY,
      hours: 'shift',
      shiftStart: '20:00',
      shiftEnd: '08:00',
      reason: 'Synthetic: night support',
    });
    for (const h of p.headIds.filter((x) => x !== 'u-cos').slice(0, 1))
      await svc.staffPostings.decide(await svc.user(h), { id: p.id, approve: true, note: 'Synthetic' });
    await svc.staffPostings.decide(await svc.user('u-cos'), { id: p.id, approve: true, note: 'Synthetic' });
    expect(postingShift(ds.staffPostings, 'u-it-ex2', DAY)).toEqual({ start: '20:00', end: '08:00' });
    expect(postingShift(ds.staffPostings, 'u-it-ex3', DAY)).toBeNull();
    expect((await svc.myStaffClock(await svc.user('u-it-ex2'))).shift).toEqual({ start: '20:00', end: '08:00' });

    for (const u of ['u-it-ex2', 'u-it-ex3']) ds.staffClocks = ds.staffClocks.filter((c) => !(c.userId === u && c.in.receivedAt >= DAY));
    // On time for the shift; out at 07:30 the next morning is early.
    ds.staffClocks.push(clock('u-it-ex2', DAY, '19:55', NEXT, '07:30'), clock('u-it-ex3', DAY, '08:45', DAY, '17:30'));
    at.now = myt(NEXT, '09:00');
    const board = await svc.staffClockBoard(await svc.user('u-fauzan'), DAY);
    const night = board.rows.find((r) => r.userId === 'u-it-ex2')!.hours!;
    expect(night).toMatchObject({ start: '20:00', end: '08:00', late: false, early: true });
    const office = board.rows.find((r) => r.userId === 'u-it-ex3')!.hours!;
    expect(office).toMatchObject({ start: '08:30', end: '17:30', late: true, early: false });
    // The month view counts the same way.
    const month = await svc.staffAttendanceMonth(await svc.user('u-fauzan'), DAY.slice(0, 7));
    const row = month.rows.find((r: { userId: string }) => r.userId === 'u-it-ex2')!;
    const d = row.days.find((x: { date: string }) => x.date === DAY)!;
    expect(d).toMatchObject({ mark: 'clocked', late: false, early: true });
  });
});
