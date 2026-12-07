import { zipFiles } from './am-bq-xlsx';

/**
 * Hong Leong Bank (HLB ConnectPro) bulk payroll file (Fauzan, 29 Nov 2026: he sent the bank's "FF01 Bulk Payment or
 * Payroll" template). The template's Data sheet has a heading row and 15 columns in this order. Payment mode FT pays a
 * Hong Leong account (11 digits); IBG pays another bank (5 to 17 digits, name at most 20 characters, at most RM1
 * million). Recipient reference and other details at most 20 characters for FT and IBG. Allowed special characters
 * for FT and IBG: .@!,:|-_#&/)(+  Prima writes the same sheet as an .xlsx with account numbers as text, so Excel never
 * turns them into 1.23E+16. Finance checks it in ConnectPro before authorising; Prima never uploads.
 */
export const HLB_HEADINGS = [
  '*Payment Mode',
  '*Beneficiary Bank Code',
  '*Beneficiary Account No.',
  '*Beneficiary Name',
  '*Currency (MYR)',
  '*Amount',
  '*Recipient Reference',
  'Other Payment Details',
  '*ID Validation (Y/N)',
  'Validation ID Type',
  'Validation ID Value',
  'Transaction Type',
  'Transaction Code',
  'Purpose Of Transfer',
  'Beneficiary Email Address',
] as const;

/** IBG bank codes from the template's "Bank Code (IBG)" sheet, matched on the bank name Prima holds. */
const HLB_IBG: [RegExp, string][] = [
  [/hong\s*leong/i, 'HLBB'],
  [/affin/i, 'PABB'],
  [/agro/i, 'AGRO'],
  [/rajhi/i, 'ARB'],
  [/alliance/i, 'ALBB'],
  [/ambank|\bamb\b/i, 'AMBB'],
  [/bangkok/i, 'BKKB'],
  [/bank\s*islam/i, 'BIMB'],
  [/rakyat|kerjasama/i, 'BKRM'],
  [/muamalat/i, 'BMMB'],
  [/bank of america/i, 'BOFA'],
  [/bank of china/i, 'BOCM'],
  [/simpanan|\bbsn\b/i, 'BSNB'],
  [/bnp/i, 'BNPM'],
  [/china construction|\bccb\b/i, 'CCBM'],
  [/cimb/i, 'CIMB'],
  [/citi/i, 'CITI'],
  [/deutsche/i, 'DEUM'],
  [/hsbc/i, 'HSBC'],
  [/icbc|industrial and commercial/i, 'ICBC'],
  [/morgan/i, 'JPMC'],
  [/kuwait/i, 'KFHB'],
  [/maybank|malayan banking/i, 'MBBB'],
  [/mbsb/i, 'AFB'],
  [/mizuho/i, 'MHCB'],
  [/mufg/i, 'BTMU'],
  [/ocbc/i, 'OCBC'],
  [/public\s*bank/i, 'PBBB'],
  [/rhb/i, 'RHBB'],
  [/standard chartered/i, 'SCBB'],
  [/sumitomo/i, 'SMBC'],
  [/\buob\b|united overseas/i, 'UOBB'],
];

export function hlbBankCode(bankName: string): string | null {
  return HLB_IBG.find(([re]) => re.test(bankName))?.[1] ?? null;
}

const clean = (s: string, max: number) =>
  s
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9 .@!,:|\-_#&/)(+]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();

export interface HlbInput {
  bankName: string;
  account: string;
  name: string;
  amount: number;
  reference: string;
  details: string;
}

/** One payee's 15 cells, or the reason the bank would refuse it. */
export function hlbRow(x: HlbInput): (string | number)[] {
  const code = hlbBankCode(x.bankName);
  if (!code) throw new Error(`Hong Leong has no IBG code for "${x.bankName}".`);
  const ft = code === 'HLBB';
  const account = x.account.replace(/[\s-]/g, '');
  if (ft ? !/^\d{11}$/.test(account) : !/^\d{5,17}$/.test(account))
    throw new Error(ft ? 'A Hong Leong account must be 11 digits.' : 'The account must be 5 to 17 digits.');
  if (!Number.isFinite(x.amount) || x.amount <= 0) throw new Error('The amount must be above zero.');
  if (!ft && x.amount > 1_000_000) throw new Error('IBG takes at most RM1 million a payment.');
  const name = clean(x.name, ft ? 70 : 20);
  if (!name) throw new Error('No name.');
  const ref = clean(x.reference, 20);
  if (!ref) throw new Error('No recipient reference.');
  return [
    ft ? 'FT' : 'IBG',
    code,
    account,
    name,
    'MYR',
    Math.round(x.amount * 100) / 100,
    ref,
    clean(x.details, 20),
    'N',
    '',
    '',
    '',
    '',
    '',
    '',
  ];
}

const esc = (s: string) =>
  s
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const colName = (n: number) => String.fromCharCode(65 + n);

/** The Data sheet as an .xlsx: text cells stay text (account numbers), the amount is a number with 2 decimals. */
export function hlbPayrollXlsx(rows: (string | number)[][]): Uint8Array {
  const enc = new TextEncoder();
  const all = [[...HLB_HEADINGS], ...rows];
  const sheetRows = all
    .map((r, i) => {
      const cells = r
        .map((v, c) => {
          const ref = `${colName(c)}${i + 1}`;
          if (typeof v === 'number') return `<c r="${ref}" s="1"><v>${v}</v></c>`;
          if (v === '') return '';
          return `<c r="${ref}" t="inlineStr" s="2"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
        })
        .join('');
      return `<row r="${i + 1}">${cells}</row>`;
    })
    .join('');
  const sheet =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<sheetData>${sheetRows}</sheetData></worksheet>`;
  const styles =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>' +
    '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
    '<borders count="1"><border/></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
    '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>' +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    '</styleSheet>';
  const ct =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '</Types>';
  const rels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>';
  const wb =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>';
  const wbRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '</Relationships>';
  return zipFiles([
    { name: '[Content_Types].xml', data: enc.encode(ct) },
    { name: '_rels/.rels', data: enc.encode(rels) },
    { name: 'xl/workbook.xml', data: enc.encode(wb) },
    { name: 'xl/_rels/workbook.xml.rels', data: enc.encode(wbRels) },
    { name: 'xl/styles.xml', data: enc.encode(styles) },
    { name: 'xl/worksheets/sheet1.xml', data: enc.encode(sheet) },
  ]);
}

/** Base64 without Node's Buffer, so the same code runs in the browser demo. */
export function bytesToBase64(b: Uint8Array): string {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    out += A[(n >> 18) & 63] + A[(n >> 12) & 63] + (i + 1 < b.length ? A[(n >> 6) & 63] : '=') + (i + 2 < b.length ? A[n & 63] : '=');
  }
  return out;
}
