/**
 * Signed visit passes (B1, B2, B26, W2.15, Part 4.5).
 *
 * The pass is signed with an Ed25519 private key that never leaves Prima Home's server.
 * The site device holds only the public keys, so a stolen or copied device cannot make
 * passes (loophole 25). The QR carries the pass number and the little the device needs to
 * check it with no internet.
 *
 * QR text:  PH1.<claims>.<signature>[.<rotating code>]
 */
import { buf, fromBase64Url, fromUtf8, subtle, toBase64Url, utf8 } from './encoding';
import { checkRotatingCode } from './rotating';
import { namesMatch } from './identity';

export const PASS_PREFIX = 'PH1';

export interface PassClaims {
  /** Format version. */
  v: 1;
  passId: string;
  estateId: string;
  /** A newer revision always wins; an old "allowed" never replaces a newer "cancelled". */
  revision: number;
  /** Which QR signing key signed it (passkeys.update). */
  qrKeyId: string;
  /** Unix seconds. */
  validFrom: number;
  validTo: number;
}

export interface PublicKeyEntry {
  qrKeyId: string;
  /** Raw 32-byte Ed25519 public key, base64url. */
  publicKey: string;
  /** Unix seconds. */
  validFrom: number;
  validTo: number | null;
}

export async function generateSigningKeyPair(): Promise<{ privatePkcs8: string; publicRaw: string }> {
  const kp = (await subtle().generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const priv = new Uint8Array(await subtle().exportKey('pkcs8', kp.privateKey));
  const pub = new Uint8Array(await subtle().exportKey('raw', kp.publicKey));
  return { privatePkcs8: toBase64Url(priv), publicRaw: toBase64Url(pub) };
}

export async function signPass(claims: PassClaims, privatePkcs8: string): Promise<string> {
  const key = await subtle().importKey('pkcs8', buf(fromBase64Url(privatePkcs8)), { name: 'Ed25519' }, false, ['sign']);
  const body = toBase64Url(utf8(JSON.stringify(claims)));
  const sig = new Uint8Array(await subtle().sign('Ed25519', key, buf(utf8(`${PASS_PREFIX}.${body}`))));
  return `${PASS_PREFIX}.${body}.${toBase64Url(sig)}`;
}

/** The text the guest's screen turns into a QR: the signed pass plus the code of the moment. */
export function qrText(signedPass: string, rotating: string): string {
  return `${signedPass}.${rotating}`;
}

export interface ParsedQr {
  signedPass: string;
  claims: PassClaims;
  signature: Uint8Array;
  rotating: string | null;
}

export function parseQr(text: string): ParsedQr | null {
  const parts = text.trim().split('.');
  if (parts[0] !== PASS_PREFIX || (parts.length !== 3 && parts.length !== 4)) return null;
  try {
    const claims = JSON.parse(fromUtf8(fromBase64Url(parts[1]))) as PassClaims;
    if (claims.v !== 1 || typeof claims.passId !== 'string' || typeof claims.estateId !== 'string' || typeof claims.qrKeyId !== 'string') return null;
    return {
      signedPass: parts.slice(0, 3).join('.'),
      claims,
      signature: fromBase64Url(parts[2]),
      rotating: parts[3] ?? null,
    };
  } catch {
    return null;
  }
}

export async function verifySignature(parsed: ParsedQr, keys: PublicKeyEntry[], nowSec: number): Promise<boolean> {
  const entry = keys.find((k) => k.qrKeyId === parsed.claims.qrKeyId);
  if (!entry) return false;
  // A key retired before the pass was issued is not trusted; a pass outlives its key's retirement only to its own end.
  if (nowSec < entry.validFrom - 300) return false;
  if (entry.validTo !== null && entry.validTo < Math.min(nowSec, parsed.claims.validTo)) return false;
  const key = await subtle().importKey('raw', buf(fromBase64Url(entry.publicKey)), { name: 'Ed25519' }, false, ['verify']);
  const [prefix, body] = parsed.signedPass.split('.');
  return subtle().verify('Ed25519', key, buf(parsed.signature), buf(utf8(`${prefix}.${body}`)));
}

/** What the site device holds for each expected visitor, from the "expected visitor" message. */
export interface ExpectedPass {
  passId: string;
  estateId: string;
  revision: number;
  status: 'active' | 'revoked';
  guestName: string;
  unitLabel: string;
  plate: string | null;
  validFrom: number;
  validTo: number;
  entriesAllowed: number;
  /** Entries the device knows of (its own plus synced). */
  entriesUsed: number;
  /** For regular passes: allowed weekdays (0 = Sunday) and daily window "HH:MM". */
  days?: number[] | null;
  dailyFrom?: string | null;
  dailyTo?: string | null;
  /** Seed for the rotating code, base64url. */
  rotationSeed: string;
}

export type GateColour = 'green' | 'amber' | 'red';

export type GateReason =
  | 'ok'
  | 'not_a_pass'
  | 'bad_signature'
  | 'wrong_estate'
  | 'unknown_pass'
  | 'revoked'
  | 'stale_revision'
  | 'not_yet_valid'
  | 'expired'
  | 'outside_days_or_hours'
  | 'used_up'
  | 'screenshot_or_old_code'
  | 'name_mismatch'
  | 'device_out_of_date';

export interface GateCheck {
  colour: GateColour;
  reasons: GateReason[];
  claims?: PassClaims;
  expected?: ExpectedPass;
}

export interface GateCheckInput {
  qr: string;
  estateId: string;
  keys: PublicKeyEntry[];
  /** The device's list of expected visitors, by pass id. */
  expected: Map<string, ExpectedPass> | Record<string, ExpectedPass>;
  nowMs: number;
  /** Estate local time offset in minutes (Malaysia is +480). */
  tzOffsetMinutes?: number;
  /** The name on the ID card, when the guard has it. */
  idName?: string;
  /** Seconds since the device last synced, and the estate's limit (W2.6, proposed 4 hours). */
  secondsSinceSync?: number;
  offlineLimitSeconds?: number;
}

/**
 * The check the gate makes when a QR is scanned (W2.1, W2.15, W2.17).
 * Green: let in after ID. Amber: treat as a walk-in. Red: refuse and log.
 * Works with no internet.
 */
export async function checkPassAtGate(input: GateCheckInput): Promise<GateCheck> {
  const parsed = parseQr(input.qr);
  if (!parsed) return { colour: 'red', reasons: ['not_a_pass'] };
  const nowSec = Math.floor(input.nowMs / 1000);
  const { claims } = parsed;
  if (!(await verifySignature(parsed, input.keys, nowSec))) return { colour: 'red', reasons: ['bad_signature'], claims };
  if (claims.estateId !== input.estateId) return { colour: 'red', reasons: ['wrong_estate'], claims };

  const exp = input.expected instanceof Map ? input.expected.get(claims.passId) : input.expected[claims.passId];
  if (!exp) {
    // Signed but not in the device's list: the device may be behind. Never green on a vehicle or a QR alone.
    return { colour: 'amber', reasons: ['unknown_pass'], claims };
  }
  const red: GateReason[] = [];
  const amber: GateReason[] = [];
  if (exp.status === 'revoked') red.push('revoked');
  if (claims.revision < exp.revision) red.push('stale_revision');
  if (!parsed.rotating || !(await checkRotatingCode(fromBase64Url(exp.rotationSeed), parsed.rotating, input.nowMs))) {
    red.push('screenshot_or_old_code');
  }
  if (exp.entriesUsed >= exp.entriesAllowed) red.push('used_up');
  if (input.idName !== undefined && !namesMatch(exp.guestName, input.idName)) red.push('name_mismatch');

  const from = Math.max(claims.validFrom, exp.validFrom);
  const to = Math.min(claims.validTo, exp.validTo);
  if (nowSec < from) amber.push('not_yet_valid');
  if (nowSec > to) amber.push('expired');
  if (!withinDaysAndHours(exp, input.nowMs, input.tzOffsetMinutes ?? 480)) amber.push('outside_days_or_hours');
  if (
    input.secondsSinceSync !== undefined &&
    input.offlineLimitSeconds !== undefined &&
    input.secondsSinceSync > input.offlineLimitSeconds &&
    exp.validTo - exp.validFrom > 86400
  ) {
    // W2.6: offline past the estate's limit, long passes become walk-ins, since a cancel may not have arrived.
    amber.push('device_out_of_date');
  }
  if (red.length) return { colour: 'red', reasons: [...red, ...amber], claims, expected: exp };
  if (amber.length) return { colour: 'amber', reasons: amber, claims, expected: exp };
  return { colour: 'green', reasons: ['ok'], claims, expected: exp };
}

export function withinDaysAndHours(
  exp: Pick<ExpectedPass, 'days' | 'dailyFrom' | 'dailyTo'>,
  nowMs: number,
  tzOffsetMinutes: number,
): boolean {
  const local = new Date(nowMs + tzOffsetMinutes * 60_000);
  if (exp.days && exp.days.length && !exp.days.includes(local.getUTCDay())) return false;
  if (exp.dailyFrom && exp.dailyTo) {
    const mins = local.getUTCHours() * 60 + local.getUTCMinutes();
    const [fh, fm] = exp.dailyFrom.split(':').map(Number);
    const [th, tm] = exp.dailyTo.split(':').map(Number);
    const f = fh * 60 + fm;
    const t = th * 60 + tm;
    if (f <= t ? mins < f || mins > t : mins < f && mins > t) return false;
  }
  return true;
}
