import { BadRequestException, Injectable, OnModuleDestroy } from '@nestjs/common';
import {
  AccessClosed,
  DEMO_PIN_KEY,
  PrimaService,
  accessClosed,
  dataWalls,
  dateOf,
  fromMs,
  isGroupRole,
  pinKeeper,
  tenantCompanyIds,
  RefusedAfterSave,
  type AuthorityGrant,
  type PinKeeper,
  type User,
  type Store,
  orgLinksEnabled,
  withOrgLinks,
  withFinPayments,
  withRunCompanies,
  overlayOne,
  withActing,
  type ActingHead,
  GROUP_EMPLOYER_ID,
  idLinker,
  type IdLinker,
} from '@prima/core';
import { Pool } from 'pg';
import { PgStore, TABLE } from './pg-store';
import { withReadSnapshots } from './read-cache';
import { ownRecordCompanyIds } from './office-accounts';
import { FileStore, archiveDiskFromEnv, fileBackendFromEnv } from './file-store';
import { BackendArchiveBytes } from './archive-bytes';
import { migrationSha } from './schema';
import { timeQueries, timedConnect } from './server-timing';
import { readOnlyRequest } from './view-as';
import { ethicsGate } from './ethics-gate';
import { primaHomeConfig } from './primahome-link';
import { GraphPlannerGateway, plannerGraphConfiguration } from './planner-graph';
import { LiveJobAdPublisher, jobAdsConfiguration } from './job-ads-publish';

export function nowMyt(): string {
  return fromMs(Date.now());
}

/**
 * The key for staff PIN hashes (pin.ts): PIN_PEPPER, a Key Vault secret of 32+ characters. In production a missing,
 * short or test key switches PIN checks off (refused with a clear message) instead of weakening them. Local runs and
 * tests use the test key, which the mock data was hashed with.
 */
/**
 * The key for the group employment history links (staff-history.ts): the same Key Vault secret as the PINs, under its
 * own label. In production the test key is refused, so linking is off (and says so) until IT sets PIN_PEPPER.
 */
export function apiIdLinker(env: NodeJS.ProcessEnv = process.env): IdLinker {
  const key = env.PIN_PEPPER;
  if (env.NODE_ENV === 'production') return idLinker(key && key !== DEMO_PIN_KEY ? key : null);
  return idLinker(key || DEMO_PIN_KEY);
}

export function apiPinKeeper(env: NodeJS.ProcessEnv = process.env): PinKeeper {
  const key = env.PIN_PEPPER;
  if (env.NODE_ENV === 'production') return pinKeeper(key && key !== DEMO_PIN_KEY ? key : null);
  return pinKeeper(key || DEMO_PIN_KEY);
}

/**
 * The group's SharePoint host names that proof links must point at (proof-link.ts), from SHAREPOINT_PROOF_HOSTS as a
 * comma-separated list such as `<tenant>.sharepoint.com`. Unset accepts any company SharePoint host; a malformed entry
 * is dropped, never widened. Recording a link never contacts Microsoft.
 */
export function apiProofLinkHosts(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = (env.SHAREPOINT_PROOF_HOSTS ?? '').trim();
  if (!raw) return [];
  const hosts = raw
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter((h) => /^[a-z0-9][a-z0-9-]{0,62}\.sharepoint\.com$/.test(h) && !h.endsWith('-my.sharepoint.com'));
  // Set but with no usable host: refuse every link rather than fall back to any host.
  return hosts.length ? hosts : ['no-approved-host.invalid'];
}

/**
 * The in-house server's public key, which site devices seal full visitor details with (Fauzan, 6 Nov 2026). Only a
 * public key: the private key stays on the in-house server. INHOUSE_PUBLIC_KEY_JWK holds the RSA-OAEP-256 key as JSON
 * and INHOUSE_KEY_ID its name. Missing or not valid means null: devices then warn that the full ID is not kept.
 */
export function apiInhouseKey(env: NodeJS.ProcessEnv = process.env): PrimaService['inhouseKey'] {
  const raw = env.INHOUSE_PUBLIC_KEY_JWK;
  const keyId = env.INHOUSE_KEY_ID;
  if (!raw || !keyId || !/^[A-Za-z0-9._-]{1,80}$/.test(keyId)) return null;
  try {
    const j = JSON.parse(raw) as { kty?: string; n?: string; e?: string };
    // Never accept a private key here by mistake.
    if (j.kty !== 'RSA' || !j.n || !j.e || 'd' in j || 'p' in j) return null;
    return { keyId, jwk: { kty: 'RSA', n: j.n, e: j.e, alg: 'RSA-OAEP-256', ext: true, key_ops: ['encrypt'] } };
  } catch {
    return null;
  }
}

