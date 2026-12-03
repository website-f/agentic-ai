// Receipt genuineness checks (Agentic Office P174, 3 Dec 2026; go-live checklist item 17, workflow W15).
//
// When a receipt is kept in the wallet or attached to a staff claim, Prima records its marks (module receipt-marks-v1,
// table prima.receipt_marks, written once, never changed or deleted): the file fingerprint, a picture fingerprint that
// survives resizing and re-saving, signs of editing, the camera date, the LHDN e-invoice QR link and the figures read off
// the photo. When the company head, HR, the Chief of Staff or the COO opens the claim, a "Receipt checks" box lists any
// warnings. A warning never refuses a claim: the checker decides with a comment, as before. ACT sees the group-wide
// patterns weekly (receiptPatterns) and decides whether to open a finding.
//
// Where the marks come from:
//   server   read from the stored file (picture fingerprint, file fingerprint, editor words, EXIF when the file still has it);
//   phone    read on the staff member's phone from the original photo, before the phone shrinks it (the shrunk copy loses
//            its EXIF): camera date, the editor named in the photo, when it was saved, the QR and the receipt number.
//            Marked as the phone's report; a person weighs it.
import { exifTakenAt } from './cleaning-proof';
import type { Id, IsoDate, IsoDateTime } from './types';

export const RECEIPT_MARKS_MISSING = 'Receipt checks are not installed in this database yet (module receipt-marks-v1).';

/** Pixels of a decoded picture (RGBA, 4 bytes a pixel). The API decodes JPEG with jpeg-js; elsewhere it may be absent. */
export interface DecodedPicture {
  width: number;
  height: number;
  data: Uint8Array;
}
export type PictureDecoder = (dataUrl: string) => DecodedPicture | null;

let decoder: PictureDecoder | null = null;
/** The API sets the JPEG decoder once at start (jpeg-js); the demo has none and keeps no picture fingerprint. */
export function usePictureDecoder(d: PictureDecoder | null): void {
  decoder = d;
}
export function currentPictureDecoder(): PictureDecoder | null {
  return decoder;
}

export interface ReceiptMark {
  /** rm-<evidence doc id>: one mark per receipt file. */
  id: Id;
  docId: Id;
  companyId: Id;
  personId: Id;
  sha256: string;
  /** 64-bit difference hash of the picture as 16 hex characters; null for a PDF or a picture the server cannot decode. */
  picture: string | null;
  /** Signs of editing, in words (an editor named in the file, saved long after the photo was taken). */
  edits: string[];
  /** When the camera took the photo (YYYY-MM-DDTHH:MM:SS), and who says so. */
  cameraAt: string | null;
  cameraFrom: 'file' | 'phone' | null;
  /** The LHDN e-invoice validation link from the receipt's QR code, when it has one. */
  lhdn: string | null;
  /** The QR code was read but does not point to LHDN's MyInvois. */
  qrOther: boolean;
  /** Figures read off the photo on the phone (never typed by the staff member). */
  read: { date: IsoDate | null; amount: number | null; merchant: string | null; number: string | null } | null;
  at: IsoDateTime;
}

/** What the phone reports from the original photo before shrinking it. Every field is a suggestion. */
export interface PhoneMarks {
  cameraAt?: string | null;
  software?: string | null;
  savedAt?: string | null;
  qr?: string | null;
  number?: string | null;
}

// The same words as the T11 edit signs of the integrity checks (integrity.ts), plus a few phone editors.
const EDITOR_WORDS = ['photoshop', 'gimp', 'snapseed', 'picsart', 'canva', 'lightroom', 'pixlr', 'fotor', 'receipt maker', 'fake receipt', 'paint.net', 'ilovepdf edit', 'pdf editor', 'facetune', 'meitu', 'inshot', 'polarr', 'vsco'];
/** Minutes between taking a photo and saving it again before it counts as a sign of editing. */
export const SAVED_AFTER_MIN = 10;
/** Picture fingerprints this many bits apart or fewer look like the same receipt. */
export const LOOK_ALIKE_BITS = 6;

