/**
 * The signed link between Prima Home and Prima Secure (K11, Part 4.2), signature v2 as agreed in
 * Prima Secure's docs/prima-home/01-link-contract.md. Both sides use the same text.
 *
 * String to sign, lines joined with "\n":  v2, METHOD, path, timestamp, nonce, keyId, sha256(body).
 * Refused if more than 5 minutes off, if the nonce was used by the key in the last 10 minutes,
 * or on any mismatch. Scope (company, sites, estates) comes from the key, never from the message.
 */
import { hmacSha256, randomBytes, safeEqual, sha256Hex, toBase64Url, toHex, utf8 } from './encoding';

/** Where Prima Home receives Prima Secure's messages. */
export const PH_INBOUND_PREFIX = '/api/integrations/prima-secure/v1';
/** Where Prima Secure receives Prima Home's messages. */
export const PS_INBOUND_PREFIX = '/api/integrations/primahome/v1';
export const FEED_MAX_SKEW_MS = 5 * 60_000;
export const FEED_NONCE_WINDOW_MS = 10 * 60_000;
export const FEED_MAX_MESSAGES = 1000;

export const H_KEY_ID = 'x-prima-key-id';
export const H_TIMESTAMP = 'x-prima-timestamp';
export const H_NONCE = 'x-prima-nonce';
export const H_CONTENT_SHA = 'x-prima-content-sha256';
export const H_SIGNATURE = 'x-prima-signature';

/** Prima Home to Prima Secure (01 catalogue, plus call.placed). */
export type PhToPsKind =
  | 'pass.upserted'
  | 'pass.cancelled'
  | 'walkin.answer'
  | 'unit.rule'
  | 'units.roll'
  | 'consent.withdrawn'
  | 'passkeys.update'
  | 'watchlist.upserted'
  | 'watchlist.ended'
  | 'parcel.code'
  | 'resident.report'
  | 'panic.raised'
  | 'panic.cancelled'
  | 'call.placed'
  | 'complaint.service'
  | 'guarding.change_request'
  | 'guard.task'
  // Build 2 (additions 14 to 22): bookings at the facility door, returns, fire roll call, thanks to a guard.
  | 'booking.upserted'
  | 'booking.cancelled'
  | 'return.upserted'
  | 'rollcall.started'
  | 'rollcall.status'
  | 'rollcall.ended'
  | 'event.upserted'
  | 'lost.upserted'
  | 'guard.thanks'
  // Build 4: the CMS event summary a person signed (N11).
  | 'cms.summary'
  // Prima Secure piece 11: camera clips.
  | 'clip.request'
  | 'clip.stored';

/** Prima Secure to Prima Home (01 catalogue, plus call.request asked by Prima Home). */
export type PsToPhKind =
  | 'walkin.request'
  | 'gate.entered'
  | 'gate.exited'
  | 'gate.refused'
  | 'gate.inside_checked'
  | 'call.request'
  | 'parcel.event'
  | 'case.reply'
  | 'panic.progress'
  | 'device.status'
  | 'service.figures'
  | 'report.monthly'
  | 'booking.checked_in'
  | 'return.event'
  | 'lobby.food'
  | 'rollcall.start'
  | 'rollcall.mark'
  | 'parking.offence'
  | 'lost.item'
  | 'guarding.answer'
  // Build 4 (additions 25 to 30): guard task results, a child stopped at the gate, hardware health, camera clips,
  // face match results (B11, off by default) and CMS events for the operator's summary (N11).
  | 'task.result'
  | 'child.stopped'
  | 'hardware.status'
  | 'gate.clip'
  | 'gate.face_check'
  | 'cms.event'
  // Prima Secure piece 07.
  | 'duty.coverage'
  | 'patrol.rounds'
  | 'incident.summary'
  | 'cms.clip';

export type MessageStatus = 'saved' | 'duplicate' | 'stale' | 'held' | 'refused';

export interface Envelope<K extends string = string, P = Record<string, unknown>> {
  messageId: string;
  kind: K;
  version: number;
  estateId: string;
  companyId: string;
  siteId: string;
  source: 'prima-home' | 'prima-secure';
  subjectId: string;
  revision: number;
  correlationId: string | null;
  occurredAt: string;
  sentAt: string;
  keyId: string;
  payload: P;
}

export interface MessageResult {
  messageId: string;
  status: MessageStatus;
  reason?: string;
}

