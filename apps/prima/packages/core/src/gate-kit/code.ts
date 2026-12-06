/**
 * The 6-digit typed code (B1, B26, W2.15). Five wrong tries lock the gate's code entry for
 * 10 minutes and every try is logged. The device holds only a salt and hash of each code.
 */
import { sha256Hex } from './encoding';

export const CODE_MAX_TRIES = 5;
export const CODE_LOCK_SECONDS = 600;

/** codeHash in pass.upserted: lowercase hex SHA-256 of "<salt>:<code>". */
export async function hashPassCode(salt: string, code: string): Promise<string> {
  return sha256Hex(`${salt}:${code}`);
}

export function isSixDigitCode(code: string): boolean {
  return /^\d{6}$/.test(code);
}

/** Lock state for code entry on one device (the server keeps its own per estate). */
export class CodeLock {
  private failures: number[] = [];
  private lockedUntil = 0;

  constructor(
    private readonly maxTries = CODE_MAX_TRIES,
    private readonly lockSeconds = CODE_LOCK_SECONDS,
  ) {}

  isLocked(nowMs: number): boolean {
    return nowMs < this.lockedUntil;
  }

  lockedUntilMs(): number {
    return this.lockedUntil;
  }

  /** Call after each wrong code. Returns true if this try caused a lock. */
  fail(nowMs: number): boolean {
    this.failures = this.failures.filter((t) => nowMs - t < this.lockSeconds * 1000);
    this.failures.push(nowMs);
    if (this.failures.length >= this.maxTries) {
      this.lockedUntil = nowMs + this.lockSeconds * 1000;
      this.failures = [];
      return true;
    }
    return false;
  }

  succeed(): void {
    this.failures = [];
  }
}
