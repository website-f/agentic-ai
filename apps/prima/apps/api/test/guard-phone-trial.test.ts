// Fauzan's review, 30 Nov 2026: "Restrict the trial to the test account and confirm an ordinary guard stays out".
// The API's own pilot gate (the one guardPhoneAdmits uses) with the staging settings. No database needed.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { guardLoginFor, type Person } from '@prima/core';
import { pilotAdmits } from '../src/auth';

const person = (id: string, staffNo: string, role = 'guard') =>
  ({ id, companyId: 'co-sasa', name: 'Synthetic', staffNo, role, status: 'active' }) as unknown as Person;

describe('guard phone trial on staging', () => {
  const staging = { PRIMA_ROLLOUTS: 'all_office,guard_phone_trial' };
  it('lets the synthetic test guard past the pilot and keeps an ordinary guard out', () => {
    assert.equal(pilotAdmits(guardLoginFor(person('p-test-guard-co-sasa', 'TEST-GUARD-1')), staging), true);
    assert.equal(pilotAdmits(guardLoginFor(person('p-ja-co-sasa-G123', 'G123')), staging), false);
    assert.equal(pilotAdmits(guardLoginFor(person('p-ja-co-sasa-TEST-GUARD-1', 'TEST-GUARD-1')), staging), false);
  });
  it('without the trial the test guard is refused too', () => {
    assert.equal(pilotAdmits(guardLoginFor(person('p-test-guard-co-sasa', 'TEST-GUARD-1')), { PRIMA_ROLLOUTS: 'all_office' }), false);
  });
});
