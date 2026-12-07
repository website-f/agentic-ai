import { actsAsOpsDirector, isOgm } from './ops-access';
import { FIN_SUBJECTS } from './finance';
import { finApproverFor } from './finance';
import { isoDate } from './finance';
import { noSecrets } from './finance';
import { requireComment } from './finance';
import { requireReason } from './finance';
import { text } from './finance';
import { RULES } from './rules';
import { BadRequest } from './service';
import { NotFound } from './service';
import type { Store } from './store';
import { dateOf } from './time';
import { AccessDenied, actsAsCoo } from './access';
import { GROUP_EMPLOYER_ID } from './access';
import { isActHead } from './access';
import { centralEmployerName } from './access';
import { isOwnerAdmin } from './access';
import { tenantCompanyIds } from './access';
import type { HomeItem } from './service';
import type { FinRequest } from './types';
import type { FinRequestKind } from './types';
import type { FinRequestStep } from './types';
import type { FinStatus } from './types';
import type { FinSubject } from './types';
import type { Id } from './types';
import type { IsoDate } from './types';
import type { IsoDateTime } from './types';
import type { User } from './types';

export type FinRequestAction = 'head' | 'od' | 'verify' | 'approve' | 'return' | 'resubmit' | 'cancel';

const LABEL: Record<FinSubject, string> = {
  finance: 'Finance',
  operations: 'Operations',
  it: 'IT',
  fwm: 'Foreign Worker Management',
  inventory: 'Procurement & Inventory',
  transport: 'Transport',
  goodwill: 'Goodwill Empire',
};

export const REQUEST_TYPE_SWITCH_ID = 'request-types';
/** The ACT Director's switch for HR's request types; every turn on or off is kept (module request-types-v1). */
export interface RequestTypeSwitch {
  id: typeof REQUEST_TYPE_SWITCH_ID;
  on: boolean;
  history: { on: boolean; by: string; byId: Id; at: IsoDateTime; reason: string }[];
}

/** One field a request type asks for. */
export interface FinRequestKindField {
  key: string;
  label: string;
  /** month = YYYY-MM; date = YYYY-MM-DD; count = a whole number above 0; text = 2 to 200 characters. */
  type: 'month' | 'date' | 'count' | 'text';
}
export interface FinRequestKindDef {
  id: FinRequestKind;
  label: string;
  /** Where it came from in HR's Teams Approvals templates (rule FIN-REQUEST-KINDS). */
  from: string;
  /** The departments it may be filed under; the first is the default. */
  subjects: FinSubject[];
  /** Operations only: the sites it is for, when fixed. */
  sector?: 'government' | 'private';
  fields: FinRequestKindField[];
  /** A short line under the form. */
  hint: string;
}

/**
 * Request types (Fauzan, 28 Nov 2026: "Settle the gap"; rule FIN-REQUEST-KINDS, Unverified until HR's pages are checked).
 * The department decides the chain exactly as before; the JV and loan types are approved by the CEO alone.
 */
