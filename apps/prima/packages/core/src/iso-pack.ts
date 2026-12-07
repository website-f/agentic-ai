// ISO pack (Fauzan, 2 Dec 2026: "Can all the workflow generate the iso compliance document?"; decision card "Also add
// ISO 18788/27001/45001"). Prima makes the ISO evidence itself from the records its workflows already keep:
//  1. each clause of each standard in the register lists the matching workflow records Prima finds for one company and
//     one period (counts and a few record numbers, read as the person asking, so a department wall still holds);
//  2. each workflow's procedure (SOP) is written from the workflow catalogue (who starts it, the steps and who acts,
//     the ways back, the proof, the record kept, the rules);
//  3. the whole pack downloads as one page for the certification auditor.
// Prima never says a company is compliant: a found record is a pointer for ACT to check, not checked evidence.
import { RULES } from './rules';
import type { Store } from './store';
import type { Filter, Range, Row } from './store';
import type { TableName } from './types';
import { addDays } from './time';
import type { Id, IsoDate } from './types';
import { WORKFLOW_AREAS, WORKFLOW_CATALOGUE, WORKFLOW_CATALOGUE_CHECKED, type CatalogueWorkflow } from './workflow-catalogue';
import type { QmsStandardCode } from './quality';

// ---------- Evidence sources ----------

export type IsoSourceId =
  | 'foundation'
  | 'objectives'
  | 'documents'
  | 'reviews'
  | 'procedures'
  | 'contracts'
  | 'instructions'
  | 'clientCare'
  | 'roster'
  | 'attendance'
  | 'patrol'
  | 'cases'
  | 'faults'
  | 'findings'
  | 'audits'
  | 'improvements'
  | 'competence'
  | 'credentials'
  | 'training'
  | 'screening'
  | 'conduct'
  | 'suppliers'
  | 'purchases'
  | 'memos'
  | 'meetings'
  | 'licences'
  | 'insurance'
  | 'obligations'
  | 'itAssets'
  | 'itTickets'
  | 'itAccess'
  | 'pdpa'
  | 'continuity'
  | 'osh'
  | 'injuries'
  | 'arms'
  | 'vault'
  | 'siteVisits'
  | 'inspections'
  | 'speakUp';

export interface IsoSource {
  label: string;
  /** Where the records are kept in Prima (menu screen and tab). */
  screen: { view: string; tab?: string };
  /** People's records (screening, pay, injuries): counts only, never a record number or a name. */
  countsOnly?: boolean;
  /** Group-wide records, not one company's. */
  group?: boolean;
  /** The workflows (catalogue codes) that make these records; their procedures go in the pack. */
  workflows: string[];
}

export const ISO_SOURCES: Record<IsoSourceId, IsoSource> = {
  foundation: {
    label: 'QMS foundation: scope, policy, issues, interested parties, processes',
    screen: { view: 'quality', tab: 'foundation' },
    group: true,
    workflows: ['N13'],
  },
  objectives: { label: 'Quality objectives and progress', screen: { view: 'quality', tab: 'objectives' }, group: true, workflows: ['N13'] },
  documents: { label: 'Controlled documents in force', screen: { view: 'quality', tab: 'documents' }, group: true, workflows: ['N13'] },
  reviews: { label: 'Management reviews held', screen: { view: 'quality', tab: 'review' }, group: true, workflows: ['ACT-7'] },
  procedures: {
    label: 'Procedures written by Prima from its workflows, and its rules',
    screen: { view: 'quality', tab: 'procedures' },
    group: true,
    workflows: [],
  },
  contracts: {
    label: 'Contracts, contract review and mobilisation',
    screen: { view: 'contracts' },
    workflows: ['COM-2', 'COM-3', 'COM-4'],
  },
  instructions: { label: 'Assignment instructions signed by the client', screen: { view: 'contracts' }, workflows: ['COM-3'] },
  clientCare: {
    label: 'Client reports, satisfaction, work acknowledgements and complaints',
    screen: { view: 'clients' },
    workflows: ['COM-4', 'OPS-7', 'COM-5'],
  },
  roster: { label: 'Published roster shifts (last 7 days of the period)', screen: { view: 'roster' }, workflows: ['OPS-1', 'OPS-10'] },
  attendance: { label: 'Attendance records (last 7 days of the period)', screen: { view: 'attendance' }, workflows: ['OPS-1', 'OPS-2'] },
  patrol: { label: 'Patrol checkpoint scans (last 7 days of the period)', screen: { view: 'attendance' }, workflows: ['OPS-1'] },
  cases: { label: 'Incident cases', screen: { view: 'cases' }, workflows: ['OPS-3', 'SO-3'] },
  faults: {
    label: 'Service faults and client complaints (nonconforming service)',
    screen: { view: 'quality', tab: 'faults' },
    workflows: ['ACT-7'],
  },
  findings: { label: 'ACT findings and corrective actions', screen: { view: 'audit' }, workflows: ['ACT-1'] },
  audits: { label: 'ACT audits done', screen: { view: 'audit' }, workflows: ['ACT-1', 'ACT-2'] },
  improvements: { label: 'Improvements (ACT)', screen: { view: 'audit' }, group: true, workflows: ['ACT-1'] },
  competence: { label: 'Competency assessments', screen: { view: 'quality', tab: 'matrix' }, countsOnly: true, workflows: ['HR-19'] },
  credentials: {
    label: 'Licences and certificates of staff (KDN, CSG, firearm)',
    screen: { view: 'people' },
    countsOnly: true,
    workflows: ['OPS-11', 'SO-8'],
  },
  training: { label: 'Training log', screen: { view: 'hr' }, countsOnly: true, workflows: ['HR-19', 'HR-21'] },
  screening: { label: 'Screening case files decided', screen: { view: 'hr' }, countsOnly: true, workflows: ['HR-2'] },
  conduct: { label: 'Code of conduct and policy acknowledgements', screen: { view: 'hr' }, countsOnly: true, workflows: ['HR-12'] },
  suppliers: { label: 'Supplier ratings', screen: { view: 'purchasing' }, workflows: ['PUR-1'] },
  purchases: { label: 'Purchases with quotes and approvals', screen: { view: 'purchasing' }, workflows: ['PUR-1', 'PUR-9', 'IT-3'] },
  memos: { label: 'Memos published', screen: { view: 'memos' }, group: true, workflows: ['ALL-2'] },
  meetings: { label: 'Meetings held (management, operations, toolbox)', screen: { view: 'meetings' }, workflows: ['ALL-3', 'CA-7'] },
  licences: { label: 'Company licences and permits', screen: { view: 'compliance' }, workflows: ['CA-1', 'CA-6'] },
  insurance: { label: 'Insurance policies', screen: { view: 'insurance' }, workflows: ['CA-4'] },
  obligations: { label: 'Legal and other obligations register', screen: { view: 'governance' }, workflows: ['CA-3'] },
  itAssets: { label: 'IT assets register', screen: { view: 'it' }, workflows: ['IT-7'] },
  itTickets: { label: 'IT help tickets and security incidents', screen: { view: 'it' }, group: true, workflows: ['IT-1', 'IT-6'] },
  itAccess: { label: 'System access requests decided', screen: { view: 'it' }, group: true, workflows: ['ACC-1', 'INT-8', 'IT-9'] },
  pdpa: { label: 'PDPA requests and breach cases', screen: { view: 'pdpa' }, workflows: ['CA-5', 'ALL-14'] },
  continuity: { label: 'Business continuity systems and drills', screen: { view: 'governance' }, group: true, workflows: ['CA-3'] },
  osh: { label: 'Safety assessments (HIRARC) at sites', screen: { view: 'hr' }, workflows: ['HR-13'] },
  injuries: { label: 'Work injuries reported to SOCSO', screen: { view: 'socso' }, countsOnly: true, workflows: ['HR-14'] },
  arms: { label: 'Firearm issues and returns', screen: { view: 'arms' }, workflows: ['SO-1', 'SO-2'] },
  vault: { label: 'Vault door alarms', screen: { view: 'arms' }, workflows: ['SO-9'] },
  siteVisits: { label: 'Site visits with findings', screen: { view: 'sites' }, workflows: ['OPS-3'] },
  inspections: { label: 'Client code inspections', screen: { view: 'clients' }, workflows: ['COM-5'] },
  speakUp: { label: 'Speak-up reports received', screen: { view: 'grc' }, countsOnly: true, workflows: ['ACT-6'] },
};

