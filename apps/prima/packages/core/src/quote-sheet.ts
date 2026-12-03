import { keyInRulesRead, keyInValuesIn } from './key-in';
import type { ExportSheet } from './screen-tools';

/**
 * Quotation sheet (Agentic Office P174, 3 Dec 2026; Loop feedback from the Asset team: "ada banyak quotation, instead of
 * manual key in, can the AI extract data, kumpulkan dalam file dia, so boleh convert dalam excel untuk dia share dalam
 * OneDrive & SharePoint bahagian asset").
 *
 * Many supplier quotations go in at once; each is read on the person's own device (paper-words), then these fixed rules
 * find the supplier, the quotation number, its dates, the item lines and the totals. System first, AI last: only the
 * fields the rules left empty may be asked of the office AI (QUOTE_SHEET_AI_ENABLED), with ID, bank, card and phone
 * numbers taken out first, and whatever comes back only fills empty boxes the person can still change. Nothing is saved
 * in Prima: the person downloads one Excel file (a summary sheet and an item sheet) and puts it on OneDrive or SharePoint.
 */

export interface QuoteItem {
  description: string;
  qty: number | null;
  unit: string | null;
  unitPrice: number | null;
  amount: number | null;
}

export type QuoteField = 'supplier' | 'quoteNo' | 'date' | 'validUntil' | 'subtotal' | 'sst' | 'total';
export const QUOTE_FIELDS: QuoteField[] = ['supplier', 'quoteNo', 'date', 'validUntil', 'subtotal', 'sst', 'total'];
export type QuoteOrigin = 'rules' | 'ai' | 'person';

export interface QuoteRead {
  supplier: string | null;
  quoteNo: string | null;
  date: string | null;
  validUntil: string | null;
  subtotal: number | null;
  sst: number | null;
  total: number | null;
  items: QuoteItem[];
  /** Where each filled value came from, so the sheet can mark what the AI suggested. */
  origin: Partial<Record<QuoteField | 'items', QuoteOrigin>>;
}

export const QUOTE_SHEET_RULE = {
  /** The most quotations in one sheet. */
  maxFiles: 60,
  /** The most item lines kept from one quotation. */
  maxItems: 80,
  /** The most characters of one quotation's words sent to the AI (after redaction). */
  maxAiChars: 12_000,
  /** AI reads per person per day. */
  aiPerUserPerDay: 120,
  /** Items plus SST may differ from the printed total by this much (rounding) before the sheet flags it. */
  totalTolerance: 1,
} as const;

const COMPANY = /\b(sdn\.?\s*bhd\.?|berhad|bhd\.?|enterprise|enterprises|trading|plt|resources|services|solutions|technolog(?:y|ies)|engineering|industries|holdings|corporation|ventures|supplies|hardware|perabot|kedai|syarikat)\b/i;
const ADDRESSEE = /^(to|kepada|attn|attention|u\/p|bill to|ship to|deliver to|customer|pelanggan|kpd)\b/i;
const NOT_ITEM = /\b(sub[\s-]?total|jumlah|total|sst|gst|tax|cukai|discount|diskaun|deposit|balance|baki|rounding|pembundaran|amount due|grand|terms|validity|bank|account|akaun)\b/i;
const SST = /\b(sst|service tax|sales tax|cukai jualan|cukai perkhidmatan|cukai)\b/i;
const SUBTOTAL = /\b(sub[\s-]?total|jumlah kecil)\b/i;
const UNIT = /^(unit|units|pcs?|pieces?|nos?|no\.|set|sets|lot|lots|ea|each|box|boxes|kotak|pair|pairs|roll|rolls|m|m2|m3|meter|metre|kg|ltr|litre|liter|hari|day|days|month|months|bulan|trip|trips|job|jobs|lump\s*sum|ls)$/i;

const clean = (text: string) => text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ');
const money = (s: string) => Number(s.replace(/[^\d.]/g, ''));
const round2 = (n: number) => Math.round(n * 100) / 100;

/** The supplier: the first company name on the letterhead, never the "To / Kepada" company it is addressed to. */
export function quoteSupplierIn(lines: string[]): string | null {
  let addressee = false;
  for (const line of lines.slice(0, 25)) {
    if (ADDRESSEE.test(line)) {
      addressee = true;
      continue;
    }
    if (/quotation|sebut harga|invoice|invois/i.test(line) && !COMPANY.test(line)) continue;
    // The name runs to its last company word ("Contoh Perabot Sdn Bhd", not "Contoh Perabot").
    const m = [...line.matchAll(new RegExp(COMPANY.source, 'gi'))].at(-1);
    if (m && !addressee) {
      const name = line.slice(0, m.index! + m[0].length).replace(/\(\s*[\d-]+[A-Z]?\s*\)?$/, '').replace(/^[^A-Za-z0-9]+/, '').trim();
      if (name.length >= 3) return name.slice(0, 100);
    }
    // An addressee block ends at a blank line or the next heading; the rules keep it simple: two lines after "To".
    if (addressee && /^(date|tarikh|quotation|sebut harga|ref|no\.?)\b/i.test(line)) addressee = false;
  }
  return null;
}

