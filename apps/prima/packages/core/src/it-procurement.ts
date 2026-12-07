/** Manually recorded procurement evidence, not supplier communication or payment execution. */
import type { Store } from './store';
import type { User, ItPurchase, ItAsset } from './types';
import type {
  ProcurementKind,
  ProcurementAuthority,
  ProcurementPacket,
  ProcurementReceipt,
  ProcurementResult,
  ProcurementRow,
  ProcurementBoard,
  ProcurementAdvance,
} from './it-procurement-types';
import { AccessDenied, accessClosed } from './access';
import { BadRequest, NotFound } from './service';
import { withItRecordLock, realCalendarDate } from './it-manual';
import { sha256Hex } from './audit';
import { dateOf } from './time';
const assetKinds = ['LAPTOP', 'DESKTOP', 'PHONE', 'TABLET', 'PRINTER', 'NETWORK', 'CCTV', 'OTHER'];
const kinds: ProcurementKind[] = ['po', 'receipt', 'invoice', 'advance_request', 'advance_decision', 'payment'];
export function procurementCanonical(v: unknown): unknown {
  return Array.isArray(v)
    ? v.map(procurementCanonical)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, procurementCanonical((v as Record<string, unknown>)[k])]),
        )
      : v;
}
export function procurementSerialize(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map((x) => procurementSerialize(x ?? null)).join(',') + ']';
  if (v && typeof v === 'object')
    return (
      '{' +
      Object.keys(v)
        .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + procurementSerialize((v as Record<string, unknown>)[k]))
        .join(',') +
      '}'
    );
  return JSON.stringify(v) ?? 'null';
}
export const procurementHash = (v: unknown) => sha256Hex(procurementSerialize(v));
export const procurementPurchaseHash = (p: ItPurchase) =>
  procurementHash({
    id: p.id,
    ref: p.ref,
    ownerId: p.ownerId,
    requestedById: p.requestedById,
    items: p.items,
    total: p.total,
    managerStep: p.managerStep,
    cooStep: p.cooStep,
    ceoStep: p.ceoStep ?? null,
    quotes: p.quotes ?? [],
    online: p.online ?? [],
    chosen: p.chosen ?? null,
  });
const it = (u: User) => u.role === 'pwvsb_officer' && u.department === 'it' && ['manager', 'lead', 'executive'].includes(u.itRole ?? '');
const coo = (u: User) => u.role === 'pwvsb_officer' && u.opsTier === 'coo';
const ceo = (u: User) => ['director', 'pwvsb_officer'].includes(u.role) && u.opsTier === 'ceo';
const finance = (u: User, a: ProcurementAuthority | null) =>
  !!a &&
  u.role === 'pwvsb_officer' &&
  u.department === 'finance' &&
  ['leader', 'deputy', 'data_entry'].includes(u.financeRole ?? '') &&
  u.financeTeam === a.financeTeam;