/** Which sources speak to which clause, per standard. A clause not listed has no automatic source: link by hand. */
export const CLAUSE_SOURCES: Record<QmsStandardCode, Record<string, IsoSourceId[]>> = {
  ISO9001: {
    '4.1': ['foundation', 'obligations'],
    '4.2': ['foundation', 'clientCare'],
    '4.3': ['foundation'],
    '4.4': ['foundation', 'procedures'],
    '5.1': ['reviews', 'meetings'],
    '5.1.2': ['clientCare', 'contracts'],
    '5.2': ['foundation', 'memos'],
    '5.3': ['procedures'],
    '6.1': ['obligations', 'findings'],
    '6.2': ['objectives'],
    '6.3': ['documents', 'improvements'],
    '7.1': ['roster', 'purchases', 'itAssets'],
    '7.1.6': ['procedures', 'documents'],
    '7.2': ['competence', 'credentials', 'training'],
    '7.3': ['conduct', 'memos', 'meetings'],
    '7.4': ['memos', 'meetings', 'clientCare'],
    '7.5': ['documents', 'procedures'],
    '8.1': ['contracts', 'roster', 'instructions'],
    '8.2': ['contracts'],
    '8.4': ['suppliers', 'purchases'],
    '8.5': ['instructions', 'roster', 'attendance', 'patrol', 'cases'],
    '8.6': ['contracts', 'clientCare'],
    '8.7': ['faults', 'cases'],
    '9.1': ['clientCare', 'objectives', 'siteVisits'],
    '9.1.2': ['clientCare'],
    '9.2': ['audits', 'findings'],
    '9.3': ['reviews'],
    '10.2': ['findings', 'faults'],
    '10.3': ['improvements'],
  },
  PIKM: {
    '4.1': ['licences', 'obligations'],
    '4.2': ['licences'],
    '5.2': ['procedures'],
    '5.4': ['insurance'],
    '6.1': ['competence', 'credentials', 'training'],
    '6.2': ['memos', 'faults', 'clientCare'],
    '6.4': ['documents', 'procedures'],
    '7.1': ['screening', 'credentials'],
    '7.2.1': ['conduct'],
    '7.2.3': ['arms', 'vault'],
    '8.1': ['training', 'credentials', 'competence'],
    '8.2': ['competence'],
    '8.3-8.5': ['competence', 'training'],
    '8.6': ['training'],
    '9.1': ['contracts'],
    '9.2': ['contracts'],
    '9.3': ['contracts', 'licences', 'insurance'],
    '9.4': ['contracts'],
    '9.5.1': ['instructions'],
    '10': ['reviews', 'findings'],
    '2:4': ['screening'],
    '2:5.1': ['screening'],
    '2:5.2': ['screening'],
    '2:5.3': ['screening'],
    '2:5.4': ['screening'],
    '2:5.5-5.6': ['screening'],
  },
  ISO18788: {
    '4.1-4.2': ['foundation', 'obligations'],
    '4.3-4.4': ['foundation', 'procedures'],
    '5.1-5.2': ['foundation', 'memos'],
    '5.3': ['procedures'],
    '6.1': ['contracts', 'obligations'],
    '6.1.2': ['licences', 'obligations'],
    '6.2': ['objectives'],
    '7.1': ['roster', 'purchases'],
    '7.2': ['screening', 'competence', 'credentials', 'training'],
    '7.3': ['conduct', 'meetings'],
    '7.4': ['memos', 'speakUp', 'clientCare'],
    '7.5': ['documents', 'procedures'],
    '8.1': ['instructions', 'roster', 'attendance', 'patrol'],
    '8 (conduct)': ['conduct', 'speakUp'],
    '8 (force and weapons)': ['arms', 'vault', 'credentials'],
    '8 (incidents)': ['cases'],
    '8 (emergencies)': ['continuity'],
    '8 (subcontractors)': ['suppliers', 'purchases'],
    '9.1': ['clientCare', 'objectives', 'siteVisits'],
    '9.2': ['audits', 'findings'],
    '9.3': ['reviews'],
    '10': ['findings', 'faults', 'improvements'],
  },
  ISO27001: {
    '4.1-4.2': ['foundation', 'pdpa'],
    '4.3': ['foundation'],
    '5.1-5.2': ['documents', 'memos'],
    '5.3': ['procedures'],
    '6.1.2-6.1.3': ['obligations'],
    '6.2': ['objectives'],
    '7.2-7.3': ['training', 'conduct'],
    '7.5': ['documents', 'procedures'],
    '8.1': ['itTickets'],
    '9.1': ['itTickets', 'itAccess'],
    '9.2': ['audits', 'findings'],
    '9.3': ['reviews'],
    '10': ['findings', 'improvements'],
    'A.5.9': ['itAssets'],
    'A.5.15-5.18': ['itAccess'],
    'A.5.19-5.22': ['suppliers', 'purchases'],
    'A.5.24-5.28': ['itTickets', 'pdpa'],
    'A.5.29-5.30': ['continuity'],
    'A.5.31-5.34': ['pdpa', 'obligations'],
    'A.6.1-6.3': ['screening', 'conduct', 'training'],
    'A.7': ['itAssets'],
    'A.8.13-8.16': ['continuity'],
  },
  ISO45001: {
    '4.1-4.2': ['foundation', 'obligations'],
    '4.3-4.4': ['foundation', 'procedures'],
    '5.1-5.2': ['documents', 'memos'],
    '5.3': ['procedures'],
    '5.4': ['meetings'],
    '6.1.2': ['osh', 'contracts'],
    '6.1.3': ['obligations'],
    '6.2': ['objectives'],
    '7.2-7.3': ['competence', 'training', 'meetings'],
    '7.4': ['memos', 'meetings'],
    '7.5': ['documents', 'procedures'],
    '8.1': ['roster', 'osh'],
    '8.1.4': ['suppliers', 'purchases'],
    '8.2': ['continuity'],
    '9.1': ['osh', 'injuries', 'obligations'],
    '9.2': ['audits', 'findings'],
    '9.3': ['reviews'],
    '10.2': ['cases', 'injuries', 'findings'],
    '10.3': ['improvements'],
  },
};

