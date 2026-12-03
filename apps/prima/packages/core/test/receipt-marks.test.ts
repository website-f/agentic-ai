// Receipt genuineness checks (Agentic Office P174, 3 Dec 2026; go-live checklist W15). Warnings only, never a refusal.
// Synthetic pictures and receipts only.
import { afterEach, describe, expect, it } from 'vitest';
import {
  MemoryStore,
  PrimaService,
  exifSoftware,
  generateDataset,
  hashDistance,
  lhdnLink,
  myt,
  pictureHash,
  receiptChecks,
  receiptMarkOf,
  receiptNumberIn,
  receiptPatterns,
  usePictureDecoder,
  type DecodedPicture,
  type ReceiptMark,
} from '../src';

const TODAY = '2026-10-31';
const NOW = myt(TODAY, '10:00');

/** A synthetic "receipt" picture: light paper with dark text bars placed by the seed, at any size, with a little noise. */
function picture(seed: number, w: number, h: number, noise = 0): DecodedPicture {
  const data = new Uint8Array(w * h * 4);
  let r = seed * 9301 + 49297;
  const rand = () => ((r = (r * 9301 + 49297) % 233280), r / 233280);
  const bars = Array.from({ length: 12 }, () => ({ y: rand(), x0: rand() * 0.4, x1: 0.5 + rand() * 0.5 }));
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const fy = y / h;
      const fx = x / w;
      const ink = bars.some((b) => Math.abs(fy - b.y) < 0.03 && fx > b.x0 && fx < b.x1);
      const v = Math.max(0, Math.min(255, (ink ? 40 : 230) - fx * 60 + (noise ? (((x * 7 + y * 13) % 11) - 5) * noise : 0)));
      data.set([v, v, v, 255], (y * w + x) * 4);
    }
  return { width: w, height: h, data };
}

/** A JPEG data URL whose bytes carry an EXIF block (IFD0: Software and DateTime; Exif IFD: DateTimeOriginal). */
function jpegWithExif(software: string, saved: string, taken: string, salt = ''): string {
  const ascii = (s: string) => [...Buffer.from(`${s}\0`, 'latin1')];
  const sw = ascii(software);
  const dt = ascii(saved);
  const dto = ascii(taken);
  // TIFF header (little endian), IFD0 at 8 with 3 entries, then the Exif IFD with 1 entry, then the strings.
  const ifd0 = 8;
  const ifd0Len = 2 + 3 * 12 + 4;
  const exifIfd = ifd0 + ifd0Len;
  const exifLen = 2 + 12 + 4;
  let data = exifIfd + exifLen;
  const swOff = data;
  data += sw.length;
  const dtOff = data;
  data += dt.length;
  const dtoOff = data;
  const u16 = (n: number) => [n & 255, n >> 8];
  const u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24];
  const entry = (tag: number, type: number, count: number, value: number) => [...u16(tag), ...u16(type), ...u32(count), ...u32(value)];
  const tiff = [
    0x49, 0x49, 0x2a, 0x00, ...u32(ifd0),
    ...u16(3), ...entry(0x0131, 2, sw.length, swOff), ...entry(0x0132, 2, dt.length, dtOff), ...entry(0x8769, 4, 1, exifIfd), ...u32(0),
    ...u16(1), ...entry(0x9003, 2, dto.length, dtoOff), ...u32(0),
    ...sw, ...dt, ...dto,
  ];
  const app1 = [...Buffer.from('Exif\0\0', 'latin1'), ...tiff];
  const bytes = [0xff, 0xd8, 0xff, 0xe1, ...[(app1.length + 2) >> 8, (app1.length + 2) & 255], ...app1, 0xff, 0xda, 0, 2, ...Buffer.from(salt)];
  return `data:image/jpeg;base64,${Buffer.from(bytes).toString('base64')}`;
}

const doc = (id: string, data: string) => ({ id, companyId: 'co-sasa', sha256: `sha-${id}`, data, mime: 'image/jpeg' });

afterEach(() => usePictureDecoder(null));

