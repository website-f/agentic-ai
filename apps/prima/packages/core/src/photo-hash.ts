/**
 * Reused photo check (integrity checks: "a picture-similarity check for photos ... needs a reader on the phone"; Fauzan,
 * 2 Dec 2026: "I want all is built"). The in-app camera takes a 64-bit difference hash of the frame BEFORE the time and
 * GPS stamp is drawn (the stamp alone would make every picture differ): the frame shrunk to 9 x 8 grey dots, one bit per
 * pair of neighbours. Pictures of the same scene, or a photo of the same photo on a screen, give hashes a few bits apart.
 * ACT gets a flag list only; a similar picture is often honest (the same post, the same gate), so a person looks.
 * The hash comes from the phone: a changed phone could send any hash, so a missing match proves nothing.
 */

/** 16 hex characters from 72 grey values (9 across, 8 down, row by row). */
export function dHashHex(gray: ArrayLike<number>): string | null {
  if (gray.length !== 72) return null;
  let hex = '';
  for (let row = 0; row < 8; row++) {
    let byte = 0;
    for (let col = 0; col < 8; col++) byte = (byte << 1) | (gray[row * 9 + col] > gray[row * 9 + col + 1] ? 1 : 0);
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}

export const PHOTO_HASH = /^[0-9a-f]{16}$/;

const pop = (n: number) => {
  n = n - ((n >>> 1) & 0x55555555);
  n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
  return (((n + (n >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
};

/** Bits that differ between two hashes (0 = the same picture to the eye); 64 when either is not a hash. */
export function photoHashDistance(a: string, b: string): number {
  if (!PHOTO_HASH.test(a) || !PHOTO_HASH.test(b)) return 64;
  return pop(parseInt(a.slice(0, 8), 16) ^ parseInt(b.slice(0, 8), 16)) + pop(parseInt(a.slice(8), 16) ^ parseInt(b.slice(8), 16));
}

export interface HashedPhoto {
  id: string;
  /** What the photo proves (a case, a visit, a task line, a gate entry): two photos for the same record are not flagged. */
  record: string;
  phash: string;
  at: string;
  label: string;
}

/**
 * Pairs of near-identical photos given for different records, closest first. A flat picture (all one colour: a covered
 * lens, a dark room) has a hash of zeros or ones and is left out, as it would match every other flat picture.
 */
export function similarPhotoPairs(photos: HashedPhoto[], maxBits = 4, limit = 200): { a: HashedPhoto; b: HashedPhoto; bits: number }[] {
  const usable = photos
    .filter((p) => PHOTO_HASH.test(p.phash) && p.phash !== '0000000000000000' && p.phash !== 'ffffffffffffffff')
    .slice(-3000);
  const out: { a: HashedPhoto; b: HashedPhoto; bits: number }[] = [];
  for (let i = 0; i < usable.length; i++)
    for (let j = i + 1; j < usable.length; j++) {
      const a = usable[i];
      const b = usable[j];
      if (a.record === b.record) continue;
      const bits = photoHashDistance(a.phash, b.phash);
      if (bits <= maxBits) out.push(a.at <= b.at ? { a, b, bits } : { a: b, b: a, bits });
    }
  return out.sort((x, y) => x.bits - y.bits || y.b.at.localeCompare(x.b.at)).slice(0, limit);
}
