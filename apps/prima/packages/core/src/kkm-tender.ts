/**
 * KKM guarding tenders (Fauzan, 2 Dec 2026: uploaded the KKM "Garis Panduan Pematuhan Dokumen Tender ... Kawalan
 * Keselamatan" Edisi 2, 30 Sep 2025, with "Kkm ruling"; decision card "All four"). Rule KKM-TENDER holds the values.
 *
 * 1. The KKM checklist: TCC (fails at opening), Jadual 2 technical papers (Wajib or Am), Jadual 3 financial papers
 *    (all Wajib).
 * 2. A score estimate against Jadual 4 (technical) and Jadual 6 (financial), each with a 70% pass mark, showing where
 *    marks are lost.
 * 3. The HIJ (Harga Indikatif Jabatan) per Jadual 1 on PGM 2024, so the company sees where its own price sits. Prima
 *    never sets the price: each company prices its own.
 * 4. Warnings: papers carrying the company name (KDN, CSG, PIKM, TCC, firearm licence) belong in the financial
 *    envelope, and KKM contracts we hold are re-tendered 8 months before they end.
 *
 * Rules, not AI. Each tender document decides; this is the ministry's own guide for its departments.
 */
import { RULES } from './rules';
import type { Contract, IsoDate, TenderBidFile, TenderCheckItem } from './types';

const R = () => RULES.kkmTender.value;

/** The buyer is the Ministry of Health or one of the places the guide covers (section 2.1). */
export function isKkmBuyer(buyer: string | null | undefined): boolean {
  const b = (buyer ?? '').toLowerCase();
  if (!b.trim()) return false;
  return /\bkkm\b|\bjkn\b|\bpkd\b|kementerian kesihatan|jabatan kesihatan|ministry of health|pejabat kesihatan|klinik kesihatan|hospital|institut kanser|institut kesihatan|pusat darah|institut perubatan|kolej kejururawatan|health department|health office|health clinic/.test(
    b,
  );
}

const G = 'KKM guide 2025';

/** The checklist added to a KKM tender. `kkm_` ids keep it apart from the drafted items. */
export const KKM_CHECKLIST: TenderCheckItem[] = (
  [
    [
      'tcc',
      'Sijil Pematuhan Cukai (TCC) in force (fails at opening)',
      'Missing, "Tidak Patuh", expired or false TCC fails the bid at opening; it is not evaluated further. Put it in the financial envelope (it carries the company name).',
      `${G} para 4.1-4.2`,
      true,
    ],
    [
      't1',
      'Office confirmation and PBT licence (Am)',
      'Pengesahan pejabat operasi and the local authority licence. Am: still passes the opening committee if missing, but marks are lost.',
      `${G} Jadual 2 item 1`,
      true,
    ],
    [
      't2',
      'Office facilities: vehicles, computer or laptop, phone and fax (Am)',
      'Scored: vehicles up to 5, computer 3, phone and fax 2.',
      `${G} Jadual 2 item 2`,
      true,
    ],
    ['t3', 'Number of staff (Am)', 'Scored: 4 or more staff gets the full 5 marks.', `${G} Jadual 2 item 3`, true],
    [
      't4',
      'Area of operation, head office or branch location (Wajib)',
      'Wajib: missing or incomplete fails at opening. Head office in the same state scores 15, a neighbouring state 8, elsewhere 5.',
      `${G} Jadual 2 item 4`,
      true,
    ],
    [
      't5',
      'Guard security vetting papers (Wajib)',
      'Wajib. Vetting 6 months old or less scores 10, older 5.',
      `${G} Jadual 2 item 5`,
      true,
    ],
    ['t6', 'Insurance cover for workers (Wajib)', 'Wajib. Scores 5.', `${G} Jadual 2 item 6`, true],
    [
      't7',
      'KWSP form (latest month), PERKESO registration letter, Borang 8A and latest receipt (Wajib)',
      'Wajib. KWSP 5 and PERKESO 5.',
      `${G} Jadual 2 item 7`,
      true,
    ],
    [
      't8',
      'Security equipment (Wajib)',
      'Wajib. Uniform: 2 complete sets per guard 10, 1 set 5. Equipment 10: GTS 3, cone, walkie talkie, raincoat, table and chair, clamping, punch card or key clock, other 1 each.',
      `${G} Jadual 2 item 8`,
      true,
    ],
    [
      't9',
      'Valid firearm certificate or book, if the work is armed (Wajib)',
      'Wajib when relevant. Scores 10. It carries the company name: put it in the financial envelope.',
      `${G} Jadual 2 item 9`,
      true,
    ],
    ['t10', 'Cash in Transit permit, if relevant (Am)', 'Scores 5.', `${G} Jadual 2 item 10`, true],
    [
      'f1',
      'Average bank balance, last 3 months (Wajib)',
      'Over 3% of the HIJ scores 30, 1% to 3% scores 20, under 1% scores 10.',
      `${G} Jadual 3 item 1`,
      true,
    ],
    [
      'f2',
      'Assets and liabilities from the balance sheet (Wajib)',
      'Liquidity ratio and current ratio, each 1.00 or more scores 10, else 5.',
      `${G} Jadual 3 item 2`,
      true,
    ],
    [
      'f3',
      'Credit facility: overdraft or bank loan (Wajib)',
      'Has one, or not needed (bank balance scored 30 or 20): 15. None: 0.',
      `${G} Jadual 3 item 3`,
      true,
    ],
    [
      'f4',
      'Government and private experience with Surat Setuju Terima (Wajib)',
      'Contracts signed in the last 5 years: 5 or more 19, 2 to 4 10, 1 5.',
      `${G} Jadual 3 item 4`,
      true,
    ],
    [
      'f5',
      'KDN letter approving the states or areas, and the KDN licence in force (Wajib)',
      'Scores 5. It carries the company name: financial envelope.',
      `${G} Jadual 3 item 5`,
      true,
    ],
    ['f6', 'CSG attendance certificate (Wajib)', 'Scores 5. Financial envelope.', `${G} Jadual 3 item 6`, true],
    ['f7', 'PIKM membership certificate (Wajib)', 'Scores 5. Financial envelope.', `${G} Jadual 3 item 7`, true],
    [
      'name',
      'Company name covered on every technical paper',
      'Papers carrying the company name must be covered in the technical envelope (Jadual 4 note).',
      `${G} Jadual 4 note`,
      false,
    ],
  ] as [string, string, string, string, boolean][]
).map(([key, label, detail, ref, needsDocument]) => ({ id: `kkm_${key}`, label, detail, ref, source: 'doa' as const, needsDocument }));

