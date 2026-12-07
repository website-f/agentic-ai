/**
 * Maybank M2U Biz bulk payment upload (Fauzan, 29 Nov 2026: he sent the bank's "Bulk Payment – Maker & Checker" user
 * guide, 01 Sep 2021, and said "Yes proceed" to building from its layout).
 *
 * From the guide's File Upload template (page 15): an employer block on rows 2 to 6 (Employer Info, Crediting Date as
 * dd/MM/yyyy, Payment Reference, Payment Description, Bulk Payment Type), then the detail heading on row 8 and one row
 * per payee: Beneficiary Name, Beneficiary Bank, Beneficiary Account No, ID Type, ID Number, Payment Amount, Payment
 * Reference, Payment Description. The template is saved as .csv (comma delimited) before upload. From the M2U Biz FAQ:
 * no special characters, ID Type and ID Number are compulsory for a Maybank account, at most RM250,000 a bulk
 * submission, crediting date at most 30 days ahead; upload by 3.30pm for a same-day credit.
 *
 * TO CHECK against the template downloaded from M2U Biz (the guide does not list the dropdown values):
 * the Bulk Payment Type word, the bank names and the ID Type words. They are in MAYBANK_TO_CHECK and the note says so.
 * Finance checks the file in M2U Biz (maker) and a second person approves (checker); Prima never uploads.
 */

export const MAYBANK_DETAIL_HEADINGS = [
  'Beneficiary Name',
  'Beneficiary Bank',
  'Beneficiary Account No',
  'ID Type',
  'ID Number',
  'Payment Amount',
  'Payment Reference',
  'Payment Description',
] as const;

/** Values the guide shows only as dropdowns. Confirm each against the downloaded template before the first upload. */
export const MAYBANK_TO_CHECK = {
  bulkPaymentType: 'Payroll',
  idTypeIc: 'NRIC',
  idTypePassport: 'Passport',
} as const;

export const MAYBANK_LIMITS = { perSubmission: 250_000, daysAhead: 30, nameMax: 40, textMax: 20 } as const;

/** Bank names as the M2U Biz bank dropdown spells them (the guide shows "MALAYAN BANKING BERHAD", "BANK ISLAM BERHAD"). */
const BANKS: [RegExp, string][] = [
  [/maybank|malayan banking/i, 'MALAYAN BANKING BERHAD'],
  [/affin/i, 'AFFIN BANK BERHAD'],
  [/agro/i, 'AGROBANK'],
  [/rajhi/i, 'AL RAJHI BANKING & INVESTMENT CORPORATION (MALAYSIA) BERHAD'],
  [/alliance/i, 'ALLIANCE BANK MALAYSIA BERHAD'],
  [/ambank|\bamb\b/i, 'AMBANK (M) BERHAD'],
  [/bank\s*islam/i, 'BANK ISLAM BERHAD'],
  [/rakyat|kerjasama/i, 'BANK KERJASAMA RAKYAT MALAYSIA BERHAD'],
  [/muamalat/i, 'BANK MUAMALAT MALAYSIA BERHAD'],
  [/simpanan|\bbsn\b/i, 'BANK SIMPANAN NASIONAL'],
  [/cimb/i, 'CIMB BANK BERHAD'],
  [/hong\s*leong/i, 'HONG LEONG BANK BERHAD'],
  [/hsbc/i, 'HSBC BANK MALAYSIA BERHAD'],
  [/kuwait/i, 'KUWAIT FINANCE HOUSE (MALAYSIA) BERHAD'],
  [/mbsb/i, 'MBSB BANK BERHAD'],
  [/ocbc/i, 'OCBC BANK (MALAYSIA) BERHAD'],
  [/public\s*bank/i, 'PUBLIC BANK BERHAD'],
  [/rhb/i, 'RHB BANK BERHAD'],
  [/standard chartered/i, 'STANDARD CHARTERED BANK MALAYSIA BERHAD'],
  [/\buob\b|united overseas/i, 'UNITED OVERSEAS BANK (MALAYSIA) BHD'],
];

export function maybankBankName(bankName: string): string | null {
  return BANKS.find(([re]) => re.test(bankName))?.[1] ?? null;
}

/** Letters, digits and spaces only: the FAQ lists * ! @ # $ ( - as refused, so Prima writes none. */
const clean = (s: string, max: number) =>
  s
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();

export interface MaybankInput {
  bankName: string;
  account: string;
  name: string;
  /** 'ic' for a Malaysian IC, 'passport' for a foreign worker. */
  idKind: 'ic' | 'passport';
  idNumber: string;
  amount: number;
  reference: string;
  description: string;
}

