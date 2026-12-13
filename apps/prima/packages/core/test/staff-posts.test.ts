// Staff posts (Fauzan, 28 Nov 2026: "Staff mapping so we can set what staff for what post. What it need to do. What
// staff underhim"; "table out the mapping"; decision card: "HR Director or CEO sets directly"). Synthetic data only.
import { describe, expect, it } from 'vitest';
import { ACCOUNT_TEMPLATES, MemoryStore, POSTS, PrimaService, RACI, generateDataset, myt, postOf, postTree } from '../src';

const NOW = myt('2026-11-28', '10:00');
const setup = () => {
  const ds = generateDataset({ today: '2026-11-28', now: NOW });
  // The money-post second check as decided 28 Nov and 7 Dec 2026; the ACT Director's switch (post-setters.test.ts) starts it off.
  ds.postSetters = [
    {
      id: 'post-setters',
      hrAdmin: true,
      itTeam: true,
      userIds: [],
      moneyNeedsSecond: true,
      by: 'Synthetic',
      byId: 'u-audit',
      at: NOW,
      reason: 'Synthetic',
      history: [],
    },
  ];
  const store = new MemoryStore(ds);
  const svc = new PrimaService(store, () => NOW);
  return { ds, svc, store };
};

describe('staff posts: the catalogue', () => {
  it('every kind of account Prima can make is a post, and the tree holds every post once', () => {
    for (const t of ACCOUNT_TEMPLATES) expect(POSTS.find((p) => p.key === t.key)?.settable).toBe(true);
    const keys = postTree().map((x) => x.key);
    expect(new Set(keys).size).toBe(POSTS.length);
    expect(keys.length).toBe(POSTS.length);
    for (const p of POSTS) for (const r of p.reportsTo) expect(POSTS.some((x) => x.key === r)).toBe(true);
    for (const p of POSTS) expect(p.duties.length).toBeGreaterThan(0);
    // The CEO is at the top; the IT Executive sits under the IT Lead under the IT Manager.
    const tree = postTree();
    const lvl = (k: string) => tree.find((x) => x.key === k)!.level;
    expect(lvl('ceo')).toBe(0);
    expect(lvl('it_executive')).toBe(lvl('it_lead') + 1);
    expect(lvl('it_lead')).toBe(lvl('it_manager') + 1);
  });

  it('every sample office account holds a post', async () => {
    const { svc } = setup();
    const m = await svc.posts.map(await svc.user('u-fauzan'));
    expect(m.whole).toBe(true);
    expect(m.unmatched).toEqual([]);
    expect(m.rows.find((r) => r.key === 'it_executive')!.filled).toBe(4);
    expect(m.rows.find((r) => r.key === 'ceo')!.holders.map((h) => h.id)).toEqual(['u-fauzan']);
  });
});

describe('staff posts: who sees what', () => {
  it('the CEO sees every holder and who is under them; a staff member sees names in their own line only', async () => {
    const { svc } = setup();
    const ceo = await svc.posts.map(await svc.user('u-fauzan'));
    expect(ceo.canSet).toBe(true);
    const mgr = ceo.rows.find((r) => r.key === 'it_manager')!.holders[0];
    expect(mgr.under.map((u) => u.id)).toContain('u-it-lead');
    const ex = await svc.posts.map(await svc.user('u-it-ex1'));
    expect(ex.whole).toBe(false);
    expect(ex.canSet).toBe(false);
    // The IT team sets posts at the start (post-setters.test.ts): it gets the staff list, never itself.
    expect(ex.canSetPost).toBe(true);
    expect(ex.people.some((p) => p.id === 'u-it-ex1')).toBe(false);
    expect(ex.people.length).toBeGreaterThan(10);
    expect(ex.history).toEqual([]);
    expect(ex.me.post).toBe('IT Executive');
    expect(ex.me.manager?.name).toBeTruthy();
    const execRow = ex.rows.find((r) => r.key === 'it_executive')!;
    expect(execRow.holders.map((h) => h.id)).toEqual(['u-it-ex1']);
    expect(execRow.hiddenHolders).toBe(3);
    // Finance names are not shown to an IT executive.
    expect(ex.rows.find((r) => r.key === 'finance_leader')!.holders).toEqual([]);
    // The IT Manager sees their whole team under them.
    const m = await svc.posts.map(await svc.user('u-it-mgr'));
    expect(m.me.under.map((u) => u.id)).toContain('u-it-lead');
  });
});

