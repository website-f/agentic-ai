// Director allowance and director management allowance are board payments, never EPF wages (Fauzan, 29 Nov 2026).
// Synthetic data only.
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, isBoardPayment, staffPaySums } from '../src';

describe('board payments to a director are not EPF wages', () => {
  it('knows the board payment names and leaves post allowances alone', () => {
    for (const n of [
      'Director allowance',
      'Director management allowance',
      "Directors' fee",
      'Elaun pengarah',
      'Elaun pengurusan pengarah',
      'Board allowance',
      'Elaun lembaga pengarah',
    ])
      expect(isBoardPayment(n), n).toBe(true);
    for (const n of ['HR Director allowance', 'Acting allowance', 'Phone allowance', 'Finance Director post allowance'])
      expect(isBoardPayment(n), n).toBe(false);
  });

  it('keeps them out of EPF wages even when ticked for EPF, and still counts them in gross pay', () => {
    const base = {
      basic: 4000,
      unpaidDays: 0,
      unpaidDivisor: 26,
      claims: 0,
      age: 45,
      nationality: 'MY' as const,
      pcbEntered: null,
      period: '2026-12',
      lindungOptedOut: true,
    };
    const s = staffPaySums({
      ...base,
      allowances: [{ label: 'Director management allowance', amount: 2000, fixed: true, epf: true, socso: true, pcb: true, hrd: true }],
    });
    expect(s.gross).toBe(6000);
    expect(s.epfWage).toBe(4000);
    expect(s.taxable).toBe(6000);
  });

  it('HR cannot tick EPF on a director allowance', async () => {
    const ds = generateDataset({ today: '2026-11-29', now: '2026-11-29T02:00:00.000Z' });
    const svc = new PrimaService(new MemoryStore(ds), () => '2026-11-29T02:00:00.000Z');
    const hr = ds.users.find((u) => u.id === 'u-pwvsb-hr')!;
    const t = {
      name: 'Director allowance (board)',
      frequency: 'monthly' as const,
      usualAmount: null,
      cap: null,
      epf: true,
      socso: false,
      pcb: true,
      hrd: false,
      basis: 'Board payment (synthetic)',
      active: true,
      note: '',
    };
    await expect(svc.saveAllowanceType(hr, t)).rejects.toThrow(/board payment.*Untick EPF/);
    expect((await svc.saveAllowanceType(hr, { ...t, epf: false })).epf).toBe(false);
  });
});
