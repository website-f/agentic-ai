import { exifSoftware, exifTakenAt, type PhoneMarks } from '@prima/core';
import { readQrInPicture } from './views/items/decoder';

/**
 * P174 (go-live checklist W15): what the phone reads from the ORIGINAL receipt photo, before it is shrunk for upload
 * (shrinking drops the camera's notes): when it was taken, the editor named in it and when it was saved, and the QR code
 * (an LHDN e-invoice link). Sent with the photo as a suggestion; the server reads the stored file as well.
 */
export async function phoneMarks(original: string): Promise<PhoneMarks | null> {
  const { software, savedAt } = exifSoftware(original);
  const cameraAt = exifTakenAt(original);
  const qr = await readQrInPicture(original);
  const marks: PhoneMarks = { cameraAt, software, savedAt, qr };
  return Object.values(marks).some((v) => v) ? marks : null;
}
