import { AccessDenied } from './access';
import { BadRequest, NotFound } from './service';
import { actsOn, finActor, isLead, isFinCoo } from './finance';
import type { FinActor, FinanceDeskService } from './finance';
import { RULES } from './rules';
import type { Store } from './store';
import {
  SQL_DOC_BUILT,
  SQL_DOC_LABEL,
  SQL_DOC_TYPES,
  SQL_EXCEPTION_LABEL,
  SQL_IN_BOOK,
  SQL_OPEN,
  SQL_STATUS_LABEL,
  SqlPostError,
  sqlArPayload,
  sqlCodeText,
  sqlCompare,
  sqlConfirmedBook,
  sqlCustomerCodeOf,
  sqlDayTotals,
  sqlExceptionOverdue,
  sqlJobReasons,
  sqlLookalikes,
  sqlMissingJobs,
  sqlNextTry,
  sqlParseListing,
  sqlPostingInstalled,
  sqlPvPayload,
  sqlRefreshCodes,
  sqlSourceChange,
  sqlWaitsForCodes,
  sqlWorkingDaysAfter,
  sqlSwitchOrderProblem,
  sqlUploadCsv,
  sqlUploadReasons,
} from './sql-posting';
import type {
  FinSqlCode,
  SqlAccountPoster,
  SqlAttempt,
  SqlDocType,
  SqlExceptionKind,
  SqlPayload,
  SqlPostedDoc,
  SqlPostingException,
  SqlPostingJob,
} from './sql-posting';
import { addDays, dateOf } from './time';
import type { FinSign, FinStatus, Id, IsoDate, IsoDateTime, User } from './types';
import type { HomeItem } from './service';

/** One sender at a time in this process, so two runs never send the same job twice. */
let senderBusy = false;

export interface SqlPostingOptions {
  /** SQL_POSTING_ENABLED=true on the API (off by default; needs the CEO's go-ahead). */
  enabled: boolean;
  /** The real adapter. Never installed in this repository; tests pass a fake. */
  poster: SqlAccountPoster | null;
  /**
   * The office connector (Fauzan, 29 Nov 2026: "Can we tunnel to on premise server that host the sql?"): a small program
   * on the office PC that runs SQL Account. It calls Prima, never the other way, so the office router opens no port.
   * True when SQL_CONNECTOR_API_KEY and SQL_CONNECTOR_SIGNING_SECRET are set on the API.
   */
  connector?: boolean;
}

/** One piece of work for the office connector: post a document, look one up by our reference, or read one back. */
export type SqlConnectorTask =
  | { kind: 'post'; jobId: Id; book: string; docType: SqlDocType; payload: SqlPayload; ourRef: string }
  | { kind: 'find'; jobId: Id; book: string; docType: SqlDocType; ourRef: string }
  | { kind: 'fetch'; jobId: Id; book: string; docType: SqlDocType; docNo: string };

/** What the connector says happened to a post. */
export type SqlPostResult = { ok: true; docNo: string; docKey: string } | { ok: false; kind: SqlPostError['kind']; message: string };

/**
 * The SQL Account posting link (Fauzan, 13 Nov 2026, Build 1, rule FIN-SQLPOST): the queue, the codes, the sender,
 * the daily check and its exceptions list. Finance of a company, the Finance Director and the CEO see it; the COO sees
 * the count only. Every switch and every check needs a reason, and nobody checks their own entry.
 */
export class FinanceSqlPostingService {
  constructor(
    private store: Store,
    private clock: () => IsoDateTime,
    private desk: FinanceDeskService,
    private opts: SqlPostingOptions,
  ) {}

  private now(): IsoDateTime {
    return this.clock();
  }
  private today(): IsoDate {
    return this.desk.today();
  }
  private sign(user: User, comment = ''): FinSign {
    return { by: user.name, byId: user.id, at: this.now(), comment };
  }
  private ctx() {
    return { enabled: this.opts.enabled, posterInstalled: !!this.opts.poster || !!this.opts.connector };
  }
  private reviewer(a: FinActor) {
    return isLead(a) || a.kind === 'leader' || a.kind === 'deputy';
  }
  private async actor(user: User): Promise<FinActor> {
    const a = finActor(user) ? await this.desk.actorFor(user) : null;
    if (!a || a.kind === 'viewer') throw new AccessDenied('view', '(Finance staff, the Finance Director and the CEO)');
    return a;
  }

  /** The company rows this person's Finance role covers (a team: its own companies; FD and CEO: all). */
  private async rows(user: User, a: FinActor, tx: Store = this.store): Promise<FinStatus[]> {
    const ids = await this.desk.companies(user);
    return (await tx.list('finStatus', { companyId: ids })).filter((f) => ids.includes(f.companyId) && actsOn(a, f));
  }

  private async installed(tx: Store = this.store) {
    return sqlPostingInstalled(tx);
  }
  private notInstalled(): never {
    throw new BadRequest('The SQL Account posting link is not switched on yet. Ask IT (module sql-posting-v1).');
  }

  private async jobsOf(tx: Store, companyId: Id) {
    return (await tx.list('sqlPostings', { companyId: [companyId] })).filter((j) => j.companyId === companyId);
  }
  private async exceptionsOf(tx: Store, companyId: Id) {
    return (await tx.list('sqlPostingExceptions', { companyId: [companyId] })).filter((e) => e.companyId === companyId);
  }

  private async log(tx: Store, user: User, f: FinStatus, action: string, summary: string) {
    await this.desk.log(tx, user, f, action, summary.slice(0, 900));
  }

  /** The payload as the source record stands now: codes filled in once checked; amounts and dates never change. */
  private fresh(f: FinStatus, job: SqlPostingJob): SqlPayload | null {
    if (job.sourceKind === 'payment') {
      const p = (f.payments ?? []).find((x) => x.id === job.sourceId);
      return p ? sqlPvPayload(f, p, job.revision) : null;
    }
    const [caseId, receiptId] = job.sourceId.split('.');
    const c = (f.arCases ?? []).find((x) => x.id === caseId);
    const r = c?.receipts?.find((x) => x.id === receiptId);
    return c && r ? sqlArPayload(f, c, r, job.revision) : null;
  }

  /** Re-evaluates every waiting job of a company: a job becomes ready by itself once its codes are checked. */
  private async refreshCompany(tx: Store, f: FinStatus) {
    for (const job of await this.jobsOf(tx, f.companyId)) {
      if (job.status !== 'not_ready' && job.status !== 'ready') continue;
      const change = sqlSourceChange(f, job);
      if (change) {
        await tx.update('sqlPostings', job.id, { status: 'manual_review', reasons: [`${change} Finance to look (nothing was sent).`] });
        continue;
      }
      const payload = sqlRefreshCodes(job, this.fresh(f, job)) ?? job.payload;
      const reasons = sqlJobReasons(f, { ...job, payload }, this.ctx());
      const status = reasons.length ? 'not_ready' : 'ready';
      if (
        status !== job.status ||
        JSON.stringify(reasons) !== JSON.stringify(job.reasons) ||
        JSON.stringify(payload) !== JSON.stringify(job.payload)
      )
        await tx.update('sqlPostings', job.id, { status, reasons, payload });
    }
  }

