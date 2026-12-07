/**
 * Ringgit on screen, one way for every screen (6 Dec 2026 housekeeping: about 90 screens each had their own copy).
 * rm(1234.5) is "RM1,234.50"; rmOr('Unknown')(null) is "Unknown" and a number as rm.
 */
const TWO = { minimumFractionDigits: 2, maximumFractionDigits: 2 } as const;

export function rm(n: number): string {
  return `RM${n.toLocaleString('en-MY', TWO)}`;
}

/** rm for an amount that may be missing: the word to show when it is. */
export function rmOr(missing: string): (n: number | null | undefined) => string {
  return (n) => (n == null ? missing : rm(n));
}