function bytesOf(dataUrl: string): Uint8Array {
  const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const bin = globalThis.atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const EXIF_TIME = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/;
const exifTime = (s: string | null) => {
  const m = s ? EXIF_TIME.exec(s) : null;
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}` : null;
};

/** The editor named in a JPEG's EXIF (Software) and when it was last saved (DateTime); never throws. */
export function exifSoftware(dataUrl: string): { software: string | null; savedAt: string | null } {
  const none = { software: null, savedAt: null };
  try {
    if (!/^data:image\/jpeg;base64,/.test(dataUrl)) return none;
    const b = bytesOf(dataUrl);
    if (b[0] !== 0xff || b[1] !== 0xd8) return none;
    let p = 2;
    while (p + 4 < b.length && b[p] === 0xff) {
      const marker = b[p + 1];
      const len = (b[p + 2] << 8) | b[p + 3];
      if (marker === 0xda) break;
      if (marker === 0xe1 && String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]) === 'Exif') {
        const t = p + 10;
        const le = b[t] === 0x49;
        const u16 = (o: number) => (le ? b[t + o] | (b[t + o + 1] << 8) : (b[t + o] << 8) | b[t + o + 1]);
        const u32 = (o: number) =>
          (le ? b[t + o] | (b[t + o + 1] << 8) | (b[t + o + 2] << 16) | (b[t + o + 3] << 24) : (b[t + o] << 24) | (b[t + o + 1] << 16) | (b[t + o + 2] << 8) | b[t + o + 3]) >>> 0;
        const ascii = (e: number) => {
          const count = u32(e + 4);
          const o = count > 4 ? u32(e + 8) : e + 8;
          let s = '';
          for (let i = 0; i < Math.min(count, 120) && t + o + i < b.length; i++) {
            const c = b[t + o + i];
            if (c === 0) break;
            s += String.fromCharCode(c);
          }
          return s.trim() || null;
        };
        const off = u32(4);
        const n = u16(off);
        let software: string | null = null;
        let savedAt: string | null = null;
        for (let i = 0; i < n && i < 200; i++) {
          const e = off + 2 + i * 12;
          const tag = u16(e);
          if (tag === 0x0131) software = ascii(e);
          if (tag === 0x0132) savedAt = exifTime(ascii(e));
        }
        return { software, savedAt };
      }
      p += 2 + len;
    }
    return none;
  } catch {
    return none;
  }
}

/** Editor words found in the first part of a file (a PDF's producer, a picture's metadata). */
export function editorWordsIn(dataUrl: string): string[] {
  try {
    const b64 = String(dataUrl ?? '').replace(/^data:[^,]*,/, '').slice(0, 400_000).replace(/[^A-Za-z0-9+/=]/g, '');
    const text = globalThis.atob(b64.slice(0, b64.length - (b64.length % 4))).toLowerCase();
    return EDITOR_WORDS.filter((w) => text.includes(w));
  } catch {
    return [];
  }
}

/** 64-bit difference hash: the picture shrunk to 9 x 8 grey squares, one bit per left-right step. Robust to resizing. */
export function pictureHash(p: DecodedPicture): string | null {
  const { width: w, height: h, data } = p;
  if (!w || !h || data.length < w * h * 4) return null;
  const grey: number[] = [];
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 9; x++) {
      // The average of the block of pixels each square covers (sampled at most 8 x 8 points).
      const x0 = Math.floor((x * w) / 9);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * w) / 9));
      const y0 = Math.floor((y * h) / 8);
      const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * h) / 8));
      const sx = Math.max(1, Math.floor((x1 - x0) / 8));
      const sy = Math.max(1, Math.floor((y1 - y0) / 8));
      let sum = 0;
      let k = 0;
      for (let yy = y0; yy < y1; yy += sy)
        for (let xx = x0; xx < x1; xx += sx) {
          const i = (yy * w + xx) * 4;
          sum += data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
          k += 1;
        }
      grey.push(sum / Math.max(1, k));
    }
  let bits = '';
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += grey[y * 9 + x] > grey[y * 9 + x + 1] ? '1' : '0';
  let hex = '';
  for (let i = 0; i < 64; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  return hex;
}

/** Bits that differ between two picture fingerprints (64 when either is missing). */
export function hashDistance(a: string | null, b: string | null): number {
  if (!a || !b || a.length !== b.length) return 64;
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (x) {
      d += x & 1;
      x >>= 1;
    }
  }
  return d;
}

/** The LHDN MyInvois validation link in a QR code, or null when it is not one. */
export function lhdnLink(qr: string | null | undefined): string | null {
  const t = String(qr ?? '').trim();
  return /^https:\/\/(preprod\.)?myinvois\.hasil\.gov\.my\/[A-Za-z0-9/_\-?=&.%]{4,300}$/.test(t) ? t : null;
}

/** A receipt or invoice number in the words read off a receipt (Resit No, Receipt No, Invoice No, Bill No, Inv #). */
export function receiptNumberIn(text: string): string | null {
  const m = /(?:resit|receipt|invoice|inv|bil|bill|no\.?\s*resit|doc)\s*(?:no\.?|number|#|:)\s*[:#]?\s*([A-Z0-9][A-Z0-9/-]{2,19})/i.exec(text ?? '');
  return m ? m[1].toUpperCase() : null;
}

const cleanTime = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(v) ? (v.length === 16 ? `${v}:00` : v) : null);
const minutes = (a: string, b: string) => (Date.parse(`${b}Z`) - Date.parse(`${a}Z`)) / 60_000;

/** The marks of one receipt file. */
export function receiptMarkOf(input: {
  doc: { id: Id; companyId: Id; sha256: string; data: string; mime: string };
  personId: Id;
  read?: { date: IsoDate | null; amount: number | null; merchant: string | null } | null;
  phone?: PhoneMarks | null;
  decode?: PictureDecoder | null;
  at: IsoDateTime;
}): ReceiptMark {
  const { doc } = input;
  const phone = input.phone ?? {};
  const isPicture = doc.mime === 'image/jpeg' || doc.mime === 'image/png';
  let picture: string | null = null;
  if (isPicture && input.decode)
    try {
      const p = input.decode(doc.data);
      picture = p ? pictureHash(p) : null;
    } catch {
      picture = null;
    }
  const fileCamera = exifTakenAt(doc.data);
  const phoneCamera = cleanTime(phone.cameraAt);
  const file = exifSoftware(doc.data);
  const software = file.software ?? (typeof phone.software === 'string' ? phone.software.slice(0, 80) : null);
  const savedAt = file.savedAt ?? cleanTime(phone.savedAt);
  const cameraAt = fileCamera ?? phoneCamera;
  const edits: string[] = [];
  const words = new Set(editorWordsIn(doc.data));
  for (const w of EDITOR_WORDS) if (software?.toLowerCase().includes(w)) words.add(w);
  if (words.size) edits.push(`edited with ${[...words].join(', ')}`);
  if (cameraAt && savedAt && minutes(cameraAt, savedAt) > SAVED_AFTER_MIN) edits.push(`saved again ${Math.round(minutes(cameraAt, savedAt))} minutes after the photo was taken`);
  const qr = typeof phone.qr === 'string' ? phone.qr.slice(0, 400) : null;
  const lhdn = lhdnLink(qr);
  const number = typeof phone.number === 'string' && /^[A-Z0-9][A-Z0-9/-]{2,19}$/i.test(phone.number.trim()) ? phone.number.trim().toUpperCase() : null;
  const r = input.read ?? null;
  return {
    id: `rm-${doc.id}`,
    docId: doc.id,
    companyId: doc.companyId,
    personId: input.personId,
    sha256: doc.sha256,
    picture,
    edits,
    cameraAt,
    cameraFrom: fileCamera ? 'file' : phoneCamera ? 'phone' : null,
    lhdn,
    qrOther: !!qr && !lhdn,
    read: r || number ? { date: r?.date ?? null, amount: r?.amount ?? null, merchant: r?.merchant ?? null, number } : null,
    at: input.at,
  };
}

export interface ReceiptCheck {
  code: 'look_alike' | 'figures_differ' | 'on_leave' | 'photo_before' | 'edited' | 'qr_not_lhdn';
  text: string;
}

/**
 * The warnings for one claim. marks: the claim's own receipts; others: every other receipt mark the checker can see
 * (with the claim it went into, when known); leaves: the claimant's approved annual leave.
 */
export function receiptChecks(input: {
  claim: { id: Id; date: IsoDate; amount: number; kind: string; travel?: unknown };
  marks: ReceiptMark[];
  others: { mark: ReceiptMark; claimId: Id | null; personName: string | null }[];
  annualLeave: { from: IsoDate; to: IsoDate }[];
  typed?: Map<Id, { date: IsoDate; amount: number }>;
}): ReceiptCheck[] {
  const out: ReceiptCheck[] = [];
  const { claim } = input;
  for (const m of input.marks) {
    const like = input.others
      .filter((o) => o.mark.docId !== m.docId && o.mark.at <= m.at && (o.mark.sha256 === m.sha256 || hashDistance(o.mark.picture, m.picture) <= LOOK_ALIKE_BITS))
      .slice(0, 3);
    for (const o of like)
      out.push({ code: 'look_alike', text: `Looks like an earlier receipt${o.personName ? ` from ${o.personName}` : ''}${o.claimId ? ` (claim ${o.claimId})` : ''}, kept ${o.mark.at.slice(0, 10)}.` });
    const typed = input.typed?.get(m.docId) ?? (input.marks.length === 1 && !claim.travel ? { date: claim.date, amount: claim.amount } : null);
    if (m.read && typed) {
      if (m.read.amount != null && Math.abs(m.read.amount - typed.amount) > Math.max(1, m.read.amount * 0.05))
        out.push({ code: 'figures_differ', text: `The photo reads RM${m.read.amount.toFixed(2)} but RM${typed.amount.toFixed(2)} was typed.` });
      if (m.read.date && m.read.date !== typed.date) out.push({ code: 'figures_differ', text: `The photo reads ${m.read.date} but ${typed.date} was typed.` });
    }
    const day = typed?.date ?? m.read?.date ?? null;
    if (m.cameraAt && day && m.cameraAt.slice(0, 10) < day)
      out.push({ code: 'photo_before', text: `The photo was taken ${m.cameraAt.slice(0, 10)}${m.cameraFrom === 'phone' ? ' (as the phone reported)' : ''}, before the receipt date ${day}.` });
    for (const e of m.edits) out.push({ code: 'edited', text: `Signs of editing: ${e}.` });
    if (m.qrOther) out.push({ code: 'qr_not_lhdn', text: 'The receipt has a QR code that is not an LHDN e-invoice link.' });
  }
  if (input.annualLeave.some((l) => claim.date >= l.from && claim.date <= l.to)) out.push({ code: 'on_leave', text: `Dated ${claim.date}, a day of approved annual leave.` });
  const seen = new Set<string>();
  return out.filter((c) => (seen.has(c.text) ? false : (seen.add(c.text), true)));
}

export interface PatternGroup {
  key: 'look_alikes' | 'same_shop_amount' | 'just_under_limit' | 'round_amounts' | 'number_sequence';
  title: string;
  why: string;
  items: { id: string; text: string; refs: Id[] }[];
}

/**
 * ACT's weekly receipt patterns over the claims since a day: look-alike receipts across claims, the same shop and amount
 * from 3 or more staff, amounts just under a limit, repeated round amounts, and receipt numbers in sequence. Flags only.
 */
export function receiptPatterns(input: {
  since: IsoDate;
  claims: { id: Id; personId: Id; personName: string; date: IsoDate; amount: number; kind: string; status: string; receiptIds: Id[] }[];
  marks: ReceiptMark[];
  /** Limits to watch for amounts just under (RM), with their label. */
  limits: { amount: number; label: string }[];
  roundFrom: number;
}): PatternGroup[] {
  const claims = input.claims.filter((c) => c.date >= input.since && c.status !== 'rejected' && c.status !== 'withdrawn');
  const markByDoc = new Map(input.marks.map((m) => [m.docId, m]));
  const rows = claims.flatMap((c) => c.receiptIds.flatMap((d) => (markByDoc.has(d) ? [{ c, m: markByDoc.get(d)! }] : [])));
  const groups: PatternGroup[] = [];

  const look: PatternGroup['items'] = [];
  for (let i = 0; i < rows.length; i++)
    for (let j = i + 1; j < rows.length; j++) {
      const a = rows[i];
      const b = rows[j];
      if (a.c.id === b.c.id) continue;
      if (a.m.sha256 === b.m.sha256 || hashDistance(a.m.picture, b.m.picture) <= LOOK_ALIKE_BITS)
        look.push({ id: `la:${a.m.docId}:${b.m.docId}`, text: `${a.c.personName} (${a.c.id}, RM${a.c.amount}) and ${b.c.personName} (${b.c.id}, RM${b.c.amount}) carry receipts that look alike.`, refs: [a.c.id, b.c.id] });
    }
  groups.push({ key: 'look_alikes', title: 'Receipts that look alike', why: 'Two claims carry pictures of what looks like the same receipt (re-photographed, cropped or re-saved). A person compares them.', items: look.slice(0, 100) });

  const byShop = new Map<string, typeof rows>();
  for (const r of rows) {
    const shop = r.m.read?.merchant?.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!shop) continue;
    const k = `${shop}|${r.c.amount.toFixed(2)}`;
    byShop.set(k, [...(byShop.get(k) ?? []), r]);
  }
  const shop: PatternGroup['items'] = [];
  for (const [k, rs] of byShop) {
    const people = new Set(rs.map((r) => r.c.personId));
    if (people.size >= 3)
      shop.push({ id: `ss:${k}`, text: `${people.size} staff claimed RM${rs[0].c.amount.toFixed(2)} at ${rs[0].m.read!.merchant}: ${[...new Set(rs.map((r) => r.c.personName))].join(', ')}.`, refs: [...new Set(rs.map((r) => r.c.id))] });
  }
  groups.push({ key: 'same_shop_amount', title: 'Same shop and amount from 3 or more staff', why: 'One clinic or shop, one amount, three or more people. A panel clinic fee can be genuine; a person checks.', items: shop });

  const under: PatternGroup['items'] = [];
  for (const c of claims)
    for (const l of input.limits)
      if (c.amount < l.amount && c.amount >= l.amount * 0.95)
        under.push({ id: `ul:${c.id}:${l.amount}`, text: `${c.personName}: ${c.kind.toLowerCase()} RM${c.amount.toFixed(2)} on ${c.date}, just under the ${l.label} of RM${l.amount}.`, refs: [c.id] });
  groups.push({ key: 'just_under_limit', title: 'Amounts just under a limit', why: 'Within 5% under a claim or approval limit. Often genuine; repeated ones are worth a look.', items: under });

  const roundBy = new Map<Id, typeof claims>();
  for (const c of claims) if (c.amount >= input.roundFrom && c.amount % 10 === 0) roundBy.set(c.personId, [...(roundBy.get(c.personId) ?? []), c]);
  const round: PatternGroup['items'] = [];
  for (const cs of roundBy.values())
    if (cs.length >= 2) round.push({ id: `ra:${cs[0].personId}`, text: `${cs[0].personName}: ${cs.length} round amounts (${cs.map((c) => `RM${c.amount}`).join(', ')}).`, refs: cs.map((c) => c.id) });
  groups.push({ key: 'round_amounts', title: 'Repeated round amounts', why: 'The same person claims round amounts again and again. Real receipts rarely end in 0 every time.', items: round });

  const byShopNo = new Map<string, { n: number; num: string; c: (typeof claims)[number] }[]>();
  for (const r of rows) {
    const num = r.m.read?.number;
    const shop = r.m.read?.merchant?.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() ?? '';
    const m = num ? /^(.*?)(\d{2,})$/.exec(num) : null;
    if (!m) continue;
    const k = `${shop}|${m[1]}`;
    byShopNo.set(k, [...(byShopNo.get(k) ?? []), { n: Number(m[2]), num: num!, c: r.c }]);
  }
  const seq: PatternGroup['items'] = [];
  for (const [k, xs] of byShopNo) {
    const sorted = [...xs].sort((a, b) => a.n - b.n);
    for (let i = 0; i + 1 < sorted.length; i++)
      if (sorted[i + 1].n - sorted[i].n <= 3 && sorted[i + 1].c.id !== sorted[i].c.id)
        seq.push({ id: `sq:${k}:${sorted[i].num}`, text: `Receipt numbers ${sorted[i].num} (${sorted[i].c.personName}, ${sorted[i].c.date}) and ${sorted[i + 1].num} (${sorted[i + 1].c.personName}, ${sorted[i + 1].c.date}) are almost in sequence.`, refs: [sorted[i].c.id, sorted[i + 1].c.id] });
  }
  groups.push({ key: 'number_sequence', title: 'Receipt numbers in sequence', why: 'Receipts from one shop numbered one after another, on different claims or days, can come from one receipt book.', items: seq });
  return groups;
}
