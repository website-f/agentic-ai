// Agentic Office (P219): HR's staff clock list: closed accounts are nobody to wait for, no photo comes with the list, one
// person's month, and who may see whose face. Synthetic mock data only.
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, myt, type StaffClock, type StaffFace } from '../src';

const TODAY = '2026-10-26'; // a Monday
const PHOTO = 'data:image/jpeg;base64,' + btoa('today');
const shot = (day: string, t: string, image = '') => ({
  image,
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
const clock = (userId: string, day: string, from: string, to: string | null, more: Partial<StaffClock> = {}): StaffClock => ({
  id: `sc-list-${userId}-${day}`,
  userId,
  userName: userId,
  companyId: null,
  in: shot(day, from),
  out: to ? shot(day, to) : null,
  flags: [],
  lastPingAt: null,
  pings: 0,
  mode: 'login',
  ...more,
});

function setup() {
  const ds = generateDataset({ today: TODAY, now: myt(TODAY, '12:00') });
  ds.staffClocks = ds.staffClocks.filter((c) => !c.userId.startsWith('u-it-'));
  ds.staffClocks.push(
    clock('u-it-ex1', '2026-10-20', '08:20', '17:35'),
    clock('u-it-ex1', TODAY, '08:50', null, { faceCheck: shot(TODAY, '08:51', PHOTO) }),
  );
  return { ds, svc: new PrimaService(new MemoryStore(ds), () => myt(TODAY, '12:00')) };
}

describe('HR staff clock list', () => {
  it('leaves closed accounts out from the day they closed, unless they clocked in that day', async () => {
    const { ds, svc } = setup();
    const hr = await svc.user('u-pwvsb-hr');
    const ids = async (day?: string) => (await svc.staffClockBoard(hr, day)).rows.map((r) => r.userId);
    expect(await ids()).toEqual(expect.arrayContaining(['u-it-ex1', 'u-it-ex2', 'u-it-ex3']));
    const at = (id: string) => ds.users.findIndex((u) => u.id === id);
    ds.users[at('u-it-ex2')] = { ...ds.users[at('u-it-ex2')], accessClosedFrom: '2026-10-22' };
    ds.users[at('u-it-ex1')] = { ...ds.users[at('u-it-ex1')], accessClosedFrom: TODAY };
    const after = new PrimaService(new MemoryStore(ds), () => myt(TODAY, '12:00'));
    const board = async (day?: string) => (await after.staffClockBoard(hr, day)).rows.map((r) => r.userId);
    expect(await board()).not.toContain('u-it-ex2');
    expect(await board()).toContain('u-it-ex1'); // closed today, after they clocked in
    expect(await board('2026-10-21')).toContain('u-it-ex2'); // still open then
    const month = (await after.staffAttendanceMonth(hr, '2026-10')).rows.map((r) => r.userId);
    expect(month).toContain('u-it-ex1');
    expect(month).not.toContain('u-it-ex2'); // closed, and no clock in the month
  });

  it('comes without photos, with the department, leave and the last clock-in ever', async () => {
    const { ds, svc } = setup();
    const ex3 = ds.users.find((u) => u.id === 'u-it-ex3')!;
    if (ex3.personId)
      ds.leaveRequests.push({
        ...ds.leaveRequests[0],
        id: 'lv-list',
        personId: ex3.personId,
        from: TODAY,
        to: TODAY,
        status: 'approved',
        kind: 'ANNUAL',
      });
    const b = await svc.staffClockBoard(await svc.user('u-pwvsb-hr'));
    const one = b.rows.find((r) => r.userId === 'u-it-ex1')!;
    expect(one.clock!.faceCheck!.image).toBe('');
    expect(JSON.stringify(b)).not.toContain(PHOTO);
    expect(one).toMatchObject({ department: 'IT', status: 'in', daysClocked: 2, lastClock: myt(TODAY, '08:50') });
    const none = b.rows.find((r) => r.userId === 'u-it-ex3')!;
    expect(none).toMatchObject({ status: 'not_in', lastClock: null, daysClocked: 0 });
    if (ex3.personId) expect(none.leave).toBe('ANNUAL');
    // the record itself still has the photo, for the spot check
    expect((await svc.staffClockDetail(await svc.user('u-pwvsb-hr'), one.clock!.id)).clock.faceCheck!.image).toBe(PHOTO);
  });

  it("opens one person's month for the people who see the board, and nobody else", async () => {
    const { svc } = setup();
    const hr = await svc.user('u-pwvsb-hr');
    const p = await svc.staffClockPerson(hr, 'u-it-ex1', '2026-10');
    expect(p.clocks.map((c) => c.in.receivedAt)).toEqual([myt(TODAY, '08:50'), myt('2026-10-20', '08:20')]);
    expect(p.ever).toEqual({ userId: 'u-it-ex1', first: myt('2026-10-20', '08:20'), last: myt(TODAY, '08:50'), days: 2 });
    expect(p.totals.clockedDays).toBe(p.days.filter((d) => d.mark === 'clocked').length);
    expect(p.reviewsFaces).toBe(true);
    await expect(svc.staffClockPerson(await svc.user('u-cm-sasa'), 'u-it-ex1', '2026-10')).rejects.toThrow();
    await expect(svc.staffClockPerson(await svc.user('u-it-ex2'), 'u-it-ex1', '2026-10')).rejects.toThrow();
    await expect(svc.staffClockPerson(hr, 'nobody', '2026-10')).rejects.toThrow();
  });

  it('gives registered faces only to the people who review them, and only of staff they see', async () => {
    const { ds } = setup();
    const ex1 = ds.users.find((u) => u.id === 'u-it-ex1')!;
    const face = {
      id: 'p-x',
      personId: ex1.personId ?? 'p-x',
      userId: ex1.id,
      companyId: 'pwvsb',
      descriptor: [],
      photo: PHOTO,
      status: 'approved',
    } as unknown as StaffFace;
    ds.staffFaces = [...(ds.staffFaces ?? []), face, { ...face, id: 'p-y', userId: 'u-it-ex2', status: 'pending' }];
    const svc = new PrimaService(new MemoryStore(ds), () => myt(TODAY, '12:00'));
    const ask = ['u-it-ex1', 'u-it-ex2', 'nobody'];
    expect(await svc.staffClockFaces(await svc.user('u-pwvsb-hr'), ask)).toEqual([{ userId: 'u-it-ex1', image: PHOTO }]);
    expect(await svc.staffClockFaces(await svc.user('u-it-mgr'), ask)).toEqual([]); // sees the IT clock, not the registered faces
    expect(await svc.staffClockFaces(await svc.user('u-cm-sasa'), ask)).toEqual([]);
    await expect(svc.staffClockFaces(await svc.user('u-it-ex3'), ask)).rejects.toThrow();
  });
});
