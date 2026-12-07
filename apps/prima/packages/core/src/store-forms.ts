// The group's own store papers in Prima (Fauzan, 2 Dec 2026: "Make sure in inventory have this"): the three item
// request forms (Borang Permohonan Barang: PKK guard sites, PKK Nepal guard sites, KBK cleaning sites), the disposal
// form (Borang Pelupusan Barang) and SQL Account's "Stock Qty Balance with Multi-UOM" report. The request and disposal
// flows already exist (Part T site-supplies.ts, Part U inventory-control.ts); this file holds what the papers add:
// each form's item list with its sizes, brands and colour or gender choices, the purpose ticks, the signature boxes,
// the store's multi-UOM split, and printouts laid out like the papers. Rules only, no AI, nothing guessed: a form row
// that matches no store item stays "Lain-lain" until the store links it.
import type { Id, StockItem } from './types';

export type FormContract = 'KBK' | 'PKK' | 'PKK_NEPAL';

/** One row of a paper form: the item as printed, its size column and its tick choices (colour or cut). */
export interface FormRow {
  key: string;
  name: string;
  sizes?: string[];
  /** Merah / Hitam, Lelaki / Perempuan, Round Neck / Collar: each is a separate store item. */
  variants?: string[];
  /** The brand printed on the KBK form (Jenama). */
  brand?: string;
  /** Other names the store may use for the same thing (matched without spaces or punctuation). */
  aliases?: string[];
}

/** TUJUAN PERMOHONAN on every form. CSG / TNG is not on the KBK form. */
export const FORM_PURPOSES = ['new_site', 'year_2_3', 'new_worker', 'csg_tng', 'damaged_lost', 'other'] as const;
export type FormPurpose = (typeof FORM_PURPOSES)[number];
export const FORM_PURPOSE_LABEL: Record<FormPurpose, string> = {
  new_site: 'Tender / site baru',
  year_2_3: 'Tahun ke-2/3',
  new_worker: 'Pengawal / pekerja baru',
  csg_tng: 'CSG / TNG',
  damaged_lost: 'Rosak / hilang',
  other: 'Lain-lain',
};

export interface StoreForm {
  contract: FormContract;
  title: string;
  /** The per-person page (guard or worker) printed above the summary. */
  personTitle: string;
  /** Who asks on the paper ("Dimohon oleh"). */
  askedByLabel: string;
  purposes: FormPurpose[];
  rows: FormRow[];
}

const SHIRT = ['M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL', '6XL', '7XL'];
const JACKET = ['M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL', '6XL'];
const TEE = ['M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL'];
const PANTS = ['30', '32', '34', '36', '38', '40', '42', '44', '46', '48', '50'];
const SHOES = ['5/39', '6/40', '7/41', '8/42', '9/43', '10/44', '11/45'];
const RED_BLACK = ['Merah', 'Hitam'];
const plain = (key: string, name: string, extra: Partial<FormRow> = {}): FormRow => ({ key, name, ...extra });

