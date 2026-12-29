/**
 * Agentic Office (P219, Fitri 29 Dec 2026): small face pictures for HR's staff clock list. A face photo is about 50 KB;
 * a page of 25 people needs 25 of them the size of a thumb. Made here once per photo (kept in memory, never on disk).
 */
import { createHash } from 'node:crypto';

const SIDE = 104;
const KEEP = 800;
const made = new Map<string, string | null>();

/** The middle square of a JPEG, a little above the centre (where a face is), as a small JPEG. Null when unreadable. */
export function smallFace(image: string): string | null {
  const m = /^data:image\/jpeg;base64,(.+)$/.exec(image);
  if (!m) return null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const jpeg = require('jpeg-js') as typeof import('jpeg-js');
  try {
    const raw = jpeg.decode(Buffer.from(m[1], 'base64'), { useTArray: true, maxResolutionInMP: 4, maxMemoryUsageInMB: 64 });
    const side = Math.min(raw.width, raw.height);
    const left = Math.floor((raw.width - side) / 2);
    const top = Math.floor((raw.height - side) * 0.35);
    const n = Math.min(SIDE, side);
    const out = Buffer.alloc(n * n * 4, 255);
    for (let y = 0; y < n; y++) {
      const y0 = top + Math.floor((y * side) / n);
      const y1 = Math.max(y0 + 1, top + Math.floor(((y + 1) * side) / n));
      for (let x = 0; x < n; x++) {
        const x0 = left + Math.floor((x * side) / n);
        const x1 = Math.max(x0 + 1, left + Math.floor(((x + 1) * side) / n));
        const sum = [0, 0, 0];
        for (let yy = y0; yy < y1; yy++)
          for (let xx = x0; xx < x1; xx++) for (let c = 0; c < 3; c++) sum[c] += raw.data[(yy * raw.width + xx) * 4 + c];
        const count = (y1 - y0) * (x1 - x0);
        for (let c = 0; c < 3; c++) out[(y * n + x) * 4 + c] = Math.round(sum[c] / count);
      }
    }
    return `data:image/jpeg;base64,${jpeg.encode({ data: out, width: n, height: n }, 72).data.toString('base64')}`;
  } catch {
    return null;
  }
}

/** Each person's photo made small, one at a time so other requests are answered in between. */
export async function smallFaces(rows: { userId: string; image: string }[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const r of rows) {
    const key = createHash('sha1').update(r.image).digest('base64');
    if (!made.has(key)) {
      if (made.size >= KEEP) made.delete(made.keys().next().value as string);
      made.set(key, smallFace(r.image));
      await new Promise((done) => setImmediate(done));
    }
    const small = made.get(key);
    if (small) out[r.userId] = small;
  }
  return out;
}