export function sourcesFor(standard: QmsStandardCode, ref: string): IsoSourceId[] {
  return CLAUSE_SOURCES[standard]?.[ref] ?? [];
}

/** The workflows whose procedures belong with a clause: the workflows that make the clause's records. */
export function proceduresFor(standard: QmsStandardCode, ref: string): CatalogueWorkflow[] {
  const codes = new Set(sourcesFor(standard, ref).flatMap((s) => ISO_SOURCES[s].workflows));
  return WORKFLOW_CATALOGUE.filter((w) => codes.has(w.code));
}

// ---------- Reading the records ----------

export interface IsoFound {
  source: IsoSourceId;
  label: string;
  /** null = not known (the database part is not installed, or the records are behind a wall this person cannot read). */
  count: number | null;
  detail: string;
  /** A few record numbers and dates, never a person's name. Empty for counts-only sources. */
  samples: string[];
  screen: { view: string; tab?: string };
  group: boolean;
}

type Got = { count: number; detail: string; samples?: string[] };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const day = (v: unknown) => (typeof v === 'string' ? v.slice(0, 10) : '');

/**
 * Reads each source once for one company and period. Each read goes through the person's own store (a department
 * wall still holds); a source that is not installed or cannot be read shows as not known, never as none.
 */
export async function readIsoSources(
  store: Store,
  companyId: Id,
  from: IsoDate,
  to: IsoDate,
  wanted: IsoSourceId[],
): Promise<Record<string, IsoFound>> {
  const inP = (v: unknown) => {
    const d = day(v);
    return !!d && d >= from && d <= to;
  };
  const weekFrom = addDays(to, -6) > from ? addDays(to, -6) : from;
  const beforeEnd = addDays(to, 1);
  const has = async (t: TableName) => !store.hasTable || (await store.hasTable(t));
  const list = async <T extends TableName>(t: T, filter: Filter<T> = {}, range?: Range<T>): Promise<Row<T>[]> => {
    if (!(await has(t))) throw new Error('not installed');
    return store.list(t, filter, range);
  };
  const co = { companyId } as { companyId: Id } as never;

  const readers: Record<IsoSourceId, () => Promise<Got>> = {
    foundation: async () => {
      const items = await list('qmsFoundation');
      const live = items.filter((i) => i.status === 'approved' || i.status === 'active');
      const agreed = (k: string) => live.filter((i) => i.kind === k).length;
      return {
        count: live.length,
        detail: `Scope agreed: ${agreed('scope') ? 'yes' : 'no'}; policy agreed: ${agreed('policy') ? 'yes' : 'no'}; ${plural(live.filter((i) => i.kind === 'process').length, 'process', 'processes')} mapped; ${plural(live.filter((i) => i.kind === 'issue').length, 'issue')}; ${plural(live.filter((i) => i.kind === 'party').length, 'interested party', 'interested parties')}.`,
      };
    },
    objectives: async () => {
      const o = (await list('qmsItems')).filter((i) => i.kind === 'objective' && i.status !== 'retired');
      return {
        count: o.length,
        detail: `${o.filter((i) => i.status === 'done').length} reached; ${o.filter((i) => (i.progress ?? []).some((p) => inP(p.on))).length} with progress recorded in the period.`,
        samples: o.slice(0, 3).map((i) => i.title),
      };
    },
    documents: async () => {
      const d = (await list('qmsItems')).filter((i) => i.kind === 'document');
      const inForce = d.filter((i) => i.status === 'approved');
      return {
        count: inForce.length,
        detail: `${plural(inForce.length, 'document')} in force; ${plural(d.filter((i) => i.status === 'draft').length, 'version')} waiting for approval.`,
        samples: inForce.slice(0, 3).map((i) => `${i.code} v${i.version}`),
      };
    },
    reviews: async () => {
      const r = (await list('qmsItems')).filter((i) => i.kind === 'review' && inP(i.heldOn));
      return {
        count: r.length,
        detail: `${r.filter((i) => i.status === 'approved').length} agreed by the CEO; ${r.reduce((n, i) => n + (i.decisions?.length ?? 0), 0)} decisions recorded.`,
        samples: r.slice(0, 3).map((i) => `Review held ${i.heldOn}`),
      };
    },
    procedures: async () => ({
      count: WORKFLOW_CATALOGUE.length,
      detail: `${plural(WORKFLOW_CATALOGUE.length, 'workflow procedure')} written by Prima from its workflows (${WORKFLOW_CATALOGUE_CHECKED}); ${plural(Object.keys(RULES).length, 'rule')} listed with owner, approver and records kept.`,
    }),
    contracts: async () => {
      const c = await list('contracts', co);
      const reviews = c.flatMap((x) => x.reviews ?? []).filter((r) => inP(r.doneAt));
      return {
        count: c.length,
        detail: `${plural(c.filter((x) => inP(x.startOn)).length, 'contract')} started in the period; ${plural(c.filter((x) => x.state === 'active').length, 'active contract')}; ${plural(reviews.length, 'contract review step')} done in the period.`,
        samples: c
          .filter((x) => inP(x.startOn) || x.state === 'active')
          .slice(0, 3)
          .map((x) => `${x.ref} from ${x.startOn}`),
      };
    },
    instructions: async () => {
      const s = await list('sites', co);
      const signed = s.filter((x) => x.instructions?.clientSigned);
      return {
        count: signed.length,
        detail: `${signed.length} of ${plural(s.length, 'site')} have assignment instructions signed by the client.`,
        samples: signed.slice(0, 3).map((x) => x.code),
      };
    },
    clientCare: async () => {
      const a = await list('clientAccounts', co);
      const reports = a.flatMap((x) => x.reports ?? []).filter((r) => inP(r.at)).length;
      const ratings = a.flatMap((x) => x.ratings ?? []).filter((r) => inP(r.at));
      const acks = a.flatMap((x) => x.workAcks ?? []).filter((r) => inP(r.at)).length;
      const complaints = a.flatMap((x) => x.complaints ?? []).filter((r) => inP(r.at)).length;
      const avg = ratings.length ? (ratings.reduce((n, r) => n + r.score, 0) / ratings.length).toFixed(1) : '-';
      return {
        count: reports + ratings.length + acks + complaints,
        detail: `${plural(reports, 'client report')} sent; ${plural(ratings.length, 'satisfaction rating')} (average ${avg} of 5); ${plural(acks, 'signed work acknowledgement')}; ${plural(complaints, 'complaint')} recorded.`,
      };
    },
    roster: async () => {
      const s = (await list('shifts', co, { field: 'date', from: weekFrom, before: beforeEnd })).filter((x) => x.status === 'published');
      return { count: s.length, detail: `${plural(s.length, 'published shift')} from ${weekFrom} to ${to}.` };
    },
    attendance: async () => {
      const a = await list('attendance', co, { field: 'clockIn', from: weekFrom, before: beforeEnd });
      return {
        count: a.length,
        detail: `${plural(a.length, 'clock-in')} from ${weekFrom} to ${to}; ${a.filter((x) => x.locked).length} locked by the supervisor.`,
      };
    },
    patrol: async () => {
      const s = await list('scans', co, { field: 'at', from: weekFrom, before: beforeEnd });
      return { count: s.length, detail: `${plural(s.length, 'checkpoint scan')} from ${weekFrom} to ${to}.` };
    },
    cases: async () => {
      const c = (await list('cases', co)).filter((x) => inP(x.openedAt));
      return {
        count: c.length,
        detail: `${plural(c.length, 'case')} opened in the period; ${c.filter((x) => x.status === 'closed' || x.status === 'resolved').length} resolved or closed.`,
        samples: c.slice(0, 3).map((x) => `${x.ref} ${x.type} ${day(x.openedAt)}`),
      };
    },
    faults: async () => {
      const f = (await list('qmsNonconformities', co)).filter((x) => inP(x.detectedOn));
      return {
        count: f.length,
        detail: `${plural(f.length, 'service fault')} found in the period; ${f.filter((x) => x.status === 'closed').length} closed; ${f.filter((x) => x.rootCause).length} with a root cause.`,
        samples: f.slice(0, 3).map((x) => `${x.ref} ${x.detectedOn}`),
      };
    },
    findings: async () => {
      const f = (await list('actFindings', co)).filter((x) => inP(x.raisedAt));
      return {
        count: f.length,
        detail: `${plural(f.length, 'finding')} raised in the period; ${f.filter((x) => x.status === 'closed').length} closed after ACT checked the fix.`,
        samples: f.slice(0, 3).map((x) => `${x.ref} ${x.area} ${x.status}`),
      };
    },
    audits: async () => {
      const a = (await list('actAudits', co)).filter((x) => inP(x.doneOn));
      return {
        count: a.length,
        detail: `${plural(a.length, 'audit')} done in the period; ${a.filter((x) => x.result === 'findings').length} with findings.`,
        samples: a.slice(0, 3).map((x) => `${x.area} ${x.doneOn}`),
      };
    },
    improvements: async () => {
      const i = (await list('actImprovements')).filter((x) => inP(x.createdAt));
      return {
        count: i.length,
        detail: `${plural(i.length, 'improvement')} started in the period; ${i.filter((x) => x.result).length} with a result.`,
        samples: i.slice(0, 3).map((x) => x.ref),
      };
    },
    competence: async () => {
      const a = (await list('compAssessments', co)).filter((x) => inP(x.assessedOn));
      return {
        count: a.length,
        detail: `${plural(a.length, 'assessment')} in the period; ${a.filter((x) => x.result === 'competent').length} competent; ${a.filter((x) => x.afterTraining).length} checking that training worked.`,
      };
    },
    credentials: async () => {
      const c = await list('credentials', co);
      const valid = c.filter((x) => !x.expiresOn || x.expiresOn >= to).length;
      return {
        count: c.length,
        detail: `${plural(c.length, 'licence or certificate', 'licences and certificates')} on file; ${valid} in date on ${to}; ${c.length - valid} expired.`,
      };
    },
    training: async () => {
      const t = (await list('staffTraining', co)).filter((x) => inP(x.from));
      return {
        count: t.length,
        detail: `${plural(t.length, 'course')} attended in the period, ${t.reduce((n, x) => n + (x.hours || 0), 0)} hours; ${t.filter((x) => x.certificateRef).length} with a certificate.`,
      };
    },
    screening: async () => {
      const s = await list('hrScreenings', co);
      const decided = s.filter((x) => inP(x.decision?.at));
      return {
        count: decided.length,
        detail: `${plural(decided.length, 'screening case')} decided in the period; ${s.filter((x) => x.repeatDueOn && x.repeatDueOn < to).length} repeat screenings overdue on ${to}.`,
      };
    },
    conduct: async () => {
      const a = (await list('policyAcks', co)).filter((x) => inP(x.at));
      return {
        count: a.length,
        detail: `${plural(a.length, 'acknowledgement')} in the period; ${a.filter((x) => x.method === 'briefing').length} given at a briefing.`,
      };
    },
    suppliers: async () => {
      const s = await list('purSuppliers', co);
      const rated = s.filter((x) =>
        ((x as { performance?: { on: IsoDate }[] }).performance ?? []).some((r) => r.on >= addDays(to, -365) && r.on <= to),
      );
      return {
        count: s.length,
        detail: `${plural(s.length, 'supplier')}; ${rated.length} rated in the 12 months to ${to}; ${s.filter((x) => x.blocked).length} stopped.`,
      };
    },
    purchases: async () => {
      const p = (await list('purRequests', co)).filter((x) => inP(x.at));
      return {
        count: p.length,
        detail: `${plural(p.length, 'purchase')} raised in the period; ${p.filter((x) => (x.quotes?.length ?? 0) >= 3).length} with three quotes; ${p.filter((x) => ['approved', 'ordered', 'received', 'posted'].includes(x.status)).length} approved.`,
        samples: p.slice(0, 3).map((x) => x.ref),
      };
    },
    memos: async () => {
      const m = (await list('memos')).filter((x) => inP(x.publishedAt) && !x.withdrawn);
      return {
        count: m.length,
        detail: `${plural(m.length, 'memo')} published in the period.`,
        samples: m.slice(0, 3).map((x) => `${x.ref ?? ''} ${x.title}`.trim().slice(0, 80)),
      };
    },
    meetings: async () => {
      const m = (await list('meetings')).filter(
        (x) => (x.companyId === companyId || x.companyId === null) && x.status === 'held' && inP(x.start),
      );
      const kinds = [...new Set(m.map((x) => x.kind))];
      return {
        count: m.length,
        detail: `${plural(m.length, 'meeting')} held in the period${kinds.length ? ` (${kinds.join(', ')})` : ''}; ${m.filter((x) => x.minutes).length} with minutes.`,
        samples: m.slice(0, 3).map((x) => `${x.kind} ${day(x.start)}`),
      };
    },
    licences: async () => {
      const l = await list('licences', co);
      return {
        count: l.length,
        detail: `${plural(l.length, 'licence')} on file; ${l.filter((x) => x.expiresOn && x.expiresOn >= to).length} in date on ${to}.`,
        samples: l.slice(0, 3).map((x) => `${x.type} ${x.reference}`),
      };
    },
    insurance: async () => {
      const p = (await list('insurancePolicies', co)).filter((x) => x.status !== 'cancelled');
      return {
        count: p.length,
        detail: `${plural(p.length, 'policy', 'policies')}; ${p.filter((x) => x.expiresOn >= to && x.startsOn <= to).length} in force on ${to}.`,
        samples: p.slice(0, 3).map((x) => `${x.kind} ${x.policyNo}`),
      };
    },
    obligations: async () => {
      const o = await list('grcObligations', co);
      const fresh = o.filter(
        (x) => x.evidence && x.evidence.on <= to && x.evidence.on >= addDays(to, -Math.round((x.everyMonths || 12) * 30.4)),
      );
      return {
        count: o.length,
        detail: `${plural(o.length, 'obligation')} on the register; ${fresh.length} with evidence inside their period.`,
        samples: o.slice(0, 3).map((x) => x.title.slice(0, 80)),
      };
    },
    itAssets: async () => {
      const a = (await list('itAssets')).filter((x) => x.ownerId === companyId);
      return {
        count: a.length,
        detail: `${plural(a.length, 'device')} on the register; ${a.filter((x) => x.lastCheckedOn && x.lastCheckedOn >= addDays(to, -365)).length} checked in the last 12 months.`,
        samples: a.slice(0, 3).map((x) => `${x.tag} ${x.kind}`),
      };
    },
    itTickets: async () => {
      const t = (await list('itTickets')).filter((x) => inP(x.at));
      return {
        count: t.length,
        detail: `${plural(t.length, 'ticket')} raised in the period; ${t.filter((x) => x.status === 'resolved').length} resolved; ${t.filter((x) => x.confirmedAt).length} confirmed by the requester.`,
        samples: t.slice(0, 3).map((x) => x.ref),
      };
    },
    itAccess: async () => {
      const r = (await list('itAccessRequests')).filter((x) => inP(x.decidedAt));
      return {
        count: r.length,
        detail: `${plural(r.length, 'access request')} decided in the period; ${r.filter((x) => x.action === 'remove').length} removals.`,
        samples: r.slice(0, 3).map((x) => `${x.ref} ${x.action} ${x.status}`),
      };
    },
    pdpa: async () => {
      const req = (await list('pdpaRequests', co)).filter((x) => inP(x.receivedOn));
      const cases = (await list('pdpaCases')).filter((x) => (x.companyId === companyId || x.companyId === null) && inP(x.openedAt));
      return {
        count: req.length + cases.length,
        detail: `${plural(req.length, 'data request')} received in the period (${req.filter((x) => x.status !== 'open').length} answered); ${plural(cases.length, 'PDPA case')} opened.`,
        samples: req.slice(0, 3).map((x) => `${x.ref} ${x.kind}`),
      };
    },
    continuity: async () => {
      const sys = await list('bcmSystems');
      const drills = (await list('bcmDrills')).filter((x) => inP(x.on));
      return {
        count: sys.length + drills.length,
        detail: `${plural(sys.length, 'critical system')} with recovery times and copies; ${plural(drills.length, 'drill')} held in the period.`,
        samples: drills.slice(0, 3).map((x) => `${x.playbookId} ${x.on}`),
      };
    },
    osh: async () => {
      const a = await list('oshAssessments', co);
      const inPeriod = a.filter((x) => inP(x.assessedOn));
      return {
        count: inPeriod.length,
        detail: `${plural(inPeriod.length, 'assessment')} in the period; ${a.filter((x) => x.nextReviewOn < to).length} past their review date on ${to}.`,
        samples: inPeriod.slice(0, 3).map((x) => `${x.controlsRef} ${x.assessedOn}`),
      };
    },
    injuries: async () => {
      const c = (await list('socsoClaims', co)).filter((x) => inP(x.incidentAt));
      return {
        count: c.length,
        detail: `${plural(c.length, 'injury', 'injuries')} reported in the period; ${c.filter((x) => x.reportedAt).length} sent to PERKESO.`,
      };
    },
    arms: async () => {
      const m = (await list('armsMovements', co)).filter((x) => inP(x.issuedAt));
      return {
        count: m.length,
        detail: `${plural(m.length, 'firearm issue')} in the period; ${m.filter((x) => x.returnedAt).length} returned; ${m.filter((x) => x.issueCheck === 'rfid').length} checked by RFID scan.`,
      };
    },
    vault: async () => {
      const e = (await list('vaultEvents', co)).filter((x) => inP(x.at));
      return {
        count: e.length,
        detail: `${plural(e.length, 'vault event')} in the period; ${e.filter((x) => x.kind === 'DOOR_FORCED').length} forced; ${e.filter((x) => x.kind === 'ACCESS_DENIED').length} access denied.`,
      };
    },
    siteVisits: async () => {
      const v = (await list('siteVisits', co)).filter((x) => inP(x.startedAt));
      return {
        count: v.length,
        detail: `${plural(v.length, 'site visit')} in the period; ${v.filter((x) => x.findings).length} with findings written.`,
        samples: v.slice(0, 3).map((x) => `${day(x.startedAt)} ${x.purpose}`.slice(0, 80)),
      };
    },
    inspections: async () => {
      const i = (await list('clientInspections', co)).filter((x) => inP(x.date));
      return {
        count: i.length,
        detail: `${plural(i.length, 'inspection')} in the period.`,
        samples: i.slice(0, 3).map((x) => `${x.ref} ${x.date}`),
      };
    },
    speakUp: async () => {
      const r = (await list('whistleReports')).filter((x) => (x.companyId === companyId || x.companyId === null) && inP(x.at));
      return {
        count: r.length,
        detail: `${plural(r.length, 'report')} received in the period; ${r.filter((x) => x.closedAt).length} closed.`,
      };
    },
  };

  const out: Record<string, IsoFound> = {};
  for (const id of [...new Set(wanted)]) {
    const src = ISO_SOURCES[id];
    const base = { source: id, label: src.label, screen: src.screen, group: !!src.group };
    try {
      const got = await readers[id]();
      out[id] = {
        ...base,
        count: got.count,
        detail: got.detail,
        samples: src.countsOnly ? [] : (got.samples ?? []).map((x) => String(x).slice(0, 100)),
      };
    } catch {
      out[id] = {
        ...base,
        count: null,
        detail: 'Not known: this part of Prima is not switched on yet, or these records are kept by another department.',
        samples: [],
      };
    }
  }
  return out;
}

