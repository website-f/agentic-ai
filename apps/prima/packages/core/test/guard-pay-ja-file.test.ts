// The JA salary file checks Prima's guard pay run guard by guard (Fauzan, 29 Nov 2026: "So they can upload ja payroll
// data to make our payroll run to check"). Synthetic data only.
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, guardPayJaGuards, myt } from '../src';
import { guardPayPrep } from './guard-pay-preparer';

const TODAY = '2026-11-05';
const NOW = myt(TODAY, '10:00');

describe('JA salary file beside the guard pay run', () => {
  it('uses the uploaded per-guard file, lists who differs and who is only on one side', async () => {
    const ds = generateDataset({ today: TODAY, now: NOW, daysBack: 40 });
    const svc = new PrimaService(new MemoryStore(ds), () => NOW);
    const prep = await guardPayPrep(svc);
    const run = await svc.prepareGuardPay(prep, 'co-sasa', '2026-10');
    const before = await svc.guardPayRun(prep, run.id);
    expect(before.ja?.source ?? 'feed').toBe('feed');
    expect(before.ja?.guards ?? null).toBeNull();

    const paid = run.lines.filter((l) => l.net > 0).slice(0, 3);
    expect(paid.length).toBe(3);
    const row = (l: (typeof paid)[number], net: number) => ({
      staffNo: l.staffNo,
      basic: String(l.gross),
      gross: String(l.gross),
      net: String(net),
    });
    const cm = ds.users.find((u) => u.role === 'company_manager' && u.companyIds.includes('co-sasa'))!;
    const up = await svc.jaUploadPay(cm, {
      companyId: 'co-sasa',
      period: '2026-10',
      fileName: 'ja-oct.csv',
      rows: [row(paid[0], paid[0].net), row(paid[1], paid[1].net + 0.5), row(paid[2], paid[2].net - 120)],
    });
    expect(up.accepted).toBe(3);

    const view = await svc.guardPayRun(prep, run.id);
    expect(view.ja?.source).toBe('file');
    expect(view.ja?.headcount).toBe(3);
    const g = view.ja!.guards!;
    expect(g.same).toBe(2); // within RM1
    expect(g.differCount).toBe(1);
    expect(g.differ[0]).toMatchObject({ staffNo: paid[2].staffNo, diffNet: 120 });
    expect(g.onlyPrimaCount).toBe(run.lines.length - 3);
    expect(g.onlyJaCount).toBe(0);
  });

  it('counts a JA line with no Prima line as only in JA', () => {
    const r = guardPayJaGuards(
      [{ personId: 'p1', staffNo: 's-1', name: 'A', gross: 100, net: 90 }],
      [
        { staffNo: 'S-1', gross: 100, net: 90 },
        { staffNo: 'S-2', gross: 50, net: 45 },
      ],
    );
    expect(r).toMatchObject({ same: 1, differCount: 0, onlyPrimaCount: 0, onlyJaCount: 1 });
    expect(r.onlyJa[0].staffNo).toBe('S-2');
  });
});