export const KKM_WAJIB_IDS = [
  'kkm_tcc',
  'kkm_t4',
  'kkm_t5',
  'kkm_t6',
  'kkm_t7',
  'kkm_t8',
  'kkm_t9',
  'kkm_f1',
  'kkm_f2',
  'kkm_f3',
  'kkm_f4',
  'kkm_f5',
  'kkm_f6',
  'kkm_f7',
];

/** Equipment items of Jadual 4 item 5 and their marks. */
export const KKM_EQUIPMENT: { key: string; label: string; marks: number }[] = [
  { key: 'gts', label: 'Watchman clock or guard tour system (GTS)', marks: 3 },
  { key: 'cone', label: 'Cone', marks: 1 },
  { key: 'walkie', label: 'Walkie talkie', marks: 1 },
  { key: 'raincoat', label: 'Raincoat', marks: 1 },
  { key: 'table', label: 'Table and chair', marks: 1 },
  { key: 'clamping', label: 'Clamping', marks: 1 },
  { key: 'punch', label: 'Punch card or key clock', marks: 1 },
  { key: 'other', label: 'Other equipment', marks: 1 },
];

/** What the company has, as the scorer reads it. Unknown counts as none, so the estimate never flatters. */
export interface KkmAnswers {
  tcc?: boolean;
  /** The bid meets the specification (Jadual 4 item 1, yes or no). */
  specOk?: boolean;
  hq?: 'same' | 'neighbour' | 'other' | null;
  insurance?: boolean;
  kwsp?: boolean;
  perkeso?: boolean;
  /** Complete uniform sets per guard: 0, 1 or 2. */
  uniformSets?: number;
  equipment?: string[];
  vehicles?: number;
  computer?: boolean;
  phoneFax?: boolean;
  staff?: number;
  /** Age in months of the guards' vetting papers; null when there are none. */
  vettingMonths?: number | null;
  firearm?: boolean;
  cit?: boolean;
  /** Our price falls in the buyer's variance (Jadual 6 item 1). */
  priceInRange?: boolean;
  /** Average bank balance over the last 3 months, RM. */
  bankAvg?: number | null;
  liquidityRatio?: number | null;
  currentRatio?: number | null;
  credit?: boolean;
  /** Contracts signed in the last 5 years. */
  experience5y?: number;
  kdn?: boolean;
  csg?: boolean;
  pikm?: boolean;
}

