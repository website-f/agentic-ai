/** Reviewed replacement of unpaid configured-rate records only. No money is moved. */
import type { Store } from './store';
import type { User, ItRentalBill, ItRentalRate, ItAsset } from './types';
import type {
  RentalCorrectionKind,
  RentalCorrectionRequest,
  RentalCorrectionReview,
  RentalBillReplacement,
  RentalCorrectionReceipt,
  RentalCorrectionBoard,
} from './rental-correction-types';
import { BadRequest, NotFound } from './service';
import { AccessDenied, accessClosed, isCentralEmployer } from './access';
import { withItRecordLock } from './it-manual';
import { assetBillingVersion } from './it-operations';
import { sha256Hex } from './audit';
import { dateOf } from './time';
const canon = (x: unknown): unknown =>
  Array.isArray(x)
    ? x.map(canon)
    : x && typeof x === 'object'
      ? Object.fromEntries(
          Object.keys(x)
            .sort()
            .map((k) => [k, canon((x as Record<string, unknown>)[k])]),
        )
      : x;
export const rentalCorrectionHash = (x: unknown) => sha256Hex(JSON.stringify(canon(x)));
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const team = (u: User) =>
  !u.integration && u.role === 'pwvsb_officer' && u.department === 'it' && ['manager', 'lead', 'executive'].includes(u.itRole ?? '');
const manager = (u: User) => team(u) && u.itRole === 'manager';
export const rentalFinanceActor = (u: User) =>
  !u.integration &&
  u.role !== 'site_device' &&
  u.leadership === 'finance_director' &&
  !['it', 'audit', 'hr', 'chief_of_staff'].includes(u.department ?? '') &&
  !['ceo', 'coo'].includes(u.opsTier ?? '');
const finance = rentalFinanceActor;
const reader = (u: User) =>
  !u.integration &&
  u.role !== 'site_device' &&
  !['hr', 'chief_of_staff'].includes(u.department ?? '') &&
  (team(u) || finance(u) || ['ceo', 'coo'].includes(u.opsTier ?? '') || u.department === 'audit');
