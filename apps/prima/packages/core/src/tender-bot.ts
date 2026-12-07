// The tender bot (Fauzan, 1 Dec 2026: "Let ai or tender bot do more work. Like filling form or creating file. Make sure
// files name correctly follow"; decision card "Build A to D"). System first: fixed reading rules over the text of the
// tender papers, and files made from Prima's own records. It fills and drafts; a person checks, signs and prices.
import { simplePdf } from './simple-pdf';
import { datesIn } from './tender-watcher';
import type { IsoDate, TenderBidPart, TenderRecord } from './types';

export interface BotPaper {
  name: string;
  text: string;
}

/** One thing the bot found, with the words it found it in, so the person can check it against the paper. */
export interface BotFind {
  field: string;
  value: string;
  quote: string;
  paper: string;
}

export interface BotRead {
  bidFiles: { part: TenderBidPart; required: string }[];
  record: Partial<
    Pick<
      TenderRecord,
      'closesAt' | 'briefing' | 'siteVisit' | 'docsBy' | 'mofCodes' | 'contractMonths' | 'bumiputeraOnly' | 'submissionMethod'
    >
  >;
  closesOn: IsoDate | null;
  finds: BotFind[];
}

/** The sentences of a text (split on full stops, semicolons and line breaks), with where each starts. */
function sentences(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.;:!?])\s+(?=[A-Z0-9(])|\n/)
    .map((s) => s.trim())
    .filter((s) => s.length > 3);
}

const quote = (s: string) => (s.length > 220 ? `${s.slice(0, 217)}...` : s);