  // ---------- The screen: Finance > Checks > SQL Account link ----------

  async view(user: User) {
    const a = await this.actor(user);
    if (!(await this.installed()))
      return { installed: false as const, enabled: this.opts.enabled, posterInstalled: !!this.opts.poster, companies: [] };
    const names = new Map((await this.store.list('companies')).map((c) => [c.id, c.name]));
    const today = this.today();
    const companies = [];
    for (const f of await this.rows(user, a)) {
      const jobs = await this.jobsOf(this.store, f.companyId);
      const exceptions = await this.exceptionsOf(this.store, f.companyId);
      const live = jobs.map((j) =>
        j.status === 'not_ready' || j.status === 'ready'
          ? { ...j, reasons: sqlJobReasons(f, { ...j, payload: sqlRefreshCodes(j, this.fresh(f, j)) ?? j.payload }, this.ctx()) }
          : j,
      );
      const posted = jobs.filter((j) => j.postedAt).sort((x, y) => y.postedAt!.localeCompare(x.postedAt!));
      const checked = jobs.filter((j) => j.lastCheckedAt).sort((x, y) => y.lastCheckedAt!.localeCompare(x.lastCheckedAt!));
      companies.push({
        companyId: f.companyId,
        name: names.get(f.companyId) ?? f.companyId,
        book: sqlConfirmedBook(f),
        /** D4 (Fauzan, 23 Nov 2026): posting to the copy book first, then the real book. */
        stage: f.sqlPosting?.stage === 'live' ? ('live' as const) : ('copy' as const),
        on: !!f.sqlPosting?.on,
        docTypes: SQL_DOC_TYPES.map((t) => ({
          docType: t,
          label: SQL_DOC_LABEL[t],
          on: !!f.sqlPosting?.docTypes[t],
          built: SQL_DOC_BUILT.includes(t),
        })),
        lastPostedAt: posted[0]?.postedAt ?? null,
        lastCheckedAt: checked[0]?.lastCheckedAt ?? null,
        counts: {
          codes: live.filter((j) => j.status === 'not_ready' && sqlWaitsForCodes(j.reasons)).length,
          waiting: live.filter(
            (j) => j.status === 'not_ready' || j.status === 'ready' || j.status === 'retryable_error' || j.status === 'sending',
          ).length,
          refused: jobs.filter((j) => j.status === 'rejected').length,
          unknown: jobs.filter((j) => j.status === 'outcome_unknown' || j.status === 'manual_review').length,
          differences: jobs.filter((j) => j.status === 'check_failed').length,
          exceptions: exceptions.filter((e) => e.status !== 'checked').length,
        },
        jobs: live
          .sort((x, y) => y.createdAt.localeCompare(x.createdAt))
          .slice(0, 200)
          .map((j) => ({ ...j, statusLabel: SQL_STATUS_LABEL[j.status], docLabel: SQL_DOC_LABEL[j.docType] })),
        exceptions: exceptions
          .filter((e) => e.status !== 'checked' || dateOf(e.createdAt) >= addDays(today, -31))
          .sort((x, y) => y.createdAt.localeCompare(x.createdAt))
          .slice(0, 200)
          .map((e) => ({
            ...e,
            label: SQL_EXCEPTION_LABEL[e.kind],
            overdue: sqlExceptionOverdue(e, today),
            may: this.exceptionMay(user, a, e),
          })),
        payeeCodes: (f.payees ?? [])
          .filter((p) => p.status !== 'blocked')
          .map((p) => ({
            payeeId: p.id,
            payee: p.name,
            code: p.sqlCode ?? null,
            mayCheck: !!p.sqlCode && !p.sqlCode.checked && p.sqlCode.entered.byId !== user.id && this.reviewer(a),
          })),
        customerCodes: (f.sqlCustomerCodes ?? []).map((c) => ({
          ...c,
          mayCheck: !c.checked && c.entered.byId !== user.id && this.reviewer(a),
        })),
        customersWithoutCode: [...new Set((f.arCases ?? []).map((c) => c.customer))].filter((n) => !sqlCustomerCodeOf(f, n)).slice(0, 100),
      });
    }
    return {
      installed: true as const,
      enabled: this.opts.enabled,
      posterInstalled: !!this.opts.poster,
      lead: isLead(a),
      rule: RULES.financeSqlPosting.value,
      companies,
    };
  }

  private exceptionMay(user: User, a: FinActor, e: SqlPostingException): ('explain' | 'check')[] {
    if (e.status === 'open' && (e.actBy === 'finance' || isLead(a))) return ['explain'];
    if (e.status === 'explained' && e.explained?.byId !== user.id && this.reviewer(a)) return ['check'];
    return [];
  }

  /** The COO and the home key numbers: the count only ("Unknown" when posting is off or was never checked). */
  async exceptionCount(user: User): Promise<number | null> {
    const a = finActor(user);
    const coo = isFinCoo(user);
    if (!coo && (!a || a.kind === 'viewer')) return null;
    if (!(await this.installed())) return null;
    const ids = await this.desk.companies(user);
    const rows = (await this.store.list('finStatus', { companyId: ids })).filter(
      (f) => ids.includes(f.companyId) && (coo || actsOn(a!, f)) && f.sqlPosting?.on,
    );
    if (!rows.length) return null;
    let n = 0;
    let checked = false;
    for (const f of rows) {
      const jobs = await this.jobsOf(this.store, f.companyId);
      if (jobs.some((j) => j.lastCheckedAt)) checked = true;
      n += (await this.exceptionsOf(this.store, f.companyId)).filter((e) => e.status !== 'checked').length;
    }
    return checked || n ? n : null;
  }

  // ---------- Switches (FD or CEO, with a reason) ----------

