// Retest of 6 Dec 2026, step 2: screens and tabs a person is offered must open. Made-up staff only.
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, myt } from '../src';

const TODAY = '2026-12-06';
const NOW = myt(TODAY, '10:00');
const setup = () => new PrimaService(new MemoryStore(generateDataset({ today: TODAY, now: NOW })), () => NOW);

describe('Polisi IT tab for the people the IT screen offers it to', () => {
  it('the Finance Director and ACT read the IT policy board, and still cannot act on IT work', async () => {
    const svc = setup();
    for (const id of ['u-fd', 'u-act-mgr']) {
      const u = await svc.user(id);
      const b = (await svc.itAct(u, 'policyAct', { op: 'board' })) as { effective: unknown; docs: unknown[] };
      expect(b.effective).toBeTruthy();
      expect(b.docs.length).toBeGreaterThan(0);
      // Only the read-only board: any other policy step stays refused at the IT door.
      await expect(svc.itAct(u, 'policyAct', { op: 'setSettings' })).rejects.toThrow(/Not allowed/);
    }
  });
});
