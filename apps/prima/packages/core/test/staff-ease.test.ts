// Staff ease recheck (Fauzan, 29 Nov 2026: "Make my staff life easier"). Synthetic demo data only.
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, RULES, generateDataset, myt } from '../src';

const TODAY = '2026-11-30';

type Issue = { personId: string | null; personName: string | null; postName: string; repeating: boolean; raisedAt: string };

async function homeAt(time: string) {
  const now = myt(TODAY, time);
  const ds = generateDataset({ today: TODAY, now });
  const svc = new PrimaService(new MemoryStore(ds), () => now);
  const issues = (
    await (svc as unknown as { attendanceIssues: (c: string[], f: string, t: string) => Promise<Issue[]> }).attendanceIssues(
      ['co-sasa'],
      TODAY,
      TODAY,
    )
  ).filter((i) => i.repeating);
  const cm = await svc.user('u-cm-sasa');
  const home = await svc.home(cm, 'co-sasa');
  return { now, issues, todo: home.todo };
}

describe('guard clock alerts on the Company Manager home (rule ATT-ESCALATE-CM)', () => {
  it('is Policy, confirmed by Fauzan (29 Nov 2026), for the minutes', () => {
    expect(RULES.attendanceEscalateCm.value).toBe(30);
    expect(RULES.attendanceEscalateCm.label).toBe('Policy');
  });

  it('names an alert only after nobody acted for 30 minutes; younger ones are one count line', async () => {
    for (const time of ['07:20', '07:40', '09:00']) {
      const { now, issues, todo } = await homeAt(time);
      const age = (i: Issue) => (Date.parse(now) - Date.parse(i.raisedAt)) / 60_000;
      const late = issues.filter((i) => age(i) >= 30);
      const fresh = issues.filter((i) => age(i) < 30);
      const named = todo.filter((t) => /^Alert ×/.test(t.tag));
      expect(named.length, time).toBe(late.length);
      const count = todo.find((t) => t.tag === 'Guard alerts');
      if (fresh.length)
        expect(count?.title, time).toBe(`${fresh.length} guard alert${fresh.length === 1 ? '' : 's'} with the officers now`);
      else expect(count, time).toBeUndefined();
      // A guard already alerting is not listed a second time as a no-show.
      const alerted = new Set(issues.map((i) => i.personName).filter(Boolean));
      for (const t of todo.filter((x) => x.tag === 'No-show'))
        expect(alerted.has(t.title.replace(/^Call (.+): not clocked in$/, '$1')), t.title).toBe(false);
    }
  });
});

describe('mileage rates run on from last month (rule CLAIM-RATE-CARRY)', () => {
  const ds0 = () => generateDataset({ today: TODAY, now: myt(TODAY, '10:00') });
  it('uses the last published rate, never a later one, and tells the Chief of Staff in the first week', async () => {
    const { claimRateFor } = await import('../src');
    const ds = ds0();
    const rates = ds.claimRates;
    const last = rates[0].month;
    expect(last < TODAY.slice(0, 7)).toBe(true);
    expect(claimRateFor(rates, TODAY.slice(0, 7), 'CAR')?.month).toBe(last);
    expect(claimRateFor(rates, '2020-01', 'CAR')).toBeNull();
    // On 3 December the November rates run on; the Chief of Staff gets a note, not a red "publish" item.
    const day = '2026-12-03';
    const ds2 = generateDataset({ today: TODAY, now: myt(TODAY, '10:00') });
    const svc = new PrimaService(new MemoryStore(ds2), () => myt(day, '10:00'));
    const home = await svc.home(await svc.user('u-cos'));
    expect(home.todo.some((t) => /^Publish the .* mileage rates$/.test(t.title))).toBe(false);
    expect(home.todo.find((t) => t.tag === 'Mileage rates')?.title).toMatch(/^2026-12 mileage rates carried forward from \d{4}-\d{2}$/);
    const board = await svc.staffClaims(await svc.user('u-cos'));
    expect(board.missingRates).toEqual([]);
    expect(board.carriedRates.map((r) => r.vehicle).sort()).toEqual(['CAR', 'COMPANY_CAR', 'MOTORCYCLE']);
  });

  it('is Policy, confirmed by Fauzan (29 Nov 2026), for it', () => {
    expect(RULES.claimRateCarry.label).toBe('Policy');
  });
});

describe('guard paper reminders (rule PAPER-REMIND)', () => {
  it('shows the officer the papers of guards on their sites from 60 days, and the office one Monday list', async () => {
    const now = myt(TODAY, '10:00'); // 30 Nov 2026 is a Monday
    const ds = generateDataset({ today: TODAY, now });
    const svc = new PrimaService(new MemoryStore(ds), () => now);
    const officers = (await svc.store.list('users', { role: 'supervisor' })).filter(
      (u) => u.siteIds.length && u.companyIds.includes('co-sasa'),
    );
    expect(officers.length).toBeGreaterThan(0);
    let seen = 0;
    for (const o of officers.slice(0, 6)) {
      const home = await svc.home(await svc.user(o.id));
      const papers = home.todo.filter((t) => t.tag === 'Guard papers');
      seen += papers.length;
      for (const t of papers) {
        expect(t.detail).toMatch(/Remind the guard to renew/);
        expect(t.go?.view).toBe('people');
      }
    }
    expect(seen).toBeGreaterThan(0);
    const cm = await svc.home(await svc.user('u-cm-sasa'), 'co-sasa');
    const week = cm.todo.find((t) => t.tag === 'Weekly renewals');
    const dash = await svc.companyDashboard(await svc.user('u-cm-sasa'), 'co-sasa');
    if (dash.attention.credentialDueSoon.length) expect(week?.title).toMatch(/^\d+ guard papers? run out in the next 14 days$/);
    else expect(week).toBeUndefined();
    // Not on other days.
    const tue = new PrimaService(new MemoryStore(generateDataset({ today: TODAY, now })), () => myt('2026-12-01', '10:00'));
    expect((await tue.home(await tue.user('u-cm-sasa'), 'co-sasa')).todo.some((t) => t.tag === 'Weekly renewals')).toBe(false);
  });

  it('is Policy, confirmed by Fauzan (29 Nov 2026), for the days', () => {
    expect(RULES.paperRemind.value.steps).toEqual([60, 30, 14]);
    expect(RULES.paperRemind.label).toBe('Policy');
  });
});