const active = (u: User, today: string) => !u.integration && u.role !== 'site_device' && !accessClosed(u, today);
const exact = (i: Record<string, unknown>, keys: string[]) => {
  if (Object.keys(i).length !== keys.length || keys.some((k) => !(k in i)))
    throw new BadRequest('Send exactly the reviewed operation fields.');
};
const txt = (x: unknown, name: string, max = 500) => {
  if (
    typeof x !== 'string' ||
    x !== x.trim() ||
    x.trim().length < 3 ||
    x.length > max ||
    /[\u0000-\u001f\u007f]/.test(x) ||
    /(?:password|secret|token|api[_ -]?key)\s*[:=]|bearer\s+\S+/i.test(x)
  )
    throw new BadRequest(`Give ${name} without credentials or leading/trailing spaces.`);
  return x.trim();
};
const uuid = (x: unknown) => {
  if (typeof x !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x))
    throw new BadRequest('A stable operation UUID is required.');
  return x;
};
const kinds: RentalCorrectionKind[] = ['propose', 'manager_review', 'finance_review', 'cancel', 'payment'];
const marker = (u: User) => ({ serviceId: 'it-rental-correction' as const, userId: u.id });
export async function rentalCorrectionProblems(store: Store) {
  return [
    ...((await store.itOperationsProblems?.()) ?? []),
    ...(store.rentalCorrectionProblems ? await store.rentalCorrectionProblems() : ['RENTAL_CORRECTION_STORE_UNSUPPORTED']),
  ];
}
/** Only effective bills are projected; immutable original evidence is available in correction history. */
export async function effectiveRentalBills(
  store: Store,
  bills: ItRentalBill[],
  actor?: User,
  businessDate?: string,
): Promise<ItRentalBill[]> {
  if ((await rentalCorrectionProblems(store)).length) return bills.map((b) => ({ ...b, rentalCorrectionState: 'unverified' as const }));
  const companies = await store.list('companies', {});
  const replacements = await store.list('itRentalReplacements', {}),
    payments = await store.list('itRentalReplacementPayments', {});
  // Re-read current identity after RLS-filtered evidence, not a cached authentication snapshot.
  const current = actor ? await store.get('users', actor.id) : null;
  return bills.map((b) => {
    if (
      !current ||
      !businessDate ||
      !/^\d{4}-\d{2}-\d{2}$/.test(businessDate) ||
      !active(current, businessDate) ||
      !reader(current) ||
      !current.companyIds.includes(b.companyId) ||
      (!isCentralEmployer(b.companyId) && !companies.some((c) => c.id === b.companyId))
    )
      return { ...b, rentalCorrectionState: 'unverified' as const };
    const r = replacements.find((r) => r.originalId === b.id);
    if (!r) return { ...b, rentalCorrectionState: 'current' as const };
    const p = payments.find((p) => p.replacementId === r.id);
    return {
      ...clone(r.bill),
      originalBillId: b.id,
      correctionReplacementId: r.id,
      rentalCorrectionState: 'replacement' as const,
      paid: p ? { by: p.byId, at: p.at, ref: p.ref } : null,
    };
  });
}
/** Called inside the same create serialization and row lock as original-payment recording. */
export async function assertOriginalRentalPayable(store: Store, id: string) {
  if ((await rentalCorrectionProblems(store)).length)
    throw new BadRequest('Rental correction protections need setup before recording payment.');
  if ((await store.list('itRentalReplacements', {})).some((r) => r.originalId === id))
    throw new BadRequest('This original bill was superseded. Review the exact replacement; this ID cannot record its payment.');
}
export class RentalCorrectionService {
  constructor(
    private store: Store,
    private clock: () => string,
  ) {}
  private async actor(u: User, tx = this.store) {
    const current = await tx.get('users', u.id);
    if (!current || !active(current, dateOf(this.clock())) || !reader(current))
      throw new AccessDenied('view', '(current scoped rental records)');
    return current;
  }
  private async scoped(u: User, companyId: string, tx = this.store) {
    return u.companyIds.includes(companyId) && (isCentralEmployer(companyId) || !!(await tx.get('companies', companyId)));
  }
  private async ready(tx: Store) {
    if ((await rentalCorrectionProblems(tx)).length)
      throw new BadRequest('Rental correction protected storage needs setup. Preserve uncertain operation IDs.');
  }
  private result(u: User, r: RentalCorrectionReceipt, replayed: boolean) {
    return {
      ...marker(u),
      requestId: r.requestId,
      kind: r.kind,
      terminal: r.outcome,
      recordId: r.recordId,
      version: r.version,
      message: r.message,
      replayed,
    };
  }
  private async reviews(tx: Store, r: RentalCorrectionRequest) {
    return (await tx.list('itRentalCorrectionReviews', {})).filter((v) => v.requestId === r.id).sort((a, b) => a.revision - b.revision);
  }
  private async currentManager(tx: Store, r: RentalCorrectionRequest, reviews: RentalCorrectionReview[]) {
    const v = [...reviews].reverse().find((x) => x.kind === 'manager_review');
    if (!v || v.decision !== 'approve' || v.actorId === r.requestedById) return null;
    const u = await tx.get('users', v.actorId);
    return u && active(u, dateOf(this.clock())) && manager(u) && (await this.scoped(u, r.companyId, tx)) ? v : null;
  }
  private async original(tx: Store, id: string, lock = true) {
    if (lock) await tx.lock?.('itRentalBills', id);
    const b = await tx.get('itRentalBills', id);
    if (!b) throw new NotFound('Original bill');
    if (b.paid) throw new BadRequest('Paid bills require a separate adjustment workflow; never overwrite them.');
    if (b.source !== 'configured_rates' || b.currency !== 'MYR')
      throw new BadRequest('Legacy or historical bills require separate reconciliation.');
    if ((await tx.list('itRentalReplacements', {})).some((x) => x.originalId === id))
      throw new BadRequest('This bill already has a replacement. A second replacement chain is not enabled.');
    return b;
  }
  private async rate(tx: Store, companyId: string, period: string, rateId: string) {
    const all = await tx.list('itRentalRates', {});
    const rate = all
      .filter((r) => r.effectiveOn <= period + '-01')
      .sort((a, b) => b.effectiveOn.localeCompare(a.effectiveOn) || b.version - a.version)[0];
    if (!rate || rate.id !== rateId || rate.currency !== 'MYR')
      throw new BadRequest('Review the current applicable Manager rate version for this month.');
    return rate;
  }
  private async proposal(
    tx: Store,
    u: User,
    b: ItRentalBill,
    i: Record<string, unknown>,
  ): Promise<{ bill: ItRentalBill; rate: ItRentalRate; assets: { id: string; hash: string }[] }> {
    if (typeof i.rateId !== 'string' || !Array.isArray(i.assetRefs) || !i.assetRefs.length || i.assetRefs.length > 1000)
      throw new BadRequest('Select applicable rate and actual assets.');
    const rate = await this.rate(tx, b.companyId, b.period, i.rateId),
      assets: ItAsset[] = [],
      seen = new Set<string>();
    const otherBills = (await tx.list('itRentalBills', {})).filter((x) => x.id !== b.id && x.period === b.period);
    const otherReplacements = (await tx.list('itRentalReplacements', {})).filter(
      (x) => x.originalId !== b.id && x.bill.period === b.period,
    );
    for (const raw of i.assetRefs) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new BadRequest('Invalid selected asset.');
      const ref = raw as Record<string, unknown>;
      exact(ref, ['id', 'version']);
      if (typeof ref.id !== 'string' || typeof ref.version !== 'string' || seen.has(ref.id))
        throw new BadRequest('Select each asset once.');
      seen.add(ref.id);
      await tx.lock?.('itAssets', ref.id);
      const a = await tx.get('itAssets', ref.id);
      if (!a || a.ownerId !== b.companyId || !['in_use', 'repair'].includes(a.status) || assetBillingVersion(a) !== ref.version)
        throw new BadRequest('Selected asset changed or belongs to another scope.');
      if (
        otherBills.some((x) => x.assetSnapshot?.some((y) => y.id === a.id)) ||
        otherReplacements.some((x) => x.bill.assetSnapshot?.some((y) => y.id === a.id))
      )
        throw new BadRequest('This asset is already billed elsewhere for the month.');
      const price = rate.monthly[a.kind];
      if (typeof price !== 'number' || !Number.isFinite(price) || price < 0 || price > 1000000 || Math.round(price * 100) / 100 !== price)
        throw new BadRequest('An actual bounded rate for every selected asset is required.');
      assets.push(a);
    }
    const lines = [...new Set(assets.map((a) => a.kind))].sort().map((kind) => {
      const count = assets.filter((a) => a.kind === kind).length,
        price = rate.monthly[kind]!;
      return { kind, count, rate: price, amount: (Math.round(price * 100) * count) / 100 };
    });
    const cents = lines.reduce((n, l) => n + Math.round(l.amount * 100), 0);
    if (!Number.isSafeInteger(cents) || cents > 10000000000) throw new BadRequest('Replacement amount exceeds the bounded record limit.');
    const invoiceRef = txt(i.invoiceRef, 'the replacement invoice reference', 120),
      evidence = txt(i.evidence, 'replacement evidence');
    if (invoiceRef === b.invoiceRef) throw new BadRequest('Use a distinct replacement reference, preserving the original.');
    return {
      rate: clone(rate),
      assets: assets.map((a) => ({ id: a.id, hash: rentalCorrectionHash(a) })),
      bill: {
        ...clone(b),
        id: `replacement:${i.requestId}`,
        invoiceRef,
        total: cents / 100,
        lines,
        rateId: rate.id,
        rateVersion: rate.version,
        rateEffectiveOn: rate.effectiveOn,
        assetSnapshot: assets.map((a) => ({
          id: a.id,
          tag: a.tag,
          kind: a.kind,
          ownerId: a.ownerId,
          status: a.status,
          version: assetBillingVersion(a),
        })),
        source: 'configured_rates',
        currency: 'MYR',
        paid: null,
        issuedBy: u.name,
        issuedAt: this.clock(),
        createdById: u.id,
        requestId: String(i.requestId),
        evidence,
        note: 'Proposed replacement, not issued until independent Manager and Finance reviews.',
      },
    };
  }
  private async validateCurrent(tx: Store, r: RentalCorrectionRequest, lock = true) {
    const original = await this.original(tx, r.originalId, lock);
    if (rentalCorrectionHash(original) !== r.originalHash) throw new BadRequest('Original bill changed; prepare a new reviewed request.');
    const actor = await tx.get('users', r.requestedById);
    if (!actor || !active(actor, dateOf(this.clock())) || !team(actor) || !(await this.scoped(actor, r.companyId, tx)))
      throw new BadRequest('Request preparer scope requires review.');
    const rate = await this.rate(tx, r.companyId, original.period, r.rateSnapshot.id);
    if (rentalCorrectionHash(rate) !== rentalCorrectionHash(r.rateSnapshot)) throw new BadRequest('Applicable rate facts changed.');
    for (const a of r.assetHashes) {
      if (lock) await tx.lock?.('itAssets', a.id);
      const current = await tx.get('itAssets', a.id);
      if (!current || rentalCorrectionHash(current) !== a.hash)
        throw new BadRequest('Asset facts changed; prepare a new reviewed request.');
    }
    return original;
  }
  async board(user: User): Promise<RentalCorrectionBoard> {
    user = await this.actor(user);
    const problems = await rentalCorrectionProblems(this.store);
    if (!user.companyIds.some(isCentralEmployer) && !(await this.store.list('companies', {})).some((c) => user.companyIds.includes(c.id)))
      problems.push('RENTAL_COMPANY_ASSIGNMENT_REQUIRED');
    const base = {
      ...marker(user),
      configuration: problems.length ? ('setup_required' as const) : ('ready' as const),
      problems,
      scopeNotice:
        'Only explicitly assigned company scope. Missing roles/scope need separate authorized administration. Paid, legacy/history and repeated replacement chains are unavailable.',
      capabilities: { canPropose: !problems.length && team(user), isManager: manager(user), isFinance: finance(user) },
    };
    if (problems.length) return { ...base, bills: [], assets: [], rates: [], requests: [], replacements: [] };
    const all = await this.store.list('itRentalBills', {}),
      bills: ItRentalBill[] = [];
    for (const b of all) if (await this.scoped(user, b.companyId)) bills.push(b);
    const reps = (await this.store.list('itRentalReplacements', {})).filter((r) => bills.some((b) => b.id === r.originalId)),
      payments = await this.store.list('itRentalReplacementPayments', {});
    const requests = [];
    for (const r of await this.store.list('itRentalCorrectionRequests', {})) {
      if (!(await this.scoped(user, r.companyId))) continue;
      const reviews = await this.reviews(this.store, r),
        last = reviews.at(-1),
        m = await this.currentManager(this.store, r, reviews),
        replacement = reps.find((x) => x.requestId === r.id);
      let blockedReason: string | null = null;
      let state: 'awaiting_manager' | 'awaiting_finance' | 'returned' | 'cancelled' | 'replaced' | 'blocked' = replacement
        ? 'replaced'
        : last?.decision === 'return'
          ? 'returned'
          : last?.decision === 'cancel'
            ? 'cancelled'
            : m
              ? 'awaiting_finance'
              : 'awaiting_manager';
      if (!['replaced', 'returned', 'cancelled'].includes(state))
        try {
          await this.validateCurrent(this.store, r, false);
        } catch (e) {
          state = 'blocked';
          blockedReason = e instanceof BadRequest ? e.message : 'Current facts need review.';
        }
      const open = state === 'awaiting_manager' || state === 'awaiting_finance';
      requests.push({
        request: clone(r),
        revision: reviews.length,
        state,
        blockedReason,
        reviews,
        canManagerReview: (open || state === 'blocked') && manager(user) && user.id !== r.requestedById,
        canManagerApprove: open && manager(user) && user.id !== r.requestedById,
        canFinanceReview: state === 'awaiting_finance' && finance(user) && user.id !== r.requestedById && user.id !== m?.actorId,
        canCancel: !['replaced', 'returned', 'cancelled'].includes(state) && user.id === r.requestedById,
      });
    }
    const pending = new Set(
      requests.filter((r) => !['returned', 'cancelled', 'replaced'].includes(r.state)).map((r) => r.request.originalId),
    );
    const assets = [];
    for (const a of await this.store.list('itAssets', {}))
      if ((await this.scoped(user, a.ownerId)) && ['in_use', 'repair'].includes(a.status))
        assets.push({ id: a.id, tag: a.tag, kind: a.kind, companyId: a.ownerId, status: a.status, billingVersion: assetBillingVersion(a) });
    return {
      ...base,
      bills: bills.map((b) => {
        const replacementId = reps.find((r) => r.originalId === b.id)?.id ?? null,
          blockedReason = b.paid
            ? 'paid_requires_separate_adjustment'
            : b.source !== 'configured_rates' || b.currency !== 'MYR'
              ? 'legacy_or_historical_reconciliation_required'
              : replacementId
                ? 'already_replaced'
                : pending.has(b.id)
                  ? 'pending_request_exists'
                  : null;
        return {
          id: b.id,
          companyId: b.companyId,
          period: b.period,
          invoiceRef: b.invoiceRef,
          total: b.total,
          source: b.source ?? 'legacy_unverified',
          paid: !!b.paid,
          expectedHash: rentalCorrectionHash(b),
          canPropose: team(user) && !blockedReason,
          blockedReason,
          replacementId,
        };
      }),
      assets,
      rates: await this.store.list('itRentalRates', {}),
      requests,
      replacements: reps.map((r) => ({
        replacement: clone(r),
        expectedHash: rentalCorrectionHash(r),
        payment: payments.find((p) => p.replacementId === r.id) ?? null,
        canRecordPayment: finance(user) && !payments.some((p) => p.replacementId === r.id),
      })),
    };
  }
  async receipt(user: User, i: Record<string, unknown>) {
    exact(i, ['requestId', 'kind']);
    user = await this.actor(user);
    await this.ready(this.store);
    const id = uuid(i.requestId);
    if (!kinds.includes(i.kind as RentalCorrectionKind)) throw new BadRequest('Unknown operation.');
    const r = await this.store.get('itRentalCorrectionReceipts', `${user.id}:${id}`);
    return r && r.kind === i.kind
      ? { ...this.result(user, r, true), found: true }
      : { ...marker(user), requestId: id, kind: i.kind, found: false };
  }
  async abandon(user: User, i: Record<string, unknown>) {
    exact(i, ['requestId', 'kind']);
    const requestId = uuid(i.requestId);
    if (!kinds.includes(i.kind as RentalCorrectionKind)) throw new BadRequest('Unknown operation.');
    return withItRecordLock(this.store, 'create', async (tx) => {
      user = await this.actor(user, tx);
      await this.ready(tx);
      const id = `${user.id}:${requestId}`,
        old = await tx.get('itRentalCorrectionReceipts', id);
      if (old) {
        if (old.kind !== i.kind) throw new BadRequest('Operation kind does not match.');
        return this.result(user, old, true);
      }
      const r: RentalCorrectionReceipt = {
        id,
        userId: user.id,
        requestId,
        kind: i.kind as RentalCorrectionKind,
        hash: rentalCorrectionHash({ abandoned: true, requestId, kind: i.kind }),
        outcome: 'rejected',
        recordId: null,
        version: null,
        message: 'Cancelled before a recorded commit; delayed original is permanently refused.',
        at: this.clock(),
      };
      await tx.insert('itRentalCorrectionReceipts', r);
      await tx.audit({
        at: r.at,
        actor: user.name,
        companyId: null,
        action: 'rental.correction.abandon',
        entity: 'itRentalCorrectionReceipts',
        entityId: id,
        summary: JSON.stringify({ kind: i.kind }),
      });
      return this.result(user, r, false);
    });
  }
  async save(user: User, kind: RentalCorrectionKind, i: Record<string, unknown>) {
    if (!kinds.includes(kind)) throw new BadRequest('Unknown correction operation.');
    const requestId = uuid(i.requestId),
      hash = rentalCorrectionHash({ kind, input: i });
    return withItRecordLock(this.store, 'create', async (tx) => {
      user = await this.actor(user, tx);
      await this.ready(tx);
      const id = `${user.id}:${requestId}`,
        old = await tx.get('itRentalCorrectionReceipts', id);
      if (old) {
        if (old.kind !== kind || old.hash !== hash) throw new BadRequest('Operation ID is permanently bound to different details.');
        return this.result(user, old, true);
      }
      let writing = false;
      try {
        return await tx.transaction(async (inner) => {
          const result = await this.apply(inner, user, kind, i, () => {
            writing = true;
          });
          const r: RentalCorrectionReceipt = {
            id,
            userId: user.id,
            requestId,
            kind,
            hash,
            outcome: 'committed',
            recordId: result.id,
            version: result.version,
            message: null,
            at: this.clock(),
          };
          writing = true;
          await inner.insert('itRentalCorrectionReceipts', r);
          await inner.audit({
            at: r.at,
            actor: user.name,
            companyId: null,
            action: `rental.correction.${kind}`,
            entity: 'itRentalCorrectionReceipts',
            entityId: id,
            summary: JSON.stringify({ recordId: result.id, version: result.version }),
          });
          return this.result(user, r, false);
        });
      } catch (e) {
        if (writing) throw new Error('Rental correction outcome unavailable; reconcile the same operation ID.');
        if (!(e instanceof BadRequest) && !(e instanceof AccessDenied) && !(e instanceof NotFound)) throw e;
        const r: RentalCorrectionReceipt = {
          id,
          userId: user.id,
          requestId,
          kind,
          hash,
          outcome: 'rejected',
          recordId: null,
          version: null,
          message: e.message,
          at: this.clock(),
        };
        await tx.insert('itRentalCorrectionReceipts', r);
        await tx.audit({
          at: r.at,
          actor: user.name,
          companyId: null,
          action: 'rental.correction.rejected',
          entity: 'itRentalCorrectionReceipts',
          entityId: id,
          summary: JSON.stringify({ kind }),
        });
        return this.result(user, r, false);
      }
    });
  }
  private async apply(
    tx: Store,
    u: User,
    kind: RentalCorrectionKind,
    i: Record<string, unknown>,
    writing: () => void,
  ): Promise<{ id: string; version: number }> {
    if (kind === 'propose') {
      exact(i, ['requestId', 'originalId', 'expectedOriginalHash', 'rateId', 'assetRefs', 'invoiceRef', 'reason', 'evidence']);
      if (!team(u) || typeof i.originalId !== 'string') throw new BadRequest('Current IT staff prepares the replacement.');
      const b = await this.original(tx, i.originalId);
      if (!(await this.scoped(u, b.companyId, tx))) throw new BadRequest('Company assignment is required.');
      if (i.expectedOriginalHash !== rentalCorrectionHash(b)) throw new BadRequest('Original bill changed.');
      for (const r of (await tx.list('itRentalCorrectionRequests', {})).filter((r) => r.originalId === b.id)) {
        const reviews = await this.reviews(tx, r),
          last = reviews.at(-1);
        if (!last || !['return', 'cancel'].includes(last.decision)) throw new BadRequest('Resolve the existing request first.');
      }
      const p = await this.proposal(tx, u, b, i),
        reason = txt(i.reason, 'the correction reason');
      const raw = {
        id: `rental-correction:${i.requestId}`,
        companyId: b.companyId,
        originalId: b.id,
        originalHash: rentalCorrectionHash(b),
        originalSnapshot: clone(b),
        proposedBill: p.bill,
        rateSnapshot: p.rate,
        assetHashes: p.assets,
        reason,
        requestedById: u.id,
        at: this.clock(),
      };
      const row: RentalCorrectionRequest = { ...raw, hash: rentalCorrectionHash(raw) };
      writing();
      await tx.insert('itRentalCorrectionRequests', row);
      return { id: row.id, version: 1 };
    }
    if (kind === 'payment') {
      exact(i, ['requestId', 'replacementId', 'expectedHash', 'ref']);
      if (!finance(u) || typeof i.replacementId !== 'string')
        throw new BadRequest('Existing Finance Director authority records the reference.');
      await tx.lock?.('itRentalReplacements', i.replacementId);
      const r = await tx.get('itRentalReplacements', i.replacementId);
      if (!r || !(await this.scoped(u, r.companyId, tx))) throw new NotFound('Scoped replacement');
      if (i.expectedHash !== rentalCorrectionHash(r)) throw new BadRequest('Review the exact replacement version.');
      if (await tx.get('itRentalReplacementPayments', r.id)) throw new BadRequest('A payment reference is already recorded.');
      const ref = txt(i.ref, 'the payment reference', 120);
      writing();
      await tx.insert('itRentalReplacementPayments', {
        id: r.id,
        requestId: String(i.requestId),
        replacementId: r.id,
        companyId: r.companyId,
        expectedHash: String(i.expectedHash),
        byId: u.id,
        at: this.clock(),
        ref,
      });
      return { id: r.id, version: 1 };
    }
    exact(
      i,
      kind === 'cancel'
        ? ['requestId', 'id', 'expectedHash', 'expectedRevision', 'note']
        : ['requestId', 'id', 'expectedHash', 'expectedRevision', 'decision', 'note'],
    );
    if (typeof i.id !== 'string') throw new BadRequest('Choose a request.');
    await tx.lock?.('itRentalCorrectionRequests', i.id);
    const r = await tx.get('itRentalCorrectionRequests', i.id);
    if (!r || !(await this.scoped(u, r.companyId, tx))) throw new NotFound('Scoped request');
    const reviews = await this.reviews(tx, r),
      last = reviews.at(-1);
    if (i.expectedHash !== r.hash || i.expectedRevision !== reviews.length) throw new BadRequest('Request review state changed.');
    if (
      (last && ['return', 'cancel'].includes(last.decision)) ||
      (await tx.list('itRentalReplacements', {})).some((x) => x.requestId === r.id)
    )
      throw new BadRequest('This request is already closed.');
    const note = txt(i.note, 'the review reason');
    const decision = kind === 'cancel' ? 'cancel' : i.decision;
    if (!['approve', 'return', 'cancel'].includes(String(decision)) || (kind !== 'cancel' && decision === 'cancel'))
      throw new BadRequest('Choose approve or return.');
    const m = await this.currentManager(tx, r, reviews);
    if (kind === 'cancel') {
      if (u.id !== r.requestedById) throw new BadRequest('Only the preparer cancels this unissued request.');
    } else if (kind === 'manager_review') {
      if (!manager(u) || u.id === r.requestedById) throw new BadRequest('An independent current IT Manager checks the facts.');
    } else if (!finance(u) || u.id === r.requestedById || u.id === m?.actorId || !m)
      throw new BadRequest('Independent Finance approval follows current Manager checking.');
    if (decision === 'approve') await this.validateCurrent(tx, r);
    const review: RentalCorrectionReview = {
      id: `rental-review:${i.requestId}`,
      requestId: r.id,
      companyId: r.companyId,
      revision: reviews.length + 1,
      requestHash: r.hash,
      kind,
      decision: decision as RentalCorrectionReview['decision'],
      actorId: u.id,
      at: this.clock(),
      note,
      managerReviewId: kind === 'finance_review' ? m!.id : null,
    };
    writing();
    await tx.insert('itRentalCorrectionReviews', review);
    if (kind === 'finance_review' && decision === 'approve') {
      const bill = {
        ...clone(r.proposedBill),
        note: `Replacement for ${r.originalId}; independently checked and Finance approved.`,
        issuedAt: this.clock(),
      };
      const replacement: RentalBillReplacement = {
        id: bill.id,
        companyId: r.companyId,
        originalId: r.originalId,
        requestId: r.id,
        requestHash: r.hash,
        managerReviewId: m!.id,
        financeReviewId: review.id,
        bill,
        at: this.clock(),
      };
      await tx.insert('itRentalReplacements', replacement);
      return { id: replacement.id, version: review.revision };
    }
    return { id: r.id, version: review.revision };
  }
}
