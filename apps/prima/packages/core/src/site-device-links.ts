/**
 * Shared site phone sign-in by a Prima device code (Shahirah's OPS test, 30 Nov 2026: "who is gonna sign in as site
 * devices?"; Fauzan, decision card "Prima device code"). Rule SITE-DEVICE-LINK.
 *
 * No person signs in as the site phone. It is a shared phone kept at the post and locked to one site:
 *   1. The OM who covers the site asks for a code for that site, with a reason.
 *   2. The IT Manager or IT Lead approves (never the person who asked), with a comment. Prima makes the site's device
 *      account (one per site, role site_device, that site only) if it is not there yet.
 *   3. The OM presses Show code at the post: a one-time code, shown once, good for a few hours. Only its fingerprint is
 *      kept.
 *   4. The code is typed on the phone. The phone makes its own random key and keeps it; Prima keeps only the key's
 *      fingerprint. From then on the phone opens short sign-in sessions with that key.
 *   5. IT, the CEO or the OM can cut the phone off at any time with a reason; its next request is refused.
 * Every guard still signs each line on the phone with their own staff number and PIN (or face to clock in).
 *
 * Needs module db/modules/site-device-links-v1.sql (not on the release list). The API side is off unless
 * SITE_DEVICE_SIGNIN=on with SITE_DEVICE_SECRET set, and the CEO starts rollout site_devices.
 */
import { sha256Hex } from './audit';
import { registerRollout } from './rollouts';
import { RULES } from './rules';
import { fromMs, toMs } from './time';
import type { Id, IsoDateTime, User } from './types';

export type SiteDeviceLinkStatus = 'requested' | 'refused' | 'approved' | 'enrolled' | 'revoked';

export interface SiteDeviceLink {
  id: Id;
  companyId: Id;
  siteId: Id;
  siteCode: string;
  siteName: string;
  /** The site's device account (u-dev-<siteId>), made when IT approves. */
  userId: Id | null;
  status: SiteDeviceLinkStatus;
  reason: string;
  requestedAt: IsoDateTime;
  requestedBy: string;
  requestedById: Id;
  decidedAt: IsoDateTime | null;
  decidedBy: string | null;
  decidedById: Id | null;
  decisionNote: string | null;
  /** SHA-256 of the one-time code's secret part; null once used or before it is shown. */
  codeHash: string | null;
  codeShownAt: IsoDateTime | null;
  codeExpiresAt: IsoDateTime | null;
  codeShownCount: number;
  /** Wrong codes typed since the code was shown; at the limit the code stops working and a new one must be shown. */
  tries: number;
  /** SHA-256 of the phone's own key; the key itself stays on the phone. */
  phoneKeyHash: string | null;
  phoneLabel: string | null;
  enrolledAt: IsoDateTime | null;
  lastSeenAt: IsoDateTime | null;
  endedAt: IsoDateTime | null;
  endedBy: string | null;
  endedById: Id | null;
  endReason: string | null;
}

/** What screens show: never the fingerprints. */
export type SiteDeviceLinkView = Omit<SiteDeviceLink, 'codeHash' | 'phoneKeyHash'> & { codeLive: boolean };

export function linkView(l: SiteDeviceLink, nowIso: IsoDateTime): SiteDeviceLinkView {
  const { codeHash, phoneKeyHash, ...rest } = l;
  void phoneKeyHash;
  return { ...rest, codeLive: !!codeHash && !!l.codeExpiresAt && toMs(l.codeExpiresAt) > toMs(nowIso) };
}

/** Letters and digits that cannot be misread on a phone screen (no 0/O, 1/I/L). */
export const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

export function randomCode(n: number): string {
  const bytes = new Uint8Array(n * 2);
  globalThis.crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; out.length < n && i < bytes.length; i++) {
    // Reject the top of the byte range so every letter is equally likely.
    if (bytes[i] >= 248) continue;
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return out.length === n ? out : randomCode(n);
}

export const LINK_ID = /^sdl-[2-9A-HJKMNP-Z]{6}$/;
const LINK_PART = /^[2-9A-HJKMNP-Z]{6}$/;
const SECRET_PART = /^[2-9A-HJKMNP-Z]{8}$/;

/** "K7M2QX-9FHT4WPA" typed in any case, with or without spaces or the dash. */
export function parseDeviceCode(raw: unknown): { linkId: Id; secret: string } | null {
  if (typeof raw !== 'string' || raw.length > 40) return null;
  const s = raw.toUpperCase().replace(/[\s-]/g, '');
  if (s.length !== 14) return null;
  const link = s.slice(0, 6);
  const secret = s.slice(6);
  if (!LINK_PART.test(link) || !SECRET_PART.test(secret)) return null;
  return { linkId: `sdl-${link}`, secret };
}

export const codeHashOf = (linkId: Id, secret: string) => sha256Hex(`site-device-code|${linkId}|${secret}`);
export const phoneKeyHashOf = (linkId: Id, key: string) => sha256Hex(`site-device-phone|${linkId}|${key}`);

/** The phone's own key: 43 base64url characters (32 random bytes) made on the phone. */
export const PHONE_KEY = /^[A-Za-z0-9_-]{43}$/;

export const siteDeviceUserId = (siteId: Id) => `u-dev-${siteId}`;

/** A site's shared device account: one site, no grants, no person. */
export function siteDeviceUser(site: { id: Id; companyId: Id; code: string; name: string }): User {
  return {
    id: siteDeviceUserId(site.id),
    name: `Site device ${site.code}`,
    title: `Shared device at ${site.name}`,
    role: 'site_device',
    companyIds: [site.companyId],
    siteIds: [site.id],
    // Entries written with no signal carry this; every phone at the site shares it (same account, company and site).
    dutyEnrollment: { deviceId: `site-${site.id}`, enrollmentId: `site-${site.id}` },
  } as User;
}

