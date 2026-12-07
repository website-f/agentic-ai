// AWS Signature Version 4, the signing SQL Account's own API asks for (docs.sql.com.my, SQL Account API set-up: "AWS
// Signature Version 4 via the Authorization header"; the access key and secret key are made in SQL Account under
// Tools > Maintain User > API Secret Key). Node's own crypto only; no SDK.
import { createHash, createHmac } from 'node:crypto';

const hex = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const hmac = (k: Buffer | string, s: string) => createHmac('sha256', k).update(s).digest();

/** Percent-encoding as SigV4 wants it (RFC 3986 unreserved characters kept). */
function enc(s: string): string {
  return encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

export interface SigV4Input {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: string;
  accessKey: string;
  secretKey: string;
  region: string;
  service: string;
  /** The signing time; default now. */
  now?: Date;
}

/** The headers to add to the request: Authorization and X-Amz-Date (host is signed from the URL). */
export function signV4(i: SigV4Input): Record<string, string> {
  const u = new URL(i.url);
  const when = (i.now ?? new Date()).toISOString().replace(/[:-]|\.\d{3}/g, '');
  const day = when.slice(0, 8);
  const headers: Record<string, string> = { host: u.host, 'x-amz-date': when };
  for (const [k, v] of Object.entries(i.headers ?? {})) headers[k.toLowerCase()] = String(v).trim().replace(/\s+/g, ' ');
  const names = Object.keys(headers).sort();
  const query = [...u.searchParams.entries()]
    .map(([k, v]) => [enc(k), enc(v)])
    .sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
  const path =
    u.pathname
      .split('/')
      .map((p) => enc(decodeURIComponent(p)))
      .join('/') || '/';
  const canonical = [
    i.method.toUpperCase(),
    path,
    query,
    names.map((n) => `${n}:${headers[n]}\n`).join(''),
    names.join(';'),
    hex(i.body ?? ''),
  ].join('\n');
  const scope = `${day}/${i.region}/${i.service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', when, scope, hex(canonical)].join('\n');
  const key = hmac(hmac(hmac(hmac(`AWS4${i.secretKey}`, day), i.region), i.service), 'aws4_request');
  const signature = createHmac('sha256', key).update(toSign).digest('hex');
  const out: Record<string, string> = {
    'x-amz-date': when,
    authorization: `AWS4-HMAC-SHA256 Credential=${i.accessKey}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`,
  };
  for (const [k, v] of Object.entries(i.headers ?? {})) out[k.toLowerCase()] = v;
  return out;
}
