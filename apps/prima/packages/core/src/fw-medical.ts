// RM200 yearly medical ledger for each foreign worker (HR Leave / Medical / Billing addendum v3.0, 23 Oct 2026; Fauzan,
// 3 Dec 2026, decision card "Yes, build all six", fix 6; rule FW-MEDICAL). Receipts only, never a cash allowance:
// a clinic visit is recorded with its receipt by FWM, the OM or the company office, someone else (FWM or HR) approves or
// refuses it with a comment, and the approved amount is capped at what is left of the worker's RM200 for that year. The
// rest is not reimbursed. No diagnosis is kept: only the date, the clinic, the amount and the receipt.
// Lives in module fw-medical-v1 (table prima.fw_medical_claims, not on the release list).
import { AccessDenied } from './access';
import { RULES } from './rules';
import { BadRequest, NotFound, type PrimaService, type ProofInput } from './service';
import type { Store } from './store';
import { dateOf, toMs } from './time';
import type { Id, IsoDate, IsoDateTime, Person, User } from './types';

export interface FwMedicalClaim {
  id: Id;
  companyId: Id;
  personId: Id;
  staffNo: string;
  /** Calendar year of the visit: the RM200 counts per year. */
  year: number;
  visitOn: IsoDate;
  clinic: string;
  /** The receipt total, RM. */
  amount: number;
  receiptDocIds: Id[];
  note: string;
  recordedBy: string;
  recordedById: Id;
  recordedAt: IsoDateTime;
  status: 'waiting' | 'approved' | 'refused';
  /** Approved: the part reimbursed (never above what was left of the year's limit); the rest the worker pays. */
  covered: number | null;
  notCovered: number | null;
  decidedBy: string | null;
  decidedById: Id | null;
  decidedAt: IsoDateTime | null;
  comment: string | null;
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** A worker's ledger for one year: the limit, what approved visits used, what is left and what waits. */
export function fwMedicalLedger(
  claims: Pick<FwMedicalClaim, 'personId' | 'year' | 'status' | 'amount' | 'covered'>[],
  personId: Id,
  year: number,
  limit = RULES.fwMedical.value.yearlyLimit,
) {
  const mine = claims.filter((c) => c.personId === personId && c.year === year);
  const used = r2(mine.filter((c) => c.status === 'approved').reduce((n, c) => n + (c.covered ?? 0), 0));
  return {
    limit,
    used,
    left: r2(Math.max(0, limit - used)),
    waiting: r2(mine.filter((c) => c.status === 'waiting').reduce((n, c) => n + c.amount, 0)),
  };
}

/** How much of a visit the ledger covers when it is approved. */
export function fwMedicalSplit(amount: number, left: number) {
  const covered = r2(Math.min(amount, Math.max(0, left)));
  return { covered, notCovered: r2(amount - covered) };
}

const s = (v: unknown, max: number) =>
  String(v ?? '')
    .trim()
    .slice(0, max);

export class FwMedicalService {
  constructor(
    private store: Store,
    private clock: () => IsoDateTime,
    private svc: PrimaService,
  ) {}
  private today() {
    return dateOf(this.clock());
  }
  async installed() {
    return !this.store.hasTable || (await this.store.hasTable('fwMedicalClaims'));
  }
  private async need() {
    if (!(await this.installed()))
      throw new BadRequest('The foreign worker medical ledger is not switched on yet. Ask IT (module fw-medical-v1).');
  }
  /** FWM staff, the OM and the company office record a visit; FWM staff and HR decide; group leaders read. */
  private role(user: User): 'staff' | 'om' | 'company' | 'escalation' | 'hr' | null {
    if (user.integration) return null;
    const r = this.svc.fwRoleFor(user);
    if (r === 'staff' || r === 'om' || r === 'company' || r === 'escalation') return r;
    return this.svc.keepsHrOf(user) ? 'hr' : null;
  }
  private async worker(user: User, personId: unknown): Promise<Person> {
    const p = await this.store.get('people', s(personId, 120));
    if (!p) throw new NotFound('Worker');
    if (p.nationality === 'MY') throw new BadRequest('The RM200 medical ledger is for foreign workers only.');
    if (!(await this.svc.visibleCompanyIdsOf(user)).includes(p.companyId)) throw new AccessDenied('view', p.companyId);
    return p;
  }

  async board(user: User, i: Record<string, unknown>) {
    const role = this.role(user);
    if (!role) throw new AccessDenied('hr.monitor', '(foreign worker medical ledger)');
    const year = Number(i.year) || Number(this.today().slice(0, 4));
    const ids = await this.svc.visibleCompanyIdsOf(user);
    const installed = await this.installed();
    const own = role === 'company' ? ids.filter((c) => user.companyIds.includes(c)) : ids;
    const claims =
      installed && own.length ? ((await this.store.list('fwMedicalClaims', { companyId: own }).catch(() => [])) as FwMedicalClaim[]) : [];
    const people = (await this.store.list('people', { companyId: own })).filter((p) => p.nationality !== 'MY' && p.status !== 'left');
    const limit = RULES.fwMedical.value.yearlyLimit;
    return {
      installed,
      year,
      limit,
      canRecord: role === 'staff' || role === 'om' || role === 'company',
      canDecide: role === 'staff' || role === 'hr',
      workers: people
        .map((p) => ({ id: p.id, staffNo: p.staffNo, companyId: p.companyId, ...fwMedicalLedger(claims, p.id, year, limit) }))
        .sort((a, b) => a.staffNo.localeCompare(b.staffNo)),
      claims: claims
        .filter((c) => c.year === year)
        .sort((a, b) => Number(a.status !== 'waiting') - Number(b.status !== 'waiting') || b.visitOn.localeCompare(a.visitOn))
        .map((c) => ({ ...c, canDecide: c.status === 'waiting' && (role === 'staff' || role === 'hr') && c.recordedById !== user.id })),
      rule: RULES.fwMedical,
    };
  }