export const FIN_REQUEST_KINDS: FinRequestKindDef[] = [
  // A literal list, not FIN_SUBJECTS: finance.ts and this file import each other, so the constant may not exist yet.
  {
    id: 'general',
    label: 'Other payment',
    from: '',
    subjects: ['finance', 'operations', 'it', 'fwm', 'inventory', 'transport', 'goodwill'],
    fields: [],
    hint: 'Anything without its own type.',
  },
  {
    id: 'guard_pay',
    label: 'Guard pay (emolumen pengawal)',
    from: 'Goodwill: Permohonan kelulusan pembayaran emolumen bagi pengawal keselamatan; Sasa Teams: Request payment for private sector payroll',
    subjects: ['goodwill', 'operations'],
    fields: [
      { key: 'month', label: 'Pay month', type: 'month' },
      { key: 'headcount', label: 'Number of guards', type: 'count' },
      { key: 'source', label: 'Payroll source (for example the JA payroll run)', type: 'text' },
    ],
    hint: 'Prima does not work out guard pay; attach the payroll summary. Goodwill for government sites, Operations (private) for private sites.',
  },
  {
    id: 'cleaner_pay',
    label: 'Cleaner pay (emolumen pekerja pembersihan)',
    from: 'Goodwill: Permohonan kelulusan pembayaran emolumen bagi pekerja pembersihan (memo 3 Aug 2026)',
    subjects: ['goodwill'],
    fields: [
      { key: 'month', label: 'Pay month', type: 'month' },
      { key: 'headcount', label: 'Number of cleaners', type: 'count' },
      { key: 'sites', label: 'Sites or contract', type: 'text' },
    ],
    hint: "Attach the cleaners' attendance and pay summary.",
  },
  {
    id: 'ops_fuel',
    label: 'Operations fuel (tuntutan bahan api operasi)',
    from: 'Goodwill: Tuntutan perbelanjaan bahan api operasi (policy FIN/POL/OPS 001 draft); Sasa Teams / Logistic: Fuel operational expenditure, site management',
    subjects: ['goodwill', 'operations', 'transport'],
    fields: [
      { key: 'month', label: 'Month', type: 'month' },
      { key: 'vehicles', label: 'Vehicles or sites', type: 'text' },
    ],
    hint: 'Attach the fuel receipts and the trip or site list. Staff fuel for their own claims stays in Claims.',
  },
  {
    id: 'ops_claim',
    label: 'Operations claim (state office or private sector)',
    from: 'Goodwill: Permohonan tuntutan operasi negeri; Sasa Teams: Private sector operational claim approval',
    subjects: ['goodwill', 'operations'],
    fields: [
      { key: 'month', label: 'Month', type: 'month' },
      { key: 'office', label: 'State office, project or site', type: 'text' },
    ],
    hint: 'Claims and project costs of running a state office or private sites.',
  },
  {
    id: 'vehicle_service',
    label: 'Company vehicle servicing',
    from: 'Logistic / Goodwill / Sasa Teams: Tuntutan bagi servis kenderaan milik syarikat; Payment for vehicle servicing and maintenance (memo 6 Aug 2026)',
    subjects: ['transport', 'goodwill', 'operations'],
    fields: [
      { key: 'vehicle', label: 'Vehicle number', type: 'text' },
      { key: 'workshop', label: 'Workshop', type: 'text' },
      { key: 'serviceOn', label: 'Service date', type: 'date' },
    ],
    hint: 'Attach the workshop quotation or invoice. Record the service in Fleet too.',
  },
  {
    id: 'asset_cover',
    label: 'Asset maintenance, insurance or bond',
    from: 'Finance: Asset maintenance, insurance & bond approval workflow, submission by HQ (memo 24 Aug 2026)',
    subjects: ['finance'],
    fields: [
      { key: 'item', label: 'Asset, policy or bond', type: 'text' },
      { key: 'until', label: 'Covers until', type: 'date' },
    ],
    hint: 'Attach the quotation, renewal notice or bond letter.',
  },
  {
    id: 'hostel_transit',
    label: 'Hostel transit refund (FWM, Operations Director, COO)',
    from: 'FWM: Reimbursement payment for hostel transit purpose, request by HQ, approver FWM, En Azri, En Fauzan (memo 31 Jul 2026)',
    subjects: ['fwm'],
    fields: [
      { key: 'hostel', label: 'Hostel or lodging', type: 'text' },
      { key: 'from', label: 'First night', type: 'date' },
      { key: 'to', label: 'Last night', type: 'date' },
      { key: 'workers', label: 'Number of workers', type: 'count' },
    ],
    hint: 'For workers in transit (arrival, transfer or return). Attach the receipt and the worker list. The FWM Manager, then the Operations Director approve; Finance checks; the COO gives the final approval.',
  },
  {
    id: 'jv_expense',
    label: 'Joint venture project expense (CEO approves)',
    from: 'JV or Loan / Finance: Payment approval for expenses (joint venture project), solely Fauzan as approver',
    subjects: ['finance'],
    fields: [{ key: 'project', label: 'Joint venture project', type: 'text' }],
    hint: 'Finance checks the calculation; only the CEO approves.',
  },
  {
    id: 'loan_disbursement',
    label: 'Loan disbursement (COO approves)',
    from: 'JV or Loan / Finance: Approval for loan disbursement (manager), solely En Fauzan as approver (memo 3 Sep 2026)',
    subjects: ['finance'],
    fields: [
      { key: 'borrower', label: 'Borrower', type: 'text' },
      { key: 'agreement', label: 'Loan agreement reference', type: 'text' },
    ],
    hint: 'Finance checks the calculation against the agreement; the COO gives the final approval.',
  },
];

export function finRequestKindOf(r: Pick<FinRequest, 'kind'>): FinRequestKindDef {
  return FIN_REQUEST_KINDS.find((k) => k.id === (r.kind ?? 'general')) ?? FIN_REQUEST_KINDS[0];
}
/** JV expenses: the CEO alone gives the final approval. */
export function finRequestCeoOnly(r: Pick<FinRequest, 'kind'>): boolean {
  return RULES.financeRequestKinds.value.ceoOnlyKinds.includes(r.kind ?? 'general');
}

/** Loan disbursements and hostel transit refunds: the COO (or the CEO) gives the final approval (Fauzan, 2 Dec 2026). */
export function finRequestCooFinal(r: Pick<FinRequest, 'kind'>): boolean {
  return RULES.financeRequestKinds.value.cooKinds.includes(r.kind ?? 'general');
}