/** One payee's 8 cells, or the reason the bank would refuse it. */
export function maybankRow(x: MaybankInput): string[] {
  const bank = maybankBankName(x.bankName);
  if (!bank) throw new Error(`M2U Biz has no bank for "${x.bankName}".`);
  const account = x.account.replace(/[\s-]/g, '');
  if (!/^\d{5,17}$/.test(account)) throw new Error('The account must be 5 to 17 digits.');
  if (bank === 'MALAYAN BANKING BERHAD' && !/^\d{12}$/.test(account)) throw new Error('A Maybank account must be 12 digits.');
  if (!Number.isFinite(x.amount) || x.amount <= 0) throw new Error('The amount must be above zero.');
  const id = x.idNumber.replace(/[\s-]/g, '').toUpperCase();
  if (x.idKind === 'ic' ? !/^\d{12}$/.test(id) : !/^[A-Z0-9]{5,20}$/.test(id))
    throw new Error(x.idKind === 'ic' ? 'The IC must be 12 digits.' : 'The passport number is not valid.');
  const name = clean(x.name, MAYBANK_LIMITS.nameMax);
  if (!name) throw new Error('No name.');
  const ref = clean(x.reference, MAYBANK_LIMITS.textMax);
  if (!ref) throw new Error('No payment reference.');
  return [
    name,
    bank,
    account,
    x.idKind === 'ic' ? MAYBANK_TO_CHECK.idTypeIc : MAYBANK_TO_CHECK.idTypePassport,
    id,
    (Math.round(x.amount * 100) / 100).toFixed(2),
    ref,
    clean(x.description, MAYBANK_LIMITS.textMax),
  ];
}

/** dd/MM/yyyy from an ISO date. */
export function maybankDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

export interface MaybankFileInput {
  employer: string;
  creditOn: string;
  today: string;
  reference: string;
  description: string;
  rows: string[][];
}

/**
 * The whole CSV in the template's layout, numbers as plain digits (the bank reads the file as text). Finance should not
 * open and re-save it in Excel, which turns long account numbers into 1.23E+11. Refuses a file over the RM250,000
 * submission limit or a crediting date out of range.
 */
export function maybankCsv(f: MaybankFileInput): string {
  const total = f.rows.reduce((n, r) => n + Number(r[5]), 0);
  if (total > MAYBANK_LIMITS.perSubmission)
    throw new Error(
      `M2U Biz takes at most RM${MAYBANK_LIMITS.perSubmission.toLocaleString('en')} a bulk submission; this file is RM${total.toFixed(2)}. Split the payroll into two submissions.`,
    );
  const days = (Date.parse(f.creditOn) - Date.parse(f.today)) / 86_400_000;
  if (days < 0 || days > MAYBANK_LIMITS.daysAhead)
    throw new Error(`The crediting date must be from today to ${MAYBANK_LIMITS.daysAhead} days ahead.`);
  const q = (c: string) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
  const lines: string[][] = [
    [],
    ['Employer Info :', clean(f.employer, 70)],
    ['Crediting Date (eg. dd/MM/yyyy)', maybankDate(f.creditOn)],
    ['Payment Reference', clean(f.reference, MAYBANK_LIMITS.textMax)],
    ['Payment Description', clean(f.description, MAYBANK_LIMITS.textMax)],
    ['Bulk Payment Type', MAYBANK_TO_CHECK.bulkPaymentType],
    [],
    [...MAYBANK_DETAIL_HEADINGS],
    ...f.rows,
  ];
  return lines.map((l) => l.map(q).join(',')).join('\r\n') + '\r\n';
}

/**
 * A payroll over RM250,000 goes up as more than one submission: rows are split in order into parts that each stay under
 * the limit, and each part is its own CSV with the same employer block. One payee over the limit cannot be split.
 */
export function maybankCsvParts(f: MaybankFileInput): string[] {
  const parts: string[][][] = [[]];
  let sum = 0;
  for (const r of f.rows) {
    const amt = Number(r[5]);
    if (amt > MAYBANK_LIMITS.perSubmission)
      throw new Error(
        `One payment of RM${amt.toFixed(2)} is over the M2U Biz limit of RM${MAYBANK_LIMITS.perSubmission.toLocaleString('en')} a submission.`,
      );
    if (sum + amt > MAYBANK_LIMITS.perSubmission && parts[parts.length - 1].length) {
      parts.push([]);
      sum = 0;
    }
    parts[parts.length - 1].push(r);
    sum += amt;
  }
  return parts.map((rows) => maybankCsv({ ...f, rows }));
}
