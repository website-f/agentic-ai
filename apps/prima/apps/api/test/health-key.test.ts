// Health detail key (security checklist item 3): /api/health stays open; the detail pages need the key once it is set.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { HealthController } from '../src/controllers';
import { OrgHealthController } from '../src/org.controller';
import { HEALTH_KEY_HEADER, HealthDetailGuard, healthDetailAllowed, healthDetailKey } from '../src/health-key';

const KEY = 'synthetic-health-key-0001';
const ctx = (headers: Record<string, string | string[]>) => ({ switchToHttp: () => ({ getRequest: () => ({ headers }) }) }) as never;

describe('health detail key', () => {
  it('is off unless a real key is set, so nothing changes before the deploy job has it', () => {
    assert.equal(healthDetailKey({}), null);
    assert.equal(healthDetailKey({ HEALTH_DETAIL_KEY: '  ' }), null);
    assert.equal(healthDetailKey({ HEALTH_DETAIL_KEY: 'short' }), null);
    assert.equal(healthDetailAllowed(undefined, {}), true);
    assert.equal(healthDetailKey({ HEALTH_DETAIL_KEY: KEY }), KEY);
  });

  it('once set, only the same key opens the detail pages', () => {
    const env = { HEALTH_DETAIL_KEY: KEY };
    assert.equal(healthDetailAllowed(KEY, env), true);
    for (const wrong of [undefined, '', 'nope', KEY + 'x', KEY.slice(1), ['a'] as unknown])
      assert.equal(healthDetailAllowed(wrong, env), false);
  });

  it('the guard answers Not found without the key and lets the key through', () => {
    const saved = process.env.HEALTH_DETAIL_KEY;
    process.env.HEALTH_DETAIL_KEY = KEY;
    try {
      const g = new HealthDetailGuard();
      assert.throws(() => g.canActivate(ctx({})), /Not Found/);
      assert.throws(() => g.canActivate(ctx({ [HEALTH_KEY_HEADER]: 'wrong-key-wrong-key' })), /Not Found/);
      assert.equal(g.canActivate(ctx({ [HEALTH_KEY_HEADER]: KEY })), true);
    } finally {
      if (saved === undefined) delete process.env.HEALTH_DETAIL_KEY;
      else process.env.HEALTH_DETAIL_KEY = saved;
    }
  });

  it('guards every detail page but not the plain health check the probes use', () => {
    const guarded = (cls: { prototype: object }, m: string) =>
      ((Reflect.getMetadata(GUARDS_METADATA, (cls.prototype as Record<string, unknown>)[m] as object) ?? []) as unknown[]).includes(
        HealthDetailGuard,
      );
    for (const m of ['release', 'files', 'companyOffice', 'schema']) assert.ok(guarded(HealthController, m), m);
    assert.ok(guarded(OrgHealthController, 'orgLinks'));
    assert.equal(guarded(HealthController, 'health'), false);
  });
});
