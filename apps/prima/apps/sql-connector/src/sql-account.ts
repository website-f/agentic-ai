// Talks to SQL Account's API Service on this office PC (or this office's network). Prima's payment voucher and customer
// payment become SQL Account documents here.
//
// TO CHECK against SQL support's sandbox before the first real post (the field reference is on wiki.sql.com.my, which
// could not be read when this was written, 29 Nov 2026):
//   - the path of each document (defaults below, each can be set in connector.json);
//   - the JSON field names in toSql() (written in the style the FAQ shows: lower case, detail rows in "sdsdocdetail");
//   - the field that holds Prima's reference (default "docref1"), used to find a document after an unconfirmed post;
//   - the signing region and service name (copy them from SQL Account's "Test Connection" > copy as cURL).
import { signV4 } from './sigv4';

export type DocType = 'GL_PV' | 'AR_PM';

export interface PvPayload {
  docType: 'GL_PV';
  date: string;
  payee: string;
  payeeCode: string | null;
  bankCode: string | null;
  amount: number;
  description: string;
  bankRef: string;
  ourRef: string;
}
export interface ArPayload {
  docType: 'AR_PM';
  date: string;
  customer: string;
  customerCode: string | null;
  bankCode: string | null;
  amount: number;
  invoiceNo: string;
  ref: string;
  ourRef: string;
}
export type Payload = PvPayload | ArPayload;

/** One company book's API: its address on the office network and its own key pair. */
export interface BookConfig {
  /** e.g. https://localhost or https://192.168.1.20 (the PC running the SQL API Service). */
  url: string;
  accessKey: string;
  secretKey: string;
  region: string;
  service: string;
  paths?: Partial<Record<DocType, string>>;
  refField?: string;
  /** Seconds to wait for SQL Account's answer before it counts as "sent, not confirmed". */
  timeoutSeconds?: number;
}

export const DEFAULT_PATHS: Record<DocType, string> = { GL_PV: '/paymentvoucher', AR_PM: '/customerpayment' };

/** What happened, in the words Prima's report route takes. */
export type PostOutcome =
  | { ok: true; docNo: string; docKey: string }
  | { ok: false; error: 'rejected' | 'closed_period' | 'network' | 'timeout' | 'duplicate'; message: string };

export interface ReadDoc {
  docNo: string;
  docKey: string;
  date: string;
  amount: number;
  codes: string[];
  ourRef: string | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Prima's payload as an SQL Account document (TO CHECK: field names, see the top of this file). */
export function toSql(p: Payload, refField = 'docref1'): Record<string, unknown> {
  if (p.docType === 'GL_PV')
    return {
      docdate: p.date,
      paymentmethod: p.bankCode,
      description: p.description.slice(0, 200),
      chequenumber: p.bankRef.slice(0, 20),
      docamt: r2(p.amount),
      [refField]: p.ourRef,
      sdsdocdetail: [{ dtlkey: -1, seq: 1, code: p.payeeCode, description: `${p.payee}`.slice(0, 200), amount: r2(p.amount) }],
    };
  return {
    code: p.customerCode,
    docdate: p.date,
    paymentmethod: p.bankCode,
    description: `Receipt ${p.ref}`.slice(0, 200),
    docamt: r2(p.amount),
    [refField]: p.ourRef,
    sdsknockoff: [{ doctype: 'IV', docno: p.invoiceNo, koamt: r2(p.amount) }],
  };
}

/** Every document in an answer, whatever the list or record shape (TO CHECK the exact shape). */
export function readDocs(body: unknown, refField = 'docref1'): ReadDoc[] {
  let d: unknown = body;
  if (d && typeof d === 'object' && !Array.isArray(d)) {
    const o = d as Record<string, unknown>;
    d = o.data ?? o.Data ?? o.result ?? d;
  }
  const list = Array.isArray(d) ? d : [d];
  return list.map((x) => readOne(x, refField)).filter((x): x is ReadDoc => !!x);
}

/** A document read back from SQL Account: the first in the answer (used for the answer to a post). */
export function readDoc(body: unknown, refField = 'docref1'): ReadDoc | null {
  return readDocs(body, refField)[0] ?? null;
}

function readOne(d: unknown, refField: string): ReadDoc | null {
  if (!d || typeof d !== 'object') return null;
  const lower: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(d as Record<string, unknown>)) lower[k.toLowerCase()] = v;
  const docNo = String(lower.docno ?? '').trim();
  if (!docNo) return null;
  const detail = (Array.isArray(lower.sdsdocdetail) ? lower.sdsdocdetail : []) as Record<string, unknown>[];
  const codes = [lower.code, lower.paymentmethod, ...detail.map((x) => x.code ?? x.CODE)]
    .filter((x) => x != null && x !== '')
    .map((x) => String(x));
  return {
    docNo,
    docKey: String(lower.dockey ?? docNo),
    date: String(lower.docdate ?? '').slice(0, 10),
    amount: Number(lower.docamt ?? lower.amount ?? NaN),
    codes,
    ourRef: lower[refField.toLowerCase()] == null ? null : String(lower[refField.toLowerCase()]),
  };
}