/** Hostel transit refunds: after the FWM Manager, the Operations Director approves (Fauzan, 28 Nov 2026). */
export function finRequestNeedsOd(r: Pick<FinRequest, 'kind'>): boolean {
  return RULES.financeRequestKinds.value.odKinds.includes(r.kind ?? 'general');
}

/** Who heads the department a request belongs to; null = no department step (Finance). */
export function finRequestHeadFits(user: User, r: Pick<FinRequest, 'subject' | 'sector'>): boolean {
  if (user.role !== 'pwvsb_officer' && user.role !== 'director') return false;
  switch (r.subject) {
    case 'operations':
      return r.sector === 'government' ? isOgm(user) : actsAsOpsDirector(user);
    case 'inventory':
    case 'goodwill':
      return isOgm(user);
    case 'it':
      return user.department === 'it' && user.itRole === 'manager';
    case 'fwm':
      return user.department === 'fwm' && user.fwmRole === 'manager';
    case 'transport':
      return user.department === 'transport' && !user.financeRole;
    default:
      return false;
  }
}
/** Whether the Payment requests screen belongs in this person's menu: a department head, a Finance checker, or a final approver. */
export function finRequestInMenu(user: User): boolean {
  if (user.integration) return false;
  // The ACT Director holds the request types switch (Fauzan, 28 Nov 2026).
  if (isActHead(user)) return true;
  if (user.role === 'company_manager') return true;
  if (
    (['operations', 'inventory', 'it', 'fwm', 'transport'] as FinSubject[]).some(
      (subject) => finRequestHeadFits(user, { subject, sector: 'government' }) || finRequestHeadFits(user, { subject, sector: 'private' }),
    )
  )
    return true;
  if (
    user.role === 'pwvsb_officer' &&
    (user.leadership === 'finance_director' ||
      (user.department === 'finance' && (user.financeRole === 'leader' || user.financeRole === 'deputy')))
  )
    return true;
  return (user.opsTier === 'ceo' || actsAsCoo(user)) && (user.role === 'director' || user.role === 'pwvsb_officer');
}
export function finRequestHasHead(subject: FinSubject): boolean {
  return ['operations', 'inventory', 'goodwill', 'it', 'fwm', 'transport'].includes(subject);
}
const HEAD_NAME: Partial<Record<FinSubject, string>> = {
  inventory: 'Operations General Manager',
  goodwill: 'Operations General Manager',
  it: 'IT Manager',
  fwm: 'FWM Manager',
  transport: 'Head of Transport',
};
export function finRequestHeadName(r: Pick<FinRequest, 'subject' | 'sector'>): string | null {
  if (!finRequestHasHead(r.subject)) return null;
  if (r.subject === 'operations')
    return r.sector === 'government' ? 'Operations General Manager (government)' : 'Operations Director (private)';
  return HEAD_NAME[r.subject] ?? null;
}

const isCeo = (u: User) => u.opsTier === 'ceo' && (u.role === 'director' || u.role === 'pwvsb_officer');
const isCoo = (u: User) => actsAsCoo(u) && u.role === 'pwvsb_officer';
const isFd = (u: User) => u.role === 'pwvsb_officer' && u.leadership === 'finance_director';
const finChecker = (u: User, f: FinStatus) =>
  isFd(u) ||
  (u.role === 'pwvsb_officer' &&
    u.department === 'finance' &&
    u.financeTeam === f.team &&
    (u.financeRole === 'leader' || u.financeRole === 'deputy'));
/** The final approver: the COO or the CEO for the COO's departments; the Finance Director or the CEO for Finance. */
export function finRequestFinalFits(u: User, subject: FinSubject, kind?: FinRequestKind): boolean {
  if (finRequestCeoOnly({ kind })) return isCeo(u);
  if (finRequestCooFinal({ kind })) return isCoo(u) || isCeo(u);
  return finApproverFor(subject) === 'coo' ? isCoo(u) || isCeo(u) : isFd(u) || isCeo(u);
}
function finalName(r: Pick<FinRequest, 'subject' | 'kind'>): string {
  if (finRequestCeoOnly(r)) return 'CEO';
  if (finRequestCooFinal(r)) return 'COO or CEO';
  return finApproverFor(r.subject) === 'coo' ? 'COO or CEO' : 'Finance Director or CEO';
}
const headFits = (u: User, companyId: Id) => u.role === 'company_manager' && u.companyIds.includes(companyId);
/**
 * Who submits payment requests, HQ templates included (Fauzan, 29 Nov 2026: "Company leader or the person needed"):
 * the company head, or a person the company head named as a submitter for that company. Office P78: the owner (master
 * administrator) may also create one for any company; the creator never approves it (actedIds).
 */
