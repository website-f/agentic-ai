/**
 * ID, name and plate handling for the gate (B10, B32, B33, B36, DEC-035, DEC-036).
 *
 * The full ID number is never stored or sent by Prima Home. Prima Secure seals it for the
 * group's in-house server. Prima Home only ever sees the kind and the last 4 characters.
 * The watch list (B12) matches a banned person's ID with a salted hash, checked on the
 * device, so neither side holds the number.
 */
import { sha256Hex } from './encoding';

export type IdKind = 'mykad' | 'licence' | 'passport' | 'authority_card' | 'other';
export const ID_KINDS: readonly IdKind[] = ['mykad', 'licence', 'passport', 'authority_card', 'other'];

/** Upper case, letters and digits only. "880101-14-5566" and "880101145566" are the same ID. */
export function normalizeIdNumber(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** The only part of an ID number any screen may show. */
export function idLast4(raw: string): string {
  const n = normalizeIdNumber(raw);
  if (n.length < 4) throw new Error('ID number too short');
  return n.slice(-4);
}

/**
 * Salted hash of an ID number for the watch list (watchlist.upserted idSalt, idHash).
 * The office types the number once; Prima Home keeps only salt, hash and last 4. The device
 * hashes each ID it records with the entry's salt and compares, with no internet.
 */
export async function watchIdHash(salt: string, kind: IdKind, raw: string): Promise<string> {
  return sha256Hex(`${salt}:${kind}:${normalizeIdNumber(raw)}`);
}

/** The ID key the pattern rules use ("one ID under different names"): kind plus last 4. */
export function idKey(kind: string | null | undefined, last4: string | null | undefined): string | null {
  return kind && last4 ? `${kind}:${last4.toUpperCase()}` : null;
}

/** "WXY 1234", "wxy1234" and "W X Y-1234" are one plate. */
export function normalizePlate(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

const NAME_NOISE = new Set(['BIN', 'BINTI', 'BT', 'BTE', 'B', 'A/L', 'A/P', 'AL', 'AP', 'S/O', 'D/O', 'SO', 'DO', 'MR', 'MRS', 'MS', 'DR', 'MOHD', 'MUHAMMAD', 'MOHAMAD', 'MOHAMMAD', 'MUHAMAD']);

/** Name tokens used to compare a pass name with the name on an ID card. */
export function nameTokens(raw: string): string[] {
  return raw
    .toUpperCase()
    .replace(/[@.,'`’\-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 0 && !NAME_NOISE.has(t));
}

export function normalizeName(raw: string): string {
  return nameTokens(raw).join(' ');
}

/**
 * Does the name on the ID match the name on the pass (B32, loophole 3)?
 * Every token of the shorter name must appear in the longer one, and at least one
 * token must match. "Ali" matches "Ali bin Abu"; "Ahmad" does not match "Ali bin Abu".
 * A pass forwarded to another person fails here.
 */
export function namesMatch(passName: string, idName: string): boolean {
  const a = nameTokens(passName);
  const b = nameTokens(idName);
  if (a.length === 0 || b.length === 0) return false;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  const longSet = new Set(long);
  return short.every((t) => longSet.has(t));
}