// ---------- Procedures written from the workflows ----------

export interface IsoProcedure {
  code: string;
  docCode: string;
  title: string;
  area: string;
  /** Who owns the procedure, by job title (the area's head). */
  ownerTitle: string;
  purpose: string;
  startedBy: string;
  trigger: string;
  responsibilities: string[];
  steps: { no: number; who: string; what: string }[];
  waysBack: { who: string; what: string }[];
  proof: string;
  records: string;
  rules: { id: string; label: string; source: string }[];
  screens: string[];
  status: string;
  note: string;
}

const STATUS_TEXT: Record<CatalogueWorkflow['status'], string> = {
  built: 'In use in Prima.',
  install: 'Built in Prima; its database part is waiting to be switched on.',
  partial: 'Partly in Prima; the rest is done outside Prima as the note says.',
  off: 'Built but switched off until the owner says go.',
};

/** The head who owns each area's procedures (by job title). */
export const PROCEDURE_OWNER: Record<string, string> = {
  ops: 'Operations Director',
  com: 'Chief Operating Officer',
  hr: 'HR Director',
  pay: 'HR Director',
  fwm: 'Foreign Worker Manager',
  spo: 'Arms Control Manager',
  fin: 'Finance Director',
  it: 'IT Manager',
  pur: 'Procurement Executive',
  am: 'Asset Director',
  ca: 'Chief of Staff',
  act: 'ACT Director',
  int: 'ACT Director',
  org: 'Chief of Staff',
  all: 'Chief of Staff',
};