describe('receipt marks (W15)', () => {
  it('the picture fingerprint survives resizing and noise, and tells different receipts apart', () => {
    const a = pictureHash(picture(7, 600, 900))!;
    const smaller = pictureHash(picture(7, 300, 450, 2))!;
    const other = pictureHash(picture(8, 600, 900))!;
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(hashDistance(a, smaller)).toBeLessThanOrEqual(6);
    expect(hashDistance(a, other)).toBeGreaterThan(10);
    expect(hashDistance(a, null)).toBe(64);
  });

  it('reads the editor and save time from EXIF and calls a late re-save or an editor a sign of editing', () => {
    const url = jpegWithExif('Adobe Photoshop 25.0', '2026:10:29 09:00:00', '2026:10:28 08:00:00');
    expect(exifSoftware(url)).toEqual({ software: 'Adobe Photoshop 25.0', savedAt: '2026-10-29T09:00:00' });
    const m = receiptMarkOf({ doc: doc('d1', url), personId: 'p1', at: NOW });
    expect(m.cameraAt).toBe('2026-10-28T08:00:00');
    expect(m.cameraFrom).toBe('file');
    expect(m.edits.join(' | ')).toMatch(/edited with photoshop.*saved again 1500 minutes/);
    const plain = receiptMarkOf({ doc: doc('d2', jpegWithExif('Android 14', '2026:10:28 08:00:05', '2026:10:28 08:00:00')), personId: 'p1', at: NOW });
    expect(plain.edits).toEqual([]);
    // A shrunk photo has no EXIF left: the phone's report from the original is used, marked as the phone's.
    const shrunk = receiptMarkOf({ doc: doc('d3', 'data:image/jpeg;base64,/9j/2wBD'), personId: 'p1', phone: { cameraAt: '2026-10-27T10:00', software: 'Snapseed 2.0' }, at: NOW });
    expect([shrunk.cameraAt, shrunk.cameraFrom, shrunk.edits[0]]).toEqual(['2026-10-27T10:00:00', 'phone', 'edited with snapseed']);
  });

  it('knows an LHDN e-invoice link and a receipt number', () => {
    expect(lhdnLink('https://myinvois.hasil.gov.my/ABC123XYZ/share/9f8e7d')).toBe('https://myinvois.hasil.gov.my/ABC123XYZ/share/9f8e7d');
    expect(lhdnLink('https://myinvois.hasil.gov.my.evil.example/x')).toBeNull();
    expect(lhdnLink('http://myinvois.hasil.gov.my/abcd')).toBeNull();
    expect(receiptNumberIn('KLINIK SEJAHTERA\nResit No: KS-004512\nJUMLAH RM85.00')).toBe('KS-004512');
    expect(receiptNumberIn('Invoice # INV2026/0091')).toBe('INV2026/0091');
    expect(receiptNumberIn('JUMLAH RM85.00')).toBeNull();
  });

  it('lists the warnings for a claim and never more than once each', () => {
    usePictureDecoder(() => picture(3, 400, 600));
    const earlier = receiptMarkOf({ doc: doc('old', 'data:image/jpeg;base64,AAAA'), personId: 'p2', decode: () => picture(3, 800, 1200, 2), at: myt('2026-09-01', '09:00') });
    const mine = receiptMarkOf({
      doc: doc('new', jpegWithExif('Canva', '2026:10:20 10:00:00', '2026:10:20 09:59:00')),
      personId: 'p1',
      read: { date: '2026-10-20', amount: 58, merchant: 'Klinik A' },
      phone: { qr: 'https://example.com/pay' },
      decode: () => picture(3, 400, 600),
      at: NOW,
    });
    const checks = receiptChecks({
      claim: { id: 'scl-1', date: '2026-10-22', amount: 85, kind: 'MEDICAL' },
      marks: [mine],
      others: [{ mark: earlier, claimId: 'scl-0', personName: 'Synthetic Person Two' }],
      annualLeave: [{ from: '2026-10-21', to: '2026-10-23' }],
    });
    expect(checks.map((c) => c.code).sort()).toEqual(['edited', 'figures_differ', 'figures_differ', 'look_alike', 'on_leave', 'photo_before', 'qr_not_lhdn']);
    expect(checks.find((c) => c.code === 'look_alike')!.text).toMatch(/Synthetic Person Two \(claim scl-0\)/);
    expect(checks.find((c) => c.code === 'photo_before')!.text).toMatch(/2026-10-20.*before the receipt date 2026-10-22/);
    // A clean receipt raises nothing.
    const clean = receiptMarkOf({ doc: doc('c', 'data:image/jpeg;base64,AAAA'), personId: 'p1', read: { date: '2026-10-22', amount: 85, merchant: 'Klinik A' }, at: NOW });
    expect(receiptChecks({ claim: { id: 'scl-2', date: '2026-10-22', amount: 85, kind: 'MEDICAL' }, marks: [clean], others: [], annualLeave: [] })).toEqual([]);
  });

  it("ACT's weekly patterns: look-alikes, same shop and amount, just under a limit, round amounts, numbers in sequence", () => {
    const mark = (docId: string, personId: string, merchant: string, number: string | null, seed: number): ReceiptMark => ({
      ...receiptMarkOf({ doc: doc(docId, 'data:image/jpeg;base64,AAAA'), personId, read: { date: '2026-10-28', amount: 1, merchant }, phone: number ? { number } : null, decode: () => picture(seed, 300, 400), at: NOW }),
    });
    const claim = (id: string, personId: string, amount: number, docId: string) => ({ id, personId, personName: `Person ${personId}`, date: '2026-10-28', amount, kind: 'MEDICAL', status: 'submitted', receiptIds: [docId] });
    const groups = receiptPatterns({
      since: '2026-10-24',
      claims: [claim('c1', 'a', 45, 'd1'), claim('c2', 'b', 45, 'd2'), claim('c3', 'c', 45, 'd3'), claim('c4', 'd', 980, 'd4'), claim('c5', 'e', 120, 'd5'), claim('c6', 'e', 200, 'd6'), claim('c7', 'f', 30.5, 'd7')],
      marks: [mark('d1', 'a', 'Klinik Panel', 'KP-0101', 11), mark('d2', 'b', 'Klinik Panel', 'KP-0102', 12), mark('d3', 'c', 'Klinik Panel', null, 13), mark('d4', 'd', 'Optik', null, 14), mark('d5', 'e', 'Kedai', null, 15), mark('d6', 'e', 'Kedai2', null, 16), mark('d7', 'f', 'Other', null, 11)],
      limits: [{ amount: 1000, label: 'yearly medical limit' }],
      roundFrom: 100,
    });
    const by = Object.fromEntries(groups.map((g) => [g.key, g.items]));
    expect(by.same_shop_amount).toHaveLength(1);
    expect(by.same_shop_amount[0].text).toMatch(/3 staff claimed RM45.00 at Klinik Panel/);
    expect(by.just_under_limit.map((i) => i.refs[0])).toEqual(['c4']);
    expect(by.round_amounts.map((i) => i.refs)).toEqual([['c5', 'c6']]);
    expect(by.number_sequence).toHaveLength(1);
    expect(by.look_alikes.map((i) => i.refs)).toEqual([['c1', 'c7']]);
  });
});

