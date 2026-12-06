/**
 * B28 voice entry. The guard says "Grab, unit A-12-3" or "Foodpanda blok B tingkat 3 unit 1" in Malay or English;
 * the device's own speech-to-text gives the words, and this fills the form. Nothing is saved by speaking: the guard
 * checks the form and presses the button as before. Words it cannot place are left for the guard to type.
 */
import { normalizePlate } from './identity';

export type SpokenPurpose = 'food' | 'ride' | 'parcel' | 'guest' | 'contractor';

export interface SpokenEntry {
  purpose: SpokenPurpose | null;
  company: string | null;
  unitLabel: string | null;
  plate: string | null;
  peopleCount: number | null;
  /** Fields the guard must check or type: those not heard. */
  missing: ('purpose' | 'unitLabel')[];
}

const COMPANIES: [RegExp, string, SpokenPurpose][] = [
  [/\bgrab\s*food\b/, 'GrabFood', 'food'],
  [/\bfood\s*panda\b/, 'foodpanda', 'food'],
  [/\bshopee\s*food\b/, 'ShopeeFood', 'food'],
  [/\b(grab|grab\s*car)\b/, 'Grab', 'ride'],
  [/\b(in\s*drive|indriver?)\b/, 'inDrive', 'ride'],
  [/\bmaxim\b/, 'Maxim', 'ride'],
  [/\bshopee\b/, 'Shopee', 'parcel'],
  [/\blazada\b/, 'Lazada', 'parcel'],
  [/\bpos\s*laju\b/, 'Pos Laju', 'parcel'],
  [/\b(j\s*&\s*t|j\s*and\s*t|jnt)\b/, 'J&T', 'parcel'],
  [/\bdhl\b/, 'DHL', 'parcel'],
  [/\bgdex\b/, 'GDEX', 'parcel'],
  [/\bninja\s*van\b/, 'Ninja Van', 'parcel'],
  [/\bcity\s*link\b/, 'City-Link', 'parcel'],
  [/\blala\s*move\b/, 'Lalamove', 'parcel'],
  [/\bflash\b/, 'Flash Express', 'parcel'],
];
const WORDS: [RegExp, SpokenPurpose][] = [
  [/\b(makanan|food|delivery makanan)\b/, 'food'],
  [/\b(parcel|parsel|bungkusan|barang|delivery|penghantaran|kurier|courier)\b/, 'parcel'],
  [/\b(tetamu|pelawat|guest|visitor|kawan|saudara|family)\b/, 'guest'],
  [/\b(kontraktor|contractor|tukang|plumber|renovation|ubah\s*suai|aircond|technician|juruteknik)\b/, 'contractor'],
  [/\b(teksi|taxi|e-?hailing)\b/, 'ride'],
];
const NUMBERS: Record<string, number> = { satu: 1, one: 1, dua: 2, two: 2, tiga: 3, three: 3, empat: 4, four: 4, lima: 5, five: 5, enam: 6, six: 6, tujuh: 7, seven: 7, lapan: 8, eight: 8, sembilan: 9, nine: 9, sepuluh: 10, ten: 10 };

function num(s: string): string {
  return /^\d+$/.test(s) ? s : String(NUMBERS[s] ?? s);
}

/** Reads the words the device heard into the entry form. */
export function parseSpokenEntry(heard: string): SpokenEntry {
  let t = ` ${heard.toLowerCase().normalize('NFKC').replace(/[,;!?]/g, ' ').replace(/\s+/g, ' ')} `;
  for (const [w, n] of Object.entries(NUMBERS)) t = t.replace(new RegExp(`\\b${w}\\b`, 'g'), String(n));
  let company: string | null = null;
  let purpose: SpokenPurpose | null = null;
  for (const [re, name, p] of COMPANIES)
    if (re.test(t)) {
      company = name;
      purpose = p;
      break;
    }
  if (!purpose) for (const [re, p] of WORDS) if (re.test(t)) { purpose = p; break; }

  // Plate first, said after "kereta", "car", "plate" or "nombor plat", so its letters are not read as a block.
  let plate: string | null = null;
  const pm = /\b(?:kereta|car|plate|plat|nombor plat|no plat|motor|motosikal)\s+([a-z]{1,3}\s?\d{1,4}\s?[a-z]?)\b/.exec(t);
  if (pm) {
    plate = normalizePlate(pm[1]);
    t = t.replace(pm[0], ' ');
  }

  let unitLabel: string | null = null;
  const long = /\b(?:blok|block)\s+([a-z])\s+(?:tingkat|level|floor|aras)\s+(\d{1,2})\s+(?:unit|rumah|no|nombor)\s+(\d{1,3})\b/.exec(t);
  const short = /\b(?:unit|rumah|blok|block|untuk|for|ke|to)?\s*([a-z])\s*[- ]?\s*(\d{1,2})\s*[- ]\s*(\d{1,3})\b/.exec(t);
  const landed = /\b(?:no|nombor|number|rumah)\s+(\d{1,4}[a-z]?)\s*,?\s*(?:jalan|jln)\s+([a-z0-9/ ]{2,30}?)(?=\s(?:untuk|for|kereta|car|\d+ orang|\d+ people)|\s*$)/.exec(t);
  if (long) unitLabel = `${long[1].toUpperCase()}-${long[2]}-${long[3]}`;
  else if (short) unitLabel = `${short[1].toUpperCase()}-${num(short[2])}-${num(short[3])}`;
  else if (landed) unitLabel = `${landed[1].toUpperCase()} Jalan ${landed[2].trim().replace(/\b\w/g, (c) => c.toUpperCase())}`;

  const pc = /\b(\d{1,2})\s*(?:orang|people|persons|pax)\b/.exec(t);
  const peopleCount = pc ? Number(pc[1]) : null;
  const missing: SpokenEntry['missing'] = [];
  if (!purpose) missing.push('purpose');
  if (!unitLabel) missing.push('unitLabel');
  return { purpose, company, unitLabel, plate, peopleCount, missing };
}
