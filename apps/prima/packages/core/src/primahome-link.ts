/**
 * The signed link to Prima Home (Fauzan, 4 Dec 2026: "We prepare md files of instruction to prima secure project
 * folder"; 5 Dec 2026: "Go" on building them). The contract is docs/prima-home/01-link-contract.md; Prima Home
 * (fauzan4377/prima-i-app) builds the mirror side from the same text. Rule PRIMAHOME-LINK.
 *
 * Prima Home and Prima Secure exchange signed messages, both ways, with no other access to each other:
 *   - signature v2 (packages/core/src/gate-kit/feed.ts, copied byte for byte from Prima Home's gate-kit) on this feed
 *     only; the ten existing feeds keep their v1 rule;
 *   - every message is an envelope with a messageId kept on every resend, a subject and a rising revision;
 *   - each message gets its own status: saved, duplicate, stale, held or refused;
 *   - an inbox and an outbox, written in the same transaction as the record that caused them, a held list for a
 *     person, a heartbeat every 5 minutes and a daily comparison.
 *
 * Scope comes from the key: an inbound key is bound to one guard company and a list of { siteId, estateId } pairs, and
 * a message outside it is refused. Nothing in this file contacts Prima Home: the API's sender does
 * (apps/api/src/primahome-sender.ts), and only with PRIMAHOME_LINK=on.
 *
 * Needs module db/modules/primahome-link-v1.sql (not on the release list).
 */
import { AccessDenied } from './access';
import { RULES } from './rules';
import { BadRequest } from './service';
import type { Store } from './store';
import { dateOf, fromMs, toMs } from './time';
import type { Id, IsoDate, IsoDateTime, User } from './types';

// ---------- The message catalogue (01) ----------

/** Prima Home to Prima Secure. */
export const PH_IN_KINDS = [
  'pass.upserted',
  'pass.cancelled',
  'walkin.answer',
  'unit.rule',
  'units.roll',
  'consent.withdrawn',
  'passkeys.update',
  'watchlist.upserted',
  'watchlist.ended',
  'parcel.code',
  'resident.report',
  'panic.raised',
  'panic.cancelled',
  'call.placed',
  'complaint.service',
  'guarding.change_request',
  'guard.task',
  // Link additions 15 to 22 (Build 2).
  'booking.upserted',
  'booking.cancelled',
  'return.upserted',
  'rollcall.started',
  'rollcall.status',
  'rollcall.ended',
  'event.upserted',
  'lost.upserted',
  'guard.thanks',
  // Link additions 25 to 30 (Build 4).
  'cms.summary',
  // Link additions 31 to 33 (camera clips, piece 11).
  'clip.request',
  'clip.stored',
] as const;
export type PhInKind = (typeof PH_IN_KINDS)[number];

/** Prima Secure to Prima Home. */
export const PS_OUT_KINDS = [
  'call.request',
  'walkin.request',
  'gate.entered',
  'gate.exited',
  'gate.refused',
  'gate.inside_checked',
  'parcel.event',
  'case.reply',
  'panic.progress',
  'device.status',
  'service.figures',
  'report.monthly',
  'duty.coverage',
  'patrol.rounds',
  'incident.summary',
  // Link additions 15 to 23 (Build 2).
  'booking.checked_in',
  'return.event',
  'lobby.food',
  'rollcall.start',
  'rollcall.mark',
  'parking.offence',
  'lost.item',
  'guarding.answer',
  // Link additions 25 to 30 (Build 4).
  'task.result',
  'child.stopped',
  'hardware.status',
  'gate.clip',
  'gate.face_check',
  'cms.event',
  // Link additions 31 to 33 (camera clips, piece 11).
  'cms.clip',
] as const;
export type PsOutKind = (typeof PS_OUT_KINDS)[number];

/** Sent at once (on the wire within 2 seconds of saving); everything else may wait for the 10-second batch. */
export const URGENT_OUT_KINDS: readonly PsOutKind[] = [
  'walkin.request',
  'panic.progress',
  'call.request',
  'rollcall.start',
  'rollcall.mark',
  'task.result',
  'child.stopped',
];

/** Payload format versions this side understands. */
export const KNOWN_VERSIONS = [1];

export type LinkStatus = 'saved' | 'duplicate' | 'stale' | 'held' | 'refused';

export interface PrimaHomeEnvelope {
  messageId: string;
  kind: string;
  version: number;
  estateId: string;
  companyId: string;
  siteId: string;
  source: 'prima-home' | 'prima-secure';
  subjectId: string;
  revision: number;
  correlationId: string | null;
  occurredAt: string;
  sentAt: string;
  keyId: string;
  payload: Record<string, unknown>;
}

export interface LinkResult {
  messageId: string;
  status: LinkStatus;
  reason?: string;
}

// ---------- Keys (01 "Keys") ----------

export interface PrimaHomeKeyScope {
  keyId: string;
  secret: string;
  companyId: Id;
  sites: { siteId: Id; estateId: string }[];
  /** ISO time after which the key is retired; null = no end set. */
  notAfter: string | null;
}

const KEY_ID = /^[A-Za-z0-9._-]{3,80}$/;
const ID = /^[A-Za-z0-9._:-]{1,120}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * PRIMAHOME_IN_KEYS_JSON: the keys Prima Home signs with. A malformed entry is dropped, never widened; an `out` key
 * (`...-out-...`) is never accepted inbound.
 */
