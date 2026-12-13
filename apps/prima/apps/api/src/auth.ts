import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import {
  RULES,
  accessClosed,
  dateOf,
  fromMs,
  inPilot,
  rolloutAdmits,
  rolloutsOn,
  type User,
  inFinanceRollout,
  checkWebSession,
  WEB_SESSION_ID,
  WEB_SESSION_MESSAGES,
  type WebSession,
  type SignInCheck as HrSignInCheck,
  linkRefusal,
  type SiteDeviceLink,
} from '@prima/core';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import { Db } from './db';
import {
  EntraTokenError,
  entraConfig,
  microsoftKeys,
  verifyEntraSignInTime,
  verifyEntraToken,
  type EntraConfig,
  type EntraIdentity,
  type KeySource,
} from './entra';
import { leadershipOnboardingPermits } from './arisha-pilot';
import { isOfficeCall, verifyOffice, type OfficeCall } from './office';
import { GUARD_TOKEN_PREFIX, guardPhoneConfig, verifyGuardToken } from './guard-phone';
import { SITE_DEVICE_TOKEN_PREFIX, siteDeviceConfig, verifySiteDeviceToken } from './site-device';
import { applyOfficeViewAs, applyViewAs, viewAsAsked } from './view-as';
import { choosePost, manyPostsAllowed } from './posts';

// Office staff sign in with Microsoft Entra ID (entra.ts). The HMAC tokens below are for development and the test
// build only, and are accepted only while ALLOW_DEV_LOGIN=true. Shared site devices use enrolment plus PIN (plan 6.4).

const TOKEN_TTL_MS = 12 * 3_600_000;

function secret(): string {
  const s = process.env.DEV_TOKEN_SECRET;
  if (!s) throw new Error('DEV_TOKEN_SECRET is not set');
  return s;
}

function sign(payload: string): string {
  return createHmac('sha256', secret()).update(payload).digest('base64url');
}

export function issueToken(userId: string, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ sub: userId, exp: now + TOKEN_TTL_MS })).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

export function verifyToken(token: string, now = Date.now()): string | null {
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const want = Buffer.from(sign(payload));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const body = JSON.parse(Buffer.from(payload, 'base64url').toString()) as { sub: string; exp: number };
    return body.exp > now ? body.sub : null;
  } catch {
    return null;
  }
}

export interface AuthedRequest extends Request {
  userId?: string;
  /** Set when the Agentic Office made this call (P66): who it named and whether a person or an AI acted. */
  office?: OfficeCall;
  /** Set only for a guard's own phone token (guard-phone.ts): the open sign-in session it belongs to. */
  guardSessionId?: string;
  /** This browser tab's signed-in-computer line (rule WEB-IDLE-LOCK), when the tab sent one. */
  webSessionId?: string;
}

/** Whether module web-sessions-v1 is applied; checked at most once a minute. */
let webSessionsTable: { ok: boolean; at: number } | null = null;
async function webSessionsOn(db: Db): Promise<boolean> {
  if (webSessionsTable && Date.now() - webSessionsTable.at < 60_000) return webSessionsTable.ok;
  const r = await db.pool.query(`SELECT to_regclass($1) IS NOT NULL AS ok`, ['prima.web_sessions']);
  webSessionsTable = { ok: r?.rows?.[0]?.ok === true, at: Date.now() };
  return webSessionsTable.ok;
}
export function resetWebSessionsCache(): void {
  webSessionsTable = null;
  signInChecksTable = null;
}

/** Whether module sign-in-checks-v1 is applied; checked at most once a minute. */
let signInChecksTable: { ok: boolean; at: number } | null = null;
async function signInChecksOn(db: Db): Promise<boolean> {
  if (signInChecksTable && Date.now() - signInChecksTable.at < 60_000) return signInChecksTable.ok;
  const r = await db.pool.query(`SELECT to_regclass($1) IS NOT NULL AS ok`, ['prima.sign_in_checks']);
  signInChecksTable = { ok: r?.rows?.[0]?.ok === true, at: Date.now() };
  return signInChecksTable.ok;
}

