// Automatic Prima accounts for the Agentic Office (P75). Anyone in the office who opens Prima for the first time, with
// no staff record of their own, gets their own Prima account, made here, with access from their office role. The
// office decides who and which role; this service decides what an office account can ever be:
//  - its id is always `u-off-<office user id>`, and it only ever creates or changes rows with that prefix, never a
//    staff record IT, HR or the clean slate made;
//  - its role is one of OFFICE_ROLES only, its companies must exist, its department is one of OFFICE_DEPARTMENTS;
//  - it never sets leadership, opsTier, integration, entraOid or any other field; a closed account stays closed.
// P92: `relink: true` (the office corrected the person's email or Microsoft link) lets go of the staff record the old
// details found and of any Microsoft account (entraOid) on the account, then finds their record again from the new
// email and name. The account keeps its id, so its Prima history stays the person's. It only ever removes a link.
// Each change goes on Prima's audit chain ('OFFICE_ACCOUNT'), in the same transaction, like entra-link.ts.
//
// P81: with the real staff loaded, most people who open Prima already have an office staff record (a person) but no
// sign-in. The account is then linked to that record, once, so "My details", the staff clock and payroll are theirs:
// the active office record with the same email (any of their mailboxes, case-insensitive), else, with no email match,
// the one record of the same name in the same company that has no email. Never a record another sign-in holds, never
// a guess between two. The central employers (PWVSB, Merdeka Network, Goodwill Empire, Sasa Team) have no company
// record but employ staff, so an account may be made there; it is always central staff (pwvsb_officer), never a
// company's admin role over the central employer's own staff.
// P109 (Fitri, 17 Nov 2026: "Staff: own records only"): the office decides the level, not the linked record. Office
// staff, HODs and the like are asked as pwvsb_officer with no grant: their own staff record (kept linked, in whichever
// company it is), their own clock, leave and claims, and no company screen. Only an office branch manager is asked as
// admin_exec (a company's manager view). Before P109 (P81, the lead's decision of 6 Nov 2026) an account linked to a
// record in a licensed company was made admin_exec whatever the office asked; such an account is brought to what the
// office asks on its next call (audited "was admin_exec"). A record in a central employer is reached only by central
// staff (pwvsb_officer), and a licensed company's own staff are never in a central-only department (hr). Worked out
// again on every call, so it is idempotent and audited. ownRecordCompanyIds() lets the database show a grant-less
// account its own record in a licensed company (db.ts), as a guard's sign-in reaches its own.
//
// Why a separate service: Prima's API login (prima_api) may only read prima.users, by design. Writing sign-in accounts
// needs the schema owner, which never runs inside the API. So this small program holds the owner connection, listens
// only on the internal networks, and does exactly one thing: POST /accounts, signed by the office (office.ts, via
// "system", with OFFICE_SIGNING_SECRET). Anything else is refused.
//   node dist/src/office-accounts.js        (PORT, default 3100; DATABASE_URL = the owner URL)
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { isDeepStrictEqual } from 'node:util';
import { CENTRAL_EMPLOYER_IDS, dateOf, fromMs, isCentralEmployer, postFromJobTitle, type AuthorityGrant, type IsoDate, type User, type UserRole } from '@prima/core';
import { Pool, type PoolClient } from 'pg';
import { officeSecret, verifyOffice } from './office';
import { PgStore } from './pg-store';

export const OFFICE_ACCOUNT_PREFIX = 'u-off-';

/** P191: whether Prima's Staff posts are switched on (module staff-posts-v1): then posts alone decide every role. */
async function postsInstalled(client: PoolClient): Promise<boolean> {
  return (await client.query(`SELECT to_regclass('prima.post_changes') IS NOT NULL AS ok`)).rows[0]?.ok === true;
}

/** P178: whether Prima's Staff posts screen has set or cleared this account's post (the post then decides its access). */
async function postSetInPrima(client: PoolClient, id: string): Promise<boolean> {
  if (!(await postsInstalled(client))) return false;
  return (await client.query(`SELECT 1 FROM prima.post_changes WHERE data->>'userId' = $1 LIMIT 1`, [id])).rows.length > 0;
}

/**
 * The roles an office account may have (least privilege, packages/core/src/access.ts):
 *  - admin_exec: a company's manager view without the Company Manager's decisions. seesCompanyOverview() gives it the
 *    company's total overview (Prima's own branch managers have this role), but not commercial.approve, arms.handle
 *    (and so not the arms wall), attendance.discipline, case.close, nor the staff_company, staff_movements or mandates
 *    walls that company_manager adds.
 *  - pwvsb_officer: central staff. A group role with no grant, no department and no leadership passes no company
 *    check (can() needs a dated grant) and no department or HR/pay wall (dataWalls()): their own staff record, clock,
 *    leave and claims only (staffClockUser in hr.ts). 'guard' is not offered: it is a guard's own sign-in, with no
 *    staff clock, leave or claims.
 */
