import { RULES } from '@prima/core';

/**
 * Real guard pay on staging only (Fauzan, 2 Dec 2026: "What stay off. On now. We need to try."). Rule PAY-GUARD keeps
 * `primaPays` off while the JA Group app pays guards, so every run is a side-by-side trial that cannot be marked paid.
 * GUARD_PAY_PRIMA_PAYS=true lets staging try the full flow (approve, mark paid, advances paid) on staging's records.
 * Prima still only drafts the bank file; no money moves. Anywhere but PRIMA_STAGE=staging the API refuses to start.
 */
export function guardPayStagingConfig(env: NodeJS.ProcessEnv = process.env): { primaPays: boolean } {
  const asked = env.GUARD_PAY_PRIMA_PAYS?.trim() === 'true';
  if (!asked) return { primaPays: RULES.guardPayroll.value.primaPays };
  if (env.PRIMA_STAGE !== 'staging') throw new Error('GUARD_PAY_PRIMA_PAYS=true is for staging only (PRIMA_STAGE=staging).');
  (RULES.guardPayroll.value as { primaPays: boolean }).primaPays = true;
  return { primaPays: true };
}