const creatorFits = (u: User, f: FinStatus) =>
  !u.integration && (headFits(u, f.companyId) || (f.requestSubmitters ?? []).some((x) => x.userId === u.id) || isOwnerAdmin(u));

/** Everyone who did a step on this round of the request (since the last resubmission), and the creator. */
function actedIds(r: FinRequest): Id[] {
  const ids = [r.created.byId];
  for (const s of r.steps) {
    if (s.step === 'resubmitted' || s.step === 'returned') ids.length = 1;
    else ids.push(s.byId);
  }
  return ids;
}

export function finRequestMay(user: User, f: FinStatus, r: FinRequest): FinRequestAction[] {
  const may: FinRequestAction[] = [];
  const acted = actedIds(r);
  const fresh = !acted.includes(user.id);
  if (r.status === 'head_review' && fresh && finRequestHeadFits(user, r)) may.push('head', 'return');
  if (r.status === 'od_review' && fresh && finRequestNeedsOd(r) && actsAsOpsDirector(user)) may.push('od', 'return');
  if (r.status === 'finance_verify' && fresh && finChecker(user, f)) may.push('verify', 'return');
  if (r.status === 'final_approval' && fresh && finRequestFinalFits(user, r.subject, r.kind)) may.push('approve', 'return');
  if (r.status === 'returned' && r.created.byId === user.id) may.push('resubmit');
  if (
    ['head_review', 'od_review', 'finance_verify', 'final_approval', 'returned', 'approved'].includes(r.status) &&
    !r.paymentId &&
    (r.created.byId === user.id || isFd(user) || isCeo(user))
  )
    may.push('cancel');
  return may;
}

const firstStatus = (subject: FinSubject): FinRequest['status'] => (finRequestHasHead(subject) ? 'head_review' : 'finance_verify');

export class FinanceRequestService {
  constructor(
    private store: Store,
    private clock: () => IsoDateTime,
  ) {}

  /** Whether HR's request types are switched on (the ACT Director's switch; off until module request-types-v1 runs). */
  private async typesOn(store: Store = this.store): Promise<RequestTypeSwitch | null> {
    if (store.hasTable && !(await store.hasTable('requestTypeSwitches'))) return null;
    return (await store.get('requestTypeSwitches', REQUEST_TYPE_SWITCH_ID)) ?? { id: REQUEST_TYPE_SWITCH_ID, on: false, history: [] };
  }

  /**
   * The ACT Director turns HR's request types on after checking them against the real Teams forms, or off again, always
   * with a reason (Fauzan, 28 Nov 2026: "Let the button turn on by act director").
   */
  async setTypesSwitch(user: User, on: unknown, reason: unknown) {
    if (user.integration || !isActHead(user)) throw new AccessDenied('view', '(only the ACT Director turns the request types on or off)');
    if (typeof on !== 'boolean') throw new BadRequest('Say on or off.');
    const why = requireReason(reason, on ? 'turn them on (what was checked)' : 'turn them off');
    return this.store.transaction(async (tx) => {
      const cur = await this.typesOn(tx);
      if (!cur) throw new BadRequest('The payment request types switch is not switched on yet. Ask IT (module request-types-v1).');
      if (cur.on === on) throw new BadRequest(`The request types are already ${on ? 'on' : 'off'}.`);
      await tx.lock?.('requestTypeSwitches', REQUEST_TYPE_SWITCH_ID);
      const entry = { on, by: user.name, byId: user.id, at: this.now(), reason: why };
      const next: RequestTypeSwitch = { id: REQUEST_TYPE_SWITCH_ID, on, history: [...cur.history, entry] };
      if (cur.history.length) await tx.update('requestTypeSwitches', REQUEST_TYPE_SWITCH_ID, { on, history: next.history });
      else await tx.insert('requestTypeSwitches', next);
      await tx.audit({
        at: this.now(),
        actor: user.name,
        companyId: GROUP_EMPLOYER_ID,
        action: on ? 'finance.request_types.on' : 'finance.request_types.off',
        entity: 'request_type_switch',
        entityId: REQUEST_TYPE_SWITCH_ID,
        summary: `Payment request types turned ${on ? 'on' : 'off'}: ${why}`.slice(0, 900),
      });
      return next;
    });
  }

  private now(): IsoDateTime {
    return this.clock();
  }
  private today(): IsoDate {
    return dateOf(this.clock());
  }