  async setSwitch(user: User, companyId: Id, input: { on?: unknown; stage?: unknown; docTypes?: unknown; reason?: unknown }) {
    const a = await this.actor(user);
    if (!isLead(a)) throw new AccessDenied('view', '(only the Finance Director or the CEO switches SQL Account posting)');
    const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
    if (reason.length < 10) throw new BadRequest('Give a reason (at least 10 characters).');
    const on = input.on === true;
    const asked = input.docTypes && typeof input.docTypes === 'object' ? (input.docTypes as Record<string, unknown>) : {};
    const docTypes: Partial<Record<SqlDocType, boolean>> = {};
    for (const t of SQL_DOC_TYPES) {
      if (asked[t] !== true) continue;
      if (!SQL_DOC_BUILT.includes(t))
        throw new BadRequest(`${SQL_DOC_LABEL[t]} waits for SQL support's answer on suppliers; it cannot be switched on yet.`);
      docTypes[t] = true;
    }
    return this.store.transaction(async (tx) => {
      if (!(await this.installed(tx))) this.notInstalled();
      const f = await this.desk.row(tx, user, a, companyId);
      if (on && !sqlConfirmedBook(f))
        throw new BadRequest("Confirm the company's SQL Account set-up first (Finance > Checks > SQL Account set-up).");
      const prev = f.sqlPosting ?? { on: false, docTypes: {}, changes: [] };
      // D4 (Fauzan, 23 Nov 2026): payment vouchers only, one company, a copy book first.
      const stage: 'copy' | 'live' = input.stage === 'live' ? 'live' : input.stage === 'copy' ? 'copy' : (prev.stage ?? 'copy');
      if (prev.stage === 'live' && stage === 'copy')
        throw new BadRequest('This company already posts to its real book; it does not go back to the copy.');
      const others = await Promise.all(
        (await tx.list('finStatus', {}))
          .filter((x) => x.companyId !== f.companyId && x.sqlPosting?.on)
          .map(async (x) => {
            const real = x.sqlDiscovery?.companyFile.trim();
            const jobs = await this.jobsOf(tx, x.companyId);
            return {
              companyId: x.companyId,
              on: true,
              proven:
                x.sqlPosting?.stage === 'live' && jobs.some((j) => j.docType === 'GL_PV' && j.book === real && j.status === 'checked_ok'),
            };
          }),
      );
      const order = sqlSwitchOrderProblem(f, { on, stage, docTypes }, await this.jobsOf(tx, f.companyId), others);
      if (order) throw new BadRequest(order);
      const sqlPosting = {
        on,
        stage,
        docTypes,
        changes: [...prev.changes, { ...this.sign(user, reason), on, docTypes, stage }].slice(-100),
      };
      await tx.update('finStatus', f.id, { sqlPosting });
      await this.refreshCompany(tx, { ...f, sqlPosting });
      await this.log(
        tx,
        user,
        f,
        'finance.sqlpost.switch',
        `SQL Account posting ${on ? 'on' : 'off'}, ${stage === 'live' ? 'real book' : 'copy book'} (${Object.keys(docTypes).join(', ') || 'no document types'}): ${reason}`,
      );
      return sqlPosting;
    });
  }

  // ---------- Codes (L4): Finance enters, a second person checks ----------

  async codeAction(user: User, companyId: Id, action: string, input: Record<string, unknown>) {
    const a = await this.actor(user);
    return this.store.transaction(async (tx) => {
      const f = await this.desk.row(tx, user, a, companyId);
      let patch: Partial<FinStatus>;
      let summary: string;
      const entered = (code: string): FinSqlCode => ({ code, entered: this.sign(user), checked: null });
      if (action === 'payeeCode' || action === 'payeeCodeCheck') {
        const payees = f.payees ?? [];
        const p = payees.find((x) => x.id === input.payeeId);
        if (!p) throw new NotFound('Payee');
        if (action === 'payeeCode') {
          const code = sqlCodeText(input.code);
          if (!code) throw new BadRequest('Type the SQL Account code (letters, digits, - / . only, up to 20 characters).');
          if (payees.some((x) => x.id !== p.id && x.sqlCode?.code === code))
            throw new BadRequest(`${code} is already the code of another payee in this company.`);
          patch = { payees: payees.map((x) => (x.id === p.id ? { ...x, sqlCode: entered(code) } : x)) };
          summary = `SQL Account code ${code} entered for payee ${p.name}; waits for a second person's check`;
        } else {
          if (!p.sqlCode || p.sqlCode.checked) throw new BadRequest('No code is waiting for a check.');
          if (p.sqlCode.entered.byId === user.id) throw new AccessDenied('view', '(nobody checks a code they entered)');
          if (!this.reviewer(a)) throw new AccessDenied('view', '(the team leader, the deputy, the Finance Director or the CEO checks)');
          const comment = typeof input.comment === 'string' ? input.comment.trim() : '';
          if (comment.length < 3) throw new BadRequest('Say how you checked it (for example "matches the supplier list in SQL Account").');
          patch = {
            payees: payees.map((x) => (x.id === p.id ? { ...x, sqlCode: { ...p.sqlCode!, checked: this.sign(user, comment) } } : x)),
          };
          summary = `SQL Account code ${p.sqlCode.code} for payee ${p.name} checked: ${comment}`;
        }
      } else if (action === 'customerCode' || action === 'customerCodeCheck') {
        const name = typeof input.customer === 'string' ? input.customer.trim().slice(0, 160) : '';
        if (name.length < 2) throw new BadRequest('Which customer (as on the invoice case)?');
        const list = f.sqlCustomerCodes ?? [];
        const have = sqlCustomerCodeOf(f, name);
        if (action === 'customerCode') {
          const code = sqlCodeText(input.code);
          if (!code) throw new BadRequest('Type the SQL Account customer code (letters, digits, - / . only, up to 20 characters).');
          if (list.some((x) => x !== have && x.code === code))
            throw new BadRequest(`${code} is already the code of another customer in this company.`);
          const row = { customer: have?.customer ?? name, ...entered(code) };
          patch = { sqlCustomerCodes: have ? list.map((x) => (x === have ? row : x)) : [...list, row] };
          summary = `SQL Account customer code ${code} entered for ${row.customer}; waits for a second person's check`;
        } else {
          if (!have || have.checked) throw new BadRequest('No customer code is waiting for a check.');
          if (have.entered.byId === user.id) throw new AccessDenied('view', '(nobody checks a code they entered)');
          if (!this.reviewer(a)) throw new AccessDenied('view', '(the team leader, the deputy, the Finance Director or the CEO checks)');
          const comment = typeof input.comment === 'string' ? input.comment.trim() : '';
          if (comment.length < 3) throw new BadRequest('Say how you checked it.');
          patch = { sqlCustomerCodes: list.map((x) => (x === have ? { ...have, checked: this.sign(user, comment) } : x)) };
          summary = `SQL Account customer code ${have.code} for ${have.customer} checked: ${comment}`;
        }
      } else throw new BadRequest('Unknown action.');
      await tx.update('finStatus', f.id, patch);
      if (await this.installed(tx)) await this.refreshCompany(tx, { ...f, ...patch });
      await this.log(tx, user, f, `finance.sqlpost.${action}`, summary);
      return { ok: true };
    });
  }

  // ---------- The sender (L5) ----------

  /** "Send now" for the Finance Director or the CEO; the API timer calls run() when switched on. */
  async sendNow(user: User) {
    const a = await this.actor(user);
    if (!isLead(a)) throw new AccessDenied('view', '(the Finance Director or the CEO)');
    return this.run();
  }