const RULE_BY_ID = new Map(Object.values(RULES).map((r) => [r.id, r]));

/** One workflow's procedure, written from the catalogue: nothing typed by hand, nothing invented. */
export function procedureFor(w: CatalogueWorkflow): IsoProcedure {
  const area = WORKFLOW_AREAS.find(([id]) => id === w.area)?.[1] ?? w.area;
  return {
    code: w.code,
    docCode: `SOP-${w.code}`,
    title: w.name,
    area,
    ownerTitle: PROCEDURE_OWNER[w.area] ?? 'Chief of Staff',
    purpose: `How ${w.name.charAt(0).toLowerCase()}${w.name.slice(1)} is done in the group, step by step, so the result is the same whoever does it.`,
    startedBy: w.by,
    trigger: w.trigger,
    responsibilities: [...new Set(w.steps.map(([who]) => who).concat(w.waysBack.map(([who]) => who)))],
    steps: w.steps.map(([who, what], i) => ({ no: i + 1, who, what })),
    waysBack: w.waysBack.map(([who, what]) => ({ who, what })),
    proof: w.proof,
    records: w.output,
    rules: w.rules.map((id) => {
      const r = RULE_BY_ID.get(id);
      return { id, label: r?.label ?? 'Unknown', source: r ? String(r.source).slice(0, 300) : 'Rule not found in Prima.' };
    }),
    screens: w.screens,
    status: STATUS_TEXT[w.status],
    note: w.note,
  };
}