export function parseInKeys(raw: string | undefined): PrimaHomeKeyScope[] {
  if (!raw?.trim()) return [];
  let list: unknown;
  try {
    list = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const out: PrimaHomeKeyScope[] = [];
  for (const k of list) {
    if (!k || typeof k !== 'object') continue;
    const r = k as Record<string, unknown>;
    if (typeof r.keyId !== 'string' || !KEY_ID.test(r.keyId) || /-out-/.test(r.keyId)) continue;
    if (typeof r.secret !== 'string' || r.secret.length < 32) continue;
    if (typeof r.companyId !== 'string' || !ID.test(r.companyId)) continue;
    if (!Array.isArray(r.sites)) continue;
    const sites = r.sites.filter(
      (s): s is { siteId: string; estateId: string } =>
        !!s &&
        typeof s === 'object' &&
        typeof (s as Record<string, unknown>).siteId === 'string' &&
        ID.test((s as { siteId: string }).siteId) &&
        typeof (s as Record<string, unknown>).estateId === 'string' &&
        ID.test((s as { estateId: string }).estateId),
    );
    if (sites.length !== r.sites.length) continue;
    const notAfter = typeof r.notAfter === 'string' && !Number.isNaN(Date.parse(r.notAfter)) ? r.notAfter : null;
    if (out.some((o) => o.keyId === r.keyId)) continue;
    out.push({
      keyId: r.keyId,
      secret: r.secret,
      companyId: r.companyId,
      sites: sites.map((s) => ({ siteId: s.siteId, estateId: s.estateId })),
      notAfter,
    });
  }
  return out;
}

/** A key that may sign a call now: known, inbound, not retired. */
export function usableInKey(keys: PrimaHomeKeyScope[], keyId: string, nowMs: number): PrimaHomeKeyScope | null {
  const k = keys.find((x) => x.keyId === keyId);
  if (!k) return null;
  if (k.notAfter && Date.parse(k.notAfter) < nowMs) return null;
  return k;
}

// ---------- Must never leave Prima Secure (01) ----------

/** Keys that never appear in a message to Prima Home, at any depth. */
export const NEVER_SEND_KEYS = [
  'staffNo',
  'staffNumber',
  'personId',
  'guardName',
  'inBy',
  'outBy',
  'by',
  'pay',
  'salary',
  'ic',
  'idNumber',
  'idFull',
  'sealed',
  'idImage',
  'clipUrl',
];

/** The role words a cms.event step may name in `by` (addition 30). */
export const STEP_ROLES = ['cms', 'guard', 'patrol', 'om', 'police', 'system'] as const;

/**
 * The first forbidden key in a payload, as a path, or null. `by` is allowed only as a role word inside `steps` (30). `name` is allowed only inside `companions` (a visitor's
 * companion), `serviceVehicles` and `figures` (a figure's name, 07); anywhere else it is refused.
 */
export function findNeverSendKey(value: unknown, path = ''): string | null {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const f = findNeverSendKey(value[i], `${path}[${i}]`);
      if (f) return f;
    }
    return null;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      const here = path ? `${path}.${k}` : k;
      // cms.event (addition 30): a step's `by` is a role word only, never a person.
      if (k === 'by' && /(^|\.)steps\[\d+\]$/.test(path) && typeof v === 'string' && (STEP_ROLES as readonly string[]).includes(v))
        continue;
      if (NEVER_SEND_KEYS.includes(k)) return here;
      if (k === 'name' && !/(^|\.)(companions|serviceVehicles|figures)\[\d+\]$/.test(path)) return here;
      const f = findNeverSendKey(v, here);
      if (f) return f;
    }
  }
  return null;
}

export class NeverSend extends Error {
  constructor(public readonly path: string) {
    super(`A Prima Home message may not carry "${path}". Nothing was sent.`);
    this.name = 'NeverSend';
  }
}

// ---------- Envelope checks ----------

const isTime = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v) && !Number.isNaN(Date.parse(v));

/**
 * Checks one inbound envelope against the key that signed the call. Refusals are never retried: bad shape, unknown
 * kind or version, a key id that is not the header's, or a company, site or estate outside the key.
 */
export function checkInbound(
  raw: unknown,
  key: PrimaHomeKeyScope,
): { ok: true; env: PrimaHomeEnvelope } | { ok: false; messageId: string; reason: string } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const messageId = typeof r.messageId === 'string' && UUID.test(r.messageId) ? r.messageId.toLowerCase() : '';
  const bad = (reason: string) => ({ ok: false as const, messageId: messageId || String(r.messageId ?? '').slice(0, 64), reason });
  if (!messageId) return bad('bad_shape');
  if (typeof r.kind !== 'string' || !(PH_IN_KINDS as readonly string[]).includes(r.kind)) return bad('unknown_kind');
  if (typeof r.version !== 'number' || !KNOWN_VERSIONS.includes(r.version)) return bad('unknown_version');
  if (r.source !== 'prima-home') return bad('bad_shape');
  if (r.keyId !== key.keyId) return bad('key_mismatch');
  for (const f of ['estateId', 'companyId', 'siteId', 'subjectId'] as const)
    if (typeof r[f] !== 'string' || !ID.test(r[f] as string)) return bad('bad_shape');
  if (typeof r.revision !== 'number' || !Number.isInteger(r.revision) || r.revision < 1) return bad('bad_shape');
  if (!isTime(r.occurredAt) || !isTime(r.sentAt)) return bad('bad_shape');
  if (r.correlationId !== undefined && r.correlationId !== null && (typeof r.correlationId !== 'string' || r.correlationId.length > 120))
    return bad('bad_shape');
  if (!r.payload || typeof r.payload !== 'object' || Array.isArray(r.payload)) return bad('bad_shape');
  if (r.companyId !== key.companyId || !key.sites.some((s) => s.siteId === r.siteId && s.estateId === r.estateId))
    return bad('out_of_scope');
  return {
    ok: true,
    env: {
      messageId,
      kind: r.kind,
      version: r.version,
      estateId: r.estateId as string,
      companyId: r.companyId as string,
      siteId: r.siteId as string,
      source: 'prima-home',
      subjectId: r.subjectId as string,
      revision: r.revision,
      correlationId: (r.correlationId as string | null | undefined) ?? null,
      occurredAt: r.occurredAt,
      sentAt: r.sentAt,
      keyId: key.keyId,
      payload: r.payload as Record<string, unknown>,
    },
  };
}