/** PKK guard sites (local guards): BORANG PERMOHONAN BARANG (PENGAWAL) and its PERONDA summary. */
const PKK_ROWS: FormRow[] = [
  plain('shirt_ss', 'Baju Biasa / Short Sleeve', { sizes: SHIRT, aliases: ['Short Sleeve', 'White Short Sleeve', 'Baju Biasa'] }),
  plain('jacket_ls', 'Bush Jacket / Long Sleeve', { sizes: JACKET, aliases: ['Bush Jacket', 'Long Sleeve'] }),
  plain('pants', 'Seluar', { sizes: PANTS, aliases: ['Seluar T Poly', 'Pants'] }),
  plain('shoes', 'Kasut', { sizes: SHOES, aliases: ['Guard Shoes', 'Kasut Pengawal'] }),
  plain('tee_black', 'T-Shirt Hitam (Round Neck)', { sizes: TEE, aliases: ['T-Shirt Hitam', 'Black T-Shirt'] }),
  plain('whistle', 'Wisel', { aliases: ['Whistle'] }),
  plain('lanyard', 'Lanyard'),
  plain('epaulette_1', 'Eppaulate - 1 Line', { aliases: ['Appelet 1 Line', 'Epaulette 1 Line'] }),
  plain('belt', 'Tali Pinggang', { aliases: ['Belt'] }),
  plain('cap', 'Topi', { aliases: ['Cap'] }),
  plain('logo_sleeve', 'Logo Baju (lengan)'),
  plain('logo_chest', 'Logo Baju (dada)'),
  plain('logo_pikm', 'Logo PIKM'),
  plain('logo_pikm_bc', 'Logo PIKM (barcode)'),
  plain('cota', 'Cota', { aliases: ['Cotar'] }),
  plain('cota_sheath', 'Sarung Cota', { aliases: ['Sarung Cotar'] }),
  plain('socks', 'Stokin'),
  plain('glove_white', 'Glove Putih'),
  plain('safety_vest', 'Safety Vest'),
  plain('raincoat', 'Baju Hujan'),
  plain('torch', 'Lampu Suluh', { aliases: ['Torchlight'] }),
  plain('watchman_clock', 'Watchman Clock (Amano)'),
  plain('key_point', 'Key point (Amano)'),
  plain('guard_tour', 'Guard Tour system (Meiji)', { aliases: ['Guard Tour System'] }),
  plain('clocking_point', 'Clocking point (Meiji)', { aliases: ['Clocking point'] }),
  plain('clocking_tape', 'Clocking Tape', { aliases: ['Roll Clocking'] }),
  plain('punch_machine', 'Punch Card Machine'),
  plain('time_card', 'Time Card'),
  plain('walkie', 'Walkie Talkie'),
  plain('report_book', 'Buku Laporan'),
  plain('report_book_dbkl', 'Buku Laporan (DBKL)'),
  plain('hardcover', 'Buku Hard Cover', { aliases: ['Hardcover Book'] }),
  plain('pen_set', 'Set Pen (merah, biru, hitam & pembaris)'),
  plain('baton_light', 'Batton Light', { aliases: ['Baton Light'] }),
  plain('urine_kit', 'Urine Test Kit'),
  plain('first_aid', 'First Aid Kit'),
];