export function allProcedures(): IsoProcedure[] {
  return WORKFLOW_CATALOGUE.map(procedureFor);
}

/** The procedure as plain text, for a controlled document version (the body holds at most 4,000 characters). */
export function procedureText(s: IsoProcedure, max = 4000): string {
  const lines = [
    `${s.docCode}: ${s.title}`,
    `Purpose: ${s.purpose}`,
    `Started by: ${s.startedBy}. When: ${s.trigger}`,
    ...s.steps.map((x) => `${x.no}. ${x.who}: ${x.what}`),
    ...(s.waysBack.length ? ['Ways back:', ...s.waysBack.map((x) => `- ${x.who}: ${x.what}`)] : []),
    `Proof: ${s.proof}`,
    `Records kept: ${s.records}`,
    ...(s.rules.length ? [`Rules: ${s.rules.map((r) => `${r.id} (${r.label})`).join(', ')}`] : []),
    `Written by Prima from its workflows (${WORKFLOW_CATALOGUE_CHECKED}).`,
  ];
  const text = lines.join('\n');
  return text.length <= max ? text : `${text.slice(0, max - 60)}\n... (full text in the Procedures download)`;
}

// ---------- The pack and its download ----------

export interface IsoPackClause {
  requirementId: Id;
  standard: QmsStandardCode;
  standardName: string;
  edition: string;
  ref: string;
  title: string;
  ownerTitle: string;
  state: string;
  stateLabel: string;
  linked: { label: string; kind: string; ref: string; checked: boolean | null }[];
  found: IsoFound[];
  procedures: { code: string; docCode: string; title: string }[];
}

