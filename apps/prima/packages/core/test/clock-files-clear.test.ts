import { describe, expect, it } from 'vitest';
import { clockFileClearable, clockFilesClearBefore } from '../src';

// Plan step 4 (Fauzan, 2 Dec 2026): read lines of a clocking file are cleared after 12 months; the library copy stays.
describe('12-month clean-up of clocking files', () => {
  it('works out the first month still kept', () => {
    expect(clockFilesClearBefore('2026-12-02', 12)).toBe('2025-12');
    expect(clockFilesClearBefore('2027-01-31', 12)).toBe('2026-01');
    expect(clockFilesClearBefore('2027-01-01', 13)).toBe('2025-12');
  });

  const base = {
    companyId: 'co-sasa',
    siteId: 's1',
    month: '2025-10',
    stints: [{}] as never[],
    scans: [] as never[],
    unreadLines: [] as string[],
  };
  const ctx = { clearBefore: '2025-12', openCaseSites: new Set<string>(), unpaidRuns: new Set<string>() };

  it('clears an old file, never a recent, already cleared or empty one', () => {
    expect(clockFileClearable(base, ctx)).toEqual({ clear: true, held: null });
    expect(clockFileClearable({ ...base, month: '2025-12' }, ctx).clear).toBe(false);
    expect(clockFileClearable({ ...base, cleared: { at: 'x', by: 'y', stints: 1, scans: 0, unread: 0 } } as never, ctx).clear).toBe(false);
    expect(clockFileClearable({ ...base, stints: [] }, ctx).clear).toBe(false);
  });

  it('holds a file while a case at its site is open or its pay run is unpaid', () => {
    expect(clockFileClearable(base, { ...ctx, openCaseSites: new Set(['s1']) }).held).toMatch(/open case/);
    expect(clockFileClearable(base, { ...ctx, unpaidRuns: new Set(['co-sasa:2025-10']) }).held).toMatch(/not paid/);
  });
});