// ---------- Rows ----------

/** One message received from Prima Home. Write-once except status, reason, appliedAt and the held-list fields. */
export interface PrimaHomeInboxRow {
  /** The messageId. */
  id: Id;
  companyId: Id;
  siteId: Id;
  estateId: string;
  kind: string;
  subjectId: string;
  revision: number;
  correlationId: string | null;
  keyId: string;
  occurredAt: string;
  receivedAt: IsoDateTime;
  status: Exclude<LinkStatus, 'duplicate' | 'refused'>;
  reason: string | null;
  payload: Record<string, unknown>;
  appliedAt: IsoDateTime | null;
  /** A held message a person closed, with the reason. */
  closedAt: IsoDateTime | null;
  closedBy: string | null;
  closedReason: string | null;
}

/** One message to Prima Home, written in the same transaction as the record that caused it. */
export interface PrimaHomeOutboxRow {
  /** The messageId, kept on every resend. */
  id: Id;
  companyId: Id;
  siteId: Id;
  estateId: string;
  kind: PsOutKind;
  subjectId: string;
  revision: number;
  urgent: boolean;
  createdAt: IsoDateTime;
  /** Sending order: milliseconds of createdAt times 1,000 plus a counter, so rows made in one millisecond keep their order. */
  order: number;
  attempts: number;
  nextTryAt: IsoDateTime;
  lastError: string | null;
  sentAt: IsoDateTime | null;
  answer: { status: LinkStatus; reason?: string } | null;
  /** On the held list: no answer for 24 hours, or a held or refused answer that is a person's job. */
  held: boolean;
  heldReason: string | null;
  closedAt: IsoDateTime | null;
  closedBy: string | null;
  closedReason: string | null;
  /** The envelope as sent, sentAt filled at each send. */
  envelope: PrimaHomeEnvelope;
}

/** The link's last word each way, one row per company. */
export interface PrimaHomeLinkState {
  /** `ph-<companyId>`. */
  id: Id;
  companyId: Id;
  lastInAt: IsoDateTime | null;
  lastInEstates: string[];
  lastOutAt: IsoDateTime | null;
  lastOutOk: boolean | null;
  lastOutError: string | null;
  /** The last daily comparison: messages one side has and the other does not. */
  lastCompare: { date: IsoDate; at: IsoDateTime; onlyHere: string[]; onlyThere: string[]; problem: string | null } | null;
}

// ---------- Inbound handlers ----------

export interface InboundContext {
  store: Store;
  env: PrimaHomeEnvelope;
  now: IsoDateTime;
}
/** Applies one inbound message to Prima Secure's own records. Later pieces (02 to 07) register one per kind. */
export type InboundHandler = (ctx: InboundContext) => Promise<{ status: 'saved' } | { status: 'held'; reason: string }>;

/**
 * A check that runs before a message is applied (02 adds the site tie). Returns a held reason, or null to go on.
 */
export type InboundGate = (ctx: InboundContext) => Promise<string | null>;

const HANDLERS = new Map<string, InboundHandler>();
const GATES: InboundGate[] = [];

/** Register the handler of one inbound kind. A kind with none is held as `not_handled_yet`. */
export function registerInboundHandler(kind: PhInKind, handler: InboundHandler): void {
  HANDLERS.set(kind, handler);
}
export function registerInboundGate(gate: InboundGate): void {
  if (!GATES.includes(gate)) GATES.push(gate);
}
export function inboundHandled(kind: string): boolean {
  return HANDLERS.has(kind);
}

// ---------- Outbox timing ----------

/** The wait before the next try after `attempts` failed tries: 5 s, 30 s, 2 min, 10 min, then every 30 min. */
export function backoffSeconds(attempts: number): number {
  const steps = RULES.primaHomeLink.value.retrySeconds;
  return steps[Math.min(Math.max(attempts, 1), steps.length) - 1];
}

/** Held answers that are not a person's job: the exit that crossed ahead of its entry, and kinds Prima Home has not built. */
export const HELD_NOT_A_JOB = ['unknown_gate_ref', 'not_handled_yet'];

// ---------- The service ----------

export interface PrimaHomeLinkOptions {
  /** PRIMAHOME_LINK=on. Off: nothing is accepted or sent. */
  on: boolean;
  /** PRIMAHOME_IN_KEYS_JSON, parsed. */
  inKeys: PrimaHomeKeyScope[];
}

const MISSING = 'The Prima Home link is not switched on yet. Ask IT (module primahome-link-v1).';

const nonceBook = new Map<string, number>();
let orderCounter = 0;

export class PrimaHomeLinkService {
  constructor(
    private store: Store,
    private clock: () => IsoDateTime,
    private opts: PrimaHomeLinkOptions,
    private visibleCompanyIds: (user: User) => Promise<Id[]>,
    private omSiteIds: (user: User) => Promise<Set<Id>>,
    /** Handlers that need the whole service (06: panic, reports, watch list); they win over the module handlers. */
    private local?: Map<string, InboundHandler>,
  ) {}