type Fetch = typeof fetch;

export class SqlAccountApi {
  constructor(
    private book: BookConfig,
    private send: Fetch = fetch,
  ) {}
  private path(t: DocType) {
    return this.book.paths?.[t] ?? DEFAULT_PATHS[t];
  }
  private async call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; json: unknown; text: string }> {
    const url = `${this.book.url.replace(/\/+$/, '')}${path}`;
    const text = body === undefined ? '' : JSON.stringify(body);
    const headers = signV4({
      method,
      url,
      body: text,
      headers: { 'content-type': 'application/json' },
      accessKey: this.book.accessKey,
      secretKey: this.book.secretKey,
      region: this.book.region,
      service: this.book.service,
    });
    const res = await this.send(url, {
      method,
      headers,
      body: body === undefined ? undefined : text,
      signal: AbortSignal.timeout((this.book.timeoutSeconds ?? 60) * 1000),
    });
    const raw = await res.text();
    let json: unknown = null;
    try {
      json = raw ? JSON.parse(raw) : null;
    } catch {
      json = null;
    }
    return { status: res.status, json, text: raw.slice(0, 300) };
  }

  /** Post one document. A failure before SQL Account answered is "network"; after the request left, "timeout". */
  async post(p: Payload): Promise<PostOutcome> {
    let r: { status: number; json: unknown; text: string };
    try {
      r = await this.call('POST', `${this.path(p.docType)}`, toSql(p, this.book.refField));
    } catch (e) {
      return notSent(e)
        ? { ok: false, error: 'network', message: why(e) }
        : { ok: false, error: 'timeout', message: `No answer from SQL Account: ${why(e)}` };
    }
    if (r.status >= 200 && r.status < 300) {
      const doc = readDoc(r.json, this.book.refField);
      if (doc) return { ok: true, docNo: doc.docNo, docKey: doc.docKey };
      return { ok: false, error: 'timeout', message: 'SQL Account answered without a document number' };
    }
    const msg = messageOf(r.json) || r.text || `HTTP ${r.status}`;
    if (r.status === 401 || r.status === 403)
      return { ok: false, error: 'network', message: `SQL Account refused the key (HTTP ${r.status}): IT to check the API user` };
    if (r.status === 408 || r.status === 429 || r.status >= 500)
      return { ok: false, error: r.status >= 500 ? 'timeout' : 'network', message: msg };
    if (/exist|duplicate/i.test(msg)) return { ok: false, error: 'duplicate', message: msg };
    if (/period|closed|lock/i.test(msg)) return { ok: false, error: 'closed_period', message: msg };
    return { ok: false, error: 'rejected', message: msg };
  }

  /**
   * Every document in this book whose reference field is exactly Prima's reference (empty when none). Documents the
   * answer holds with any other reference are dropped here, so a filter SQL Account ignores can never pass off another
   * document as ours. Prima marks the job posted only when exactly one comes back. Throws when SQL Account cannot be
   * asked.
   */
  async findByRef(t: DocType, ourRef: string): Promise<ReadDoc[]> {
    const f = this.book.refField ?? 'docref1';
    const r = await this.call('GET', `${this.path(t)}/?${encodeURIComponent(f)}=${encodeURIComponent(ourRef)}`);
    if (r.status === 404) return [];
    if (r.status < 200 || r.status >= 300) throw new Error(`SQL Account look-up failed (HTTP ${r.status})`);
    return readDocs(r.json, f).filter((d) => d.ourRef != null && d.ourRef.trim() === ourRef);
  }

  /** Read one document by its number (the FAQ's "/<object>/*?docno=" form); only a document with that exact number. */
  async fetchDoc(t: DocType, docNo: string): Promise<ReadDoc | null> {
    const r = await this.call('GET', `${this.path(t)}/*?docno=${encodeURIComponent(docNo)}`);
    if (r.status === 404) return null;
    if (r.status < 200 || r.status >= 300) throw new Error(`SQL Account read failed (HTTP ${r.status})`);
    const same = readDocs(r.json, this.book.refField).filter((d) => d.docNo === docNo);
    return same.length === 1 ? same[0] : null;
  }
}

function why(e: unknown): string {
  const c = (e as { cause?: { code?: string; message?: string } })?.cause;
  return String(c?.code ?? c?.message ?? (e instanceof Error ? e.message : 'failed')).slice(0, 200);
}
/** The request never reached SQL Account (refused, no route, name not found): safe to try again. */
function notSent(e: unknown): boolean {
  return /ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ENETUNREACH|EAI_AGAIN|CERT|certificate/i.test(why(e));
}
function messageOf(j: unknown): string {
  if (!j || typeof j !== 'object') return '';
  const o = j as Record<string, unknown>;
  return String(o.message ?? o.Message ?? o.error ?? o.Error ?? '').slice(0, 300);
}
