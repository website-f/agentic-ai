// Take a wrongly placed person out of a post (Fauzan, 15 Dec 2026: "Why i cos cannot take out some one from post. As it
// put wrongfully"). Synthetic data only.
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, myt, postOf } from '../src';

const NOW = myt('2026-12-15', '10:00');
const setup = () => {
  const store = new MemoryStore(generateDataset({ today: '2026-12-15', now: NOW }));
  return { store, svc: new PrimaService(store, () => NOW) };
};

describe('staff posts: take a person out of a wrong post', () => {
  it('the CoS sees a take-out on each holder, with the earlier post to put back, and puts it back with a reason', async () => {
    const { svc, store } = setup();
    const cos = await svc.user('u-cos');
    // Someone puts an IT Executive into the IT Lead post by mistake.
    await svc.posts.setPost(await svc.user('u-fauzan'), { userId: 'u-it-ex2', post: 'it_lead', reason: 'Synthetic wrong move' });
    const m = await svc.posts.map(cos);
    const h = m.rows.find((r) => r.key === 'it_lead')!.holders.find((x) => x.id === 'u-it-ex2')!;
    expect(h.canSet).toBe(true);
    expect(h.notSetWhy).toBeNull();
    expect(h.putBack?.post).toBe('it_executive');
    // A reason is required.
    await expect(
      svc.posts.setPost(cos, { userId: 'u-it-ex2', post: h.putBack!.post, title: h.putBack!.title, reason: '' }),
    ).rejects.toThrow(/reason/);
    await svc.posts.setPost(cos, {
      userId: 'u-it-ex2',
      post: h.putBack!.post,
      title: h.putBack!.title,
      reason: 'Put in IT Lead by mistake',
    });
    const u = (await store.get('users', 'u-it-ex2'))!;
    expect(postOf(u)).toBe('it_executive');
    // Once put back, nothing more to put back to.
    const after = await svc.posts.map(cos);
    expect(after.rows.find((r) => r.key === 'it_executive')!.holders.find((x) => x.id === 'u-it-ex2')!.putBack).toBeNull();
  });

  it('says why when the person cannot be taken out here: their own post or a leader', async () => {
    const { svc } = setup();
    const m = await svc.posts.map(await svc.user('u-cos'));
    const all = m.rows.flatMap((r) => r.holders);
    const own = all.find((x) => x.id === 'u-cos')!;
    expect(own.canSet).toBe(false);
    expect(own.notSetWhy).toMatch(/own post/);
    const ceo = all.find((x) => x.id === 'u-fauzan')!;
    expect(ceo.canSet).toBe(false);
    expect(ceo.notSetWhy).toMatch(/CEO/);
    // Staff who do not set posts see no reasons and nothing to put back.
    const ex = await svc.posts.map(await svc.user('u-fin-t1-de1'));
    for (const x of ex.rows.flatMap((r) => r.holders)) expect([x.notSetWhy, x.putBack]).toEqual([null, null]);
  });
});
