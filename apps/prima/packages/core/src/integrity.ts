// Integrity checks (Fauzan, 28 Nov 2026: "find the way anyone to try fool the sistem", then "All three batches" on the
// decision card). Review doc "Prima recheck: missed workflows and ways to cheat" (T1-T22, W1-W9).
//
// One service for the checks that need their own records (module integrity-v1, not on the release list):
//   W2/T1  the bank's own result file is matched line by line with the approved staff or guard pay run,
//   T3     a new office staff member's first salary waits for the HR Director to confirm the person is real,
//   W6/T9  a quarterly proof-of-life sample that ACT draws and the company manager or OM confirms in person,
//   T4     a monthly random sample of client slips that the company manager confirms with the client (Fauzan, 28 Nov
//          2026: "Client comfirmation done by company manager who also deal with all client relations"),
//   T13    a monthly spot check of clock photos by the company manager or HR,
//   T12    a code for the day shown in the office, typed at clock-in (flag only),
//   T5     a money post change waits for a second of the CoS, DCoS or CEO,
//   W1     exit clearance before final pay (the HR Director may release with a reason),
//   W3     overpayment recovery, W4 client price revision, W5 a 90-day review of who has access,
//   T6     the weekly "done as the CEO" summary for the Chairman and the Vice Chairman.
// Plus flag-only ACT lists over records Prima already keeps (anomalies()). A flag is never an accusation and never a
// punishment: a person in ACT decides.
import { AccessDenied, accessClosed, isActHead, isHrDirector, seesStaffAccounts, actsAsCoo } from './access';
import { sha256Hex } from './audit';
import { tunesPostSetters } from './post-setters';
import { RULES } from './rules';
import { receiptPatterns } from './receipt-marks';
import { BadRequest, NotFound, type HomeItem, type PrimaService, type ProofInput } from './service';
import type { Store } from './store';
import { addDays, dateOf, toMs } from './time';
import { similarPhotoPairs, type HashedPhoto } from './photo-hash';
import type { EvidencePhoto, Id, IsoDate, IsoDateTime, Person, User } from './types';

export const INTEGRITY_MISSING = 'Integrity checks are not switched on yet. Ask IT (module integrity-v1).';

export interface IntegrityStep {
  at: IsoDateTime;
  by: string;
  byId: Id;
  note: string;
}
interface Base {
  id: Id;
  companyId: Id;
  history: IntegrityStep[];
  createdAt: IsoDateTime;
  createdBy: string;
  createdById: Id;
}
export interface BankResultLine {
  staffNo: string;
  name: string;
  /** What the approved run says, and what the bank says it paid (account shown as the last 4 only). */
  runAmount: number | null;
  bankAmount: number | null;
  runAccount4: string | null;
  bankAccount4: string | null;
  problem: 'missing' | 'extra' | 'amount' | 'account' | null;
}
export interface BankResultRec extends Base {
  kind: 'bank_result';
  runKind: 'staff_pay' | 'guard_pay';
  runId: Id;
  period: string;
  fileName: string;
  fileSha256: string;
  lines: BankResultLine[];
  matched: number;
  problems: number;
  /** The Finance Director (or the CEO), never the uploader, explains every mismatch. */
  review: (IntegrityStep & { outcome: 'explained' | 'refer_act' }) | null;
}
export interface FirstPayRec extends Base {
  kind: 'first_pay';
  personId: Id;
  staffNo: string;
  name: string;
  how: 'applicant' | 'in_person';
  applicantId: Id | null;
  docIds: Id[];
}
export interface HeadcountRow {
  personId: Id;
  staffNo: string;
  name: string;
  role: string;
  seen: (IntegrityStep & { seen: boolean; docIds: Id[] }) | null;
}
export interface HeadcountRec extends Base {
  kind: 'headcount';
  quarter: string;
  rows: HeadcountRow[];
}
export interface CallbackRec extends Base {
  kind: 'callback';
  month: string;
  /** clientAck:<accountId>:<period> or cleanAck:<entryId>. */
  slipKey: string;
  slipLabel: string;
  confirmed: boolean;
  spokeTo: string;
}
export interface FaceSpotRec extends Base {
  kind: 'face_spot';
  month: string;
  clockId: Id;
  personName: string;
  same: boolean;
}
export interface PlaceCodeRec extends Base {
  kind: 'place_code';
  day: IsoDate;
  code: string;
}
export interface PostAskRec extends Base {
  kind: 'post_ask';
  userId: Id;
  userName: string;
  post: string;
  postLabel: string;
  input: Record<string, unknown>;
  reason: string;
  status: 'waiting' | 'done' | 'refused' | 'withdrawn';
  decided: IntegrityStep | null;
}
export interface ExitRec extends Base {
  kind: 'exit';
  personId: Id;
  name: string;
  /** The open items when the HR Director released final pay anyway, with the reason. */
  openAtRelease: string[];
}
export interface OverpayRec extends Base {
  kind: 'overpay';
  personId: Id;
  staffNo: string;
  name: string;
  amount: number;
  cause: string;
  foundOn: IsoDate;
  docIds: Id[];
  plan: (IntegrityStep & { monthly: number; fromMonth: string; agreedOn: IsoDate; docIds: Id[] }) | null;
  repaid: { on: IsoDate; amount: number; ref: string; by: string; at: IsoDateTime }[];
  writtenOff: IntegrityStep | null;
  status: 'open' | 'agreed' | 'repaid' | 'written_off';
}
export interface PriceRevRec extends Base {
  kind: 'price_rev';
  accountId: Id;
  clientName: string;
  cause: 'min_wage' | 'statutory' | 'other';
  effectiveOn: IsoDate;
  oldRate: number;
  newRate: number;
  sent: (IntegrityStep & { on: IsoDate; ref: string; docIds: Id[] }) | null;
  answer: (IntegrityStep & { result: 'accepted' | 'refused' | 'negotiating'; on: IsoDate; docIds: Id[] }) | null;
  status: 'draft' | 'sent' | 'accepted' | 'refused' | 'negotiating';
}
export interface AccessReviewRec extends Base {
  kind: 'access_review';
  userId: Id;
  userName: string;
  outcome: 'keep' | 'change';
}
export type IntegrityRec =
  | BankResultRec
  | FirstPayRec
  | HeadcountRec
  | CallbackRec
  | FaceSpotRec
  | PlaceCodeRec
  | PostAskRec
  | ExitRec
  | OverpayRec
  | PriceRevRec
  | AccessReviewRec;

export interface AnomalyGroup {
  key: string;
  title: string;
  why: string;
  items: { id: string; ref: string; text: string; at: IsoDate }[];
}

/** Posts that can move money, pay, stock or controlled items: a change needs a second of the CoS, DCoS or CEO (T5). */
export const MONEY_POSTS = [
  'company_manager',
  'admin_exec',
  'hr',
  'finance_staff',
  'finance_leader',
  'finance_deputy',
  'finance_data_entry',
  'finance_account_manager',
  'fwm_manager',
  'fwm_deputy',
  'fwm_executive',
  'proc_manager',
  'proc_executive',
  'proc_storekeeper',
  'act_manager',
  'act_auditor',
  'act_enforcement',
  'arms_control',
  'asset_staff',
];

const s = (v: unknown, max = 300) =>
  String(v ?? '')
    .trim()
    .slice(0, max);
const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '');
const last4 = (v: string | null | undefined) => (v ? digits(v).slice(-4) || null : null);
const r2 = (n: number) => Math.round(n * 100) / 100;
const isDate = (v: unknown): v is IsoDate =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const isMonth = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
const money = (v: unknown) => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? r2(n) : NaN;
};
/** Names compared without the usual company words, so "Ali Trading Sdn Bhd" and "ALI TRADING" read as one. */
export function plainName(v: unknown): string {
  return String(v ?? '')
    .toUpperCase()
    .replace(/\b(SDN|BHD|BERHAD|ENTERPRISE|ENT|TRADING|PLT|CO|COMPANY|SERVICES?|RESOURCES|M|MALAYSIA)\b/g, ' ')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}
/** Pick n items the same way every time for one seed: nobody can draw again until the list suits them. */
export function samplePick<T>(items: T[], key: (t: T) => string, seed: string, n: number): T[] {
  return items
    .map((t) => ({ t, h: sha256Hex(`${seed}|${key(t)}`) }))
    .sort((a, b) => a.h.localeCompare(b.h))
    .slice(0, Math.max(0, n))
    .map((x) => x.t);
}
export function sampleSize(count: number, pct: number, min: number): number {
  if (count <= 0) return 0;
  return Math.min(count, Math.max(min, Math.ceil((count * pct) / 100)));
}
/** One bank result file row: account and amount, with the staff number or name when the bank gives it. */
export interface BankFileRow {
  account?: unknown;
  amount?: unknown;
  staffNo?: unknown;
  name?: unknown;
}
/**
 * Match the bank's result rows with the approved run lines, by full account number (digits only) and amount. Every run
 * line must be paid once to its own account at its own amount; anything else is a problem line.
 */
export function matchBankResult(
  run: { staffNo: string; name: string; account: string | null; net: number }[],
  rows: BankFileRow[],
): BankResultLine[] {
  const out: BankResultLine[] = [];
  const left = rows.map((r) => ({
    account: digits(r.account),
    amount: money(r.amount),
    staffNo: s(r.staffNo, 40).toUpperCase(),
    name: s(r.name, 120),
  }));
  const used = new Set<number>();
  for (const l of run) {
    const acc = digits(l.account);
    const want = r2(l.net);
    let i = left.findIndex((r, k) => !used.has(k) && acc && r.account === acc && Math.abs(r.amount - want) < 0.005);
    if (i >= 0) {
      used.add(i);
      out.push({
        staffNo: l.staffNo,
        name: l.name,
        runAmount: want,
        bankAmount: left[i].amount,
        runAccount4: last4(acc),
        bankAccount4: last4(left[i].account),
        problem: null,
      });
      continue;
    }
    // Same staff number or same account, but something differs: say what.
    i = left.findIndex((r, k) => !used.has(k) && ((acc && r.account === acc) || (r.staffNo && r.staffNo === l.staffNo.toUpperCase())));
    if (i >= 0) {
      used.add(i);
      const r = left[i];
      out.push({
        staffNo: l.staffNo,
        name: l.name,
        runAmount: want,
        bankAmount: r.amount,
        runAccount4: last4(acc),
        bankAccount4: last4(r.account),
        problem: acc && r.account === acc ? 'amount' : 'account',
      });
      continue;
    }
    out.push({
      staffNo: l.staffNo,
      name: l.name,
      runAmount: want,
      bankAmount: null,
      runAccount4: last4(acc),
      bankAccount4: null,
      problem: 'missing',
    });
  }
  left.forEach((r, k) => {
    if (!used.has(k))
      out.push({
        staffNo: r.staffNo,
        name: r.name,
        runAmount: null,
        bankAmount: Number.isFinite(r.amount) ? r.amount : null,
        runAccount4: null,
        bankAccount4: last4(r.account),
        problem: 'extra',
      });
  });
  return out;
}
/** Words a photo editor or receipt maker leaves in a file (T11 edit signs). Read from the file bytes; flag only. */
const EDIT_SIGNS = [
  'photoshop',
  'gimp',
  'snapseed',
  'picsart',
  'canva',
  'lightroom',
  'pixlr',
  'fotor',
  'receipt maker',
  'fake receipt',
  'paint.net',
  'ilovepdf edit',
  'pdf editor',
];
export function editSignsIn(data: string): string[] {
  const b64 = String(data ?? '').replace(/^data:[^,]*,/, '');
  let text = '';
  try {
    text = atob(b64.slice(0, 400_000).replace(/[^A-Za-z0-9+/=]/g, '')).toLowerCase();
  } catch {
    return [];
  }
  return EDIT_SIGNS.filter((w) => text.includes(w));
}

