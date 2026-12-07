// Camera clips for Prima Home (docs/prima-home/11 in Prima Secure; Fauzan, 5 Dec 2026: "Yes. Store for 6 month").
//
// Full recordings stay on each site's recorder; CMS never streams or copies them. On an incident, or when Prima Home asks
// for a clip of a disputed entry, a CMS operator exports a short window (at most CLIP_MAX_SEC) from the recorder. The CMS
// server fetches it from inside the site network, checks it is an MP4 or WebM video, and sends it to Prima Secure in
// signed parts (each POST stays under Prima Secure's 3 MB body limit). Prima Secure relays it to Prima Home, which keeps
// it 6 months. CMS keeps no copy: the bytes are in memory only while they are sent.
//
// Where the clip comes from (TO CHECK against the real recorders before go-live):
//   - the event's own clip link from the recorder (CmsEvent.clipUrl, https), when the operator exports for an event; or
//   - CMS_RECORDER_CLIP_URL, a template with {device}, {from} and {to} (ISO times), e.g. a recorder gateway at the site:
//     https://nvr-gw.<site>.local/clip?camera={device}&start={from}&end={to}. CMS_RECORDER_AUTH, if set, is sent as the
//     Authorization header to that address only.
import { createHash, randomBytes } from 'node:crypto';
import { sign } from './event';
import type { PrimaLinkConfig } from './prima-link';

/** Kept in step with Prima Secure's rule CMS-CLIPS (Unverified proposals). */
export const CLIP_MAX_SEC = 120;
export const CLIP_MAX_BYTES = 25_000_000;
export const CLIP_PART_BYTES = 1_000_000;
export const CLIP_NONE_REASONS = ['not_recorded', 'recorder_offline', 'overwritten', 'camera_not_facing', 'other'] as const;

type Send = (url: string, init: RequestInit) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
type Fetch = (
  url: string,
  init?: RequestInit,
) => Promise<{ ok: boolean; status: number; headers: { get(n: string): string | null }; arrayBuffer(): Promise<ArrayBuffer> }>;

export interface RecorderConfig {
  /** Template with {device}, {from}, {to}. Null: only an event's own clip link can be used. */
  template: string | null;
  auth: string | null;
}

