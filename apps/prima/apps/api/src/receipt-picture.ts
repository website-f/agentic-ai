import { usePictureDecoder, type DecodedPicture } from '@prima/core';

/**
 * P174 (W15): the server decodes receipt photos (JPEG) for the picture fingerprint of the receipt checks. jpeg-js is the
 * decoder the face engine already uses; capped at 12 megapixels and 96 MB so a crafted file cannot exhaust memory.
 * A PNG or a damaged file gets no picture fingerprint (its file fingerprint and the other checks still apply).
 */
export function decodeReceiptPicture(dataUrl: string): DecodedPicture | null {
  const m = /^data:image\/jpeg;base64,(.+)$/.exec(dataUrl);
  if (!m) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const jpeg = require('jpeg-js') as typeof import('jpeg-js');
    const raw = jpeg.decode(Buffer.from(m[1], 'base64'), { useTArray: true, maxResolutionInMP: 12, maxMemoryUsageInMB: 96 });
    return { width: raw.width, height: raw.height, data: raw.data };
  } catch {
    return null;
  }
}

export function useReceiptPictures(): void {
  usePictureDecoder(decodeReceiptPicture);
}