export class IntegrityService {
  constructor(
    private store: Store,
    private clock: () => IsoDateTime,
    private svc: PrimaService,
  ) {}
  private now() {
    return this.clock();
  }
  private today() {
    return dateOf(this.clock());
  }
  async installed(): Promise<boolean> {
    return !this.store.hasTable || (await this.store.hasTable('integrityRecs'));
  }
  private async need() {
    if (!(await this.installed())) throw new BadRequest(INTEGRITY_MISSING);
  }
  async recs(): Promise<IntegrityRec[]> {
    if (!(await this.installed())) return [];
    return ((await this.store.list('integrityRecs', {}).catch(() => [])) as IntegrityRec[]) ?? [];
  }
  private step(user: User, note: string): IntegrityStep {
    return { at: this.now(), by: user.name, byId: user.id, note: note.slice(0, 500) };
  }
  private newId(prefix: string, key: string) {
    return `${prefix}-${key.replace(/[^a-zA-Z0-9-]/g, '').slice(0, 60)}-${toMs(this.now()).toString(36)}-${sha256Hex(`${key}|${this.now()}|${Math.random()}`).slice(0, 6)}`;
  }
  private reason(v: unknown, min = 3) {
    const t = s(v, 500);
    if (t.length < min) throw new BadRequest('Give the reason or a short comment.');
    return t;
  }
  private async docs(tx: Store, user: User, companyId: Id, proof: unknown, caption: string, required: boolean): Promise<Id[]> {
    const list = Array.isArray(proof) ? (proof as ProofInput[]) : [];
    if (!list.length) {
      if (required) throw new BadRequest(`Attach ${caption}.`);
      return [];
    }
    const rec = this.svc.ssProof(user, companyId, null, list, true);
    if (required && !rec.docs.length) throw new BadRequest(`Attach ${caption}.`);
    await this.svc.ssSaveProof(tx, { photos: [], docs: rec.docs.map((d) => ({ ...d, caption: d.caption || caption })) });
    return rec.docs.map((d) => d.id);
  }
  private async insert(rec: IntegrityRec, user: User, action: string, summary: string) {
    return this.store.transaction(async (tx) => {
      await tx.insert('integrityRecs', rec);
      await tx.audit({
        at: this.now(),
        actor: user.name,
        companyId: rec.companyId,
        action: `integrity.${action}`,
        entity: 'integrity',
        entityId: rec.id,
        summary: summary.slice(0, 900),
      });
      return rec;
    });
  }
  private async patch<T extends IntegrityRec>(
    user: User,
    id: Id,
    kind: T['kind'],
    action: string,
    fn: (r: T) => { patch: Partial<T>; summary: string },
  ) {
    await this.need();
    return this.store.transaction(async (tx) => {
      await tx.lock?.('integrityRecs', id);
      const r = (await tx.get('integrityRecs', id)) as IntegrityRec | undefined;
      if (!r || r.kind !== kind) throw new NotFound('Record');
      const { patch, summary } = fn(r as T);
      const history = [...r.history, this.step(user, summary)];
      const updated = await tx.update('integrityRecs', id, { ...patch, history } as Partial<IntegrityRec>);
      await tx.audit({
        at: this.now(),
        actor: user.name,
        companyId: r.companyId,
        action: `integrity.${action}`,
        entity: 'integrity',
        entityId: id,
        summary: summary.slice(0, 900),
      });
      return updated;
    });
  }

  // ---------- who ----------

  private ceo(u: User) {
    return !u.integration && u.opsTier === 'ceo';
  }
  private fd(u: User) {
    return !u.integration && (u.leadership === 'finance_director' || u.opsTier === 'ceo');
  }
  private finance(u: User) {
    return !u.integration && seesStaffAccounts(u) && (u.department === 'finance' || u.leadership === 'finance_director');
  }
  private isAct(u: User) {
    return !u.integration && u.role === 'pwvsb_officer' && u.department === 'audit';
  }
  private hrDir(u: User) {
    return !u.integration && (isHrDirector(u) || u.opsTier === 'ceo');
  }
  private hrStaff(u: User) {
    return !u.integration && ((u.role === 'pwvsb_officer' && u.department === 'hr') || this.hrDir(u));
  }
  private boardWatcher(u: User) {
    return !u.integration && (u.leadership === 'chairman' || u.leadership === 'vice_chairman' || u.opsTier === 'ceo' || isActHead(u));
  }
  private cm(u: User, companyId: Id) {
    return !u.integration && u.role === 'company_manager' && u.companyIds.includes(companyId);
  }
  private async companies(u: User): Promise<Id[]> {
    return this.svc.visibleCompanyIdsOf(u);
  }

  // ---------- W2/T1 bank result ----------

  /** Full salary accounts: behind the HR wall, or on the person's record for a change keyed before the wall (legacy). */
  private async accounts(companyId: Id, personIds: Id[]) {
    const acc = new Map<Id, string | null>();
    for (const p of await this.store.list('people', { companyId: [companyId] }))
      if (personIds.includes(p.id) && p.bankAccountFull) acc.set(p.id, p.bankAccountFull);
    for (const a of await this.store.list('staffAccounts', { personId: personIds })) if (a.accountFull) acc.set(a.personId, a.accountFull);
    return acc;
  }

  /** The run's lines with the full account (behind the HR wall) for the match. */
  private async runLines(user: User, runKind: 'staff_pay' | 'guard_pay', runId: Id) {
    if (runKind === 'staff_pay') {
      const run = await this.store.get('staffPayRuns', runId);
      if (!run) throw new NotFound('Pay run');
      if (!run.paid) throw new BadRequest('Record the month as paid first, then load what the bank paid.');
      const acc = await this.accounts(
        run.companyId,
        run.lines.map((l) => l.personId),
      );
      return {
        run: { companyId: run.companyId, period: run.period, paidById: run.paid.byId },
        lines: run.lines.map((l) => ({ staffNo: l.staffNo, name: l.name, account: acc.get(l.personId) ?? null, net: l.net })),
      };
    }
    const run = await this.store.get('guardPayRuns', runId);
    if (!run) throw new NotFound('Pay run');
    if (!run.paid) throw new BadRequest('Record the month as paid first, then load what the bank paid.');
    const acc = await this.accounts(
      run.companyId,
      run.lines.map((l) => l.personId),
    );
    return {
      run: { companyId: run.companyId, period: run.period, paidById: run.paid.byId },
      lines: run.lines
        .filter((l) => l.net > 0)
        .map((l) => ({ staffNo: l.staffNo, name: l.name, account: acc.get(l.personId) ?? null, net: l.net })),
    };
  }

  private async bankResult(user: User, i: Record<string, unknown>) {
    if (!this.finance(user)) throw new AccessDenied('hr.pay', '(Finance loads the bank result file)');
    await this.need();
    const runKind = i.runKind === 'guard_pay' ? 'guard_pay' : 'staff_pay';
    const runId = s(i.runId, 120);
    const { run, lines } = await this.runLines(user, runKind, runId);
    if (!(await this.companies(user)).includes(run.companyId)) throw new AccessDenied('view', run.companyId);
    if (run.paidById === user.id)
      throw new BadRequest('You recorded this month as paid, so another Finance person loads what the bank paid.');
    const rows = Array.isArray(i.rows) ? (i.rows as BankFileRow[]) : [];
    if (!rows.length || rows.length > 6000) throw new BadRequest("Load the bank's result file (1 to 6,000 lines: account, amount).");
    const fileName = s(i.fileName, 120) || 'Bank result file';
    const matched = matchBankResult(lines, rows);
    const problems = matched.filter((l) => l.problem).length;
    const rec: BankResultRec = {
      id: this.newId('ibr', runId),
      companyId: run.companyId,
      kind: 'bank_result',
      runKind,
      runId,
      period: run.period,
      fileName,
      fileSha256: sha256Hex(JSON.stringify(rows)),
      lines: matched,
      matched: matched.length - problems,
      problems,
      review: null,
      history: [this.step(user, `Bank result loaded: ${matched.length - problems} lines match, ${problems} do not`)],
      createdAt: this.now(),
      createdBy: user.name,
      createdById: user.id,
    };
    return this.insert(
      rec,
      user,
      'bank_result',
      `${runKind === 'staff_pay' ? 'Staff' : 'Guard'} pay ${run.period}: bank result ${fileName} loaded, ${rec.matched} match, ${problems} do not.${problems ? ' The Finance Director reviews it; ACT sees it.' : ''}`,
    );
  }

  private async bankReview(user: User, i: Record<string, unknown>) {
    if (!this.fd(user)) throw new AccessDenied('hr.pay', '(the Finance Director or the CEO reviews a bank mismatch)');
    const outcome = i.outcome === 'refer_act' ? 'refer_act' : 'explained';
    const note = this.reason(i.note, 5);
    return this.patch<BankResultRec>(user, s(i.id, 160), 'bank_result', 'bank_result.review', (r) => {
      if (!r.problems) throw new BadRequest('Every line matched; nothing to review.');
      if (r.review) throw new BadRequest('Already reviewed.');
      if (r.createdById === user.id) throw new BadRequest('You loaded this file, so someone else reviews it.');
      return {
        patch: { review: { ...this.step(user, note), outcome } },
        summary: `Bank mismatch ${r.period} ${outcome === 'refer_act' ? 'referred to ACT' : 'explained'}: ${note}`,
      };
    });
  }

  // ---------- T3 first pay ----------

  /** Office staff hired on or after the start date whose first salary has no "real person" check yet. */
  async firstPayMissing(companyId: Id, period: string, personIds: Id[]): Promise<Person[]> {
    if (!(await this.installed())) return [];
    const from = RULES.integrityChecks.value.firstPayFrom;
    const done = new Set((await this.recs()).filter((r): r is FirstPayRec => r.kind === 'first_pay').map((r) => r.personId));
    const people = await this.store.list('people', { companyId: [companyId] });
    const paidBefore = new Set(
      (await this.store.list('staffPayRuns', { companyId }))
        .filter((r) => r.period < period && r.stage === 'paid')
        .flatMap((r) => r.lines.map((l) => l.personId)),
    );
    return people.filter(
      (p) => personIds.includes(p.id) && p.role === 'office' && p.hiredOn >= from && !paidBefore.has(p.id) && !done.has(p.id),
    );
  }