describe('staff posts: the CoS, DCoS or CEO sets a post directly', () => {
  it('moves an IT Executive to IT Lead at once, keeps the history and the audit', async () => {
    const { svc, store } = setup();
    const ceo = await svc.user('u-fauzan');
    const r = await svc.posts.setPost(ceo, { userId: 'u-it-ex2', post: 'it_lead', reason: 'Synthetic promotion test' });
    expect(r.post).toBe('it_lead');
    const u = await store.get('users', 'u-it-ex2');
    expect(u!.itRole).toBe('lead');
    expect(u!.title).toBe('IT Lead');
    expect(postOf(u!)).toBe('it_lead');
    const m = await svc.posts.map(ceo);
    expect(m.history[0]).toMatchObject({ name: u!.name, from: 'IT Executive', to: 'IT Lead' });
    const audit = await store.list('audit');
    expect(audit.some((a) => a.action === 'org.post_set')).toBe(true);
  });

  it('moves central staff into a company office post: one company, other company access ended', async () => {
    const { svc, store } = setup();
    const cos = await svc.user('u-cos');
    const before = (await store.list('grants')).filter((g) => g.userId === 'u-it-ex3' && g.validTo >= '2026-11-28');
    const company = (await store.list('companies')).find((c) => !['pwvsb', 'merdeka', 'goodwill', 'sasateam', 'pgl'].includes(c.id))!;
    await expect(svc.posts.setPost(cos, { userId: 'u-it-ex3', post: 'admin_exec', reason: 'Synthetic move' })).rejects.toThrow(/company/);
    // A company office post handles money, so it waits for a second of the CoS, DCoS or CEO (recheck T5, 28 Nov 2026).
    const ask = await svc.posts.setPost(cos, { userId: 'u-it-ex3', post: 'admin_exec', companyId: company.id, reason: 'Synthetic move' });
    expect(ask).toMatchObject({ pending: true });
    expect((await store.get('users', 'u-it-ex3'))!.role).not.toBe('admin_exec');
    await expect(
      svc.posts.setPost(cos, { userId: 'u-it-ex3', post: 'admin_exec', askId: (ask as { askId: string }).askId, reason: 'Own ask' }),
    ).rejects.toThrow(/another of the CoS/);
    const r = await svc.posts.setPost(await svc.user('u-dcos'), {
      userId: 'u-it-ex3',
      post: 'admin_exec',
      askId: (ask as { askId: string }).askId,
      reason: 'Synthetic second check',
    });
    expect(r.endedGrants).toBe(before.length);
    const u = await store.get('users', 'u-it-ex3');
    expect(u!.role).toBe('admin_exec');
    expect(u!.department).toBeUndefined();
    expect(u!.itRole).toBeUndefined();
    expect(u!.companyIds).toEqual([company.id]);
    expect((await store.list('grants')).filter((g) => g.userId === 'u-it-ex3' && g.validTo >= '2026-11-28')).toEqual([]);
  });

  it('needs the details a post needs', async () => {
    const { svc } = setup();
    const ceo = await svc.user('u-fauzan');
    await expect(svc.posts.setPost(ceo, { userId: 'u-it-ex2', post: 'finance_leader', reason: 'Synthetic' })).rejects.toThrow(
      /Finance team/,
    );
    await expect(svc.posts.setPost(ceo, { userId: 'u-it-ex2', post: 'ops_om', reason: 'Synthetic' })).rejects.toThrow(/region/);
    await expect(svc.posts.setPost(ceo, { userId: 'u-it-ex2', post: 'act_auditor', reason: 'Synthetic' })).rejects.toThrow(/ACT team/);
    const asked = await svc.posts.setPost(ceo, { userId: 'u-it-ex2', post: 'finance_leader', financeTeam: 3, reason: 'Synthetic' });
    const ok = await svc.posts.setPost(await svc.user('u-cos'), {
      userId: 'u-it-ex2',
      post: 'finance_leader',
      askId: (asked as { askId: string }).askId,
      reason: 'Synthetic second check',
    });
    expect(ok.post).toBe('finance_leader');
    await expect(
      svc.posts.setPost(ceo, {
        userId: 'u-it-ex2',
        post: 'finance_leader',
        financeTeam: 3,
        title: 'Finance team leader',
        reason: 'Synthetic',
      }),
    ).rejects.toThrow(/already holds/);
  });

  it('refuses anyone else, their own post, leaders, the CEO and posts set by their own decision', async () => {
    const { svc } = setup();
    const cos = await svc.user('u-cos');
    // The HR Administrator (u-pwvsb-hr) also sets posts since 9 Dec 2026: test/staff-posts-hr-admin.test.ts.
    // The IT team (u-it-mgr) too, while the ACT Director keeps it on: test/post-setters.test.ts.
    for (const id of ['u-cm-sasa', 'u-coo'])
      await expect(svc.posts.setPost(await svc.user(id), { userId: 'u-it-ex2', post: 'it_lead', reason: 'Synthetic' })).rejects.toThrow(
        /Chief of Staff/,
      );
    await expect(svc.posts.setPost(cos, { userId: 'u-cos', post: 'hr', reason: 'Synthetic' })).rejects.toThrow(/own post/);
    await expect(svc.posts.setPost(cos, { userId: 'u-fauzan', post: 'hr', reason: 'Synthetic' })).rejects.toThrow(/CEO/);
    // P189 (Fitri, 11 Dec 2026): leader posts are set here too, so the Chairman's account is no longer refused as a leader.
    await expect(svc.posts.setPost(cos, { userId: 'u-it-ex2', post: 'no_such_post', reason: 'Synthetic' })).rejects.toThrow(/Choose the post/);
    await expect(svc.posts.setPost(cos, { userId: 'u-it-ex2', post: 'it_lead', reason: '' })).rejects.toThrow(/reason/);
  });

  it('the CoS writes HR job description lines; others cannot', async () => {
    const { svc } = setup();
    const cos = await svc.user('u-cos');
    await svc.posts.setNote(cos, {
      post: 'it_lead',
      lines: 'Keeps the domain list current\nOn call one weekend a month',
      reason: 'Synthetic JD',
    });
    const m = await svc.posts.map(await svc.user('u-it-ex1'));
    expect(m.rows.find((r) => r.key === 'it_lead')!.hrLines).toEqual(['Keeps the domain list current', 'On call one weekend a month']);
    await expect(svc.posts.setNote(await svc.user('u-it-mgr'), { post: 'it_lead', lines: 'x', reason: 'Synthetic' })).rejects.toThrow();
  });
});

