// The HR Administrator also sets staff posts (Fauzan, 9 Dec 2026: "Let hr admin also do this"). A post that handles
// money, pay, stock or controlled items waits for one of the CoS, DCoS or CEO; the HR Administrator never confirms one.
// Synthetic data only.
import { describe, expect, it } from 'vitest';
import { MONEY_POSTS, MemoryStore, PrimaService, generateDataset, hrAdminOnly, myt, setsStaffPosts } from '../src';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const NOW = myt('2026-12-09', '10:00');
const setup = () => {
  const ds = generateDataset({ today: '2026-12-09', now: NOW });
  // The money-post approval switched on by the ACT Director (post-setters.test.ts covers it off, the start).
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

describe('HR Administrator sets staff posts', () => {
  it('sets a plain post straight away, with a reason, and the map offers the form', async () => {
    const { ds, svc, store } = setup();
    const hr = await svc.user('u-pwvsb-hr');
    expect(setsStaffPosts(hr)).toBe(true);
    expect(hrAdminOnly(hr)).toBe(true);
    const m = await svc.posts.map(hr);
    expect(m.canSetPost).toBe(true);
    // Job description lines, plans, sectors and added posts stay with the CoS, DCoS or CEO.
    expect(m.canSet).toBe(false);
    expect(m.secondPosts).toEqual(MONEY_POSTS);
    expect(m.people.some((p) => p.id === 'u-it-ex2')).toBe(true);
    const r = await svc.posts.setPost(hr, { userId: 'u-it-ex2', post: 'it_lead', reason: 'Synthetic: new IT Lead' });
    expect(r).toMatchObject({ post: 'it_lead' });
    expect((await store.get('users', 'u-it-ex2'))!.itRole).toBe('lead');
    expect(ds.audit.some((a) => a.action === 'org.post_set' && a.actor === hr.name)).toBe(true);
    await expect(svc.posts.setNote(hr, { key: 'it_lead', lines: ['Synthetic'], reason: 'Synthetic' })).rejects.toThrow(/Chief of Staff/);
  });

  it('asks for a money post; the CoS confirms it; the HR Administrator cannot confirm or set one alone', async () => {
    const { svc, store } = setup();
    const hr = await svc.user('u-pwvsb-hr');
    const company = (await store.list('companies')).find((c) => !['pwvsb', 'merdeka', 'goodwill', 'sasateam', 'pgl'].includes(c.id))!;
    const ask = await svc.posts.setPost(hr, { userId: 'u-it-ex3', post: 'admin_exec', companyId: company.id, reason: 'Synthetic move' });
    expect(ask).toMatchObject({ pending: true });
    expect((await store.get('users', 'u-it-ex3'))!.role).not.toBe('admin_exec');
    const askId = (ask as { askId: string }).askId;
    await expect(svc.posts.setPost(hr, { userId: 'u-it-ex3', post: 'admin_exec', askId, reason: 'Own ask' })).rejects.toThrow(
      /confirms it/,
    );
    const r = await svc.posts.setPost(await svc.user('u-cos'), {
      userId: 'u-it-ex3',
      post: 'admin_exec',
      askId,
      reason: 'Synthetic second check',
    });
    expect(r).toMatchObject({ post: 'admin_exec' });
    expect((await store.get('users', 'u-it-ex3'))!.companyIds).toEqual([company.id]);
  });

  it('never their own post, a leader or anyone outside HR; the database list of money posts matches', async () => {
    const { svc } = setup();
    const hr = await svc.user('u-pwvsb-hr');
    await expect(svc.posts.setPost(hr, { userId: 'u-pwvsb-hr', post: 'it_lead', reason: 'Synthetic' })).rejects.toThrow(/own post/);
    // P189 (Fitri, 11 Dec 2026): leader posts are set by every post setter too; the CEO's own post never is.
    await expect(svc.posts.setPost(hr, { userId: 'u-fauzan', post: 'it_lead', reason: 'Synthetic' })).rejects.toThrow();
    // A company manager is not central staff (the IT team is on at the start: post-setters.test.ts).
    await expect(
      svc.posts.setPost(await svc.user('u-cm-sasa'), { userId: 'u-it-ex2', post: 'it_lead', reason: 'Synthetic' }),
    ).rejects.toThrow(/ACT Director switched on/);
    const sql = readFileSync(resolve(__dirname, '../../../db/modules/staff-posts-hr-admin-v1.sql'), 'utf8');
    const keys = /SELECT ARRAY\[([^\]]*)\]::text\[\]/
      .exec(sql)![1]
      .split(',')
      .map((k) => k.trim().replace(/'/g, ''));
    expect(keys).toEqual(MONEY_POSTS);
  });
});