/**
 * The Microsoft sign-in check (rule SIGNIN-CHECK, Fauzan 1 Dec 2026) is enforced only when SIGNIN_CHECK=on, Microsoft
 * sign-in is set up and module sign-in-checks-v1 is applied. Off, nothing changes.
 */
export function signInCheckSwitch(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.SIGNIN_CHECK === 'on';
}

const header1 = (req: Request, name: string): string => {
  const v = req.headers[name];
  return (Array.isArray(v) ? v[0] : v) ?? '';
};

/**
 * Signed-in computers (Fauzan, 29 Nov 2026; rule WEB-IDLE-LOCK; module web-sessions-v1). The tab's line is started,
 * kept awake by the person's own use, or refused: left alone past the limit, signed out by the person elsewhere, or
 * signed out by the CEO or the IT Manager. A refusal is 401 with code session_locked, so the screen asks for a new
 * Microsoft sign-in with the password. Without the module nothing is checked. A tab that sends no line is let through
 * unless WEB_SESSION_REQUIRED=true (set it once every staff browser runs the current Prima).
 */
export async function webSessionGate(db: Db, req: AuthedRequest, userId: string, known?: User, oid?: string): Promise<void> {
  if (!(await webSessionsOn(db))) return;
  const id = header1(req, 'x-prima-session');
  if (!id) {
    if (process.env.WEB_SESSION_REQUIRED === 'true')
      throw new UnauthorizedException({ message: 'Reload Prima to sign in again.', code: 'session_locked' });
    return;
  }
  if (!WEB_SESSION_ID.test(id)) throw new UnauthorizedException({ message: 'Reload Prima to sign in again.', code: 'session_locked' });
  const user = known ?? ((await db.pool.query('SELECT data FROM prima.users WHERE id = $1', [userId])).rows[0]?.data as User | undefined);
  if (!user) throw new UnauthorizedException('Sign in again.');
  // The sign-in login (prima_api) may read only users, grants and schema_info; the tab's line is the person's own row
  // under web_sessions_people, so it is read and written as prima_app with app.user_id set, in one transaction.
  const client = await db.pool.connect();
  let c: ReturnType<typeof checkWebSession>;
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE prima_app');
    await client.query(`SELECT set_config('app.user_id', $1, true)`, [user.id]);
    await client.query(`SELECT set_config('app.group_user', 'off', true)`);
    const existing =
      ((await client.query('SELECT data FROM prima.web_sessions WHERE id = $1', [id])).rows[0]?.data as WebSession | undefined) ?? null;
    // HR's idle lock and Microsoft sign-in check for this person (module sign-in-checks-v1), read as the person.
    const checks = await signInChecksOn(db);
    const setting = checks
      ? (((await client.query('SELECT data FROM prima.sign_in_checks WHERE id = $1', [user.id])).rows[0]?.data as
          HrSignInCheck | undefined) ?? null)
      : null;
    let signedInMs: number | null | undefined;
    const setup = entraSetup();
    if (checks && oid && setup && signInCheckSwitch()) {
      signedInMs = null;
      // A new tab line proves when the person last signed in with the password, from the web app's ID token.
      if (!existing) {
        const idToken = header1(req, 'x-prima-id-token');
        if (idToken) signedInMs = await verifyEntraSignInTime(idToken, oid, setup.cfg, setup.keys).catch(() => null);
      }
    }
    c = checkWebSession({
      existing,
      user,
      id,
      label: header1(req, 'x-prima-device'),
      idleSeconds: Number(header1(req, 'x-prima-idle')),
      nowMs: Date.now(),
      setting,
      ...(signedInMs !== undefined ? { signedInMs } : {}),
    });
    if (c.kind === 'new') {
      const ins = await client.query(
        'INSERT INTO prima.web_sessions (id, company_id, data) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING',
        [id, c.session.companyId, c.session],
      );
      // A line id already held by someone else's tab (hidden by the row wall) is never shared.
      if (ins.rowCount === 0) {
        throw new UnauthorizedException({ message: WEB_SESSION_MESSAGES.ended_remotely, code: 'session_locked' });
      }
    } else if (c.patch) {
      await client.query('UPDATE prima.web_sessions SET data = data || $2::jsonb WHERE id = $1', [id, JSON.stringify(c.patch)]);
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
  if (c.kind === 'locked')
    throw new UnauthorizedException({
      message: WEB_SESSION_MESSAGES[c.reason],
      code: c.reason === 'fresh_sign_in' ? 'signin_check' : 'session_locked',
    });
  req.webSessionId = id;
}

/**
 * Whether a guard's own phone may be used at all: the same gates as Microsoft sign-in (no system feed, account not
 * closed, the pilot and leadership-only modes), checked before enrolling, signing in and on every phone request.
 */
export async function guardPhoneAdmits(db: Db, userId: string): Promise<User> {
  const res = await db.pool.query('SELECT data FROM prima.users WHERE id = $1', [userId]);
  const user = res.rows[0]?.data as User | undefined;
  if (!user || user.integration || (user.role !== 'guard' && user.role !== 'supervisor') || !user.personId)
    throw new UnauthorizedException('This phone is not enrolled. Ask the company office for a new code.');
  if (accessClosed(user, dateOf(fromMs(Date.now()))))
    throw new ForbiddenException(`This Prima account was closed from ${user.accessClosedFrom}. If you still work here, ask HR.`);
  // Same pilot gate as every other way in (pilotSignInOnly: the office's PRIMA_SIGNIN_EVERYONE applies here too).
  if (pilotSignInOnly() && !pilotAdmits(user)) throw new ForbiddenException('Guards are not part of the pilot yet.');
  if (!leadershipOnboardingPermits(user)) throw new ForbiddenException('Prima is in leadership-only onboarding mode.');
  return user;
}

/**
 * Whether a site phone's device account may be used at all (site-device.ts): a site_device account for one site, not
 * closed, and past the pilot (rollout site_devices) and leadership-only modes. Checked when the phone opens a session
 * and on every request.
 */
export async function siteDeviceAdmits(db: Db, userId: string): Promise<User> {
  const res = await db.pool.query('SELECT data FROM prima.users WHERE id = $1', [userId]);
  const user = res.rows[0]?.data as User | undefined;
  if (!user || user.integration || user.role !== 'site_device' || (user.siteIds ?? []).length !== 1)
    throw new UnauthorizedException('This phone is not set up. Ask the OM for a new device code.');
  if (accessClosed(user, dateOf(fromMs(Date.now())))) throw new ForbiddenException('This site phone account was closed. Ask IT.');
  if (RULES.pilot.value.on && !pilotAdmits(user)) throw new ForbiddenException('Site phones are not part of the pilot yet.');
  if (!leadershipOnboardingPermits(user)) throw new ForbiddenException('Prima is in leadership-only onboarding mode.');
  return user;
}

/** The phone's line must still be set up (not cut off); its last-seen time is touched at most every few minutes. */
export async function siteDeviceLineOpen(db: Db, userId: string, linkId: string): Promise<void> {
  const every = RULES.siteDeviceLink.value.seenEveryMinutes * 60_000;
  const refusal = await db.asSiteDeviceLink(
    linkId,
    async (store) => {
      const l = (await store.get('siteDeviceLinks', linkId)) as SiteDeviceLink | undefined;
      const why = linkRefusal(l, userId);
      if (!why && l && (!l.lastSeenAt || Date.now() - Date.parse(l.lastSeenAt) > every))
        await store.update('siteDeviceLinks', linkId, { lastSeenAt: fromMs(Date.now()) });
      return why;
    },
    userId,
  );
  if (refusal) throw new UnauthorizedException(refusal);
}

/** Request-local assertion, minted only after Microsoft verification AND Prima identity linking. */
export interface VerifiedEntraAssertion {
  readonly userId: string;
  readonly oid: string;
  readonly tenantId: string;
  readonly accessToken: string;
}
const verifiedEntraAssertions = new WeakMap<object, VerifiedEntraAssertion>();
export function verifiedEntraAssertion(request: object): VerifiedEntraAssertion | null {
  return verifiedEntraAssertions.get(request) ?? null;
}

export function devLoginOn(): boolean {
  return process.env.ALLOW_DEV_LOGIN === 'true';
}

let entra: { cfg: EntraConfig; keys: KeySource } | null | undefined;

/** The Entra settings and Microsoft's key source, read once from the environment. Tests may swap the key source. */
export function entraSetup(keys?: KeySource): { cfg: EntraConfig; keys: KeySource } | null {
  if (entra === undefined || keys) {
    const cfg = entraConfig();
    entra = cfg ? { cfg, keys: keys ?? microsoftKeys(cfg.tenantId) } : null;
  }
  return entra;
}

/** Forget the cached settings (tests change the environment). */
export function resetEntraSetup(): void {
  entra = undefined;
}

/** Whether IT or HR linked an extra post to this Microsoft account in the app (false before module extra-posts-v1). */
async function linkedInApp(db: Db, oid: string): Promise<boolean> {
  try {
    const r = await db.pool.query(`SELECT prima.extra_post_shared($1) AS ok`, [oid]);
    return r.rows[0]?.ok === true;
  } catch (e) {
    if ((e as { code?: string }).code === '42883') return false;
    throw e;
  }
}

/**
 * The Prima staff record a verified Microsoft account is linked to. Linking is by object ID only (User.entraOid,
 * recorded by IT); an unlinked account, a system feed or someone outside the pilot is refused.
 */
export async function userForEntra(db: Db, who: EntraIdentity, req?: Request): Promise<User> {
  const res = await db.pool.query(`SELECT data FROM prima.users WHERE lower(data->>'entraOid') = $1`, [who.oid]);
  if (res.rowCount === 0)
    throw new ForbiddenException(`This Microsoft account is not linked to a Prima staff record yet. Ask IT to link account ID ${who.oid}.`);
  // Post switch (posts.ts): a View as account on staging, or one the owner lists in SHARED_SIGN_IN_OIDS, may hold several
  // posts (at most MAX_POSTS), and so may one IT or HR linked in Accounts and access (module extra-posts-v1); anyone
  // else is refused.
  const extra = res.rowCount! > 1 && (await linkedInApp(db, who.oid));
  const user =
    res.rowCount === 1
      ? (res.rows[0].data as User)
      : choosePost(
          req,
          res.rows.map((r) => r.data as User),
          who.oid,
          extra,
        );
  if (!user)
    throw new ForbiddenException(
      req && manyPostsAllowed(who.oid, extra)
        ? 'Choose one of your own posts.'
        : 'This Microsoft account is linked to more than one staff record. IT must fix the link before you can sign in.',
    );
  return admitted(user);
}

/** The sign-in rules every way in applies, before anything is shown: no system feed, no closed account, the pilot. */
function admitted(user: User): User {
  if (user.integration) throw new ForbiddenException('A system feed cannot sign in to screens.');
  // Offboarding: a closed account is refused before anything else is checked or shown.
  if (accessClosed(user, dateOf(fromMs(Date.now()))))
    throw new ForbiddenException(`This Prima account was closed from ${user.accessClosedFrom}. If you still work here, ask HR.`);
  if (pilotSignInOnly() && !pilotAdmits(user)) throw new ForbiddenException('You are not part of the pilot yet.');
  if (!leadershipOnboardingPermits(user)) throw new ForbiddenException('Prima is in leadership-only onboarding mode.');
  return user;
}

/**
 * Who may sign in while the IT pilot is on: pilot users, plus the people of every department rollout the CEO has
 * started (PRIMA_ROLLOUTS, see packages/core/src/rollouts.ts). A department adds itself with registerRollout() in its
 * own module; this function does not change per department.
 */
export function pilotAdmits(user: User, env: Record<string, string | undefined> = process.env): boolean {
  return inPilot(user) || rolloutAdmits(user, rolloutsOn(env));
}

/** The one sign-in check of a request (Arisha review, 3 Nov 2026): run once, shared by the rate limit and AuthGuard. */
export type SignInCheck =
  | { kind: 'none' }
  | { kind: 'entra'; who: EntraIdentity; token: string }
  | { kind: 'dev'; userId: string }
  | { kind: 'invalid'; microsoft: boolean }
  | { kind: 'unavailable' };
const signInChecks = new WeakMap<object, { header: string; check: Promise<SignInCheck> }>();
const MAX_AUTH_HEADER = 8192;

async function runSignInCheck(header: string): Promise<SignInCheck> {
  if (header.length > MAX_AUTH_HEADER) return { kind: 'invalid', microsoft: false };
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return { kind: 'none' };
  const setup = entraSetup();
  if (setup && token.split('.').length === 3) {
    try {
      return { kind: 'entra', who: await verifyEntraToken(token, setup.cfg, setup.keys), token };
    } catch (e) {
      if (e instanceof EntraTokenError) return { kind: 'invalid', microsoft: true };
      // Microsoft's signing keys could not be fetched: a passing outage, not the person's fault. No token is logged.
      console.error(`Microsoft sign-in check failed: ${(e as Error).message}`);
      return { kind: 'unavailable' };
    }
  }
  const userId = devLoginOn() && process.env.DEV_TOKEN_SECRET ? verifyToken(token) : null;
  return userId ? { kind: 'dev', userId } : { kind: 'invalid', microsoft: false };
}

/** The request's sign-in check: verified at most once per request, whoever asks first. */
export function signInCheck(req: object, header: string): Promise<SignInCheck> {
  const had = signInChecks.get(req);
  if (had && had.header === header) return had.check;
  const check = runSignInCheck(header);
  signInChecks.set(req, { header, check });
  return check;
}

/**
 * Who a request is for the rate limit (security.ts): a verified Microsoft sign-in or a verified development token,
 * otherwise null. The same check is reused by AuthGuard, so a request is never verified twice.
 */
export async function rateIdentity(header: string, req: object = {}): Promise<string | null> {
  const c = await signInCheck(req, header);
  return c.kind === 'entra' ? `entra:${c.who.tid}:${c.who.oid}` : c.kind === 'dev' ? `dev:${c.userId}` : null;
}

/**
 * Whether only the pilot group may sign in. PRIMA_SIGNIN_EVERYONE=true (the Agentic Office, P68: everyone opens Prima
 * from their office sign-in) lets every linked staff record in; the pilot's own workflow rules are unchanged.
 */
export function pilotSignInOnly(env: NodeJS.ProcessEnv = process.env): boolean {
  return RULES.pilot.value.on && env.PRIMA_SIGNIN_EVERYONE !== 'true';
}

/** The staff record the Agentic Office named on a verified call (office.ts), under the same sign-in rules. */
export async function userForOffice(db: Db, userId: string): Promise<User> {
  const res = await db.pool.query(`SELECT data FROM prima.users WHERE id = $1`, [userId]);
  if (res.rowCount !== 1)
    throw new ForbiddenException(
      'This office account is linked to a Prima staff record that no longer exists. Ask the office owner to link it again.',
    );
  return admitted(res.rows[0].data as User);
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private db: Db) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    // Never trust a header/body property or a reused development request as an OBO assertion.
    verifiedEntraAssertions.delete(req);
    delete req.office;
    req.guardSessionId = undefined;
    req.webSessionId = undefined;
    // The Agentic Office (office.ts): a signed call naming a staff record. Once the headers are present the call
    // must verify; it never falls through to another way in.
    if (isOfficeCall(req.headers as Record<string, unknown>)) {
      const call = verifyOffice(
        req.headers as Record<string, unknown>,
        req.method,
        req.originalUrl,
        (req as AuthedRequest & { rawBody?: Buffer }).rawBody,
      );
      // A system call (no person) only lists staff for linking (OfficeController), never a screen or a record.
      if (!call || call.via === 'system') throw new UnauthorizedException('Open Prima from the office again.');
      const officeUser = await userForOffice(this.db, call.user);
      req.office = call;
      // P187: the office's system developer looking at Prima as someone else (read only, audited; view-as.ts).
      req.userId = await applyOfficeViewAs(this.db, req, officeUser);
      return true;
    }
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    // A guard's own phone (GUARD_PHONE=on): the signed token, then the session must still be open in the database.
    if (token.startsWith(GUARD_TOKEN_PREFIX)) {
      if (viewAsAsked(req)) throw new ForbiddenException('View as needs a Microsoft sign-in.');
      const gp = guardPhoneConfig();
      const who = gp.on && gp.secret ? verifyGuardToken(gp.secret, token) : null;
      if (!who) throw new UnauthorizedException('Sign in again on your phone.');
      // Read as the guard under the walls: the sign-in login itself has no rights on this table (staging, 1 Dec 2026).
      const s = await this.db.guardPhoneSession(who.sessionId, who.userId);
      if (!s || s.userId !== who.userId || s.endedAt || !s.expiresAt || Date.parse(s.expiresAt) <= Date.now())
        throw new UnauthorizedException('Sign in again on your phone.');
      await guardPhoneAdmits(this.db, who.userId);
      req.userId = who.userId;
      req.guardSessionId = who.sessionId;
      return true;
    }
    // A shared site phone (SITE_DEVICE_SIGNIN=on): the signed session token, then its line must still be set up.
    if (token.startsWith(SITE_DEVICE_TOKEN_PREFIX)) {
      if (viewAsAsked(req)) throw new ForbiddenException('View as needs a Microsoft sign-in.');
      const sd = siteDeviceConfig();
      const who = sd.on && sd.secret ? verifySiteDeviceToken(sd.secret, token) : null;
      if (!who) throw new UnauthorizedException('Open the site phone again.');
      await siteDeviceAdmits(this.db, who.userId);
      await siteDeviceLineOpen(this.db, who.userId, who.linkId);
      req.userId = who.userId;
      return true;
    }
    const c = await signInCheck(req, header);
    if (c.kind === 'unavailable')
      throw new ServiceUnavailableException('Microsoft sign-in cannot be checked right now. Try again in a minute.');
    if (c.kind === 'invalid' && c.microsoft) throw new UnauthorizedException('Sign in again with Microsoft.');
    if (c.kind === 'entra') {
      const user = await userForEntra(this.db, c.who, req);
      await webSessionGate(this.db, req, user.id, user, c.who.oid);
      // Staging View as (view-as.ts): a listed viewer may read as another person; read only, logged, no Microsoft
      // assertion for the person viewed.
      const runAs = await applyViewAs(this.db, req, user, c.who.oid);
      req.userId = runAs;
      if (runAs === user.id)
        verifiedEntraAssertions.set(req, Object.freeze({ userId: req.userId, oid: c.who.oid, tenantId: c.who.tid, accessToken: c.token }));
      return true;
    }
    if (c.kind !== 'dev') throw new UnauthorizedException('Sign in again.');
    if (viewAsAsked(req)) throw new ForbiddenException('View as needs a Microsoft sign-in.');
    const userId = c.userId;
    if (process.env.LEADERSHIP_ONBOARDING_ONLY === 'true') {
      const user = await this.db.asUser(userId, async (_svc, u) => u);
      if (!leadershipOnboardingPermits(user)) throw new ForbiddenException('Prima is in leadership-only onboarding mode.');
    }
    await webSessionGate(this.db, req, userId);
    req.userId = userId;
    return true;
  }
}