  private handlerOf(kind: string): InboundHandler | undefined {
    return this.local?.get(kind) ?? HANDLERS.get(kind);
  }

  private now(): IsoDateTime {
    return this.clock();
  }

  async installed(): Promise<boolean> {
    return !this.store.hasTable || (await this.store.hasTable('primaHomeInbox'));
  }

  private requireFeed(user: User) {
    if (user.integration !== 'primahome') throw new AccessDenied('view', '(Only the Prima Home link may do this)');
  }

  /**
   * Records a nonce for a key; false when the key used it within the last 10 minutes (a replayed call). On PostgreSQL
   * the database function keeps the book (prima.primahome_claim_nonce); in memory, a map.
   */
  async claimNonce(keyId: string, nonce: string): Promise<boolean> {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(nonce)) return false;
    if (this.store.claimPrimaHomeNonce) return this.store.claimPrimaHomeNonce(keyId, nonce);
    const nowMs = toMs(this.now());
    const windowMs = RULES.primaHomeLink.value.nonceMinutes * 60_000;
    for (const [k, at] of nonceBook) if (nowMs - at > windowMs) nonceBook.delete(k);
    const k = `${keyId}\n${nonce}`;
    if (nonceBook.has(k)) return false;
    nonceBook.set(k, nowMs);
    return true;
  }

  /** The inbound batch (`POST .../messages`): one status per message, in the order sent. */
  async receive(user: User, keyId: string, body: unknown): Promise<{ results: LinkResult[] }> {
    this.requireFeed(user);
    if (!this.opts.on) throw new BadRequest('The Prima Home link is off.');
    if (!(await this.installed())) throw new BadRequest(MISSING);
    const key = usableInKey(this.opts.inKeys, keyId, toMs(this.now()));
    if (!key) throw new AccessDenied('view', '(Unknown key)');
    const messages = (body as { messages?: unknown })?.messages;
    const max = RULES.primaHomeLink.value.maxMessages;
    if (!Array.isArray(messages) || messages.length < 1 || messages.length > max)
      throw new BadRequest(`Send { "messages": [...] } with 1 to ${max} messages.`);
    const companies = new Set(await this.visibleCompanyIds(user));
    const results: LinkResult[] = [];
    const seenInBatch = new Set<string>();
    for (const raw of messages) {
      const c = checkInbound(raw, key);
      if (!c.ok) {
        results.push({ messageId: c.messageId, status: 'refused', reason: c.reason });
        continue;
      }
      const env = c.env;
      if (!companies.has(env.companyId)) {
        // The key names a company the link's system sign-in has no line for: IT has not finished the set-up.
        results.push({ messageId: env.messageId, status: 'refused', reason: 'out_of_scope' });
        continue;
      }
      if (seenInBatch.has(env.messageId) || (await this.store.get('primaHomeInbox', env.messageId))) {
        results.push({ messageId: env.messageId, status: 'duplicate' });
        continue;
      }
      seenInBatch.add(env.messageId);
      results.push(await this.apply(env));
    }
    if (companies.has(key.companyId)) await this.touchIn(key);
    return { results };
  }

  /** Saves one new message and applies it unless an equal or newer revision of its subject is already here. */
  private async apply(env: PrimaHomeEnvelope): Promise<LinkResult> {
    const now = this.now();
    const row: PrimaHomeInboxRow = {
      id: env.messageId,
      companyId: env.companyId,
      siteId: env.siteId,
      estateId: env.estateId,
      kind: env.kind,
      subjectId: env.subjectId,
      revision: env.revision,
      correlationId: env.correlationId,
      keyId: env.keyId,
      occurredAt: env.occurredAt,
      receivedAt: now,
      status: 'saved',
      reason: null,
      payload: env.payload,
      appliedAt: null,
      closedAt: null,
      closedBy: null,
      closedReason: null,
    };
    const same = (await this.store.list('primaHomeInbox', { companyId: env.companyId, subjectId: env.subjectId })) as PrimaHomeInboxRow[];
    if (same.some((s) => s.kind === env.kind && s.revision >= env.revision && s.status !== 'stale')) {
      await this.store.insert('primaHomeInbox', { ...row, status: 'stale' });
      return { messageId: env.messageId, status: 'stale' };
    }
    const ctx: InboundContext = { store: this.store, env, now };
    for (const gate of GATES) {
      const reason = await gate(ctx);
      if (reason) {
        await this.store.insert('primaHomeInbox', { ...row, status: 'held', reason });
        return { messageId: env.messageId, status: 'held', reason };
      }
    }
    const handler = this.handlerOf(env.kind);
    if (!handler) {
      await this.store.insert('primaHomeInbox', { ...row, status: 'held', reason: 'not_handled_yet' });
      return { messageId: env.messageId, status: 'held', reason: 'not_handled_yet' };
    }
    const r = await handler(ctx);
    if (r.status === 'held') {
      await this.store.insert('primaHomeInbox', { ...row, status: 'held', reason: r.reason });
      return { messageId: env.messageId, status: 'held', reason: r.reason };
    }
    await this.store.insert('primaHomeInbox', { ...row, appliedAt: now });
    return { messageId: env.messageId, status: 'saved' };
  }

  private async state(companyId: Id): Promise<PrimaHomeLinkState> {
    const id = `ph-${companyId}`;
    const got = (await this.store.get('primaHomeLinkState', id)) as PrimaHomeLinkState | undefined;
    if (got) return got;
    const fresh: PrimaHomeLinkState = {
      id,
      companyId,
      lastInAt: null,
      lastInEstates: [],
      lastOutAt: null,
      lastOutOk: null,
      lastOutError: null,
      lastCompare: null,
    };
    await this.store.insert('primaHomeLinkState', fresh);
    return fresh;
  }

  private async touchIn(key: PrimaHomeKeyScope, estates?: string[]) {
    const s = await this.state(key.companyId);
    await this.store.update('primaHomeLinkState', s.id, { lastInAt: this.now(), ...(estates ? { lastInEstates: estates } : {}) });
  }

  /** `POST .../heartbeat`: Prima Home is alive. */
  async heartbeatIn(user: User, keyId: string, body: unknown): Promise<{ ok: true; serverTime: string }> {
    this.requireFeed(user);
    if (!this.opts.on) throw new BadRequest('The Prima Home link is off.');
    if (!(await this.installed())) throw new BadRequest(MISSING);
    const key = usableInKey(this.opts.inKeys, keyId, toMs(this.now()));
    if (!key) throw new AccessDenied('view', '(Unknown key)');
    const b = (body ?? {}) as { sentAt?: unknown; estates?: unknown };
    if (!isTime(b.sentAt) || !Array.isArray(b.estates)) throw new BadRequest('Send { "sentAt", "estates": [...] }.');
    const estates = b.estates.filter((e): e is string => typeof e === 'string' && key.sites.some((s) => s.estateId === e));
    if ((await this.visibleCompanyIds(user)).includes(key.companyId)) await this.touchIn(key, estates);
    return { ok: true, serverTime: new Date(toMs(this.now())).toISOString() };
  }

  /**
   * `POST .../reconcile`: counts and message ids per kind for one Malaysia day at one site, both directions. Only a
   * site the key covers.
   */
  async reconcile(user: User, keyId: string, body: unknown): Promise<ReconcileAnswer> {
    this.requireFeed(user);
    if (!this.opts.on) throw new BadRequest('The Prima Home link is off.');
    if (!(await this.installed())) throw new BadRequest(MISSING);
    const key = usableInKey(this.opts.inKeys, keyId, toMs(this.now()));
    if (!key) throw new AccessDenied('view', '(Unknown key)');
    const b = (body ?? {}) as { date?: unknown; siteId?: unknown };
    if (typeof b.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(b.date) || typeof b.siteId !== 'string')
      throw new BadRequest('Send { "date": "YYYY-MM-DD", "siteId" }.');
    if (!key.sites.some((s) => s.siteId === b.siteId) || !(await this.visibleCompanyIds(user)).includes(key.companyId))
      throw new AccessDenied('view', '(Not a site of this key)');
    return this.dayTally(key.companyId, b.siteId, b.date);
  }

  /** This side's tally of one site's Malaysia day. `received` = from Prima Home; `sent` = to Prima Home. */
  async dayTally(companyId: Id, siteId: Id, date: IsoDate): Promise<ReconcileAnswer> {
    const day = (iso: string) => dateOf(fromMs(Date.parse(iso)));
    const inbox = ((await this.store.list('primaHomeInbox', { companyId, siteId })) as PrimaHomeInboxRow[]).filter(
      (r) => day(r.occurredAt) === date,
    );
    const outbox = ((await this.store.list('primaHomeOutbox', { companyId, siteId })) as PrimaHomeOutboxRow[]).filter(
      (r) => day(r.envelope.occurredAt) === date,
    );
    const tally = (rows: { kind: string; id: string }[]) => {
      const out: Record<string, { count: number; messageIds: string[] }> = {};
      for (const r of rows) {
        const t = (out[r.kind] ??= { count: 0, messageIds: [] });
        t.count++;
        t.messageIds.push(r.id);
      }
      for (const t of Object.values(out)) t.messageIds.sort();
      return out;
    };
    return { date, siteId, received: tally(inbox), sent: tally(outbox) };
  }

  // ---------- Outbound ----------

  /**
   * Puts one message on the outbox, in the caller's transaction (pass the transaction's store). Revision is one more
   * than the last message about the subject. Refuses a payload carrying anything in NEVER_SEND_KEYS. With the link
   * off, or before the module is installed, nothing is written and null comes back.
   */
  async enqueue(
    store: Store,
    m: {
      kind: PsOutKind;
      companyId: Id;
      siteId: Id;
      estateId: string;
      subjectId: string;
      payload: Record<string, unknown>;
      correlationId?: string | null;
      occurredAt?: string;
    },
  ): Promise<PrimaHomeOutboxRow | null> {
    if (!(PS_OUT_KINDS as readonly string[]).includes(m.kind)) throw new BadRequest(`Unknown Prima Home message kind ${m.kind}.`);
    const bad = findNeverSendKey(m.payload);
    if (bad) {
      await store.audit({
        at: this.now(),
        actor: 'Prima Home link',
        companyId: m.companyId,
        action: 'primahome.never_send',
        entity: 'primahome_outbox',
        entityId: m.subjectId,
        summary: `A ${m.kind} message was stopped: it carried "${bad}", which never leaves Prima Secure`,
      });
      throw new NeverSend(bad);
    }
    if (!this.opts.on) return null;
    if (store.hasTable && !(await store.hasTable('primaHomeOutbox'))) return null;
    const earlier = (await store.list('primaHomeOutbox', { companyId: m.companyId, subjectId: m.subjectId })) as PrimaHomeOutboxRow[];
    const revision = earlier.reduce((n, r) => Math.max(n, r.revision), 0) + 1;
    const now = this.now();
    const messageId = globalThis.crypto.randomUUID();
    const envelope: PrimaHomeEnvelope = {
      messageId,
      kind: m.kind,
      version: 1,
      estateId: m.estateId,
      companyId: m.companyId,
      siteId: m.siteId,
      source: 'prima-secure',
      subjectId: m.subjectId,
      revision,
      correlationId: m.correlationId ?? null,
      occurredAt: m.occurredAt ? new Date(Date.parse(m.occurredAt)).toISOString() : new Date(toMs(now)).toISOString(),
      sentAt: '',
      keyId: '',
      payload: m.payload,
    };
    const row: PrimaHomeOutboxRow = {
      id: messageId,
      companyId: m.companyId,
      siteId: m.siteId,
      estateId: m.estateId,
      kind: m.kind,
      subjectId: m.subjectId,
      revision,
      urgent: URGENT_OUT_KINDS.includes(m.kind),
      createdAt: now,
      order: toMs(now) * 1000 + (orderCounter = (orderCounter + 1) % 1000),
      attempts: 0,
      nextTryAt: now,
      lastError: null,
      sentAt: null,
      answer: null,
      held: false,
      heldReason: null,
      closedAt: null,
      closedBy: null,
      closedReason: null,
      envelope,
    };
    await store.insert('primaHomeOutbox', row);
    return row;
  }

  /**
   * The next messages to send, oldest first, at most 1,000. `urgentOnly` takes only walk-in requests, call requests
   * and panic steps (the 2-second path); otherwise everything due. A subject waits while an older message about it
   * is still unsent, so Prima Home sees each subject in revision order.
   */
  async due(user: User, urgentOnly: boolean): Promise<PrimaHomeOutboxRow[]> {
    this.requireFeed(user);
    if (!this.opts.on || !(await this.installed())) return [];
    const nowMs = toMs(this.now());
    const open = ((await this.store.list('primaHomeOutbox', { sentAt: null })) as PrimaHomeOutboxRow[])
      .filter((r) => !r.held && !r.closedAt)
      .sort((a, b) => a.order - b.order);
    const blocked = new Set<string>();
    const out: PrimaHomeOutboxRow[] = [];
    for (const r of open) {
      const subject = `${r.companyId}\n${r.subjectId}`;
      const ready = toMs(r.nextTryAt) <= nowMs && (!urgentOnly || r.urgent);
      if (!blocked.has(subject) && ready) out.push(r);
      else blocked.add(subject);
      if (out.length >= RULES.primaHomeLink.value.maxMessages) break;
    }
    return out;
  }

  /** Records Prima Home's answer to a batch (or the call's failure) on each row. */
  async recordSend(
    user: User,
    rows: { id: Id; sentAt: string; keyId: string }[],
    outcome: { ok: true; results: LinkResult[] } | { ok: false; error: string },
  ): Promise<{ sent: number; held: number; retry: number }> {
    this.requireFeed(user);
    const now = this.now();
    const nowMs = toMs(now);
    const giveUpMs = RULES.primaHomeLink.value.heldAfterHours * 3_600_000;
    let sent = 0;
    let held = 0;
    let retry = 0;
    const byId = outcome.ok ? new Map(outcome.results.map((r) => [r.messageId, r])) : new Map<string, LinkResult>();
    for (const x of rows) {
      const row = (await this.store.get('primaHomeOutbox', x.id)) as PrimaHomeOutboxRow | undefined;
      if (!row || row.sentAt || row.held) continue;
      const attempts = row.attempts + 1;
      const envelope = { ...row.envelope, sentAt: x.sentAt, keyId: x.keyId };
      const answer = byId.get(row.id);
      if (!outcome.ok || !answer) {
        const error = outcome.ok ? 'No answer for this message' : outcome.error.slice(0, 300);
        if (nowMs - toMs(row.createdAt) >= giveUpMs) {
          await this.store.update('primaHomeOutbox', row.id, {
            attempts,
            envelope,
            lastError: error,
            held: true,
            heldReason: 'no_answer_24h',
          });
          held++;
        } else {
          await this.store.update('primaHomeOutbox', row.id, {
            attempts,
            envelope,
            lastError: error,
            nextTryAt: fromMs(nowMs + backoffSeconds(attempts) * 1000),
          });
          retry++;
        }
        continue;
      }
      const okAnswer =
        answer.status === 'saved' ||
        answer.status === 'duplicate' ||
        answer.status === 'stale' ||
        (answer.status === 'held' && HELD_NOT_A_JOB.includes(answer.reason ?? ''));
      if (okAnswer) {
        await this.store.update('primaHomeOutbox', row.id, {
          attempts,
          envelope,
          sentAt: now,
          answer: { status: answer.status, ...(answer.reason ? { reason: answer.reason } : {}) },
          lastError: null,
        });
        sent++;
      } else {
        await this.store.update('primaHomeOutbox', row.id, {
          attempts,
          envelope,
          answer: { status: answer.status, ...(answer.reason ? { reason: answer.reason } : {}) },
          held: true,
          heldReason: `${answer.status}${answer.reason ? `: ${answer.reason}` : ''}`,
        });
        held++;
      }
    }
    const companies = [
      ...new Set(
        (await Promise.all(rows.map((x) => this.store.get('primaHomeOutbox', x.id))))
          .filter(Boolean)
          .map((r) => (r as PrimaHomeOutboxRow).companyId),
      ),
    ];
    for (const c of companies) {
      const s = await this.state(c);
      await this.store.update('primaHomeLinkState', s.id, {
        lastOutAt: now,
        lastOutOk: outcome.ok,
        lastOutError: outcome.ok ? null : outcome.error.slice(0, 300),
      });
    }
    return { sent, held, retry };
  }

  /** The sender's heartbeat result, per company the link speaks for. */
  async recordHeartbeatOut(user: User, ok: boolean, error: string | null): Promise<void> {
    this.requireFeed(user);
    if (!(await this.installed())) return;
    for (const c of await this.visibleCompanyIds(user)) {
      const s = await this.state(c);
      await this.store.update('primaHomeLinkState', s.id, {
        lastOutAt: this.now(),
        lastOutOk: ok,
        lastOutError: ok ? null : (error ?? '').slice(0, 300),
      });
    }
  }

  /** The daily comparison at 03:00: what this side and Prima Home each have for one site's day. */
  async recordCompare(
    user: User,
    companyId: Id,
    siteId: Id,
    date: IsoDate,
    theirs: ReconcileAnswer | null,
    problem: string | null,
  ): Promise<{ onlyHere: string[]; onlyThere: string[] }> {
    this.requireFeed(user);
    const mine = await this.dayTally(companyId, siteId, date);
    const ids = (t: ReconcileAnswer['sent']) => new Set(Object.values(t).flatMap((k) => k.messageIds));
    // What I received should be what they sent, and the other way round.
    const hereAll = new Set([...ids(mine.received), ...ids(mine.sent)]);
    const thereAll = theirs ? new Set([...ids(theirs.received), ...ids(theirs.sent)]) : new Set<string>();
    const onlyHere = theirs ? [...hereAll].filter((x) => !thereAll.has(x)).sort() : [];
    const onlyThere = theirs ? [...thereAll].filter((x) => !hereAll.has(x)).sort() : [];
    const s = await this.state(companyId);
    await this.store.update('primaHomeLinkState', s.id, { lastCompare: { date, at: this.now(), onlyHere, onlyThere, problem } });
    return { onlyHere, onlyThere };
  }

  // ---------- The held list (Sites > site > Prima Home link) ----------

  private async mayWatch(user: User, siteId: Id): Promise<boolean> {
    if (user.integration || user.role === 'site_device' || user.role === 'guard') return false;
    if (user.department === 'it' && ['manager', 'lead', 'executive'].includes(user.itRole ?? '')) return true;
    return (await this.omSiteIds(user)).has(siteId);
  }

  /** The site's link: last word each way, held messages in and out, and the last daily comparison. */
  async siteLink(user: User, siteId: Id): Promise<SiteLinkView> {
    if (!(await this.mayWatch(user, siteId)))
      throw new AccessDenied('view', '(Only IT and the OM covering the site see its Prima Home link)');
    if (!(await this.installed()))
      return { installed: false, on: this.opts.on, siteId, link: null, held: [], waitingOnPrimaHome: 0, compare: null, message: MISSING };
    // IT watches every company's link without a company line: the site's company then comes from its messages.
    const site = await this.store.get('sites', siteId);
    const inbox = (await this.store.list(
      'primaHomeInbox',
      site ? { companyId: site.companyId, siteId } : { siteId },
    )) as PrimaHomeInboxRow[];
    const outbox = (await this.store.list(
      'primaHomeOutbox',
      site ? { companyId: site.companyId, siteId } : { siteId },
    )) as PrimaHomeOutboxRow[];
    const companyId = site?.companyId ?? inbox[0]?.companyId ?? outbox[0]?.companyId ?? null;
    const now = this.now();
    const state = companyId
      ? ((await this.store.get('primaHomeLinkState', `ph-${companyId}`)) as PrimaHomeLinkState | undefined)
      : undefined;
    const held: HeldItem[] = [
      ...inbox
        .filter((r) => r.status === 'held' && !r.closedAt && !HELD_NOT_A_JOB.includes(r.reason ?? ''))
        .map((r) => ({
          id: r.id,
          way: 'in' as const,
          kind: r.kind,
          subjectId: r.subjectId,
          revision: r.revision,
          at: r.receivedAt,
          reason: r.reason ?? '',
        })),
      ...outbox
        .filter((r) => r.held && !r.closedAt)
        .map((r) => ({
          id: r.id,
          way: 'out' as const,
          kind: r.kind,
          subjectId: r.subjectId,
          revision: r.revision,
          at: r.createdAt,
          reason: r.heldReason ?? '',
        })),
    ].sort((a, b) => toMs(a.at) - toMs(b.at));
    const lateMin = RULES.primaHomeLink.value.lateAfterMinutes;
    const late = (t: IsoDateTime | null) => !t || toMs(now) - toMs(t) > lateMin * 60_000;
    return {
      installed: true,
      on: this.opts.on,
      siteId,
      link: state
        ? {
            lastInAt: state.lastInAt,
            lastOutAt: state.lastOutAt,
            lastOutOk: state.lastOutOk,
            inLate: late(state.lastInAt),
            outLate: late(state.lastOutAt) || state.lastOutOk === false,
            words: late(state.lastInAt)
              ? state.lastInAt
                ? `Prima Home link: no word since ${hhmm(state.lastInAt)}`
                : 'Prima Home link: no word yet'
              : 'Prima Home link: working',
          }
        : null,
      held,
      waitingOnPrimaHome: inbox.filter((r) => r.status === 'held' && r.reason === 'not_handled_yet' && !r.closedAt).length,
      compare: state?.lastCompare ?? null,
      message: this.opts.on ? null : 'The Prima Home link is off (PRIMAHOME_LINK). Nothing is accepted or sent.',
    };
  }

  /** A person retries a held message (outbound: sent again with the same messageId; inbound: applied again). */
  async retryHeld(user: User, siteId: Id, way: 'in' | 'out', id: Id, reason: unknown): Promise<{ ok: true; status: string }> {
    const why = words(reason);
    if (!(await this.mayWatch(user, siteId)))
      throw new AccessDenied('view', '(Only IT and the OM covering the site act on its held messages)');
    if (!(await this.installed())) throw new BadRequest(MISSING);
    const now = this.now();
    if (way === 'out') {
      const r = (await this.store.get('primaHomeOutbox', id)) as PrimaHomeOutboxRow | undefined;
      if (!r || r.siteId !== siteId || !r.held || r.closedAt) throw new BadRequest('No such held message.');
      await this.store.update('primaHomeOutbox', id, {
        held: false,
        heldReason: null,
        nextTryAt: now,
        createdAt: now,
        order: toMs(now) * 1000 + (orderCounter = (orderCounter + 1) % 1000),
      });
      await this.store.audit({
        at: now,
        actor: user.name,
        companyId: r.companyId,
        action: 'primahome.retry',
        entity: 'primahome_outbox',
        entityId: id,
        summary: `Sent a held ${r.kind} message to Prima Home again: ${why}`,
      });
      return { ok: true, status: 'queued' };
    }
    const r = (await this.store.get('primaHomeInbox', id)) as PrimaHomeInboxRow | undefined;
    if (!r || r.siteId !== siteId || r.status !== 'held' || r.closedAt) throw new BadRequest('No such held message.');
    const env: PrimaHomeEnvelope = {
      messageId: r.id,
      kind: r.kind,
      version: 1,
      estateId: r.estateId,
      companyId: r.companyId,
      siteId: r.siteId,
      source: 'prima-home',
      subjectId: r.subjectId,
      revision: r.revision,
      correlationId: r.correlationId,
      occurredAt: r.occurredAt,
      sentAt: r.receivedAt,
      keyId: r.keyId,
      payload: r.payload,
    };
    const ctx: InboundContext = { store: this.store, env, now };
    let status: { status: 'saved' } | { status: 'held'; reason: string } = { status: 'saved' };
    for (const gate of GATES) {
      const g = await gate(ctx);
      if (g) status = { status: 'held', reason: g };
    }
    if (status.status === 'saved') {
      const h = this.handlerOf(r.kind);
      status = h ? await h(ctx) : { status: 'held', reason: 'not_handled_yet' };
    }
    await this.store.update(
      'primaHomeInbox',
      id,
      status.status === 'saved' ? { status: 'saved', reason: null, appliedAt: now } : { reason: status.reason },
    );
    await this.store.audit({
      at: now,
      actor: user.name,
      companyId: r.companyId,
      action: 'primahome.retry',
      entity: 'primahome_inbox',
      entityId: id,
      summary: `Applied a held ${r.kind} message from Prima Home again (${status.status}): ${why}`,
    });
    return { ok: true, status: status.status };
  }

  /** A person closes a held message with a reason; it stays on record. */
  async closeHeld(user: User, siteId: Id, way: 'in' | 'out', id: Id, reason: unknown): Promise<{ ok: true }> {
    const why = words(reason);
    if (!(await this.mayWatch(user, siteId)))
      throw new AccessDenied('view', '(Only IT and the OM covering the site act on its held messages)');
    if (!(await this.installed())) throw new BadRequest(MISSING);
    const now = this.now();
    const table = way === 'out' ? 'primaHomeOutbox' : 'primaHomeInbox';
    const r = (await this.store.get(table, id)) as PrimaHomeOutboxRow | PrimaHomeInboxRow | undefined;
    const isHeld = r && (way === 'out' ? (r as PrimaHomeOutboxRow).held : (r as PrimaHomeInboxRow).status === 'held');
    if (!r || r.siteId !== siteId || !isHeld || r.closedAt) throw new BadRequest('No such held message.');
    await this.store.update(table, id, { closedAt: now, closedBy: user.name, closedReason: why });
    await this.store.audit({
      at: now,
      actor: user.name,
      companyId: r.companyId,
      action: 'primahome.close',
      entity: table === 'primaHomeOutbox' ? 'primahome_outbox' : 'primahome_inbox',
      entityId: id,
      summary: `Closed a held ${r.kind} message (${way === 'out' ? 'to' : 'from'} Prima Home): ${why}`,
    });
    return { ok: true };
  }
}

