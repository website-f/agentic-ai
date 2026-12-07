/**
 * Settings of the signed link to Prima Home (docs/prima-home/01-link-contract.md). Names are fixed; values come from
 * approved configuration, never from documents. Provider-neutral: Prima Home's address is any https host.
 *
 *   PRIMAHOME_LINK                 `on` to accept and send. Anything else: the routes answer 404 and nothing is sent.
 *   PRIMAHOME_IN_KEYS_JSON         [{ keyId, secret, companyId, sites: [{ siteId, estateId }], notAfter }]
 *   PRIMAHOME_OUT_KEY_ID           the key this side signs with (`...-out-...`)
 *   PRIMAHOME_OUT_SECRET           its secret (32 characters or more)
 *   PRIMAHOME_BASE_URL             Prima Home's base address, https://...
 *   PRIMAHOME_FEED_USER_ID         the integration user, default u-primahome-link
 */
import { parseInKeys, type PrimaHomeKeyScope } from '@prima/core';

export interface PrimaHomeConfig {
  on: boolean;
  inKeys: PrimaHomeKeyScope[];
  out: { keyId: string; secret: string; baseUrl: string } | null;
  userId: string;
}

let cache: { raw: string; keys: PrimaHomeKeyScope[] } | null = null;

export function primaHomeConfig(env: Record<string, string | undefined> = process.env): PrimaHomeConfig {
  const raw = env.PRIMAHOME_IN_KEYS_JSON ?? '';
  if (!cache || cache.raw !== raw) cache = { raw, keys: parseInKeys(raw) };
  const keyId = env.PRIMAHOME_OUT_KEY_ID?.trim() ?? '';
  const secret = env.PRIMAHOME_OUT_SECRET ?? '';
  const base = (env.PRIMAHOME_BASE_URL ?? '').trim().replace(/\/+$/, '');
  let baseUrl = '';
  try {
    const u = new URL(base);
    // https only, no user name, password, query or fragment; plain http only to a local test server.
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if ((u.protocol === 'https:' || (u.protocol === 'http:' && local)) && !u.username && !u.password && !u.search && !u.hash)
      baseUrl = base;
  } catch {
    baseUrl = '';
  }
  const outOk = /^[A-Za-z0-9._-]{3,80}$/.test(keyId) && /-out-/.test(keyId) && secret.length >= 32 && !!baseUrl;
  return {
    on: env.PRIMAHOME_LINK?.trim() === 'on',
    inKeys: cache.keys,
    out: outOk ? { keyId, secret, baseUrl } : null,
    userId: env.PRIMAHOME_FEED_USER_ID?.trim() || 'u-primahome-link',
  };
}
