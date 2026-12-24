import type { PoolClient } from 'pg';
import type { TableName } from '@prima/core';

/**
 * Agentic Office (P201, speed only; changes no answer).
 *
 * Live measurement, 16 Dec 2026: one bell (GET /alerts/mine) asked the database ~330 times on average and up to 2,150
 * times for a leader; the whole authority grant list alone was read 15 times per bell, 124-274 times for one site
 * survey setup (`SELECT data FROM prima.grants`, ~3-10 ms each), and the same table check (`to_regclass`) ~100 times.
 *
 * 1. Reference tables are read once per request while nothing is written: the first read of a list (same SQL, same
 *    parameters) is kept and later reads get their own deep copy, so changing one result never changes another. The
 *    authority grants, read most (up to 274 times in one request) and only ever looked at, never changed in place, are
 *    handed out as a new list of the same rows, as upstream's own home memo (core read-memo.ts) does: a deep copy of
 *    1,600 grants each time cost as much as the database read it saves.
 *    Any statement that is not a plain store read (a write, a lock, a function call, set_config, SET ROLE, a savepoint)
 *    forgets everything kept, before it is sent, so a read after a write is always fresh. Statements on one
 *    connection run in the order they are sent, so a read sent after a write sees it.
 *    P217 (25 Dec 2026): Company offices asked 11,100 times for one page (each of 67 companies re-read the whole group's
 *    records, 19 s, 15 s of it the server's only processor, so everyone waited). `all` keeps every table's reads for a
 *    screen that only reads (Db.asUser `readsOnly`), as shared rows, and two statements that only look (READ_ONLY_ASKS)
 *    no longer count as a possible write.
 * 2. A table that exists is remembered for the rest of the request (a module's tables are not added or removed while
 *    a request runs). A missing table is asked again each time.
 */
/** Tables whose kept rows are shared (a new array, the same row objects); every other table gets a deep copy. */
const SHARED_ROWS: ReadonlySet<string> = new Set(['prima.grants']);

export const OFFICE_MEMO_TABLES: ReadonlySet<TableName> = new Set<TableName>([
  'grants',
  'users',
  'companies',
  'people',
  'sites',
  'posts',
  'branches',
  'credentials',
  'firearms',
  'contracts',
  'clientAccounts',
  'orgLines',
  'companyRunLinks',
  'reportDefs',
  'corpProfiles',
  // Read whole on every company row of a leader's bell and home (301 and 45 times in one bell, 16 Dec 2026).
  'toolboxRecs',
  'meetings',
]);

/** Exactly the shapes PgStore.list/get and hasTable send. Everything else may write or change who is reading. */
const STORE_READ = /^SELECT data FROM prima\.[a-z0-9_]+(?: WHERE [\s\S]*?)?(?: ORDER BY seq)?$/;
const TABLE_CHECK = /^SELECT to_regclass\(\$1\) IS NOT NULL AS ok$/;
const UNSAFE_IN_READ = /\bprima\.[a-z0-9_]+\s*\(|\bFOR\s+(?:UPDATE|SHARE|NO\s+KEY|KEY)\b|;/i;

/** Two asks that only look (P217): the speak-up marks of the bell, and whether a module's tables are there. */
const READ_ONLY_ASKS: readonly RegExp[] = [
  /^SELECT r FROM prima\.speak_up_meta\(\) AS r$/,
  /^SELECT count\(\*\)::int AS n FROM pg_class c JOIN pg_namespace n ON n\.oid = c\.relnamespace\s+WHERE n\.nspname = 'prima' AND c\.relname = ANY\(\$1\)[ A-Za-z.]*$/,
];

export function plainStoreRead(sql: unknown): boolean {
  if (typeof sql !== 'string') return false;
  if (TABLE_CHECK.test(sql) || READ_ONLY_ASKS.some((r) => r.test(sql.trim()))) return true;
  return STORE_READ.test(sql) && !UNSAFE_IN_READ.test(sql.slice(sql.indexOf(' FROM ') + 6));
}

export class OfficeReadMemo {
  private kept = new Map<string, Promise<unknown[]>>();
  on = false;
  /** P217: keep every table's reads for this request (a screen that only reads). */
  all = false;
  /** Tables seen to exist during this request (point 2 above). */
  readonly tablesSeen = new Set<string>();

  async read<R>(sql: string, params: unknown[], load: () => Promise<R[]>): Promise<R[]> {
    if (!this.on) return load();
    const key = sql + '\u0000' + JSON.stringify(params);
    let p = this.kept.get(key) as Promise<R[]> | undefined;
    if (!p) {
      p = load();
      this.kept.set(key, p);
      p.catch(() => this.kept.delete(key));
    }
    const rows = await p;
    return this.all || SHARED_ROWS.has(sql.slice(17).split(' ')[0]) ? [...rows] : structuredClone(rows);
  }

  forget(): void {
    if (this.kept.size) this.kept.clear();
  }
}

/** The connection as the store sees it: every statement that is not a plain store read clears the memo first. */
export function watchedClient(client: PoolClient, memo: OfficeReadMemo): PoolClient {
  return new Proxy(client, {
    get(target, prop, receiver) {
      if (prop === 'query')
        return (...args: unknown[]) => {
          const first = args[0];
          const sql = typeof first === 'string' ? first : (first as { text?: unknown } | null)?.text;
          if (!plainStoreRead(sql)) memo.forget();
          return (target.query as (...a: unknown[]) => unknown).apply(target, args);
        };
      const v = Reflect.get(target, prop, receiver);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
}
