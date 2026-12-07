import { RULES } from '@prima/core';

/**
 * Real guard pay switch. Rule PAY-GUARD has `primaPays` on since Fauzan's go of 7 Dec 2026 ("Full build, on now
 * everywhere"; JA keeps running in parallel), so every stage pays from Prima and GUARD_PAY_PRIMA_PAYS is no longer
 * needed. It is kept so a build with the rule turned back off can still try the full flow on staging (Fauzan, 2 Dec
 * 2026: "What stay off. On now. We need to try."); with the rule off, asking for it anywhere but PRIMA_STAGE=staging
 * stops the API.
 */
export function guardPayStagingConfig(env: NodeJS.ProcessEnv = process.env): { primaPays: boolean } {
  if (RULES.guardPayroll.value.primaPays) return { primaPays: true };
  const asked = env.GUARD_PAY_PRIMA_PAYS?.trim() === 'true';
  if (!asked) return { primaPays: false };
  if (env.PRIMA_STAGE !== 'staging') throw new Error('GUARD_PAY_PRIMA_PAYS=true is for staging only (PRIMA_STAGE=staging).');
  (RULES.guardPayroll.value as { primaPays: boolean }).primaPays = true;
  return { primaPays: true };
}
