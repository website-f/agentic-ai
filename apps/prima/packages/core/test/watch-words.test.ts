import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, RULES, generateDataset, myt, watchHits } from '../src';

// Watch words (idea 6, Fauzan 12 Dec 2026). Synthetic data only.
const TODAY = '2026-11-04';
const NOW = myt(TODAY, '10:00');

async function fresh() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const store = new MemoryStore(ds);
  const svc = new PrimaService(store, () => NOW);
  const site = ds.sites.find((s) => s.companyId === 'co-sasa')!;
  await store.insert('postLogs', {
    id: 'pl-watch-1',
    companyId: 'co-sasa',
    siteId: site.id,
    at: myt(TODAY, '08:00'),
    personId: 'p-x',
    staffNo: 'S-SYN-1',
    name: 'Synthetic Guard',
    kind: 'observation',
    text: 'Lelaki membawa PISTOL dekat pagar belakang',
    correctsId: null,
    photoIds: [],
    receivedAt: myt(TODAY, '08:00'),
  } as never);
  await store.insert('postLogs', {
    id: 'pl-watch-2',
    companyId: 'co-sasa',
    siteId: site.id,
    at: myt(TODAY, '08:30'),
    personId: 'p-x',
    staffNo: 'S-SYN-1',
    name: 'Synthetic Guard',
    kind: 'routine',
    text: 'Pegawai polisi insurans datang, semua baik',
    correctsId: null,
    photoIds: [],
    receivedAt: myt(TODAY, '08:30'),
  } as never);
  return { ds, store, svc };
}

describe('watch words (idea 6)', () => {
  it('matches whole words only, any case', () => {
    expect(watchHits('Ada PISTOL!', ['pistol'])).toEqual(['pistol']);
    expect(watchHits('pegawai polisi', ['polis'])).toEqual([]);
  });

  it('CMS sees the post log line once; Seen is one tap and stays seen', async () => {
    const { svc } = await fresh();
    const head = await svc.user('u-cms-head');
    let v = await svc.watchWordsView(head);
    expect(v.words).toEqual(RULES.watchWords.value.words);
    const hit = v.hits.find((h) => h.key === 'postlog:pl-watch-1')!;
    expect(hit.words).toEqual(['pistol']);
    expect(v.hits.some((h) => h.key === 'postlog:pl-watch-2')).toBe(false);
    await svc.watchWordSeen(head, hit.key);
    await svc.watchWordSeen(head, hit.key);
    v = await svc.watchWordsView(head);
    expect(v.hits.some((h) => h.key === hit.key)).toBe(false);
  });

  it('a muted word stops showing; the Arms Control Manager sees who muted it and keeps the list', async () => {
    const { svc } = await fresh();
    const head = await svc.user('u-cms-head');
    await svc.muteWatchWord(head, 'pistol', true);
    const v = await svc.watchWordsView(await svc.user('u-pwvsb-arms'));
    expect(v.muted.map((m) => [m.word, m.by])).toEqual([['pistol', head.name]]);
    expect(v.hits.some((h) => h.key === 'postlog:pl-watch-1')).toBe(false);
    await expect(svc.setWatchWords(head, ['pistol'])).rejects.toThrow();
    const arms = await svc.user('u-pwvsb-arms');
    expect(v.canEdit).toBe(true);
    {
      await svc.setWatchWords(arms, ['Rompakan', 'senjata', 'x']);
      const after = await svc.watchWordsView(head);
      expect(after.words).toEqual(['rompakan', 'senjata']);
      expect(after.muted).toEqual([]);
    }
  });

  it('only CMS and arms leaders; a company manager and a guard are refused', async () => {
    const { svc } = await fresh();
    await expect(svc.watchWordsView(await svc.user('u-cm-sasa'))).rejects.toThrow();
    await expect(svc.watchWordSeen(await svc.user('u-cm-sasa'), 'postlog:pl-watch-1')).rejects.toThrow();
    await expect(svc.watchWordsView(await svc.user('u-guard-sasa-1'))).rejects.toThrow();
  });
});
