/**
 * The sender to Prima Home (docs/prima-home/01-link-contract.md "Sender rules"). Runs only with PRIMAHOME_LINK=on and
 * the out key and address set (primahome-link.ts). As the link's system sign-in it:
 *   - every 2 seconds sends walk-in requests, call requests and panic steps that are due;
 *   - every 10 seconds sends everything else that is due, oldest first, at most 1,000 a call;
 *   - every 5 minutes sends a heartbeat;
 *   - daily at 03:00 Malaysia time compares yesterday with Prima Home for each site its keys cover.
 * The database work and the call never share a transaction: rows are read, sent, then the answer is recorded. Only
 * counts and statuses are logged, never the payloads.
 */
import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { RULES, addDays, dateOf, fromMs, gateKit, type LinkResult, type ReconcileAnswer } from '@prima/core';
import { Db } from './db';
import { primaHomeConfig, type PrimaHomeConfig } from './primahome-link';

type Fetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const PREFIX = '/api/integrations/prima-secure/v1';

/** One signed POST to Prima Home. */
export async function postToPrimaHome(
  cfg: NonNullable<PrimaHomeConfig['out']>,
  route: 'messages' | 'heartbeat' | 'reconcile',
  body: unknown,
  fetcher: Fetch = fetch as unknown as Fetch,
): Promise<unknown> {
  const path = `${new URL(cfg.baseUrl).pathname.replace(/\/+$/, '')}${PREFIX}/${route}`;
  const text = JSON.stringify(body);
  const headers = await gateKit.signFeedRequest({ method: 'POST', path, body: text, keyId: cfg.keyId, secret: gateKit.utf8(cfg.secret) });
  const res = await fetcher(`${new URL(cfg.baseUrl).origin}${path}`, {
    method: 'POST',
    headers,
    body: text,
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Prima Home answered ${res.status}`);
  return res.json();
}

/** Sends the due messages once. Returns the counts. */
export async function sendDue(
  db: Db,
  urgentOnly: boolean,
  fetcher?: Fetch,
): Promise<{ sent: number; held: number; retry: number; batch: number }> {
  const cfg = primaHomeConfig();
  if (!cfg.on || !cfg.out) return { sent: 0, held: 0, retry: 0, batch: 0 };
  const out = cfg.out;
  const rows = await db.asUser(cfg.userId, (svc, u) => svc.primaHome.due(u, urgentOnly));
  if (!rows.length) return { sent: 0, held: 0, retry: 0, batch: 0 };
  const sentAt = new Date().toISOString();
  const envelopes = rows.map((r) => ({ ...r.envelope, sentAt, keyId: out.keyId }));
  let outcome: { ok: true; results: LinkResult[] } | { ok: false; error: string };
  try {
    const answer = (await postToPrimaHome(out, 'messages', { messages: envelopes }, fetcher)) as { results?: LinkResult[] };
    outcome = Array.isArray(answer?.results) ? { ok: true, results: answer.results } : { ok: false, error: 'Prima Home gave no results' };
  } catch (e) {
    outcome = { ok: false, error: e instanceof Error ? e.message : 'failed' };
  }
  const r = await db.asUser(cfg.userId, (svc, u) =>
    svc.primaHome.recordSend(
      u,
      rows.map((x) => ({ id: x.id, sentAt, keyId: out.keyId })),
      outcome,
    ),
  );
  console.log(
    `Prima Home link: ${rows.length} sent in one call, ${r.sent} answered, ${r.held} held, ${r.retry} to retry${outcome.ok ? '' : ' (call failed)'}`,
  );
  return { ...r, batch: rows.length };
}

/** 06: the panic watch (taken, 30 s and 60 s escalation), line-down, and report answers. Runs with the link on, even with no out address. */
export async function panicWatch(db: Db): Promise<{ taken: number; escalated: number; lineDown: number; replies: number } | null> {
  const cfg = primaHomeConfig();
  if (!cfg.on) return null;
  const r = await db.asUser(cfg.userId, (svc, u) => svc.homePanicSweep(u));
  if (r.taken || r.escalated || r.lineDown || r.replies)
    console.log(`Prima Home panic watch: ${r.taken} taken, ${r.escalated} escalated, ${r.lineDown} line-down, ${r.replies} report answers`);
  return r;
}

/** 07: device.status for each site, the monthly report drafts and the later feeds the OM switched on (every 5 minutes). */
export async function feedsWatch(db: Db) {
  const cfg = primaHomeConfig();
  if (!cfg.on) return null;
  const r = await db.asUser(cfg.userId, (svc, u) => svc.homeFeedsSweep(u));
  if (r.drafts || r.coverage || r.patrol || r.incidents)
    console.log(
      `Prima Home feeds: ${r.deviceStatus} device status, ${r.drafts} report drafts, ${r.coverage} coverage, ${r.patrol} patrol, ${r.incidents} incidents`,
    );
  return r;
}

export async function sendHeartbeat(db: Db, fetcher?: Fetch): Promise<boolean> {
  const cfg = primaHomeConfig();
  if (!cfg.on || !cfg.out) return false;
  const estates = [...new Set(cfg.inKeys.flatMap((k) => k.sites.map((s) => s.estateId)))];
  let ok = true;
  let error: string | null = null;
  try {
    await postToPrimaHome(cfg.out, 'heartbeat', { sentAt: new Date().toISOString(), estates }, fetcher);
  } catch (e) {
    ok = false;
    error = e instanceof Error ? e.message : 'failed';
  }
  await db.asUser(cfg.userId, (svc, u) => svc.primaHome.recordHeartbeatOut(u, ok, error));
  return ok;
}

/** The daily comparison for one Malaysia day (default yesterday), for each site the keys cover. */
export async function compareDay(db: Db, date = addDays(dateOf(fromMs(Date.now())), -1), fetcher?: Fetch): Promise<number> {
  const cfg = primaHomeConfig();
  if (!cfg.on || !cfg.out) return 0;
  let differences = 0;
  for (const key of cfg.inKeys) {
    for (const s of key.sites) {
      let theirs: ReconcileAnswer | null = null;
      let problem: string | null = null;
      try {
        theirs = (await postToPrimaHome(cfg.out, 'reconcile', { date, siteId: s.siteId }, fetcher)) as ReconcileAnswer;
      } catch (e) {
        problem = e instanceof Error ? e.message : 'failed';
      }
      const r = await db.asUser(cfg.userId, (svc, u) => svc.primaHome.recordCompare(u, key.companyId, s.siteId, date, theirs, problem));
      differences += r.onlyHere.length + r.onlyThere.length;
    }
  }
  console.log(`Prima Home link: daily comparison for ${date}, ${differences} messages on one side only`);
  return differences;
}

@Injectable()
export class PrimaHomeSender implements OnModuleInit, OnModuleDestroy {
  private timers: NodeJS.Timeout[] = [];
  private busy = new Set<string>();
  private lastCompare = '';
  constructor(private db: Db) {}

  private once(name: string, fn: () => Promise<unknown>) {
    if (this.busy.has(name)) return;
    this.busy.add(name);
    void fn()
      .catch((e: unknown) => console.error(`Prima Home link ${name}: ${e instanceof Error ? e.message : 'failed'}`))
      .finally(() => this.busy.delete(name));
  }

  onModuleInit() {
    const cfg = primaHomeConfig();
    if (!cfg.on) return;
    const r = RULES.primaHomeLink.value;
    const every = (ms: number, fn: () => void) => {
      const t = setInterval(fn, ms);
      t.unref();
      this.timers.push(t);
    };
    // The OM path works whether or not Prima Home can be reached.
    every(5_000, () => this.once('panic', () => panicWatch(this.db)));
    every(5 * 60_000, () => this.once('feeds', () => feedsWatch(this.db)));
    if (!cfg.out) return;
    every(r.urgentWithinSeconds * 1000, () => this.once('urgent', () => sendDue(this.db, true)));
    every(r.batchEverySeconds * 1000, () => this.once('batch', () => sendDue(this.db, false)));
    every(r.heartbeatEveryMinutes * 60_000, () => this.once('heartbeat', () => sendHeartbeat(this.db)));
    every(60_000, () => {
      const now = fromMs(Date.now());
      const today = dateOf(now);
      if (now.slice(11, 16) >= r.compareAtMyt && this.lastCompare !== today) {
        this.lastCompare = today;
        this.once('compare', () => compareDay(this.db));
      }
    });
  }

  onModuleDestroy() {
    for (const t of this.timers) clearInterval(t);
  }
}
