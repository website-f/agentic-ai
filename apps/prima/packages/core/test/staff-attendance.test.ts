import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, myt, staffMonthCsv, staffMonthDay, staffMonthTotals, type StaffClock } from '../src';

// Staff attendance for a month (Fauzan, 2 Dec 2026, plan step 2). Synthetic mock data only.
const TODAY = '2026-10-26'; // a Monday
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
const clock = (userId: string, day: string, from: string, to: string | null): StaffClock => ({
  id: `sc-month-${userId}-${day}-${from}`,
  userId,
  userName: userId,
  companyId: null,
  in: shot(day, from),
  out: to ? shot(day, to) : null,
  flags: [],
  lastPingAt: null,
  pings: 0,
  mode: 'login',
});
const hours = { workedMin: 480, late: false, lateMin: 0, early: false, longBreak: false };

describe('staffMonthDay: one day cell', () => {
  it('puts holidays and rest days first, then leave, then the clock, then home, then No record', () => {
    expect(staffMonthDay({ date: '2026-10-20', today: TODAY, holiday: 'Deepavali', leaveKind: 'ANNUAL', home: false, hours }).mark).toBe(
      'holiday',
    );
    expect(staffMonthDay({ date: '2026-10-24', today: TODAY, holiday: null, leaveKind: null, home: false, hours: null }).mark).toBe('rest'); // Saturday
    expect(staffMonthDay({ date: '2026-10-21', today: TODAY, holiday: null, leaveKind: 'SICK', home: false, hours }).mark).toBe('leave');
    expect(staffMonthDay({ date: '2026-10-21', today: TODAY, holiday: null, leaveKind: null, home: true, hours }).mark).toBe('clocked');
    expect(staffMonthDay({ date: '2026-10-21', today: TODAY, holiday: null, leaveKind: null, home: true, hours: null }).mark).toBe('home');
    expect(staffMonthDay({ date: '2026-10-21', today: TODAY, holiday: null, leaveKind: null, home: false, hours: null }).mark).toBe(
      'no_record',
    );
    expect(staffMonthDay({ date: TODAY, today: TODAY, holiday: null, leaveKind: null, home: false, hours: null }).mark).toBe('today');
    expect(staffMonthDay({ date: '2026-10-27', today: TODAY, holiday: null, leaveKind: null, home: false, hours: null }).mark).toBe(
      'future',
    );
  });

  it('counts the totals; a no-record day is counted on its own, never as leave or absence', () => {
    const days = [
      staffMonthDay({
        date: '2026-10-19',
        today: TODAY,
        holiday: null,
        leaveKind: null,
        home: false,
        hours: { ...hours, late: true, lateMin: 12 },
      }),
      staffMonthDay({ date: '2026-10-21', today: TODAY, holiday: null, leaveKind: 'ANNUAL', home: false, hours: null }),
      staffMonthDay({ date: '2026-10-22', today: TODAY, holiday: null, leaveKind: null, home: false, hours: null }),
      staffMonthDay({ date: '2026-10-23', today: TODAY, holiday: null, leaveKind: null, home: true, hours: null }),
    ];
    expect(staffMonthTotals(days)).toEqual({
      clockedDays: 1,
      late: 1,
      early: 0,
      longBreak: 0,
      leaveDays: 1,
      homeDays: 1,
      noRecordDays: 1,
      workedMin: 480,
    });
  });

  it('writes a CSV with one column per day and guards against spreadsheet formulas', () => {
    const days = [
      staffMonthDay({ date: '2026-10-01', today: TODAY, holiday: null, leaveKind: null, home: false, hours: { ...hours, early: true } }),
    ];
    const csv = staffMonthCsv('2026-10', [{ name: '=cmd', title: null, company: 'Sasa', days, totals: staffMonthTotals(days) }]);
    const [head, line] = csv.trim().split('\n');
    expect(head.split(',')).toHaveLength(3 + 31 + 8);
    expect(line.startsWith("'=cmd,")).toBe(true);
    expect(line).toContain('C early');
  });
});

describe('staffAttendanceMonth: who sees it', () => {
  const setup = () => {
    const ds = generateDataset({ today: TODAY, now: myt(TODAY, '18:00') });
    ds.staffClocks = ds.staffClocks.filter((c) => c.userId !== 'u-it-ex3');
    ds.staffClocks.push(clock('u-it-ex3', '2026-10-19', '08:45', '17:30'), clock('u-it-ex3', '2026-10-20', '08:20', null));
    return { ds, svc: new PrimaService(new MemoryStore(ds), () => myt(TODAY, '18:00')) };
  };

  it('central HR sees every office person, with late days, open clocks counted to the day end only, and no-record days', async () => {
    const { svc } = setup();
    const m = await svc.staffAttendanceMonth(await svc.user('u-pwvsb-hr'), '2026-10');
    expect(m.dates).toHaveLength(31);
    const row = m.rows.find((r) => r.userId === 'u-it-ex3')!;
    const d19 = row.days.find((d) => d.date === '2026-10-19')!;
    expect(d19.mark).toBe('clocked');
    expect(d19.late).toBe(true);
    const d20 = row.days.find((d) => d.date === '2026-10-20')!;
    expect(d20.workedMin).toBeLessThanOrEqual(16 * 60); // an open clock stops at the day end, not at now
    expect(row.days.find((d) => d.date === '2026-10-22')!.mark).toBe('no_record');
    expect(row.totals.noRecordDays).toBeGreaterThan(0);
    // Guards are never on the list: they clock on the site device.
    expect(m.rows.every((r) => !r.userId.startsWith('u-guard'))).toBe(true);
  });

  it('a company manager sees only their own companies; the IT Manager sees the IT team, view only', async () => {
    const { svc } = setup();
    const cm = await svc.user('u-cm-sasa');
    const cmMonth = await svc.staffAttendanceMonth(cm, '2026-10');
    expect(cmMonth.rows.every((r) => r.company !== 'PWVSB (central)')).toBe(true);
    const it = await svc.staffAttendanceMonth(await svc.user('u-it-mgr'), '2026-10');
    expect(it.viewOnly).toBe(true);
    expect(it.rows.some((r) => r.userId === 'u-it-ex3')).toBe(true);
  });

  it('refuses anyone else and a future month', async () => {
    const { svc } = setup();
    await expect(svc.staffAttendanceMonth(await svc.user('u-it-ex3'), '2026-10')).rejects.toThrow();
    await expect(svc.staffAttendanceMonth(await svc.user('u-pwvsb-hr'), '2026-12')).rejects.toThrow(/this month or an earlier/);
  });
});