  private async firstPay(user: User, i: Record<string, unknown>) {
    if (!this.hrDir(user))
      throw new AccessDenied('hr.pay', '(the HR Director confirms a new staff member is real before the first salary)');
    await this.need();
    const p = await this.store.get('people', s(i.personId, 120));
    if (!p) throw new NotFound('Staff member');
    if (p.id === user.personId) throw new BadRequest('Someone else confirms your own record.');
    if ((await this.recs()).some((r) => r.kind === 'first_pay' && r.personId === p.id)) throw new BadRequest('Already confirmed.');
    const how = i.how === 'applicant' ? 'applicant' : 'in_person';
    const note = this.reason(i.note, 5);
    let applicantId: Id | null = null;
    if (how === 'applicant') {
      const a = await this.store.get('applicants', s(i.applicantId, 160));
      if (!a || a.status !== 'hired' || a.companyId !== p.companyId) throw new BadRequest('Choose the hired applicant for this post.');
      const v = await this.store.get('vacancies', a.vacancyId);
      if (!v || !v.ceo?.approve) throw new BadRequest('That vacancy was not approved by the CEO.');
      applicantId = a.id;
    }
    return this.store.transaction(async (tx) => {
      const docIds = await this.docs(tx, user, p.companyId, i.proof, 'a photo or paper showing the person', how === 'in_person');
      const rec: FirstPayRec = {
        id: this.newId('ifp', p.id),
        companyId: p.companyId,
        kind: 'first_pay',
        personId: p.id,
        staffNo: p.staffNo,
        name: p.name,
        how,
        applicantId,
        docIds,
        history: [this.step(user, note)],
        createdAt: this.now(),
        createdBy: user.name,
        createdById: user.id,
      };
      await tx.insert('integrityRecs', rec);
      await tx.audit({
        at: this.now(),
        actor: user.name,
        companyId: p.companyId,
        action: 'integrity.first_pay',
        entity: 'integrity',
        entityId: rec.id,
        summary: `${p.name} (${p.staffNo}) confirmed real before the first salary (${how === 'applicant' ? 'hired applicant of a CEO-approved vacancy' : 'seen in person'}): ${note}`,
      });
      return rec;
    });
  }

  // ---------- W6/T9 proof-of-life sample ----------

  private quarterOf(d: IsoDate) {
    return `${d.slice(0, 4)}-Q${Math.floor((Number(d.slice(5, 7)) - 1) / 3) + 1}`;
  }

  private async headcountStart(user: User, i: Record<string, unknown>) {
    if (!this.isAct(user)) throw new AccessDenied('view', '(ACT draws the proof-of-life sample)');
    await this.need();
    const companyId = s(i.companyId, 80);
    if (!(await this.store.get('companies', companyId))) throw new NotFound('Company');
    const quarter = this.quarterOf(this.today());
    const id = `ihc-${companyId}-${quarter}`;
    if (await this.store.get('integrityRecs', id)) throw new BadRequest(`The ${quarter} sample for this company is already drawn.`);
    const people = (await this.store.list('people', { companyId: [companyId] })).filter((p) => p.status === 'active' && !p.leaving);
    const cfg = RULES.integrityChecks.value;
    const pick = samplePick(people, (p) => p.id, id, sampleSize(people.length, cfg.headcountPct, cfg.headcountMin));
    if (!pick.length) throw new BadRequest('This company has no active staff or guards to sample.');
    const rec: HeadcountRec = {
      id,
      companyId,
      kind: 'headcount',
      quarter,
      rows: pick.map((p) => ({ personId: p.id, staffNo: p.staffNo, name: p.name, role: p.role, seen: null })),
      history: [this.step(user, `Sample of ${pick.length} drawn`)],
      createdAt: this.now(),
      createdBy: user.name,
      createdById: user.id,
    };
    return this.insert(
      rec,
      user,
      'headcount.start',
      `${quarter} proof-of-life sample: ${pick.length} of ${people.length} people drawn by Prima. The company manager or OM sees each one in person.`,
    );
  }

  private async headcountSeen(user: User, i: Record<string, unknown>) {
    const id = s(i.id, 160);
    await this.need();
    const r = (await this.store.get('integrityRecs', id)) as HeadcountRec | undefined;
    if (!r || r.kind !== 'headcount') throw new NotFound('Sample');
    const om = user.opsTier === 'om' && (await this.companies(user)).includes(r.companyId);
    if (!this.cm(user, r.companyId) && !om)
      throw new AccessDenied('view', '(the company manager or the OM confirms each person in the sample)');
    const personId = s(i.personId, 120);
    const row = r.rows.find((x) => x.personId === personId);
    if (!row) throw new NotFound('Person in the sample');
    if (row.seen) throw new BadRequest('Already recorded.');
    if (personId === user.personId) throw new BadRequest('Someone else confirms you.');
    const seen = i.seen === true;
    const note = this.reason(i.note, 3);
    return this.store.transaction(async (tx) => {
      await tx.lock?.('integrityRecs', id);
      const docIds = await this.docs(tx, user, r.companyId, i.proof, 'a photo taken with the person today', seen);
      const rows = r.rows.map((x) => (x.personId === personId ? { ...x, seen: { ...this.step(user, note), seen, docIds } } : x));
      await tx.update('integrityRecs', id, {
        rows,
        history: [...r.history, this.step(user, `${row.name}: ${seen ? 'seen' : 'NOT seen'}`)],
      } as Partial<IntegrityRec>);
      await tx.audit({
        at: this.now(),
        actor: user.name,
        companyId: r.companyId,
        action: 'integrity.headcount.seen',
        entity: 'integrity',
        entityId: id,
        summary: `${r.quarter} sample: ${row.name} (${row.staffNo}) ${seen ? 'seen in person' : 'NOT seen'}: ${note}`,
      });
      return tx.get('integrityRecs', id);
    });
  }

  // ---------- T4 client confirmation sample ----------

  /** Every client slip of one company for one month: the monthly work acknowledgement and the cleaning slips. */
  private async slipsOf(companyId: Id, month: string) {
    const out: { key: string; label: string; by: string }[] = [];
    for (const a of await this.store.list('clientAccounts', { companyId }))
      for (const w of a.workAcks ?? [])
        if (w.period === month)
          out.push({
            key: `clientAck:${a.id}:${month}`,
            label: `${a.name}: ${month} work acknowledgement signed by ${w.signer}`,
            by: w.by,
          });
    const entries = (await this.store.list('cleaningStock', { companyId }).catch(() => [])) as {
      id: Id;
      kind: string;
      date: IsoDate;
      by: string;
      ack?: { signer: string } | null;
      siteId: Id;
    }[];
    for (const e of entries)
      if (e.kind === 'client_ack' && e.date.slice(0, 7) === month)
        out.push({ key: `cleanAck:${e.id}`, label: `Cleaning slip ${e.date} signed by ${e.ack?.signer ?? 'client'}`, by: e.by });
    return out;
  }

  /** The slips Prima picked for the company manager to confirm with the client (same pick every time). */
  async callbackSample(companyId: Id, month: string) {
    const all = await this.slipsOf(companyId, month);
    const cfg = RULES.integrityChecks.value;
    return samplePick(all, (x) => x.key, `callback|${companyId}|${month}`, sampleSize(all.length, cfg.callbackPct, cfg.callbackMin));
  }

  private async callback(user: User, i: Record<string, unknown>) {
    const companyId = s(i.companyId, 80);
    const coo = !user.integration && actsAsCoo(user);
    if (!this.cm(user, companyId) && !coo) throw new AccessDenied('view', '(the company manager confirms client slips with the client)');
    await this.need();
    const month = s(i.month, 7);
    if (!isMonth(month) || month >= this.today().slice(0, 7)) throw new BadRequest('Choose a finished month.');
    const slip = (await this.callbackSample(companyId, month)).find((x) => x.key === s(i.slipKey, 200));
    if (!slip) throw new BadRequest("That slip is not in this month's sample.");
    if (slip.by === user.name && !coo) throw new BadRequest('You uploaded this slip yourself, so the COO confirms it with the client.');
    const id = `icb-${sha256Hex(slip.key).slice(0, 20)}`;
    if (await this.store.get('integrityRecs', id)) throw new BadRequest('Already recorded.');
    const spokeTo = s(i.spokeTo, 120);
    if (spokeTo.length < 2) throw new BadRequest('Say who you spoke to at the client, with their post.');
    const confirmed = i.confirmed === true;
    const note = this.reason(i.note, 3);
    const rec: CallbackRec = {
      id,
      companyId,
      kind: 'callback',
      month,
      slipKey: slip.key,
      slipLabel: slip.label,
      confirmed,
      spokeTo,
      history: [this.step(user, note)],
      createdAt: this.now(),
      createdBy: user.name,
      createdById: user.id,
    };
    return this.insert(
      rec,
      user,
      'callback',
      `${slip.label}: ${confirmed ? 'confirmed' : 'NOT confirmed'} by ${spokeTo} at the client. ${note}`,
    );
  }

  // ---------- T13 clock photo spot check ----------

  async faceSample(companyId: Id, month: string) {
    const clocks = (await this.store.list('staffClocks', { companyId })).filter(
      (c) => dateOf(c.in.receivedAt).slice(0, 7) === month && (c.faceCheck?.image || c.in.image),
    );
    const cfg = RULES.integrityChecks.value;
    return samplePick(clocks, (c) => c.id, `face|${companyId}|${month}`, sampleSize(clocks.length, cfg.faceSpotPct, cfg.faceSpotMin));
  }

  private async faceSpot(user: User, i: Record<string, unknown>) {
    const companyId = s(i.companyId, 80);
    if (!this.cm(user, companyId) && !this.hrStaff(user)) throw new AccessDenied('view', '(the company manager or HR checks clock photos)');
    await this.need();
    const month = s(i.month, 7);
    if (!isMonth(month) || month >= this.today().slice(0, 7)) throw new BadRequest('Choose a finished month.');
    const clock = (await this.faceSample(companyId, month)).find((c) => c.id === s(i.clockId, 200));
    if (!clock) throw new BadRequest("That clock is not in this month's sample.");
    if (clock.userId === user.id) throw new BadRequest('Someone else checks your own clock photo.');
    const id = `ifs-${sha256Hex(clock.id).slice(0, 20)}`;
    if (await this.store.get('integrityRecs', id)) throw new BadRequest('Already checked.');
    const same = i.same === true;
    const note = this.reason(i.note, 3);
    const rec: FaceSpotRec = {
      id,
      companyId,
      kind: 'face_spot',
      month,
      clockId: clock.id,
      personName: clock.userName,
      same,
      history: [this.step(user, note)],
      createdAt: this.now(),
      createdBy: user.name,
      createdById: user.id,
    };
    return this.insert(
      rec,
      user,
      'face_spot',
      `Clock photo of ${clock.userName} (${dateOf(clock.in.receivedAt)}): ${same ? 'the same person' : 'NOT the same person or not a live photo'}. ${note}`,
    );
  }

  // ---------- T12 code for the day ----------

