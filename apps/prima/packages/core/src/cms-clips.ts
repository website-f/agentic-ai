// Camera clips for Prima Home (docs/prima-home/11, Fauzan 5 Dec 2026: "Yes. Store for 6 month").
//
// Full recordings stay on each site's recorder. When there is an incident, or a household or the estate office disputes
// an entry, a CMS operator exports a short clip from the recorder. The CMS server sends it to Prima Secure in parts over
// its signed feed; Prima Secure checks it is whole and is a video, tells Prima Home (gate.clip for a gate entry, cms.clip
// for a CMS event or an answer to a request), and serves it once behind a 10-minute signed link. Prima Home stores it in
// its own file store for 6 months (longer under a case hold) and answers clip.stored; Prima Secure then clears its copy.
// Prima Secure is a relay, not a video store: the bytes it holds go when Prima Home has stored them, and in any case
// after CMS-CLIPS relayDays.
import { sha256Bytes, toHex } from './audit';
import type { Id, IsoDateTime } from './types';

export const CLIP_ID_RE = /^[A-Za-z0-9_-]{8,80}$/;
export const CLIP_MIMES = ['video/mp4', 'video/webm'] as const;
export type ClipMime = (typeof CLIP_MIMES)[number];
/** Why there is no clip, when the operator answers a request without one. */
export const CLIP_NONE_REASONS = ['not_recorded', 'recorder_offline', 'overwritten', 'camera_not_facing', 'other'] as const;
export type ClipNoneReason = (typeof CLIP_NONE_REASONS)[number];
export const CLIP_NONE_LABEL: Record<ClipNoneReason, string> = {
  not_recorded: 'Not recorded',
  recorder_offline: 'Recorder offline',
  overwritten: 'Already overwritten on the recorder',
  camera_not_facing: 'No camera covers that place',
  other: 'Other',
};
/** Why Prima Home asks for a clip (clip.request). */
export const CLIP_ASK_REASONS = ['dispute', 'incident', 'police', 'insurance', 'other'] as const;

export type CmsClipStatus = 'arriving' | 'sent' | 'stored' | 'none' | 'refused';

/** One clip export (or one "no clip" answer) as Prima Secure keeps it. The bytes are in CmsClipPart rows. */
export interface CmsClip {
  id: Id;
  companyId: Id;
  siteId: Id;
  estateId: string;
  /** The gate entry's ref (gate.clip), or null. */
  gateRef: string | null;
  /** The CMS event id as sent in cms.event (addition 30), or null. */
  eventId: string | null;
  /** The CMS app's own event id the operator exported for, or null. */
  cmsEventId: string | null;
  /** Prima Home's clip.request this answers, or null. */
  requestId: string | null;
  deviceId: string;
  from: IsoDateTime | null;
  to: IsoDateTime | null;
  /** The operator's words on why the clip was exported (Prima Secure only; never sent to Prima Home). */
  reason: string;
  /** The CMS operator who exported it (Prima Secure only; never sent to Prima Home). */
  exportedBy: string;
  mime: ClipMime | null;
  sizeBytes: number;
  sha256: string | null;
  parts: number;
  status: CmsClipStatus;
  noneReason: ClipNoneReason | null;
  refusedReason: string | null;
  receivedAt: IsoDateTime;
  sentAt: IsoDateTime | null;
  storedAt: IsoDateTime | null;
  /** When Prima Secure's copy of the bytes was cleared (stored by Prima Home, refused, or past relayDays). */
  bytesGoneAt: IsoDateTime | null;
  /** Prima Home's keep date from clip.stored, for the record. */
  homeKeepUntil: string | null;
  /** This record (not the video) is kept to this date: 6 months (CLIP-KEEP). */
  keepUntil: string;
}

export interface CmsClipPart {
  id: Id;
  companyId: Id;
  siteId: Id;
  clipId: Id;
  n: number;
  /** Base64 of this part's bytes; '' once cleared. */
  data: string;
  receivedAt: IsoDateTime;
}

export interface ClipRules {
  maxSec: number;
  maxBytes: number;
  partBytes: number;
}

export interface ClipPartIn {
  clipId: string;
  siteId: string;
  gateRef: string | null;
  eventId: string | null;
  requestId: string | null;
  deviceId: string;
  from: string;
  to: string;
  reason: string;
  mime: ClipMime;
  sizeBytes: number;
  sha256: string;
  parts: number;
  n: number;
  data: string;
}