describe('receipt marks in the claim flow (memory store)', () => {
  it('records marks on wallet and claim uploads and shows the Receipt checks to HR, not to the claimant', async () => {
    const ds = generateDataset({ today: TODAY, now: NOW });
    const svc = new PrimaService(new MemoryStore(ds), () => NOW);
    usePictureDecoder(() => picture(21, 300, 400));
    const ex = await svc.user('u-it-ex1');
    const photo = jpegWithExif('PicsArt', '2026:10:28 12:00:00', '2026:10:28 09:00:00', 'one');
    await svc.addReceipts(ex, [{ kind: 'document', name: 'clinic.jpg', data: photo }], [{ date: '2026-10-28', amount: 85, merchant: 'Klinik A', marks: { qr: 'https://myinvois.hasil.gov.my/ABCDEF/share/123', number: 'KA-0007' } }]);
    expect(ds.receiptMarks).toHaveLength(1);
    expect(ds.receiptMarks[0]).toMatchObject({ lhdn: 'https://myinvois.hasil.gov.my/ABCDEF/share/123', read: { amount: 85, number: 'KA-0007' }, cameraFrom: 'file' });
    expect(ds.receiptMarks[0].picture).toMatch(/^[0-9a-f]{16}$/);
    // A second claim carries a re-photographed copy of the same receipt.
    const c = await svc.submitStaffClaim(ex, { kind: 'MEDICAL', date: '2026-10-29', amount: 60 }, [{ kind: 'document', name: 'again.jpg', data: jpegWithExif('Android', '2026:10:29 09:00:00', '2026:10:29 09:00:00', 'two') }]);
    expect(ds.receiptMarks).toHaveLength(2);
    const hr = await svc.staffClaims(await svc.user('u-pwvsb-hr'));
    const row = hr.queue.find((r) => r.claim.id === c.id)!;
    expect(row.receiptChecks.map((x) => x.code)).toContain('look_alike');
    expect((await svc.staffClaims(ex)).queue.some((r) => r.claim.id === c.id)).toBe(false);
    // Nothing is refused because of a warning.
    expect(c.status).toBe('submitted');
  });

  it('records nothing and warns nothing before the module is installed', async () => {
    const ds = generateDataset({ today: TODAY, now: NOW });
    const store = new MemoryStore(ds);
    (store as unknown as { hasTable: (t: string) => Promise<boolean> }).hasTable = async (t: string) => t !== 'receiptMarks';
    const svc = new PrimaService(store, () => NOW);
    const ex = await svc.user('u-it-ex1');
    await svc.submitStaffClaim(ex, { kind: 'MEDICAL', date: '2026-10-29', amount: 60 }, [{ kind: 'document', name: 'x.jpg', data: jpegWithExif('Photoshop', '2026:10:29 09:00:00', '2026:10:29 09:00:00') }]);
    expect(ds.receiptMarks).toEqual([]);
    expect((await svc.staffClaims(await svc.user('u-pwvsb-hr'))).queue.every((r) => r.receiptChecks.length === 0)).toBe(true);
  });
});