  /** Today's office code: made the first time the company manager or an admin executive opens it. */
  private async placeCode(user: User, i: Record<string, unknown>) {
    const companyId = s(i.companyId, 80) || user.companyIds[0] || '';
    const office =
      !user.integration && (user.role === 'company_manager' || user.role === 'admin_exec') && user.companyIds.includes(companyId);
    if (!office && !this.hrStaff(user)) throw new AccessDenied('view', '(the company office shows the code for the day)');
    await this.need();
    const day = this.today();
    const id = `ipc-${companyId}-${day}`;
    const cur = (await this.store.get('integrityRecs', id)) as PlaceCodeRec | undefined;
    if (cur) return { day, code: cur.code };
    const code = String(parseInt(sha256Hex(`${id}|${this.now()}|${Math.random()}`).slice(0, 8), 16) % 1_000_000).padStart(6, '0');
    const rec: PlaceCodeRec = {
      id,
      companyId,
      kind: 'place_code',
      day,
      code,
      history: [this.step(user, 'Code for the day shown')],
      createdAt: this.now(),
      createdBy: user.name,
      createdById: user.id,
    };
    await this.insert(rec, user, 'place_code', `Office code for ${day} shown by ${user.name}.`);
    return { day, code };
  }

  /** Whether the office showed a code today. */
  async codeShown(companyId: Id): Promise<boolean> {
    if (!(await this.installed())) return false;
    return !!(await this.store.get('integrityRecs', `ipc-${companyId}-${this.today()}`).catch(() => undefined));
  }

  /** Flags for a clock-in: the code for the day when the office shows one, and a location that looks set by an app. */
  async clockFlags(
    companyId: Id,
    placeCode: unknown,
    accuracyM: number | null,
    hasFix: boolean,
  ): Promise<('NO_PLACE_CODE' | 'PLACE_CODE_WRONG' | 'GPS_TOO_EXACT')[]> {
    const out: ('NO_PLACE_CODE' | 'PLACE_CODE_WRONG' | 'GPS_TOO_EXACT')[] = [];
    if (hasFix && accuracyM !== null && accuracyM <= RULES.integrityChecks.value.gpsTooExactM) out.push('GPS_TOO_EXACT');
    if (!(await this.installed())) return out;
    const cur = (await this.store.get('integrityRecs', `ipc-${companyId}-${this.today()}`).catch(() => undefined)) as
      PlaceCodeRec | undefined;
    if (!cur) return out;
    const typed = digits(placeCode);
    if (!typed) out.push('NO_PLACE_CODE');
    else if (typed !== cur.code) out.push('PLACE_CODE_WRONG');
    return out;
  }

  // ---------- T5 money posts ----------

  /** A money post change by the CoS, DCoS or CEO waits here for another of them. */
  async askPost(user: User, target: User, post: string, postLabel: string, input: Record<string, unknown>, reason: string) {
    await this.need();
    const open = (await this.recs()).find(
      (r): r is PostAskRec => r.kind === 'post_ask' && r.status === 'waiting' && r.userId === target.id,
    );
    // P191 (Fitri, 13 Dec 2026): asking again replaces your own waiting ask; someone else's still waits for its decision.
    if (open && open.createdById === user.id) await this.closeAsk(this.store, user, open, 'withdrawn', 'Asked again with a new change.');
    else if (open) throw new BadRequest(`A post change for ${target.name} is already waiting (asked by ${open.createdBy}).`);
    const { askId: _a, ...rest } = input;
    const rec: PostAskRec = {
      id: this.newId('ipa', target.id),
      companyId: 'pwvsb',
      kind: 'post_ask',
      userId: target.id,
      userName: target.name,
      post,
      postLabel,
      input: rest,
      reason,
      status: 'waiting',
      decided: null,
      history: [this.step(user, reason)],
      createdAt: this.now(),
      createdBy: user.name,
      createdById: user.id,
    };
    await this.insert(
      rec,
      user,
      'post_ask',
      user.department === 'it'
        ? `${target.name}: post change to ${postLabel} asked by ${user.name} (IT team); the ACT Director approves it. Reason: ${reason}`
        : `${target.name}: post change to ${postLabel} asked by ${user.name}; it handles money, pay, stock or controlled items, so another of the CoS, DCoS or CEO confirms it. Reason: ${reason}`,
    );
    return rec;
  }

  /** The ask a second person confirms: never their own, and the post and person must be the same. */
  async askFor(user: User, askId: Id, targetId: Id, post: string): Promise<PostAskRec> {
    await this.need();
    const r = (await this.store.get('integrityRecs', askId)) as PostAskRec | undefined;
    if (!r || r.kind !== 'post_ask' || r.status !== 'waiting') throw new BadRequest('That post change is not waiting.');
    if (r.createdById === user.id) throw new BadRequest('You asked for this change, so another of the CoS, DCoS or CEO confirms it.');
    if (r.userId !== targetId || r.post !== post) throw new BadRequest('The person or post differs from what was asked. Ask again.');
    return r;
  }

  /** P199: the person's own ask still waiting (they set it themselves once no approval is needed). */
  async ownAsk(user: User, askId: Id): Promise<PostAskRec | null> {
    if (!(await this.installed())) return null;
    const r = (await this.store.get('integrityRecs', askId)) as PostAskRec | undefined;
    return r && r.kind === 'post_ask' && r.status === 'waiting' && r.createdById === user.id ? r : null;
  }

  /** P191: the post changes waiting for approval, for the Staff posts screen. */
  async waitingPostAsks(): Promise<PostAskRec[]> {
    return (await this.recs()).filter((r): r is PostAskRec => r.kind === 'post_ask' && r.status === 'waiting');
  }

  /**
   * P191 (Fitri, 13 Dec 2026: an old ask kept blocking a new change): once a person's post is set or cleared directly,
   * the asks still waiting for them are closed (withdrawn, with who changed the post), so nothing stale stays open.
   */
  async supersedeAsks(tx: Store, user: User, targetId: Id, note: string): Promise<number> {
    if (!(await this.installed())) return 0;
    const open = (await this.recs()).filter(
      (r): r is PostAskRec => r.kind === 'post_ask' && r.status === 'waiting' && r.userId === targetId,
    );
    for (const r of open) await this.closeAsk(tx, user, r, 'withdrawn', note);
    return open.length;
  }

  async closeAsk(tx: Store, user: User, r: PostAskRec, status: 'done' | 'refused' | 'withdrawn', note: string) {
    await tx.update('integrityRecs', r.id, {
      status,
      decided: this.step(user, note),
      history: [...r.history, this.step(user, `${status}: ${note}`)],
    } as Partial<IntegrityRec>);
  }

  private async postAskStep(user: User, i: Record<string, unknown>) {
    const id = s(i.id, 160);
    const r = (await this.store.get('integrityRecs', id)) as PostAskRec | undefined;
    if (!r || r.kind !== 'post_ask' || r.status !== 'waiting') throw new BadRequest('That post change is not waiting.');
    const withdraw = i.action === 'withdraw';
    // The staff member who asked (HR Administrator, IT team or anyone the ACT Director switched on, Fauzan 9 Dec 2026)
    // may withdraw their own ask; only the CoS, DCoS or CEO refuse or confirm one.
    const asker = withdraw && r.createdById === user.id && user.role === 'pwvsb_officer';
    const setter =
      !user.integration && (user.opsTier === 'ceo' || isHrDirector(user) || isActHead(user) || tunesPostSetters(user) || asker);
    if (!setter) throw new AccessDenied('hr.monitor', '(the CoS, DCoS or CEO)');
    if (withdraw && r.createdById !== user.id) throw new BadRequest('Only the person who asked withdraws it.');
    if (!withdraw && r.createdById === user.id)
      throw new BadRequest('You asked for this change, so another of the CoS, DCoS or CEO decides it.');
    const note = this.reason(i.note, 3);
    return this.store.transaction(async (tx) => {
      await tx.lock?.('integrityRecs', id);
      await this.closeAsk(tx, user, r, withdraw ? 'withdrawn' : 'refused', note);
      await tx.audit({
        at: this.now(),
        actor: user.name,
        companyId: null,
        action: 'integrity.post_ask',
        entity: 'integrity',
        entityId: id,
        summary: `${r.userName}: post change to ${r.postLabel} ${withdraw ? 'withdrawn' : 'refused'}: ${note}`,
      });
      return tx.get('integrityRecs', id);
    });
  }

  // ---------- W1 exit clearance ----------

  /** What a leaver still holds or owes, from the records Prima keeps. */
  async exitItems(p: Person): Promise<string[]> {
    const out: string[] = [];
    const users = (await this.store.list('users', {})).filter((u) => u.personId === p.id);
    const today = this.today();
    for (const u of users)
      if (!accessClosed(u, addDays(p.leaving?.lastDayOn ?? today, 1)))
        out.push(`Prima account ${u.name} is still open after the last day (IT closes it).`);
    const names = new Set([p.name, p.staffNo, ...users.map((u) => u.id), ...users.map((u) => u.name)].map((x) => x.toUpperCase()));
    for (const a of await this.store.list('itAssets', {}))
      if (a.assignedTo && names.has(a.assignedTo.toUpperCase()) && a.status !== 'disposed' && a.status !== 'lost' && a.status !== 'stolen')
        out.push(`IT device ${a.tag} (${a.model}) still assigned.`);
    for (const x of await this.store.list('stockIssues', { companyId: [p.companyId] }))
      if (x.personId === p.id && !x.returned) out.push(`${x.qty} x store item ${x.itemId} not returned.`);
    for (const f of await this.store.list('finStatus', {}))
      for (const a of f.advances ?? [])
        if (users.some((u) => u.id === a.userId) && (a.status === 'open' || a.status === 'submitted'))
          out.push(`Cash advance RM${a.amount.toFixed(2)} (${a.purpose}) not settled.`);
    for (const r of (await this.recs()).filter((r): r is OverpayRec => r.kind === 'overpay'))
      if (r.personId === p.id && (r.status === 'open' || r.status === 'agreed'))
        out.push(`Overpayment RM${(r.amount - r.repaid.reduce((n, x) => n + x.amount, 0)).toFixed(2)} not repaid.`);
    return out;
  }

  /** Final pay waits for a clear exit, or for the HR Director's release with a reason (W1). */
  async exitBlock(p: Person): Promise<string | null> {
    if (!(await this.installed())) return null;
    if (!p.leaving || p.leaving.lastDayOn < RULES.integrityChecks.value.exitFrom) return null;
    if ((await this.recs()).some((r) => r.kind === 'exit' && r.personId === p.id)) return null;
    const items = await this.exitItems(p);
    return items.length
      ? `Exit clearance is not done: ${items.join(' ')} Clear them, or the HR Director releases final pay with a reason.`
      : null;
  }

  private async exitRelease(user: User, i: Record<string, unknown>) {
    if (!this.hrDir(user)) throw new AccessDenied('hr.pay', '(the HR Director releases final pay before the exit is clear)');
    await this.need();
    const p = await this.store.get('people', s(i.personId, 120));
    if (!p || !p.leaving) throw new NotFound('Leaver');
    if (p.id === user.personId) throw new BadRequest('Someone else releases your own final pay.');
    if ((await this.recs()).some((r) => r.kind === 'exit' && r.personId === p.id)) throw new BadRequest('Already released.');
    const note = this.reason(i.note, 10);
    const open = await this.exitItems(p);
    const rec: ExitRec = {
      id: this.newId('iex', p.id),
      companyId: p.companyId,
      kind: 'exit',
      personId: p.id,
      name: p.name,
      openAtRelease: open,
      history: [this.step(user, note)],
      createdAt: this.now(),
      createdBy: user.name,
      createdById: user.id,
    };
    return this.insert(
      rec,
      user,
      'exit.release',
      `${p.name}: final pay released by the HR Director with ${open.length} item(s) still open (${open.join(' ')}). Reason: ${note}`,
    );
  }

