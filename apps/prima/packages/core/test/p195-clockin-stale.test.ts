import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, myt } from '../src';

const TODAY = '2026-10-26';
const NOW = myt(TODAY, '10:30');
function fresh() {
  const store = new MemoryStore(generateDataset({ today: TODAY, now: NOW }));
  return { store, svc: new PrimaService(store, () => NOW) };
}

/** P195 (audit against upstream bd6b6618): clocking in over a clock left open on an earlier day closes that one first. */
describe('Clock-in over a clock left open on an earlier day', () => {
  it('closes the old clock flagged NO_SIGN_OUT and keeps one open clock', async () => {
    const { svc, store } = fresh();
    const u = await svc.user('u-cm-inas');
    const img = 'data:image/jpeg;base64,' + btoa('p195-a');
    const old = await svc.staffClockIn(u, { image: img, capturedAt: NOW, lat: 3.0568, lng: 101.5851, accuracyM: 8, face: null });
    await store.update('staffClocks', old.id, { in: { ...old.in, receivedAt: '2026-10-25T09:00:00+08:00' } });
    const img2 = 'data:image/jpeg;base64,' + btoa('p195-b');
    const later = new PrimaService(store, () => myt(TODAY, '10:31'));
    const now = await later.staffClockIn(u, { image: img2, capturedAt: myt(TODAY, '10:31'), lat: 3.0568, lng: 101.5851, accuracyM: 8, face: null });
    expect(now.id).not.toBe(old.id);
    const closed = (await store.get('staffClocks', old.id))!;
    expect(closed.flags).toContain('NO_SIGN_OUT');
    expect(closed.out).not.toBeNull();
    const open = (await store.list('staffClocks', { userId: u.id })).filter((c) => !c.out);
    expect(open.map((c) => c.id)).toEqual([now.id]);
  });
});