/** PKK Nepal guard sites: BORANG PERMOHONAN BARANG (NEPAL GUARD) and its summary (update 5 Nov 2026). */
const NEPAL_ROWS: FormRow[] = [
  plain('shirt_ss', 'Baju Biasa / Short Sleeve (White T. Poly)', {
    sizes: SHIRT,
    variants: ['Lelaki', 'Perempuan'],
    aliases: ['White Short Sleeve', 'Short Sleeve'],
  }),
  plain('shirt_ls', 'Baju Biasa / Long Sleeve (White T. Poly)', {
    sizes: JACKET,
    variants: ['Lelaki', 'Perempuan'],
    aliases: ['White T Poly Long Sleeve', 'Long Sleeve'],
  }),
  plain('pants', 'Seluar T.Poly', { sizes: PANTS, aliases: ['Seluar'] }),
  plain('box_pants', 'Box Pants', { sizes: PANTS, aliases: ['Box Pant'] }),
  plain('shoes', 'Guard Shoes', { sizes: SHOES, aliases: ['Kasut'] }),
  plain('safety_jogger', 'Safety Jogger', { sizes: SHOES }),
  plain('traffic_shoes', 'Traffic Shoes', { sizes: SHOES }),
  plain('tee_black', 'T-Shirt Hitam', { sizes: TEE, variants: ['Round Neck', 'Collar'] }),
  plain('beret', 'Berey', { variants: RED_BLACK, aliases: ['Beret'] }),
  plain('epaulette_0', 'Appelet No Line', { variants: RED_BLACK, aliases: ['Appelet Black No Line', 'Appalet'] }),
  plain('epaulette_1', 'Appelet 1 Line', { variants: RED_BLACK }),
  plain('epaulette_2', 'Appelet 2 Line', { variants: RED_BLACK }),
  plain('epaulette_3', 'Appelet 3 Line', { variants: RED_BLACK }),
  plain('epaulette_1s', 'Appelet 1 Star', { variants: RED_BLACK }),
  plain('epaulette_2s', 'Appelet 2 Star', { variants: RED_BLACK }),
  plain('epaulette_3s', 'Appelet 3 Star', { variants: RED_BLACK }),
  plain('lanyard', 'Lanyard', { variants: RED_BLACK }),
  plain('tie', 'Tie', { variants: RED_BLACK }),
  plain('logo_sleeve', 'Logo Baju (lengan)'),
  plain('logo_chest', 'Logo Baju (dada)'),
  plain('logo_pikm', 'Logo PIKM'),
  plain('logo_pikm_bc', 'Logo PIKM (barcode)'),
  plain('whistle', 'Wisel'),
  plain('belt', 'Tali Pinggang'),
  plain('hawk_belt', 'Hawk Belt'),
  plain('cap', 'Topi'),
  plain('socks', 'Stokin (TNG)'),
  plain('glove_white', 'Glove Putih (TNG)'),
  plain('anklet', 'White Anklet'),
  plain('safety_vest', 'Safety Vest'),
  plain('zip_vest', 'Safety Vest (Zip Vest)', { aliases: ['Zip Vest'] }),
  plain('reporter_vest', 'Reporter Vest'),
  plain('vest_strap', 'Vest Tali'),
  plain('cota_sheath', 'Sarung Cotar', { aliases: ['Sarung Cota'] }),
  plain('cota', 'Cotar', { aliases: ['Cota'] }),
  plain('rattan', 'Rottan', { aliases: ['Rotan'] }),
  plain('t_baton', 'T-Batton', { aliases: ['T Baton'] }),
  plain('raincoat_1', 'Baju Hujan (One Piece)'),
  plain('raincoat_2', 'Baju Hujan (Two Piece)'),
  plain('coverall', 'Coverall'),
  plain('umbrella', 'Payung'),
  plain('report_book', 'Buku Laporan'),
  plain('hardcover', 'Buku Hard Cover', { aliases: ['Hardcover Book'] }),
  plain('pen_set', 'Set Pen (merah, biru, hitam & pembaris)'),
  plain('guard_tour', 'Guard Tour System'),
  plain('clocking_point', 'Clocking point'),
  plain('punch_machine', 'Punch Card Machine'),
  plain('time_card', 'Time Card'),
  plain('walkie', 'Walkie Talkie'),
  plain('torch', 'Lampu Suluh'),
  plain('baton_light', 'Batton Light', { aliases: ['Baton Light'] }),
];