@Injectable()
export class Db implements OnModuleDestroy {
  readonly pool = makePool();
  readonly pins = apiPinKeeper();
  readonly proofLinkHosts = apiProofLinkHosts();
  /** Cloud file storage for app-captured photos and proof; null while FILE_STORE is off (the default). */
  readonly files: FileStore | null = (() => {
    const backend = fileBackendFromEnv();
    return backend ? new FileStore(backend) : null;
  })();
  /** The data and file manager's bytes: the same file storage; null while FILE_STORE is off. */
  readonly archiveBytes = this.files
    ? new BackendArchiveBytes(this.files.backend)
    : (() => {
        // Office (P129): the server's own disk when there is no cloud storage (ARCHIVE_DISK_DIR).
        const disk = archiveDiskFromEnv();
        return disk ? new BackendArchiveBytes(disk) : null;
      })();
  readonly idLinks = apiIdLinker();
  /** PRIMA_ORG_LINKS=true, read once at start (org-links.ts); off by default. */
  readonly orgLinks = orgLinksEnabled(process.env);
  readonly inhouseKey = apiInhouseKey();
  /** Prima to Planner sender (step 7): the stand-in stays unless PLANNER_OUT_ENABLED=true with every setting given. */
  readonly planner = (() => {
    const cfg = plannerGraphConfiguration(process.env);
    return cfg ? new GraphPlannerGateway(cfg) : null;
  })();
  /** Job posts to the companies' Facebook and LinkedIn pages: off unless JOB_ADS_PUBLISH=true with page keys. */
  readonly jobAds = (() => {
    const cfg = jobAdsConfiguration(process.env);
    return cfg ? new LiveJobAdPublisher(cfg) : null;
  })();

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }

  /**
   * P148d: home builds running now, by person, company asked for and day. When Prima opens, the home screen and the alert
   * bell (whose list is the home's to-do list for leaders and managers) asked for the same build at the same moment, and
   * on a busy group home each cost over a second. The later request now waits for the running build and gets its own
   * copy; nothing is kept once the build ends, so the next request builds afresh. A build that fails is not shared: the
   * waiting request builds its own.
   */
  private readonly homesBuilding = new Map<string, Promise<unknown>>();
  shareHome<T>(key: string, build: () => Promise<T>): Promise<T> {
    const running = this.homesBuilding.get(key) as Promise<T> | undefined;
    if (running)
      return running.then(
        (h) => structuredClone(h),
        () => build(),
      );
    const mine = build();
    this.homesBuilding.set(key, mine);
    const done = () => {
      if (this.homesBuilding.get(key) === mine) this.homesBuilding.delete(key);
    };
    mine.then(done, done);
    return mine;
  }

  /**
   * Run one request as a user. The user and their grants are read first; then the
   * transaction drops to the prima_app role with app.company_ids set, so row-level
   * security, not only application code, keeps each company's records apart. app.walls
   * carries the department walls the person passes (access.ts dataWalls), for the
   * group-wide department tables. A closed account (offboarding) is refused here, so no
   * route can serve a leaver whatever way they signed in.
   */
  async asUser<R>(
    userId: string,
    fn: (svc: PrimaService, user: User, store: Store) => Promise<R>,
    clock: () => string = nowMyt,
  ): Promise<R> {
    // P148d: counted for the Server-Timing header (server-timing.ts); the connection itself is unchanged.
    const client = timeQueries(await timedConnect(() => this.pool.connect()));
    try {
      // A staging View as request (view-as.ts) can read only, whatever the route does.
      await client.query(readOnlyRequest() ? 'BEGIN READ ONLY' : 'BEGIN');
      const u = await client.query('SELECT data FROM prima.users WHERE id = $1', [userId]);
      if (u.rowCount === 0) throw new UnknownUser();
      const stored = u.rows[0].data as User;
      if (accessClosed(stored, dateOf(clock()))) throw new AccessClosed(stored.accessClosedFrom!);
      const g = await client.query('SELECT data FROM prima.grants WHERE data->>$1 = $2', ['userId', userId]);
      const grants = g.rows.map((r) => r.data as AuthorityGrant);
      // Acting head (Fauzan, 29 Nov 2026; module five-gaps-v1): a line a head named for this person, read before the
      // walls so the acting person carries the head's job fields for the dates. Before the module is installed, nothing.
      // The sign-in login (prima_api) may read only users, grants and schema_info, so the line is read as prima_app:
      // only the person's own lines (acting_heads_people), in their own companies or the group employer's.
      await client.query('SET LOCAL ROLE prima_app');
      const actingTable = await client.query(`SELECT to_regclass('prima.acting_heads') IS NOT NULL AS ok`);
      let actingLines: ActingHead[] = [];
      if (actingTable.rows[0]?.ok) {
        const own = [...new Set([...(stored.companyIds ?? []), GROUP_EMPLOYER_ID])];
        await client.query(`SELECT set_config('app.company_ids', $1, true)`, [own.join(',')]);
        await client.query(`SELECT set_config('app.user_id', $1, true)`, [userId]);
        await client.query(`SELECT set_config('app.group_user', 'off', true)`);
        actingLines = (
          await client.query(`SELECT data FROM prima.acting_heads WHERE data->>'actingId' = $1 AND data->'ended' = 'null'::jsonb`, [userId])
        ).rows.map((r) => r.data as ActingHead);
      }
      const pgStore = new PgStore(client);
      // The org chart's named heads and lines (module org-lines-v1) are part of who the person is for this request,
      // so department walls (e.g. a named head's shared logins) follow them. Readable to the app role before any wall.
      const orgLines = (await pgStore.hasTable('orgLines')) ? await pgStore.list('orgLines') : [];
      const user = withActing(
        await overlayOne(withRunCompanies(stored, await pgStore.list('companyRunLinks')), orgLines, dateOf(clock()), (id) =>
          pgStore.get('users', id),
        ),
        actingLines,
        dateOf(clock()),
      );
      // P109: an office account of central staff also reaches its own staff record in a licensed company (office-accounts.ts).
      const companies = [...new Set([...tenantCompanyIds(user, grants, dateOf(clock())), ...ownRecordCompanyIds(user)])];
      // P148d: the five request settings in one round trip (they were five); the same values, set for this transaction.
      await client.query(
        `SELECT set_config('app.company_ids', $1, true), set_config('app.user_id', $2, true), set_config('app.user_role', $3, true), set_config('app.group_user', $4, true), set_config('app.walls', $5, true)`,
        [companies.join(','), user.id, user.role, isGroupRole(user) ? 'on' : 'off', dataWalls(user).join(',')],
      );
      // Hand-overs between departments ride the audit log in this same transaction, when switched on.
      // P83: per-request read snapshots (read-cache.ts): one query per table instead of one per company.
      const reads = process.env.PRIMA_READ_SNAPSHOTS === 'false' ? pgStore : withReadSnapshots(pgStore, client, (t) => TABLE[t], user.id);
      const fileStore = this.files ? this.files.wrap(reads) : reads;
      const linked = this.orgLinks ? withOrgLinks(fileStore) : fileStore;
      // Finance payments in their own table (gap B3, module fin-payments-v1), only once the module is installed.
      const store = (await pgStore.hasTable('finPayments')) ? withFinPayments(linked) : linked;
      const svc = new PrimaService(store, clock);
      svc.pins = this.pins;
      svc.archiveBytes = this.archiveBytes;
      svc.inhouseKey = this.inhouseKey;
      svc.idLinks = this.idLinks;
      svc.proofLinkHosts = this.proofLinkHosts;
      svc.teamsApprovals = process.env.TEAMS_APPROVALS_READ === 'true';
      // SQL Account posting link (Build 1): off unless SQL_POSTING_ENABLED=true (CEO's go-ahead). No adapter is installed
      // in this repository; nothing is sent from the API itself.
      // The signed link to Prima Home (docs/prima-home/01): off unless PRIMAHOME_LINK=on.
      const ph = primaHomeConfig();
      svc.primaHomeLinkOn = ph.on;
      svc.primaHomeInKeys = ph.inKeys;
      svc.sqlPostingEnabled = process.env.SQL_POSTING_ENABLED?.trim() === 'true';
      // The office connector (apps/sql-connector) collects the work when its keys are set; it is still off unless
      // SQL_POSTING_ENABLED is on.
      svc.sqlConnector = !!process.env.SQL_CONNECTOR_API_KEY?.trim() && !!process.env.SQL_CONNECTOR_SIGNING_SECRET?.trim();
      svc.teamsServiceOid = process.env.TEAMS_FLOW_SERVICE_OID ?? '';
      svc.homeShare = (key, build) => this.shareHome(key, build);
      if (this.planner) svc.plannerGateway = this.planner;
      if (this.jobAds) svc.jobAdPublisher = this.jobAds;
      // P179r: nothing but signing until the person has signed their ethics declaration (ethics-gate.ts).
      await ethicsGate(svc, user);
      const out = await fn(svc, user, store);
      await client.query('COMMIT');
      return out;
    } catch (e) {
      await client.query(e instanceof RefusedAfterSave ? 'COMMIT' : 'ROLLBACK').catch(async () => {
        await client.query('ROLLBACK').catch(() => undefined);
      });
      throw e;
    } finally {
      client.release();
    }
  }

  /**
   * Run one public report-link request (client-share.ts) inside one company only. There is no user: the transaction
   * drops to prima_app with app.company_ids set to the company named in the signed link, no group access and no
   * department walls, so row-level security limits the page to that company's records whatever the code asks for.
   */
  async asShareLink<R>(companyId: string, fn: (svc: PrimaService, store: Store) => Promise<R>, clock: () => string = nowMyt): Promise<R> {
    const client = timeQueries(await timedConnect(() => this.pool.connect()));
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE prima_app');
      await client.query(`SELECT set_config('app.company_ids', $1, true)`, [companyId]);
      await client.query(`SELECT set_config('app.user_id', $1, true)`, ['client-report-link']);
      await client.query(`SELECT set_config('app.group_user', 'off', true)`);
      await client.query(`SELECT set_config('app.walls', '', true)`);
      // Report PDFs kept in cloud file storage are put back on read, as for staff (client portal A7).
      const store: Store = this.files ? this.files.wrap(new PgStore(client)) : new PgStore(client);
      const svc = new PrimaService(store, clock);
      const out = await fn(svc, store);
      await client.query('COMMIT');
      return out;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  /**
   * A guard phone token's session row, read under the database walls as that guard (guard phone sign-in on staging,
   * 1 Dec 2026). The API's sign-in login may read only users, grants and schema_info, so the row is read as prima_app
   * with app.user_id set to the token's own user: the guard_phone_wall shows a guard only their own sessions. Read only.
   */
  async guardPhoneSession(
    sessionId: string,
    userId: string,
  ): Promise<{ userId?: string; endedAt?: string | null; expiresAt?: string } | undefined> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN READ ONLY');
      await client.query('SET LOCAL ROLE prima_app');
      await client.query(`SELECT set_config('app.user_id', $1, true)`, [userId]);
      await client.query(`SELECT set_config('app.user_role', 'guard', true)`);
      await client.query(`SELECT set_config('app.group_user', 'off', true)`);
      await client.query(`SELECT set_config('app.walls', '', true)`);
      await client.query(`SELECT set_config('app.company_ids', '', true)`);
      const r = await client.query('SELECT data FROM prima.guard_phone_sessions WHERE id = $1', [sessionId]);
      await client.query('COMMIT');
      return r.rows[0]?.data;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  /**
   * Site phone sign-in (site-device-links-v1). Before the phone has a session it is nobody: the transaction drops to
   * prima_app and can read only the one line its code or key names (app.site_device_link). The line's company is set
   * only while the line's own audit entry is written. No department wall, no group access.
   * With a signed-in phone (userId), only that device account's own lines are readable.
   */
  async asSiteDeviceLink<R>(linkId: string, fn: (store: Store) => Promise<R>, userId?: string): Promise<R> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE prima_app');
      const has = await client.query(`SELECT to_regclass('prima.site_device_links') IS NOT NULL AS ok`);
      if (!has.rows[0]?.ok) throw new BadRequestException('Site phone sign-in is not set up on this database yet.');
      await client.query(`SELECT set_config('app.user_id', $1, true)`, [userId ?? 'site-device-link']);
      await client.query(`SELECT set_config('app.group_user', 'off', true)`);
      await client.query(`SELECT set_config('app.walls', '', true)`);
      await client.query(`SELECT set_config('app.site_device_link', $1, true)`, [userId ? '' : linkId]);
      await client.query(`SELECT set_config('app.company_ids', '', true)`);
      const row = (await client.query('SELECT company_id FROM prima.site_device_links WHERE id = $1', [linkId])).rows[0];
      const pg = new PgStore(client);
      // The line's company is opened only for the moment its own audit entry is written, never for reading.
      const store = new Proxy(pg, {
        get(target, prop, receiver) {
          if (prop !== 'audit') return Reflect.get(target, prop, receiver);
          return async (body: Parameters<PgStore['audit']>[0]) => {
            if (!row || body.companyId !== row.company_id)
              throw new BadRequestException('A site phone entry is written only for its own company.');
            await client.query(`SELECT set_config('app.company_ids', $1, true)`, [row.company_id]);
            try {
              return await target.audit(body);
            } finally {
              await client.query(`SELECT set_config('app.company_ids', '', true)`);
            }
          };
        },
      });
      const out = await fn(store);
      await client.query('COMMIT');
      return out;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }
}

