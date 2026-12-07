// Clocking files online reader (Fauzan, 2 Dec 2026: "Do ai reading"): off unless switched on, capped per team, audit
// of metadata only, a failure is never an error. A fake model; never a live provider. Synthetic data only.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { memoryAiBudget, type ClockAiInput, type User } from '@prima/core';
import { ClockAiService, clockAiConfig, type ClockAiAuditEvent } from '../src/clock-files-ai';

const user = { id: 'u-cm', name: 'CM', role: 'company_manager', companyIds: new Set(['co-a']), department: null } as unknown as User;
const input: ClockAiInput = { month: '2026-11', lines: [{ n: 1, text: 'S01 3/11 7.00 19.00' }], unknown: [], guards: [], checkpoints: [] };
const price = { usdPerMTokIn: 1, usdPerMTokOut: 4, usdPerMTokCached: 0.5 };

describe('clocking files online reader', () => {
  it('is off unless "clock-files" is listed and the Azure settings and price are set', () => {
    assert.equal(clockAiConfig({}), null);
    assert.equal(clockAiConfig({ AI_AGENT_KINDS: 'key-in' }), null);
    assert.equal(clockAiConfig({ AI_AGENT_KINDS: 'clock-files' }), null);
  });

  it('never runs on a budget kept in memory outside tests', async () => {
    const s = new ClockAiService(
      { model: { read: async () => ({ raw: {}, tokensIn: 1, tokensOut: 1 }) }, price },
      { append: async () => undefined },
      { timeoutMs: 1000, now: Date.now, capUsd: 25 },
    );
    assert.deepEqual(await s.read(user, input), { outcome: 'off', raw: null });
  });

  it('reads once, records metadata only, and stops at the cap', async () => {
    const audit: ClockAiAuditEvent[] = [];
    const s = new ClockAiService(
      { model: { read: async () => ({ raw: { lines: [], matches: [] }, tokensIn: 1000, tokensOut: 100 }) }, price },
      { append: async (e) => void audit.push(e) },
      { timeoutMs: 1000, now: Date.now, capUsd: 25, memoryBudgetForTests: true },
      memoryAiBudget(0.0001),
    );
    const first = await s.read(user, input);
    assert.equal(first.outcome, 'limit');
    const ok = new ClockAiService(
      { model: { read: async () => ({ raw: { lines: [], matches: [] }, tokensIn: 1000, tokensOut: 100 }) }, price },
      { append: async (e) => void audit.push(e) },
      { timeoutMs: 1000, now: Date.now, capUsd: 25, memoryBudgetForTests: true },
    );
    assert.equal((await ok.read(user, input)).outcome, 'used');
    assert.equal(audit.length, 1);
    assert.ok(!JSON.stringify(audit).includes('S01'), 'the lines never go into the audit');
  });

  it('a provider failure leaves the lines unread, never an error', async () => {
    const s = new ClockAiService(
      {
        model: {
          read: async () => {
            throw new Error('down');
          },
        },
        price,
      },
      { append: async () => undefined },
      { timeoutMs: 1000, now: Date.now, capUsd: 25, memoryBudgetForTests: true },
    );
    assert.deepEqual(await s.read(user, input), { outcome: 'failed', raw: null });
  });
});