const LOCAL = 'TEMPATAN';
const kbk = (key: string, name: string, brand: string, extra: Partial<FormRow> = {}) => plain(key, name, { brand, ...extra });
/** KBK cleaning sites: BORANG PERMOHONAN BARANG KEBERSIHAN (SEKOLAH/SITE) and the PENYELIA summary. */
const KBK_ROWS: FormRow[] = [
  kbk('collar_shirt', 'Baju Berkolar (Lengan Panjang)', 'UNIFORM', { sizes: SHIRT }),
  kbk('pvc_shoes', 'Kasut Getah PVC', LOCAL, { sizes: ['37', '38', '39', '40', '41', '42', '43', '44'] }),
  kbk('pvc_boots', 'Kasut Boot PVC', LOCAL, { sizes: ['7/40', '8/41', '9/42', '10/43', '11/44'] }),
  kbk('pinegel', 'Pinegel', 'EVERCLEAN'),
  kbk('floor_scent', 'Pewangi Lantai', 'EVERCLEAN'),
  kbk('clorox', 'Clorox', 'EVERCLEAN'),
  kbk('handsoap', 'Handsoap', 'SSAA'),
  kbk('glass_cleaner', 'Glass Cleaner', 'EVERCLEAN'),
  kbk('multipurpose', 'Multipurpose', 'EVERCLEAN'),
  kbk('mosaic_cleaner', 'Mosaic Cleaner', 'EVERCLEAN'),
  kbk('bag_xl', 'Plastik Sampah XL', 'JCP'),
  kbk('bag_l', 'Plastik Sampah L', 'JCP'),
  kbk('bag_l_blue', 'Plastik Sampah L Biru', 'JCP'),
  kbk('tissue_big', 'Tisu Besar', 'ECOSOFT', { aliases: ['Jumbo Roll'] }),
  kbk('tissue_small', 'Tisu Kecil', 'ECOSOFT', { aliases: ['Toilet Roll'] }),
  kbk('office_scent', 'Pewangi Pejabat', 'JAPE', { aliases: ['Air Fresher'] }),
  kbk('naphthalene', 'Ubat Gegat', 'GLASSCO ASIA'),
  kbk('npk', 'Baja NPK', 'NPK'),
  kbk('organic', 'Baja Organik', 'ORGANIK'),
  kbk('chlorine', 'Klorin', LOCAL),
  kbk('abate', 'Ubat Jejentik', 'ABATE'),
  kbk('herbicide', 'Racun Rumput/Pokok', 'KENSTAR', { aliases: ['Racun Rumput'] }),
  kbk('rake', 'Pencakar (Daun)', LOCAL),
  kbk('broom_straw', 'Penyapu Jerami', LOCAL),
  kbk('broom_lidi', 'Penyapu Lidi', LOCAL),
  kbk('broom_plastic', 'Penyapu Plastik', LOCAL),
  kbk('broom_toilet', 'Penyapu Tandas', LOCAL),
  kbk('broom_cobweb', 'Penyapu Sawang', LOCAL),
  kbk('squeegee', 'Penarik Air', LOCAL),
  kbk('drain_shovel', 'Penyodok Longkang', LOCAL),
  kbk('bowl_brush', 'Berus Mangkuk Tandas', LOCAL),
  kbk('mop', 'Mop (Lantai)', LOCAL),
  kbk('cloth', 'Kain Lap', 'GOODMORNING', { aliases: ['Tuala'] }),
  kbk('glove_cloth', 'Sarung Tangan Kain', LOCAL),
  kbk('glove_rubber', 'Sarung Tangan Getah', LOCAL),
  kbk('oil_2t', 'Minyak 2T', 'SKYHAWK'),
  kbk('grease', 'Minyak Grease', LOCAL),
  kbk('trimmer_line', 'Tali Mesin', 'TOKEN', { aliases: ['Tali Mesin Nylon Rope'] }),
  kbk('trimmer_blade', 'Piring Mesin', LOCAL),
  kbk('plug_shoulder', 'Plug Mesin Sandang', 'BOSCH'),
  kbk('plug_push', 'Plug Mesin Tolak', 'BOSCH'),
  kbk('sprayer', 'Pam Racun', LOCAL),
  kbk('plunger', 'Pam Tandas', LOCAL),
  kbk('watering_can', 'Penyiram Bunga', LOCAL),
  kbk('litter_picker', 'Penyepit Sampah', LOCAL),
  kbk('sickle', 'Sabit', LOCAL),
  kbk('safety_glass', 'Safety Glass', LOCAL),
  kbk('scrubbing', 'Scrubbing', 'OGAWA'),
  kbk('barrow_tyre', 'Tayar Kereta Sorong', LOCAL),
  kbk('mower_tyre_f', 'Tayar Mesin Tolak Depan', LOCAL),
  kbk('mower_tyre_b', 'Tayar Mesin Tolak Belakang', LOCAL),
  kbk('ladder', 'Tangga', LOCAL),
  kbk('tissue_disp', 'Tisu Dispenser', LOCAL),
  kbk('bucket', 'Baldi + Penutup', LOCAL),
  kbk('refill_bottle', 'Botol Refill', LOCAL),
  kbk('spray_bottle', 'Botol Spray', LOCAL),
  kbk('duster', 'Bulu Ayam', LOCAL),
  kbk('hoe', 'Cangkul', LOCAL),
  kbk('saw', 'Gergaji Dahan', LOCAL),
  kbk('hose', 'Getah Paip', LOCAL),
  kbk('shears_big', 'Gunting Besar', LOCAL),
  kbk('shears_small', 'Gunting Kecil', LOCAL),
  kbk('soap_disp', 'Handsoap Dispenser', LOCAL),
  kbk('barrow', 'Kereta Sorong', LOCAL),
  kbk('trimmer', 'Mesin Sandang', 'TOKEN'),
  kbk('mower', 'Mesin Tolak', 'ROBIN'),
  kbk('machete', 'Parang', LOCAL),
  kbk('vacuum', 'Vaccum', 'MONTAZ / DEAWOO', { aliases: ['Vacuum'] }),
  kbk('waterjet', 'Waterjet', 'POWERJET'),
  kbk('dustpan', 'Penyodok Sampah', LOCAL),
];