const exact = (i: Record<string, unknown>, keys: string[]) => {
  if (Object.keys(i).length !== keys.length || keys.some((k) => !(k in i)))
    throw new BadRequest('Send exactly the fields for this procurement action.');
};
const text = (v: unknown, label: string, max = 500, min = 3) => {
  if (
    typeof v !== 'string' ||
    v !== v.trim() ||
    v.length > max ||
    v.trim().length < min ||
    /[\u0000-\u001f\u007f]/.test(v) ||
    /(?:password|secret|access[_ -]?token|api[_ -]?key)\s*[:=]|bearer\s+\S+/i.test(v)
  )
    throw new BadRequest(`Give ${label} without credentials (${min}–${max} characters).`);
  return v.trim();
};
const uuid = (v: unknown) => {
  if (typeof v !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v))
    throw new BadRequest('Use a request UUID.');
  return v;
};
const cents = (v: unknown) => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 10000000 || v !== Math.round(v * 100) / 100)
    throw new BadRequest('Use an actual bounded MYR amount, at most two decimals.');
  return Math.round(v * 100);
};
const qty = (v: unknown, n: number) => {
  if (!Array.isArray(v) || v.length !== n || v.some((x) => !Number.isInteger(x) || x < 0 || x > 1000))
    throw new BadRequest('Give exact nonnegative whole quantities for every PO line.');
  return v as number[];
};
const marker = (u: User) => ({ serviceId: 'it-procurement' as const, userId: u.id });
export class ItProcurementService {
  constructor(
    private store: Store,
    private clock: () => string,
  ) {}
  private active(u: User) {
    return !u.integration && u.role !== 'site_device' && !accessClosed(u, dateOf(this.clock()));
  }
  private async config(tx: Store): Promise<ProcurementAuthority | null> {
    const a = await tx.get('itPurchaseFinanceAuthorities', 'merdeka');
    return a && Number.isInteger(a.version) && a.version > 0 && Number.isInteger(a.financeTeam) && a.financeTeam > 0 ? a : null;
  }
  private async actor(user: User, tx: Store) {
    const u = await tx.get('users', user.id),
      a = await this.config(tx);
    if (
      !u ||
      !this.active(u) ||
      !(
        it(u) ||
        finance(u, a) ||
        coo(u) ||
        ceo(u) ||
        (u.role === 'pwvsb_officer' && (u.leadership === 'finance_director' || u.department === 'audit'))
      )
    )
      throw new AccessDenied('view', '(IT procurement)');
    return u;
  }
  private async ready(tx: Store) {
    const p = tx.procurementProblems ? await tx.procurementProblems() : ['Procurement catalog verifier unavailable'];
    if (p.length) throw new BadRequest('Procurement storage needs setup. Preserve uncertain request IDs.');
  }
  private scope(u: User, p: ItPurchase) {
    return (
      ['merdeka', 'pwvsb'].includes(p.ownerId) ||
      coo(u) ||
      ceo(u) ||
      u.leadership === 'finance_director' ||
      u.companyIds.includes(p.ownerId)
    );
  }
  private async purchase(tx: Store, u: User, id: unknown) {
    if (typeof id !== 'string') throw new BadRequest('Choose a purchase.');
    await tx.lock?.('itPurchases', id);
    const p = await tx.get('itPurchases', id);
    if (!p || !this.scope(u, p)) throw new NotFound('Purchase');
    return p;
  }
  private validAuthority(q: ProcurementPacket, p: ItPurchase, a: ProcurementAuthority | null) {
    return (
      p.ownerId === 'merdeka' &&
      !!a &&
      q.po.authorityVersion === a.version &&
      q.po.authorityHash === procurementHash(a) &&
      q.po.purchaseHash === procurementPurchaseHash(p)
    );
  }
  private approvedQuote(p: ItPurchase): ProcurementRow['approvedQuote'] {
    try {
      const q = (p.quotes ?? [])[p.chosen?.index ?? -1];
      if (
        p.status !== 'finance' ||
        p.ownerId !== 'merdeka' ||
        !p.managerStep ||
        p.cooStep?.decision !== 'approve' ||
        p.ceoStep?.decision !== 'approve' ||
        !q ||
        p.received ||
        p.finance?.paidRef ||
        !p.items.length ||
        p.items.length > 100 ||
        p.items.some(
          (x) =>
            !assetKinds.includes(x.kind) ||
            typeof x.description !== 'string' ||
            x.description.trim().length < 3 ||
            x.description.length > 120 ||
            !Number.isInteger(x.qty) ||
            x.qty < 1 ||
            x.qty > 1000,
        ) ||
        p.items.reduce((n, x) => n + x.qty, 0) > 1000 ||
        new Set((p.quotes ?? []).filter((x) => x.proof.length).map((x) => x.supplier.trim().toLowerCase())).size < 3 ||
        !(p.online ?? []).some((x) => x.proof.length && /^https:\/\//.test(x.ref))
      )
        return null;
      const total = p.items.reduce((n, x) => n + cents(x.unitPrice) * x.qty, 0);
      if (total <= 0 || total !== cents(q.amount) || total !== cents(p.total)) return null;
      return { supplier: q.supplier, total: total / 100, items: p.items.map((x, index) => ({ ...x, index })) };
    } catch {
      return null;
    }
  }
  private quantities(q: ProcurementPacket) {
    return q.po.items.map((_, i) => q.receipts.reduce((s, r) => s + r.qty[i], 0));
  }
  private pendingAdvance(q: ProcurementPacket) {
    return q.advances.some(
      (a) => a.coo?.decision !== 'reject' && a.ceo?.decision !== 'reject' && !q.payments.some((p) => p.advanceId === a.id),
    );
  }
  private paid(q: ProcurementPacket) {
    return q.payments.reduce((s, p) => s + cents(p.amount), 0);
  }
  private matched(q: ProcurementPacket) {
    const v = q.invoiceChecks.at(-1);
    return !!v && v.matched && this.quantities(q).every((n, i) => n === q.po.items[i].qty);
  }
  private async currentCoo(tx: Store, a: ProcurementAdvance) {
    const u = a.coo ? await tx.get('users', a.coo.byId) : undefined;
    return !!u && this.active(u) && coo(u);
  }
  private async advanceValid(tx: Store, a: ProcurementAdvance, q: ProcurementPacket) {
    if (
      !a.coo ||
      !a.ceo ||
      a.coo.decision !== 'approve' ||
      a.ceo.decision !== 'approve' ||
      a.byId === a.coo.byId ||
      a.byId === a.ceo.byId ||
      a.coo.byId === a.ceo.byId
    )
      return false;
    const c = await tx.get('users', a.coo.byId),
      e = await tx.get('users', a.ceo.byId);
    return (
      !!c &&
      !!e &&
      this.active(c) &&
      this.active(e) &&
      coo(c) &&
      ceo(e) &&
      a.poId === q.po.id &&
      a.poRevision === q.po.revision &&
      a.supplier === q.po.supplier
    );
  }
  private result(u: User, r: ProcurementReceipt, replayed: boolean): ProcurementResult {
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
  async board(user: User): Promise<ProcurementBoard> {
    user = await this.actor(user, this.store);
    const problems = this.store.procurementProblems ? await this.store.procurementProblems() : ['Catalog verifier unavailable'],
      a = await this.config(this.store);
    if (!a) problems.push('Assigned Merdeka Finance team needs authoritative setup.');
    const rows: ProcurementRow[] = [];
    for (const p of await this.store.list('itPurchases', {})) {
      if (!this.scope(user, p)) continue;
      const q = (await this.store.get('itProcurementPackets', p.id)) ?? null,
        legacy = !q && ['paid', 'received', 'partially_received'].includes(p.status),
        valid = !!q && this.validAuthority(q, p, a) && !problems.length,
        paid = q ? this.paid(q) : 0,
        received = q ? this.quantities(q) : null;
      const allowed: string[] = [],
        payable: string[] = [];
      if (valid && q)
        for (const adv of q.advances) {
          if (
            adv.byId !== user.id &&
            ((!adv.coo && coo(user)) ||
              (adv.coo?.decision === 'approve' &&
                !adv.ceo &&
                adv.coo.byId !== user.id &&
                ceo(user) &&
                (await this.currentCoo(this.store, adv))))
          )
            allowed.push(adv.id);
          if (
            finance(user, a) &&
            (await this.advanceValid(this.store, adv, q)) &&
            !q.payments.some((x) => x.advanceId === adv.id) &&
            cents(adv.amount) <= cents(q.po.total) - paid
          )
            payable.push(adv.id);
        }
      const normal = valid && !!q && finance(user, a) && this.matched(q) && paid < cents(q.po.total);
      rows.push({
        purchaseId: p.id,
        ref: p.ref,
        ownerId: p.ownerId,
        status: p.status,
        source: q ? 'tracked' : legacy ? 'legacy_unverified' : 'approved_untracked',
        purchaseHash: procurementPurchaseHash(p),
        approvedQuote: !q && !legacy ? this.approvedQuote(p) : null,
        packet: q,
        version: q?.version ?? 0,
        canIssuePO:
          !problems.length &&
          !q &&
          !legacy &&
          p.ownerId === 'merdeka' &&
          p.status === 'finance' &&
          !!this.approvedQuote(p) &&
          finance(user, a),
        canRecordReceipt: valid && it(user) && !!q && received!.some((n, i) => n < q.po.items[i].qty),
        canCheckInvoice: valid && finance(user, a),
        canRequestAdvance: valid && (finance(user, a) || it(user)) && !!q && !this.pendingAdvance(q) && paid < cents(q.po.total),
        allowedAdvanceDecisionIds: allowed,
        payableAdvanceIds: payable,
        normalPaymentEligible: normal,
        canRecordPayment: normal || payable.length > 0,
        receivedQty: received,
        outstandingQty: q ? q.po.items.map((x, i) => x.qty - received![i]) : null,
        paidAmount: q ? paid / 100 : null,
        remainingAmount: q ? (cents(q.po.total) - paid) / 100 : null,
        problems: q && !this.validAuthority(q, p, a) ? ['Purchase or Finance authority changed; reconciliation required.'] : [],
      });
    }
    return { ...marker(user), configuration: problems.length ? 'setup_required' : 'ready', problems, rows };
  }
  async receipt(user: User, i: Record<string, unknown>) {
    exact(i, ['requestId', 'kind']);
    const id = uuid(i.requestId);
    if (!kinds.includes(i.kind as ProcurementKind)) throw new BadRequest('Unknown procurement action.');
    user = await this.actor(user, this.store);
    await this.ready(this.store);
    const r = await this.store.get('itProcurementReceipts', `${user.id}:${id}`);
    return !r || r.kind !== i.kind
      ? { ...marker(user), requestId: id, kind: i.kind, found: false }
      : { ...this.result(user, r, true), found: true };
  }
  async abandon(user: User, i: Record<string, unknown>) {
    exact(i, ['requestId', 'kind']);
    const requestId = uuid(i.requestId),
      kind = i.kind as ProcurementKind;
    if (!kinds.includes(kind)) throw new BadRequest('Unknown procurement action.');
    return withItRecordLock(this.store, 'create', async (tx) => {
      user = await this.actor(user, tx);
      await this.ready(tx);
      const id = `${user.id}:${requestId}`,
        old = await tx.get('itProcurementReceipts', id);
      if (old) {
        if (old.kind !== kind) throw new BadRequest('Request ID belongs to another action.');
        return { ...this.result(user, old, true), found: true };
      }
      const r: ProcurementReceipt = {
        id,
        userId: user.id,
        requestId,
        kind,
        hash: sha256Hex(`abandoned:${kind}:${requestId}`),
        outcome: 'rejected',
        recordId: null,
        version: null,
        message: 'Cancelled before a commit was recorded; delayed retries are refused.',
        at: new Date(this.clock()).toISOString(),
      };
      await tx.insert('itProcurementReceipts', r);
      await tx.audit({
        at: r.at,
        actor: user.name,
        companyId: null,
        action: 'it.procurement.abandon',
        entity: 'itProcurementReceipts',
        entityId: id,
        summary: JSON.stringify({ kind }),
      });
      return { ...this.result(user, r, false), found: true };
    });
  }
  async save(user: User, kind: ProcurementKind, input: Record<string, unknown>) {
    const requestId = uuid(input.requestId);
    if (!kinds.includes(kind)) throw new BadRequest('Unknown procurement action.');
    const hash = procurementHash({ kind, input });
    return withItRecordLock(this.store, 'create', async (tx) => {
      user = await this.actor(user, tx);
      await this.ready(tx);
      const id = `${user.id}:${requestId}`,
        old = await tx.get('itProcurementReceipts', id);
      if (old) {
        if (old.kind !== kind || old.hash !== hash) throw new BadRequest('Request ID permanently belongs to different details.');
        return this.result(user, old, true);
      }
      let writing = false,
        recordId: string | null = null,
        version: number | null = null,
        message: string | null = null,
        outcome: 'committed' | 'rejected' = 'committed';
      try {
        const q = await tx.transaction((inner) =>
          this.apply(inner, user, kind, input, hash, () => {
            writing = true;
          }),
        );
        recordId = q.id;
        version = q.version;
      } catch (e) {
        if (writing) throw new Error('Procurement completion is uncertain; reconcile the original request ID.');
        if (!(e instanceof BadRequest) && !(e instanceof NotFound) && !(e instanceof AccessDenied)) throw e;
        outcome = 'rejected';
        message = e.message;
      }
      const r: ProcurementReceipt = {
        id,
        userId: user.id,
        requestId,
        kind,
        hash,
        outcome,
        recordId,
        version,
        message,
        at: new Date(this.clock()).toISOString(),
      };
      await tx.insert('itProcurementReceipts', r);
      await tx.audit({
        at: r.at,
        actor: user.name,
        companyId: null,
        action: `it.procurement.${kind}.${outcome}`,
        entity: 'itProcurementReceipts',
        entityId: id,
        summary: JSON.stringify({ kind, outcome, recordId, version }),
      });
      return this.result(user, r, false);
    });
  }
  private async apply(
    tx: Store,
    user: User,
    kind: ProcurementKind,
    i: Record<string, unknown>,
    hash: string,
    writing: () => void,
  ): Promise<ProcurementPacket> {
    const base = ['requestId', 'purchaseId', 'expectedVersion'],
      fields: Record<ProcurementKind, string[]> = {
        po: ['purchaseHash', 'poRef', 'issuedOn', 'evidence'],
        receipt: ['ref', 'receivedOn', 'qty', 'location', 'evidence'],
        invoice: ['ref', 'invoiceOn', 'supplier', 'amount', 'qty', 'unitPrices', 'evidence'],
        advance_request: ['amount', 'reason', 'terms'],
        advance_decision: ['advanceId', 'decision', 'comment'],
        payment: ['advanceId', 'ref', 'paidOn', 'amount', 'evidence'],
      };
    exact(i, [...base, ...fields[kind]]);
    const p = await this.purchase(tx, user, i.purchaseId),
      a = await this.config(tx);
    if (p.ownerId !== 'merdeka') throw new BadRequest('This Finance mandate covers Merdeka purchases only.');
    if (!a) throw new BadRequest('Assigned Merdeka Finance team needs setup.');
    const current = await tx.get('itProcurementPackets', p.id),
      at = new Date(this.clock()).toISOString(),
      today = dateOf(at),
      id = String(i.requestId);
    if (!Number.isInteger(i.expectedVersion) || i.expectedVersion !== (current?.version ?? 0))
      throw new BadRequest('Purchase packet changed. Reload and review.');
    if ((current?.version ?? 0) >= 10000)
      throw new BadRequest('Purchase packet reached its bounded history limit; reconcile before further recording.');
    let q: ProcurementPacket;
    const assets: ItAsset[] = [];
    let patch: Partial<ItPurchase> = {};
    if (kind === 'po') {
      if (!finance(user, a) || current || p.status !== 'finance' || p.received || p.finance?.paidRef)
        throw new BadRequest('Only assigned Finance issues the first PO for a fully approved, unpaid purchase.');
      if (
        i.purchaseHash !== procurementPurchaseHash(p) ||
        !p.managerStep ||
        p.cooStep?.decision !== 'approve' ||
        p.ceoStep?.decision !== 'approve' ||
        !p.chosen
      )
        throw new BadRequest('Purchase approval snapshot changed or is incomplete.');
      if (!realCalendarDate(i.issuedOn) || i.issuedOn > today || i.issuedOn < dateOf(p.ceoStep.at))
        throw new BadRequest('Give the actual PO issue date after purchase approval and not future.');
      const quotes = p.quotes ?? [],
        online = p.online ?? [],
        chosen = quotes[p.chosen.index];
      if (
        !chosen ||
        new Set(quotes.filter((x) => x.proof.length).map((x) => x.supplier.trim().toLowerCase())).size < 3 ||
        !online.some((x) => x.proof.length && /^https:\/\//.test(x.ref))
      )
        throw new BadRequest('Three supplier quotes and one evidenced online comparison are required.');
      if (
        !p.items.length ||
        p.items.length > 100 ||
        p.items.some(
          (x) =>
            !assetKinds.includes(x.kind) ||
            typeof x.description !== 'string' ||
            x.description.trim().length < 3 ||
            x.description.length > 120 ||
            !Number.isInteger(x.qty) ||
            x.qty < 1 ||
            x.qty > 1000,
        ) ||
        p.items.reduce((n, x) => n + x.qty, 0) > 1000
      )
        throw new BadRequest('PO requires 1–100 exact lines and at most 1000 total units.');
      const total = p.items.reduce((n, x) => n + cents(x.unitPrice) * x.qty, 0);
      if (!Number.isSafeInteger(total) || total <= 0 || total !== cents(p.total) || total !== cents(chosen.amount))
        throw new BadRequest('Approved line totals and selected quotation must match exactly; reconcile the purchase first.');
      q = {
        id: p.id,
        version: 1,
        po: {
          id: `po:${id}`,
          revision: 1,
          ref: text(i.poRef, 'PO reference', 120),
          issuedOn: i.issuedOn,
          supplier: chosen.supplier,
          purchaseHash: procurementPurchaseHash(p),
          authorityVersion: a.version,
          authorityHash: procurementHash(a),
          currency: 'MYR',
          items: p.items.map((x, index) => ({ ...x, index })),
          total: total / 100,
          evidence: text(i.evidence, 'PO evidence'),
          byId: user.id,
          at,
        },
        receipts: [],
        invoiceChecks: [],
        advances: [],
        payments: [],
        operations: [],
      };
    } else {
      if (!current || !this.validAuthority(current, p, a))
        throw new BadRequest('Purchase or Finance authority changed; reconcile before continuing.');
      q = structuredClone(current);
      q.version++;
      if (kind === 'receipt') {
        if (!it(user)) throw new BadRequest('Current IT staff record actual goods received.');
        const got = qty(i.qty, q.po.items.length),
          received = this.quantities(q);
        if (!got.some((x) => x > 0) || got.some((x, k) => x + received[k] > q.po.items[k].qty))
          throw new BadRequest('Record actual positive quantities, never more than ordered.');
        if (!realCalendarDate(i.receivedOn) || i.receivedOn > today || i.receivedOn < q.po.issuedOn)
          throw new BadRequest('Receipt date must be real, after PO and not future.');
        const ref = text(i.ref, 'delivery reference', 120),
          evidence = text(i.evidence, 'signed receipt evidence'),
          location = text(i.location, 'actual stock location', 160);
        if (q.receipts.some((x) => x.ref.toLowerCase() === ref.toLowerCase()))
          throw new BadRequest('This delivery reference is already recorded.');
        const existing = await tx.list('itAssets', {});
        let n = existing.length;
        for (let line = 0; line < got.length; line++)
          for (let unit = 0; unit < got[line]; unit++) {
            let tag: string;
            do {
              tag = `IT-${String(++n).padStart(5, '0')}`;
            } while ([...existing, ...assets].some((x) => x.tag.normalize('NFKC').replace(/\s+/g, '').toUpperCase() === tag));
            assets.push({
              id: `ita:${p.id}:${id}:${line}:${unit}`,
              tag,
              kind: q.po.items[line].kind,
              model: q.po.items[line].description,
              serial: '',
              ownerId: p.ownerId,
              assignedTo: null,
              location,
              boughtOn: '',
              warrantyTo: null,
              status: 'spare',
              lastCheckedOn: null,
              purchaseId: p.id,
              maintenance: [],
              nextServiceOn: null,
              disposal: null,
            });
          }
        q.receipts.push({
          id,
          ref,
          receivedOn: i.receivedOn,
          qty: got,
          location,
          evidence,
          assetIds: assets.map((x) => x.id),
          byId: user.id,
          at,
        });
        patch = {
          status: this.quantities(q).every((x, k) => x === q.po.items[k].qty) ? 'received' : 'partially_received',
          received: { by: user.name, at, assetIds: q.receipts.flatMap((x) => x.assetIds) },
        };
      } else if (kind === 'invoice') {
        if (!finance(user, a)) throw new BadRequest('Assigned Finance checks invoices.');
        if (!realCalendarDate(i.invoiceOn) || i.invoiceOn < q.po.issuedOn || i.invoiceOn > today)
          throw new BadRequest('Give the actual invoice date after PO issue and not future.');
        if (!Array.isArray(i.unitPrices) || i.unitPrices.length !== q.po.items.length)
          throw new BadRequest('Record actual invoice unit prices for every indexed PO line.');
        const unitPrices = i.unitPrices.map((x) => cents(x) / 100);
        const quantities = qty(i.qty, q.po.items.length),
          supplier = text(i.supplier, 'invoice supplier', 120),
          amount = cents(i.amount) / 100;
        const matched =
          unitPrices.every((x, k) => cents(x) === cents(q.po.items[k].unitPrice)) &&
          supplier === q.po.supplier &&
          cents(amount) === cents(q.po.total) &&
          quantities.every((x, k) => x === q.po.items[k].qty) &&
          this.quantities(q).every((x, k) => x === q.po.items[k].qty);
        q.invoiceChecks.push({
          id,
          ref: text(i.ref, 'invoice reference', 120),
          invoiceOn: i.invoiceOn,
          supplier,
          amount,
          qty: quantities,
          unitPrices,
          evidence: text(i.evidence, 'invoice evidence'),
          matched,
          byId: user.id,
          at,
        });
      } else if (kind === 'advance_request') {
        if (!(it(user) || finance(user, a))) throw new BadRequest('IT or assigned Finance requests a separate exception.');
        if (this.pendingAdvance(q)) throw new BadRequest('Resolve or record the existing advance before requesting another.');
        const amount = cents(i.amount);
        if (amount <= 0 || amount > cents(q.po.total) - this.paid(q)) throw new BadRequest('Advance must fit the unpaid PO amount.');
        q.advances.push({
          id,
          poId: q.po.id,
          poRevision: q.po.revision,
          supplier: q.po.supplier,
          amount: amount / 100,
          reason: text(i.reason, 'exception reason'),
          terms: text(i.terms, 'supplier advance terms'),
          byId: user.id,
          at,
          coo: null,
          ceo: null,
        });
      } else if (kind === 'advance_decision') {
        const adv = q.advances.find((x) => x.id === i.advanceId);
        if (!adv || adv.byId === user.id || !['approve', 'reject'].includes(String(i.decision)))
          throw new BadRequest('Choose an eligible independent advance decision.');
        const decision = {
          requestId: id,
          byId: user.id,
          decision: i.decision as 'approve' | 'reject',
          comment: text(i.comment, 'decision comment'),
          at,
        };
        if (!adv.coo && coo(user)) adv.coo = decision;
        else if (adv.coo?.decision === 'approve' && !adv.ceo && adv.coo.byId !== user.id && ceo(user) && (await this.currentCoo(tx, adv)))
          adv.ceo = decision;
        else throw new BadRequest('Advance requires a fresh independent COO decision then CEO decision.');
      } else {
        if (!finance(user, a)) throw new BadRequest('Assigned Finance records payment references.');
        if (i.advanceId !== null && typeof i.advanceId !== 'string')
          throw new BadRequest('Explicitly select normal payment or an approved advance.');
        const amount = cents(i.amount),
          remaining = cents(q.po.total) - this.paid(q);
        if (amount <= 0 || amount > remaining) throw new BadRequest('Payment must fit the unpaid amount.');
        let earliest = q.po.at;
        if (i.advanceId === null) {
          if (!this.matched(q) || amount !== remaining)
            throw new BadRequest('Normal payment requires fully received goods and exact invoice match for the remaining amount.');
          earliest = q.invoiceChecks.at(-1)!.at;
        } else {
          const adv = q.advances.find((x) => x.id === i.advanceId);
          if (
            !adv ||
            !(await this.advanceValid(tx, adv, q)) ||
            q.payments.some((x) => x.advanceId === adv.id) ||
            amount !== cents(adv.amount)
          )
            throw new BadRequest('This exact advance is not currently approved or was already recorded.');
          earliest = adv.ceo!.at;
        }
        if (!realCalendarDate(i.paidOn) || i.paidOn > today || i.paidOn < dateOf(earliest))
          throw new BadRequest('Actual payment date must follow the applicable approval/match and not be future.');
        const ref = text(i.ref, 'payment reference', 120);
        if (q.payments.some((x) => x.ref.toLowerCase() === ref.toLowerCase())) throw new BadRequest('Payment reference already recorded.');
        q.payments.push({
          id,
          ref,
          paidOn: i.paidOn,
          amount: amount / 100,
          evidence: text(i.evidence, 'payment evidence'),
          advanceId: i.advanceId as string | null,
          byId: user.id,
          at,
        });
      }
    }
    q.operations.push({ requestId: id, kind, hash, byId: user.id, version: q.version, at });
    writing();
    if (current) {
      const { id: _immutableId, ...packetPatch } = q;
      await tx.update('itProcurementPackets', q.id, packetPatch);
    } else await tx.insert('itProcurementPackets', q);
    if (Object.keys(patch).length) await tx.update('itPurchases', p.id, patch);
    for (const asset of assets) await tx.insert('itAssets', asset);
    return q;
  }
}
