import type { NextFunction, Request, Response } from 'express';

// A file must be what it says it is (security checklist review, 30 Nov 2026: "validate file uploads").
//
// Photos, slips and proof papers reach the API as data URLs inside JSON (`data:<type>;base64,<bytes>`). Each screen
// already checks the type it allows, but only from the label the browser wrote. This check, run once on every request
// body, also reads the file's first bytes: a file labelled as a picture must start like a picture, one labelled PDF like
// a PDF, one labelled a video like that video. A web page or program renamed to `.jpg` or `.pdf` is refused before any
// screen sees it. Types with no fixed first bytes (Word, Excel, text) pass as before; their screens decide.
//
// It only reads: nothing is changed, saved or logged, and the refusal names no file content. Signed system feeds
// (/api/integrations/) are left to their own checks, because their senders sign the exact bytes they send.

/** Picture types that a browser may label one way and hold another: any real picture signature is accepted. */
const IMAGE_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/pjpeg', 'image/png', 'image/gif', 'image/webp', 'image/bmp']);

const starts = (b: Buffer, sig: number[], at = 0) => b.length >= at + sig.length && sig.every((v, i) => b[at + i] === v);

/** Whether the first bytes are one of the common picture formats. */
function looksLikeImage(b: Buffer): boolean {
  return (
    starts(b, [0xff, 0xd8, 0xff]) || // JPEG
    starts(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) || // PNG
    starts(b, [0x47, 0x49, 0x46, 0x38]) || // GIF
    (starts(b, [0x52, 0x49, 0x46, 0x46]) && starts(b, [0x57, 0x45, 0x42, 0x50], 8)) || // WEBP
    starts(b, [0x42, 0x4d]) // BMP
  );
}

/** What the first bytes must look like for each checked type; undefined when the type has no fixed signature. */
function matches(mime: string, head: Buffer): boolean | undefined {
  if (IMAGE_TYPES.has(mime)) return looksLikeImage(head);
  // A PDF may carry a few bytes before its marker; PDF readers look in the first kilobyte.
  if (mime === 'application/pdf') return head.subarray(0, 1024).includes('%PDF-');
  if (mime === 'video/webm') return starts(head, [0x1a, 0x45, 0xdf, 0xa3]);
  if (mime === 'video/mp4' || mime === 'video/quicktime') return starts(head, [0x66, 0x74, 0x79, 0x70], 4);
  return undefined;
}

const DATA_URL = /^data:([a-z]+\/[a-z0-9.+-]+)((?:;[a-z0-9-]+=[^;,]*)*);base64,/i;
/** Enough base64 for the first 1,026 bytes (PDF marker search); a multiple of 4 so it decodes cleanly. */
const HEAD_CHARS = 1368;
/** No screen sends values nested deeper than this; a deeper body is refused rather than walked. */
const MAX_DEPTH = 64;

export type FileProblem = { path: string; mime: string };

/**
 * The first value in `body` that is a data URL whose bytes do not match its stated type; null when all match. Every
 * value is looked at (the body limit keeps that small); a body nested deeper than any screen sends is a problem too.
 */
export function mislabelledFile(body: unknown): FileProblem | null {
  const walk = (v: unknown, path: string, depth: number): FileProblem | null => {
    if (depth > MAX_DEPTH) return { path, mime: 'too-deep' };
    if (typeof v === 'string') {
      if (v.length < 12 || v.charCodeAt(0) !== 100 /* d */) return null;
      const m = DATA_URL.exec(v.slice(0, 200));
      if (!m) return null;
      const mime = m[1].toLowerCase();
      const start = m[0].length;
      const b64 = v.slice(start, start + HEAD_CHARS).replace(/[^A-Za-z0-9+/]/g, '');
      // An empty file carries nothing to disguise; each screen refuses an empty attachment itself.
      if (!b64) return null;
      // Node decodes a partial last group too, so a file shorter than its padding still shows all its bytes.
      const ok = matches(mime, Buffer.from(b64, 'base64'));
      return ok === false ? { path, mime } : null;
    }
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) {
        const p = walk(v[i], `${path}[${i}]`, depth + 1);
        if (p) return p;
      }
      return null;
    }
    if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        const p = walk(x, path ? `${path}.${k}` : k, depth + 1);
        if (p) return p;
      }
    }
    return null;
  };
  return walk(body, '', 0);
}

const KIND: Record<string, string> = {
  'application/pdf': 'a PDF',
  'video/webm': 'a video',
  'video/mp4': 'a video',
  'video/quicktime': 'a video',
};

/** Express middleware: refuses a request whose body holds a file that is not what its label says (HTTP 400). */
export function uploadCheck(req: Request, res: Response, next: NextFunction): void {
  if (req.path.startsWith('/api/integrations/') || req.body === undefined || req.body === null || typeof req.body !== 'object')
    return next();
  const p = mislabelledFile(req.body);
  if (!p) return next();
  if (p.mime === 'too-deep') {
    res.status(400).json({ message: 'The request is not in a form Prima accepts.' });
    return;
  }
  const kind = KIND[p.mime] ?? (IMAGE_TYPES.has(p.mime) ? 'a picture' : 'this kind of file');
  res
    .status(400)
    .json({ message: `The attached file says it is ${kind} but its contents are not. Save it again in that format and attach it again.` });
}