  /** Who may see requests at all: company heads (their companies), department heads, Finance, the FD, the COO, the CEO. */
  private sees(u: User, f: FinStatus, r: FinRequest): boolean {
    if (isCeo(u) || isFd(u)) return true;
    if (isCoo(u)) return finApproverFor(r.subject) === 'coo' || finRequestCooFinal(r);
    if (u.role === 'company_manager') return u.companyIds.includes(f.companyId);
    // A named submitter sees the requests they submitted.
    if (r.created.byId === u.id) return true;
    if (u.role === 'pwvsb_officer' && u.department === 'finance') return u.financeTeam === f.team;
    // The Operations Director approves hostel transit refunds after the FWM Manager (Fauzan, 28 Nov 2026).
    if (finRequestNeedsOd(r) && actsAsOpsDirector(u)) return true;
    return finRequestHeadFits(u, r);
  }

  private async rows(user: User): Promise<FinStatus[]> {
    const ids = tenantCompanyIds(user, await this.store.list('grants'), this.today());
    return this.store.list('finStatus', { companyId: ids });
  }

  async list(user: User) {
    if (user.integration) throw new AccessDenied('view', '(payment requests)');
    const sw = await this.typesOn();
    const typesOn = sw?.on === true;
    const out = [];
    const rows = await this.rows(user);
    const companies = await this.store.list('companies', { id: rows.map((f) => f.companyId) });
    const nameOf = (id: Id) => centralEmployerName(id) ?? companies.find((c) => c.id === id)?.name ?? id;
    for (const f of rows)
      for (const r of f.requests ?? [])
        if (this.sees(user, f, r))
          out.push({
            ...r,
            companyName: nameOf(f.companyId),
            subjectLabel: LABEL[r.subject],
            headName: finRequestHeadName(r),
            odName: finRequestNeedsOd(r) ? 'Operations Director' : null,
            finalName: finalName(r),
            kindLabel: finRequestKindOf(r).label,
            may: finRequestMay(user, f, r),
          });
    const creates = rows.filter((f) => creatorFits(user, f)).map((f) => f.companyId);
    // The company head names who else submits for the company, and sees the list.
    const headRows = rows.filter((f) => headFits(user, f.companyId));
    const everyone = headRows.length ? (await this.store.list('users')).filter((x) => !x.integration && x.id !== user.id) : [];
    const grants = headRows.length ? await this.store.list('grants') : [];
    const submitters = headRows.map((f) => {
      const list = f.requestSubmitters ?? [];
      return {
        companyId: f.companyId,
        companyName: nameOf(f.companyId),
        list,
        // People who already work for this company in Prima and are not named yet.
        candidates: everyone
          .filter((x) => !list.some((l) => l.userId === x.id) && tenantCompanyIds(x, grants, this.today()).includes(f.companyId))
          .map((x) => ({ id: x.id, name: x.name }))
          .sort((a, b) => a.name.localeCompare(b.name))
          .slice(0, 200),
      };
    });
    return {
      requests: out.sort((a, b) => b.created.at.localeCompare(a.created.at)),
      canCreate: creates,
      /** Names for the company picker (the owner may create for any company). */
      companyNames: Object.fromEntries(creates.map((id) => [id, nameOf(id)])) as Record<Id, string>,
      submitters,
      subjects: FIN_SUBJECTS.map((s) => ({
        id: s,
        label: LABEL[s],
        head: finRequestHeadName({ subject: s, sector: s === 'operations' ? 'government' : null }),
        final: finApproverFor(s) === 'coo' ? 'COO or CEO' : 'Finance Director or CEO',
      })),
      typesOn,
      typesSwitch: { installed: sw !== null, on: typesOn, canSet: isActHead(user), history: (sw?.history ?? []).slice(-5) },
      kinds: FIN_REQUEST_KINDS.filter((k) => typesOn || k.id === 'general').map((k) => ({
        id: k.id,
        label: k.label,
        from: k.from,
        subjects: k.subjects,
        fields: k.fields,
        hint: k.hint,
        ceoOnly: finRequestCeoOnly({ kind: k.id }),
      })),
      kindsRule: RULES.financeRequestKinds,
    };
  }