export const OFFICE_ROLES: readonly UserRole[] = ['admin_exec', 'pwvsb_officer'];
/**
 * Departments an office account may be in. transport and procurement open no data wall or company right by themselves
 * (dataWalls, can and the registered walls). P106 (Fitri and Fauzan, 16 Nov 2026): hr, chosen per person by the office
 * (Members > Access), so the office can prepare the staff directory; it opens the HR and pay walls (staff personal
 * data, payroll), so it is for central staff only (pwvsb_officer, as Prima's own central HR): never on admin_exec,
 * whether the office asked admin_exec or the person's own staff record makes them a company's office staff (accessFor).
 */
// P125 (Fitri, 23 Nov 2026: the office's Prima module choice showed nothing for a supervisor, because finance, chief of
// staff and the other central departments could not be given to an office account): every working central department,
// so the office can open a person's department screens. Not director_office or arms_control (leadership and arms).
export const OFFICE_DEPARTMENTS: readonly NonNullable<User['department']>[] = [
  'transport',
  'procurement',
  'hr',
  'finance',
  'chief_of_staff',
  'it',
  'legal',
  'audit',
  'operations',
  'asset',
  'pdpa',
  'fwm',
  'cms',
];
/** P106: departments only central staff may be in (see OFFICE_DEPARTMENTS). P125: the ones that open staff personal data,
 *  payroll or money (HR, finance, the Chief of Staff's office, audit, legal) stay central staff only. */
export const CENTRAL_ONLY_DEPARTMENTS: readonly NonNullable<User['department']>[] = ['hr', 'finance', 'chief_of_staff', 'audit', 'legal'];

const OFFICE_USER_ID = /^[a-z0-9][a-z0-9_-]{2,63}$/;
const COMPANY_ID = /^[A-Za-z0-9_-]{1,60}$/;
const FIELDS = new Set(['officeUserId', 'name', 'title', 'role', 'companyIds', 'department', 'email', 'relink', 'fullAccess', 'developer', 'jobTitle']);
const EMAIL = /^[^\s@]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

export interface OfficeAccountInput {
  officeUserId: string;
  name: string;
  title: string;
  role: UserRole;
  companyIds: string[];
  department?: User['department'];
  /** P81: the person's office sign-in email, only to find their staff record (never stored on the account). */
  email?: string;
  /** P92: their details were corrected in the office: let go of the old staff record and Microsoft link, find again. */
  relink?: boolean;
  /**
   * P182 (Fitri, 9 Dec 2026: "all global admins have the same access as Fauzan as CEO"): the office's owners, admins and
   * developer get the CEO's access (director, CEO tier) on their OWN account, so they see everything as themselves and
   * never by opening the CEO's record. Only on a central staff office account; off again when the office stops asking.
   */
  fullAccess?: boolean;
  /** P187: the office's system developer (with fullAccess only): User.developer on their own account. */
  developer?: boolean;
  /**
   * P189 (Fitri, 11 Dec 2026: "syahirah is ACT manager but the role is global admin, in staff posts the ACT is empty"):
   * a full-access account's office job title; the leader post it names (postFromJobTitle) is the post they hold
   * (User.heldPost) until someone sets their post on Prima's Staff posts screen.
   */
  jobTitle?: string;
}

export interface OfficeAccountResult {
  id: string;
  name: string;
  role: UserRole;
  companyIds: string[];
  /** P81: the staff record the account is linked to, if any. */
  personId?: string;
  created: boolean;
  /** P92: the account was relinked (see `relink`). */
  relinked?: boolean;
  /** A closed account is left exactly as it is (offboarding): the office shows Prima's own refusal. */
  closed: boolean;
}

/** A request this service refuses (400): bad input, an unknown company, a role or field it never sets. */
export class AccountRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AccountRefused';
  }
}

/** The Prima id of an office person's own account: `u-off-` and their office user id, which must be plain. */
export function officeAccountId(officeUserId: unknown): string {
  if (typeof officeUserId !== 'string' || !OFFICE_USER_ID.test(officeUserId)) throw new AccountRefused('The office user id is not valid.');
  return `${OFFICE_ACCOUNT_PREFIX}${officeUserId}`;
}

function text(v: unknown, what: string, min: number, max: number): string {
  if (typeof v !== 'string') throw new AccountRefused(`${what} must be text.`);
  const s = v.trim().replace(/\s+/g, ' ');
  if (s.length < min || s.length > max || CONTROL.test(s)) throw new AccountRefused(`${what} must be ${min}-${max} plain characters.`);
  return s;
}

