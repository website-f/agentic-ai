import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, lineManagerOf, myt, withRunOffice, type User } from '../src';

// Agentic Office (P216, 24 Dec 2026): the Chief of Staff set "Magnus Force also runs Eagle 999", yet the Eagle 999
// executives still showed the Chief of Staff as an assumed manager. They follow the running office's Company Manager,
// as the company office already does (company-office.ts officeTeam). Mock data only.
const TODAY = '2026-12-24';
const NOW = myt(TODAY, '10:00');
const base = { siteIds: [] as string[] };
const cos = {
  ...base,
  id: 'cos',
  name: 'CoS',
  title: 'Chief of Staff',
  role: 'pwvsb_officer',
  companyIds: [],
  leadership: 'cos',
} as unknown as User;
const cm = (id: string, c: string, title = 'Company Manager') =>
  ({ ...base, id, name: id, title, role: 'company_manager', companyIds: [c] }) as unknown as User;
const exec = (id: string, c: string) =>
  ({ ...base, id, name: id, title: 'Admin Executive', role: 'admin_exec', companyIds: [c] }) as unknown as User;
const links = [
  { companyId: 'eagle', runByCompanyId: 'magnus' },
  { companyId: 'ended', runByCompanyId: null },
];
const lineOf = (u: User, users: User[]) => {
  const all = users.map((x) => withRunOffice(x, links));
  const m = lineManagerOf(
    all.find((x) => x.id === u.id)!,
    all,
  );
  return { id: m.manager?.id ?? null, assumed: m.assumed };
};

describe('staff of a company run by another office', () => {
  it('report to the running office manager, not to the Chief of Staff as an assumed line', () => {
    const e = exec('faridah', 'eagle');
    expect(lineOf(e, [cos, cm('anida', 'magnus'), e])).toEqual({ id: 'anida', assumed: false });
    // The order Prima already uses for the office itself: the running office first, then the company's own manager.
    expect(lineOf(e, [cos, cm('own', 'eagle'), cm('anida', 'magnus'), e])).toEqual({ id: 'anida', assumed: false });
    expect(lineOf(e, [cos, cm('own', 'eagle'), e])).toEqual({ id: 'own', assumed: false });
    // An office led only by a General Manager.
    expect(lineOf(e, [cos, cm('gm', 'magnus', 'General Manager'), e])).toEqual({ id: 'gm', assumed: false });
    // Nobody there: still the Chief of Staff, still marked as assumed.
    expect(lineOf(e, [cos, e])).toEqual({ id: 'cos', assumed: true });
  });

  it('a line set by hand still wins, and a company with no running office is unchanged', () => {
    const set = { ...exec('faridah', 'eagle'), reportsToId: 'other' } as User;
    expect(lineOf(set, [cos, cm('anida', 'magnus'), cm('other', 'x'), set])).toEqual({ id: 'other', assumed: false });
    const m = exec('noor', 'magnus');
    expect(lineOf(m, [cos, cm('anida', 'magnus'), m])).toEqual({ id: 'anida', assumed: false });
    const x = exec('x', 'ended');
    expect(lineOf(x, [cos, cm('anida', 'magnus'), x])).toEqual({ id: 'cos', assumed: true });
  });

  it('marks office staff only, and takes the mark off when the arrangement ends', () => {
    const e = exec('e', 'eagle');
    const on = withRunOffice(e, links);
    expect(on.officeRunById).toBe('magnus');
    expect(e.officeRunById).toBeUndefined();
    expect('officeRunById' in withRunOffice(on, [])).toBe(false);
    for (const u of [cos, cm('c', 'eagle'), { ...exec('f', 'eagle'), integration: true } as unknown as User])
      expect(withRunOffice(u, links)).toBe(u);
  });

  it('follows the setting at once in Staff posts, and goes back when it ends', async () => {
    const ds = generateDataset({ today: TODAY, now: NOW });
    const svc = new PrimaService(new MemoryStore(ds), () => NOW);
    const boss = await svc.user('u-cos');
    const ae = ds.users.find((u) => u.id === 'u-ae-arsh')!;
    const shown = async () =>
      (await svc.posts.map(boss)).rows.flatMap((r) => r.holders).find((h) => h.id === ae.id) as {
        managerName: string | null;
        managerAssumed: boolean;
      };
    const before = await shown();
    const lead = ds.users.find((u) => u.id === 'u-cm-inas')!;
    await svc.setCompanyRunBy(boss, ae.companyIds[0], { runByCompanyId: lead.companyIds[0], reason: 'Board decision' });
    const run = await shown();
    expect(run.managerName).toContain(lead.name);
    expect(run.managerAssumed).toBe(false);
    // What was read for the chart is never written to the account.
    expect(ds.users.some((u) => 'officeRunById' in u)).toBe(false);
    await svc.setCompanyRunBy(boss, ae.companyIds[0], { runByCompanyId: null, reason: 'Ended' });
    expect(await shown()).toEqual(before);
  });
});