/** One item line: description, quantity, optional unit, unit price and amount, where quantity x price is the amount. */
export function quoteItemIn(line: string): QuoteItem | null {
  if (NOT_ITEM.test(line)) return null;
  const nums = [...line.matchAll(/(?<![\w.])(?:RM\s*)?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?![\w]|\.\d)/gi)].map((m) => ({
    value: money(m[0]),
    at: m.index!,
    len: m[0].length,
    decimals: m[2] !== undefined,
  }));
  if (nums.length < 3) return null;
  const amount = nums[nums.length - 1];
  const price = nums[nums.length - 2];
  if (!amount.decimals && !price.decimals) return null;
  for (let i = nums.length - 3; i >= 0; i--) {
    const qty = nums[i];
    if (qty.value <= 0 || qty.value > 100_000) continue;
    if (Math.abs(round2(qty.value * price.value) - amount.value) > 0.02) continue;
    const between = line.slice(qty.at + qty.len, price.at).trim();
    const unit = between && UNIT.test(between) ? between.toLowerCase() : null;
    if (between && !unit) continue;
    const description = line
      .slice(0, qty.at)
      .replace(/^\s*(?:\d{1,3}[.)]?|[a-z][.)])\s+/i, '')
      .replace(/[\s|:,-]+$/, '')
      .trim();
    if (!/[A-Za-z]{2}/.test(description)) return null;
    return { description: description.slice(0, 200), qty: qty.value, unit, unitPrice: price.value, amount: amount.value };
  }
  return null;
}

const lastMoneyOn = (lines: string[], label: RegExp, not?: RegExp): number | null => {
  const found = new Set<number>();
  for (const line of lines) {
    if (!label.test(line) || not?.test(line)) continue;
    const vals = keyInValuesIn('money', line);
    if (vals.length) found.add(vals[vals.length - 1].value as number);
  }
  return found.size === 1 ? [...found][0] : null;
};