export const STORE_FORMS: Record<FormContract, StoreForm> = {
  PKK: {
    contract: 'PKK',
    title: 'BORANG PERMOHONAN BARANG (PERONDA) - SUMMARY',
    personTitle: 'BORANG PERMOHONAN BARANG (PENGAWAL)',
    askedByLabel: 'Pegawai Ronda',
    purposes: ['new_site', 'year_2_3', 'new_worker', 'csg_tng', 'damaged_lost', 'other'],
    rows: PKK_ROWS,
  },
  PKK_NEPAL: {
    contract: 'PKK_NEPAL',
    title: 'BORANG PERMOHONAN BARANG (NEPAL GUARD) - SUMMARY',
    personTitle: 'BORANG PERMOHONAN BARANG (NEPAL GUARD)',
    askedByLabel: 'Operation Manager',
    purposes: ['new_site', 'year_2_3', 'new_worker', 'csg_tng', 'damaged_lost', 'other'],
    rows: NEPAL_ROWS,
  },
  KBK: {
    contract: 'KBK',
    title: 'BORANG PERMOHONAN BARANG (PENYELIA) - SUMMARY',
    personTitle: 'BORANG PERMOHONAN BARANG KEBERSIHAN (SEKOLAH/SITE)',
    askedByLabel: 'Penyelia',
    purposes: ['new_site', 'year_2_3', 'new_worker', 'damaged_lost', 'other'],
    rows: KBK_ROWS,
  },
};

/** One box on a paper form: the row, the size and the tick (colour or cut). */
export const formCellKey = (row: string, size: string | null | undefined, variant: string | null | undefined) =>
  `${row}|${size ?? ''}|${variant ?? ''}`;

