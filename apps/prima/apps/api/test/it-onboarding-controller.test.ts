import assert from 'node:assert/strict';
import { it } from 'node:test';
import { AppController } from '../src/controllers';
it('onboarding route forwards exact evidence/version under authenticated actor, malformed version cannot default to zero', async () => {
  const calls: any[] = [];
  const actor = { id: 'synthetic-actor' };
  const db = {
    asUser: async (id: string, fn: any) => {
      assert.equal(id, actor.id);
      return fn({ setItOnboardingStep: (...args: any[]) => calls.push(args) }, actor);
    },
  };
  const c = new AppController(db as any);
  await c.setItOnboardingStep(actor.id, 'record', 'step', { done: true, evidenceRef: 'Synthetic receipt', expectedVersion: 3 });
  assert.deepEqual(calls[0], [actor, 'record', 'step', true, 'Synthetic receipt', 3]);
  for (const done of [undefined, 'false', null])
    assert.throws(
      () => c.setItOnboardingStep(actor.id, 'record', 'step', { done, evidenceRef: 'Reason', expectedVersion: 3 }),
      /explicitly/,
    );
  await c.setItOnboardingStep(actor.id, 'record', 'step', { done: true });
  assert.equal(calls[1][4], '');
  assert.ok(Number.isNaN(calls[1][5]));
});
