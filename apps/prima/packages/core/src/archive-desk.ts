import { keyInRulesRead } from './key-in';
import type { RecordKind, RecordValues } from './records';
import type { Id } from './types';

/**
 * The document desk (Fauzan, 29 Nov 2026: "Do we have each staff or company file manager?. Who sort and put all
 * document uploaded in the right place. Read the document and determine what supposedly data from document sit in").
 *
 * System first, no online reader: the words the phone already read from each paper are matched against Prima's own
 * records to say who or what the paper is about (a person, a company, a site, a vehicle, an insurance policy, a
 * licence), and, for papers Prima knows, which record the paper's data belongs in. Every suggestion is only a
 * suggestion: a person of the unit (the file keeper) confirms the tags, and a record is changed only through that
 * record's own form, saved by the people who keep it.
 */

export type ArchiveAboutKind = 'person' | 'company' | 'site' | 'vehicle' | 'policy' | 'licence';
export const ARCHIVE_ABOUT_KINDS: readonly ArchiveAboutKind[] = ['person', 'company', 'site', 'vehicle', 'policy', 'licence'];
export const ARCHIVE_ABOUT_LABELS: Record<ArchiveAboutKind, { bm: string; en: string }> = {
  person: { bm: 'Orang', en: 'Person' },
  company: { bm: 'Syarikat', en: 'Company' },
  site: { bm: 'Tapak', en: 'Site' },
  vehicle: { bm: 'Kenderaan', en: 'Vehicle' },
  policy: { bm: 'Polisi insurans', en: 'Insurance policy' },
  licence: { bm: 'Lesen', en: 'Licence' },
};

export interface ArchiveAbout {
  kind: ArchiveAboutKind;
  id: Id;
  label: string;
  companyId: Id | null;
  /** 'prima' when matched from the paper's words, 'person' when a person added it. */
  by: 'prima' | 'person';
  /** A person of the unit confirmed it. Only confirmed tags put the paper in a person's or company's file view. */
  confirmed: boolean;
  /** Why Prima matched it (shown to the keeper), e.g. "staff number S-0012". */
  why?: string;
}

export const ARCHIVE_DESK_RULE = {
  /** Most tags Prima suggests for one paper. */
  maxSuggested: 6,
  /** Most tags on one paper. */
  maxAbout: 12,
  /** A name must have at least this many words to be matched on its own. */
  nameWords: 2,
  source: 'Fauzan, 29 Nov 2026: "Who sort and put all document uploaded in the right place. Read the document..."',
} as const;