/** This request's signed-in-computer line, or null (no module, or the tab sent none). */
export const WebSessionId = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): string | null => ctx.switchToHttp().getRequest<AuthedRequest>().webSessionId ?? null,
);

/** The guard phone session of this request; refused when the request did not come from a signed-in guard phone. */
export const GuardSession = createParamDecorator((_: unknown, ctx: ExecutionContext): string => {
  const id = ctx.switchToHttp().getRequest<AuthedRequest>().guardSessionId;
  if (!id) throw new ForbiddenException('This is for a guard signed in on their own phone.');
  return id;
});

export const UserId = createParamDecorator((_: unknown, ctx: ExecutionContext): string => {
  return ctx.switchToHttp().getRequest<AuthedRequest>().userId!;
});

/**
 * The JA Group app feed (Fauzan, 26 Oct 2026). Each call carries the API key, a timestamp and an HMAC-SHA256 signature
 * of "timestamp.body" made with a separate signing secret. Both secrets come from the environment, never from code;
 * calls older than 5 minutes are refused so a captured call cannot be replayed later.
 */
const FEED_SKEW_MS = 5 * 60_000;

function same(a: string, b: string): boolean {
  const x = createHash('sha256').update(a).digest();
  const y = createHash('sha256').update(b).digest();
  return timingSafeEqual(x, y);
}

