/**
 * Rotating code for the guest's QR (B26). The code on the guest's screen changes every
 * 30 seconds, so a screenshot stops working. Each pass has its own seed, sent to the site
 * device with the expected-visitor message, so the device can check it with no internet.
 */
import { hmacSha256, utf8 } from './encoding';

export const ROTATION_STEP_SECONDS = 30;

export async function rotatingCode(seed: Uint8Array, atMs: number, stepSeconds = ROTATION_STEP_SECONDS): Promise<string> {
  const step = Math.floor(atMs / 1000 / stepSeconds);
  const mac = await hmacSha256(seed, utf8(`step:${step}`));
  const offset = mac[mac.length - 1] & 0x0f;
  const bin = ((mac[offset] & 0x7f) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
  return String(bin % 1_000_000).padStart(6, '0');
}

/** Accepts the current step and one step either side, for clock drift between phone and device. */
export async function checkRotatingCode(seed: Uint8Array, code: string, atMs: number, window = 1): Promise<boolean> {
  for (let d = -window; d <= window; d++) {
    if ((await rotatingCode(seed, atMs + d * ROTATION_STEP_SECONDS * 1000)) === code) return true;
  }
  return false;
}