export interface IsoPack {
  companyId: Id;
  companyName: string;
  from: IsoDate;
  to: IsoDate;
  standards: { code: QmsStandardCode; name: string }[];
  madeAt: string;
  madeBy: string;
  catalogueChecked: string;
  clauses: IsoPackClause[];
  procedures: IsoProcedure[];
  totals: { clauses: number; withRecords: number; noAutoSource: number; notKnown: number; checked: number };
}

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const PACK_CSS =
  'body{font:14px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#1d1d1f;max-width:960px;margin:24px auto;padding:0 16px}h1{font-size:24px}h2{font-size:19px;margin-top:32px;border-bottom:1px solid #ccc;padding-bottom:4px}h3{font-size:16px;margin:20px 0 4px}table{border-collapse:collapse;width:100%;margin:6px 0}td,th{border:1px solid #ccc;padding:4px 6px;text-align:left;vertical-align:top}th{background:#f2f2f2}.muted{color:#666}.note{background:#fff7e0;border:1px solid #e0c060;padding:8px;border-radius:4px}section{page-break-inside:avoid}.sop{page-break-before:always}';

const page = (title: string, body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${PACK_CSS}</style></head><body>\n${body}\n</body></html>`;

function sopSection(s: IsoProcedure, checked: string, pageBreak: boolean): string {
  return `<section${pageBreak ? ' class="sop"' : ''}><h2>${esc(s.docCode)}: ${esc(s.title)}</h2>
<p class="muted">${esc(s.area)} · ${esc(s.status)} Written by Prima from its workflows (${esc(checked)}).</p>
<p><b>Purpose.</b> ${esc(s.purpose)}</p>
<p><b>Started by.</b> ${esc(s.startedBy)}. <b>When.</b> ${esc(s.trigger)}</p>
<p><b>Responsibilities.</b> ${s.responsibilities.map(esc).join('; ')}</p>
<table><tr><th>#</th><th>Who</th><th>What they do</th></tr>${s.steps.map((x) => `<tr><td>${x.no}</td><td>${esc(x.who)}</td><td>${esc(x.what)}</td></tr>`).join('')}</table>
${s.waysBack.length ? `<p><b>Ways back.</b></p><table><tr><th>Who</th><th>What</th></tr>${s.waysBack.map((x) => `<tr><td>${esc(x.who)}</td><td>${esc(x.what)}</td></tr>`).join('')}</table>` : ''}
<p><b>Proof.</b> ${esc(s.proof)}</p><p><b>Records kept.</b> ${esc(s.records)}</p>
${s.rules.length ? `<p><b>Rules.</b></p><table><tr><th>Rule</th><th>Label</th><th>Source</th></tr>${s.rules.map((r) => `<tr><td>${esc(r.id)}</td><td>${esc(r.label)}</td><td>${esc(r.source)}</td></tr>`).join('')}</table>` : ''}
${s.note ? `<p class="muted">${esc(s.note)}</p>` : ''}</section>`;
}

/** The pack as one self-contained page for the auditor (prints to PDF from the browser). */
export function isoPackHtml(p: IsoPack): string {
  const byStd = p.standards.map((s) => ({ s, rows: p.clauses.filter((c) => c.standard === s.code) })).filter((x) => x.rows.length);
  const clause = (c: IsoPackClause) => `<section><h3>${esc(c.ref)} ${esc(c.title)}</h3>
<p class="muted">Owner: ${esc(c.ownerTitle)} · Register state: <b>${esc(c.stateLabel)}</b></p>
${c.found.length ? `<table><tr><th>Records Prima found</th><th>Count</th><th>What</th><th>Examples</th></tr>${c.found.map((f) => `<tr><td>${esc(f.label)}${f.group ? ' (group-wide)' : ''}</td><td>${f.count === null ? 'Not known' : f.count}</td><td>${esc(f.detail)}</td><td>${f.samples.map(esc).join('<br>')}</td></tr>`).join('')}</table>` : '<p class="muted">No automatic source: ACT links the evidence by hand.</p>'}
${c.linked.length ? `<table><tr><th>Evidence linked in the register</th><th>Reference</th><th>Checked by ACT</th></tr>${c.linked.map((l) => `<tr><td>${esc(l.label)}</td><td>${esc(l.ref)}</td><td>${l.checked === null ? 'Not yet' : l.checked ? 'Yes' : 'Not accepted'}</td></tr>`).join('')}</table>` : ''}
${c.procedures.length ? `<p>Procedures: ${c.procedures.map((x) => `${esc(x.docCode)} ${esc(x.title)}`).join('; ')}</p>` : ''}</section>`;
  return page(
    `ISO pack ${p.companyName} ${p.from} to ${p.to}`,
    `<h1>ISO evidence pack: ${esc(p.companyName)}</h1>
<p>Period ${esc(p.from)} to ${esc(p.to)} · Made by ${esc(p.madeBy)} on ${esc(p.madeAt.slice(0, 16).replace('T', ' '))} · Standards: ${p.standards.map((s) => esc(s.name)).join('; ')}</p>
<p class="note">This pack lists the records Prima keeps for each clause. It is not a statement that the company meets any standard: ACT checks each piece of evidence, and the certification body decides. Counts are read as the person who made the pack, so records behind another department's wall show as not known. People's records (screening, competence, training, injuries, speak-up) are shown as counts only.</p>
<table><tr><th>Clauses</th><th>With records found</th><th>No automatic source</th><th>Not known</th><th>Evidence checked by ACT</th></tr><tr><td>${p.totals.clauses}</td><td>${p.totals.withRecords}</td><td>${p.totals.noAutoSource}</td><td>${p.totals.notKnown}</td><td>${p.totals.checked}</td></tr></table>
${byStd.map(({ s, rows }) => `<h2>${esc(s.name)}</h2>${rows.map(clause).join('\n')}`).join('\n')}
<h2>Procedures</h2><p>${p.procedures.length} procedures follow, one per workflow the clauses above rely on.</p>
${p.procedures.map((x) => sopSection(x, p.catalogueChecked, true)).join('\n')}`,
  );
}

/** Procedures on their own page (one, or the whole list), from the Procedures tab. */
export function proceduresHtml(list: IsoProcedure[]): string {
  return page(
    list.length === 1 ? `${list[0]!.docCode} ${list[0]!.title}` : 'Prima procedures',
    `${list.length > 1 ? `<h1>Prima procedures</h1><p>${list.length} procedures written by Prima from its workflows (${esc(WORKFLOW_CATALOGUE_CHECKED)}). Each is kept in step with how Prima runs the work; a version put under document control is approved by a second person.</p>` : ''}
${list.map((x, i) => sopSection(x, WORKFLOW_CATALOGUE_CHECKED, list.length > 1 && i > 0)).join('\n')}`,
  );
}
