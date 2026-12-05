/**
 * e-Invoice QR reading (integrity checks, "the e-Invoice QR reading needs a reader on the phone"; Fauzan, 2 Dec 2026:
 * "I want all is built"). Every validated e-Invoice from LHDN's MyInvois carries a QR code holding its validation link,
 * https://myinvois.hasil.gov.my/<document UUID>/share/<long id> (preprod.myinvois.hasil.gov.my for test documents).
 * The phone reads the QR (or the person pastes the link printed under it, or types the UUID); Prima keeps only the
 * document UUID, and the same UUID is never paid twice, in any company. Reading the link does not prove the document
 * is still valid: whoever pays checks it on MyInvois.
 */

/** LHDN document UUIDs are 26 letters and digits. */
const UUID = /^[A-Z0-9]{26}$/;

export interface EInvoiceQr {
  uuid: string;
  /** The long id after /share/, when the link carried one. */
  longId: string | null;
  /** The validation link to open on MyInvois (rebuilt from the parts, never the raw text). */
  link: string | null;
  test: boolean;
}

/** The e-Invoice UUID from a QR code's text, a pasted validation link, or a typed UUID; null when it is none of these. */
export function parseEInvoiceQr(raw: unknown): EInvoiceQr | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!text || text.length > 400) return null;
  const bare = text.toUpperCase();
  if (UUID.test(bare)) return { uuid: bare, longId: null, link: null, test: false };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  const test = host === 'preprod.myinvois.hasil.gov.my';
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !(host === 'myinvois.hasil.gov.my' || test)) return null;
  const parts = url.pathname.split('/').filter(Boolean);
  const uuid = (parts[0] ?? '').toUpperCase();
  if (!UUID.test(uuid)) return null;
  const longId = parts[1] === 'share' && /^[A-Za-z0-9-]{10,120}$/.test(parts[2] ?? '') ? parts[2] : null;
  return { uuid, longId, link: `https://${host}/${uuid}${longId ? `/share/${longId}` : ''}`, test };
}

/** What Prima stores: the UUID when the text reads as an e-Invoice, otherwise the text as typed (older references). */
export function eInvoiceRefOf(raw: string): string {
  return parseEInvoiceQr(raw)?.uuid ?? raw.trim();
}