  async record(user: User, i: Record<string, unknown>) {
    const role = this.role(user);
    if (role !== 'staff' && role !== 'om' && role !== 'company')
      throw new AccessDenied('hr.monitor', '(FWM, the OM or the company office records a clinic visit)');
    await this.need();
    const p = await this.worker(user, i.personId);
    const visitOn = s(i.visitOn, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(visitOn) || Number.isNaN(Date.parse(`${visitOn}T00:00:00Z`)) || visitOn > this.today())
      throw new BadRequest('Give the visit date, today or earlier.');
    const clinic = s(i.clinic, 120);
    if (clinic.length < 2) throw new BadRequest('Name the clinic.');
    const amount = r2(Number(i.amount));
    if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000) throw new BadRequest('Give the receipt total in RM.');
    const proof = Array.isArray(i.receipt) ? (i.receipt as ProofInput[]) : [];
    const rec = this.svc.ssProof(user, p.companyId, null, proof, true);
    // Receipts only (rule FW-MEDICAL): nothing is recorded without the clinic's receipt.
    if (!rec.docs.length) throw new BadRequest("Attach the clinic's receipt. The ledger pays receipts only, never cash.");
    const at = this.clock();
    return this.store.transaction(async (tx) => {
      await tx.lock?.('people', p.id);
      const n =
        ((await tx.list('fwMedicalClaims', { companyId: [p.companyId] })) as FwMedicalClaim[]).filter((c) => c.personId === p.id).length +
        1;
      const id = `fwmed-${p.id}-${toMs(at)}-${n}`;
      const receiptDocIds = await this.svc.ssSaveProof(tx, {
        photos: [],
        docs: rec.docs.map((d) => ({ ...d, fwmId: id, caption: d.caption || `Clinic receipt ${visitOn}` })),
      });
      const row: FwMedicalClaim = {
        id,
        companyId: p.companyId,
        personId: p.id,
        staffNo: p.staffNo,
        year: Number(visitOn.slice(0, 4)),
        visitOn,
        clinic,
        amount,
        receiptDocIds,
        note: s(i.note, 300),
        recordedBy: user.name,
        recordedById: user.id,
        recordedAt: at,
        status: 'waiting',
        covered: null,
        notCovered: null,
        decidedBy: null,
        decidedById: null,
        decidedAt: null,
        comment: null,
      };
      await tx.insert('fwMedicalClaims', row);
      await tx.audit({
        at,
        actor: user.name,
        companyId: p.companyId,
        action: 'fwm.medical.record',
        entity: 'person',
        entityId: p.id,
        summary: `${p.staffNo}: clinic visit ${visitOn}, RM${amount.toFixed(2)} recorded with its receipt`,
      });
      return row;
    });
  }

  async decide(user: User, i: Record<string, unknown>) {
    const role = this.role(user);
    if (role !== 'staff' && role !== 'hr') throw new AccessDenied('hr.monitor', '(FWM or HR checks a clinic visit)');
    await this.need();
    const id = s(i.id, 200);
    const comment = s(i.comment, 300);
    if (comment.length < 5) throw new BadRequest('Write a comment: it is kept with the decision.');
    const approve = i.approve === true;
    await this.store.lock?.('fwMedicalClaims', id);
    const c = (await this.store.get('fwMedicalClaims', id)) as FwMedicalClaim | undefined;
    if (!c) throw new NotFound('Clinic visit');
    if (!(await this.svc.visibleCompanyIdsOf(user)).includes(c.companyId)) throw new AccessDenied('view', c.companyId);
    if (c.status !== 'waiting') throw new BadRequest('This visit is already decided.');
    if (c.recordedById === user.id) throw new AccessDenied('hr.monitor', '(someone else checks the visit you recorded)');
    const at = this.clock();
    return this.store.transaction(async (tx) => {
      await tx.lock?.('people', c.personId);
      const all = (await tx.list('fwMedicalClaims', { companyId: [c.companyId] })) as FwMedicalClaim[];
      const left = fwMedicalLedger(all, c.personId, c.year).left;
      const split = approve ? fwMedicalSplit(c.amount, left) : { covered: null, notCovered: null };
      const saved = await tx.update('fwMedicalClaims', c.id, {
        status: approve ? 'approved' : 'refused',
        ...split,
        decidedBy: user.name,
        decidedById: user.id,
        decidedAt: at,
        comment,
      } as Partial<FwMedicalClaim>);
      await tx.audit({
        at,
        actor: user.name,
        companyId: c.companyId,
        action: approve ? 'fwm.medical.approve' : 'fwm.medical.refuse',
        entity: 'person',
        entityId: c.personId,
        summary: approve
          ? `${c.staffNo}: clinic visit ${c.visitOn} approved, RM${split.covered!.toFixed(2)} covered${split.notCovered ? `, RM${split.notCovered.toFixed(2)} above the year's limit` : ''}`
          : `${c.staffNo}: clinic visit ${c.visitOn} refused`,
      });
      return saved;
    });
  }
}
