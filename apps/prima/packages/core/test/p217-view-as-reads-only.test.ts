import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, myt } from '../src';

// Agentic Office (P217, 25 Dec 2026): "View as" only reads. My work and Team work open the day's duties as tasks, so
// both stopped with an error there. A read-only visit now shows the page and leaves the writing to the person's own
// next visit. Mock data only.
const TODAY = '2026-12-24';
const NOW = myt(TODAY, '10:00');

describe('View as reads My work without writing the day duties (P217)', () => {
  it('writes nothing while it only reads, then opens the duties on the person own visit', async () => {
    const store = new MemoryStore(generateDataset({ today: TODAY, now: NOW }));
    const svc = new PrimaService(store, () => NOW);
    const me = await svc.user('u-it-ex3');
    const tasks = async () => (await store.list('workTasks')).filter((t) => t.userId === me.id).length;
    const before = await tasks();

    svc.readOnly = true;
    const seen = await svc.myWork(me);
    expect(seen.playbook.key).toBe('it:executive');
    expect(await tasks()).toBe(before);

    svc.readOnly = false;
    const own = await svc.myWork(me);
    expect(own.open.some((t) => t.source === 'playbook' && t.period === TODAY)).toBe(true);
    expect(await tasks()).toBeGreaterThan(before);
  });
});