function words(reason: unknown): string {
  const s = typeof reason === 'string' ? reason.trim() : '';
  if (s.length < 5 || s.length > 500) throw new BadRequest('Give a reason (5 to 500 characters).');
  return s;
}

function hhmm(t: IsoDateTime): string {
  const d = fromMs(toMs(t));
  const h = Number(d.slice(11, 13));
  const m = d.slice(14, 16);
  return `${((h + 11) % 12) + 1}:${m} ${h < 12 ? 'AM' : 'PM'}`;
}

export interface ReconcileAnswer {
  date: IsoDate;
  siteId: Id;
  received: Record<string, { count: number; messageIds: string[] }>;
  sent: Record<string, { count: number; messageIds: string[] }>;
}

export interface HeldItem {
  id: Id;
  way: 'in' | 'out';
  kind: string;
  subjectId: string;
  revision: number;
  at: IsoDateTime;
  reason: string;
}

export interface SiteLinkView {
  installed: boolean;
  on: boolean;
  siteId: Id;
  link: {
    lastInAt: IsoDateTime | null;
    lastOutAt: IsoDateTime | null;
    lastOutOk: boolean | null;
    inLate: boolean;
    outLate: boolean;
    words: string;
  } | null;
  held: HeldItem[];
  /** Messages Prima Home sent whose part Prima Secure has not built yet: kept, applied once it is. */
  waitingOnPrimaHome: number;
  compare: PrimaHomeLinkState['lastCompare'];
  message: string | null;
}