  // ---------- W3 overpayments ----------

  private async overpay(user: User, op: string, i: Record<string, unknown>) {
    const hrOrFin = this.hrStaff(user) || this.finance(user);
    if (op === 'overpay.add') {
      if (!hrOrFin) throw new AccessDenied('hr.pay', '(HR or Finance records an overpayment)');
      await this.need();
      const p = await this.store.get('people', s(i.personId, 120));
      if (!p) throw new NotFound('Staff member');
      if (p.id === user.personId) throw new BadRequest('Someone else records your own overpayment.');
      const amount = money(i.amount);
      if (!(amount > 0) || amount > 1_000_000) throw new BadRequest('Give the amount paid too much.');
      const cause = this.reason(i.cause, 5);
      const foundOn = isDate(i.foundOn) && i.foundOn <= this.today() ? i.foundOn : this.today();
      return this.store.transaction(async (tx) => {
        const docIds = await this.docs(tx, user, p.companyId, i.proof, 'the working or payslip', false);
        const rec: OverpayRec = {
          id: this.newId('iop', p.id),
          companyId: p.companyId,
          kind: 'overpay',
          personId: p.id,
          staffNo: p.staffNo,
          name: p.name,
          amount,
          cause,
          foundOn,
          docIds,
          plan: null,
          repaid: [],
          writtenOff: null,
          status: 'open',
          history: [this.step(user, cause)],
          createdAt: this.now(),
          createdBy: user.name,
          createdById: user.id,
        };
        await tx.insert('integrityRecs', rec);
        await tx.audit({
          at: this.now(),
          actor: user.name,
          companyId: p.companyId,
          action: 'integrity.overpay',
          entity: 'integrity',
          entityId: rec.id,
          summary: `${p.name} (${p.staffNo}): overpaid RM${amount.toFixed(2)} found ${foundOn}: ${cause}. The staff member is told and agrees a repayment plan.`,
        });
        return rec;
      });
    }
    const id = s(i.id, 160);
    if (op === 'overpay.plan') {
      if (!hrOrFin) throw new AccessDenied('hr.pay', '(HR or Finance)');
      const monthly = money(i.monthly);
      const fromMonth = s(i.fromMonth, 7);
      if (!(monthly > 0)) throw new BadRequest('Give the monthly amount agreed.');
      if (!isMonth(fromMonth)) throw new BadRequest('Choose the first month.');
      if (!isDate(i.agreedOn) || i.agreedOn > this.today()) throw new BadRequest('Give the date the staff member agreed in writing.');
      const agreedOn = i.agreedOn;
      await this.need();
      return this.store.transaction(async (tx) => {
        const r = (await tx.get('integrityRecs', id)) as OverpayRec | undefined;
        if (!r || r.kind !== 'overpay') throw new NotFound('Overpayment');
        if (r.status !== 'open') throw new BadRequest('A plan is already agreed or the overpayment is closed.');
        if (monthly > r.amount) throw new BadRequest('The monthly amount is more than what is owed.');
        const docIds = await this.docs(tx, user, r.companyId, i.proof, "the staff member's signed agreement", true);
        const note = `Plan RM${monthly.toFixed(2)} a month from ${fromMonth}, agreed ${agreedOn}. Deductions stay within the Employment Act limits; HR checks the month's total.`;
        await tx.update('integrityRecs', id, {
          plan: { ...this.step(user, note), monthly, fromMonth, agreedOn, docIds },
          status: 'agreed',
          history: [...r.history, this.step(user, note)],
        } as Partial<IntegrityRec>);
        await tx.audit({
          at: this.now(),
          actor: user.name,
          companyId: r.companyId,
          action: 'integrity.overpay.plan',
          entity: 'integrity',
          entityId: id,
          summary: `${r.name}: ${note}`,
        });
        return tx.get('integrityRecs', id);
      });
    }
    if (op === 'overpay.repay') {
      if (!this.finance(user)) throw new AccessDenied('hr.pay', '(Finance records a repayment)');
      const amount = money(i.amount);
      const ref = s(i.ref, 80);
      if (!(amount > 0)) throw new BadRequest('Give the amount repaid.');
      if (ref.length < 3) throw new BadRequest('Give the payroll month or bank reference.');
      const on = isDate(i.on) && i.on <= this.today() ? i.on : this.today();
      return this.patch<OverpayRec>(user, id, 'overpay', 'overpay.repay', (r) => {
        if (r.status !== 'agreed' && r.status !== 'open') throw new BadRequest('This overpayment is closed.');
        const owed = r2(r.amount - r.repaid.reduce((n, x) => n + x.amount, 0));
        if (amount > owed + 0.005) throw new BadRequest(`Only RM${owed.toFixed(2)} is owed.`);
        const repaid = [...r.repaid, { on, amount, ref, by: user.name, at: this.now() }];
        const done = Math.abs(owed - amount) < 0.005;
        return {
          patch: { repaid, ...(done ? { status: 'repaid' as const } : {}) },
          summary: `${r.name}: RM${amount.toFixed(2)} repaid (${ref})${done ? ', all repaid' : `, RM${(owed - amount).toFixed(2)} left`}`,
        };
      });
    }
    if (op === 'overpay.write_off') {
      if (!this.fd(user)) throw new AccessDenied('hr.pay', '(the Finance Director or the CEO writes off an overpayment)');
      const note = this.reason(i.note, 10);
      return this.patch<OverpayRec>(user, id, 'overpay', 'overpay.write_off', (r) => {
        if (r.status === 'repaid' || r.status === 'written_off') throw new BadRequest('This overpayment is closed.');
        if (r.createdById === user.id) throw new BadRequest('You recorded it, so someone else writes it off.');
        return {
          patch: { writtenOff: this.step(user, note), status: 'written_off' },
          summary: `${r.name}: overpayment written off: ${note}`,
        };
      });
    }
    throw new BadRequest('Unknown overpayment step.');
  }

  // ---------- W4 client price revision ----------

  private async priceRev(user: User, op: string, i: Record<string, unknown>) {
    if (op === 'price_rev.add') {
      const a = await this.store.get('clientAccounts', s(i.accountId, 120));
      if (!a) throw new NotFound('Client');
      if (!this.cm(user, a.companyId) && !actsAsCoo(user) && !this.ceo(user))
        throw new AccessDenied('view', '(the company manager, the COO or the CEO)');
      await this.need();
      const cause = i.cause === 'min_wage' || i.cause === 'statutory' ? i.cause : 'other';
      if (!isDate(i.effectiveOn)) throw new BadRequest('Give the date the new rate should start.');
      const oldRate = money(i.oldRate);
      const newRate = money(i.newRate);
      if (!(oldRate > 0) || !(newRate > 0)) throw new BadRequest('Give the current rate and the new rate.');
      const note = this.reason(i.note, 5);
      const rec: PriceRevRec = {
        id: this.newId('ipr', a.id),
        companyId: a.companyId,
        kind: 'price_rev',
        accountId: a.id,
        clientName: a.name,
        cause,
        effectiveOn: i.effectiveOn,
        oldRate,
        newRate,
        sent: null,
        answer: null,
        status: 'draft',
        history: [this.step(user, note)],
        createdAt: this.now(),
        createdBy: user.name,
        createdById: user.id,
      };
      return this.insert(
        rec,
        user,
        'price_rev',
        `${a.name}: price revision RM${oldRate.toFixed(2)} -> RM${newRate.toFixed(2)} from ${i.effectiveOn} (${cause === 'min_wage' ? 'minimum wage' : cause === 'statutory' ? 'statutory cost' : 'other'}): ${note}`,
      );
    }
    const id = s(i.id, 160);
    await this.need();
    const r = (await this.store.get('integrityRecs', id)) as PriceRevRec | undefined;
    if (!r || r.kind !== 'price_rev') throw new NotFound('Price revision');
    if (!this.cm(user, r.companyId) && !actsAsCoo(user) && !this.ceo(user))
      throw new AccessDenied('view', '(the company manager, the COO or the CEO)');
    if (op === 'price_rev.sent') {
      if (r.status !== 'draft') throw new BadRequest('The letter is already sent.');
      const ref = s(i.ref, 80);
      if (ref.length < 3) throw new BadRequest('Give the letter reference.');
      const on = isDate(i.on) && i.on <= this.today() ? i.on : this.today();
      return this.store.transaction(async (tx) => {
        await tx.lock?.('integrityRecs', id);
        const docIds = await this.docs(tx, user, r.companyId, i.proof, 'the letter sent to the client', true);
        await tx.update('integrityRecs', id, {
          sent: { ...this.step(user, ref), on, ref, docIds },
          status: 'sent',
          history: [...r.history, this.step(user, `Letter ${ref} sent ${on}`)],
        } as Partial<IntegrityRec>);
        await tx.audit({
          at: this.now(),
          actor: user.name,
          companyId: r.companyId,
          action: 'integrity.price_rev.sent',
          entity: 'integrity',
          entityId: id,
          summary: `${r.clientName}: price revision letter ${ref} sent ${on}.`,
        });
        return tx.get('integrityRecs', id);
      });
    }
    if (op === 'price_rev.answer') {
      if (r.status === 'draft') throw new BadRequest('Send the letter first.');
      if (r.status === 'accepted' || r.status === 'refused') throw new BadRequest('The client already answered.');
      const result = i.result === 'accepted' || i.result === 'refused' ? i.result : 'negotiating';
      const note = this.reason(i.note, 3);
      const on = isDate(i.on) && i.on <= this.today() ? i.on : this.today();
      return this.store.transaction(async (tx) => {
        await tx.lock?.('integrityRecs', id);
        const docIds = await this.docs(tx, user, r.companyId, i.proof, "the client's answer", result === 'accepted');
        await tx.update('integrityRecs', id, {
          answer: { ...this.step(user, note), result, on, docIds },
          status: result,
          history: [...r.history, this.step(user, `${result}: ${note}`)],
        } as Partial<IntegrityRec>);
        await tx.audit({
          at: this.now(),
          actor: user.name,
          companyId: r.companyId,
          action: 'integrity.price_rev.answer',
          entity: 'integrity',
          entityId: id,
          summary: `${r.clientName}: client ${result} the price revision (${on}). ${result === 'accepted' ? 'Record the new rate as a signed contract variation.' : ''} ${note}`,
        });
        return tx.get('integrityRecs', id);
      });
    }
    throw new BadRequest('Unknown price revision step.');
  }

  // ---------- W5 access review ----------

