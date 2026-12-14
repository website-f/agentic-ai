// The ACT Director chooses who sets staff posts besides the CoS, DCoS or CEO (Fauzan, 9 Dec 2026: "Let hr admin and it
// team also can do this. Let act director turn on and off for which person can do this"). Starts with HR and IT on.
// Synthetic data only.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MONEY_POSTS, MemoryStore, PrimaService, delegatedSetter, generateDataset, myt, tunesPostSetters } from '../src';

const NOW = myt('2026-12-09', '10:00');
const setup = () => {
  const ds = generateDataset({ today: '2026-12-09', now: NOW });
  const store = new MemoryStore(ds);
  const svc = new PrimaService(store, () => NOW);
  return { ds, svc, store };
};

describe('Who sets staff posts', () => {
  it('starts with the HR Administrator and the IT team and no approval: IT sets a plain post and a money post at once', async () => {
    const { svc, store } = setup();
    const it = await svc.user('u-it-mgr');
    const m = await svc.posts.map(it);
    expect(m.canSetPost).toBe(true);
    expect(m.secondPosts).toEqual([]);
    expect(m.setters).toMatchObject({ installed: true, hrAdmin: true, itTeam: true, moneyNeedsSecond: false, canTune: false });
    // P189 (Fitri, 11 Dec 2026: "for IT can add but need approval from ACT Director"): the IT team asks; the ACT Director approves.
    const r = await svc.posts.setPost(it, { userId: 'u-it-ex2', post: 'it_lead', reason: 'Synthetic: new IT Lead' });
    expect(r).toMatchObject({ post: 'it_lead', pending: true });
    expect((await store.get('users', 'u-it-ex2'))!.itRole).not.toBe('lead');
    await svc.posts.setPost(await svc.user('u-audit'), { userId: 'u-it-ex2', post: 'it_lead', askId: r.askId, reason: 'Synthetic: approved' });
    expect((await store.get('users', 'u-it-ex2'))!.itRole).toBe('lead');
    const company = (await store.list('companies')).find((c) => !['pwvsb', 'merdeka', 'goodwill', 'sasateam', 'pgl'].includes(c.id))!;
    const set = await svc.posts.setPost(it, { userId: 'u-it-ex3', post: 'admin_exec', companyId: company.id, reason: 'Synthetic' });
    expect(set).toMatchObject({ post: 'admin_exec', pending: true });
  });

  it('P198: approving an ask whose change is already in place closes it as done instead of refusing', async () => {
    const { svc, store } = setup();
    const it = await svc.user('u-it-mgr');
    const act = await svc.user('u-audit');
    const r = await svc.posts.setPost(it, { userId: 'u-it-ex2', post: 'it_lead', reason: 'Synthetic: new IT Lead' });
    expect((await svc.posts.map(act)).asks.find((a) => a.id === r.askId)).toMatchObject({ canApprove: true, already: false });
    await svc.posts.setPost(act, { userId: 'u-it-ex2', post: 'it_lead', askId: r.askId, reason: 'Synthetic: approved' });
    // The same change asked again after it was made some other way: still waiting, already in place.
    await store.update('integrityRecs', r.askId, { status: 'waiting', decided: null } as never);
    expect((await svc.posts.map(act)).asks.find((a) => a.id === r.askId)).toMatchObject({ already: true });
    const done = await svc.posts.setPost(act, { userId: 'u-it-ex2', post: 'it_lead', askId: r.askId, reason: 'Synthetic: approved' });
    expect(done).toMatchObject({ already: true, askId: r.askId });
    expect(await store.get('integrityRecs', r.askId)).toMatchObject({ status: 'done' });
    expect((await svc.posts.map(act)).asks.some((a) => a.id === r.askId)).toBe(false);
    // A direct set (no ask) of a post already held is still refused.
    await expect(svc.posts.setPost(act, { userId: 'u-it-ex2', post: 'it_lead', reason: 'Synthetic: again' })).rejects.toThrow(/already holds/);
  });

  it('P199: the CoS needs no approval (upstream); her ask from when the approval was on is set by her now', async () => {
    const { svc, store } = setup();
    const act = await svc.user('u-audit');
    const cos = await svc.user('u-cos');
    await svc.posts.tuneSetters(act, { hrAdmin: true, itTeam: true, moneyNeedsSecond: true, reason: 'Synthetic: on' });
    const company = (await store.list('companies')).find((c) => !['pwvsb', 'merdeka', 'goodwill', 'sasateam', 'pgl'].includes(c.id))!;
    const ask = await svc.posts.setPost(cos, { userId: 'u-it-ex3', post: 'admin_exec', companyId: company.id, reason: 'Synthetic' });
    expect(ask).toMatchObject({ pending: true });
    const askId = (ask as { askId: string }).askId;
    // While the approval is on, her own ask is not hers to set.
    expect((await svc.posts.map(cos)).asks.find((a) => a.id === askId)).toMatchObject({ mine: true, canSetNow: false, canApprove: false });
    await expect(svc.posts.setPost(cos, { userId: 'u-it-ex3', post: 'admin_exec', askId, reason: 'Synthetic: now' })).rejects.toThrow(
      /another of the CoS, DCoS or CEO confirms it/,
    );
    await svc.posts.tuneSetters(act, { hrAdmin: true, itTeam: true, moneyNeedsSecond: false, reason: 'Synthetic: off' });
    expect((await svc.posts.map(cos)).asks.find((a) => a.id === askId)).toMatchObject({ canSetNow: true, changedSince: false });
    const done = await svc.posts.setPost(cos, { userId: 'u-it-ex3', post: 'admin_exec', askId, reason: 'Synthetic: set now' });
    expect(done).toMatchObject({ post: 'admin_exec' });
    expect((await store.get('users', 'u-it-ex3'))!.companyIds ?? (await store.get('users', 'u-it-ex3'))!.companyId).toBeTruthy();
    expect(await store.get('integrityRecs', askId)).toMatchObject({ status: 'done' });
    // A direct set by the CoS goes straight through (no ask).
    const direct = await svc.posts.setPost(cos, { userId: 'u-it-ex2', post: 'admin_exec', companyId: company.id, reason: 'Synthetic' });
    expect(direct).not.toHaveProperty('pending');
  });

  it('when the ACT Director turns the approval on, a money post waits and the asker may withdraw it', async () => {
    const { svc, store } = setup();
    await svc.posts.tuneSetters(await svc.user('u-audit'), {
      hrAdmin: true,
      itTeam: true,
      moneyNeedsSecond: true,
      reason: 'Synthetic: settled',
    });
    const it = await svc.user('u-it-mgr');
    expect((await svc.posts.map(it)).secondPosts).toEqual(MONEY_POSTS);
    const company = (await store.list('companies')).find((c) => !['pwvsb', 'merdeka', 'goodwill', 'sasateam', 'pgl'].includes(c.id))!;
    const ask = await svc.posts.setPost(it, { userId: 'u-it-ex3', post: 'admin_exec', companyId: company.id, reason: 'Synthetic' });
    expect(ask).toMatchObject({ pending: true });
    await svc.integrity.act(it, 'post_ask.step', {
      id: (ask as { askId: string }).askId,
      action: 'withdraw',
      note: 'Synthetic: wrong company',
    });
  });

  it('only the ACT Director tunes it, with a reason, never adding themselves or a leader; turning IT off stops IT', async () => {
    const { svc, store } = setup();
    const act = await svc.user('u-audit');
    expect(tunesPostSetters(act)).toBe(true);
    expect((await svc.posts.map(act)).setters.canTune).toBe(true);
    for (const id of ['u-pwvsb-hr', 'u-it-mgr', 'u-cos'])
      await expect(svc.posts.tuneSetters(await svc.user(id), { hrAdmin: true, itTeam: false, reason: 'Synthetic' })).rejects.toThrow(
        /ACT Director/,
      );
    await expect(svc.posts.tuneSetters(act, { hrAdmin: true, itTeam: false })).rejects.toThrow(/reason/);
    await expect(svc.posts.tuneSetters(act, { hrAdmin: true, itTeam: false, userIds: ['u-audit'], reason: 'Synthetic' })).rejects.toThrow(
      /yourself/,
    );
    await expect(svc.posts.tuneSetters(act, { hrAdmin: true, itTeam: false, userIds: ['u-cos'], reason: 'Synthetic' })).rejects.toThrow(
      /leaders/,
    );
    await expect(svc.posts.tuneSetters(act, { hrAdmin: true, itTeam: true, reason: 'Synthetic' })).rejects.toThrow(/Nothing changed/);
    const row = await svc.posts.tuneSetters(act, { hrAdmin: true, itTeam: false, userIds: ['u-fd'], reason: 'Synthetic: IT done' });
    expect(row).toMatchObject({ hrAdmin: true, itTeam: false, userIds: ['u-fd'], byId: 'u-audit' });
    expect(row.history).toHaveLength(1);
    const it = await svc.user('u-it-mgr');
    expect(delegatedSetter(it, row)).toBe(false);
    await expect(svc.posts.setPost(it, { userId: 'u-it-ex2', post: 'it_lead', reason: 'Synthetic' })).rejects.toThrow(/ACT Director/);
    expect((await svc.posts.map(it)).canSetPost).toBe(false);
    const saved = await store.get('postSetters', 'post-setters');
    expect(saved?.itTeam).toBe(false);
  });

  it('they also set org chart lines for anyone but the CoS, DCoS or CEO, never their own; off means own line only', async () => {
    const { svc } = setup();
    const it = await svc.user('u-it-mgr');
    const chart = await svc.org.chart(it);
    expect(chart.people.find((p) => p.id === 'u-fin-l1' || p.department === 'finance')?.canMove).toBe(true);
    expect(chart.people.find((p) => p.id === 'u-cos')?.canMove).toBe(false);
    const fin = chart.people.find((p) => p.department === 'finance' && p.canMove)!;
    const r = await svc.org.setLine(it, { userId: fin.id, managerId: 'u-fd', reason: 'Synthetic: entering the chart' });
    expect(r).toMatchObject({ userId: fin.id, managerId: 'u-fd', byId: 'u-it-mgr' });
    await expect(svc.org.setLine(it, { userId: 'u-it-mgr', managerId: 'u-fd', reason: 'Synthetic' })).rejects.toThrow(/own line/);
    await expect(svc.org.setLine(it, { userId: 'u-cos', managerId: 'u-fd', reason: 'Synthetic' })).rejects.toThrow(/own line or your unit/);
    await svc.posts.tuneSetters(await svc.user('u-audit'), { hrAdmin: true, itTeam: false, reason: 'Synthetic: IT done' });
    await expect(svc.org.setLine(it, { userId: fin.id, managerId: null, reason: 'Synthetic' })).rejects.toThrow(/own line or your unit/);
  });

  it('the database list of money posts (while the approval is on) matches', () => {
    const sql = readFileSync(resolve(__dirname, '../../../db/modules/post-setters-v1.sql'), 'utf8');
    const keys = /THEN ARRAY\[([^\]]*)\]::text\[\]/
      .exec(sql)![1]
      .split(',')
      .map((k) => k.trim().replace(/'/g, ''));
    expect(keys).toEqual(MONEY_POSTS);
  });

  it('the CEO also tunes it, and names the ACT Director with a reason; the old holder loses the role', async () => {
    const { svc } = setup();
    const ceo = await svc.user('u-fauzan');
    expect(tunesPostSetters(ceo)).toBe(true);
    const m = await svc.posts.map(ceo);
    expect(m.setters.canTune).toBe(true);
    expect(m.setters.canNameAct).toBe(true);
    expect(m.setters.actDirector?.id).toBe('u-audit');
    expect(m.setters.actCandidates.some((p) => p.id === 'u-pwvsb-hr')).toBe(true);
    expect(m.setters.actCandidates.some((p) => ['u-cos', 'u-audit', 'u-fauzan'].includes(p.id))).toBe(false);
    for (const id of ['u-audit', 'u-cos', 'u-pwvsb-hr'])
      await expect(svc.posts.setActDirector(await svc.user(id), { userId: 'u-it-ex2', reason: 'Synthetic' })).rejects.toThrow(/CEO names/);
    await expect(svc.posts.setActDirector(ceo, { userId: 'u-it-ex2' })).rejects.toThrow(/reason/);
    await expect(svc.posts.setActDirector(ceo, { userId: 'u-cos', reason: 'Synthetic' })).rejects.toThrow(/not central office staff/);
    await expect(svc.posts.setActDirector(ceo, { userId: 'u-audit', reason: 'Synthetic' })).rejects.toThrow(/already the ACT Director/);
    const r = await svc.posts.setActDirector(ceo, { userId: 'u-it-ex2', reason: 'Synthetic: new ACT head' });
    expect(r).toMatchObject({ post: 'act_director', ended: [expect.any(String)] });
    const now = await svc.user('u-it-ex2');
    expect(now).toMatchObject({ role: 'pwvsb_officer', department: 'audit', actRole: 'lead', title: 'ACT Director' });
    expect(now.itRole).toBeUndefined();
    expect(tunesPostSetters(now)).toBe(true);
    expect((await svc.user('u-audit')).actRole).toBeUndefined();
  });
});