function makePool(): Pool {
  const url = process.env.DATABASE_URL;
  if (!url && process.env.NODE_ENV === 'production') throw new Error('DATABASE_URL is not set.');
  const pool = new Pool({
    connectionString: url ?? 'postgres://postgres@localhost:5432/prima',
    max: Number(process.env.DB_POOL_MAX ?? 10),
    // Fail fast instead of hanging a request when the database is away, and let Azure close idle connections.
    connectionTimeoutMillis: 10_000,
    // P83: a new connection costs ~0.4 s on a busy server (password check, role setup); keep them for 10 minutes.
    idleTimeoutMillis: 600_000,
    // No single statement may hold a connection for more than 30 seconds.
    statement_timeout: 30_000,
    idle_in_transaction_session_timeout: 60_000,
  });
  // A connection the server drops while idle (Azure maintenance, failover) must not crash the API: log it and let
  // the pool open a new one.
  pool.on('error', (e) => console.error(`Database connection dropped: ${e.message}`));
  // P83: open a few connections at start, so the first screens after a deploy do not each pay for a new one.
  const warm = Math.min(3, Number(process.env.DB_POOL_MAX ?? 10));
  void Promise.all(
    Array.from({ length: warm }, () =>
      pool.connect().then(
        (c) => c.release(),
        () => undefined,
      ),
    ),
  );
  return pool;
}