  /**
   * Sends ready jobs one company at a time, oldest first. Off (nothing sent) unless SQL_POSTING_ENABLED is on and an
   * adapter is installed. A job is marked "sending" in its own transaction before the call, so a crash leaves it to be
   * looked up, never sent twice. A timeout after sending is looked up by our reference; never resent.
   */
  async run(): Promise<{ sent: number; posted: number; refused: number; retry: number; unknown: number; busy?: boolean; off?: string }> {
    const out = { sent: 0, posted: 0, refused: 0, retry: 0, unknown: 0 };
    if (this.opts.enabled && !this.opts.poster && this.opts.connector)
      return { ...out, off: 'Documents go through the office connector, which collects them every minute.' };
    if (!this.opts.enabled || !this.opts.poster)
      return {
        ...out,
        off: !this.opts.enabled ? 'SQL Account posting is switched off in Prima.' : 'No SQL Account posting adapter is installed.',
      };
    if (!(await this.installed())) return { ...out, off: 'The SQL Account posting link is not switched on yet. Ask IT.' };
    if (senderBusy) return { ...out, busy: true };
    senderBusy = true;
    try {
      const poster = this.opts.poster;
      const rows = (await this.store.list('finStatus'))
        .filter((f) => f.sqlPosting?.on)
        .sort((x, y) => x.companyId.localeCompare(y.companyId));
      for (const f0 of rows) {
        await this.store.transaction(async (tx) => {
          const f = await tx.get('finStatus', f0.id);
          if (f) await this.refreshCompany(tx, f);
        });
        const jobs = (await this.jobsOf(this.store, f0.companyId)).sort(
          (x, y) => x.createdAt.localeCompare(y.createdAt) || x.id.localeCompare(y.id),
        );
        for (const j of jobs) {
          if (j.status === 'sending' || j.status === 'outcome_unknown') {
            out.unknown += 1;
            await this.lookUp(j, poster);
            continue;
          }
          const due =
            j.status === 'ready' || (j.status === 'retryable_error' && (!j.nextTryAt || Date.parse(j.nextTryAt) <= Date.parse(this.now())));
          if (!due) continue;
          const claimed = await this.claim(j.id);
          if (!claimed) continue;
          out.sent += 1;
          const r = await this.sendOne(claimed, poster);
          out[r] += 1;
        }
      }
      return out;
    } finally {
      senderBusy = false;
    }
  }

  /** Re-checks the job just before sending and marks it "sending". Null when it must not be sent now. */
  private async claim(id: Id): Promise<SqlPostingJob | null> {
    return this.store.transaction(async (tx) => {
      await tx.lock?.('sqlPostings', id);
      const j = await tx.get('sqlPostings', id);
      if (!j || !(j.status === 'ready' || j.status === 'retryable_error')) return null;
      const f = await tx.get('finStatus', `fin-${j.companyId}`);
      if (!f) return null;
      const change = sqlSourceChange(f, j);
      if (change) {
        await tx.update('sqlPostings', j.id, {
          status: 'manual_review',
          reasons: [`${change} Finance to look (nothing was sent).`],
          attempts: [...j.attempts, this.attempt('changed', change)],
        });
        return null;
      }
      const payload = sqlRefreshCodes(j, this.fresh(f, j)) ?? j.payload;
      const reasons = sqlJobReasons(f, { ...j, payload }, this.ctx());
      if (reasons.length) {
        await tx.update('sqlPostings', j.id, { status: 'not_ready', reasons, payload });
        return null;
      }
      return tx.update('sqlPostings', j.id, { status: 'sending', reasons: [], payload });
    });
  }

  private attempt(outcome: SqlAttempt['outcome'], note: string): SqlAttempt {
    return { at: this.now(), outcome, note: note.slice(0, 300) };
  }

  private async sendOne(j: SqlPostingJob, poster: SqlAccountPoster): Promise<'posted' | 'refused' | 'retry' | 'unknown'> {
    const book = j.book!;
    let r: SqlPostResult;
    try {
      const got = await poster.post(book, j.docType, j.payload, j.payload.ourRef);
      r = { ok: true, docNo: got.docNo, docKey: got.docKey };
    } catch (e) {
      r =
        e instanceof SqlPostError
          ? { ok: false, kind: e.kind, message: e.message }
          : { ok: false, kind: 'timeout', message: 'No answer from SQL Account after sending' };
    }
    const out = await this.postResult(j, r);
    if (out.unknown) await this.lookUp(out.unknown, poster);
    return out.result;
  }

  /** What happened to a post, from the adapter here or from the office connector. An unconfirmed post is never sent again. */
  private async postResult(
    j: SqlPostingJob,
    r: SqlPostResult,
  ): Promise<{ result: 'posted' | 'refused' | 'retry' | 'unknown'; unknown?: SqlPostingJob }> {
    if (r.ok) {
      await this.markPosted(j, r.docNo, r.docKey, this.attempt('posted', `Posted as ${r.docNo}`));
      return { result: 'posted' };
    }
    const { kind, message: msg } = r;
    if (kind === 'rejected' || kind === 'closed_period') {
      await this.store.transaction(async (tx) => {
        await tx.update('sqlPostings', j.id, {
          status: 'rejected',
          reasons: [msg],
          attempts: [...j.attempts, this.attempt('rejected', msg)],
        });
        if (kind === 'closed_period')
          await this.raise(
            tx,
            j,
            'closed_period',
            `${SQL_DOC_LABEL[j.docType]} ${j.payload.ourRef} RM${j.payload.amount.toFixed(2)} dated ${j.payload.date}: ${msg}`,
            'fd',
          );
      });
      return { result: 'refused' };
    }
    if (kind === 'network') {
      const tries = j.tries + 1;
      const next = sqlNextTry(this.now(), tries);
      await this.store.update('sqlPostings', j.id, {
        status: next ? 'retryable_error' : 'manual_review',
        tries,
        nextTryAt: next,
        reasons: [
          next
            ? `Network error before SQL Account answered; trying again at ${next.slice(11, 16)} UTC.`
            : 'Network errors after every retry: Finance to look.',
        ],
        attempts: [...j.attempts, this.attempt('network', msg)],
      });
      return { result: 'retry' };
    }
    // Timeout after sending or "already there": never sent again; looked up first.
    const unknown = await this.store.update('sqlPostings', j.id, {
      status: 'outcome_unknown',
      reasons: ['SQL Account did not confirm; Prima looks it up by its reference before anything else (never sent again).'],
      attempts: [...j.attempts, this.attempt(kind === 'duplicate' ? 'duplicate' : 'timeout', msg)],
    });
    return { result: 'unknown', unknown };
  }

  private async lookUp(j: SqlPostingJob, poster: SqlAccountPoster) {
    if (!poster.findByRef) {
      await this.store.update('sqlPostings', j.id, {
        status: 'manual_review',
        reasons: [
          'SQL Account cannot be searched by our reference: Finance checks in SQL Account whether it went in, then records the document number.',
        ],
      });
      return;
    }
    try {
      const found = await poster.findByRef(j.book!, j.docType, j.payload.ourRef);
      await this.foundResult(j, { docs: Array.isArray(found) ? found : found ? [found] : [], count: null });
    } catch (e) {
      await this.foundResult(j, { error: e instanceof Error ? e.message : 'lookup failed' });
    }
  }