export async function stringToSign(method: string, path: string, timestamp: string, nonce: string, keyId: string, bodySha256: string): Promise<string> {
  return ['v2', method.toUpperCase(), path, timestamp, nonce, keyId, bodySha256].join('\n');
}

export interface SignInput {
  method: string;
  path: string;
  body: string;
  keyId: string;
  secret: Uint8Array;
  now?: Date;
  nonce?: string;
}

export async function signFeedRequest(i: SignInput): Promise<Record<string, string>> {
  const ts = (i.now ?? new Date()).toISOString();
  const nonce = i.nonce ?? toBase64Url(randomBytes(16));
  const bodySha = await sha256Hex(utf8(i.body));
  const mac = await hmacSha256(i.secret, await stringToSign(i.method, i.path, ts, nonce, i.keyId, bodySha));
  return {
    [H_KEY_ID]: i.keyId,
    [H_TIMESTAMP]: ts,
    [H_NONCE]: nonce,
    [H_CONTENT_SHA]: bodySha,
    [H_SIGNATURE]: `v2=${toHex(mac)}`,
    'content-type': 'application/json',
  };
}

export type VerifyFailure = 'missing_headers' | 'unknown_key' | 'clock_skew' | 'body_hash' | 'bad_signature' | 'replayed_nonce';

export interface VerifyInput {
  method: string;
  path: string;
  /** The raw body exactly as received. */
  body: string;
  headers: Record<string, string | string[] | undefined>;
  now?: Date;
  /** Returns the secret for a key id that may be used in this direction, or null. */
  lookupSecret: (keyId: string) => Promise<Uint8Array | null>;
  /** Records the nonce; returns false if this key used it within the window. */
  claimNonce: (keyId: string, nonce: string) => Promise<boolean>;
}

export async function verifyFeedRequest(v: VerifyInput): Promise<{ ok: true; keyId: string } | { ok: false; reason: VerifyFailure }> {
  const h = (name: string) => {
    const x = v.headers[name];
    return Array.isArray(x) ? x[0] : x;
  };
  const keyId = h(H_KEY_ID);
  const ts = h(H_TIMESTAMP);
  const nonce = h(H_NONCE);
  const contentSha = h(H_CONTENT_SHA);
  const sig = h(H_SIGNATURE);
  if (!keyId || !ts || !nonce || !contentSha || !sig?.startsWith('v2=')) return { ok: false, reason: 'missing_headers' };
  const t = Date.parse(ts);
  if (!Number.isFinite(t) || !/^\d{4}-\d{2}-\d{2}T/.test(ts)) return { ok: false, reason: 'missing_headers' };
  if (Math.abs((v.now ?? new Date()).getTime() - t) > FEED_MAX_SKEW_MS) return { ok: false, reason: 'clock_skew' };
  const secret = await v.lookupSecret(keyId);
  if (!secret) return { ok: false, reason: 'unknown_key' };
  const bodySha = await sha256Hex(utf8(v.body));
  if (!safeEqual(bodySha, contentSha.toLowerCase())) return { ok: false, reason: 'body_hash' };
  const expected = toHex(await hmacSha256(secret, await stringToSign(v.method, v.path, ts, nonce, keyId, bodySha)));
  if (!safeEqual(expected, sig.slice(3).toLowerCase())) return { ok: false, reason: 'bad_signature' };
  if (!(await v.claimNonce(keyId, nonce))) return { ok: false, reason: 'replayed_nonce' };
  return { ok: true, keyId };
}

/**
 * Keys that must never appear in a message between the systems, at any depth (01 "Must never leave").
 * Prima Home checks inbound messages against the same list and refuses them.
 */
export const FORBIDDEN_KEYS = ['staffNo', 'staffNumber', 'personId', 'guardName', 'inBy', 'outBy', 'name', 'pay', 'salary', 'ic', 'idNumber', 'idFull', 'sealed', 'idImage', 'clipUrl'];

export function findForbiddenKey(value: unknown, path = ''): string | null {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const f = findForbiddenKey(value[i], `${path}[${i}]`);
      if (f) return f;
    }
    return null;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      // A companion's "name" is a visitor's name, allowed like visitorName; a figure's "name" is the figure's (07).
      const allowedName = k === 'name' && /companions\[\d+\]$|serviceVehicles\[\d+\]$|figures\[\d+\]$/.test(path);
      if (FORBIDDEN_KEYS.includes(k) && !allowedName) return path ? `${path}.${k}` : k;
      const f = findForbiddenKey(v, path ? `${path}.${k}` : k);
      if (f) return f;
    }
  }
  return null;
}
