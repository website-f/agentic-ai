import 'reflect-metadata';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { RULES } from '@prima/core';
import { guardPayStagingConfig } from '../src/guard-pay-staging';

describe('real guard pay switch (staging only)', () => {
  it('stays trial unless asked; refused outside staging; on for staging', () => {
    const before = RULES.guardPayroll.value.primaPays;
    try {
      assert.equal(guardPayStagingConfig({}).primaPays, false);
      assert.throws(() => guardPayStagingConfig({ GUARD_PAY_PRIMA_PAYS: 'true' }), /staging only/);
      assert.throws(() => guardPayStagingConfig({ GUARD_PAY_PRIMA_PAYS: 'true', PRIMA_STAGE: 'production' }), /staging only/);
      assert.equal(RULES.guardPayroll.value.primaPays, false);
      assert.equal(guardPayStagingConfig({ GUARD_PAY_PRIMA_PAYS: 'true', PRIMA_STAGE: 'staging' }).primaPays, true);
      assert.equal(RULES.guardPayroll.value.primaPays, true);
    } finally {
      (RULES.guardPayroll.value as { primaPays: boolean }).primaPays = before;
    }
  });
});