  /** The answer to a look-up by our reference. Not found after an unconfirmed send goes to Finance, never sent again. */
  /**
   * Fauzan, 29 Nov 2026: Prima marks a job posted from a look-up only when it finds exactly one document carrying this
   * job's reference in this job's book. None, or more than one, goes to Finance for review and is never sent again.
   * `count` is how many the connector says it found when it sent back only some of them.
   */
  private async foundResult(j: SqlPostingJob, r: { docs: SqlPostedDoc[]; count: number | null } | { error: string }) {
    if ('error' in r) {
      await this.store.update('sqlPostings', j.id, {
        status: 'outcome_unknown',
        attempts: [...j.attempts, this.attempt('lookup_failed', r.error)],
      });
      return;
    }
    const ref = j.payload.ourRef;
    const ours = r.docs.filter((d) => d.ourRef != null && d.ourRef.trim() === ref && (!j.book || !d.book || d.book === j.book));
    const total = Math.max(ours.length, r.count ?? 0);
    if (ours.length === 1 && total === 1) {
      const doc = ours[0];
      await this.markPosted(
        j,
        doc.docNo,
        doc.docKey,
        this.attempt('found', `Found in SQL Account as ${doc.docNo} (the only document with ${ref} in ${j.book ?? 'this book'})`),
      );
    } else if (total > 1)
      await this.store.update('sqlPostings', j.id, {
        status: 'manual_review',
        reasons: [
          `${total} documents in SQL Account carry our reference ${ref}${ours.length ? ` (${ours.map((d) => d.docNo).join(', ')})` : ''}: Finance checks which one is ours, reverses any extra in SQL Account and records the number. Nothing is sent again.`,
        ],
        attempts: [...j.attempts, this.attempt('not_found', `Found ${total} documents by reference`)],
      });
    else
      await this.store.update('sqlPostings', j.id, {
        status: 'manual_review',
        reasons: ['Not found in SQL Account by our reference after an unconfirmed send: Finance checks before anything is sent again.'],
        attempts: [...j.attempts, this.attempt('not_found', 'Not found by reference')],
      });
  }

  // ---------- The office connector (Fauzan, 29 Nov 2026) ----------

  /**
   * The connector asks for work. Ready jobs are claimed exactly as the sender here claims them (re-checked, marked
   * "sending"), oldest first, one company at a time. A job handed out and not answered within the wait is never handed
   * out to post again: it comes back as a look-up by our reference. Posted documents from before today come back to be
   * read for the daily check. Off unless SQL_POSTING_ENABLED is on and the connector keys are set. `companyIds` are
   * the companies the CEO gave the connector's sign-in a line for (the API always passes them).
   */
  async connectorNext(max = 5, companyIds?: Id[]): Promise<{ tasks: SqlConnectorTask[]; off?: string }> {
    if (!this.opts.enabled || !this.opts.connector)
      return {
        tasks: [],
        off: !this.opts.enabled ? 'SQL Account posting is switched off in Prima.' : 'The office connector is not set up on the API.',
      };
    if (!(await this.installed())) return { tasks: [], off: 'The SQL Account posting link is not switched on yet. Ask IT.' };
    const cap = Math.min(Math.max(Math.floor(max) || 1, 1), 20);
    const waitMs = RULES.financeSqlPosting.value.connectorAnswerMinutes * 60_000;
    const now = Date.parse(this.now());
    const today = this.today();
    const tasks: SqlConnectorTask[] = [];
    const rows = (await this.store.list('finStatus'))
      .filter((f) => f.sqlPosting?.on && (!companyIds || companyIds.includes(f.companyId)))
      .sort((x, y) => x.companyId.localeCompare(y.companyId));
    for (const f0 of rows) {
      if (tasks.length >= cap) break;
      await this.store.transaction(async (tx) => {
        const f = await tx.get('finStatus', f0.id);
        if (f) await this.refreshCompany(tx, f);
      });
      const jobs = (await this.jobsOf(this.store, f0.companyId)).sort(
        (x, y) => x.createdAt.localeCompare(y.createdAt) || x.id.localeCompare(y.id),
      );
      for (const j of jobs) {
        if (tasks.length >= cap) break;
        const handed = j.handedAt ? Date.parse(j.handedAt) : 0;
        if ((j.status === 'sending' && now - handed >= waitMs) || (j.status === 'outcome_unknown' && now - handed >= waitMs)) {
          await this.store.update('sqlPostings', j.id, { handedAt: this.now() });
          tasks.push({ kind: 'find', jobId: j.id, book: j.book!, docType: j.docType, ourRef: j.payload.ourRef });
          continue;
        }
        if (
          j.status === 'posted' &&
          j.postedAt &&
          dateOf(j.postedAt) < today &&
          j.sqlDocNo &&
          (!j.handedAt || dateOf(j.handedAt) < today)
        ) {
          await this.store.update('sqlPostings', j.id, { handedAt: this.now() });
          tasks.push({ kind: 'fetch', jobId: j.id, book: j.book!, docType: j.docType, docNo: j.sqlDocNo });
          continue;
        }
        const due = j.status === 'ready' || (j.status === 'retryable_error' && (!j.nextTryAt || Date.parse(j.nextTryAt) <= now));
        if (!due) continue;
        const claimed = await this.claim(j.id);
        if (!claimed) continue;
        await this.store.update('sqlPostings', claimed.id, {
          handedAt: this.now(),
          reasons: ['Handed to the office connector; waiting for its answer.'],
        });
        tasks.push({
          kind: 'post',
          jobId: claimed.id,
          book: claimed.book!,
          docType: claimed.docType,
          payload: claimed.payload,
          ourRef: claimed.payload.ourRef,
        });
      }
    }
    return { tasks };
  }

  /** The connector's answer to one task. An answer to a job not in the state it was handed out in is refused. */
  async connectorReport(input: Record<string, unknown>, companyIds?: Id[]) {
    if (!this.opts.enabled || !this.opts.connector) throw new BadRequest('The office connector is not switched on.');
    if (!(await this.installed())) this.notInstalled();
    const id = typeof input.jobId === 'string' ? input.jobId.slice(0, 200) : '';
    const j = id ? await this.store.get('sqlPostings', id) : undefined;
    if (!j || (companyIds && !companyIds.includes(j.companyId))) throw new NotFound('Posting job');
    const txt = (v: unknown, max: number) =>
      String(v ?? '')
        .trim()
        .slice(0, max);
    switch (input.kind) {
      case 'post': {
        if (j.status !== 'sending') throw new BadRequest('This job is not waiting for a post answer.');
        const ok = input.ok === true;
        const kinds = ['rejected', 'closed_period', 'network', 'timeout', 'duplicate'] as const;
        const k = kinds.find((x) => x === input.error) ?? 'timeout';
        const docNo = txt(input.docNo, 40);
        if (ok && !docNo) throw new BadRequest('A posted document needs its SQL Account number.');
        const r: SqlPostResult = ok
          ? { ok: true, docNo, docKey: txt(input.docKey, 80) || docNo }
          : { ok: false, kind: k, message: txt(input.message, 300) || 'No reason given by the connector' };
        return { result: (await this.postResult(j, r)).result };
      }
      case 'find': {
        if (j.status !== 'sending' && j.status !== 'outcome_unknown') throw new BadRequest('This job is not waiting for a look-up.');
        if (input.error) await this.foundResult(j, { error: txt(input.error, 300) });
        else {
          // The connector sends every match (`docs`, with `count`); an older connector sends one `doc`.
          const raw = Array.isArray(input.docs) ? input.docs.slice(0, 10) : input.doc ? [input.doc] : [];
          const docs = raw.map((d) => this.docOf(d, j)).filter((d): d is SqlPostedDoc => !!d);
          const count = Number.isInteger(input.count) ? Math.max(0, Number(input.count)) : null;
          await this.foundResult(j, { docs, count });
        }
        return { status: (await this.store.get('sqlPostings', j.id))!.status };
      }
      case 'fetch': {
        if (j.status !== 'posted') throw new BadRequest('This job is not waiting to be read back.');
        if (input.error) return { status: j.status };
        const doc = this.docOf(input.doc, j);
        const diffs = sqlCompare(j, doc);
        await this.store.transaction(async (tx) => {
          await tx.update('sqlPostings', j.id, {
            status: diffs.length ? 'check_failed' : 'checked_ok',
            lastCheckedAt: this.now(),
            checkResult: { ok: !diffs.length, at: this.now(), diffs },
          });
          if (diffs.length) await this.raise(tx, j, 'differs', `${j.sqlDocNo} (${j.payload.ourRef}): ${diffs.join('; ')}.`, 'finance');
        });
        return { status: diffs.length ? 'check_failed' : 'checked_ok' };
      }
      default:
        throw new BadRequest('Answer a post, find or fetch task.');
    }
  }