/** The input, checked field by field; anything outside the allow-list is refused, not ignored. */
export function checkAccountInput(raw: unknown): OfficeAccountInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new AccountRefused('Send one account as a JSON object.');
  const o = raw as Record<string, unknown>;
  const extra = Object.keys(o).filter((k) => !FIELDS.has(k));
  if (extra.length) throw new AccountRefused(`An office account cannot set ${extra.sort().join(', ')}.`);
  officeAccountId(o.officeUserId);
  if (typeof o.role !== 'string' || !OFFICE_ROLES.includes(o.role as UserRole))
    throw new AccountRefused(`An office account's role must be one of ${OFFICE_ROLES.join(', ')}.`);
  if (!Array.isArray(o.companyIds) || o.companyIds.length < 1 || o.companyIds.length > 5)
    throw new AccountRefused('An office account belongs to one to five companies.');
  const companyIds = [...new Set(o.companyIds.map((c) => (typeof c === 'string' && COMPANY_ID.test(c) ? c : '')))];
  if (companyIds.includes('')) throw new AccountRefused('A company id is not valid.');
  if (o.department !== undefined && o.department !== null && !OFFICE_DEPARTMENTS.includes(o.department as never))
    throw new AccountRefused(`An office account's department must be one of ${OFFICE_DEPARTMENTS.join(', ')}.`);
  let email: string | undefined;
  if (o.email !== undefined && o.email !== null && o.email !== '') {
    email = text(o.email, 'The email', 3, 254).toLowerCase();
    if (!EMAIL.test(email)) throw new AccountRefused('The email is not an email address.');
  }
  if (o.relink !== undefined && typeof o.relink !== 'boolean') throw new AccountRefused('relink must be true or false.');
  if (o.fullAccess !== undefined && typeof o.fullAccess !== 'boolean') throw new AccountRefused('fullAccess must be true or false.');
  if (o.developer !== undefined && typeof o.developer !== 'boolean') throw new AccountRefused('developer must be true or false.');
  const jobTitle = o.jobTitle === undefined || o.jobTitle === null ? '' : text(o.jobTitle, 'The job title', 0, 120);
  // P81: a central employer's staff are central staff. An admin_exec there would read every central staff record.
  const role = companyIds.some(isCentralEmployer) ? 'pwvsb_officer' : (o.role as UserRole);
  if (o.department && CENTRAL_ONLY_DEPARTMENTS.includes(o.department as never) && role !== 'pwvsb_officer')
    throw new AccountRefused(`An office account in ${String(o.department)} must be central staff (pwvsb_officer).`);
  return {
    officeUserId: o.officeUserId as string,
    name: text(o.name, 'The name', 1, 120),
    title: text(o.title ?? '', 'The title', 0, 120),
    role,
    companyIds,
    ...(o.department ? { department: o.department as User['department'] } : {}),
    ...(email ? { email } : {}),
    ...(o.relink === true ? { relink: true } : {}),
    ...(o.fullAccess === true ? { fullAccess: true } : {}),
    ...(o.fullAccess === true && o.developer === true ? { developer: true } : {}),
    ...(o.fullAccess === true && jobTitle ? { jobTitle } : {}),
  };
}

/**
 * Create or update one office person's own Prima account, in one transaction, audited. Only `u-off-` rows; a closed
 * account is left as it is. `client` is an owner connection (prima.users is read-only to the API's login).
 */
