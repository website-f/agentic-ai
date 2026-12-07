import { liveItRows } from './it-cleanup-guards';
import { effectiveRentalBills } from './rental-corrections';
/** Actual, manually recorded IT operations. No payments, provider actions or automatic health certification. */
import type { Store } from './store';
import type { User, ItAsset, ItAssetKind, ItOperationKind, ItRentalRate, ItAssetInspection, ItRentalBill } from './types';
import { AccessDenied, accessClosed } from './access';
import { BadRequest, NotFound } from './service';
import { withItRecordLock, realCalendarDate } from './it-manual';
import { sha256Hex } from './audit';
import { dateOf } from './time';
import { RULES } from './rules';
import { itBuyingPrice, itRentBilledMonths, itRentLines, itRentMonth, type ItRentBasis } from './it-rent-price';
const kinds: ItAssetKind[] = ['LAPTOP', 'DESKTOP', 'PHONE', 'TABLET', 'PRINTER', 'NETWORK', 'CCTV', 'OTHER'];
const operations: ItOperationKind[] = ['rental_rates', 'rental_bill', 'rental_history', 'asset_inspection'];
const team = (u: User) =>
  !u.integration && u.role === 'pwvsb_officer' && u.department === 'it' && ['manager', 'lead', 'executive'].includes(u.itRole ?? '');
const manager = (u: User) => team(u) && u.itRole === 'manager';
const reader = (u: User) =>
  !u.integration &&
  u.role !== 'site_device' &&
  !['hr', 'chief_of_staff'].includes(u.department ?? '') &&
  (team(u) || ['ceo', 'coo'].includes(u.opsTier ?? '') || u.department === 'audit' || u.leadership === 'finance_director');
const marker = (u: User) => ({ serviceId: 'it-manual' as const, userId: u.id });
const exact = (i: Record<string, unknown>, keys: string[]) => {
  if (Object.keys(i).length !== keys.length || keys.some((k) => !(k in i)))
    throw new BadRequest('Send exactly the fields for this operation.');
};
const txt = (v: unknown, label: string, max = 500, min = 0) => {
  if (
    typeof v !== 'string' ||
    v.trim().length < min ||
    v.length > max ||
    /[\u0000-\u001f\u007f]/.test(v) ||
    /(?:password|secret|access[_ -]?token|api[_ -]?key)\s*[:=]|bearer\s+\S+/i.test(v)
  )
    throw new BadRequest(`Give ${label} without credentials (${min}–${max} characters).`);
  return v.trim();
};
const uuid = (v: unknown) => {
  if (typeof v !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v))
    throw new BadRequest('A request UUID is required.');
  return v;
};
const amount = (v: unknown, max = 100000000) => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > max || Math.abs(v * 100 - Math.round(v * 100)) > 0.000001)
    throw new BadRequest('Enter an actual MYR amount with at most two decimal places.');
  return Math.round(v * 100) / 100;
};
const canonical = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(canonical)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, v]) => [k, canonical(v)]),
        )
      : v;
export const assetBillingVersion = (a: ItAsset) =>
  sha256Hex(
    JSON.stringify([
      a.id,
      a.tag,
      a.kind,
      a.ownerId,
      a.status,
      a.assignedTo,
      a.manual?.version ?? 0,
      ...(a.correction ? [a.correction.version] : []),
    ]),
  );