  /** A document as the connector read it from SQL Account; null when it says nothing was there. */
  private docOf(v: unknown, j: SqlPostingJob): SqlPostedDoc | null {
    if (!v || typeof v !== 'object') return null;
    const d = v as Record<string, unknown>;
    const docNo = String(d.docNo ?? '')
      .trim()
      .slice(0, 40);
    if (!docNo) return null;
    const amount = Number(d.amount);
    return {
      docNo,
      docKey: String(d.docKey ?? docNo).slice(0, 80),
      book: String(d.book ?? j.book ?? '').slice(0, 80),
      docType: j.docType,
      date: /^\d{4}-\d{2}-\d{2}$/.test(String(d.date)) ? String(d.date) : '',
      amount: Number.isFinite(amount) ? amount : NaN,
      codes: Array.isArray(d.codes) ? d.codes.map((c) => String(c).slice(0, 40)).slice(0, 10) : [],
      ourRef: d.ourRef == null ? null : String(d.ourRef).slice(0, 60),
    };
  }

  /** Posted: keep the SQL document number and show it on the Prima record. A payment that pays a bill needs a knock-off by hand. */
  private async markPosted(j: SqlPostingJob, docNo: string, docKey: string, attempt: SqlAttempt) {
    await this.store.transaction(async (tx) => {
      await tx.update('sqlPostings', j.id, {
        status: 'posted',
        reasons: [],
        sqlDocNo: docNo.slice(0, 40),
        sqlDocKey: docKey.slice(0, 80),
        postedAt: this.now(),
        attempts: [...j.attempts, attempt],
      });
      const f = await tx.get('finStatus', `fin-${j.companyId}`);
      if (f && j.sourceKind === 'payment') {
        await tx.update('finStatus', f.id, {
          payments: (f.payments ?? []).map((p) => (p.id === j.sourceId ? { ...p, sqlPost: { docNo, on: this.today() } } : p)),
        });
      }
      if (j.payload.docType === 'GL_PV' && j.payload.paysSqlDoc)
        await this.raise(
          tx,
          { ...j, sqlDocNo: docNo },
          'knock_off',
          `${docNo} pays ${j.payload.paysSqlDoc} (${j.payload.payee} RM${j.payload.amount.toFixed(2)}): knock off the bill against this voucher in SQL Account by hand. If ${j.payload.paysSqlDoc} is a voucher already typed by hand, reverse one of them.`,
          'finance',
        );
    });
  }

  private async raise(
    tx: Store,
    j: Pick<SqlPostingJob, 'id' | 'companyId' | 'sourceId' | 'sqlDocNo'> | null,
    kind: SqlExceptionKind,
    text: string,
    actBy: 'finance' | 'fd',
    opts: { companyId?: Id; key?: string; origin?: 'prima' | 'pasted_export'; sourceId?: string } = {},
  ) {
    const companyId = j?.companyId ?? opts.companyId!;
    const key = `${companyId}|${kind}|${opts.key ?? j?.id ?? ''}`;
    if ((await tx.list('sqlPostingExceptions', { companyId: [companyId] })).some((e) => e.key === key)) return false;
    const e: SqlPostingException = {
      id: `sqlx-${companyId}-${kind}-${(opts.key ?? j?.id ?? '').replace(/[^A-Za-z0-9.-]/g, '')}`.slice(0, 160),
      companyId,
      kind,
      key,
      jobId: j?.id ?? null,
      sourceId: j?.sourceId ?? opts.sourceId ?? null,
      sqlDocNo: j?.sqlDocNo ?? null,
      text: text.slice(0, 600),
      actBy,
      origin: opts.origin ?? 'prima',
      status: 'open',
      explained: null,
      checked: null,
      createdAt: this.now(),
    };
    await tx.insert('sqlPostingExceptions', e);
    return true;
  }

  // ---------- The daily check (L6) ----------

  /** "Check now" for Finance reviewers, the FD and the CEO; the API runs it at 06:00 when switched on. */
  async checkNow(user: User) {
    const a = await this.actor(user);
    if (!this.reviewer(a)) throw new AccessDenied('view', '(the team leader, the deputy, the Finance Director or the CEO)');
    const ids = (await this.rows(user, a)).map((f) => f.companyId);
    return this.check(ids);
  }