export async function upsertOfficeAccount(client: PoolClient, raw: unknown, by: string, now = Date.now()): Promise<OfficeAccountResult> {
  if (!by.trim()) throw new AccountRefused('Say who is making the change.');
  const input = checkAccountInput(raw);
  const id = officeAccountId(input.officeUserId);
  if (!id.startsWith(OFFICE_ACCOUNT_PREFIX)) throw new AccountRefused('Only office accounts are changed here.');
  await client.query('BEGIN');
  try {
    // Companies sit behind the company wall, FORCEd even for the schema owner: open it for exactly the asked ids.
    await client.query(`SELECT set_config('app.company_ids', $1, true)`, [input.companyIds.join(',')]);
    const rows = await client.query('SELECT id FROM prima.companies WHERE id = ANY($1::text[])', [input.companyIds]);
    const known = new Set(rows.rows.map((r) => r.id as string));
    // P81: a central employer has no company record and is always known.
    const unknown = input.companyIds.filter((c) => !known.has(c) && !isCentralEmployer(c));
    if (unknown.length) throw new AccountRefused(`No Prima company ${unknown.join(', ')}.`);

    const u = await client.query('SELECT data FROM prima.users WHERE id = $1 FOR UPDATE', [id]);
    const found0 = (u.rows[0]?.data as User | undefined) ?? null;
    if (found0?.integration) throw new AccountRefused('A system feed is never an office account.');
    if (found0?.accessClosedFrom) {
      await client.query('COMMIT');
      return { id, name: found0.name, role: found0.role, companyIds: found0.companyIds, created: false, closed: true };
    }
    // P92: relink: the old staff record and Microsoft account are let go of before anything is found again.
    const relinked = !!(input.relink && found0);
    const dropped = relinked && found0 ? { personId: found0.personId ?? null, entraOid: found0.entraOid ?? null } : null;
    const old: User | null = (() => {
      if (!relinked || !found0) return found0;
      const { personId: _p, entraOid: _e, ...rest } = found0;
      return rest as User;
    })();
    // P81: the person's own staff record: the one already linked, else found now (findOwnRecord). Its company decides
    // the role (see the top of this file), every time, so a second call changes nothing.
    const linkedBefore = old?.personId ? await recordCompany(client, old.personId, input) : null;
    const found = old?.personId ? null : await findOwnRecord(client, id, input);
    const recordCo = linkedBefore ?? found?.companyId ?? null;
    const access = accessFor(input, recordCo);
    // P178 (Fitri, 7 Dec 2026: "follow the original Prima posts, make sure the role and its permission take action
    // immediately"): once the Chief of Staff, the Deputy or the CEO has set (or cleared) this person's post on Prima's
    // Staff posts screen (prima.post_changes), the post decides their role, companies, title and department. The office
    // still keeps their name and record link, but no longer asks its own level over the post.
    // P191 (Fitri, 13 Dec 2026: "all roles follow what is in Staff posts, no more roles from the Agentic side like
    // Group HOD"): with Staff posts switched on, the office's level never sets a Prima role, title or department again.
    // An account keeps what it has until its post is set on Staff posts; a new one starts as staff with no post.
    const postsOnly = await postsInstalled(client);
    const postSetHere = old ? await postSetInPrima(client, id) : false;
    const postHeld = !!old && (postsOnly || postSetHere);
    // P106: a licensed company's own office staff (their own staff record is there) are never in a central-only
    // department, whatever level the office asked.
    if (!postHeld && !postsOnly && input.department && CENTRAL_ONLY_DEPARTMENTS.includes(input.department) && (access.role !== 'pwvsb_officer' || (recordCo && !isCentralEmployer(recordCo))))
      throw new AccountRefused(`An office account in ${input.department} must be central staff (pwvsb_officer); their own staff record is in ${recordCo}, so they are its office staff.`);
    let user: User;
    if (old) {
      // Only the allowed fields change; whatever else the record holds (an entraOid IT linked, its sites) stays.
      const { department: _drop, ...rest } = old;
      user = postHeld ? { ...old, name: input.name, ...(found ? { personId: found.personId } : {}) } : {
        ...rest,
        name: input.name,
        title: input.title,
        role: access.role,
        companyIds: access.companyIds,
        ...(input.department ? { department: input.department } : {}),
        ...(found ? { personId: found.personId } : {}),
      };
      await client.query(`UPDATE prima.users SET data = $2 WHERE id = $1 AND id LIKE 'u-off-%'`, [id, user]);
    } else {
      user = {
        id,
        name: input.name,
        title: postsOnly ? 'Staff' : input.title,
        role: postsOnly ? 'pwvsb_officer' : access.role,
        companyIds: access.companyIds,
        siteIds: [],
        ...(input.department && !postsOnly ? { department: input.department } : {}),
        ...(found ? { personId: found.personId } : {}),
      };
      await client.query(`INSERT INTO prima.users (id, data) VALUES ($1, $2)`, [id, user]);
    }
    // P182: the CEO's access on the office's global admins' own accounts (fullAccess); taken away when not asked.
    const fullBefore = !!old && old.role === 'director' && old.opsTier === 'ceo';
    // P187: the developer mark goes with full access, and comes off when the office stops asking.
    const { developer: _dev, ...noDev } = user;
    if (input.fullAccess) {
      // P189: the post their job title names, until Prima's Staff posts screen sets it (then it is kept as set there).
      const { heldPost: _held, ...noPost } = noDev;
      const held = postSetHere ? noDev.heldPost : (postFromJobTitle(input.jobTitle) ?? undefined);
      user = { ...noPost, role: 'director', opsTier: 'ceo', ...(input.developer ? { developer: true } : {}), ...(held ? { heldPost: held } : {}) };
      await client.query(`UPDATE prima.users SET data = $2 WHERE id = $1 AND id LIKE 'u-off-%'`, [id, user]);
    } else if (fullBefore || user.developer) {
      const { opsTier: _t, heldPost: _h, ...rest } = noDev;
      user = { ...rest, role: user.role === 'director' ? (postsOnly ? 'pwvsb_officer' : access.role) : user.role } as User;
      await client.query(`UPDATE prima.users SET data = $2 WHERE id = $1 AND id LIKE 'u-off-%'`, [id, user]);
    }
    // P183g: and the CEO's company grants with it (a group role passes no company check without them).
    const grants = await mirrorCeoGrants(client, id, !!input.fullAccess, dateOf(fromMs(now)));
    // A full-access account the office re-asks (it does so every 30 minutes, so the CEO's grant changes follow) with
    // nothing to change is not audited again: the chain shows changes, not the office's periodic check.
    if (input.fullAccess && found0 && !relinked && isDeepStrictEqual(found0, user) && !grants.changes) {
      await client.query('COMMIT');
      return { id, name: user.name, role: user.role, companyIds: user.companyIds, ...(user.personId ? { personId: user.personId } : {}), created: false, closed: false };
    }
    const ceoGrants = input.fullAccess
      ? grants.from
        ? ` and the CEO's ${grants.count} company grant${grants.count === 1 ? '' : 's'}${grants.changes ? ` (${grantChanges(grants)})` : ''}`
        : ' (no CEO record to copy company grants from)'
      : '';
    const what = `${user.role}${user.opsTier === 'ceo' ? ` with the CEO access${ceoGrants}${user.heldPost ? `, holding the ${user.heldPost} post` : ''}` : ''} for ${user.companyIds.join(', ')}${input.department && !postsOnly ? `, ${input.department}` : ''}`;
    const grantsGone = !input.fullAccess && grants.removed ? `; the CEO's ${grants.removed} company grant${grants.removed === 1 ? '' : 's'} removed` : '';
    const link = found ? `; linked to staff record ${found.personId} (same ${found.by})` : '';
    const why = postsOnly
      ? old
        ? ''
        : ' (as staff with no post: Staff posts set the post)'
      : access.role !== input.role
        ? ` (the office asked ${input.role}; ${access.why})`
        : '';
    const was = dropped
      ? `; relinked after the office corrected their details (let go of ${dropped.personId ? `staff record ${dropped.personId}` : 'no staff record'}${dropped.entraOid ? ' and a Microsoft account' : ''})`
      : '';
    const changed = old && (old.role !== user.role || old.opsTier !== user.opsTier || old.companyIds.join(',') !== user.companyIds.join(','));
    const summary = old
      ? `Office account ${input.name} updated: ${what}${changed ? ` (was ${old.role} for ${old.companyIds.join(', ')})` : ''}${why}${link}${was}${grantsGone}`
      : `Office account ${input.name} created: ${what}${why}${link}`;
    await new PgStore(client).audit({ at: fromMs(now), actor: by.trim(), companyId: user.companyIds[0] ?? null, action: 'OFFICE_ACCOUNT', entity: 'user', entityId: id, summary });
    await client.query('COMMIT');
    return { id, name: user.name, role: user.role, companyIds: user.companyIds, ...(user.personId ? { personId: user.personId } : {}), created: !old, closed: false, ...(relinked ? { relinked: true } : {}) };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  }
}