export interface KkmScoreLine {
  key: string;
  label: string;
  got: number;
  max: number;
  /** How to get the marks missed, when any are. */
  note: string;
}
export interface KkmScorePart {
  score: number;
  max: number;
  pass: boolean;
  lines: KkmScoreLine[];
}
export interface KkmScore {
  tccFails: boolean;
  technical: KkmScorePart;
  financial: KkmScorePart;
  /** Bank balance as a percentage of the HIJ the scorer used, when both are known. */
  bankPct: number | null;
  hijTotal: number | null;
}

const part = (lines: KkmScoreLine[]): KkmScorePart => {
  const score = Math.round(lines.reduce((s, l) => s + l.got, 0) * 100) / 100;
  const max = lines.reduce((s, l) => s + l.max, 0);
  return { score, max, pass: score >= (max * R().passPct) / 100, lines };
};
const line = (key: string, label: string, got: number, max: number, note: string): KkmScoreLine => ({
  key,
  label,
  got,
  max,
  note: got < max ? note : '',
});

/**
 * Score estimate per Jadual 4 and Jadual 6. `hijTotal` is the HIJ for the whole contract (all guards, all months):
 * the guide compares the bank balance with "HIJ" without saying monthly or whole, so Prima reads it as the whole
 * contract, the stricter reading (rule KKM-TENDER; the tender document decides).
 */
export function kkmScore(a: KkmAnswers, hijTotal: number | null = null): KkmScore {
  const eq = new Set(a.equipment ?? []);
  const eqGot = KKM_EQUIPMENT.reduce((s, e) => s + (eq.has(e.key) ? e.marks : 0), 0);
  const missingEq = KKM_EQUIPMENT.filter((e) => !eq.has(e.key)).map((e) => e.label.toLowerCase());
  const uni = Math.max(0, Math.min(2, Math.floor(a.uniformSets ?? 0)));
  const veh = a.vehicles ?? 0;
  const staff = a.staff ?? 0;
  const vm = a.vettingMonths;
  const technical = part([
    line('spec', 'Specification met', a.specOk ? 10 : 0, 10, 'Meet every item of the specification (yes or no).'),
    line(
      'hq',
      'Head office or branch location',
      a.hq === 'same' ? 15 : a.hq === 'neighbour' ? 8 : a.hq === 'other' ? 5 : 0,
      15,
      a.hq
        ? 'An office or branch in the same state as the buyer scores 15.'
        : 'Wajib: show the head office or branch location (same state scores 15).',
    ),
    line('insurance', "Workers' insurance", a.insurance ? 5 : 0, 5, 'Wajib: attach the insurance cover.'),
    line('kwsp', 'KWSP form, latest month', a.kwsp ? 5 : 0, 5, 'Wajib: attach the latest KWSP form.'),
    line(
      'perkeso',
      'PERKESO letter, Borang 8A and receipt',
      a.perkeso ? 5 : 0,
      5,
      'Wajib: attach the PERKESO letter, Borang 8A and latest receipt.',
    ),
    line('uniform', 'Uniform sets per guard', uni === 2 ? 10 : uni === 1 ? 5 : 0, 10, 'Two complete sets per guard scores 10.'),
    line('equipment', 'Security equipment', eqGot, 10, `Missing: ${missingEq.join(', ')}.`),
    line('vehicles', 'Vehicles', veh >= 2 ? 5 : veh === 1 ? 2 : 0, 5, 'Two or more vehicles score 5.'),
    line('computer', 'Computer or laptop', a.computer ? 3 : 0, 3, 'Show a computer or laptop.'),
    line('phone', 'Phone and fax', a.phoneFax ? 2 : 0, 2, 'Show a phone and fax.'),
    line('staff', 'Number of staff', staff >= 4 ? 5 : staff >= 1 ? 2 : 0, 5, 'Four or more staff score 5.'),
    line(
      'vetting',
      'Guard vetting papers',
      vm == null ? 0 : vm <= 6 ? 10 : 5,
      10,
      vm == null ? "Wajib: attach the guards' vetting papers." : 'Vetting papers 6 months old or less score 10.',
    ),
    line(
      'firearm',
      'Firearm certificate or book',
      a.firearm ? 10 : 0,
      10,
      'A valid firearm certificate or book scores 10 (financial envelope; Wajib when the work is armed).',
    ),
    line('cit', 'Cash in Transit permit', a.cit ? 5 : 0, 5, 'A CIT permit scores 5.'),
  ]);
  const bankPct = a.bankAvg != null && hijTotal && hijTotal > 0 ? Math.round((a.bankAvg / hijTotal) * 10000) / 100 : null;
  const bank = bankPct == null ? 0 : bankPct > 3 ? 30 : bankPct >= 1 ? 20 : 10;
  const ratio = (v: number | null | undefined) => (v == null ? 0 : v >= 1 ? 10 : 5);
  const exp = a.experience5y ?? 0;
  const financial = part([
    line('price', 'Price within the variance', a.priceInRange ? 1 : 0, 1, "Price within the buyer's variance scores 1."),
    line(
      'bank',
      'Average bank balance, 3 months',
      bank,
      30,
      bankPct == null
        ? 'Wajib: attach 3 months of bank statements (over 3% of the HIJ scores 30).'
        : `Over 3% of the HIJ scores 30 (now ${bankPct}%).`,
    ),
    line(
      'liquidity',
      'Liquidity ratio',
      ratio(a.liquidityRatio),
      10,
      a.liquidityRatio == null ? 'Wajib: attach the balance sheet.' : '1.00 or more scores 10.',
    ),
    line(
      'current',
      'Current ratio',
      ratio(a.currentRatio),
      10,
      a.currentRatio == null ? 'Wajib: attach the balance sheet.' : '1.00 or more scores 10.',
    ),
    line(
      'credit',
      'Credit facility',
      a.credit || bank >= 20 ? 15 : 0,
      15,
      'Wajib: an overdraft or bank loan letter, or a bank balance of 1% of the HIJ or more.',
    ),
    line(
      'experience',
      'Contracts in the last 5 years',
      exp >= 5 ? 19 : exp >= 2 ? 10 : exp === 1 ? 5 : 0,
      19,
      'Five or more contracts with Surat Setuju Terima score 19.',
    ),
    line('kdn', 'KDN letter and licence', a.kdn ? 5 : 0, 5, 'Wajib: KDN letter for the states and the licence in force.'),
    line('csg', 'CSG certificate', a.csg ? 5 : 0, 5, 'Wajib: CSG attendance certificate.'),
    line('pikm', 'PIKM membership', a.pikm ? 5 : 0, 5, 'Wajib: PIKM membership certificate.'),
  ]);
  return { tccFails: !a.tcc, technical, financial, bankPct, hijTotal };
}