  private async accessReview(user: User, i: Record<string, unknown>) {
    if (!this.hrDir(user)) throw new AccessDenied('hr.monitor', '(the HR Director or the CEO reviews who has access)');
    await this.need();
    const u = await this.store.get('users', s(i.userId, 120));
    if (!u || u.integration) throw new NotFound('Account');
    if (u.id === user.id) throw new BadRequest('Someone else reviews your own access.');
    const leader = !!u.leadership || u.opsTier === 'ceo' || u.opsTier === 'coo' || u.role === 'director';
    if (leader && !this.ceo(user)) throw new BadRequest("A leader's access is reviewed by the CEO.");
    const outcome = i.outcome === 'change' ? 'change' : 'keep';
    const note = this.reason(i.note, outcome === 'change' ? 5 : 3);
    const rec: AccessReviewRec = {
      id: this.newId('iar', u.id),
      companyId: u.companyIds[0] ?? 'pwvsb',
      kind: 'access_review',
      userId: u.id,
      userName: u.name,
      outcome,
      history: [this.step(user, note)],
      createdAt: this.now(),
      createdBy: user.name,
      createdById: user.id,
    };
    return this.insert(
      rec,
      user,
      'access_review',
      `${u.name}: access reviewed, ${outcome === 'keep' ? 'kept as it is' : 'to change (raise it in Accounts and Access)'}: ${note}`,
    );
  }

  // ---------- T6 done as the CEO ----------

  async ceoWeek(user: User) {
    if (!this.boardWatcher(user)) throw new AccessDenied('view', '(the Chairman, the Vice Chairman, the CEO and the ACT Director)');
    const ceos = (await this.store.list('users', {})).filter((u) => u.opsTier === 'ceo' && !u.integration);
    const since = `${addDays(this.today(), -7)}T00:00:00+08:00`;
    const rows: { at: IsoDateTime; actor: string; action: string; summary: string }[] = [];
    for (const c of ceos)
      for (const a of await this.store.list('audit', { actor: c.name }))
        if (toMs(a.at) >= toMs(since)) rows.push({ at: a.at, actor: a.actor, action: a.action, summary: a.summary });
    rows.sort((a, b) => b.at.localeCompare(a.at));
    const byKind = new Map<string, number>();
    for (const r of rows)
      byKind.set(r.action.split('.').slice(0, 2).join('.'), (byKind.get(r.action.split('.').slice(0, 2).join('.')) ?? 0) + 1);
    return {
      from: addDays(this.today(), -7),
      to: this.today(),
      total: rows.length,
      byKind: [...byKind.entries()].map(([k, n]) => ({ kind: k, count: n })).sort((a, b) => b.count - a.count),
      rows: rows.slice(0, 300),
    };
  }

  // ---------- the board ----------