  /** The request type and its own fields, checked against the type's list. */
  private kindFields(input: Record<string, unknown>, subject: FinSubject, typesOn: boolean, keepKind: FinRequestKind | null) {
    const kindId = input.kind == null || input.kind === '' ? 'general' : input.kind;
    const def = FIN_REQUEST_KINDS.find((k) => k.id === kindId);
    if (!def) throw new BadRequest(`Choose the request type: one of ${FIN_REQUEST_KINDS.map((k) => k.id).join(', ')}.`);
    // A request already made with a type keeps it when corrected, even if the switch was turned off meanwhile.
    if (def.id !== 'general' && !typesOn && def.id !== keepKind)
      throw new BadRequest('Request types are switched off until the ACT Director checks them against the Teams forms. Use Other payment.');
    if (!def.subjects.includes(subject))
      throw new BadRequest(`${def.label} is filed under ${def.subjects.map((x) => LABEL[x]).join(' or ')}.`);
    const raw = (input.details && typeof input.details === 'object' && !Array.isArray(input.details) ? input.details : {}) as Record<
      string,
      unknown
    >;
    const details = def.fields.map((fd) => {
      const v =
        typeof raw[fd.key] === 'string' ? (raw[fd.key] as string).trim() : typeof raw[fd.key] === 'number' ? String(raw[fd.key]) : '';
      if (fd.type === 'month' && !/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) throw new BadRequest(`${fd.label}: give the month as YYYY-MM.`);
      if (fd.type === 'date') isoDate(v, fd.label);
      if (fd.type === 'count' && !(/^\d{1,6}$/.test(v) && Number(v) > 0)) throw new BadRequest(`${fd.label}: give a whole number above 0.`);
      if (fd.type === 'text') noSecrets(text(v, fd.label, 2, 200), fd.label);
      return { key: fd.key, label: fd.label, value: v };
    });
    if (def.id === 'hostel_transit') {
      const from = details.find((d) => d.key === 'from')!.value;
      const to = details.find((d) => d.key === 'to')!.value;
      if (to < from) throw new BadRequest('Last night: on or after the first night.');
    }
    return { kind: def.id, details };
  }

  private fields(input: Record<string, unknown>, typesOn: boolean, keepKind: FinRequestKind | null = null) {
    const subject = input.subject as FinSubject;
    if (!FIN_SUBJECTS.includes(subject)) throw new BadRequest(`Say what it is for: one of ${FIN_SUBJECTS.join(', ')}.`);
    const kind = this.kindFields(input, subject, typesOn, keepKind);
    const sector: FinRequest['sector'] =
      subject === 'operations' ? (input.sector === 'government' || input.sector === 'private' ? input.sector : null) : null;
    if (subject === 'operations' && !sector)
      throw new BadRequest('Operations: is it for government or private sites? (It decides which operations head approves.)');
    const title = noSecrets(text(input.title, 'What the payment is', 3, 160), 'Title');
    const purpose = noSecrets(text(input.purpose, 'Why it is needed', 10, 1000), 'Purpose');
    const amount = typeof input.amount === 'number' ? input.amount : Number.NaN;
    if (!Number.isFinite(amount) || amount <= 0) throw new BadRequest('Amount must be more than RM0.00.');
    if (amount > RULES.financePayments.value.maxAmount) throw new BadRequest('That amount must be split or handled outside Prima.');
    const payee = noSecrets(text(input.payee, 'Who is paid', 2, 160), 'Payee');
    const dueOn = isoDate(input.dueOn, 'Needed by');
    const calc = noSecrets(text(input.calc, 'How the amount was worked out (Finance checks it)', 5, 2000), 'Calculation');
    if (!Array.isArray(input.evidence) || input.evidence.length === 0) throw new BadRequest('Attach at least one supporting document.');
    if (input.evidence.length > 10) throw new BadRequest('At most 10 supporting documents.');
    const evidence = input.evidence.map((e, i) => noSecrets(text(e, `Document ${i + 1}`, 2, 300), `Document ${i + 1}`));
    return { subject, sector, title, purpose, amount: Math.round(amount * 100) / 100, payee, dueOn, calc, evidence, ...kind };
  }

  private mk(user: User, step: FinRequestStep['step'], comment: string): FinRequestStep {
    return { step, by: user.name, byId: user.id, at: this.now(), comment };
  }

  private async mayLoad(tx: Store, user: User, companyId: Id) {
    return typeof companyId === 'string' && tenantCompanyIds(user, await tx.list('grants'), this.today()).includes(companyId);
  }