/** P191b: what a Same person merge kept and closed. */
export interface MergeResult {
  keptId: string;
  closedId: string;
  /** The staff record link (and Microsoft link) moved to the kept account. */
  recordMoved: boolean;
}

/**
 * P191b (Fitri, 13 Dec 2026: "some of the staff posts assignment cause duplication and redundant data, we only follow
 * roles from Prima"): one person with two office sign-ins had two Prima accounts. The office now opens one of them from
 * both sign-ins; this keeps that one and closes the other, in one transaction, audited. Kept: the account with the
 * CEO's access (a global admin), else the one whose post was set on Staff posts, else the one with more than plain staff
 * access, else the one linked to the staff record, else `into`. The closed account's staff record and Microsoft links
 * move to the kept one when it has none. Nothing else changes; a closed account stays on record.
 */
export async function mergeOfficeAccounts(client: PoolClient, raw: unknown, by: string, now = Date.now()): Promise<MergeResult> {
  if (!by.trim()) throw new AccountRefused('Say who is making the change.');
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new AccountRefused('Send the two accounts as a JSON object.');
  const o = raw as Record<string, unknown>;
  const extra = Object.keys(o).filter((k) => k !== 'fromOfficeUserId' && k !== 'intoOfficeUserId');
  if (extra.length) throw new AccountRefused(`A merge cannot set ${extra.sort().join(', ')}.`);
  const a = officeAccountId(o.fromOfficeUserId);
  const b = officeAccountId(o.intoOfficeUserId);
  if (a === b) throw new AccountRefused('Choose two different accounts.');
  await client.query('BEGIN');
  try {
    const got = await client.query('SELECT id, data FROM prima.users WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE', [[a, b]]);
    const byId = new Map(got.rows.map((r) => [r.id as string, r.data as User]));
    const ua = byId.get(a);
    const ub = byId.get(b);
    if (!ua || !ub) throw new AccountRefused('Each sign-in opens Prima once before the two are made one person.');
    if (ua.integration || ub.integration) throw new AccountRefused('A system feed is never an office account.');
    // Row security: this transaction sees (post changes) and audits (both rows) the two accounts' companies.
    const companies = [...new Set([...ua.companyIds, ...ub.companyIds])];
    await client.query(`SELECT set_config('app.company_ids', $1, true)`, [companies.join(',')]);
    const today = dateOf(fromMs(now));
    const closed = (u: User) => !!u.accessClosedFrom && u.accessClosedFrom <= today;
    const posted = new Set<string>();
    if (await postsInstalled(client)) {
      const last = await client.query(
        `SELECT DISTINCT ON (data->>'userId') data->>'userId' AS u, data->>'post' AS p FROM prima.post_changes
          WHERE data->>'userId' = ANY($1::text[]) ORDER BY data->>'userId', data->>'at' DESC`,
        [[a, b]],
      );
      for (const r of last.rows) if (r.p !== 'none') posted.add(r.u as string);
    }
    const score = (u: User) =>
      (closed(u) ? -100 : 0) +
      (u.role === 'director' && u.opsTier === 'ceo' ? 16 : 0) +
      (posted.has(u.id) ? 8 : 0) +
      (u.role !== 'pwvsb_officer' || u.department ? 4 : 0) +
      (u.personId ? 1 : 0);
    const keep = score(ua) > score(ub) ? ua : ub;
    const drop = keep === ua ? ub : ua;
    let kept: User = { ...keep };
    const dropped: User = { ...drop, accessClosedFrom: closed(drop) ? drop.accessClosedFrom! : today };
    let recordMoved = false;
    // The staff record and the Microsoft link go with the person: to the kept account when it has none.
    for (const f of ['personId', 'entraOid'] as const) {
      if (!kept[f] && drop[f]) {
        kept = { ...kept, [f]: drop[f] };
        delete dropped[f];
        recordMoved = true;
      }
    }
    await client.query(`UPDATE prima.users SET data = $2 WHERE id = $1 AND id LIKE 'u-off-%'`, [dropped.id, dropped]);
    await client.query(`UPDATE prima.users SET data = $2 WHERE id = $1 AND id LIKE 'u-off-%'`, [kept.id, kept]);
    const store = new PgStore(client);
    const at = fromMs(now);
    await store.audit({
      at,
      actor: by.trim(),
      companyId: kept.companyIds[0] ?? null,
      action: 'OFFICE_ACCOUNT',
      entity: 'user',
      entityId: kept.id,
      summary: `Same person: ${kept.name} also signs in as ${drop.id}; this account is kept${recordMoved ? ' and takes its staff record link' : ''}`,
    });
    await store.audit({
      at,
      actor: by.trim(),
      companyId: dropped.companyIds[0] ?? null,
      action: 'OFFICE_ACCOUNT',
      entity: 'user',
      entityId: dropped.id,
      summary: `Same person: closed from ${dropped.accessClosedFrom}; ${drop.name} now opens Prima as ${kept.id}`,
    });
    await client.query('COMMIT');
    return { keptId: kept.id, closedId: dropped.id, recordMoved };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  }
}