const norm = (v: string | null | undefined) =>
  String(v ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
/** Colour words the store writes in Malay or English. */
const VARIANT_WORDS: Record<string, string[]> = {
  MERAH: ['MERAH', 'RED'],
  HITAM: ['HITAM', 'BLACK'],
  LELAKI: ['LELAKI', 'MALE', 'MEN'],
  PEREMPUAN: ['PEREMPUAN', 'FEMALE', 'WOMEN', 'LADIES'],
  ROUNDNECK: ['ROUNDNECK', 'RN'],
  COLLAR: ['COLLAR', 'KOLAR'],
};

/**
 * Finds the store item for one box of a form: a link the store saved first, otherwise exactly one store item whose
 * name starts with the row's name (or an alias), whose size is the box's size, and whose name carries the tick's word.
 * Two or more candidates, or none, give null: the box stays "Lain-lain" for the store to link. Never a guess.
 */
export function matchFormCell(
  row: FormRow,
  size: string | null,
  variant: string | null,
  items: StockItem[],
  links: Record<string, Id> = {},
  contract?: FormContract,
): StockItem | null {
  const linked = contract ? links[`${contract}|${formCellKey(row.key, size, variant)}`] : undefined;
  if (linked) return items.find((x) => x.id === linked) ?? null;
  const names = [row.name, ...(row.aliases ?? [])].map(norm).filter(Boolean);
  const words = variant ? (VARIANT_WORDS[norm(variant)] ?? [norm(variant)]) : null;
  const sz = norm(size);
  const found = items.filter((it) => {
    if (it.kitParts?.length) return false;
    const full = norm(`${it.name}${it.size ? ` ${it.size}` : ''}`);
    const base = norm(it.name);
    if (!names.some((n) => base.startsWith(n) || full.startsWith(n))) return false;
    if (sz) {
      const itemSize = norm(it.size);
      if (itemSize ? itemSize !== sz : !full.endsWith(sz)) return false;
    }
    if (words && !words.some((w) => full.includes(w))) return false;
    // A plain row (no tick) never takes an item that names another row's tick, e.g. "Appelet 1 Line Merah".
    if (!words && row.variants?.length) return false;
    return true;
  });
  return found.length === 1 ? found[0] : null;
}

// ---------- Multi-UOM (SQL Account "Stock Qty Balance with Multi-UOM") ----------

/** The store counts in the base unit (S.UOM); a bigger unit (UOM) holds `rate` base units, as in SQL Account. */
export function uomOf(it: Pick<StockItem, 'uom' | 'multiUom' | 'multiRate'>) {
  const base = (it.uom || 'UNIT').toUpperCase();
  const rate = it.multiUom && it.multiRate && it.multiRate > 0 ? it.multiRate : null;
  return { base, multi: rate ? it.multiUom!.toUpperCase() : null, rate };
}

/** SQL's columns: Qty in the bigger unit, the loose base units left over, the rate, and the base quantity (SQty). */
export function uomSplit(baseQty: number, it: Pick<StockItem, 'uom' | 'multiUom' | 'multiRate'>) {
  const u = uomOf(it);
  if (!u.rate || !u.multi)
    return {
      qty: null as number | null,
      uom: null as string | null,
      loose: null as number | null,
      rate: null as number | null,
      sqty: baseQty,
      suom: u.base,
    };
  const qty = Math.trunc(baseQty / u.rate);
  const loose = Math.round((baseQty - qty * u.rate) * 1000) / 1000;
  return { qty, uom: u.multi, loose: loose || null, rate: u.rate, sqty: baseQty, suom: u.base };
}

// ---------- Printouts laid out like the papers (pdf-lib, Helvetica, A4) ----------

export type PdfSection =
  | { kind: 'table'; title?: string; cols: { h: string; w: number; right?: boolean }[]; rows: string[][]; bold?: number[] }
  | { kind: 'ticks'; title: string; options: { label: string; on: boolean }[] }
  | { kind: 'text'; lines: string[] };
export interface PdfPage {
  title: string;
  /** Top right, like "R.0" or "PO.NO". */
  corner?: string;
  /** Label and value pairs in two columns. */
  header: [string, string][];
  sections: PdfSection[];
  /** Repeated at the top of every continued page (the SQL report). */
  repeatTitle?: boolean;
  /** Printed at the foot of every page, with the page number. */
  footer?: string;
}

/** Characters Helvetica (WinAnsi) can print; anything else becomes '?', so a name never breaks the file. */
const latin = (s: string) => String(s ?? '').replace(/[^\x20-\x7e\xa0-\xff]/g, '?');

export async function formsPdf(pages: PdfPage[]): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 595.28;
  const H = 841.89;
  const M = 36;
  const black = rgb(0, 0, 0);
  const grey = rgb(0.45, 0.45, 0.45);
  const fit = (t: string, width: number, size: number, f = font): string[] => {
    const words = latin(t).split(/\s+/).filter(Boolean);
    const out: string[] = [];
    let cur = '';
    const push = (w: string) => {
      // A word longer than the column is cut into pieces that fit.
      let rest = w;
      while (f.widthOfTextAtSize(rest, size) > width && rest.length > 1) {
        let k = rest.length - 1;
        while (k > 1 && f.widthOfTextAtSize(rest.slice(0, k), size) > width) k--;
        out.push(rest.slice(0, k));
        rest = rest.slice(k);
      }
      return rest;
    };
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (f.widthOfTextAtSize(next, size) <= width) cur = next;
      else {
        if (cur) out.push(cur);
        cur = push(w);
      }
    }
    if (cur) out.push(cur);
    return out.length ? out : [''];
  };
  for (const p of pages) {
    let page = doc.addPage([W, H]);
    let y = H - M;
    let pageNo = 1;
    const foot = () => {
      if (p.footer !== undefined)
        page.drawText(latin(`${p.footer}${p.footer ? '   ' : ''}${pageNo}`), { x: W - M - 120, y: M - 18, size: 7, font, color: grey });
    };
    const top = (first: boolean) => {
      if (!first && !p.repeatTitle) return;
      page.drawText(latin(p.title), { x: M, y: y - 12, size: 12, font: bold, color: black });
      if (p.corner)
        page.drawText(latin(p.corner), { x: W - M - font.widthOfTextAtSize(latin(p.corner), 8), y: y - 10, size: 8, font, color: black });
      y -= 22;
      const half = (W - 2 * M) / 2;
      for (let k = 0; k < p.header.length; k += 2) {
        const pair = p.header.slice(k, k + 2);
        pair.forEach(([l, v], j) => {
          const x = M + j * half;
          // A label with no value prints alone (the SQL report's company name and "(with multi-UOM)").
          if (v === '') page.drawText(latin(l), { x, y: y - 9, size: 8, font: bold, color: black });
          else {
            page.drawText(latin(l), { x, y: y - 9, size: 8, font, color: grey });
            page.drawText(latin(`: ${v}`).slice(0, 70), { x: x + 105, y: y - 9, size: 8, font: bold, color: black });
          }
        });
        y -= 12;
      }
      y -= 6;
    };
    const newPage = () => {
      foot();
      page = doc.addPage([W, H]);
      pageNo++;
      y = H - M;
      top(false);
    };
    top(true);
    for (const sec of p.sections) {
      if (sec.kind === 'text') {
        for (const line of sec.lines)
          for (const l of fit(line, W - 2 * M, 8)) {
            if (y < M + 14) newPage();
            page.drawText(l, { x: M, y: y - 9, size: 8, font, color: black });
            y -= 11;
          }
        y -= 4;
        continue;
      }
      if (sec.kind === 'ticks') {
        if (y < M + 30) newPage();
        page.drawText(latin(sec.title), { x: M, y: y - 9, size: 8, font: bold, color: black });
        let x = M + 120;
        for (const o of sec.options) {
          const t = `[${o.on ? 'X' : ' '}] ${latin(o.label)}`;
          const w = (o.on ? bold : font).widthOfTextAtSize(t, 8) + 14;
          if (x + w > W - M) {
            x = M + 120;
            y -= 12;
          }
          page.drawText(t, { x, y: y - 9, size: 8, font: o.on ? bold : font, color: black });
          x += w;
        }
        y -= 18;
        continue;
      }
      const total = sec.cols.reduce((n, c) => n + c.w, 0);
      const widths = sec.cols.map((c) => (c.w / total) * (W - 2 * M));
      const head = () => {
        if (sec.title) {
          page.drawText(latin(sec.title), { x: M, y: y - 9, size: 8, font: bold, color: black });
          y -= 12;
        }
        let x = M;
        page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.6, color: black });
        sec.cols.forEach((c, k) => {
          const t = latin(c.h);
          const tx = c.right ? x + widths[k] - 3 - bold.widthOfTextAtSize(t, 7.5) : x + 3;
          page.drawText(t, { x: tx, y: y - 9, size: 7.5, font: bold, color: black });
          x += widths[k];
        });
        y -= 13;
        page.drawLine({ start: { x: M, y: y + 1 }, end: { x: W - M, y: y + 1 }, thickness: 0.6, color: black });
      };
      if (y < M + 40) newPage();
      head();
      sec.rows.forEach((row, ri) => {
        const isBold = sec.bold?.includes(ri);
        const f = isBold ? bold : font;
        const cells = sec.cols.map((_, k) => fit(row[k] ?? '', widths[k] - 6, 7.5, f));
        const hRow = Math.max(...cells.map((c) => c.length)) * 9.5 + 3;
        if (y - hRow < M + 6) {
          newPage();
          head();
        }
        let x = M;
        cells.forEach((lines, k) => {
          lines.forEach((l, li) => {
            const tx = sec.cols[k].right ? x + widths[k] - 3 - f.widthOfTextAtSize(l, 7.5) : x + 3;
            page.drawText(l, { x: tx, y: y - 9 - li * 9.5, size: 7.5, font: f, color: black });
          });
          x += widths[k];
        });
        y -= hRow;
        page.drawLine({ start: { x: M, y: y + 1 }, end: { x: W - M, y: y + 1 }, thickness: 0.2, color: grey });
      });
      y -= 10;
    }
    foot();
  }
  return doc.save();
}

export const pdfBase64 = (pdf: Uint8Array) => {
  let bin = '';
  for (let k = 0; k < pdf.length; k += 0x8000) bin += String.fromCharCode(...pdf.subarray(k, k + 0x8000));
  return btoa(bin);
};