export function verifyFeed(
  headers: Record<string, unknown>,
  rawBody: Buffer | undefined,
  now = Date.now(),
  feed: 'JA' | 'DOOR' | 'PLANNER' | 'ANALYTICS' | 'INHOUSE' = 'JA',
): boolean {
  const key = process.env[`${feed}_API_KEY`];
  const secret = process.env[`${feed}_SIGNING_SECRET`];
  if (!key || !secret || !rawBody) return false;
  const got = String(headers['x-api-key'] ?? '');
  const ts = String(headers['x-timestamp'] ?? '');
  const sig = String(headers['x-signature'] ?? '');
  const t = Date.parse(ts);
  if (!got || !sig || Number.isNaN(t) || Math.abs(now - t) > FEED_SKEW_MS) return false;
  const want = createHmac('sha256', secret).update(`${ts}.`).update(rawBody).digest('hex');
  return same(got, key) && same(sig.toLowerCase(), want);
}

@Injectable()
export class FeedGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request & { rawBody?: Buffer }>();
    if (!verifyFeed(req.headers as Record<string, unknown>, req.rawBody))
      throw new UnauthorizedException('Feed key or signature not valid.');
    return true;
  }
}

/** The office door feed: the same signed calls as the JA feed, with DOOR_API_KEY and DOOR_SIGNING_SECRET from the environment. */
@Injectable()
export class DoorFeedGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request & { rawBody?: Buffer }>();
    if (!verifyFeed(req.headers as Record<string, unknown>, req.rawBody, Date.now(), 'DOOR'))
      throw new UnauthorizedException('Feed key or signature not valid.');
    return true;
  }
}