/** P183g: the basis on the company grants a full-access office account copies from the CEO (P182). */
export const FULL_ACCESS_BASIS = 'Office global admin: same access as the CEO (P182)';

/** P183g: the id of the CEO grant a full-access office account holds in one company. */
export function fullAccessGrantId(accountId: string, companyId: string): string {
  return `gr-${accountId}-${companyId}`;
}

/**
 * Prima's top record, as the office finds it (OfficeController staff `top`, the office's top_of): the account with the
 * CEO operations tier, else the COO's; never an office account (a full-access one has the CEO tier too) nor a feed.
 */
async function topRecordId(client: PoolClient): Promise<string | null> {
  const r = await client.query(
    `SELECT id FROM prima.users
      WHERE id NOT LIKE 'u-off-%' AND data->>'opsTier' IN ('ceo', 'coo')
        AND coalesce(data->'integration', 'null'::jsonb) IN ('false'::jsonb, 'null'::jsonb)
      ORDER BY (data->>'opsTier' = 'ceo') DESC, id LIMIT 1`,
  );
  return (r.rows[0]?.id as string | undefined) ?? null;
}

interface GrantMirror {
  /** The top record the grants were copied from (null: none, so the account holds no copied grant). */
  from: string | null;
  /** The copied grants the account holds now. */
  count: number;
  added: number;
  changed: number;
  removed: number;
  changes: number;
}

function grantChanges(g: GrantMirror): string {
  return [g.added && `${g.added} added`, g.changed && `${g.changed} changed`, g.removed && `${g.removed} removed`].filter(Boolean).join(', ');
}

/**
 * P183g (Fitri, 9 Dec 2026, after P182: every company screen refused "Not allowed: ... for company (any)"): a group role
 * passes a company check only with a dated grant there (access.ts can(), activeGrants), so the CEO's access needs the
 * CEO's grants too. With `full`, the account's grants mirror the top record's grants active today: one per company
 * (`gr-<account>-<company>`, act before monitor, then the longest), same scope and dates, basis FULL_ACCESS_BASIS;
 * missing ones are added, changed ones updated, and ones the CEO no longer has removed. Without `full`, exactly those
 * copied grants are removed. Only rows of this account with that id and basis are ever changed or removed: a grant
 * made any other way (Accounts and Access, by hand) is left as it is. prima.grants has no row security (the company
 * wall is on the tenant tables and prima.companies), so the owner connection writes every company's row without
 * opening app.company_ids.
 */
export async function mirrorCeoGrants(client: PoolClient, accountId: string, full: boolean, today: IsoDate): Promise<GrantMirror> {
  if (!accountId.startsWith(OFFICE_ACCOUNT_PREFIX)) throw new AccountRefused('Only office accounts are changed here.');
  const mine = await client.query(
    `SELECT id, data FROM prima.grants WHERE data->>'userId' = $1::text AND data->>'basis' = $2::text AND id = 'gr-' || $1::text || '-' || company_id FOR UPDATE`,
    [accountId, FULL_ACCESS_BASIS],
  );
  const held = new Map(mine.rows.map((r) => [r.id as string, r.data as AuthorityGrant]));
  const from = full ? await topRecordId(client) : null;
  const want = new Map<string, AuthorityGrant>();
  if (from) {
    const ceo = await client.query(
      `SELECT data FROM prima.grants WHERE data->>'userId' = $1 AND data->>'validFrom' <= $2 AND data->>'validTo' >= $2 ORDER BY id`,
      [from, today],
    );
    for (const { data } of ceo.rows as { data: AuthorityGrant }[]) {
      if (!data.companyId || (data.scope !== 'act' && data.scope !== 'monitor')) continue;
      const gid = fullAccessGrantId(accountId, data.companyId);
      const had = want.get(gid);
      if (had && (had.scope === 'act') > (data.scope === 'act')) continue;
      if (had && had.scope === data.scope && had.validTo >= data.validTo) continue;
      want.set(gid, { id: gid, userId: accountId, companyId: data.companyId, scope: data.scope, basis: FULL_ACCESS_BASIS, validFrom: data.validFrom, validTo: data.validTo });
    }
  }
  const out: GrantMirror = { from, count: 0, added: 0, changed: 0, removed: 0, changes: 0 };
  for (const [gid, g] of want) {
    const had = held.get(gid);
    if (had && isDeepStrictEqual(had, g)) {
      out.count++;
      continue;
    }
    // A row of that id made some other way is never taken over (the update only applies to this account's copy).
    const r = await client.query(
      `INSERT INTO prima.grants (id, company_id, data) VALUES ($1, $2, $3)
         ON CONFLICT (id) DO UPDATE SET company_id = EXCLUDED.company_id, data = EXCLUDED.data
         WHERE prima.grants.data->>'userId' = EXCLUDED.data->>'userId' AND prima.grants.data->>'basis' = EXCLUDED.data->>'basis'`,
      [gid, g.companyId, g],
    );
    if (!r.rowCount) continue;
    out.count++;
    if (had) out.changed++;
    else out.added++;
  }
  const gone = [...held.keys()].filter((gid) => !want.has(gid));
  if (gone.length) {
    const r = await client.query(`DELETE FROM prima.grants WHERE id = ANY($1::text[]) AND data->>'userId' = $2 AND data->>'basis' = $3`, [gone, accountId, FULL_ACCESS_BASIS]);
    out.removed = r.rowCount ?? 0;
  }
  out.changes = out.added + out.changed + out.removed;
  return out;
}