  async check(companyIds?: Id[]) {
    if (!(await this.installed())) return { checked: 0, failed: 0, raised: 0, off: 'not installed' };
    const today = this.today();
    const poster = this.opts.enabled ? this.opts.poster : null;
    const rule = RULES.financeSqlPosting.value;
    let checked = 0;
    let failed = 0;
    let raised = 0;
    const rows = (await this.store.list('finStatus')).filter((f) => f.sqlPosting?.on && (!companyIds || companyIds.includes(f.companyId)));
    for (const f of rows) {
      const jobs = await this.jobsOf(this.store, f.companyId);
      // 1. Read back what was posted before today.
      const read = new Map<Id, SqlPostedDoc | null>();
      if (poster)
        for (const j of jobs.filter((x) => x.status === 'posted' && x.postedAt && dateOf(x.postedAt) < today && x.sqlDocNo)) {
          let doc: SqlPostedDoc | null;
          try {
            doc = await poster.fetch(j.book!, j.docType, j.sqlDocNo!);
          } catch {
            continue;
          }
          read.set(j.id, doc);
          const diffs = sqlCompare(j, doc);
          checked += 1;
          await this.store.transaction(async (tx) => {
            await tx.update('sqlPostings', j.id, {
              status: diffs.length ? 'check_failed' : 'checked_ok',
              lastCheckedAt: this.now(),
              checkResult: { ok: !diffs.length, at: this.now(), diffs },
            });
            if (diffs.length) {
              failed += 1;
              if (await this.raise(tx, j, 'differs', `${j.sqlDocNo} (${j.payload.ourRef}): ${diffs.join('; ')}.`, 'finance')) raised += 1;
            }
          });
        }
      await this.store.transaction(async (tx) => {
        const now = await this.jobsOf(tx, f.companyId);
        // 2. Not posted after 1 working day.
        for (const j of now.filter((x) => SQL_OPEN.includes(x.status) && today > sqlWorkingDaysAfter(x.createdAt, rule.stuckWorkingDays)))
          if (
            await this.raise(
              tx,
              j,
              'stuck',
              `${SQL_DOC_LABEL[j.docType]} ${j.payload.ourRef} RM${j.payload.amount.toFixed(2)}: ${SQL_STATUS_LABEL[j.status]}. ${j.reasons.join(' ')}`,
              j.reasons.some((r) => /closed/.test(r)) ? 'fd' : 'finance',
            )
          )
            raised += 1;
        // 3. Finished records with no job (the outbox is broken: urgent).
        const since = now.reduce<string | null>((m, j) => (!m || j.createdAt < m ? j.createdAt : m), null);
        if (since)
          for (const m of sqlMissingJobs(f, now, dateOf(since)))
            if (await this.raise(tx, null, 'no_job', m.text, 'finance', { companyId: f.companyId, key: m.source, sourceId: m.source }))
              raised += 1;
        // 4. Changed or cancelled in Prima after posting.
        for (const j of now.filter((x) => SQL_IN_BOOK.includes(x.status))) {
          const change = sqlSourceChange(f, j);
          if (
            change &&
            (await this.raise(
              tx,
              j,
              'reverse',
              `${j.sqlDocNo}: ${change} Reverse or correct it in SQL Account and record the reversing document number.`,
              'finance',
            ))
          )
            raised += 1;
        }
        // 6. Yesterday's totals per document type.
        const day = addDays(today, -1);
        for (const t of sqlDayTotals(now, read, day))
          if (
            read.size &&
            Math.abs(t.diff) >= 0.005 &&
            (await this.raise(
              tx,
              null,
              'totals',
              `${day} ${SQL_DOC_LABEL[t.docType]}: Prima posted RM${t.prima.toFixed(2)}, SQL Account shows RM${t.sql.toFixed(2)}.`,
              'finance',
              { companyId: f.companyId, key: `${t.docType}-${day}` },
            ))
          )
            raised += 1;
      });
      // 5. Look-alikes typed by hand, when the API can list by date.
      if (poster?.list && f.sqlDiscovery) {
        const day = addDays(today, -1);
        for (const t of SQL_DOC_BUILT) {
          let docs: SqlPostedDoc[] = [];
          try {
            docs = await poster.list(sqlConfirmedBook(f) ?? '', t, day, day);
          } catch {
            continue;
          }
          const hits = sqlLookalikes(
            jobs.filter((j) => j.docType === t),
            docs.map((d) => ({ docNo: d.docNo, date: d.date, amount: d.amount, ref: d.ourRef ?? '' })),
          );
          await this.store.transaction(async (tx) => {
            for (const h of hits)
              if (
                await this.raise(
                  tx,
                  null,
                  'not_from_prima',
                  `${h.docNo} on ${h.date} RM${h.amount.toFixed(2)} was not posted by Prima but matches a Prima posting: typed by hand as well?`,
                  'finance',
                  { companyId: f.companyId, key: h.docNo },
                )
              )
                raised += 1;
          });
        }
      }
    }
    return { checked, failed, raised };
  }

  /**
   * The upload file (Fauzan, 1 Dec 2026: "Sql we use upload document first in test"): the waiting documents of one type
   * as a file for SQL Account's own import into the test book. Changes nothing; after the import Finance pastes SQL
   * Account's listing, and each line carrying a job's reference marks that job posted with its document number.
   */
  async uploadFile(user: User, companyId: Id, docType: unknown) {
    const a = await this.actor(user);
    if (docType !== 'GL_PV' && docType !== 'AR_PM') throw new BadRequest('Pick payment vouchers or customer payments.');
    return this.store.transaction(async (tx) => {
      if (!(await this.installed(tx))) this.notInstalled();
      const f = await this.desk.row(tx, user, a, typeof companyId === 'string' ? companyId.slice(0, 120) : '');
      const payloads: SqlPayload[] = [];
      const skipped: { ourRef: string; amount: number; reasons: string[] }[] = [];
      for (const j of await this.jobsOf(tx, f.companyId)) {
        if (j.docType !== docType || (j.status !== 'not_ready' && j.status !== 'ready')) continue;
        const change = sqlSourceChange(f, j);
        const payload = sqlRefreshCodes(j, this.fresh(f, j)) ?? j.payload;
        const reasons = change ? [change] : sqlUploadReasons(f, { ...j, payload });
        if (reasons.length) skipped.push({ ourRef: j.payload.ourRef, amount: j.payload.amount, reasons });
        else payloads.push(payload);
      }
      payloads.sort((x, y) => x.date.localeCompare(y.date) || x.ourRef.localeCompare(y.ourRef));
      const book = sqlConfirmedBook(f) ?? 'book';
      const fileName = `prima-${docType === 'GL_PV' ? 'payment-vouchers' : 'customer-payments'}-${book.replace(/[^A-Za-z0-9-]/g, '')}-${this.today()}.csv`;
      await this.log(
        tx,
        user,
        f,
        'finance.sqlpost.file',
        `Upload file for SQL Account: ${payloads.length} ${SQL_DOC_LABEL[docType].toLowerCase()} (RM${payloads.reduce((n, p) => n + p.amount, 0).toFixed(2)}); ${skipped.length} left out`,
      );
      return {
        fileName,
        csv: sqlUploadCsv(docType, payloads),
        included: payloads.length,
        total: Math.round(payloads.reduce((n, p) => n + p.amount, 0) * 100) / 100,
        skipped,
      };
    });
  }

