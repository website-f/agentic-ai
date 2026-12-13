import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, myt, type HomeItem } from '../src';

// Since you were away (idea 7, Fauzan 12 Dec 2026). Synthetic data only.
const TODAY = '2026-10-26';

function fresh() {
  const ds = generateDataset({ today: TODAY, now: myt(TODAY, '10:00') });
  const store = new MemoryStore(ds);
  const svc = new PrimaService(store, () => myt(TODAY, '10:00'));
  let items: HomeItem[] = [];
  (svc as unknown as { alertItems: () => Promise<HomeItem[]> }).alertItems = async () => items;
  return { store, svc, set: (x: HomeItem[]) => (items = x) };
}
const item = (title: string, tag = 'IT job'): HomeItem => ({ tone: 'warn', tag, title, detail: '', go: { view: 'it' } }) as HomeItem;

describe('since you were away (idea 7)', () => {
  it('first sign-in shows nothing; the next shows what is new and what was finished', async () => {
    const { svc, set } = fresh();
    const u = await svc.user('u-it-ex3');
    set([item('Job A'), item('Job B')]);
    expect(await svc.sinceAway(u)).toMatchObject({ since: null, added: [], finished: [] });
    set([item('Job B'), item('Job C')]);
    const r = (await svc.sinceAway(u))!;
    expect(r.since).toBeTruthy();
    expect(r.added.map((x) => x.title)).toEqual(['Job C']);
    expect(r.finished.map((x) => x.title)).toEqual(['Job A']);
    expect(await svc.sinceAway(u)).toMatchObject({ added: [], finished: [] });
  });

  it('follows the person alert choices: a muted topic is not news', async () => {
    const { svc, set } = fresh();
    const u = await svc.user('u-it-ex3');
    set([]);
    await svc.sinceAway(u);
    await svc.setMyAlertPrefs(u, { digest: true, muted: ['IT job'] });
    set([item('Muted job'), item('Other', 'Leave')]);
    expect((await svc.sinceAway(u))!.added.map((x) => x.title)).toEqual(['Other']);
  });

  it("is kept on the person's own record only; another person's starting point is untouched", async () => {
    const { store, svc, set } = fresh();
    const a = await svc.user('u-it-ex3');
    const b = await svc.user('u-it-ex2');
    set([item('Only for A')]);
    await svc.sinceAway(a);
    expect((await store.get('people', a.personId!))!.alertSeen!.items.map((x) => x.title)).toEqual(['Only for A']);
    expect((await store.get('people', b.personId!))!.alertSeen ?? null).toBeNull();
    const coo = await svc.user('u-coo');
    if (!coo.personId) expect(await svc.sinceAway(coo)).toBeNull();
  });
});