export function sixCalendarMonths(on: string): string {
  if (!realCalendarDate(on)) throw new BadRequest('Give a real inspection date.');
  const [y, m, d] = on.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + 6, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return first.toISOString().slice(0, 10);
}
export class ItOperationsService {
  constructor(
    private store: Store,
    private clock: () => string,
  ) {}
  private async actor(u: User, tx = this.store) {
    const current = await tx.get('users', u.id);
    if (!current || accessClosed(current, dateOf(this.clock())) || !reader(current))
      throw new AccessDenied('view', '(IT operational records)');
    return current;
  }
  private async ready(tx: Store) {
    if (((await tx.itOperationsProblems?.()) ?? []).length)
      throw new BadRequest('IT operational storage protections need setup. Preserve any uncertain request for reconciliation.');
  }
  private result(
    u: User,
    r: {
      requestId: string;
      kind: ItOperationKind;
      outcome: 'committed' | 'rejected';
      recordId: string | null;
      version: number | null;
      message: string | null;
    },
    replayed: boolean,
  ) {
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
  async board(user: User) {
    user = await this.actor(user);
    const problems = (await this.store.itOperationsProblems?.()) ?? [],
      ready = !problems.length;
    const companies = await this.store.list('companies', {});
    const assets = await liveItRows(this.store, 'itAssets');
    const inspections = ready ? await this.store.list('itAssetInspections', {}) : [];
    const rates = ready ? await this.store.list('itRentalRates', {}) : [];
    const today = dateOf(this.clock());
    const jobs = await this.store.list('itJobs', {});
    const purchases = await this.store.list('itPurchases', {});
    const review = (r: ItAssetInspection) => {
      const j = jobs.find((j) => j.id === r.jobId),
        recorded = Date.parse(r.at),
        accepted = Date.parse(j?.acceptedAt ?? '');
      return j?.status === 'returned'
        ? ('returned' as const)
        : j?.status === 'accepted' &&
            Number.isFinite(recorded) &&
            Number.isFinite(accepted) &&
            accepted >= recorded &&
            j.log.some(
              (l) =>
                l.what === 'accept' &&
                typeof l.byId === 'string' &&
                l.byId.trim().length > 0 &&
                l.byId !== r.byId &&
                Date.parse(l.at) === accepted,
            )
          ? ('linked_job_accepted' as const)
          : ('recorded_unreviewed' as const);
    };
    return {
      ...marker(user),
      configuration: ready ? ('ready' as const) : ('setup_required' as const),
      problems,
      canSetRates: ready && manager(user),
      canPrepareBill: ready && team(user),
      canRecordHistory: ready && team(user),
      canInspect: ready && team(user),
      rentRule: { months: RULES.itRentPrice.value.months, noPriceMonthly: RULES.itRentPrice.value.noPriceMonthly },
      ratesVersion: Math.max(0, ...rates.map((r) => r.version)),
      rateVersions: rates.sort((a, b) => b.version - a.version),
      companies: companies.map((c) => ({ id: c.id, name: c.name })),
      bills: ready
        ? (await effectiveRentalBills(this.store, await this.store.list('itRentalBills', {}), user, today)).map((b) => ({
            ...b,
            source: b.source ?? 'legacy_unverified',
            currency: b.currency ?? null,
            rateId: b.rateId ?? null,
            rateVersion: b.rateVersion ?? null,
            rateEffectiveOn: b.rateEffectiveOn ?? null,
            assetSnapshot: b.assetSnapshot ?? [],
            evidence: b.evidence ?? '',
            note: b.note ?? 'Legacy stored record; rate provenance and currency are not verified.',
          }))
        : [],
      inspections: inspections.map((r) => ({ ...r, reviewStatus: review(r) })),
      jobs: jobs
        .filter((j) => j.assigneeId === user.id && ['todo', 'doing', 'returned'].includes(j.status))
        .map((j) => ({ id: j.id, title: j.title })),
      assets: assets.map((a) => {
        const history = inspections.filter((x) => x.assetId === a.id).sort((a, b) => b.version - a.version),
          last = history[0];
        return {
          id: a.id,
          tag: a.tag,
          model: a.model,
          kind: a.kind,
          ownerId: a.ownerId,
          status: a.status,
          billingVersion: assetBillingVersion(a),
          billingEligible: companies.some((c) => c.id === a.ownerId) && ['in_use', 'repair'].includes(a.status),
          buyingPrice: itBuyingPrice(a, purchases),
          inspectionVersion: last?.version ?? 0,
          lastInspectionOn: last?.inspectedOn ?? null,
          nextInspectionOn: last?.nextDueOn ?? null,
          inspectionState: !last ? ('initial_check_needed' as const) : last.nextDueOn <= today ? ('due' as const) : ('scheduled' as const),
          lastCondition: last?.condition ?? null,
          inspectionReviewStatus: last ? review(last) : null,
        };
      }),
    };
  }
  async receipt(user: User, i: Record<string, unknown>) {
    exact(i, ['requestId', 'kind']);
    user = await this.actor(user);
    const requestId = uuid(i.requestId);
    if (!operations.includes(i.kind as ItOperationKind)) throw new BadRequest('Unknown operation kind.');
    await this.ready(this.store);
    const r = await this.store.get('itOperationalReceipts', `${user.id}:${requestId}`);
    if (!r || r.kind !== i.kind) return { ...marker(user), requestId, kind: i.kind, found: false as const };
    return { ...this.result(user, r, true), found: true as const };
  }
  async abandon(user: User, i: Record<string, unknown>) {
    exact(i, ['requestId', 'kind']);
    const requestId = uuid(i.requestId);
    if (!operations.includes(i.kind as ItOperationKind)) throw new BadRequest('Unknown operation kind.');
    const kind = i.kind as ItOperationKind;
    return withItRecordLock(this.store, 'create', async (tx) => {
      user = await this.actor(user, tx);
      if (!team(user)) throw new AccessDenied('view', '(IT reconciles its own requests)');
      await this.ready(tx);
      const id = `${user.id}:${requestId}`,
        old = await tx.get('itOperationalReceipts', id);
      if (old) {
        if (old.kind !== kind) throw new BadRequest('Request belongs to another operation.');
        return { ...this.result(user, old, true), found: true as const };
      }
      const r = {
        id,
        userId: user.id,
        requestId,
        kind,
        hash: sha256Hex(`abandoned:${kind}:${requestId}`),
        outcome: 'rejected' as const,
        recordId: null,
        version: null,
        message: 'Attempt cancelled before a commit was recorded. Delayed saves using this ID are refused.',
        at: this.clock(),
      };
      await tx.insert('itOperationalReceipts', r);
      await tx.audit({
        at: r.at,
        actor: user.name,
        companyId: null,
        action: 'it.operation.abandon',
        entity: 'itOperationalReceipts',
        entityId: id,
        summary: JSON.stringify({ kind }),
      });
      return { ...this.result(user, r, false), found: true as const };
    });
  }
  async save(user: User, kind: ItOperationKind, i: Record<string, unknown>) {
    const requestId = uuid(i.requestId),
      hash = sha256Hex(JSON.stringify({ kind, input: canonical(i) }));
    return withItRecordLock(this.store, 'create', async (tx) => {
      user = await this.actor(user, tx);
      if (!team(user)) throw new AccessDenied('view', '(only IT records operational work)');
      await this.ready(tx);
      const id = `${user.id}:${requestId}`,
        old = await tx.get('itOperationalReceipts', id);
      if (old) {
        if (old.kind !== kind || old.hash !== hash) throw new BadRequest('This request ID is permanently bound to different details.');
        return this.result(user, old, true);
      }
      let recordId: string | null = null,
        version: number | null = null,
        message: string | null = null;
      let outcome: 'committed' | 'rejected' = 'committed';
      let writing = false;
      try {
        const saved = await tx.transaction((inner) =>
          this.apply(inner, user, kind, i, () => {
            writing = true;
          }),
        );
        recordId = saved.id;
        version = saved.version;
      } catch (e) {
        if (writing) throw new Error('IT operation could not confirm completion; reconcile the request ID.');
        if (!(e instanceof BadRequest) && !(e instanceof NotFound) && !(e instanceof AccessDenied)) throw e;
        outcome = 'rejected';
        message = e.message;
      }
      const r = { id, userId: user.id, requestId, kind, hash, outcome, recordId, version, message, at: this.clock() };
      await tx.insert('itOperationalReceipts', r);
      await tx.audit({
        at: r.at,
        actor: user.name,
        companyId: null,
        action: `it.operation.${kind}.${outcome}`,
        entity: 'itOperationalReceipts',
        entityId: id,
        summary: JSON.stringify({ kind, outcome, recordId, version }),
      });
      return this.result(user, r, false);
    });
  }
  /** The explicitly selected devices of a bill, each still the company's, in use or in repair, unchanged and not billed this month. */
  private async billAssets(tx: Store, i: Record<string, unknown>, bills: ItRentalBill[], each: (a: ItAsset) => void): Promise<ItAsset[]> {
    if (!Array.isArray(i.assetRefs) || !i.assetRefs.length || i.assetRefs.length > 1000)
      throw new BadRequest('Explicitly select 1–1000 eligible assets.');
    const seen = new Set<string>();
    const assets: ItAsset[] = [];
    for (const raw of i.assetRefs) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new BadRequest('Review the selected assets.');
      const ref = raw as Record<string, unknown>;
      exact(ref, ['id', 'version']);
      if (typeof ref.id !== 'string' || typeof ref.version !== 'string' || seen.has(ref.id))
        throw new BadRequest('Select each eligible asset once.');
      seen.add(ref.id);
      await tx.lock?.('itAssets', ref.id);
      const a = await tx.get('itAssets', ref.id);
      if (!a || a.ownerId !== i.companyId || !['in_use', 'repair'].includes(a.status) || assetBillingVersion(a) !== ref.version)
        throw new BadRequest('Selected asset ownership/status changed or is not eligible. Reload and review.');
      if (bills.some((b) => b.period === i.period && b.assetSnapshot?.some((x) => x.id === a.id)))
        throw new BadRequest('A selected asset is already billed for this month.');
      each(a);
      assets.push(a);
    }
    return assets;
  }
  private async apply(
    tx: Store,
    user: User,
    kind: ItOperationKind,
    i: Record<string, unknown>,
    writing: () => void,
  ): Promise<{ id: string; version: number }> {
    const at = this.clock(),
      today = dateOf(at),
      requestId = String(i.requestId);
    if (kind === 'rental_rates') {
      exact(i, ['requestId', 'expectedVersion', 'effectiveOn', 'currency', 'monthly', 'evidence', 'note']);
      if (!manager(user)) throw new AccessDenied('view', '(only the IT Manager sets actual rental rates)');
      const rows = await tx.list('itRentalRates', {}),
        current = Math.max(0, ...rows.map((r) => r.version));
      if (i.expectedVersion !== current) throw new BadRequest('Rental rates changed. Reload before saving.');
      if (!realCalendarDate(i.effectiveOn) || !i.effectiveOn.endsWith('-01'))
        throw new BadRequest('Monthly rental rates take effect on the first day of a real month.');
      if (i.currency !== 'MYR') throw new BadRequest('This monthly rental register uses MYR.');
      if (!i.monthly || typeof i.monthly !== 'object' || Array.isArray(i.monthly))
        throw new BadRequest('Enter actual monthly rates by asset kind.');
      const entries = Object.entries(i.monthly);
      if (!entries.length || entries.some(([k]) => !kinds.includes(k as ItAssetKind)))
        throw new BadRequest('Enter at least one recognized asset-kind rate.');
      const monthly = Object.fromEntries(entries.map(([k, v]) => [k, amount(v, 1000000)]));
      const row: ItRentalRate = {
        id: `rates:${requestId}`,
        version: current + 1,
        effectiveOn: i.effectiveOn,
        currency: 'MYR',
        monthly,
        evidence: txt(i.evidence, 'the approved rate reference', 500, 3),
        note: txt(i.note, 'the rate note', 500, 3),
        byId: user.id,
        at,
      };
      writing();
      await tx.insert('itRentalRates', row);
      return { id: row.id, version: row.version };
    }
    if (kind === 'asset_inspection') {
      exact(i, ['requestId', 'assetId', 'jobId', 'expectedVersion', 'inspectedOn', 'condition', 'findings', 'evidence', 'followUp']);
      if (typeof i.assetId === 'string') await tx.lock?.('itAssets', i.assetId);
      const asset = typeof i.assetId === 'string' ? await tx.get('itAssets', i.assetId) : null;
      if (!asset || asset.status === 'disposed') throw new BadRequest('Choose an available registered asset.');
      if (typeof i.jobId !== 'string') throw new BadRequest('Link an assigned IT inspection job.');
      await tx.lock?.('itJobs', i.jobId);
      const job = await tx.get('itJobs', i.jobId);
      if (!job || job.assigneeId !== user.id || !['todo', 'doing', 'returned'].includes(job.status))
        throw new BadRequest('Use your assigned open IT job, not a completed or another person’s job.');
      const rows = (await tx.list('itAssetInspections', {})).filter((r) => r.assetId === asset.id).sort((a, b) => b.version - a.version),
        last = rows[0];
      if (i.expectedVersion !== (last?.version ?? 0)) throw new BadRequest('Inspection history changed. Reload before saving.');
      if (!realCalendarDate(i.inspectedOn) || i.inspectedOn > today || (last && i.inspectedOn < last.inspectedOn))
        throw new BadRequest('Use an actual inspection date, not future or older than the latest inspection.');
      if (!['healthy', 'attention', 'unsafe'].includes(String(i.condition)))
        throw new BadRequest('Explicitly record the observed condition.');
      const row: ItAssetInspection = {
        id: `inspection:${asset.id}:${requestId}`,
        assetId: asset.id,
        jobId: job.id,
        version: (last?.version ?? 0) + 1,
        inspectedOn: i.inspectedOn,
        nextDueOn: sixCalendarMonths(i.inspectedOn),
        condition: i.condition as ItAssetInspection['condition'],
        findings: txt(i.findings, 'inspection findings', 1000, 3),
        evidence: txt(i.evidence, 'inspection evidence reference', 500, 3),
        followUp: txt(i.followUp, 'follow-up', 500, i.condition === 'healthy' ? 0 : 3),
        byId: user.id,
        at,
      };
      writing();
      await tx.insert('itAssetInspections', row);
      await tx.update('itJobs', job.id, {
        log: [
          ...job.log,
          {
            at,
            by: user.name,
            byId: user.id,
            what: 'note',
            note: `Inspection ${row.id} (version ${row.version}); asset ${asset.tag}; observed ${row.inspectedOn}; condition ${row.condition}. Findings: ${row.findings}. Evidence: ${row.evidence}. Follow-up: ${row.followUp || 'None recorded'}. Next scheduled inspection: ${row.nextDueOn}. Observation only; use the existing job submission and independent checking process.`,
          },
        ],
      });
      return { id: row.id, version: row.version };
    }
    const historical = kind === 'rental_history',
      byPrice = !historical && i.basis === 'buying_price';
    exact(
      i,
      historical
        ? ['requestId', 'companyId', 'period', 'invoiceRef', 'amount', 'currency', 'evidence', 'note']
        : byPrice
          ? ['requestId', 'companyId', 'period', 'invoiceRef', 'basis', 'assetRefs', 'evidence']
          : ['requestId', 'companyId', 'period', 'invoiceRef', 'rateId', 'assetRefs', 'evidence'],
    );
    if (typeof i.companyId !== 'string' || !(await tx.get('companies', i.companyId)))
      throw new BadRequest('Choose a visible registered company; unlinked stock cannot be billed.');
    if (typeof i.period !== 'string' || !realCalendarDate(`${i.period}-01`) || i.period > today.slice(0, 7))
      throw new BadRequest('Choose this month or an earlier real monthly billing period.');
    const bills = await tx.list('itRentalBills', {});
    if (bills.some((b) => b.companyId === i.companyId && b.period === i.period))
      throw new BadRequest('A rental bill is already recorded for this company and month.');
    const bill: ItRentalBill = {
      id: `rent-${i.companyId}-${i.period}`,
      companyId: i.companyId,
      period: i.period,
      lines: [],
      total: 0,
      invoiceRef: txt(i.invoiceRef, 'the invoice reference', 120, 3),
      issuedBy: user.name,
      issuedAt: at,
      paid: null,
      source: historical ? 'historical_record' : byPrice ? 'buying_price' : 'configured_rates',
      currency: 'MYR',
      rateId: null,
      rateVersion: null,
      rateEffectiveOn: null,
      assetSnapshot: [],
      evidence: txt(i.evidence, 'billing evidence reference', 500, 3),
      note: historical ? txt(i.note, 'historical record note', 500, 3) : '',
      requestId,
      createdById: user.id,
    };
    if (historical) {
      if (i.currency !== 'MYR') throw new BadRequest('Historical amount must be MYR.');
      bill.total = amount(i.amount);
    } else if (byPrice) {
      // Rent from the buying price (rule IT-RENT-PRICE, Fauzan 2 Dec 2026): price / 36 for 36 billed months; RM300 a month for an old device with no price.
      const purchases = await tx.list('itPurchases', {});
      const rows: { kind: ItAssetKind; basis: ItRentBasis; monthly: number }[] = [];
      const assets = await this.billAssets(tx, i, bills, (a) => {
        const r = itRentMonth(itBuyingPrice(a, purchases), itRentBilledMonths(bills, a.id, String(i.period)));
        if (!r)
          throw new BadRequest(
            `Device ${a.tag} is paid in full (${RULES.itRentPrice.value.months} months billed) and is not billed again.`,
          );
        rows.push({ kind: a.kind, basis: r.basis, monthly: r.monthly });
      });
      bill.assetSnapshot = assets.map((a) => ({
        id: a.id,
        tag: a.tag,
        kind: a.kind,
        ownerId: a.ownerId,
        status: a.status,
        version: assetBillingVersion(a),
      }));
      const made = itRentLines(rows);
      if (!Number.isSafeInteger(Math.round(made.total * 100)) || made.total > 100000000)
        throw new BadRequest('Billing total exceeds the bounded manual record limit.');
      bill.lines = made.lines;
      bill.total = made.total;
    } else {
      const rates = (await tx.list('itRentalRates', {}))
        .filter((r) => r.effectiveOn <= `${i.period}-01`)
        .sort((a, b) => b.effectiveOn.localeCompare(a.effectiveOn) || b.version - a.version);
      const rate = rates[0];
      if (!rate || rate.id !== i.rateId) throw new BadRequest('Applicable Manager-set rates are missing or changed. Reload and review.');
      if (!Array.isArray(i.assetRefs) || !i.assetRefs.length || i.assetRefs.length > 1000)
        throw new BadRequest('Explicitly select 1–1000 eligible assets.');
      const seen = new Set<string>();
      const assets: ItAsset[] = [];
      for (const raw of i.assetRefs) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new BadRequest('Review the selected assets.');
        const ref = raw as Record<string, unknown>;
        exact(ref, ['id', 'version']);
        if (typeof ref.id !== 'string' || typeof ref.version !== 'string' || seen.has(ref.id))
          throw new BadRequest('Select each eligible asset once.');
        seen.add(ref.id);
        await tx.lock?.('itAssets', ref.id);
        const a = await tx.get('itAssets', ref.id);
        if (!a || a.ownerId !== i.companyId || !['in_use', 'repair'].includes(a.status) || assetBillingVersion(a) !== ref.version)
          throw new BadRequest('Selected asset ownership/status changed or is not eligible. Reload and review.');
        if (bills.some((b) => b.period === i.period && b.assetSnapshot?.some((x) => x.id === a.id)))
          throw new BadRequest('A selected asset is already billed for this month.');
        if (rate.monthly[a.kind] === undefined) throw new BadRequest('An actual Manager-set rate is missing for a selected asset kind.');
        assets.push(a);
      }
      bill.rateId = rate.id;
      bill.rateVersion = rate.version;
      bill.rateEffectiveOn = rate.effectiveOn;
      bill.assetSnapshot = assets.map((a) => ({
        id: a.id,
        tag: a.tag,
        kind: a.kind,
        ownerId: a.ownerId,
        status: a.status,
        version: assetBillingVersion(a),
      }));
      bill.lines = [...new Set(assets.map((a) => a.kind))].sort().map((kind) => {
        const count = assets.filter((a) => a.kind === kind).length,
          unit = amount(rate.monthly[kind], 1000000);
        return { kind, count, rate: unit, amount: (Math.round(unit * 100) * count) / 100 };
      });
      const cents = bill.lines.reduce((sum, l) => sum + Math.round(l.amount * 100), 0);
      if (!Number.isSafeInteger(cents) || cents > 10000000000)
        throw new BadRequest('Billing total exceeds the bounded manual record limit.');
      bill.total = cents / 100;
    }
    writing();
    await tx.insert('itRentalBills', bill);
    return { id: bill.id, version: 1 };
  }
}
