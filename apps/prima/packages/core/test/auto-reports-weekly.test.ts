import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, RULES, generateDataset, myt, type AutoReport } from '../src';

// Weekly reports made by Prima (Fauzan, 29 Nov 2026: "Can we build known gap"; rule RPT-AUTO-WEEKLY). Each covers the
// 7 days before its due day, is made on the due day and is sent by Prima the day after if the owner has not. Synthetic data.
const fresh = (today: string) => {
  const ds = generateDataset({ today: '2026-11-23', now: myt('2026-11-23', '10:00') });
  const store = new MemoryStore(ds);
  let now = myt(today, '09:00');
  const svc = new PrimaService(store, () => now);
  return { store, svc, at: (d: string) => (now = myt(d, '09:00')) };
};
type Row = {
  id: string;
  kind: string;
  owner: boolean;
  status: string;
  name: string;
  period: string;
  every: 'monthly' | 'weekly';
  span: { from: string; to: string } | null;
};
type Mine = { reports: Row[] };
type View = { sectionsList: { title: string; lines: string[] }[] };

describe('Weekly reports made by Prima', () => {
  // Off by rule since 2 Dec 2026 (Fauzan: "Rpt make it once a month"); these tests switch it on to keep the code checked.
  const weekly = RULES.autoReportsWeekly.value as { on: boolean };
  beforeAll(() => {
    weekly.on = true;
  });
  afterAll(() => {
    weekly.on = false;
  });

  it('makes the company weekly operations report for the 7 days before its due day, in the words of a week', async () => {
    // Friday 4 Dec 2026 is the due day of week 49 for the weekly operations report (due on Friday).
    const { svc } = fresh('2026-12-04');
    const cm = await svc.user('u-cm-sasa');
    const mine = (await svc.autoReportAct(cm, 'mine', {})) as Mine;
    const wk = mine.reports.filter((r) => r.every === 'weekly' && r.kind === 'company');
    expect(wk.length).toBeGreaterThan(0);
    expect(wk[0].period).toBe('2026-W49');
    expect(wk[0].span).toEqual({ from: '2026-11-27', to: '2026-12-03' });
    expect(wk[0].owner).toBe(true);
    const v = (await svc.autoReportAct(cm, 'view', { id: wk[0].id })) as View;
    expect(v.sectionsList.map((s) => s.title)).toContain('Sites and manpower');
    const lines = v.sectionsList.flatMap((s) => s.lines);
    expect(lines.some((l) => /Shifts planned/.test(l))).toBe(true);
    expect(lines.some((l) => /the month/.test(l))).toBe(false);
    // Opening again makes no second copy; another company's office sees none of these.
    const again = (await svc.autoReportAct(cm, 'mine', {})) as Mine;
    expect(again.reports.filter((r) => r.every === 'weekly' && r.kind === 'company').length).toBe(wk.length);
    const other = (await svc.autoReportAct(await svc.user('u-cm-arsh'), 'mine', {})) as Mine;
    expect(other.reports.some((r) => wk.some((o) => o.id === r.id))).toBe(false);
  });

  it('makes the HR monitor summary with the papers blocking guards, owned by HR', async () => {
    // Monday 30 Nov 2026: the HR monitor summary (due Monday) covers Monday 23 to Sunday 29 November.
    const { svc } = fresh('2026-11-30');
    const hr = await svc.user('u-pwvsb-hr');
    const mine = (await svc.autoReportAct(hr, 'mine', {})) as Mine;
    const r = mine.reports.find((x) => x.every === 'weekly' && x.kind === 'department')!;
    expect(r).toBeTruthy();
    expect(r.owner).toBe(true);
    expect(r.span).toEqual({ from: '2026-11-23', to: '2026-11-29' });
    const v = (await svc.autoReportAct(hr, 'view', { id: r.id })) as View;
    const papers = v.sectionsList.find((s) => /Papers blocking guards/.test(s.title))!;
    expect(papers.lines.some((l) => /KDN vetting waiting/.test(l))).toBe(true);
    // A company manager never reads a department report.
    await expect(svc.autoReportAct(await svc.user('u-cm-sasa'), 'view', { id: r.id })).rejects.toThrow();
  });

  it('Make now by the Director Office makes the weekly group report for the CEO', async () => {
    const { svc } = fresh('2026-11-30');
    const doa = await svc.user('u-pwvsb-doa');
    await svc.autoReportAct(doa, 'run', {});
    const mine = (await svc.autoReportAct(doa, 'mine', {})) as Mine;
    const g = mine.reports.find((r) => r.kind === 'group' && r.every === 'weekly')!;
    expect(g.owner).toBe(true);
    expect(g.name).toBe('Group weekly report for the CEO');
    const v = (await svc.autoReportAct(doa, 'view', { id: g.id })) as View;
    expect(v.sectionsList.map((s) => s.title)).toContain('Decisions or help needed from the CEO');
  });

  it('the owner sends it to the Director Office under the same week as a report sent by hand', async () => {
    const { svc, store } = fresh('2026-12-04');
    const cm = await svc.user('u-cm-sasa');
    const mine = (await svc.autoReportAct(cm, 'mine', {})) as Mine;
    const r = mine.reports.find((x) => x.every === 'weekly' && x.kind === 'company')!;
    await svc.autoReportAct(cm, 'send', { id: r.id, note: 'Checked.' });
    const subs = await store.list('reportSubmissions', { period: '2026-W49' });
    expect(subs.some((s) => s.companyId === 'co-sasa')).toBe(true);
  });

  it('Prima sends an unsent weekly report the day after its due day, marked not checked, not on the due day', async () => {
    const { svc, store, at } = fresh('2026-12-04');
    const doa = await svc.user('u-pwvsb-doa');
    await svc.autoReportAct(await svc.user('u-cm-sasa'), 'mine', {});
    await svc.autoReportAct(doa, 'run', {});
    const weekly = () =>
      store
        .list('autoReports', {})
        .then((x) => (x as AutoReport[]).filter((r) => r.span && r.period === '2026-W49' && r.kind === 'company'));
    expect((await weekly()).every((r) => r.status === 'made')).toBe(true);
    at('2026-12-05');
    await svc.autoReportAct(doa, 'run', {});
    const after = await weekly();
    expect(after.length).toBeGreaterThan(0);
    expect(after.every((r) => r.status === 'sent' && r.sent && !r.sent.checked)).toBe(true);
    const subs = await store.list('reportSubmissions', { period: '2026-W49' });
    expect(subs.length).toBeGreaterThan(0);
  });

  it('the Director Office can set the parts of the weekly reports too', async () => {
    const { svc } = fresh('2026-11-30');
    const doa = await svc.user('u-pwvsb-doa');
    const l = (await svc.autoReportAct(doa, 'layouts', {})) as { reports: { id: string; every: string; primaParts: string[] }[] };
    const w = l.reports.filter((x) => x.every === 'weekly');
    expect(w.some((x) => x.id === 'ops-weekly' && x.primaParts.includes('Client complaints'))).toBe(true);
    expect(w.some((x) => x.id === 'group-ceo-weekly')).toBe(true);
  });
});

describe('Weekly reports switched off (Fauzan, 2 Dec 2026)', () => {
  it('makes no weekly report while rule RPT-AUTO-WEEKLY is off', async () => {
    expect(RULES.autoReportsWeekly.value.on).toBe(false);
    const { svc } = fresh('2026-12-04');
    const mine = (await svc.autoReportAct(await svc.user('u-cm-sasa'), 'mine', {})) as Mine;
    expect(mine.reports.filter((r) => r.every === 'weekly')).toEqual([]);
  });
});
