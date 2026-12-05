/**
 * Site phone sign-in by a Prima device code (Fauzan, 30 Nov 2026; packages/core/src/site-device-links.ts; module
 * site-device-links-v1). The switch and the phone's session token.
 *
 * Off unless SITE_DEVICE_SIGNIN=on. With it on, SITE_DEVICE_SECRET (32+ characters, a Key Vault secret, not the same as
 * any other secret) signs the short session token a set-up phone gets with its own key. Every request also checks in
 * the database that the phone's line is still set up, so a phone that was cut off stops at its next request.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export interface SiteDeviceConfig {
  on: boolean;
  secret: string | null;
}

export function siteDeviceConfig(env: NodeJS.ProcessEnv = process.env): SiteDeviceConfig {
  const on = env.SITE_DEVICE_SIGNIN === 'on';
  const secret = env.SITE_DEVICE_SECRET && env.SITE_DEVICE_SECRET.length >= 32 ? env.SITE_DEVICE_SECRET : null;
  if (on && !secret) throw new Error('SITE_DEVICE_SIGNIN=on needs SITE_DEVICE_SECRET (at least 32 characters).');
  if (on && secret && (secret === env.DEV_TOKEN_SECRET || secret === env.GUARD_PHONE_SECRET))
    throw new Error('SITE_DEVICE_SECRET must not be the same as DEV_TOKEN_SECRET or GUARD_PHONE_SECRET.');
  return { on, secret };
}

/** Site phone tokens start with this, so they are never mistaken for a Microsoft, guard phone or development token. */
export const SITE_DEVICE_TOKEN_PREFIX = 'sd1.';

const sign = (secret: string, body: string) => createHmac('sha256', secret).update(`site-device-token.${body}`).digest('base64url');

export function issueSiteDeviceToken(secret: string, userId: string, linkId: string, expiresAtMs: number): string {
  const body = Buffer.from(JSON.stringify({ sub: userId, l: linkId, exp: expiresAtMs })).toString('base64url');
  return `${SITE_DEVICE_TOKEN_PREFIX}${body}.${sign(secret, body)}`;
}

/** The device account and line of a token this server signed and that has not expired; otherwise null. */
export function verifySiteDeviceToken(secret: string, token: string, now = Date.now()): { userId: string; linkId: string } | null {
  if (!token.startsWith(SITE_DEVICE_TOKEN_PREFIX) || token.length > 600) return null;
  const [body, mac, extra] = token.slice(SITE_DEVICE_TOKEN_PREFIX.length).split('.');
  if (!body || !mac || extra !== undefined) return null;
  const want = Buffer.from(sign(secret, body));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const t = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { sub?: unknown; l?: unknown; exp?: unknown };
    if (typeof t.sub !== 'string' || typeof t.l !== 'string' || typeof t.exp !== 'number' || t.exp <= now) return null;
    return { userId: t.sub, linkId: t.l };
  } catch {
    return null;
  }
}