/** The login the API must use on Azure: least privilege, made by db-setup.ts. */
export function expectedApiLogin(env: NodeJS.ProcessEnv = process.env): string {
  return env.PRIMA_API_DB_USER || 'prima_api';
}

/**
 * Refuses to run the API as anything stronger than its own restricted login: not a superuser, not able to bypass the
 * company wall, make roles or databases, not the owner of the Prima schema and not able to change it. Run at start-up
 * in production, so a wrong DATABASE_URL (for example the administrator's) stops the API instead of serving.
 */
export async function assertRestrictedLogin(pool: Pick<Pool, 'query'>, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const r = await pool.query(
    `SELECT current_user AS who, r.rolsuper, r.rolbypassrls, r.rolcreaterole, r.rolcreatedb,
            has_schema_privilege(current_user, 'prima', 'CREATE') AS can_create,
            EXISTS (SELECT 1 FROM pg_namespace n WHERE n.nspname = 'prima' AND pg_has_role(current_user, n.nspowner, 'USAGE')) AS owns
       FROM pg_roles r WHERE r.rolname = current_user`,
  );
  const row = r.rows[0];
  const want = expectedApiLogin(env);
  if (!row) throw new Error('The API could not read its own database login.');
  if (row.who !== want) throw new Error(`The API must connect as ${want}, not ${row.who}. Check DATABASE_URL.`);
  if (row.rolsuper || row.rolbypassrls || row.rolcreaterole || row.rolcreatedb || row.can_create || row.owns)
    throw new Error(`The database login ${row.who} has more rights than the API may hold. Run the database setup job again.`);
}