export function recorderConfig(env: NodeJS.ProcessEnv = process.env): RecorderConfig {
  const template = env.CMS_RECORDER_CLIP_URL || null;
  if (
    template &&
    (!/^https?:\/\//.test(template) || !template.includes('{device}') || !template.includes('{from}') || !template.includes('{to}'))
  )
    throw new Error('CMS_RECORDER_CLIP_URL must be an http(s) address with {device}, {from} and {to}.');
  return { template, auth: env.CMS_RECORDER_AUTH || null };
}

/** Prima Secure's clip routes, next to its events route. */
export function clipUrls(cfg: PrimaLinkConfig): { clips: string; none: string; requests: string } {
  const base = cfg.url.replace(/\/events$/, '');
  return { clips: `${base}/clips`, none: `${base}/clip-none`, requests: `${base}/clip-requests` };
}

export interface ExportAsk {
  siteId: string;
  deviceId: string;
  from: string;
  to: string;
  reason: string;
  /** One or more of: Prima Home's request, the gate entry, the CMS event. */
  requestId?: string | null;
  gateRef?: string | null;
  eventId?: string | null;
  /** The event's own clip link from the recorder, when exporting for an event that has one. */
  clipUrl?: string | null;
}

const REF = /^[A-Za-z0-9._:-]{1,80}$/;

export function exportProblem(a: ExportAsk): string | null {
  if (!REF.test(a.siteId ?? '')) return 'Choose the site.';
  if (!REF.test(a.deviceId ?? '')) return 'Choose the camera.';
  const from = Date.parse(a.from);
  const to = Date.parse(a.to);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 'Give the start and end time.';
  if (to <= from || (to - from) / 1000 > CLIP_MAX_SEC) return `A clip is 1 to ${CLIP_MAX_SEC} seconds.`;
  if (typeof a.reason !== 'string' || a.reason.trim().length < 3 || a.reason.length > 300)
    return 'Say why the clip is exported (3 to 300 characters).';
  for (const r of [a.requestId, a.gateRef, a.eventId]) if (r && !REF.test(r)) return 'A reference is not valid.';
  if (!a.requestId && !a.gateRef && !a.eventId) return 'Say which Prima Home request, gate entry or CMS event the clip is for.';
  return null;
}

/** The recorder address for this ask: the event's own link, else the template. */
export function recorderUrl(a: ExportAsk, rec: RecorderConfig): string | null {
  if (a.clipUrl && /^https:\/\//.test(a.clipUrl)) return a.clipUrl;
  if (!rec.template) return null;
  const iso = (v: string) => new Date(Date.parse(v)).toISOString();
  return rec.template
    .replace('{device}', encodeURIComponent(a.deviceId))
    .replace('{from}', encodeURIComponent(iso(a.from)))
    .replace('{to}', encodeURIComponent(iso(a.to)));
}

export function videoKind(b: Uint8Array): 'video/mp4' | 'video/webm' | null {
  if (b.length >= 12 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return 'video/mp4';
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'video/webm';
  return null;
}

export interface ExportResult {
  clipId?: string;
  status: 'sent' | 'refused' | 'failed';
  reason?: string;
  sizeBytes?: number;
}

/**
 * Exports one clip: fetch from the recorder, check, send in parts. Each part is tried up to 3 times; Prima Secure keeps a
 * part sent twice once, so a retry never doubles anything.
 */
export async function exportClip(
  ask: ExportAsk,
  operator: string,
  cfg: PrimaLinkConfig,
  rec: RecorderConfig,
  deps: { fetch: Fetch; send: Send; now?: () => number },
): Promise<ExportResult> {
  const bad = exportProblem(ask);
  if (bad) return { status: 'refused', reason: bad };
  const url = recorderUrl(ask, rec);
  if (!url)
    return {
      status: 'refused',
      reason: 'No recorder address for this camera: set CMS_RECORDER_CLIP_URL or export from an event that has a clip link.',
    };
  let bytes: Uint8Array;
  try {
    const fromTemplate = !(ask.clipUrl && /^https:\/\//.test(ask.clipUrl));
    const res = await deps.fetch(url, { headers: rec.auth && fromTemplate ? { authorization: rec.auth } : {} });
    if (!res.ok) return { status: 'failed', reason: `The recorder answered ${res.status}.` };
    const len = Number(res.headers.get('content-length') ?? '0');
    if (len > CLIP_MAX_BYTES)
      return { status: 'refused', reason: `The clip is over ${CLIP_MAX_BYTES / 1_000_000} MB: export a shorter window.` };
    bytes = new Uint8Array(await res.arrayBuffer());
  } catch (e) {
    return { status: 'failed', reason: `The recorder could not be reached: ${e instanceof Error ? e.message : 'no answer'}.` };
  }
  if (!bytes.length || bytes.length > CLIP_MAX_BYTES)
    return { status: 'refused', reason: `The clip is empty or over ${CLIP_MAX_BYTES / 1_000_000} MB: export a shorter window.` };
  const mime = videoKind(bytes);
  if (!mime) return { status: 'refused', reason: 'The recorder did not give an MP4 or WebM video.' };
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const clipId = randomBytes(18).toString('base64url');
  const parts = Math.ceil(bytes.length / CLIP_PART_BYTES);
  const urls = clipUrls(cfg);
  const meta = {
    clipId,
    siteId: ask.siteId,
    deviceId: ask.deviceId,
    from: new Date(Date.parse(ask.from)).toISOString(),
    to: new Date(Date.parse(ask.to)).toISOString(),
    reason: ask.reason.trim(),
    requestId: ask.requestId || null,
    gateRef: ask.gateRef || null,
    eventId: ask.eventId || null,
    mime,
    sizeBytes: bytes.length,
    sha256,
    parts,
    exportedBy: operator,
  };
  let last: unknown = null;
  for (let n = 0; n < parts; n++) {
    const body = JSON.stringify({
      ...meta,
      n,
      data: Buffer.from(bytes.subarray(n * CLIP_PART_BYTES, (n + 1) * CLIP_PART_BYTES)).toString('base64'),
    });
    let done = false;
    for (let attempt = 0; attempt < 3 && !done; attempt++) {
      try {
        const res = await deps.send(urls.clips, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...sign(body, cfg.key, cfg.secret, deps.now?.() ?? Date.now()) },
          body,
        });
        const out = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        if (res.ok) {
          last = out;
          done = true;
        } else if (res.status >= 400 && res.status < 500)
          return { clipId, status: 'refused', reason: String(out.message ?? out.error ?? `Prima Secure answered ${res.status}`) };
      } catch {
        // try again
      }
    }
    if (!done)
      return {
        clipId,
        status: 'failed',
        reason: `Part ${n + 1} of ${parts} could not be sent: try the export again (the same parts are not kept twice).`,
      };
  }
  const st = (last as { status?: string } | null)?.status;
  if (st === 'refused')
    return { clipId, status: 'refused', reason: String((last as { reason?: string }).reason ?? 'Prima Secure refused the clip') };
  return { clipId, status: 'sent', sizeBytes: bytes.length };
}

/** The operator answers a Prima Home request with no clip. */
export async function answerNoClip(
  a: { siteId: string; requestId: string; reason: string; note: string },
  operator: string,
  cfg: PrimaLinkConfig,
  send: Send,
  now = Date.now(),
): Promise<{ ok: boolean; error?: string }> {
  if (!CLIP_NONE_REASONS.includes(a.reason as (typeof CLIP_NONE_REASONS)[number]))
    return { ok: false, error: 'Choose why there is no clip.' };
  if (typeof a.note !== 'string' || a.note.trim().length < 3) return { ok: false, error: 'Say what was checked.' };
  const body = JSON.stringify({ ...a, exportedBy: operator });
  try {
    const res = await send(clipUrls(cfg).none, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...sign(body, cfg.key, cfg.secret, now) },
      body,
    });
    if (res.ok) return { ok: true };
    const out = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: false, error: String(out.message ?? `Prima Secure answered ${res.status}`) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Prima Secure could not be reached' };
  }
}

/** Prima Home's clip requests still to answer, from Prima Secure. */
export async function pullClipRequests(
  cfg: PrimaLinkConfig,
  send: Send,
  now = Date.now(),
): Promise<{ requests?: unknown[]; error?: string }> {
  const body = '{}';
  try {
    const res = await send(clipUrls(cfg).requests, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...sign(body, cfg.key, cfg.secret, now) },
      body,
    });
    if (!res.ok) return { error: `Prima Secure answered ${res.status}` };
    const out = (await res.json()) as { requests?: unknown };
    return { requests: Array.isArray(out.requests) ? out.requests : [] };
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Prima Secure could not be reached' };
  }
}