  async board(user: User) {
    const installed = await this.installed();
    const recs = installed ? await this.recs() : [];
    const ids = new Set(await this.companies(user));
    const today = this.today();
    const lastMonth = (() => {
      const [y, m] = today.slice(0, 7).split('-').map(Number);
      return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
    })();
    const mine = <T extends IntegrityRec>(k: T['kind']) =>
      recs.filter((r): r is T => r.kind === k && (ids.has(r.companyId) || r.companyId === 'pwvsb'));
    const out: Record<string, unknown> = {
      installed,
      missing: installed ? null : INTEGRITY_MISSING,
      today,
      lastMonth,
      roles: [] as string[],
    };
    const roles = out.roles as string[];
    if (this.finance(user) || this.fd(user)) {
      roles.push('finance');
      const staffRuns = (await this.store.list('staffPayRuns', {})).filter((r) => ids.has(r.companyId) && !!r.paid);
      const guardRuns = (await this.store.list('guardPayRuns', {})).filter((r) => ids.has(r.companyId) && !!r.paid);
      const loaded = new Set(mine<BankResultRec>('bank_result').map((r) => r.runId));
      out.bank = {
        due: [
          ...staffRuns
            .filter((r) => !loaded.has(r.id))
            .map((r) => ({ runKind: 'staff_pay', runId: r.id, companyId: r.companyId, period: r.period, paidBy: r.paid?.by ?? '' })),
          ...guardRuns
            .filter((r) => !loaded.has(r.id))
            .map((r) => ({ runKind: 'guard_pay', runId: r.id, companyId: r.companyId, period: r.period, paidBy: r.paid?.by ?? '' })),
        ],
        results: mine<BankResultRec>('bank_result')
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, 60),
        canReview: this.fd(user),
      };
    }
    if (this.hrStaff(user) || this.finance(user)) {
      roles.push('hr');
      const people = (await this.store.list('people', { companyId: [...ids] })).filter((p) => p.role === 'office');
      const firstDone = new Set(mine<FirstPayRec>('first_pay').map((r) => r.personId));
      const from = RULES.integrityChecks.value.firstPayFrom;
      out.firstPay = people
        .filter((p) => p.hiredOn >= from && !firstDone.has(p.id) && p.status === 'active')
        .map((p) => ({ personId: p.id, staffNo: p.staffNo, name: p.name, companyId: p.companyId, hiredOn: p.hiredOn }));
      const hired = (await this.store.list('applicants', {}))
        .filter((a) => a.status === 'hired' && ids.has(a.companyId))
        .map((a) => ({ id: a.id, name: a.name, companyId: a.companyId, vacancyId: a.vacancyId }));
      out.hiredApplicants = hired;
      const released = new Set(mine<ExitRec>('exit').map((r) => r.personId));
      const leavers = people.filter(
        (p) => p.leaving && p.leaving.lastDayOn >= addDays(today, -60) && p.leaving.lastDayOn >= RULES.integrityChecks.value.exitFrom,
      );
      out.exits = await Promise.all(
        leavers.map(async (p) => ({
          personId: p.id,
          name: p.name,
          staffNo: p.staffNo,
          lastDay: p.leaving!.lastDayOn,
          items: await this.exitItems(p),
          released: released.has(p.id),
        })),
      );
      out.overpays = mine<OverpayRec>('overpay').sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      out.staff = people
        .filter((p) => p.status === 'active')
        .map((p) => ({ personId: p.id, name: p.name, staffNo: p.staffNo, companyId: p.companyId }));
      out.canHrDirector = this.hrDir(user);
    }
    if (this.hrDir(user)) {
      roles.push('access');
      const last = new Map<Id, string>();
      for (const r of mine<AccessReviewRec>('access_review')) if ((last.get(r.userId) ?? '') < r.createdAt) last.set(r.userId, r.createdAt);
      const due = addDays(today, -RULES.integrityChecks.value.accessReviewDays);
      out.access = (await this.store.list('users', {}))
        .filter((u) => !u.integration && !accessClosed(u, today) && u.id !== user.id)
        .map((u) => ({
          userId: u.id,
          name: u.name,
          title: u.title,
          last: last.get(u.id) ?? null,
          due: !last.get(u.id) || dateOf(last.get(u.id)!) < due,
        }))
        .sort((a, b) => Number(b.due) - Number(a.due) || a.name.localeCompare(b.name));
    }
    const cmCompanies = user.role === 'company_manager' ? user.companyIds.filter((c) => ids.has(c)) : [];
    const coo = !user.integration && actsAsCoo(user);
    if (cmCompanies.length || coo) {
      roles.push('company');
      const list = coo ? [...ids] : cmCompanies;
      const done = new Map(mine<CallbackRec>('callback').map((r) => [r.slipKey, r]));
      const faceDone = new Map(mine<FaceSpotRec>('face_spot').map((r) => [r.clockId, r]));
      out.callbacks = [];
      out.faceSpots = [];
      for (const c of list.slice(0, 60)) {
        for (const x of await this.callbackSample(c, lastMonth))
          (out.callbacks as unknown[]).push({
            companyId: c,
            month: lastMonth,
            slipKey: x.key,
            label: x.label,
            uploadedBy: x.by,
            done: done.get(x.key) ?? null,
          });
        for (const k of await this.faceSample(c, lastMonth))
          (out.faceSpots as unknown[]).push({
            companyId: c,
            month: lastMonth,
            clockId: k.id,
            name: k.userName,
            at: k.in.receivedAt,
            image: k.faceCheck?.image || k.in.image,
            done: faceDone.get(k.id) ?? null,
          });
      }
      out.priceRevs = mine<PriceRevRec>('price_rev').sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      out.clients = (await this.store.list('clientAccounts', {}))
        .filter((a) => list.includes(a.companyId))
        .map((a) => ({ id: a.id, name: a.name, companyId: a.companyId }));
      out.headcounts = mine<HeadcountRec>('headcount').filter((r) => list.includes(r.companyId));
    }
    if (user.role === 'company_manager' || user.role === 'admin_exec') roles.push('office_code');
    if (this.isAct(user)) {
      roles.push('act');
      out.headcountsAll = mine<HeadcountRec>('headcount');
      out.companies = (await this.store.list('companies', {})).map((c) => ({ id: c.id, name: c.name }));
    }
    // P189: the ACT Director approves the IT team's post changes, so sees them too.
    if (this.ceo(user) || isHrDirector(user) || isActHead(user)) {
      roles.push('posts');
      out.postAsks = recs
        .filter((r): r is PostAskRec => r.kind === 'post_ask')
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 40);
    }
    if (this.boardWatcher(user)) roles.push('ceo_week');
    return out;
  }

  /** Home lines: a bank mismatch for the FD, waiting post changes, samples to confirm. */
  async homeItems(user: User): Promise<HomeItem[]> {
    if (!(await this.installed())) return [];
    const recs = await this.recs();
    const out: HomeItem[] = [];
    const go = { view: 'integrity' as const };
    if (this.fd(user)) {
      const n = recs.filter((r) => r.kind === 'bank_result' && r.problems > 0 && !r.review).length;
      if (n)
        out.push({
          tone: 'warn',
          tag: 'Bank',
          title: `${n} bank result file${n === 1 ? '' : 's'} do not match the approved pay`,
          detail: 'Review each line that differs; ACT sees it too.',
          go,
        });
    }
    if (this.ceo(user) || isHrDirector(user) || isActHead(user)) {
      const n = recs.filter((r) => r.kind === 'post_ask' && r.status === 'waiting' && r.createdById !== user.id).length;
      if (n)
        out.push({
          tone: 'warn',
          tag: 'Posts',
          title: `${n} post change${n === 1 ? '' : 's'} wait for a second person`,
          detail: "Money posts need another of the CoS, DCoS or CEO; the IT team's changes need the ACT Director.",
          go,
        });
    }
    if (user.leadership === 'chairman' || user.leadership === 'vice_chairman')
      out.push({
        tone: 'info',
        tag: 'Weekly',
        title: 'What was done as the CEO this week',
        detail: 'Read the list of the CEO account’s actions.',
        go,
      });
    return out;
  }

  // ---------- flag-only ACT lists ----------

  async anomalies(): Promise<AnomalyGroup[]> {
    const cfg = RULES.integrityChecks.value;
    const since = addDays(this.today(), -RULES.actFraud.value.lookBackDays);
    const [people, accounts, suppliers, purchases, expenses, decls, jaRecs, attendance, approvals, claims, docs, leaves] =
      await Promise.all([
        this.store.list('people', {}),
        this.store.list('staffAccounts', {}).catch(() => []),
        this.store.list('purSuppliers', {}),
        this.store.list('purRequests', {}),
        this.store.list('expenseRequests', {}),
        this.store.list('ethicsDeclarations', {}).catch(() => []),
        this.store.list('jaRecords', {}).catch(() => []),
        this.store.list('attendance', {}),
        this.store.list('siteHoursApprovals', {}).catch(() => []),
        this.store.list('staffClaims', {}),
        this.store.list('evidenceDocs', {}).catch(() => []),
        this.store.list('leaveRequests', {}),
      ]);
    const photos = await this.store.list('evidencePhotos', {}).catch(() => [] as EvidencePhoto[]);
    const recs = await this.recs();
    const groups: AnomalyGroup[] = [];
    const personById = new Map(people.map((p) => [p.id, p]));

    // T2: two staff records with one salary account.
    const byAcc = new Map<string, Person[]>();
    for (const a of accounts) {
      const d = digits(a.accountFull);
      const p = personById.get(a.personId);
      if (d.length >= 6 && p && p.status === 'active') byAcc.set(d, [...(byAcc.get(d) ?? []), p]);
    }
    for (const p of people) {
      const d = digits(p.bankAccountFull);
      if (d.length >= 6 && p.status === 'active' && !(byAcc.get(d) ?? []).some((x) => x.id === p.id))
        byAcc.set(d, [...(byAcc.get(d) ?? []), p]);
    }
    groups.push({
      key: 'staff_shared_account',
      title: 'Two staff records with one salary account',
      why: 'More than one active staff or guard record lists the same salary account. A family account can be genuine; a person checks the bank letter of each.',
      items: [...byAcc.entries()]
        .filter(([, ps]) => ps.length > 1)
        .map(([d, ps]) => ({
          id: `acct:${sha256Hex(d).slice(0, 16)}`,
          ref: ps.map((p) => p.staffNo).join(', '),
          text: `${ps.map((p) => `${p.name} (${p.staffNo})`).join(' and ')} share a salary account ending ${d.slice(-4)}.`,
          at: this.today(),
        })),
    });

    // W2/T1: bank result lines that do not match.
    groups.push({
      key: 'bank_result_mismatch',
      title: 'Bank paid something other than the approved run',
      why: "The bank's result file differs from the approved pay run on these lines (amount, account, missing or extra). The Finance Director explains each; a person in ACT checks the explanation.",
      items: recs
        .filter((r): r is BankResultRec => r.kind === 'bank_result' && r.problems > 0)
        .map((r) => ({
          id: `bank:${r.id}`,
          ref: `${r.runKind === 'staff_pay' ? 'Staff' : 'Guard'} pay ${r.period}`,
          text: `${r.problems} line(s) differ: ${r.lines
            .filter((l) => l.problem)
            .slice(0, 6)
            .map((l) => `${l.staffNo || l.name || 'unknown'} ${l.problem}`)
            .join(', ')}${r.review ? `. FD: ${r.review.note}` : '. Not reviewed yet.'}`,
          at: dateOf(r.createdAt),
        })),
    });

    // T9: guards paid by JA with no attendance in Prima that month.
    const attended = new Set(attendance.filter((a) => a.clockIn).map((a) => `${a.personId}|${dateOf(a.clockIn!).slice(0, 7)}`));
    const peopleByNo = new Map(people.map((p) => [`${p.companyId}|${p.staffNo.trim().toUpperCase()}`, p]));
    const ghosts: AnomalyGroup['items'] = [];
    for (const j of jaRecs as { id: Id; companyId: Id; dataset: string; paySummary?: { staffNo: string; period: string; net: number } }[]) {
      if (j.dataset !== 'paySummary' || !j.paySummary || !(j.paySummary.net > 0) || `${j.paySummary.period}-28` < since) continue;
      const p = peopleByNo.get(`${j.companyId}|${j.paySummary.staffNo.trim().toUpperCase()}`);
      if (p && !attended.has(`${p.id}|${j.paySummary.period}`))
        ghosts.push({
          id: `ja:${j.id}`,
          ref: `${p.staffNo} ${j.paySummary.period}`,
          text: `${p.name} (${p.staffNo}) paid RM${j.paySummary.net.toFixed(2)} by the JA app for ${j.paySummary.period} with no clock-in recorded in Prima that month.`,
          at: `${j.paySummary.period}-28`,
        });
    }
    groups.push({
      key: 'ja_paid_no_attendance',
      title: 'Paid by JA with no attendance in Prima',
      why: 'The JA salary file pays a guard who has no clock-in in Prima that month. The attendance may be only in JA; a person checks the roster and the site.',
      items: ghosts,
    });

    // T10: big or repeated extra site hours (Fauzan, 28 Nov 2026: the OD or OGM sets them on their own lines; flag only).
    const bySiteMonth = new Map<string, { extra: number; n: number; by: Set<string>; companyId: Id; siteId: Id; month: string }>();
    for (const a of approvals as { siteId: Id; month: string; extraHours: number; approvedBy: string; companyId: Id }[]) {
      if (`${a.month}-28` < since) continue;
      const k = `${a.siteId}|${a.month}`;
      const cur = bySiteMonth.get(k) ?? { extra: 0, n: 0, by: new Set<string>(), companyId: a.companyId, siteId: a.siteId, month: a.month };
      cur.extra += a.extraHours;
      cur.n += 1;
      cur.by.add(a.approvedBy);
      bySiteMonth.set(k, cur);
    }
    groups.push({
      key: 'site_hours_big',
      title: 'Large or repeated extra site hours',
      why: `Extra man-hours of more than ${cfg.siteHoursFlag} in a month at one site, or approved ${cfg.siteHoursRepeat} or more times in a month. They silence the over-hours flag on the pay run; a person checks the client request or VO behind them.`,
      items: [...bySiteMonth.values()]
        .filter((x) => x.extra > cfg.siteHoursFlag || x.n >= cfg.siteHoursRepeat)
        .map((x) => ({
          id: `hours:${x.siteId}:${x.month}`,
          ref: `${x.siteId} ${x.month}`,
          text: `${x.extra} extra hours in ${x.n} approval(s) by ${[...x.by].join(', ')}.`,
          at: `${x.month}-28`,
        })),
    });

    // T14: quotes from linked suppliers, and the same winner over the same losers.
    const supById = new Map(suppliers.map((x) => [x.id, x]));
    const linkItems: AnomalyGroup['items'] = [];
    const sets = new Map<string, { winner: string; refs: string[] }[]>();
    for (const r of purchases) {
      if (dateOf(r.at) < since || r.quotes.length < 2) continue;
      const qs = r.quotes.map((q) => supById.get(q.supplierId)).filter((x): x is NonNullable<typeof x> => !!x);
      const pairs: string[] = [];
      for (let a = 0; a < qs.length; a++)
        for (let b = a + 1; b < qs.length; b++) {
          const x = qs[a];
          const y = qs[b];
          if (x.id === y.id) continue;
          const why =
            digits(x.bank?.account).length >= 6 && digits(x.bank?.account) === digits(y.bank?.account)
              ? 'the same bank account'
              : x.ssmNo && x.ssmNo.replace(/\W/g, '') === y.ssmNo.replace(/\W/g, '')
                ? 'the same SSM number'
                : plainName(x.name).length >= 4 && plainName(x.name) === plainName(y.name)
                  ? 'nearly the same name'
                  : '';
          if (why) pairs.push(`${x.name} and ${y.name} (${why})`);
        }
      if (pairs.length)
        linkItems.push({ id: `quotes:${r.id}`, ref: r.ref, text: `${r.title}: quotes from ${pairs.join('; ')}.`, at: dateOf(r.at) });
      if (r.chosenSupplierId && qs.length >= 3) {
        const k = qs
          .map((x) => x.id)
          .sort()
          .join('+');
        sets.set(k, [...(sets.get(k) ?? []), { winner: r.chosenSupplierId, refs: [r.ref] }]);
      }
    }
    for (const [k, list] of sets) {
      const wins = new Map<string, number>();
      for (const l of list) wins.set(l.winner, (wins.get(l.winner) ?? 0) + 1);
      for (const [w, n] of wins)
        if (n >= cfg.repeatWinner)
          linkItems.push({
            id: `rotation:${k}:${w}`,
            ref: list.flatMap((l) => l.refs).join(', '),
            text: `${supById.get(w)?.name ?? w} won ${n} times against the same suppliers (${k
              .split('+')
              .map((id) => supById.get(id)?.name ?? id)
              .join(', ')}).`,
            at: this.today(),
          });
    }
    groups.push({
      key: 'quote_links',
      title: 'Quotes from linked suppliers',
      why: 'Quotes in one purchase come from suppliers that share a bank account, SSM number or name, or one supplier keeps winning against the same others. A person checks whether the quotes were independent.',
      items: linkItems,
    });

    // T15: a purchase decided by someone who declared an interest in the chosen supplier.
    const interestItems: AnomalyGroup['items'] = [];
    for (const d of decls as { userId: Id; name: string; interests: string; year: number }[]) {
      const text = plainName(d.interests);
      if (text.length < 4) continue;
      for (const r of purchases) {
        if (dateOf(r.at) < since || !r.chosenSupplierId) continue;
        const sup = supById.get(r.chosenSupplierId);
        const n = sup ? plainName(sup.name) : '';
        if (n.length < 4 || !text.includes(n)) continue;
        const involved = r.raisedById === d.userId || r.approvals.some((a) => a.byId === d.userId);
        if (involved)
          interestItems.push({
            id: `interest:${r.id}:${d.userId}`,
            ref: r.ref,
            text: `${d.name} declared an interest naming ${sup!.name} and ${r.raisedById === d.userId ? 'raised' : 'approved'} ${r.ref} (${r.title}) that chose it.`,
            at: dateOf(r.at),
          });
      }
    }
    groups.push({
      key: 'interest_purchase',
      title: 'Purchase decided by someone with a declared interest',
      why: 'The person declared an interest naming the supplier, then raised or approved a purchase from it. A declared interest can be managed; a person checks it was.',
      items: interestItems,
    });

    // T18: two people who approve for each other.
    const pair = new Map<string, number>();
    const add = (from: Id, to: Id) => {
      if (from && to && from !== to) pair.set(`${from}>${to}`, (pair.get(`${from}>${to}`) ?? 0) + 1);
    };
    for (const r of purchases) if (dateOf(r.at) >= since) for (const a of r.approvals) add(r.raisedById, a.byId);
    for (const e of expenses)
      if ((e.submittedAt ?? e.createdAt ?? '') >= since)
        for (const st of [e.headCheck, e.cosApproval, e.cooDecision])
          if (st && (st as { userId?: Id }).userId) add(e.userId, (st as { userId: Id }).userId);
    const userName = new Map((await this.store.list('users', {})).map((u) => [u.id, u.name]));
    const pairItems: AnomalyGroup['items'] = [];
    for (const [k, n] of pair) {
      const [a, b] = k.split('>');
      if (a > b) continue;
      const back = pair.get(`${b}>${a}`) ?? 0;
      if (n >= cfg.pairMin && back >= cfg.pairMin)
        pairItems.push({
          id: `pair:${a}:${b}`,
          ref: `${userName.get(a) ?? a} / ${userName.get(b) ?? b}`,
          text: `${userName.get(a) ?? a} and ${userName.get(b) ?? b} approve each other's requests (${n} one way, ${back} the other).`,
          at: this.today(),
        });
    }
    groups.push({
      key: 'approval_pairs',
      title: 'Two people who approve for each other',
      why: 'Each raises requests the other approves, again and again. Small teams do this honestly; a person checks the requests.',
      items: pairItems,
    });

    // T21: big approvals at night or within minutes of being sent.
    const fast: AnomalyGroup['items'] = [];
    for (const r of purchases) {
      if (dateOf(r.at) < since || r.total < cfg.fastAmount) continue;
      for (const a of r.approvals) {
        const hour = Number(a.at.slice(11, 13));
        const night = hour >= cfg.nightFrom || hour < cfg.nightTo;
        const sentAt = r.submitted?.at ?? null;
        const quick = sentAt ? (toMs(a.at) - toMs(sentAt)) / 60_000 < cfg.fastMinutes : false;
        if (night || quick)
          fast.push({
            id: `fast:${r.id}:${a.byId}:${a.tier}`,
            ref: r.ref,
            text: `${a.by} approved ${r.ref} RM${r.total.toFixed(2)} ${night ? `at ${a.at.slice(11, 16)}` : ''}${night && quick ? ', ' : ''}${quick ? `${Math.max(0, Math.round((toMs(a.at) - toMs(sentAt!)) / 60_000))} min after it was sent` : ''}.`,
            at: dateOf(a.at),
          });
      }
    }
    groups.push({
      key: 'fast_approvals',
      title: 'Large approvals at night or in minutes',
      why: `Purchases of RM${cfg.fastAmount.toLocaleString('en-MY')} or more approved between ${cfg.nightFrom}:00 and ${cfg.nightTo}:00, or within ${cfg.fastMinutes} minutes of being sent. Often genuine; a person checks the approver read the papers.`,
      items: fast,
    });

    // T11: receipt signs (date clashes, edit signs, read vs typed, round amounts).
    const leaveDays = new Map<Id, { from: IsoDate; to: IsoDate }[]>();
    for (const l of leaves)
      if (l.status === 'approved') leaveDays.set(l.personId, [...(leaveDays.get(l.personId) ?? []), { from: l.from, to: l.to }]);
    const docById = new Map(
      (
        docs as {
          id: Id;
          data?: string;
          name: string;
          wallet?: {
            read: { amount: number | null; date: IsoDate | null } | null;
            confirmed: { amount: number; date: IsoDate } | null;
          } | null;
        }[]
      ).map((d) => [d.id, d]),
    );
    const receipt: AnomalyGroup['items'] = [];
    for (const c of claims) {
      if (c.date < since || c.status === 'rejected') continue;
      const p = personById.get(c.personId);
      const why: string[] = [];
      if (p && c.date < p.hiredOn) why.push(`dated before the hire date ${p.hiredOn}`);
      if (c.travel && (leaveDays.get(c.personId) ?? []).some((l) => c.date >= l.from && c.date <= l.to))
        why.push('a travel claim dated on approved leave');
      if (c.amount >= cfg.roundFrom && c.amount % 50 === 0) why.push(`a round amount RM${c.amount}`);
      for (const id of c.receiptIds ?? []) {
        const d = docById.get(id);
        if (!d) continue;
        const signs = d.data ? editSignsIn(d.data) : [];
        if (signs.length) why.push(`file ${d.name} carries editor marks (${signs.join(', ')})`);
        const w = d.wallet;
        if (w?.read?.amount != null && w.confirmed && Math.abs(w.read.amount - w.confirmed.amount) > Math.max(1, w.read.amount * 0.05))
          why.push(`the phone read RM${w.read.amount} but RM${w.confirmed.amount} was typed`);
        if (w?.read?.date && w.confirmed && w.read.date !== w.confirmed.date)
          why.push(`the phone read ${w.read.date} but ${w.confirmed.date} was typed`);
      }
      if (why.length)
        receipt.push({
          id: `receipt:${c.id}`,
          ref: c.id,
          text: `${c.personName}: ${c.kind.toLowerCase()} claim RM${c.amount} on ${c.date}: ${why.join('; ')}.`,
          at: c.date,
        });
    }
    // The same receipt file on two claims, by one person or two (Fauzan, 2 Dec 2026: "I want all is built").
    const claimsByFile = new Map<string, { claim: (typeof claims)[number]; name: string }[]>();
    for (const c of claims) {
      if (c.date < since || c.status === 'rejected') continue;
      for (const id of c.receiptIds ?? []) {
        const d = docById.get(id) as { sha256?: string; name: string } | undefined;
        if (!d?.sha256) continue;
        const list = claimsByFile.get(d.sha256) ?? [];
        if (!list.some((x) => x.claim.id === c.id)) claimsByFile.set(d.sha256, [...list, { claim: c, name: d.name }]);
      }
    }
    const twice: AnomalyGroup['items'] = [];
    for (const [sha, list] of claimsByFile) {
      if (list.length < 2) continue;
      const last = list
        .map((x) => x.claim.date)
        .sort()
        .at(-1)!;
      twice.push({
        id: `receipt_file:${sha.slice(0, 16)}`,
        ref: list.map((x) => x.claim.id).join(', '),
        text: `The same receipt file ${list[0].name} is on ${list.length} claims: ${list.map((x) => `${x.claim.personName} RM${x.claim.amount} on ${x.claim.date}`).join('; ')}.`,
        at: last,
      });
    }
    groups.push({
      key: 'receipt_file_twice',
      title: 'One receipt file on two claims',
      why: 'The very same receipt file is attached to more than one claim. A shared bill or a mistake is possible; a person checks who paid it.',
      items: twice,
    });

    // Reused photos: a camera photo that looks the same as one on another record (picture fingerprint, not the file).
    const hashed: HashedPhoto[] = [];
    for (const ph of photos as EvidencePhoto[]) {
      if (ph.source === 'test_picture' || !ph.phash || dateOf(ph.receivedAt) < since) continue;
      const record =
        ph.caseId ??
        ph.visitId ??
        ph.siteTaskLogId ??
        ph.dispatchId ??
        ph.gateEntryId ??
        ph.postLogId ??
        `${ph.siteId}:${dateOf(ph.receivedAt)}`;
      hashed.push({ id: ph.id, record, phash: ph.phash, at: ph.receivedAt, label: `${ph.takenBy} at site ${ph.siteId}` });
    }
    const similar: AnomalyGroup['items'] = similarPhotoPairs(hashed).map((pr) => ({
      id: `photo:${pr.a.id}:${pr.b.id}`,
      ref: `${pr.a.id}, ${pr.b.id}`,
      text: `A photo by ${pr.b.label} on ${dateOf(pr.b.at)} looks the same as one by ${pr.a.label} on ${dateOf(pr.a.at)} (${pr.bits} of 64 points differ).`,
      at: dateOf(pr.b.at),
    }));
    groups.push({
      key: 'similar_photos',
      title: 'Photos that look reused',
      why: 'A camera photo on one record looks the same as a photo on another record or day. The same view from the same post can look alike; a person opens both photos.',
      items: similar,
    });

    groups.push({
      key: 'receipt_signs',
      title: 'Receipt signs worth a look',
      why: 'A claim dated on leave or before joining, a receipt file carrying photo-editor marks, figures typed differently from what the phone read, or a round amount. Each has innocent reasons; a person checks the receipt.',
      items: receipt,
    });

    // P174 (go-live checklist W15, 3 Dec 2026): the weekly receipt patterns over the receipt marks (module
    // receipt-marks-v1): look-alikes, the same shop and amount from 3 or more staff, amounts just under a limit, repeated
    // round amounts, receipt numbers in sequence. Flags only; ACT decides whether to open a finding.
    if (!this.store.hasTable || (await this.store.hasTable('receiptMarks'))) {
      const marks = await this.store.list('receiptMarks', {}).catch(() => []);
      const lim = RULES.staffClaims.value;
      const dayOf = new Map(claims.map((c) => [c.id, c.date]));
      for (const g of receiptPatterns({
        since: addDays(this.today(), -7),
        claims,
        marks,
        limits: [
          { amount: lim.medicalPerYear, label: 'yearly medical limit' },
          { amount: lim.opticalPer2Years, label: 'optical limit' },
          { amount: cfg.fastAmount, label: 'large approval amount' },
        ],
        roundFrom: cfg.roundFrom,
      }))
        groups.push({
          key: `receipt_${g.key}`,
          title: `${g.title} (last 7 days)`,
          why: /person/.test(g.why) ? g.why : `${g.why} A person checks each one.`,
          items: g.items.map((i) => ({ id: i.id, ref: i.refs[0] ?? '', text: i.text, at: dayOf.get(i.refs[0] ?? '') ?? this.today() })),
        });
    }

    // T4, T13, W6: the samples that came back "not confirmed".
    const failed: AnomalyGroup['items'] = [];
    for (const r of recs) {
      if (r.kind === 'callback' && !r.confirmed)
        failed.push({
          id: `cb:${r.id}`,
          ref: r.slipLabel,
          text: `The client (${r.spokeTo}) did not confirm: ${r.history[0]?.note ?? ''}`,
          at: dateOf(r.createdAt),
        });
      if (r.kind === 'face_spot' && !r.same)
        failed.push({
          id: `fs:${r.id}`,
          ref: r.clockId,
          text: `Clock photo of ${r.personName} is not the same person or not live: ${r.history[0]?.note ?? ''}`,
          at: dateOf(r.createdAt),
        });
      if (r.kind === 'headcount')
        for (const x of r.rows)
          if (x.seen && !x.seen.seen)
            failed.push({
              id: `hc:${r.id}:${x.personId}`,
              ref: `${r.quarter} ${x.staffNo}`,
              text: `${x.name} (${x.staffNo}) was not seen in person: ${x.seen.note}`,
              at: dateOf(x.seen.at),
            });
    }
    groups.push({
      key: 'samples_not_confirmed',
      title: 'Samples not confirmed',
      why: 'A client did not confirm a slip, a clock photo did not show the person, or someone in the proof-of-life sample was not seen. A person in ACT follows each up.',
      items: failed,
    });

    return groups;
  }

  // ---------- one door ----------

  async act(user: User, op: string, i: Record<string, unknown> = {}) {
    switch (op) {
      case 'board':
        return this.board(user);
      case 'ceo_week':
        return this.ceoWeek(user);
      case 'bank_result':
        return this.bankResult(user, i);
      case 'bank_review':
        return this.bankReview(user, i);
      case 'first_pay':
        return this.firstPay(user, i);
      case 'headcount.start':
        return this.headcountStart(user, i);
      case 'headcount.seen':
        return this.headcountSeen(user, i);
      case 'callback':
        return this.callback(user, i);
      case 'face_spot':
        return this.faceSpot(user, i);
      case 'place_code':
        return this.placeCode(user, i);
      case 'post_ask.step':
        return this.postAskStep(user, i);
      case 'exit.release':
        return this.exitRelease(user, i);
      case 'overpay.add':
      case 'overpay.plan':
      case 'overpay.repay':
      case 'overpay.write_off':
        return this.overpay(user, op, i);
      case 'price_rev.add':
      case 'price_rev.sent':
      case 'price_rev.answer':
        return this.priceRev(user, op, i);
      case 'access_review':
        return this.accessReview(user, i);
      default:
        throw new BadRequest('Unknown integrity step.');
    }
  }
}

export const INTEGRITY_READS = ['board', 'ceo_week'];