/** Reads one quotation's words by fixed rules. A field two lines disagree on stays empty for the AI or the person. */
export function quoteSheetRead(text: string): QuoteRead {
  const lines = clean(text)
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 600);
  const words = lines.join('\n');
  const found = new Map(keyInRulesRead('quote', words).map((f) => [f.name, f.value]));
  const items = lines.map(quoteItemIn).filter((x): x is QuoteItem => !!x).slice(0, QUOTE_SHEET_RULE.maxItems);
  const read: QuoteRead = {
    supplier: quoteSupplierIn(lines),
    quoteNo: (found.get('ref') as string | undefined) ?? null,
    date: (found.get('paperDate') as string | undefined) ?? null,
    validUntil: (found.get('validUntil') as string | undefined) ?? null,
    subtotal: lastMoneyOn(lines, SUBTOTAL),
    sst: lastMoneyOn(lines, SST, /\b(total|jumlah|no\.?|reg|registration|pendaftaran)\b/i),
    total: (found.get('amount') as number | undefined) ?? null,
    items,
    origin: {},
  };
  // A printed validity in days ("Validity: 30 days") gives the date from the quotation's own date.
  if (!read.validUntil && read.date) {
    const m = /\b(?:validity|valid for|sah selama|tempoh sah)\D{0,12}(\d{1,3})\s*(?:days|hari)\b/i.exec(words);
    if (m) {
      const d = new Date(`${read.date}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + Number(m[1]));
      read.validUntil = d.toISOString().slice(0, 10);
    }
  }
  if (read.subtotal === null && items.length) read.subtotal = round2(items.reduce((s, i) => s + (i.amount ?? 0), 0));
  for (const f of QUOTE_FIELDS) if (read[f] !== null) read.origin[f] = 'rules';
  if (items.length) read.origin.items = 'rules';
  return read;
}

/** The empty fields the AI may be asked about (and "items" when no line was found). */
export function quoteSheetGaps(read: QuoteRead): (QuoteField | 'items')[] {
  const gaps: (QuoteField | 'items')[] = QUOTE_FIELDS.filter((f) => read[f] === null);
  if (!read.items.length) gaps.push('items');
  return gaps;
}

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const num = (v: unknown, max = 100_000_000): number | null => {
  const n = typeof v === 'string' ? Number(v.replace(/[^\d.-]/g, '')) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) && n >= 0 && n < max ? round2(n) : null;
};
const text = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, max) : null;
};

/**
 * What the AI answered, checked: only the asked fields, only the right types (a date as YYYY-MM-DD, money as a number),
 * and no item without a description. Anything else is dropped.
 */
export function quoteSheetFromAi(raw: unknown, asked: (QuoteField | 'items')[]): Partial<Omit<QuoteRead, 'origin'>> {
  let o: Record<string, unknown> = {};
  if (typeof raw === 'string') {
    const m = /\{[\s\S]*\}/.exec(raw);
    try {
      o = m ? (JSON.parse(m[0]) as Record<string, unknown>) : {};
    } catch {
      o = {};
    }
  } else if (raw && typeof raw === 'object') o = raw as Record<string, unknown>;
  const out: Partial<Omit<QuoteRead, 'origin'>> = {};
  for (const f of asked) {
    if (f === 'items') {
      const list = Array.isArray(o.items) ? o.items : [];
      const items = list
        .slice(0, QUOTE_SHEET_RULE.maxItems)
        .map((x) => (x && typeof x === 'object' ? (x as Record<string, unknown>) : {}))
        .map((x) => ({ description: text(x.description, 200) ?? '', qty: num(x.qty, 1_000_000), unit: text(x.unit, 20), unitPrice: num(x.unitPrice), amount: num(x.amount) }))
        .filter((x) => x.description);
      if (items.length) out.items = items;
    } else if (f === 'date' || f === 'validUntil') {
      const v = text(o[f], 10);
      if (v && DATE.test(v)) out[f] = v;
    } else if (f === 'supplier' || f === 'quoteNo') {
      const v = text(o[f], f === 'supplier' ? 100 : 40);
      if (v) out[f] = v;
    } else {
      const v = num(o[f]);
      if (v !== null) out[f] = v;
    }
  }
  return out;
}

/** The instruction for the AI: the asked fields only, JSON only, nothing that is not printed. */
export function quoteSheetAiPrompt(asked: (QuoteField | 'items')[]): string {
  const shape: Record<QuoteField | 'items', string> = {
    supplier: '"supplier": the company that issued the quotation (the letterhead, not the customer it is addressed to)',
    quoteNo: '"quoteNo": the quotation number',
    date: '"date": the quotation date as YYYY-MM-DD',
    validUntil: '"validUntil": the last valid date as YYYY-MM-DD (work it out from "valid for N days" and the date)',
    subtotal: '"subtotal": the total before tax, a number',
    sst: '"sst": the SST or tax amount, a number (0 if the quotation says no SST)',
    total: '"total": the grand total, a number',
    items: '"items": a list of {"description","qty","unit","unitPrice","amount"} for each priced line',
  };
  return [
    'You read one supplier quotation for a Malaysian company. Answer with one JSON object only, no other words.',
    'Use only what is printed on the quotation. Use null for anything not printed. Money is a plain number in ringgit without RM or commas.',
    'Fields:',
    ...asked.map((f) => `- ${shape[f]}`),
  ].join('\n');
}

export type QuoteSheetCheck = 'items_vs_total' | 'expired' | 'no_total' | 'no_supplier';

/** Plain checks on one quotation: the items and SST add up to the total, still valid on `today`, the key fields there. */
export function quoteSheetChecks(q: QuoteRead, today: string): QuoteSheetCheck[] {
  const out: QuoteSheetCheck[] = [];
  if (q.total === null) out.push('no_total');
  if (!q.supplier) out.push('no_supplier');
  if (q.validUntil && q.validUntil < today) out.push('expired');
  if (q.total !== null && q.items.length) {
    const items = q.items.reduce((s, i) => s + (i.amount ?? 0), 0);
    if (Math.abs(round2(items + (q.sst ?? 0)) - q.total) > QUOTE_SHEET_RULE.totalTolerance) out.push('items_vs_total');
  }
  return out;
}

export const QUOTE_CHECK_WORDS: Record<QuoteSheetCheck, string> = {
  items_vs_total: 'The item lines and SST do not add up to the total',
  expired: 'Past its validity date',
  no_total: 'No total found',
  no_supplier: 'No supplier found',
};

const rmText = (n: number | null) => (n === null ? '' : n.toFixed(2));

/** The two sheets of the Excel file: one line per quotation, then every item line with its quotation. */
export function quoteSheetTables(rows: { file: string; read: QuoteRead }[], today: string): ExportSheet[] {
  const summary: ExportSheet = {
    name: 'Quotations',
    header: ['No.', 'File', 'Supplier', 'Quotation no.', 'Date', 'Valid until', 'Items', 'Sub-total (RM)', 'SST (RM)', 'Total (RM)', 'Checks', 'AI filled'],
    rows: rows.map(({ file, read: q }, i) => [
      String(i + 1),
      file,
      q.supplier ?? '',
      q.quoteNo ?? '',
      q.date ?? '',
      q.validUntil ?? '',
      String(q.items.length),
      rmText(q.subtotal),
      rmText(q.sst),
      rmText(q.total),
      quoteSheetChecks(q, today).map((c) => QUOTE_CHECK_WORDS[c]).join('; '),
      (Object.entries(q.origin) as [string, QuoteOrigin][]).filter(([, o]) => o === 'ai').map(([f]) => f).join(', '),
    ]),
  };
  const items: ExportSheet = {
    name: 'Items',
    header: ['Quotation', 'Supplier', 'Quotation no.', 'Description', 'Qty', 'Unit', 'Unit price (RM)', 'Amount (RM)'],
    rows: rows.flatMap(({ read: q }, i) =>
      q.items.map((it) => [String(i + 1), q.supplier ?? '', q.quoteNo ?? '', it.description, it.qty === null ? '' : String(it.qty), it.unit ?? '', rmText(it.unitPrice), rmText(it.amount)]),
    ),
  };
  return [summary, items];
}