/**
 * The role and companies an account gets. P109: the office decides the level (see the top of this file): the role is
 * always the one the office asked (checkAccountInput already made a central employer's account central staff). An
 * admin_exec whose own staff record is in one of its licensed companies is that company's manager view only, never
 * wider; central staff (pwvsb_officer) keep their companies, which open no company screen without a grant.
 */
export function accessFor(
  input: Pick<OfficeAccountInput, 'role' | 'companyIds'>,
  recordCompanyId: string | null,
): { role: UserRole; companyIds: string[]; why: string } {
  if (input.role === 'admin_exec' && recordCompanyId && !isCentralEmployer(recordCompanyId) && input.companyIds.includes(recordCompanyId) && input.companyIds.length > 1)
    return { role: 'admin_exec', companyIds: [recordCompanyId], why: `their own staff record is in ${recordCompanyId}, so they manage only that company` };
  return { role: input.role, companyIds: input.companyIds, why: '' };
}

/**
 * P109: the licensed companies whose rows the database opens to an office account of central staff (pwvsb_officer) so
 * it reaches its own staff record there (My details, staff clock, leave, claims), as a guard's sign-in reaches its own
 * company: the account has no grant, so visibleCompanyIds() and can() still open no company screen, and the service
 * shows it only its own record (isOwnRecord). Only an office account (u-off-) with a linked record; never a feed.
 */
export function ownRecordCompanyIds(user: Pick<User, 'id' | 'role' | 'personId' | 'companyIds' | 'integration'>): string[] {
  if (!user.id.startsWith(OFFICE_ACCOUNT_PREFIX) || user.role !== 'pwvsb_officer' || !user.personId || user.integration) return [];
  return user.companyIds.filter((c) => !isCentralEmployer(c));
}

/**
 * Where an office account may look for its person's record: central staff in the central employers, and the licensed
 * companies the office mapped the person to. Never a company the office did not name.
 */
function searchable(input: Pick<OfficeAccountInput, 'role' | 'companyIds'>): string[] {
  return [...new Set([...(input.role === 'pwvsb_officer' ? CENTRAL_EMPLOYER_IDS : []), ...input.companyIds.filter((c) => !isCentralEmployer(c))])];
}

/** The company of the record an account is already linked to, when it is one the account may reach; else null. */
async function recordCompany(client: PoolClient, personId: string, input: Pick<OfficeAccountInput, 'role' | 'companyIds'>): Promise<string | null> {
  const where = searchable(input);
  if (!where.length) return null;
  await client.query(`SELECT set_config('app.company_ids', $1, true)`, [where.join(',')]);
  const r = await client.query(`SELECT company_id FROM prima.people WHERE id = $1 AND company_id = ANY($2::text[])`, [personId, where]);
  return (r.rows[0]?.company_id as string | undefined) ?? null;
}

/**
 * P81: the active office staff record that is this person's own, or null. Looks only where searchable() allows. By
 * email first (any of the record's mailboxes); with no email match, by the same name in one of the account's
 * companies, among records that have no email. Exactly one record, held by no other sign-in, or none.
 */