describe('structure changes from the best-practice comparison (Fauzan, 28 Nov 2026)', () => {
  it('a sector head reports to the CEO and the other company heads in the sector report to them', async () => {
    const { svc } = setup();
    const ceo = await svc.user('u-fauzan');
    const companies = ['co-sasa', 'co-arsh', 'co-inas', 'co-04'];
    const s = await svc.posts.setSector(ceo, {
      name: 'Central sector',
      companyIds: companies,
      headId: 'u-cm-arsh',
      reason: 'Synthetic sector',
    });
    const users = await svc.posts.map(ceo);
    const head = users.rows.find((r) => r.key === 'sector_head')!;
    expect(head.holders.map((h) => h.id)).toEqual(['u-cm-arsh']);
    expect(head.holders[0].managerName).toMatch(/Fauzan|CEO|Chief Executive/i);
    expect(head.holders[0].under.map((u) => u.id)).toEqual(expect.arrayContaining(['u-cm-inas', 'u-hoc-01']));
    // The sector head is still the Company Manager of their own company.
    expect(users.rows.find((r) => r.key === 'company_manager')!.holders.map((h) => h.id)).toContain('u-cm-arsh');
    // The Sasa Company Manager stays under the Sasa GM; the GM goes to the sector head.
    const cm = users.rows.find((r) => r.key === 'company_manager')!.holders;
    expect(cm.find((h) => h.id === 'u-gm-sasa')!.managerName).toMatch(/Arrow|u-cm-arsh|Company Manager, Arrow/);
    expect(users.sectors.list[0]).toMatchObject({ id: s.id, name: 'Central sector' });
    expect(users.sectors.notInSector.length).toBe(users.companies.length - 4);
    // A sector head's own post is not changed from here until another head is named.
    await expect(
      svc.posts.setPost(ceo, { userId: 'u-cm-arsh', post: 'admin_exec', companyId: 'co-arsh', reason: 'Synthetic' }),
    ).rejects.toThrow(/sector/);
    // Editing the same sector to drop the head sends the company heads back to the COO.
    await svc.posts.setSector(ceo, { id: s.id, name: 'Central sector', companyIds: companies, headId: null, reason: 'Synthetic no head' });
    const again = await svc.posts.map(ceo);
    expect(again.rows.find((r) => r.key === 'sector_head')!.holders).toEqual([]);
    expect(again.rows.find((r) => r.key === 'company_manager')!.holders.find((h) => h.id === 'u-cm-inas')!.managerName).toMatch(
      /Operating|COO/,
    );
  });

  it('sector rules: at most 5 companies, one sector per company, the head is a Company Manager of one of them, CEO or HR Director only', async () => {
    const { svc, ds } = setup();
    const ceo = await svc.user('u-fauzan');
    const cos = await svc.user('u-cos');
    const licensed = ds.companies.filter((c) => !['pwvsb', 'merdeka', 'goodwill', 'sasateam', 'pgl'].includes(c.id)).map((c) => c.id);
    await expect(svc.posts.setSector(ceo, { name: 'Too big', companyIds: licensed.slice(0, 6), reason: 'Synthetic' })).rejects.toThrow(
      /1 to 5/,
    );
    await expect(svc.posts.setSector(ceo, { name: 'Central', companyIds: ['pwvsb'], reason: 'Synthetic' })).rejects.toThrow(/licensed/);
    await expect(
      svc.posts.setSector(ceo, { name: 'North', companyIds: ['co-sasa', 'co-inas'], headId: 'u-cm-arsh', reason: 'Synthetic' }),
    ).rejects.toThrow(/Company Manager of one/);
    await expect(
      svc.posts.setSector(ceo, { name: 'North', companyIds: ['co-sasa'], headId: 'u-it-ex1', reason: 'Synthetic' }),
    ).rejects.toThrow(/Company Manager of one/);
    await svc.posts.setSector(cos, { name: 'North', companyIds: ['co-sasa', 'co-inas'], headId: 'u-cm-inas', reason: 'Synthetic' });
    await expect(svc.posts.setSector(ceo, { name: 'South', companyIds: ['co-inas', 'co-arsh'], reason: 'Synthetic' })).rejects.toThrow(
      /one sector only/,
    );
    for (const id of ['u-coo', 'u-it-mgr', 'u-cm-sasa'])
      await expect(
        svc.posts.setSector(await svc.user(id), { name: 'South', companyIds: ['co-arsh'], reason: 'Synthetic' }),
      ).rejects.toThrow(/CEO or the HR Director/);
  });

  it('ACT reports to the Chairman and the CEO, PDPA sits under the Operations Director, dotted lines are drawn', async () => {
    const { svc } = setup();
    const m = await svc.posts.map(await svc.user('u-fauzan'));
    expect(m.rows.find((r) => r.key === 'act_director')!.reportsTo).toEqual(['Chief Executive Officer', 'Chairman']);
    expect(m.rows.find((r) => r.key === 'pdpa')!.reportsTo).toEqual(['Operations Director (private)']);
    const cm = m.rows.find((r) => r.key === 'company_manager')!;
    expect(cm.reportsTo[0]).toMatch(/Sector Head/);
    expect(cm.dotted.map((d) => d.to)).toEqual(
      expect.arrayContaining(['HR staff (HR Administrator)', 'Finance team leader', 'Arms Control']),
    );
    for (const p of POSTS) for (const d of p.dotted) expect(POSTS.some((x) => x.key === d.to)).toBe(true);
  });

  it('the Deputy FD is a Finance team leader named deputy of Finance; the other team leaders report to them', async () => {
    const { svc } = setup();
    const cos = await svc.user('u-cos');
    await svc.org.setHead(cos, { unit: 'd_finance', headId: null, deputyId: 'u-fin-t1-lead', reason: 'Synthetic deputy FD' });
    const m = await svc.posts.map(await svc.user('u-fauzan'));
    const dfd = m.rows.find((r) => r.key === 'finance_deputy_director')!;
    expect(dfd.holders.map((h) => h.id)).toEqual(['u-fin-t1-lead']);
    expect(dfd.holders[0].managerName).toMatch(/Finance Director|FD/);
    expect(dfd.holders[0].under.map((u) => u.id)).toEqual(expect.arrayContaining(['u-fin-t2-lead', 'u-fin-t7-lead']));
    // Still one of the 7 team leaders.
    expect(m.rows.find((r) => r.key === 'finance_leader')!.holders.map((h) => h.id)).toContain('u-fin-t1-lead');
    expect(m.checks.find((c) => c.key === 'deputy_fd')!.ok).toBe(true);
  });

  it('the CoS, DCoS or CEO sets a planned number; structure checks and RACI fill themselves', async () => {
    const { svc } = setup();
    const cos = await svc.user('u-cos');
    await svc.posts.setPlan(cos, { post: 'ops_om', min: 2, max: 3, reason: 'Synthetic plan' });
    const m = await svc.posts.map(await svc.user('u-fauzan'));
    const om = m.rows.find((r) => r.key === 'ops_om')!;
    expect(om.planned).toBe('2 to 3');
    expect(om.plannedSet).toMatchObject({ min: 2, max: 3 });
    expect(m.rows.find((r) => r.key === 'sector_head')!.planned).toBe(String(Math.ceil(m.companies.length / 5)));
    await expect(svc.posts.setPlan(cos, { post: 'ceo', min: 1, reason: 'Synthetic' })).rejects.toThrow(/one each/);
    await expect(svc.posts.setPlan(cos, { post: 'ops_om', min: 4, max: 2, reason: 'Synthetic' })).rejects.toThrow(/whole number/);
    await expect(svc.posts.setPlan(await svc.user('u-it-mgr'), { post: 'ops_om', min: 2, reason: 'Synthetic' })).rejects.toThrow();
    expect(m.checks.map((c) => c.key)).toEqual(['layers', 'site_officers', 'deputy_fd']);
    expect(m.checks.find((c) => c.key === 'layers')!.ok).toBe(true);
    const pay = m.raci.find((r) => r.key === 'staff_payroll')!;
    expect(pay.a[0].names.length).toBe(1);
    expect(pay.c.map((c) => c.post)).toContain('Vice Chairman');
    for (const r of RACI) for (const k of [...r.r, ...r.a, ...r.c, ...r.i]) expect(POSTS.some((p) => p.key === k)).toBe(true);
    // An IT executive sees the RACI posts but not names outside their line.
    const ex = await svc.posts.map(await svc.user('u-it-ex1'));
    expect(ex.checks).toEqual([]);
    expect(ex.raci.find((r) => r.key === 'staff_payroll')!.r[0].names).toEqual([]);
  });
});