export interface DeskLookups {
  people: { id: Id; companyId: Id; name: string; staffNo?: string; idMasked?: string }[];
  companies: { id: Id; name: string; ssmNo?: string | null; code?: string }[];
  sites: { id: Id; companyId: Id; name: string }[];
  vehicles: { id: Id; companyId: Id; plate: string }[];
  policies: { id: Id; companyId: Id; policyNo: string; insurer?: string }[];
  licences: { id: Id; companyId: Id; reference: string; title?: string }[];
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const compact = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Who or what a paper is about, from its own words and file name, matched against Prima's records. */
export function archiveMatchAbout(fileName: string, words: string, lk: DeskLookups): ArchiveAbout[] {
  const raw = `${fileName}\n${words}`.slice(0, 12_000);
  const text = ` ${norm(raw)} `;
  const tight = compact(raw);
  const out: ArchiveAbout[] = [];
  // A tag matched on a number printed on the paper (staff number with the IC's last 4 digits, SSM, plate, policy or
  // licence number) is sure, so Prima files the paper there itself. A name alone is only a suggestion for the keeper.
  const add = (a: Omit<ArchiveAbout, 'by' | 'confirmed'>, sure = false) => {
    if (!out.some((x) => x.kind === a.kind && x.id === a.id)) out.push({ ...a, by: 'prima', confirmed: sure });
  };
  // Identity numbers printed on the paper: only the digits Prima's masked number still shows (its last ones) are
  // compared; the full number is never looked up.
  const ics = [...raw.matchAll(/(?<!\d)(\d{6})-?(\d{2})-?(\d{4})(?!\d)/g)].map((m) => `${m[1]}${m[2]}${m[3]}`);
  for (const c of lk.companies) {
    const ssm = c.ssmNo ? compact(c.ssmNo) : '';
    if (ssm.length >= 6 && tight.includes(ssm))
      add({ kind: 'company', id: c.id, label: c.name, companyId: c.id, why: `SSM ${c.ssmNo}` }, true);
    else if (norm(c.name).split(' ').length >= ARCHIVE_DESK_RULE.nameWords && text.includes(` ${norm(c.name)} `))
      add({ kind: 'company', id: c.id, label: c.name, companyId: c.id, why: 'company name' });
  }
  for (const p of lk.people) {
    const n = norm(p.name);
    const byNo =
      p.staffNo &&
      compact(p.staffNo).length >= 4 &&
      new RegExp(`(^|[^A-Z0-9])${compact(p.staffNo)}([^A-Z0-9]|$)`).test(raw.toUpperCase().replace(/[^A-Z0-9]+/g, ' '));
    const byName = n.split(' ').length >= ARCHIVE_DESK_RULE.nameWords && text.includes(` ${n} `);
    if (!byNo && !byName) continue;
    const tail = /(\d+)$/.exec((p.idMasked ?? '').trim())?.[1] ?? '';
    const head = /^(\d{6})/.exec((p.idMasked ?? '').trim())?.[1] ?? '';
    const icOk = tail.length >= 1 && ics.some((n) => n.endsWith(tail) && (!head || n.startsWith(head)));
    add(
      {
        kind: 'person',
        id: p.id,
        label: p.name,
        companyId: p.companyId,
        why: [byNo ? `staff number ${p.staffNo}` : 'full name', icOk ? 'IC number matches' : ''].filter(Boolean).join(', '),
      },
      !!byNo && (icOk || byName),
    );
  }
  // A name that is the same as, or part of, the name of the person the paper's staff number and IC already named is
  // that person, not someone else.
  // that person, not someone else; and a shorter name inside a longer matched name is the longer one's.
  const sureNames = out.filter((a) => a.kind === 'person' && a.confirmed).map((a) => ` ${norm(a.label)} `);
  const allNames = out.filter((a) => a.kind === 'person').map((a) => ` ${norm(a.label)} `);
  for (let i = out.length - 1; i >= 0; i--) {
    if (out[i].kind !== 'person' || out[i].confirmed) continue;
    const n = ` ${norm(out[i].label)} `;
    if (sureNames.some((x) => x.includes(n)) || allNames.some((x) => x !== n && x.length > n.length && x.includes(n))) out.splice(i, 1);
  }
  for (const v of lk.vehicles) {
    const plate = compact(v.plate);
    if (plate.length >= 4 && tight.includes(plate))
      add({ kind: 'vehicle', id: v.id, label: v.plate, companyId: v.companyId, why: `plate ${v.plate}` }, true);
  }
  for (const p of lk.policies) {
    const no = compact(p.policyNo);
    if (no.length >= 5 && tight.includes(no))
      add(
        {
          kind: 'policy',
          id: p.id,
          label: `${p.insurer ? `${p.insurer} ` : ''}${p.policyNo}`,
          companyId: p.companyId,
          why: `policy ${p.policyNo}`,
        },
        true,
      );
  }
  for (const l of lk.licences) {
    const no = compact(l.reference ?? '');
    if (no.length >= 5 && tight.includes(no))
      add(
        {
          kind: 'licence',
          id: l.id,
          label: `${l.title ? `${l.title} ` : ''}${l.reference}`,
          companyId: l.companyId,
          why: `licence ${l.reference}`,
        },
        true,
      );
  }
  for (const s of lk.sites) {
    const n = norm(s.name);
    if (n.split(' ').length >= ARCHIVE_DESK_RULE.nameWords && text.includes(` ${n} `))
      add({ kind: 'site', id: s.id, label: s.name, companyId: s.companyId, why: 'site name' });
  }
  // A person's paper also belongs in their company's file; a company is added when every other tag shares it.
  const firm = new Set(
    out
      .filter((a) => a.kind !== 'company')
      .map((a) => a.companyId)
      .filter(Boolean) as string[],
  );
  if (firm.size === 1 && !out.some((a) => a.kind === 'company')) {
    const c = lk.companies.find((x) => x.id === [...firm][0]);
    if (c)
      add(
        { kind: 'company', id: c.id, label: c.name, companyId: c.id, why: 'company of the matched record' },
        out.every((a) => a.confirmed),
      );
  }
  return out.slice(0, ARCHIVE_DESK_RULE.maxSuggested);
}

export interface ArchiveProposal {
  /** The record form the data belongs in. */
  kind: RecordKind;
  /** The record to update, or null for a new one. */
  id: Id | null;
  companyId: Id | null;
  /** What the paper says, keyed by the record form's own fields. Only values the paper gives. */
  values: RecordValues;
  /** In words, for the keeper. */
  what: { bm: string; en: string };
}

const has = (text: string, words: string[]) => words.some((w) => text.includes(w));

/**
 * Which record a paper's data belongs in, by fixed rules: a licence or permit fills the licence record, an insurance
 * schedule fills the insurance policy, a road tax, insurance or Puspakom paper fills the vehicle's dates. Values come
 * from the same rules reader the key-in helper uses. Nothing is saved: the keeper opens the record's own form with
 * these values filled in, checks them and saves (and only the record's keepers can).
 */
export function archiveProposals(file: { folder: string; title: string; words: string; about?: ArchiveAbout[] | null }): ArchiveProposal[] {
  const words = file.words ?? '';
  const low = `${file.title}\n${words}`.toLowerCase();
  const about = (file.about ?? []).filter((a) => a.confirmed || a.by === 'prima');
  const out: ArchiveProposal[] = [];
  const read = (paper: Parameters<typeof keyInRulesRead>[0]) =>
    Object.fromEntries(keyInRulesRead(paper, words).map((f) => [f.name, f.value])) as Record<string, string | number>;

  const isLicence = file.folder === 'licences' || has(low, ['lesen', 'licence', 'license', 'permit']);
  if (isLicence) {
    const r = read('licence');
    const values: RecordValues = {};
    if (typeof r.expiresOn === 'string') values.expiresOn = r.expiresOn;
    if (typeof r.ref === 'string') values.reference = r.ref;
    const known = about.find((a) => a.kind === 'licence');
    const firm = about.find((a) => a.kind === 'company');
    if (known && Object.keys(values).length)
      out.push({
        kind: 'licence',
        id: known.id,
        companyId: known.companyId,
        values,
        what: { bm: `Kemas kini lesen ${known.label}`, en: `Update licence ${known.label}` },
      });
    else if (!known && firm && Object.keys(values).length)
      out.push({
        kind: 'licence',
        id: null,
        companyId: firm.companyId,
        values: { title: file.title.slice(0, 80), ...values },
        what: { bm: `Lesen baru untuk ${firm.label}`, en: `New licence for ${firm.label}` },
      });
  }

  const isInsurance =
    file.folder === 'insurance' || has(low, ['insurance', 'insurans', 'takaful', 'policy no', 'no. polisi', 'cover note']);
  const policy = about.find((a) => a.kind === 'policy');
  if (isInsurance && policy) {
    const r = read('insurance');
    const values: RecordValues = {};
    if (typeof r.expiresOn === 'string') values.expiresOn = r.expiresOn;
    if (typeof r.startsOn === 'string') values.startsOn = r.startsOn;
    if (typeof r.amount === 'number') values.premium = r.amount;
    if (Object.keys(values).length)
      out.push({
        kind: 'insurancePolicy',
        id: policy.id,
        companyId: policy.companyId,
        values,
        what: { bm: `Kemas kini polisi ${policy.label}`, en: `Update policy ${policy.label}` },
      });
  }

  const vehicle = about.find((a) => a.kind === 'vehicle');
  if (vehicle) {
    const r = read('permit');
    const until = typeof r.expiresOn === 'string' ? r.expiresOn : null;
    const values: RecordValues = {};
    if (until && has(low, ['road tax', 'cukai jalan', 'lkm', 'motor vehicle licence'])) values.roadTax = until;
    else if (until && has(low, ['puspakom', 'pemeriksaan'])) values.puspakom = until;
    else if (until && has(low, ['insurance', 'insurans', 'takaful', 'cover note'])) values.insurance = until;
    else if (until && has(low, ['permit', 'apad', 'lpkp'])) values.permit = until;
    if (Object.keys(values).length)
      out.push({
        kind: 'vehicle',
        id: vehicle.id,
        companyId: vehicle.companyId,
        values,
        what: { bm: `Kemas kini kenderaan ${vehicle.label}`, en: `Update vehicle ${vehicle.label}` },
      });
  }
  return out;
}

/** "kind:id" as the file views and the list query write it. */
export function aboutKey(a: Pick<ArchiveAbout, 'kind' | 'id'>): string {
  return `${a.kind}:${a.id}`;
}

/** Prima is unsure where a paper goes: no folder, or a tag only a person can confirm. It waits in the unit's To sort list. */
export function archiveUnsure(file: { folder: string; about?: ArchiveAbout[] | null }): boolean {
  return file.folder === 'other' || (file.about ?? []).some((a) => !a.confirmed);
}