const REF = /^[A-Za-z0-9._:-]{1,80}$/;
const isTime = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v) && Number.isFinite(Date.parse(v));
const optRef = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && REF.test(v));
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Checks one part sent by the CMS server. Returns the cleaned part or the reason it is refused. */
export function clipPartIn(b: unknown, r: ClipRules): ClipPartIn | string {
  const x = (b && typeof b === 'object' ? b : {}) as Record<string, unknown>;
  if (typeof x.clipId !== 'string' || !CLIP_ID_RE.test(x.clipId)) return 'clipId must be 8 to 80 letters, digits, - or _';
  if (typeof x.siteId !== 'string' || !REF.test(x.siteId)) return 'siteId is needed';
  if (!optRef(x.gateRef) || !optRef(x.eventId) || !optRef(x.requestId)) return 'gateRef, eventId and requestId are short references';
  if (!x.gateRef && !x.eventId && !x.requestId) return 'Say which gate entry, CMS event or request the clip is for';
  if (typeof x.deviceId !== 'string' || !REF.test(x.deviceId)) return 'deviceId is needed';
  if (!isTime(x.from) || !isTime(x.to)) return 'from and to are times';
  const sec = (Date.parse(x.to) - Date.parse(x.from)) / 1000;
  if (sec <= 0 || sec > r.maxSec) return `A clip is 1 to ${r.maxSec} seconds`;
  if (typeof x.reason !== 'string' || x.reason.trim().length < 3 || x.reason.length > 300) return 'Give a reason (3 to 300 characters)';
  if (!CLIP_MIMES.includes(x.mime as ClipMime)) return 'mime is video/mp4 or video/webm';
  if (!Number.isInteger(x.sizeBytes) || (x.sizeBytes as number) < 1 || (x.sizeBytes as number) > r.maxBytes)
    return `A clip is at most ${r.maxBytes} bytes`;
  if (typeof x.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(x.sha256)) return 'sha256 is 64 hex characters';
  const parts = Math.ceil((x.sizeBytes as number) / r.partBytes);
  if (x.parts !== parts) return `A clip of ${x.sizeBytes} bytes is ${parts} part(s) of ${r.partBytes} bytes`;
  if (!Number.isInteger(x.n) || (x.n as number) < 0 || (x.n as number) >= parts) return 'n is the part number from 0';
  if (typeof x.data !== 'string' || !B64.test(x.data)) return 'data is base64';
  const want = (x.n as number) < parts - 1 ? r.partBytes : (x.sizeBytes as number) - r.partBytes * (parts - 1);
  if (b64Length(x.data) !== want) return `Part ${x.n} should be ${want} bytes`;
  return {
    clipId: x.clipId,
    siteId: x.siteId,
    gateRef: (x.gateRef as string) || null,
    eventId: (x.eventId as string) || null,
    requestId: (x.requestId as string) || null,
    deviceId: x.deviceId,
    from: x.from,
    to: x.to,
    reason: x.reason.trim(),
    mime: x.mime as ClipMime,
    sizeBytes: x.sizeBytes as number,
    sha256: x.sha256,
    parts,
    n: x.n as number,
    data: x.data,
  };
}

/** The same export sent again must carry the same description; a part never changes a clip already started. */
export function sameClip(c: CmsClip, p: ClipPartIn): boolean {
  return (
    c.siteId === p.siteId &&
    c.gateRef === p.gateRef &&
    c.cmsEventId === p.eventId &&
    c.requestId === p.requestId &&
    c.deviceId === p.deviceId &&
    c.from === p.from &&
    c.to === p.to &&
    c.mime === p.mime &&
    c.sizeBytes === p.sizeBytes &&
    c.sha256 === p.sha256 &&
    c.parts === p.parts
  );
}

export function b64Length(s: string): number {
  const pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0;
  return (s.length / 4) * 3 - pad;
}

export function b64ToBytes(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** What kind of video the first bytes say: an MP4 or MOV box ('ftyp' at byte 4) or WebM (EBML header). */
export function videoKindOf(bytes: Uint8Array): ClipMime | null {
  if (bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) return 'video/mp4';
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'video/webm';
  return null;
}

/** Joins the parts in order and checks the whole: size, hash and kind. */
export function assembleClip(
  c: Pick<CmsClip, 'sizeBytes' | 'sha256' | 'mime' | 'parts'>,
  parts: Pick<CmsClipPart, 'n' | 'data'>[],
): { bytes: Uint8Array } | { problem: string } {
  const sorted = [...parts].sort((a, b) => a.n - b.n);
  if (sorted.length !== c.parts || sorted.some((p, i) => p.n !== i || !p.data)) return { problem: 'parts missing' };
  const bytes = new Uint8Array(c.sizeBytes);
  let at = 0;
  for (const p of sorted) {
    const b = b64ToBytes(p.data);
    if (at + b.length > bytes.length) return { problem: 'size does not match' };
    bytes.set(b, at);
    at += b.length;
  }
  if (at !== c.sizeBytes) return { problem: 'size does not match' };
  if (toHex(sha256Bytes(bytes)) !== c.sha256) return { problem: 'sha256 does not match' };
  if (videoKindOf(bytes) !== c.mime) return { problem: 'not a video of the kind named' };
  return { bytes };
}

/** clip.request (addition 32): Prima Home asks the CMS for a clip of an entry or event. */
export function clipRequestProblem(p: Record<string, unknown>): string | null {
  if (typeof p.requestId !== 'string' || !REF.test(p.requestId)) return 'requestId';
  if (!optRef(p.gateRef) || !optRef(p.eventId)) return 'ref';
  if (!p.gateRef && !p.eventId && !isTime(p.at)) return 'gateRef, eventId or at';
  if (p.at !== undefined && p.at !== null && !isTime(p.at)) return 'at';
  if (!CLIP_ASK_REASONS.includes(p.reason as (typeof CLIP_ASK_REASONS)[number])) return 'reason';
  if (p.place !== undefined && p.place !== null && (typeof p.place !== 'string' || p.place.length > 120)) return 'place';
  if (p.withdrawn !== undefined && typeof p.withdrawn !== 'boolean') return 'withdrawn';
  return null;
}

/** clip.stored (addition 33): Prima Home has the clip in its own file store. */
export function clipStoredProblem(p: Record<string, unknown>): string | null {
  if (typeof p.clipRef !== 'string' || !/^cms-clip:[A-Za-z0-9_-]{8,80}$/.test(p.clipRef)) return 'clipRef';
  if (!isTime(p.storedAt)) return 'storedAt';
  if (typeof p.keepUntil !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(p.keepUntil)) return 'keepUntil';
  return null;
}

export const clipRefOf = (id: string) => `cms-clip:${id}`;

/** The add-months date for a record's keep (CLIP-KEEP months), as YYYY-MM-DD. */
export function clipKeepDate(day: string, months: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), last));
  return target.toISOString().slice(0, 10);
}
