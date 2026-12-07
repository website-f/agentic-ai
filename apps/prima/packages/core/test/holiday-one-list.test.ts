// One holiday list, different counts (Fauzan, 3 Dec 2026). Synthetic dates only.
import { describe, expect, it } from 'vitest';
import { RULES, groupDaysFor, guardHolidayCount, holidayListCheck } from '../src';

const days = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ date: `2027-01-${String(i + 1).padStart(2, '0')}`, label: `Holiday ${i + 1}` }));

describe('guard holiday count per state', () => {
  const by = RULES.guardPublicHolidays.value.byState;
  it('peninsular guards keep exactly 11; Sabah at least 15 and Sarawak at least 18 (4 Dec 2026)', () => {
    expect(guardHolidayCount('Selangor', by)).toEqual({ exact: 11, min: 11 });
    expect(guardHolidayCount(null, by)).toEqual({ exact: 11, min: 11 });
    expect(guardHolidayCount('sabah', by)).toEqual({ exact: null, min: 15 });
    expect(guardHolidayCount('Sarawak', by)).toEqual({ exact: null, min: 18 });
    expect(guardHolidayCount('Sarawak', { Sarawak: null })).toEqual({ exact: null, min: 11 });
    expect(holidayListCheck(2027, days(12), guardHolidayCount('Selangor', by)).refuse).toMatch(/exactly 11/);
    expect(holidayListCheck(2027, days(15), guardHolidayCount('Sabah', by)).refuse).toBeNull();
    expect(holidayListCheck(2027, days(14), guardHolidayCount('Sabah', by)).refuse).toMatch(/at least 15/);
    expect(holidayListCheck(2027, days(17), guardHolidayCount('Sarawak', by)).refuse).toMatch(/at least 18/);
    expect(holidayListCheck(2027, days(19), guardHolidayCount('Sarawak', by)).refuse).toBeNull();
  });

  it('Sarawak lists are checked for Sarawak Independence Day under the Ordinance', () => {
    const sw = holidayListCheck(2027, days(18), guardHolidayCount('Sarawak', by), 'Sarawak').flags;
    expect(sw.some((f) => /Sarawak Independence Day/.test(f) && /six/.test(f))).toBe(true);
    const sel = holidayListCheck(2027, days(11), guardHolidayCount('Selangor', by), 'Selangor').flags;
    expect(sel.some((f) => /Sarawak/.test(f))).toBe(false);
    expect(sel.some((f) => /EA s\.60D/.test(f))).toBe(true);
  });

  it("HR's list gives each state's dates: every-state days and the state's own, not removed ones", () => {
    const list = [
      { date: '2027-05-01', name: 'Labour Day', states: null },
      { date: '2027-05-30', name: 'Pesta Kaamatan', states: ['Sabah'] },
      { date: '2027-06-01', name: 'Gawai', states: ['Sarawak'] },
      { date: '2027-07-01', name: 'Removed', states: null, removed: { by: 'x' } },
      { date: '2026-12-25', name: 'Last year', states: null },
    ];
    expect(groupDaysFor(list, 'Sabah', 2027).map((d) => d.label)).toEqual(['Labour Day', 'Pesta Kaamatan']);
    expect(groupDaysFor(list, null, 2027).map((d) => d.label)).toEqual(['Labour Day']);
  });
});