  /** Finance pastes SQL Account's daily document listing when the API cannot list (labelled "from a pasted export"). */
  async pasteListing(user: User, companyId: Id, csv: unknown) {
    const a = await this.actor(user);
    if (typeof csv !== 'string' || csv.length > 500_000)
      throw new BadRequest('Paste the SQL Account listing as CSV: document number, date (YYYY-MM-DD), amount, reference.');
    const rows = sqlParseListing(csv);
    if (!rows.length) throw new BadRequest('No lines could be read. Each line: document number, date (YYYY-MM-DD), amount, reference.');
    return this.store.transaction(async (tx) => {
      if (!(await this.installed(tx))) this.notInstalled();
      const f = await this.desk.row(tx, user, a, companyId);
      let jobs = await this.jobsOf(tx, f.companyId);
      let raised = 0;
      // Uploaded by file: a line carrying a waiting job's reference marks it posted, once and only on an exact match.
      let uploaded = 0;
      for (const j of jobs) {
        if (j.status !== 'not_ready' && j.status !== 'ready') continue;
        const hits = rows.filter((r) => r.ref === j.payload.ourRef);
        if (!hits.length) continue;
        await tx.lock?.('sqlPostings', j.id);
        const cur = (await tx.get('sqlPostings', j.id))!;
        if (cur.status !== 'not_ready' && cur.status !== 'ready') continue;
        const docs = [...new Set(hits.map((h) => h.docNo))];
        if (docs.length > 1) {
          if (
            await this.raise(
              tx,
              cur,
              'differs',
              `${cur.payload.ourRef} is in SQL Account ${docs.length} times (${docs.join(', ')}): imported twice? Reverse the extra one, then paste the listing again.`,
              'finance',
              { origin: 'pasted_export', key: `${cur.id}-twice` },
            )
          )
            raised += 1;
          continue;
        }
        const h = hits[0];
        if (h.date !== cur.payload.date || Math.abs(h.amount - cur.payload.amount) >= 0.005) {
          if (
            await this.raise(
              tx,
              { ...cur, sqlDocNo: h.docNo },
              'differs',
              `${h.docNo} carries ${cur.payload.ourRef} but shows ${h.date} RM${h.amount.toFixed(2)}; Prima has ${cur.payload.date} RM${cur.payload.amount.toFixed(2)}. Correct it in SQL Account, then paste again.`,
              'finance',
              { origin: 'pasted_export', key: `${cur.id}-${h.docNo}` },
            )
          )
            raised += 1;
          continue;
        }
        await tx.update('sqlPostings', cur.id, {
          status: 'posted',
          reasons: [],
          sqlDocNo: h.docNo,
          sqlDocKey: null,
          postedAt: this.now(),
          attempts: [
            ...cur.attempts,
            {
              at: this.now(),
              outcome: 'posted',
              note: `Uploaded by file; ${h.docNo} found in the pasted SQL Account listing by ${user.name}.`,
            },
          ],
        });
        const fNow = cur.sourceKind === 'payment' ? await tx.get('finStatus', f.id) : null;
        if (fNow)
          await tx.update('finStatus', f.id, {
            payments: (fNow.payments ?? []).map((p) =>
              p.id === cur.sourceId ? { ...p, sqlPost: { docNo: h.docNo, on: this.today() } } : p,
            ),
          });
        if (cur.payload.docType === 'GL_PV' && cur.payload.paysSqlDoc)
          await this.raise(
            tx,
            { ...cur, sqlDocNo: h.docNo },
            'knock_off',
            `${h.docNo} pays ${cur.payload.paysSqlDoc} (${cur.payload.payee} RM${cur.payload.amount.toFixed(2)}): knock off the bill against this voucher in SQL Account by hand.`,
            'finance',
          );
        uploaded += 1;
      }
      if (uploaded) jobs = await this.jobsOf(tx, f.companyId);
      for (const h of sqlLookalikes(jobs, rows))
        if (
          await this.raise(
            tx,
            null,
            'not_from_prima',
            `${h.docNo} on ${h.date} RM${h.amount.toFixed(2)} was not posted by Prima but matches a Prima posting: typed by hand as well?`,
            'finance',
            { companyId: f.companyId, key: h.docNo, origin: 'pasted_export' },
          )
        )
          raised += 1;
      await this.log(
        tx,
        user,
        f,
        'finance.sqlpost.paste',
        `SQL Account listing pasted (${rows.length} line(s)); ${uploaded} uploaded document(s) matched; ${raised} listed to look at`,
      );
      return { lines: rows.length, uploaded, raised };
    });
  }

  /** Explain or fix (Finance, with a comment), then checked by someone else. */
  async exceptionAction(user: User, id: Id, action: string, input: Record<string, unknown>) {
    const a = await this.actor(user);
    return this.store.transaction(async (tx) => {
      if (!(await this.installed(tx))) this.notInstalled();
      const e0 = await tx.get('sqlPostingExceptions', typeof id === 'string' ? id.slice(0, 200) : '');
      if (!e0) throw new NotFound('Exception');
      const f = await this.desk.row(tx, user, a, e0.companyId);
      await tx.lock?.('sqlPostingExceptions', e0.id);
      const e = (await tx.get('sqlPostingExceptions', e0.id))!;
      const comment = typeof input.comment === 'string' ? input.comment.trim().slice(0, 600) : '';
      let next: SqlPostingException;
      if (action === 'explain') {
        if (e.status !== 'open') throw new BadRequest('This exception is already explained.');
        if (e.actBy === 'fd' && !isLead(a)) throw new AccessDenied('view', '(the Finance Director decides a closed SQL Account period)');
        if (comment.length < 10) throw new BadRequest('Say what you found or fixed (at least 10 characters).');
        const reversing = typeof input.reversingDocNo === 'string' ? input.reversingDocNo.trim().slice(0, 40) : '';
        if (e.kind === 'reverse' && !reversing)
          throw new BadRequest('Record the SQL Account document number that reverses or corrects it.');
        next = { ...e, status: 'explained', explained: { ...this.sign(user, comment), reversingDocNo: reversing || null } };
      } else if (action === 'check') {
        if (e.status !== 'explained') throw new BadRequest('Only an explained exception is checked.');
        if (e.explained?.byId === user.id) throw new AccessDenied('view', '(nobody checks an exception they explained)');
        if (!this.reviewer(a)) throw new AccessDenied('view', '(the team leader, the deputy, the Finance Director or the CEO checks)');
        if (comment.length < 3) throw new BadRequest('Say how you checked it.');
        next = { ...e, status: 'checked', checked: this.sign(user, comment) };
      } else throw new BadRequest('Unknown action.');
      const saved = await tx.update('sqlPostingExceptions', e.id, next);
      await this.log(
        tx,
        user,
        f,
        `finance.sqlpost.exception.${action}`,
        `${SQL_EXCEPTION_LABEL[e.kind]}: ${e.text} ${action === 'explain' ? 'explained' : 'checked'}: ${comment}`,
      );
      return saved;
    });
  }

  // ---------- Home items ----------

  async home(user: User): Promise<HomeItem[]> {
    const a = await this.desk.actorOrNull(user);
    if (!a || a.kind === 'viewer' || !(await this.installed())) return [];
    const today = this.today();
    let codes = 0;
    let overdue = 0;
    for (const f of await this.rows(user, a)) {
      const jobs = await this.jobsOf(this.store, f.companyId);
      codes += jobs.filter(
        (j) =>
          j.status === 'not_ready' &&
          sqlWaitsForCodes(sqlJobReasons(f, { ...j, payload: sqlRefreshCodes(j, this.fresh(f, j)) ?? j.payload }, this.ctx())),
      ).length;
      overdue += (await this.exceptionsOf(this.store, f.companyId)).filter((e) => sqlExceptionOverdue(e, today)).length;
    }
    const go = { view: 'finance' as const, tab: 'checks' as const };
    const out: HomeItem[] = [];
    if (codes)
      out.push({
        tone: 'info',
        tag: 'Finance',
        title: `${codes} document(s) waiting for SQL Account codes`,
        detail: 'Enter the supplier or customer code; a second person checks it',
        go,
      });
    if (overdue && isLead(a))
      out.push({
        tone: 'warn',
        tag: 'Finance',
        title: `${overdue} SQL Account link exception(s) not checked after 3 working days`,
        detail: 'They hold the month-end close',
        go,
      });
    return out;
  }
}