/**
 * Site phones rollout: with PRIMA_ROLLOUTS=site_devices, enrolled site phones get past the IT pilot. Off by default;
 * the CEO starts it when guards move to the site phone.
 */
export function inSiteDevicesRollout(user: User): boolean {
  return !user.integration && user.role === 'site_device' && (user.siteIds ?? []).length === 1;
}
registerRollout(
  'site_devices',
  'Site phones (the shared phone kept at each post, signed in with a Prima device code)',
  inSiteDevicesRollout,
);

/** Why a link cannot carry a phone's requests now, or null when it can. */
export function linkRefusal(l: SiteDeviceLink | undefined, userId: Id): string | null {
  if (!l || l.userId !== userId) return 'This phone is not set up. Ask the OM for a new device code.';
  if (l.status === 'revoked') return 'This phone was cut off. Ask the OM for a new device code.';
  if (l.status !== 'enrolled') return 'This phone is not set up. Ask the OM for a new device code.';
  return null;
}

type LinkStore = Pick<import('./store').Store, 'get' | 'update' | 'audit'> & { lock?: import('./store').Store['lock'] };

export type EnrolResult = { ok: true; linkId: Id; userId: Id; siteCode: string; siteName: string } | { ok: false; message: string };

/**
 * The phone types the code and sends its own key's fingerprint input (the key itself). Before any account: the store
 * reads only the line the code names. A wrong code counts toward the limit and is saved even though it is refused.
 */
export async function enrolSitePhone(
  store: LinkStore,
  nowIso: IsoDateTime,
  input: { code: unknown; phoneKey: unknown; label?: unknown },
): Promise<EnrolResult> {
  const parsed = parseDeviceCode(input.code);
  const refuse = (message: string): EnrolResult => ({ ok: false, message });
  if (!parsed) return refuse('Type the code exactly as the OM shows it: 6 letters or digits, a dash, then 8.');
  if (typeof input.phoneKey !== 'string' || !PHONE_KEY.test(input.phoneKey))
    return refuse('This phone could not make its key. Open Prima in Chrome and try again.');
  await store.lock?.('siteDeviceLinks', parsed.linkId);
  const l = (await store.get('siteDeviceLinks', parsed.linkId)) as SiteDeviceLink | undefined;
  const wrong = 'This code is not right or has run out. Ask the OM to show a new one.';
  if (!l || l.status !== 'approved' || !l.codeHash || !l.codeExpiresAt || !l.userId) return refuse(wrong);
  const max = RULES.siteDeviceLink.value.maxTries;
  if (l.tries >= max || toMs(l.codeExpiresAt) <= toMs(nowIso)) return refuse(wrong);
  if (codeHashOf(l.id, parsed.secret) !== l.codeHash) {
    const tries = l.tries + 1;
    await store.update('siteDeviceLinks', l.id, { tries, ...(tries >= max ? { codeHash: null } : {}) });
    await store.audit({
      at: nowIso,
      actor: 'site phone',
      companyId: l.companyId,
      action: 'site_device.wrong_code',
      entity: 'site_device_link',
      entityId: l.id,
      summary: `Wrong device code typed for a ${l.siteCode} site phone (${tries} of ${max})`,
    });
    return refuse(tries >= max ? 'Too many wrong codes. Ask the OM to show a new one.' : wrong);
  }
  const label =
    typeof input.label === 'string'
      ? input.label
          .replace(/[^\w .,()/-]/g, '')
          .trim()
          .slice(0, 60) || null
      : null;
  await store.update('siteDeviceLinks', l.id, {
    status: 'enrolled',
    codeHash: null,
    tries: 0,
    phoneKeyHash: phoneKeyHashOf(l.id, input.phoneKey),
    phoneLabel: label,
    enrolledAt: nowIso,
    lastSeenAt: nowIso,
  });
  await store.audit({
    at: nowIso,
    actor: `site phone${label ? ` (${label})` : ''}`,
    companyId: l.companyId,
    action: 'site_device.enrol',
    entity: 'site_device_link',
    entityId: l.id,
    summary: `Site phone set up for ${l.siteCode} with the code the OM showed (asked by ${l.requestedBy}, approved by ${l.decidedBy})`,
  });
  return { ok: true, linkId: l.id, userId: l.userId, siteCode: l.siteCode, siteName: l.siteName };
}

/** A set-up phone opens a short session with its own key. */
export async function openSitePhoneSession(
  store: LinkStore,
  nowIso: IsoDateTime,
  input: { linkId: unknown; phoneKey: unknown },
): Promise<{ ok: true; userId: Id; linkId: Id; expiresAt: IsoDateTime } | { ok: false; message: string }> {
  const refuse = { ok: false as const, message: 'This phone is not set up or was cut off. Ask the OM for a new device code.' };
  if (
    typeof input.linkId !== 'string' ||
    !LINK_ID.test(input.linkId) ||
    typeof input.phoneKey !== 'string' ||
    !PHONE_KEY.test(input.phoneKey)
  )
    return refuse;
  const l = (await store.get('siteDeviceLinks', input.linkId)) as SiteDeviceLink | undefined;
  if (!l || l.status !== 'enrolled' || !l.userId || !l.phoneKeyHash || phoneKeyHashOf(l.id, input.phoneKey) !== l.phoneKeyHash)
    return refuse;
  await store.update('siteDeviceLinks', l.id, { lastSeenAt: nowIso });
  return {
    ok: true,
    userId: l.userId,
    linkId: l.id,
    expiresAt: fromMs(toMs(nowIso) + RULES.siteDeviceLink.value.sessionHours * 3_600_000),
  };
}