describe('staff posts: taking someone out of a post (P178, Agentic Office)', () => {
  it('clears every job field at once, keeps the history as "No post", and refuses a second clear', async () => {
    const { svc, store } = setup();
    const ceo = await svc.user('u-fauzan');
    await svc.posts.setPost(ceo, { userId: 'u-it-ex2', post: 'it_lead', reason: 'Synthetic promotion test' });
    const r = await svc.posts.clearPost(ceo, { userId: 'u-it-ex2', reason: 'Synthetic start again' });
    expect(r).toMatchObject({ post: 'none', was: 'it_lead' });
    const u = await store.get('users', 'u-it-ex2');
    expect(u!.itRole).toBeUndefined();
    expect(u!.role).toBe('pwvsb_officer');
    expect(u!.title).toBe('Staff');
    expect(postOf(u!)).toBeNull();
    const m = await svc.posts.map(ceo);
    expect(m.history.find((h) => h.to === 'No post')).toMatchObject({ name: u!.name, from: 'IT Lead', to: 'No post' });
    expect(m.unmatched.some((x) => x.id === 'u-it-ex2')).toBe(true);
    await expect(svc.posts.clearPost(ceo, { userId: 'u-it-ex2', reason: 'Again' })).rejects.toThrow(/holds no post/);
  });

  it('is refused for staff who are not the CoS, DCoS or CEO, for their own account and without a reason', async () => {
    const { svc } = setup();
    const ceo = await svc.user('u-fauzan');
    await expect(svc.posts.clearPost(ceo, { userId: 'u-it-ex2', reason: '' })).rejects.toThrow(/reason/);
    await expect(svc.posts.clearPost(ceo, { userId: 'u-fauzan', reason: 'Synthetic own' })).rejects.toThrow(/own post/);
    await expect(svc.posts.clearPost(await svc.user('u-it-mgr'), { userId: 'u-it-ex2', reason: 'Synthetic try' })).rejects.toThrow();
  });
});