export async function findOwnRecord(
  client: PoolClient,
  accountId: string,
  input: Pick<OfficeAccountInput, 'name' | 'email' | 'companyIds' | 'role'>,
): Promise<{ personId: string; companyId: string; by: 'email' | 'name' | 'full name' } | null> {
  const where = searchable(input);
  if (!where.length) return null;
  await client.query(`SELECT set_config('app.company_ids', $1, true)`, [where.join(',')]);
  const free = async (rows: { id: string; company_id: string }[]) => {
    if (rows.length !== 1) return null;
    const held = await client.query(`SELECT 1 FROM prima.users WHERE data->>'personId' = $1 AND id <> $2`, [rows[0].id, accountId]);
    return held.rowCount ? null : rows[0];
  };
  // The wall is named in the query too: a superuser (a local test, a repair run) passes row-level security.
  const active = `data->>'role' = 'office' AND data->>'status' = 'active'`;
  if (input.email) {
    const byEmail = await client.query(
      `SELECT id, company_id FROM prima.people WHERE ${active} AND company_id = ANY($2::text[])
         AND (lower(data->>'email') = $1 OR coalesce(data->'otherEmails', '[]'::jsonb) ? $1)`,
      [input.email, where],
    );
    if (byEmail.rowCount) {
      const r = await free(byEmail.rows);
      return r ? { personId: r.id, companyId: r.company_id, by: 'email' } : null;
    }
  }
  const name = input.name.trim().replace(/\s+/g, ' ').toLowerCase();
  const byName = await client.query(
    `SELECT id, company_id FROM prima.people WHERE ${active} AND coalesce(data->>'email', '') = '' AND company_id = ANY($2::text[])
       AND lower(regexp_replace(trim(data->>'name'), '\\s+', ' ', 'g')) = $1`,
    [name, input.companyIds.filter((c) => where.includes(c))],
  );
  const r = await free(byName.rows);
  if (r) return { personId: r.id, companyId: r.company_id, by: 'name' };
  if (byName.rowCount) return null; // two of that name with no email: never a guess
  // P176 (Fitri, 5 Dec 2026: "me as a user i dont see any apply leave, view my payslips"): most office staff sign in
  // with a mailbox their HR record does not list, so neither rule above found their record and My details stayed
  // closed. The full name (two words or more) of exactly one record in the account's companies, any status and any
  // email, which is active office staff and held by no other sign-in, is theirs. Two of that name, a guard's record, a
  // leaver or a record in a company the office did not name: still no link.
  if (name.split(' ').length < 2) return null;
  const anyEmail = await client.query(
    `SELECT id, company_id, (${active}) AS ok FROM prima.people WHERE company_id = ANY($2::text[])
       AND lower(regexp_replace(trim(data->>'name'), '\\s+', ' ', 'g')) = $1`,
    [name, input.companyIds.filter((c) => where.includes(c))],
  );
  if (anyEmail.rowCount !== 1 || !anyEmail.rows[0].ok) return null;
  const one = await free(anyEmail.rows);
  return one ? { personId: one.id, companyId: one.company_id, by: 'full name' } : null;
}

// ---------------------------------------------------------------- the service

const BODY_LIMIT = 16 * 1024;

class TooLarge extends Error {}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > BODY_LIMIT) {
        reject(new TooLarge());
        req.destroy();
        return;
      }
      parts.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(data) });
  res.end(data);
}

/** The service's one handler: GET /health, and POST /accounts signed by the office itself (via "system"). */
export function accountsHandler(pool: Pick<Pool, 'connect'>, env: NodeJS.ProcessEnv = process.env, clock: () => number = Date.now) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      const url = req.url ?? '';
      if (req.method === 'GET' && url === '/health') return send(res, 200, { ok: true });
      if (url !== '/accounts' && url !== '/accounts/merge') return send(res, 404, { message: 'Not found.' });
      if (req.method !== 'POST') return send(res, 405, { message: 'Only POST.' });
      const declared = Number(req.headers['content-length'] ?? 0);
      if (declared > BODY_LIMIT) return send(res, 413, { message: 'Too large.' });
      const body = await readBody(req);
      const call = verifyOffice(req.headers as Record<string, unknown>, 'POST', url, body, clock(), env);
      if (!call || call.via !== 'system') return send(res, 401, { message: 'Only the Agentic Office may ask this.' });
      let input: unknown;
      try {
        input = JSON.parse(body.toString('utf8'));
      } catch {
        return send(res, 400, { message: 'The body is not JSON.' });
      }
      const client = await pool.connect();
      try {
        if (url === '/accounts/merge') return send(res, 200, await mergeOfficeAccounts(client, input, 'Agentic Office', clock()));
        return send(res, 200, await upsertOfficeAccount(client, input, 'Agentic Office', clock()));
      } finally {
        client.release();
      }
    } catch (e) {
      if (e instanceof TooLarge) return send(res, 413, { message: 'Too large.' });
      if (e instanceof AccountRefused) return send(res, 400, { message: e.message });
      console.error(`office-accounts: ${(e as Error).message}`);
      if (!res.headersSent) send(res, 500, { message: 'The account could not be saved. Try again.' });
    }
  };
}

export function startAccounts(env: NodeJS.ProcessEnv = process.env): Server {
  if (!officeSecret(env)) throw new Error('OFFICE_SIGNING_SECRET (32 characters or more) is not set.');
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL is not set.');
  const pool = new Pool({ connectionString: env.DATABASE_URL, max: 2 });
  pool.on('error', (e) => console.error(`office-accounts: database connection dropped: ${e.message}`));
  const server = createServer((req, res) => void accountsHandler(pool, env)(req, res));
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  const port = Number(env.PORT ?? 3100);
  server.listen(port, () => console.log(`office-accounts: listening on ${port}`));
  const stop = () => server.close(() => void pool.end());
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  return server;
}

if (require.main === module) {
  try {
    startAccounts();
  } catch (e) {
    console.error(`office-accounts: ${(e as Error).message}`);
    process.exitCode = 1;
  }
}