/** The schema version the database was last set up with, and the one this build of the API needs. */
export async function schemaState(pool: Pick<Pool, 'query'>): Promise<{ current: boolean; expected: string; applied: string | null }> {
  const expected = migrationSha();
  const has = await pool.query(`SELECT to_regclass('prima.schema_info') IS NOT NULL AS ok`);
  const applied = has.rows[0].ok
    ? ((await pool.query('SELECT migration_sha256 FROM prima.schema_info WHERE id = 1')).rows[0]?.migration_sha256 ?? null)
    : null;
  return { current: applied === expected, expected, applied };
}

/**
 * Refuses to run on a database whose schema is older than this build expects. Routine deploys never migrate (they hold
 * no administrator rights); the CEO runs the database setup job first (infra/run-db-migration.sh).
 */
export async function assertSchemaCurrent(pool: Pick<Pool, 'query'>): Promise<void> {
  const s = await schemaState(pool);
  if (!s.current)
    throw new Error(
      `The database schema is ${s.applied ? `version ${s.applied.slice(0, 12)}` : 'not marked'}, but this API needs ${s.expected.slice(0, 12)}. Run the database setup job (infra/run-db-migration.sh) first.`,
    );
}

export class UnknownUser extends Error {
  constructor() {
    super('Unknown user');
    this.name = 'UnknownUser';
  }
}