/** The CCTV and sensor analytics feed: the same signed calls, with ANALYTICS_API_KEY and ANALYTICS_SIGNING_SECRET. */
@Injectable()
export class AnalyticsFeedGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request & { rawBody?: Buffer }>();
    if (!verifyFeed(req.headers as Record<string, unknown>, req.rawBody, Date.now(), 'ANALYTICS'))
      throw new UnauthorizedException('Feed key or signature not valid.');
    return true;
  }
}

/** The in-house records server: the same signed calls, with INHOUSE_API_KEY and INHOUSE_SIGNING_SECRET. */
@Injectable()
export class InhouseFeedGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request & { rawBody?: Buffer }>();
    if (!verifyFeed(req.headers as Record<string, unknown>, req.rawBody, Date.now(), 'INHOUSE'))
      throw new UnauthorizedException('Feed key or signature not valid.');
    return true;
  }
}

/** The Microsoft Planner feed: the same signed calls, with PLANNER_API_KEY and PLANNER_SIGNING_SECRET from the environment. */
@Injectable()
export class PlannerFeedGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request & { rawBody?: Buffer }>();
    if (!verifyFeed(req.headers as Record<string, unknown>, req.rawBody, Date.now(), 'PLANNER'))
      throw new UnauthorizedException('Feed key or signature not valid.');
    return true;
  }
}

/**
 * The Agentic Office itself (office.ts, via "system"): only for OfficeController, which lists staff records so the
 * office can link its people. A person's or an AI's call is refused here.
 */
@Injectable()
export class OfficeSystemGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request & { rawBody?: Buffer }>();
    const call = verifyOffice(req.headers as Record<string, unknown>, req.method, req.originalUrl, req.rawBody);
    if (!call || call.via !== 'system') throw new UnauthorizedException('Only the Agentic Office may ask this.');
    return true;
  }
}