export interface KkmHij {
  wage: number;
  hourly: number;
  /** Jadual 1 lines, RM a month. */
  lines: { label: string; amount: number }[];
  /** c: net wage a month. */
  netWage: number;
  /** a: net wage an hour, c / 30.5 / 12. */
  wageHour: number;
  /** d: company overheads a month. */
  overheads: number;
  /** e = c + d, a month for one guard. */
  monthly: number;
  /** b: 10% of e, an hour. */
  marginHour: number;
  /** a + b, an hour for one guard. */
  hourlyHij: number;
  guards: number;
  months: number;
  /** e x guards x months, before service tax. */
  total: number;
  /** total with the 8% service tax the contract value includes. */
  totalWithTax: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** The HIJ per Jadual 1 (PGM 2024). The wage follows the minimum wage order in force (rule KKM-TENDER). */
export function kkmHij(o: { guards?: number; months?: number; wage?: number } = {}): KkmHij {
  const v = R();
  const wage = o.wage ?? v.wageMonth;
  const hr = r2(wage / v.workDays / v.normalHours);
  const ot = r2(1.5 * hr);
  const lines = [
    { label: 'Normal working days', amount: wage },
    { label: `Overtime (${v.workDays} days x ${v.otHours} h x 1.5)`, amount: r2(v.workDays * v.otHours * ot) },
    { label: `Rest days, normal (${v.restDays} days)`, amount: r2(hr * v.normalHours * v.restDays) },
    { label: `Rest days, overtime (${v.restDays} days)`, amount: r2(ot * v.otHours * v.restDays) },
    { label: `Public holiday, normal (${v.publicHolidays} day, x2)`, amount: r2(2 * hr * v.normalHours * v.publicHolidays) },
    { label: `Public holiday, overtime (${v.publicHolidays} day, x3)`, amount: r2(3 * hr * v.otHours * v.publicHolidays) },
  ];
  const netWage = r2(lines.reduce((s, l) => s + l.amount, 0));
  const oh = v.overheads;
  const overheads = r2(oh.kwsp + oh.perkeso + oh.sip + oh.peralatan + oh.pentadbiran);
  const monthly = r2(netWage + overheads);
  const perHour = v.monthDays * v.shiftHours;
  const wageHour = r2(netWage / perHour);
  const marginHour = r2(((v.marginPct / 100) * monthly) / perHour);
  const guards = Math.max(0, Math.floor(o.guards ?? 0));
  const months = Math.max(0, Math.floor(o.months ?? v.contractMonths));
  const total = r2(monthly * guards * months);
  return {
    wage,
    hourly: hr,
    lines,
    netWage,
    wageHour,
    overheads,
    monthly,
    marginHour,
    hourlyHij: r2(wageHour + marginHour),
    guards,
    months,
    total,
    totalWithTax: r2(total * (1 + v.serviceTaxPct / 100)),
  };
}

/**
 * Where the company's own price sits against the HIJ: RM per guard per month. `variancePct` is the band the tender
 * document gives (the guide scores "within variance" without fixing it); when it is not given, Prima shows the gap only.
 */
export function kkmPriceCheck(
  ourMonthly: number,
  hij: KkmHij,
  variancePct: number | null = null,
): { diffPct: number; inRange: boolean | null; text: string } {
  const diffPct = hij.monthly > 0 ? r2(((ourMonthly - hij.monthly) / hij.monthly) * 100) : 0;
  const inRange = variancePct == null ? null : Math.abs(diffPct) <= variancePct;
  const side = diffPct === 0 ? 'the same as' : `${Math.abs(diffPct)}% ${diffPct > 0 ? 'above' : 'below'}`;
  const text = `RM${ourMonthly.toFixed(2)} a guard a month is ${side} the HIJ of RM${hij.monthly.toFixed(2)}${inRange == null ? '. Enter the variance the tender gives to see if it scores.' : inRange ? `, within the ${variancePct}% variance.` : `, outside the ${variancePct}% variance (0 of 1 mark).`}`;
  return { diffPct, inRange, text };
}

const NAMED_PAPER =
  /\b(kdn|lesen\s+(kdn|agensi|kementerian\s+dalam\s+negeri)|csg|certified\s+security|pikm|tcc|pematuhan\s+cukai|tax\s+compliance|senjata|firearm|arms?\s+licen[cs]e)\b/i;

/**
 * Technical-envelope files named like a paper that carries the company name (KDN, CSG, PIKM, TCC, firearm licence).
 * The guide judges these in the financial evaluation, where the company name is checked.
 */
export function kkmEnvelopeWarnings(files: Pick<TenderBidFile, 'part' | 'required'>[]): string[] {
  return files
    .filter((f) => f.part === 'TEKNIKAL' && NAMED_PAPER.test(f.required.replace(/[_.-]+/g, ' ')))
    .map(
      (f) =>
        `"${f.required}" is in the technical envelope, but the KKM guide judges KDN, CSG, PIKM, TCC and firearm papers in the financial evaluation (they carry the company name). Move it to the financial envelope unless the tender says otherwise.`,
    );
}

/**
 * KKM contracts ending within the retender window (8 months): the buyer advertises the new tender about then and
 * needs its papers 3 months before the end, so the company watches for it.
 */
export function kkmRetender(
  contracts: Pick<Contract, 'id' | 'ref' | 'clientName' | 'state' | 'endOn' | 'endedOn'>[],
  today: IsoDate,
): { id: string; ref: string; clientName: string; endOn: IsoDate; monthsLeft: number }[] {
  const v = R();
  const out: { id: string; ref: string; clientName: string; endOn: IsoDate; monthsLeft: number }[] = [];
  for (const c of contracts) {
    if (c.state === 'terminated' || c.endedOn || !isKkmBuyer(c.clientName)) continue;
    const days = Math.round((Date.parse(c.endOn) - Date.parse(today)) / 86_400_000);
    if (days < 0) continue;
    const monthsLeft = Math.floor((days / 30.44) * 10) / 10;
    if (monthsLeft <= v.retenderMonths) out.push({ id: c.id, ref: c.ref, clientName: c.clientName, endOn: c.endOn, monthsLeft });
  }
  return out.sort((a, b) => a.endOn.localeCompare(b.endOn));
}

/** Adds the KKM items a checklist lacks when the buyer is KKM; any other list comes back unchanged. */
export function withKkmChecklist(buyer: string | null | undefined, list: TenderCheckItem[]): TenderCheckItem[] {
  if (!isKkmBuyer(buyer)) return list;
  const have = new Set(list.map((c) => c.id));
  return [...list, ...KKM_CHECKLIST.filter((c) => !have.has(c.id)).map((c) => ({ ...c }))];
}