  /**
   * The company head names, or removes, a person who submits payment requests for the company (Fauzan, 29 Nov 2026:
   * "Company leader or the person needed"). The person must already work for that company in Prima; the request then
   * follows the same chain, and nobody acts twice on one request.
   */
  async setSubmitter(user: User, companyId: Id, input: { userId?: unknown; on?: unknown; reason?: unknown }) {
    if (user.integration || !headFits(user, companyId))
      throw new AccessDenied('view', '(only the company head names who submits payment requests)');
    if (typeof input.userId !== 'string' || !input.userId || input.userId.length > 120) throw new BadRequest('Choose the person.');
    if (typeof input.on !== 'boolean') throw new BadRequest('Say add or remove.');
    const why = requireReason(input.reason, input.on ? 'name them (what they will submit)' : 'remove them');
    const personId = input.userId;
    return this.store.transaction(async (tx) => {
      const f = await this.load(tx, user, companyId);
      const list = f.requestSubmitters ?? [];
      let next: NonNullable<FinStatus['requestSubmitters']>;
      if (input.on) {
        if (personId === user.id) throw new BadRequest('As the company head you already submit; name someone else.');
        if (list.some((x) => x.userId === personId)) throw new BadRequest('That person already submits for this company.');
        const who = await tx.get('users', personId);
        if (!who || who.integration || (who.accessClosedFrom && who.accessClosedFrom <= this.today())) throw new NotFound('Person');
        if (!tenantCompanyIds(who, await tx.list('grants'), this.today()).includes(companyId))
          throw new BadRequest(`${who.name} has no access to this company in Prima. Give them a company access line first.`);
        next = [...list, { userId: who.id, name: who.name, by: user.name, byId: user.id, at: this.now(), reason: why }];
      } else {
        if (!list.some((x) => x.userId === personId)) throw new NotFound('Submitter');
        next = list.filter((x) => x.userId !== personId);
      }
      await tx.update('finStatus', f.id, { requestSubmitters: next });
      const name = list.find((x) => x.userId === personId)?.name ?? next.find((x) => x.userId === personId)?.name ?? personId;
      await this.audit(
        tx,
        user,
        f,
        input.on ? 'finance.request.submitter_named' : 'finance.request.submitter_removed',
        `${name} ${input.on ? 'named to submit' : 'no longer submits'} payment requests: ${why}`,
      );
      return { companyId, list: next };
    });
  }

  private async load(tx: Store, user: User, companyId: Id) {
    if (typeof companyId !== 'string' || companyId.length > 120) throw new NotFound('Company');
    if (!tenantCompanyIds(user, await tx.list('grants'), this.today()).includes(companyId)) throw new NotFound('Company');
    await tx.lock?.('finStatus', `fin-${companyId}`);
    const f = await tx.get('finStatus', `fin-${companyId}`);
    if (!f) throw new NotFound('Company books');
    return f;
  }

  private async audit(tx: Store, user: User, f: FinStatus, action: string, summary: string) {
    await tx.audit({
      at: this.now(),
      actor: user.name,
      companyId: f.companyId,
      action,
      entity: 'fin_status',
      entityId: f.id,
      summary: summary.slice(0, 900),
    });
  }

  /** The company head asks for a payment and says what it is for. */
  async create(user: User, companyId: Id, input: Record<string, unknown>) {
    return this.store.transaction(async (tx) => {
      if (user.integration || (user.role !== 'company_manager' && !(await this.mayLoad(tx, user, companyId))))
        throw new AccessDenied('view', '(the company head, or a person the company head named, creates payment requests)');
      const f = await this.load(tx, user, companyId);
      if (!creatorFits(user, f))
        throw new AccessDenied('view', '(the company head, or a person the company head named, creates payment requests)');
      const fields = this.fields(input, (await this.typesOn(tx))?.on === true);
      const list = f.requests ?? [];
      const r: FinRequest = {
        id: `req-${f.companyId}-${this.today().replace(/-/g, '')}-${String(list.length + 1).padStart(3, '0')}`,
        companyId: f.companyId,
        ...fields,
        status: firstStatus(fields.subject),
        created: { by: user.name, byId: user.id, at: this.now(), comment: '' },
        steps: [],
        paymentId: null,
      };
      await tx.update('finStatus', f.id, { requests: [...list, r] });
      await this.audit(
        tx,
        user,
        f,
        'finance.request.created',
        `Payment request ${r.id} (${finRequestKindOf(r).label}; ${LABEL[r.subject]}${r.sector ? `, ${r.sector}` : ''}) ${r.title} RM${r.amount.toFixed(2)} to ${r.payee}.`,
      );
      return r;
    });
  }

