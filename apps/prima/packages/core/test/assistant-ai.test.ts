// The Prima helper's online reader (kind 'assistant'): only what the rules missed goes online, with private numbers
// taken out; every value is checked and marked for the person. Synthetic data only; no provider is called.
import { describe, expect, it } from 'vitest';
import {
  ASSISTANT_ACTIONS,
  MemoryStore,
  PrimaService,
  assistantAiFill,
  assistantAiInput,
  assistantAiScrub,
  assistantAiValue,
  generateDataset,
  myt,
} from '../src';

const TODAY = '2026-11-23';
const NOW = myt(TODAY, '10:00');
const leave = ASSISTANT_ACTIONS.find((a) => a.id === 'leave')!;

describe('online reader for the Prima helper', () => {
  it('takes out IC, phone, e-mail and long numbers but keeps dates and amounts', () => {
    const s = assistantAiScrub('IC 900101-10-1234 call 012-345 6789 mail a.b@x.com acct 1234567890123 RM 250 on 22/11');
    expect(s).not.toMatch(/900101|012-345|a\.b@x|1234567890123/);
    expect(s).toContain('RM 250 on 22/11');
    const t = assistantAiScrub('IC 900101 10 1234, passport PA1234567, RM 80 on 3/12');
    expect(t).not.toMatch(/900101|PA1234567/);
    expect(t).toContain('RM 80 on 3/12');
  });

  it('asks only for the empty plain fields, and checks each value', () => {
    const draft = {
      actionId: 'leave',
      alternatives: [],
      skillId: null,
      values: { kind: 'ANNUAL' },
      origins: { kind: 'said' as const },
      missing: ['from', 'to', 'reason'],
      notes: [],
    };
    const ask = assistantAiInput({
      text: 'cuti tahunan minggu depan Isnin sampai Rabu',
      today: TODAY,
      actions: [leave],
      draft,
      actionChosen: false,
    })!;
    expect(ask.fields.map((f) => f.name)).toEqual(['from', 'to', 'illness', 'clinic', 'mcNo']);
    expect(ask.jobs).toEqual([]);
    const filled = assistantAiFill(draft, leave, ask, {
      job: null,
      values: [
        { name: 'from', value: '2026-11-30' },
        { name: 'to', value: '2026-12-02' },
        { name: 'kind', value: 'SICK' },
        { name: 'mcNo', value: '' },
        { name: 'clinic', value: '2026-13-40' },
      ],
    });
    expect(filled.values).toMatchObject({ kind: 'ANNUAL', from: '2026-11-30', to: '2026-12-02' });
    expect(filled.origins.from).toBe('ai');
    expect(filled.origins.kind).toBe('said'); // a value the rules found is never replaced
    expect(assistantAiValue(leave.fields[1], '2026-02-30')).toBeNull();
    expect(assistantAiValue(leave.fields[0], 'HOLIDAY')).toBeNull();
  });

  it('a job the rules could not tell: only the person’s own jobs are offered, and a number must be in the words', async () => {
    const svc = new PrimaService(new MemoryStore(generateDataset({ today: TODAY, now: NOW })), () => NOW);
    const u = await svc.user('u-cm-sasa');
    const prep = await svc.assistant.aiPrep(u, { text: 'xyz abc qwe' });
    expect(prep).not.toBeNull();
    expect(prep!.input.jobs.length).toBeGreaterThan(0);
    expect(prep!.input.fields).toEqual([]);
    const notMine = await svc.assistant.aiApply(u, { text: 'xyz abc qwe' }, prep!.input, { job: 'no-such-job', values: [] });
    expect(notMine.online).toBe('nothing');
    const job = prep!.input.jobs[0].id;
    const picked = await svc.assistant.aiApply(u, { text: 'xyz abc qwe' }, prep!.input, { job, values: [] });
    expect(picked.online).toBe('job');
    expect(picked.draft.actionId).toBe(job);
  });
});
