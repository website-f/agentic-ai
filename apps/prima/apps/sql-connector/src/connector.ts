// The Prima connector for SQL Account (Fauzan, 29 Nov 2026: "Can we tunnel to on premise server that host the sql?").
// It runs on the office PC (or a PC on the same office network) that runs SQL Account's API Service. Every minute it
// asks Prima for work over HTTPS, does it against SQL Account on the office network, and tells Prima what happened.
// Prima never calls the office: the office router opens no port and SQL Account needs no public address.
import { createHmac } from 'node:crypto';
import { SqlAccountApi, type BookConfig, type DocType, type Payload } from './sql-account';

export type Task =
  | { kind: 'post'; jobId: string; book: string; docType: DocType; payload: Payload; ourRef: string }
  | { kind: 'find'; jobId: string; book: string; docType: DocType; ourRef: string }
  | { kind: 'fetch'; jobId: string; book: string; docType: DocType; docNo: string };

export interface ConnectorConfig {
  /** Prima's API, e.g. https://<staging-api-url>. */
  primaUrl: string;
  primaKey: string;
  primaSecret: string;
  /** Each company book Prima may name, with its SQL Account API address and keys. */
  books: Record<string, BookConfig>;
  /** How many tasks to ask for at a time (1 to 20). */
  batch?: number;
}

type Fetch = typeof fetch;

/** Signed like every feed into Prima: X-Api-Key, X-Timestamp, X-Signature = HMAC-SHA256 of "timestamp.body". */
export function primaHeaders(body: string, key: string, secret: string, now = Date.now()): Record<string, string> {
  const ts = new Date(now).toISOString();
  return {
    'content-type': 'application/json',
    'x-api-key': key,
    'x-timestamp': ts,
    'x-signature': createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex'),
  };
}

export class Connector {
  constructor(
    private cfg: ConnectorConfig,
    private send: Fetch = fetch,
    private apiFor: (book: BookConfig) => SqlAccountApi = (b) => new SqlAccountApi(b),
  ) {}

  private async prima(path: 'next' | 'report', body: unknown): Promise<unknown> {
    const text = JSON.stringify(body);
    const res = await this.send(`${this.cfg.primaUrl.replace(/\/+$/, '')}/api/integrations/sql-connector/v1/${path}`, {
      method: 'POST',
      headers: primaHeaders(text, this.cfg.primaKey, this.cfg.primaSecret),
      body: text,
      signal: AbortSignal.timeout(30_000),
    });
    const raw = await res.text();
    if (!res.ok) throw new Error(`Prima answered HTTP ${res.status}: ${raw.slice(0, 200)}`);
    return raw ? JSON.parse(raw) : null;
  }

  /** One round: ask for work, do each task, report each answer. Returns what was done, for the log. */
  async runOnce(): Promise<{ tasks: number; reported: number; off?: string; errors: string[] }> {
    const got = (await this.prima('next', { max: this.cfg.batch ?? 5 })) as { tasks?: Task[]; off?: string };
    const tasks = Array.isArray(got?.tasks) ? got.tasks : [];
    const errors: string[] = [];
    let reported = 0;
    for (const t of tasks) {
      const book = this.cfg.books[t.book];
      let answer: Record<string, unknown>;
      if (!book) {
        // A book this connector has no key for: for a post nothing was sent, so Prima may try again later.
        answer =
          t.kind === 'post'
            ? { kind: 'post', ok: false, error: 'network', message: `This connector has no SQL Account key for book ${t.book}.` }
            : { kind: t.kind, error: `No key for book ${t.book}` };
      } else {
        const api = this.apiFor(book);
        if (t.kind === 'post') {
          const r = await api.post(t.payload);
          answer = r.ok
            ? { kind: 'post', ok: true, docNo: r.docNo, docKey: r.docKey }
            : { kind: 'post', ok: false, error: r.error, message: r.message };
        } else {
          try {
            if (t.kind === 'find') {
              // Every match by our reference goes back; Prima decides (exactly one in this book, or Finance reviews).
              const docs = await api.findByRef(t.docType, t.ourRef);
              answer = { kind: 'find', docs: docs.slice(0, 10).map((d) => ({ ...d, book: t.book })), count: docs.length };
            } else {
              const doc = await api.fetchDoc(t.docType, t.docNo);
              answer = { kind: t.kind, doc: doc ? { ...doc, book: t.book } : null };
            }
          } catch (e) {
            answer = { kind: t.kind, error: e instanceof Error ? e.message : 'failed' };
          }
        }
      }
      try {
        await this.prima('report', { jobId: t.jobId, ...answer });
        reported += 1;
      } catch (e) {
        // Prima did not take the answer: the job stays with Prima, which looks it up later and never posts it twice.
        errors.push(`${t.jobId}: ${e instanceof Error ? e.message : 'report failed'}`);
      }
    }
    return { tasks: tasks.length, reported, off: got?.off, errors };
  }
}