/** 'HH:MM' from "12.00 tengah hari", "11:30 pagi", "2.30 petang", "3:00 pm"; null when no time is written. */
export function timeIn(s: string): string | null {
  const m = /\b(\d{1,2})[.:](\d{2})\s*(pagi|tengah\s*hari|tgh|petang|ptg|malam|a\.?m\.?|p\.?m\.?)?/i.exec(s);
  if (!m) return null;
  let h = +m[1];
  const min = +m[2];
  if (h > 23 || min > 59) return null;
  const w = (m[3] ?? '').toLowerCase().replace(/\s|\./g, '');
  if ((w === 'petang' || w === 'ptg' || w === 'malam' || w === 'pm') && h < 12) h += 12;
  if ((w === 'pagi' || w === 'am') && h === 12) h = 0;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

const MANDATORY = /\b(wajib|diwajibkan|mandatory|compulsory|must attend|mesti hadir|dikehendaki hadir)\b/i;
const PART_WORD = { TEKNIKAL: 'teknikal|technical', HARGA: 'harga|price', KEWANGAN: 'kewangan|financial|finance' } as const;
const PART_OF = (name: string): TenderBidPart =>
  /teknikal|technical/i.test(name)
    ? 'TEKNIKAL'
    : /harga|price|sebut\s*harga/i.test(name)
      ? 'HARGA'
      : /kewangan|financial|finance/i.test(name)
        ? 'KEWANGAN'
        : 'LAIN';

/**
 * Reads the papers' text by fixed rules: the closing date and time, the briefing and site visit (and whether they are
 * compulsory), the last day to buy the documents, the MOF codes, the contract length, Bumiputera-only, how to submit,
 * and every file name the papers ask for. A rule is a search, not a legal reading; each find carries its words.
 */
export function readTenderPapers(papers: BotPaper[]): BotRead {
  const out: BotRead = { bidFiles: [], record: {}, closesOn: null, finds: [] };
  const find = (field: string, value: string, s: string, paper: string) => out.finds.push({ field, value, quote: quote(s), paper });
  for (const p of papers) {
    for (const s of sentences(p.text)) {
      const firstDate = datesIn(s)[0]?.date ?? null;
      if (
        /(tarikh\s+tutup|ditutup|tutup|closing|tarikh\s+akhir\s+(penghantaran|serahan))/i.test(s) &&
        !/pembelian|beli|taklimat|lawatan|briefing|site visit/i.test(s)
      ) {
        if (firstDate && !out.closesOn) {
          out.closesOn = firstDate;
          find('Closing date', firstDate, s, p.name);
        }
        const t = timeIn(s);
        if (t && !out.record.closesAt) {
          out.record.closesAt = t;
          find('Closing time', t, s, p.name);
        }
      }
      if (/\b(taklimat|briefing)\b/i.test(s) && !out.record.briefing) {
        out.record.briefing = { on: firstDate, mandatory: MANDATORY.test(s), place: '', outcome: '' };
        find('Briefing', `${firstDate ?? 'date not written'}${MANDATORY.test(s) ? ', compulsory' : ''}`, s, p.name);
      }
      if (/\b(lawatan\s+tapak|site\s+visit)\b/i.test(s) && !out.record.siteVisit) {
        out.record.siteVisit = { on: firstDate, mandatory: MANDATORY.test(s), place: '', outcome: '' };
        find('Site visit', `${firstDate ?? 'date not written'}${MANDATORY.test(s) ? ', compulsory' : ''}`, s, p.name);
      }
      if (/(pembelian|membeli|beli|dibeli|purchase)\s+(dokumen|document)/i.test(s) && firstDate && !out.record.docsBy) {
        out.record.docsBy = firstDate;
        find('Last day to buy the documents', firstDate, s, p.name);
      }
      if (/\b(MOF|Kementerian Kewangan|kod bidang)\b/i.test(s)) {
        const codes = [
          ...new Set([...(out.record.mofCodes ?? []), ...(s.replace(/(\d{2})\s(\d{2})\s(\d{2})/g, '$1$2$3').match(/\b\d{6}\b/g) ?? [])]),
        ].slice(0, 10);
        if (codes.length > (out.record.mofCodes ?? []).length) {
          out.record.mofCodes = codes;
          find('MOF codes', codes.join(', '), s, p.name);
        }
      }
      if (
        /(tempoh\s+kontrak|tempoh\s+perkhidmatan|contract\s+period|period\s+of\s+contract)/i.test(s) &&
        out.record.contractMonths == null
      ) {
        const m = /(\d{1,3})\s*\(?[a-z\s]*\)?\s*(bulan|months?)/i.exec(s) ?? null;
        const y = /(\d{1,2})\s*\(?[a-z\s]*\)?\s*(tahun|years?)/i.exec(s) ?? null;
        const months = m ? +m[1] : y ? +y[1] * 12 : null;
        if (months && months <= 120) {
          out.record.contractMonths = months;
          find('Contract months', String(months), s, p.name);
        }
      }
      if (
        /bumiputera\s+(sahaja|only)|terhad\s+kepada\s+(syarikat\s+)?bumiputera|taraf\s+bumiputera/i.test(s) &&
        out.record.bumiputeraOnly == null
      ) {
        out.record.bumiputeraOnly = true;
        find('Bumiputera only', 'yes', s, p.name);
      }
      if (
        /(e-?perolehan|eP\b|peti\s+tender|tender\s+box|serahan\s+tangan|by\s+hand|secara\s+dalam\s+talian|online)/i.test(s) &&
        !out.record.submissionMethod
      ) {
        const how = /e-?perolehan|eP\b/i.test(s)
          ? 'ePerolehan online'
          : /peti\s+tender|tender\s+box/i.test(s)
            ? 'Tender box by hand'
            : /serahan\s+tangan|by\s+hand/i.test(s)
              ? 'By hand'
              : 'Online';
        out.record.submissionMethod = how;
        find('How to submit', how, s, p.name);
      }
      // File names the papers ask for: a name with its file type, as written.
      for (const m of s.matchAll(/["“'‘]?([A-Za-z0-9][A-Za-z0-9 _().&-]{1,78}?\.(?:pdf|docx?|xlsx?|zip))\b["”'’]?/gi)) {
        // A list joins names with "dan", "and", "atau", "serta": those words are not part of the next name.
        const required = m[1]
          .replace(/\s+/g, ' ')
          .trim()
          .replace(/^((dan|and|atau|or|serta|iaitu|ialah|seperti|berikut)\s+)+/i, '');
        if (/^(www\.|https?)/i.test(required) || required.length < 5) continue;
        if (out.bidFiles.some((f) => f.required.toLowerCase() === required.toLowerCase())) continue;
        if (out.bidFiles.length >= 30) break;
        // The envelope comes from the file's own name; the sentence only when the name says nothing and the sentence names one part.
        const own = PART_OF(required);
        const said = (['TEKNIKAL', 'KEWANGAN', 'HARGA'] as const).filter((x) => PART_OF(x) === x && new RegExp(PART_WORD[x], 'i').test(s));
        out.bidFiles.push({ part: own !== 'LAIN' ? own : said.length === 1 ? said[0] : 'LAIN', required });
        find('Bid file', required, s, p.name);
      }
    }
  }
  return out;
}

const toDataUrl = (bytes: Uint8Array) => {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:application/pdf;base64,${btoa(bin)}`;
};

export type BotFileKind = 'EXPERIENCE' | 'GUARDS' | 'OPERATION_PLAN';
export const BOT_FILE_LABEL: Record<BotFileKind, string> = {
  EXPERIENCE: 'Experience list (contracts in Prima)',
  GUARDS: 'Guard strength and qualifications (from Prima records)',
  OPERATION_PLAN: 'Operation and supervision plan (draft)',
};

const DRAFT_NOTE = 'Draft made by Prima from its own records. Check every line against the tender papers before it goes in the bid.';

/** Experience list: one line per contract, newest first. Client names and dates only, never our company name. */
export function experienceLines(
  contracts: { clientName: string; startOn: IsoDate; endOn: IsoDate; guards: number; sites: number; state: string }[],
): string[] {
  const rows = contracts
    .slice()
    .sort((a, b) => b.startOn.localeCompare(a.startOn))
    .slice(0, 40)
    .map(
      (c, i) =>
        `${i + 1}. ${c.clientName} | ${c.startOn} to ${c.endOn} | ${c.sites} site${c.sites === 1 ? '' : 's'} | ${c.guards} guard post${c.guards === 1 ? '' : 's'}${c.state === 'active' ? ' | current' : ''}`,
    );
  return [
    'SENARAI PENGALAMAN / EXPERIENCE LIST',
    DRAFT_NOTE,
    '',
    'No. | Client | Period | Sites | Guard posts',
    ...(rows.length ? rows : ['(no contracts recorded in Prima)']),
  ];
}

/** Guard strength: counts only, no names or numbers of any person. */
export function guardLines(s: {
  guards: number;
  supervisors: number;
  officers: number;
  withCsg: number;
  withKdnCard: number;
  local: number;
  foreign: number;
  under30: number;
  from30to45: number;
  over45: number;
}): string[] {
  return [
    'KEKUATAN DAN KELAYAKAN PENGAWAL / GUARD STRENGTH AND QUALIFICATIONS',
    DRAFT_NOTE,
    '',
    `Active guards: ${s.guards}`,
    `Supervisors: ${s.supervisors}`,
    `Patrol officers: ${s.officers}`,
    `With CSG training certificate: ${s.withCsg}`,
    `With KDN guard card in force: ${s.withKdnCard}`,
    `Malaysian: ${s.local} | Foreign (with permit): ${s.foreign}`,
    `Age: under 30: ${s.under30} | 30 to 45: ${s.from30to45} | over 45: ${s.over45} (no guard over 60)`,
  ];
}

/** Operation and supervision plan from the tender record: posts, shifts, patrol, reporting and response. */
export function operationPlanLines(r: {
  title: string;
  dayPosts?: number | null;
  nightPosts?: number | null;
  shiftHours?: number | null;
  contractMonths?: number | null;
}): string[] {
  const day = r.dayPosts ?? null;
  const night = r.nightPosts ?? null;
  const hours = r.shiftHours ?? 12;
  return [
    'PELAN OPERASI DAN PENYELIAAN / OPERATION AND SUPERVISION PLAN',
    DRAFT_NOTE,
    '',
    `Service: ${r.title}`,
    `1. Deployment: ${day ?? '[day posts]'} post(s) by day and ${night ?? '[night posts]'} post(s) by night, ${hours}-hour shifts${r.contractMonths ? `, for ${r.contractMonths} months` : ''}.`,
    '2. Relief: a relief guard covers every rest day, leave and absence; an absent guard is replaced within the time the contract sets.',
    '3. Supervision: a supervisor checks each post every shift; a patrol officer visits by day and by night and signs the post log.',
    '4. Patrol: guard tour rounds at set times with checkpoint scans; missed rounds are followed up the same shift.',
    '5. Reporting: daily occurrence book at the post; incidents reported at once and in writing within the hours the contract sets; monthly service report to the client.',
    '6. Response: a 24-hour command centre watches attendance and alarms and sends help to the post.',
    '7. Mobilisation: guards vetted and trained before the start date; uniforms, equipment and post instructions in place on day one.',
  ];
}

/** A drafted file as a PDF, ready to go into a bid file under the name the tender asks for. */
export function botPdf(lines: string[]): string {
  return toDataUrl(simplePdf(lines));
}

// ---------- Gather the bid files (Fauzan, 1 Dec 2026: "helper to rake files") ----------

export function dataUrlBytes(dataUrl: string): Uint8Array {
  const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesDataUrl(bytes: Uint8Array, mime: string): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(bin)}`;
}

/** The folder of each part in the gathered pack, in the order the envelopes are usually uploaded. */
export const PACK_FOLDER: Record<TenderBidPart, string> = {
  TEKNIKAL: '1 Teknikal',
  KEWANGAN: '2 Kewangan',
  HARGA: '3 Harga',
  LAIN: '4 Lain-lain',
};

/** The ePerolehan portal (public address). Opened in Microsoft Edge on a Windows PC. */
export const EP_URL = 'https://www.eperolehan.gov.my';

// ---------- Join several PDFs into one bid file (Fauzan, 2 Dec 2026: card "Add pdf-lib") ----------

/** At most this many PDFs go into one bid file, and at most this many bytes in all. */
export const JOIN_MAX_FILES = 10;
export const JOIN_MAX_BYTES = 20 * 1024 * 1024;

/**
 * Joins PDFs into one, pages in the order given (pdf-lib, MIT). A file that is not a PDF, is locked with a password or
 * cannot be read is refused by its name, so the person knows which one to fix.
 */
export async function joinPdfs(files: { name: string; data: string }[]): Promise<string> {
  if (files.length < 2) throw new Error('Choose at least two PDF files to join.');
  if (files.length > JOIN_MAX_FILES) throw new Error(`Join at most ${JOIN_MAX_FILES} files into one bid file.`);
  const { PDFDocument } = await import('pdf-lib');
  const out = await PDFDocument.create();
  let total = 0;
  for (const f of files) {
    const bytes = dataUrlBytes(f.data);
    total += bytes.length;
    if (total > JOIN_MAX_BYTES) throw new Error(`The files together are over ${JOIN_MAX_BYTES / 1024 / 1024} MB; make them smaller first.`);
    if (!(bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46))
      throw new Error(`"${f.name}" is not a PDF, so it cannot be joined.`);
    let src;
    try {
      src = await PDFDocument.load(bytes);
    } catch (e) {
      throw new Error(
        /encrypt/i.test(String(e))
          ? `"${f.name}" is locked with a password; save an unlocked copy first.`
          : `"${f.name}" could not be read as a PDF.`,
      );
    }
    const pages = await out.copyPages(src, src.getPageIndices());
    for (const p of pages) out.addPage(p);
  }
  out.setProducer('Prima');
  out.setCreator('Prima');
  return bytesDataUrl(await out.save({ useObjectStreams: false }), 'application/pdf');
}