  async step(user: User, companyId: Id, requestId: Id, action: FinRequestAction, input: Record<string, unknown> = {}) {
    return this.store.transaction(async (tx) => {
      const f = await this.load(tx, user, companyId);
      const list = f.requests ?? [];
      const r = list.find((x) => x.id === requestId);
      if (!r || !this.sees(user, f, r)) throw new NotFound('Payment request');
      const may = finRequestMay(user, f, r);
      if (!may.includes(action)) {
        const why = actedIds(r).includes(user.id)
          ? '(nobody acts twice on one request, and the company head who created it never approves it)'
          : `(the request is ${r.status.replace('_', ' ')}; ${action} is not open to you)`;
        throw new AccessDenied('view', why);
      }
      let next: FinRequest;
      if (action === 'head') {
        next = {
          ...r,
          status: finRequestNeedsOd(r) ? 'od_review' : 'finance_verify',
          steps: [...r.steps, this.mk(user, 'head_approved', requireComment(input.comment))],
        };
      } else if (action === 'od') {
        next = { ...r, status: 'finance_verify', steps: [...r.steps, this.mk(user, 'od_approved', requireComment(input.comment))] };
      } else if (action === 'verify') {
        next = {
          ...r,
          status: 'final_approval',
          steps: [...r.steps, this.mk(user, 'verified', requireComment(input.comment, 'confirm the calculation'))],
        };
      } else if (action === 'approve') {
        next = { ...r, status: 'approved', steps: [...r.steps, this.mk(user, 'approved', requireComment(input.comment))] };
      } else if (action === 'return') {
        next = { ...r, status: 'returned', steps: [...r.steps, this.mk(user, 'returned', requireReason(input.comment, 'return it'))] };
      } else if (action === 'resubmit') {
        // A correction keeps every document already attached (Arisha main's review, 2 Nov 2026); new ones are added.
        const added = Array.isArray(input.evidence) ? input.evidence.filter((e) => !r.evidence.includes(e as string)) : [];
        const fields = this.fields(
          {
            kind: r.kind,
            ...r,
            details: Object.fromEntries((r.details ?? []).map((d) => [d.key, d.value])),
            ...input,
            evidence: [...r.evidence, ...added],
          },
          (await this.typesOn(tx))?.on === true,
          r.kind ?? null,
        );
        const changes = [
          r.title !== fields.title ? `title "${r.title}" to "${fields.title}"` : '',
          Math.abs(r.amount - fields.amount) >= 0.005 ? `amount RM${r.amount.toFixed(2)} to RM${fields.amount.toFixed(2)}` : '',
          r.payee !== fields.payee ? `payee ${r.payee} to ${fields.payee}` : '',
          r.dueOn !== fields.dueOn ? `needed by ${r.dueOn} to ${fields.dueOn}` : '',
          r.purpose !== fields.purpose ? 'purpose' : '',
          r.calc !== fields.calc ? 'calculation' : '',
          r.subject !== fields.subject || r.sector !== fields.sector
            ? `for ${fields.subject}${fields.sector ? ` (${fields.sector})` : ''}`
            : '',
          (r.kind ?? 'general') !== fields.kind ? `type to ${finRequestKindOf(fields).label}` : '',
          JSON.stringify((r.details ?? []).map((d) => d.value)) !== JSON.stringify(fields.details.map((d) => d.value))
            ? `details: ${fields.details.map((d) => `${d.label} ${d.value}`).join(', ')}`
            : '',
          added.length ? `documents added: ${fields.evidence.filter((e) => !r.evidence.includes(e)).join(', ')}` : '',
        ].filter(Boolean);
        if (r.paymentId && Math.abs(fields.amount - r.amount) >= 0.005)
          throw new BadRequest('A payment is already prepared for this request; the amount cannot change. Cancel the payment first.');
        next = {
          ...r,
          ...fields,
          status: firstStatus(fields.subject),
          steps: [
            ...r.steps,
            this.mk(
              user,
              'resubmitted',
              [typeof input.comment === 'string' ? input.comment.trim() : '', changes.length ? `Changed: ${changes.join('; ')}` : '']
                .filter(Boolean)
                .join('. ')
                .slice(0, 500),
            ),
          ],
        };
      } else {
        next = { ...r, status: 'cancelled', steps: [...r.steps, this.mk(user, 'cancelled', requireReason(input.comment, 'cancel it'))] };
      }
      await tx.update('finStatus', f.id, { requests: list.map((x) => (x.id === r.id ? next : x)) });
      await this.audit(
        tx,
        user,
        f,
        `finance.request.${action}`,
        `Payment request ${r.id} ${r.title} RM${next.amount.toFixed(2)}: ${action}${next.steps.length ? ` (${next.steps[next.steps.length - 1].comment})` : ''}.`,
      );
      return next;
    });
  }

  /** Home: whoever is next on a request is told; the creator is told of returns. */
  async home(user: User): Promise<HomeItem[]> {
    if (user.integration) return [];
    let rows: FinStatus[];
    try {
      rows = await this.rows(user);
    } catch {
      return [];
    }
    let next = 0;
    let back = 0;
    for (const f of rows)
      for (const r of f.requests ?? []) {
        if (!this.sees(user, f, r)) continue;
        const may = finRequestMay(user, f, r);
        if (may.some((m) => m === 'head' || m === 'od' || m === 'verify' || m === 'approve')) next += 1;
        if (may.includes('resubmit')) back += 1;
      }
    const items: HomeItem[] = [];
    if (next)
      items.push({
        tone: 'warn',
        tag: 'Payment requests',
        title: `${next} payment request(s) waiting for you`,
        detail: 'Approve or check with a comment, or return',
        go: { view: 'payreq' },
      });
    if (back)
      items.push({
        tone: 'warn',
        tag: 'Payment requests',
        title: `${back} payment request(s) returned to you`,
        detail: 'Fix and resubmit; the whole chain checks it again',
        go: { view: 'payreq' },
      });
    return items;
  }
}
