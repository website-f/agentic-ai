import { delegatedSetter, postSetters } from './post-setters';
import { isOgm, isOpsDirector } from './ops-access';
import { AccessDenied } from './access';
import { accessClosed } from './access';
import { isGroupLeader } from './access';
import { isHrDirector } from './access';
import { sha256Hex } from './audit';
import { BadRequest } from './service';
import { NotFound } from './service';
import type { Store } from './store';
import { dateOf } from './time';
import type { Id, IsoDate, IsoDateTime, User } from './types';
import { CENTRAL_EMPLOYER_IDS } from './access';
import { UNIT_DEPARTMENTS } from './unit-heads';
import { UNIT_HEAD_KEYS } from './unit-heads';
import { unitHeadsOf as markedUnitHeadsOf } from './unit-heads';
import { lineManagerOf } from './work';
import { applySectors } from './sectors';
import type { PostSector } from './sectors';

/**
 * Org chart and reporting lines (Fauzan, 23 Nov 2026: "Recheck and rethink the organizational structure and also
 * organizational chart. Make sure every head can put who staff under it. So every task can be set correctly.").
 *
 * Before this, who reports to whom was worked out only from job fields and job titles (work.ts lineManagerOf), with the
 * Chief of Staff shown as an assumed manager wherever no rule fitted, and nobody could change it in the app. Now:
 * - the CEO or the HR Director (Chief of Staff or Deputy) names the head and deputy of each central department and
 *   central company;
 * - every head puts staff under themselves, or under someone already in their own line, with a reason;
 * - the CEO and the HR Director may set any line (HR governs HR in every company).
 * lineManagerOf reads these lines first, so everything that already follows the line (work tasks and help, the team
 * board, work rebalance, team memos, claim checks, time slips, leave asked by a manager, toolbox and meeting heads)
 * follows the chart. Role-based ladders (case escalation, FW renewal ladder, approvals by job) are unchanged.
 *
 * Rows hold ids and the reason only. Each change is audited. Guards and site devices are not on the chart: guards stay
 * in the JA Group app for about a year.
 */

export interface OrgLine {
  /** 'line-<userId>' for a reporting line, 'head-<unitKey>' for a named unit head. */
  id: Id;
  kind: 'line' | 'head';
  /** line: the staff member placed. */
  userId?: Id;
  /** line: who they report to; null means back to the standard line from their job. */
  managerId?: Id | null;
  /** head: the unit key (unit-heads.ts). */
  unit?: string;
  /** head: the named head and deputy; null clears the name (the job-based head, if any, stays). */
  headId?: Id | null;
  deputyId?: Id | null;
  /**
   * The last day this line or named role holds, for a role held for a while (acting, cover, a project). Empty means it
   * holds until changed. After that day the person goes back to the line from the job and the named role lapses
   * (Fauzan, 23 Nov 2026: "Some staff have a few roles it hold for a while or for the whole").
   */
  until?: IsoDate | null;
  reason: string;
  by: string;
  byId: Id;
  at: IsoDateTime;
}

/**
 * P141 (office, Fitri 27 Nov 2026: "add more departments, edit the name of the current department, fully custom, and
 * every change reflected"): a department's name chosen in the chart, or a department added there. One row per unit,
 * 'unit-<key>'. A department Prima comes with (d_*, c_*) keeps its key and its rights and only takes the new name; an
 * added one ('x_<slug>') carries no rights, lists its own people and may have a head and a deputy like any other.
 * Rows hold account ids, names and the reason only. Module org-units-v1: before it is installed the chart shows the
 * standard names and these changes are refused with a clear message.
 */
export interface OrgUnit {
  id: Id;
  key: string;
  label: string;
  custom: boolean;
  removed?: boolean;
  /** An added department: the accounts in it. */
  memberIds?: Id[];
  reason: string;
  by: string;
  byId: Id;
  at: IsoDateTime;
}
export const ORG_UNITS_MISSING = 'Adding and renaming departments is not installed in this database yet (module org-units-v1).';
export function isCustomUnitKey(k: unknown): k is string {
  return typeof k === 'string' && /^x_[a-z0-9_]{1,44}$/.test(k);
}

/**
 * A head named by the HR Administrator waits for the HR Director (Fauzan, 9 Dec 2026: "So can hr admin do this and cos or
 * hr director approve?"). The CoS, the DCoS or the CEO approves it with a comment, which names the head as they would
 * themselves; never the one who asked, nor the person named. Module head-asks-v1.
 */
export interface HeadAsk {
  /** 'hda-<16 hex>'. */
  id: Id;
  unit: string;
  headId: Id | null;
  deputyId: Id | null;
  until: IsoDate | null;
  reason: string;
  status: 'waiting' | 'approved' | 'refused' | 'withdrawn';
  decided: { by: string; byId: Id; at: IsoDateTime; note: string } | null;
  by: string;
  byId: Id;
  at: IsoDateTime;
}
export const HEAD_ASKS_MISSING = 'Heads asked by HR are not switched on yet. Ask IT (module head-asks-v1).';

/** The HR Administrator (PWVSB HR) asks for a head; the HR Director or the CEO decides. */
export function asksHeads(u: User): boolean {
  if (u.integration || u.accessClosedFrom || setsWholeChart(u)) return false;
  return u.role === 'pwvsb_officer' && u.department === 'hr';
}

const UNIT_COMPANIES = CENTRAL_EMPLOYER_IDS;
export function isUnitKey(k: unknown): k is string {
  return typeof k === 'string' && UNIT_HEAD_KEYS.includes(k);
}

/**
 * Heads the chart also counts by job, beyond the shared marker (unit-heads.ts): the IT Manager (IT and Merdeka), the ACT
 * Director, the Finance Director, and the Chief of Staff and Deputy (HR, the Chief of Staff office and PWVSB).
 */
function chartJobHeadsOf(u: User): string[] {
  if (u.integration || u.role !== 'pwvsb_officer' || u.accessClosedFrom) return [];
  const out: string[] = [];
  if (u.department === 'it' && u.itRole === 'manager') out.push('d_it', 'c_merdeka');
  if (u.department === 'audit' && u.actRole === 'lead') out.push('d_audit');
  if (u.leadership === 'finance_director') out.push('d_finance');
  if (u.leadership === 'cos' || u.leadership === 'deputy_cos') out.push('d_hr', 'd_chief_of_staff', 'c_pwvsb');
  return out;
}
/** The units a person heads on the chart: the shared marker plus the job heads above. */
export function chartHeadsOf(u: User): string[] {
  return [...new Set([...markedUnitHeadsOf(u), ...chartJobHeadsOf(u)])];
}
/** Heads by job (not named in the chart). */
function jobHeadsOf(u: User): string[] {
  return chartHeadsOf({ ...u, headOf: undefined });
}

export const ORG_LINES_MISSING = 'The org chart settings are not switched on yet. Ask IT (module org-lines-v1).';

const UNIT_LABEL: Record<string, string> = {
  d_operations: 'Operations',
  d_hr: 'Human Resources',
  d_arms_control: 'Arms Control',
  d_chief_of_staff: 'Chief of Staff office',
  d_cms: 'CMS command centre',
  d_director_office: 'Director Office',
  d_fwm: 'Foreign Worker Management',
  d_pdpa: 'PDPA',
  d_transport: 'Transport',
  d_asset: 'Asset Management',
  d_finance: 'Finance',
  d_it: 'IT',
  d_legal: 'Legal',
  d_audit: 'ACT (Audit, Compliance and Transformation)',
  d_procurement: 'Procurement and Inventory',
  d_marketing: 'Marketing',
  c_pwvsb: 'PWVSB (group employer)',
  c_merdeka: 'Merdeka Network (IT company)',
  c_goodwill: 'Goodwill Empire (government operations)',
  c_sasateam: 'Sasa Team (private operations)',
  c_pgl: 'Perfect Global Logistics (transport)',
};
export function unitLabel(key: string): string {
  return UNIT_LABEL[key] ?? key;
}

/** People on the chart: office staff and officers. Guards, site devices and system feeds are not. */
export function onOrgChart(u: User, today: IsoDate): boolean {
  // The company secretary is an outside firm (view only), not staff.
  return !u.integration && !u.corpSecretary && u.role !== 'guard' && u.role !== 'site_device' && !accessClosed(u, today);
}

/** The top of the group: never placed under anyone. */
/**
 * The OGM delegates any patrolling officer to an OM (Fauzan, 23 Nov 2026: "Any om delegated by ogm"). The Operations
 * Director does the same on the private side (private operations study, 23 Nov 2026): each head only for officers not
 * tied to the other side, and only to OMs and Regional OMs of their own side or not tied to a side.
 */
function headSide(actor: User): 'government' | 'private' | null {
  return isOgm(actor) ? 'government' : isOpsDirector(actor) ? 'private' : null;
}
function onSide(u: User, side: 'government' | 'private'): boolean {
  return !u.opsSector || u.opsSector === side;
}
function ogmDelegatesPatrol(actor: User, target: User): boolean {
  const side = headSide(actor);
  return !!side && target.opsTier === 'patrol' && onSide(target, side);
}

function isTop(u: User): boolean {
  return u.opsTier === 'ceo' || u.leadership === 'chairman' || u.leadership === 'vice_chairman';
}

/** Who may set any line and name unit heads: the CEO, and the HR Director (Chief of Staff or Deputy). */
export function setsWholeChart(u: User): boolean {
  if (u.integration || u.accessClosedFrom) return false;
  return (u.opsTier === 'ceo' && (u.role === 'director' || u.role === 'pwvsb_officer')) || isHrDirector(u);
}

/** Who sees the whole chart: group leaders, the HR Director and central HR. Everyone else sees their own line. */
export function seesWholeChart(u: User): boolean {
  if (u.integration) return false;
  return isGroupLeader(u) || isHrDirector(u) || (u.role === 'pwvsb_officer' && u.department === 'hr');
}

function sameList(a: string[] | undefined, b: string[]): boolean {
  const x = a ?? [];
  return x.length === b.length && x.every((v, i) => v === b[i]);
}

/**
 * Lays the chart over users as they are read: reportsToId from the lines, headOf and deputyOf from the named heads. A
 * named head row is the answer for its unit, so a stale mark elsewhere for that unit is dropped. A manager whose access
 * has closed is not used (the standard line applies until a head moves the person).
 */
/** The rows still holding today: a row with an end date lapses after that day. */
export function activeOrgLines(lines: OrgLine[], today: IsoDate): OrgLine[] {
  return lines.filter((l) => !l.until || l.until >= today);
}

export function applyOrgLines<U extends User>(users: U[], allLines: OrgLine[], today: IsoDate): U[] {
  const lines = activeOrgLines(allLines, today);
  if (!lines.length) return users;
  const byId = new Map(users.map((u) => [u.id, u]));
  const manager = new Map<Id, Id>();
  const head = new Map<string, Id | null>();
  const deputy = new Map<string, Id | null>();
  for (const l of lines) {
    if (l.kind === 'line' && l.userId && l.managerId) {
      const m = byId.get(l.managerId);
      if (m && m.id !== l.userId && !m.integration && !accessClosed(m, today)) manager.set(l.userId, l.managerId);
    } else if (l.kind === 'head' && l.unit && isUnitKey(l.unit)) {
      head.set(l.unit, l.headId ?? null);
      deputy.set(l.unit, l.deputyId ?? null);
    }
  }
  return users.map((u) => applyOne(u, manager, head, deputy));
}

function applyOne<U extends User>(u: U, manager: Map<Id, Id>, head: Map<string, Id | null>, deputy: Map<string, Id | null>): U {
  const reportsToId = manager.get(u.id);
  const headOf = [
    ...new Set([...(u.headOf ?? []).filter((k) => !head.has(k)), ...[...head].filter(([, id]) => id === u.id).map(([k]) => k)]),
  ].sort();
  const deputyOf = [
    ...new Set([...(u.deputyOf ?? []).filter((k) => !deputy.has(k)), ...[...deputy].filter(([, id]) => id === u.id).map(([k]) => k)]),
  ].sort();
  if (u.reportsToId === reportsToId && sameList(u.headOf, headOf) && sameList(u.deputyOf, deputyOf)) return u;
  const next = { ...u, headOf: headOf.length ? headOf : undefined, deputyOf: deputyOf.length ? deputyOf : undefined, reportsToId };
  if (!next.headOf) delete next.headOf;
  if (!next.deputyOf) delete next.deputyOf;
  if (!next.reportsToId) delete next.reportsToId;
  return next;
}

/** One user read on their own: the manager on their line is read too, so a closed manager is still not used. */
export async function overlayOne<U extends User>(
  u: U,
  allLines: OrgLine[],
  today: IsoDate,
  getUser: (id: Id) => Promise<User | undefined>,
): Promise<U> {
  const lines = activeOrgLines(allLines, today);
  if (!lines.length) return u;
  const line = lines.find((l) => l.kind === 'line' && l.userId === u.id && l.managerId);
  const m = line?.managerId ? await getUser(line.managerId) : undefined;
  return applyOrgLines(m ? [u, m as U] : [u], lines, today)[0];
}

const CHART = Symbol.for('prima.orgChart');

/**
 * Wraps a store so every read of users carries the chart (reportsToId, headOf, deputyOf). The lines are read once and
 * kept until this wrapper writes one. Before module org-lines-v1 is installed, users are returned as stored.
 */
export function withOrgChart<S extends Store>(store: S, clock: () => IsoDateTime): S {
  if ((store as unknown as Record<symbol, unknown>)[CHART]) return store;
  let cached: OrgLine[] | null = null;
  let sectorsCached: PostSector[] | null = null;
  const lines = async (): Promise<OrgLine[]> => {
    if (cached) return cached;
    try {
      if (store.hasTable && !(await store.hasTable('orgLines'))) return (cached = []);
      cached = (await store.list('orgLines', {})) ?? [];
    } catch {
      // A dataset without the table (older test data) has no chart yet.
      cached = [];
    }
    return cached;
  };
  // Company sectors (staff-posts-v1, Fauzan 28 Nov 2026): sectorOf on each sector head, read the same way.
  const sectors = async (): Promise<PostSector[]> => {
    if (sectorsCached) return sectorsCached;
    try {
      if (store.hasTable && !(await store.hasTable('postSectors'))) return (sectorsCached = []);
      sectorsCached = (await store.list('postSectors', {})) ?? [];
    } catch {
      sectorsCached = [];
    }
    return sectorsCached;
  };
  const proxy: S = new Proxy(store, {
    get(target, prop, receiver) {
      if (prop === CHART) return true;
      if (prop === 'list')
        return async (table: string, ...rest: unknown[]) => {
          const out = await (target.list as (...a: unknown[]) => Promise<unknown[]>).call(proxy, table, ...rest);
          if (table !== 'users') return out;
          const today = dateOf(clock());
          return applySectors(applyOrgLines(out as User[], await lines(), today), await sectors(), today);
        };
      if (prop === 'get')
        return async (table: string, id: string) => {
          const out = await (target.get as (...a: unknown[]) => Promise<unknown>).call(proxy, table, id);
          if (table !== 'users' || !out) return out;
          const today = dateOf(clock());
          const one = await overlayOne(out as User, await lines(), today, (mid) =>
            (target.get as (...a: unknown[]) => Promise<User | undefined>).call(proxy, 'users', mid),
          );
          return applySectors([one], await sectors(), today)[0];
        };
      // A unit of work runs on this wrapper too (the store below may bind its own wrapper as the unit), so users read
      // inside it carry the chart and a line written inside it is seen straight after.
      if (prop === 'transaction')
        return async (fn: (tx: Store) => Promise<unknown>) => {
          try {
            return await (target.transaction as (f: (tx: Store) => Promise<unknown>) => Promise<unknown>).call(proxy, () => fn(proxy));
          } finally {
            cached = null;
            sectorsCached = null;
          }
        };
      // Taking the chart lock drops what was read before it, so the next read sees changes another request committed.
      // A store without a lock (the single-threaded test store) keeps having none: services check for it.
      if (prop === 'lock' && typeof Reflect.get(target, prop, receiver) === 'function')
        return async (table: string, id: string) => {
          if (table === 'orgLines') cached = null;
          const fn = Reflect.get(target, prop, receiver) as (...a: unknown[]) => Promise<void>;
          await fn.call(proxy, table, id);
          if (table === 'orgLines') cached = null;
        };
      if (prop === 'insert' || prop === 'update')
        return async (table: string, ...rest: unknown[]) => {
          if (table === 'orgLines') cached = null;
          if (table === 'postSectors') sectorsCached = null;
          return (Reflect.get(target, prop, receiver) as (...a: unknown[]) => Promise<unknown>).call(proxy, table, ...rest);
        };
      const v = Reflect.get(target, prop, receiver);
      return typeof v === 'function' ? v.bind(proxy) : v;
    },
  });
  return proxy;
}

/** The managers above a person, nearest first (stops on a loop). */
export function chainOf(u: User, users: User[]): User[] {
  const out: User[] = [];
  let cur: User | null = u;
  for (let i = 0; i < 12 && cur; i++) {
    const next: User | null = lineManagerOf(cur, users).manager;
    if (!next || next.id === u.id || out.some((x) => x.id === next.id)) break;
    out.push(next);
    cur = next;
  }
  return out;
}

/** The units a person belongs to: their department, and the central company that employs them. */
export function unitsOfMember(u: User): string[] {
  const out: string[] = [];
  if (u.department && (UNIT_DEPARTMENTS as readonly string[]).includes(u.department)) out.push(`d_${u.department}`);
  for (const c of u.companyIds ?? []) if ((UNIT_COMPANIES as readonly string[]).includes(c)) out.push(`c_${c}`);
  return out;
}

export type LineHow = 'set' | 'standard' | 'assumed' | 'top';

const CHART_QUEUE = new WeakMap<Store, Promise<unknown>>();

export class OrgStructureService {
  constructor(
    private store: Store,
    private now: () => IsoDateTime,
  ) {}

  private today(): IsoDate {
    return dateOf(this.now());
  }

  private async installed(): Promise<boolean> {
    if (!this.store.hasTable) return true;
    return this.store.hasTable('orgLines');
  }

  private async unitsInstalled(store: Store = this.store): Promise<boolean> {
    if (!store.hasTable) return true;
    return store.hasTable('orgUnits');
  }

  /** P141: the department names and added departments (none before module org-units-v1). */
  private async unitRows(store: Store = this.store): Promise<OrgUnit[]> {
    try {
      if (!(await this.unitsInstalled(store))) return [];
      return ((await store.list('orgUnits', {})) ?? []) as OrgUnit[];
    } catch {
      // A dataset without the table (older test data) has no names of its own yet.
      return [];
    }
  }

  private async people(store: Store = this.store): Promise<User[]> {
    return (await store.list('users', {})).filter((u) => onOrgChart(u, this.today()));
  }

  /**
   * Every change to the chart runs one at a time (Fauzan's retest, 23 Nov 2026: two changes at the same time could make a
   * reporting loop). Inside one unit of work: take the chart lock (PostgreSQL holds it until the request ends), read the
   * chart again, check it, then write. In one process (the test version) changes also queue behind each other.
   */
  private async oneAtATime<R>(fn: (tx: Store) => Promise<R>): Promise<R> {
    const prev = CHART_QUEUE.get(this.store) ?? Promise.resolve();
    const run = prev.then(() =>
      this.store.transaction(async (tx) => {
        await tx.lock?.('orgLines', 'chart');
        return fn(tx);
      }),
    );
    CHART_QUEUE.set(
      this.store,
      run.catch(() => undefined),
    );
    return run;
  }

  /**
   * Whether the actor can move this person: their own line, or a unit they head; the CEO and HR Director anyone. Staff
   * the ACT Director switched on to set posts (`wide`, post-setters.ts) move anyone but the CoS, DCoS or CEO (Fauzan,
   * 9 Dec 2026: "Let them set org chart also").
   */
  private reaches(actor: User, target: User, users: User[], wide = false): boolean {
    if (actor.id === target.id || isTop(target)) return false;
    if (setsWholeChart(actor)) return true;
    if (wide) return !setsWholeChart(target);
    if (ogmDelegatesPatrol(actor, target)) return true;
    if (chainOf(actor, users).some((x) => x.id === target.id)) return false;
    if (chainOf(target, users).some((x) => x.id === actor.id)) return true;
    const heads = chartHeadsOf(actor);
    return unitsOfMember(target).some((k) => heads.includes(k));
  }

  /** Who the actor may put people under: themselves and the people already in their line (anyone, for the CEO/HR Director). */
  private managerChoices(actor: User, users: User[], wide = false): User[] {
    const office = users.filter((u) => u.role !== 'supervisor' || u.opsTier === 'patrol');
    if (setsWholeChart(actor) || wide) return office;
    // The OGM delegates a patrolling officer to any OM or Regional OM (Fauzan, 23 Nov 2026: "Any om delegated by ogm").
    const side = headSide(actor);
    const oms = side ? office.filter((u) => (u.opsTier === 'om' || u.opsTier === 'regional') && onSide(u, side)) : [];
    return office.filter((u) => u.id === actor.id || chainOf(u, users).some((x) => x.id === actor.id) || oms.includes(u));
  }

  /** An optional last day (YYYY-MM-DD), today or later; empty means it holds until changed. */
  private untilOf(v: unknown): IsoDate | null {
    if (v == null || v === '') return null;
    const d = String(v);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d))) throw new BadRequest('The end date must be a date (YYYY-MM-DD).');
    if (d < this.today()) throw new BadRequest('The end date cannot be in the past.');
    return d;
  }

  private how(u: User, users: User[]): LineHow {
    if (isTop(u)) return 'top';
    if (u.reportsToId && users.some((x) => x.id === u.reportsToId)) return 'set';
    return lineManagerOf(u, users).assumed ? 'assumed' : 'standard';
  }

  /** The chart the person may see, with what they may change. */
  async chart(user: User) {
    // Agentic Office (P151, Fitri 30 Nov 2026): officers (supervisors) are on the chart, so they may read their own line
    // too (who they report to and who is under them); only the CEO, the HR Director and heads may change it, as before.
    if (!onOrgChart(user, this.today())) throw new AccessDenied('view', '(office staff and officers only)');
    const installed = await this.installed();
    const users = await this.people();
    const me = users.find((u) => u.id === user.id) ?? user;
    const whole = seesWholeChart(me);
    const wide = installed && delegatedSetter(me, await postSetters(this.store));
    const above = chainOf(me, users);
    const myHeads = chartHeadsOf(me);
    const visible =
      whole || wide
        ? users
        : users.filter(
            (u) =>
              u.id === me.id ||
              above.some((a) => a.id === u.id) ||
              chainOf(u, users).some((a) => a.id === me.id) ||
              unitsOfMember(u).some((k) => myHeads.includes(k)),
          );
    const lines = installed ? activeOrgLines(await this.store.list('orgLines', {}), this.today()) : [];
    const lineOf = new Map(lines.filter((l) => l.kind === 'line' && l.userId).map((l) => [l.userId!, l]));
    const people = visible.map((u) => {
      const m = lineManagerOf(u, users);
      const line = lineOf.get(u.id);
      return {
        id: u.id,
        name: u.name,
        title: u.title,
        role: u.role,
        department: u.department ?? null,
        companyIds: u.companyIds ?? [],
        managerId: m.manager?.id ?? null,
        how: this.how(u, users),
        setBy: line && line.managerId ? { by: line.by, at: line.at, reason: line.reason, until: line.until ?? null } : null,
        heads: chartHeadsOf(u),
        deputyOf: u.deputyOf ?? [],
        canMove: installed && me.role !== 'supervisor' && this.reaches(me, u, users, wide),
        above: above.some((a) => a.id === u.id),
      };
    });
    const headRows = new Map(lines.filter((l) => l.kind === 'head' && l.unit).map((l) => [l.unit!, l]));
    // P141: names chosen in the chart and the departments added there.
    const unitsReady = await this.unitsInstalled();
    const unitRows = await this.unitRows();
    const unitRow = new Map(unitRows.map((r) => [r.key, r]));
    const known = new Set(users.map((u) => u.id));
    const added = unitRows.filter((r) => r.custom && !r.removed && isCustomUnitKey(r.key));
    const inAdded = (r: OrgUnit) => (r.memberIds ?? []).filter((id) => known.has(id));
    const mineAdded = added.filter(
      (r) => inAdded(r).includes(me.id) || headRows.get(r.key)?.headId === me.id || headRows.get(r.key)?.deputyId === me.id,
    );
    const unitKeys = whole
      ? [...UNIT_DEPARTMENTS.map((d) => `d_${d}`), ...UNIT_COMPANIES.map((c) => `c_${c}`), ...added.map((r) => r.key)]
      : [...new Set([...myHeads, ...unitsOfMember(me), ...mineAdded.map((r) => r.key)])];
    const units = unitKeys.map((key) => {
      const custom = isCustomUnitKey(key);
      const row = headRows.get(key);
      const own = unitRow.get(key);
      const heads = custom ? users.filter((u) => row?.headId === u.id) : users.filter((u) => chartHeadsOf(u).includes(key));
      const deputy = row?.deputyId ? users.find((u) => u.id === row.deputyId) : users.find((u) => (u.deputyOf ?? []).includes(key));
      const memberIds = custom && own ? inAdded(own) : null;
      return {
        key,
        label: own?.label || unitLabel(key),
        heads: heads.map((h) => ({
          id: h.id,
          name: h.name,
          title: h.title,
          how: !custom && jobHeadsOf(h).includes(key) ? ('job' as const) : ('named' as const),
        })),
        deputy: deputy ? { id: deputy.id, name: deputy.name, title: deputy.title } : null,
        members: memberIds ? memberIds.length : users.filter((u) => unitsOfMember(u).includes(key)).length,
        named: row ? { by: row.by, at: row.at, reason: row.reason, until: row.until ?? null } : null,
        /** P141: a department added in the chart (its people listed here), and the name Prima gives it. */
        custom,
        memberIds,
        standardLabel: custom ? null : unitLabel(key),
      };
    });
    const gaps: string[] = [];
    if (whole) {
      for (const u of units)
        if (!u.heads.length && u.members)
          gaps.push(`${u.label}: no head named (${u.members} staff). Their heads cannot see the team's items until one is named.`);
      for (const p of people)
        if (p.how === 'assumed')
          gaps.push(`${p.name} (${p.title}): no line from the job, so the Chief of Staff is shown. Put them under the right head.`);
    }
    // Sasa Team and Goodwill have separate staff (Fauzan, 2 Nov 2026): an OM or Regional OM not tied to a side works
    // both sides' sites (private operations study, 23 Nov 2026). Shown to the CEO, the HR Director, the OGM and the
    // Operations Director; nothing is changed automatically.
    if (whole || headSide(me)) {
      for (const u of users)
        if (u.role === 'pwvsb_officer' && u.department === 'operations' && (u.opsTier === 'om' || u.opsTier === 'regional') && !u.opsSector)
          gaps.push(
            `${u.name} (${u.title}): not tied to a side, so they work both government and private sites. Set Government (Goodwill Empire) or Private (Sasa Team) in Accounts and access.`,
          );
    }
    const choices = installed ? this.managerChoices(me, users, wide) : [];
    const asksOn = installed && (await this.asksInstalled());
    const nameOf = (id: Id | null) => (id ? (users.find((u) => u.id === id)?.name ?? id) : null);
    const headAsks =
      asksOn && (setsWholeChart(me) || asksHeads(me))
        ? (await this.store.list('headAsks', {}))
            .filter((a) => a.status === 'waiting')
            .sort((a, b) => a.at.localeCompare(b.at))
            .map((a) => ({
              ...a,
              label: unitLabel(a.unit),
              headName: nameOf(a.headId),
              deputyName: nameOf(a.deputyId),
              canDecide: setsWholeChart(me) && a.byId !== me.id && a.headId !== me.id && a.deputyId !== me.id,
              canWithdraw: a.byId === me.id,
            }))
        : [];
    return {
      installed,
      whole,
      canNameHeads: installed && setsWholeChart(me),
      // P141: add and rename departments (module org-units-v1).
      canEditUnits: installed && unitsReady && setsWholeChart(me),
      unitsInstalled: unitsReady,
      // The HR Administrator's "Name head" sends the choice to the HR Director instead (Fauzan, 9 Dec 2026).
      asksHeads: asksOn && asksHeads(me),
      headAsks,
      meId: me.id,
      people,
      units,
      gaps,
      managerChoices: choices.map((u) => ({ id: u.id, name: u.name, title: u.title })),
      // People the actor may bring under themselves, who are not already directly under them.
      canBring:
        installed && me.role !== 'supervisor'
          ? users
              .filter((u) => this.reaches(me, u, users, wide) && lineManagerOf(u, users).manager?.id !== me.id)
              .map((u) => ({ id: u.id, name: u.name, title: u.title }))
          : [],
      officeUnits: whole ? null : myHeads,
    };
  }

  /** Put a staff member under a manager (or back to the standard line with managerId null). */
  async setLine(user: User, input: { userId?: unknown; managerId?: unknown; reason?: unknown; until?: unknown }) {
    if (!(await this.installed())) throw new BadRequest(ORG_LINES_MISSING);
    const reason = String(input.reason ?? '')
      .trim()
      .slice(0, 300);
    if (reason.length < 3) throw new BadRequest('Give the reason (a few words is enough).');
    const until = this.untilOf(input.until);
    return this.oneAtATime(async (tx) => {
      const users = await this.people(tx);
      const me = users.find((u) => u.id === user.id);
      if (!me || me.role === 'supervisor') throw new AccessDenied('hr.monitor', '(office staff only)');
      const target = users.find((u) => u.id === String(input.userId ?? ''));
      if (!target) throw new NotFound('Staff member');
      if (target.id === me.id) throw new AccessDenied('hr.monitor', '(nobody sets their own line; ask your head or HR)');
      if (isTop(target)) throw new BadRequest('The CEO, the Chairman and the Vice Chairman report to nobody in the chart.');
      const managerId = input.managerId == null || input.managerId === '' ? null : String(input.managerId);
      const manager = managerId ? users.find((u) => u.id === managerId) : null;
      if (managerId && !manager) throw new NotFound('Manager');
      if (manager && manager.id === target.id) throw new BadRequest('Nobody reports to themselves.');
      if (manager && manager.role === 'supervisor' && manager.opsTier !== 'patrol')
        throw new BadRequest('A site officer cannot have staff under them.');
      const wide = delegatedSetter(me, await postSetters(tx));
      if (!this.reaches(me, target, users, wide))
        throw new AccessDenied(
          'hr.monitor',
          '(you can move only people in your own line or your unit; ask the HR Director for a move between heads)',
        );
      if (manager && !setsWholeChart(me) && !wide && headSide(me)) {
        const inMyLine = manager.id === me.id || chainOf(manager, users).some((x) => x.id === me.id);
        const omPick = manager.opsTier === 'om' || manager.opsTier === 'regional';
        // The OGM's delegation covers patrolling officers to OMs; anyone else follows the usual own-line rule.
        const side = headSide(me)!;
        if (target.opsTier === 'patrol' && omPick && !onSide(manager, side))
          throw new AccessDenied('hr.monitor', '(a patrolling officer goes under an OM or a Regional OM of your own side)');
        if (target.opsTier === 'patrol' && !omPick && manager.id !== me.id)
          throw new AccessDenied(
            'hr.monitor',
            '(the OGM or the Operations Director puts a patrolling officer under an OM or a Regional OM)',
          );
        if (!inMyLine && omPick && target.opsTier !== 'patrol')
          throw new AccessDenied('hr.monitor', '(you can put people only under yourself or under someone already in your line)');
      }
      if (manager && !this.managerChoices(me, users, wide).some((u) => u.id === manager.id))
        throw new AccessDenied('hr.monitor', '(you can put people only under yourself or under someone already in your line)');
      if (manager && chainOf(manager, users).some((x) => x.id === target.id))
        throw new BadRequest(`${manager.name} already reports to ${target.name}; that would make a loop.`);
      const id = `line-${target.id}`;
      const at = this.now();
      const row: OrgLine = {
        id,
        kind: 'line',
        userId: target.id,
        managerId,
        until: managerId ? until : null,
        reason,
        by: me.name,
        byId: me.id,
        at,
      };
      const before = await tx.get('orgLines', id);
      // P138 (office): the database store refuses an update that names the row's id; send the fields only.
      if (before) await tx.update('orgLines', id, withoutId(row));
      else await tx.insert('orgLines', row);
      await tx.audit({
        at,
        actor: me.name,
        companyId: null,
        action: 'org.line_set',
        entity: 'hr.monitor',
        entityId: id,
        summary: manager
          ? `${target.name} now reports to ${manager.name}${until ? ` until ${until}` : ''}. Reason: ${reason}`
          : `${target.name} back to the standard line from the job. Reason: ${reason}`,
      });
      return row;
    });
  }

  /** Name the head and deputy of a central department or central company (CEO or HR Director). */
  async setHead(user: User, input: { unit?: unknown; headId?: unknown; deputyId?: unknown; reason?: unknown; until?: unknown }) {
    if (!(await this.installed())) throw new BadRequest(ORG_LINES_MISSING);
    if (asksHeads(user)) return this.askHead(user, input);
    if (!setsWholeChart(user)) throw new AccessDenied('hr.monitor', '(the CEO or the HR Director names heads)');
    return this.nameHead(user, input);
  }

  private async nameHead(
    user: User,
    input: { unit?: unknown; headId?: unknown; deputyId?: unknown; reason?: unknown; until?: unknown },
    asked: HeadAsk | null = null,
  ) {
    const unit = String(input.unit ?? '');
    const unitRows = await this.unitRows();
    if (!isUnitKey(unit) && !unitRows.some((r) => r.key === unit && r.custom && !r.removed && isCustomUnitKey(r.key)))
      throw new BadRequest('Choose the department or central company.');
    const unitName = unitRows.find((r) => r.key === unit)?.label || unitLabel(unit);
    const reason = String(input.reason ?? '')
      .trim()
      .slice(0, 300);
    if (reason.length < 3) throw new BadRequest('Give the reason (a few words is enough).');
    const until = this.untilOf(input.until);
    return this.oneAtATime(async (tx) => {
      const users = await this.people(tx);
      const pick = (v: unknown, what: string) => {
        if (v == null || v === '') return null;
        const u = users.find((x) => x.id === String(v));
        if (!u) throw new NotFound(what);
        if (u.role !== 'pwvsb_officer') throw new BadRequest(`The ${what.toLowerCase()} must be central office staff.`);
        return u;
      };
      const head = pick(input.headId, 'Head');
      const deputy = pick(input.deputyId, 'Deputy');
      if ((head && head.id === user.id) || (deputy && deputy.id === user.id))
        throw new AccessDenied('hr.monitor', '(nobody names themselves; another of the CEO or HR Director does)');
      if (head && deputy && head.id === deputy.id) throw new BadRequest('The head and the deputy must be different people.');
      const id = `head-${unit}`;
      const at = this.now();
      const row: OrgLine = {
        id,
        kind: 'head',
        unit,
        headId: head?.id ?? null,
        deputyId: deputy?.id ?? null,
        until: head || deputy ? until : null,
        reason,
        by: user.name,
        byId: user.id,
        at,
      };
      const before = await tx.get('orgLines', id);
      // P138 (office): the database store refuses an update that names the row's id; send the fields only.
      if (before) await tx.update('orgLines', id, withoutId(row));
      else await tx.insert('orgLines', row);
      await tx.audit({
        at,
        actor: user.name,
        companyId: null,
        action: 'org.head_set',
        entity: 'hr.monitor',
        entityId: id,
        summary: `${unitName}: head ${head?.name ?? 'not named'}, deputy ${deputy?.name ?? 'none'}${until ? `, until ${until}` : ''}. Reason: ${reason}`,
      });
      if (asked) {
        const now = await tx.get('headAsks', asked.id);
        if (!now || now.status !== 'waiting') throw new BadRequest('That head change is no longer waiting.');
        await tx.update('headAsks', asked.id, { status: 'approved', decided: { by: user.name, byId: user.id, at, note: asked.reason } });
      }
      return row;
    });
  }

  private async asksInstalled(): Promise<boolean> {
    return !this.store.hasTable || this.store.hasTable('headAsks');
  }

  /** People a head or deputy may be: central office staff on the chart, never the one asking. */
  private async headPick(user: User, input: { unit?: unknown; headId?: unknown; deputyId?: unknown }) {
    const unit = String(input.unit ?? '');
    if (!isUnitKey(unit)) throw new BadRequest('Choose the department or central company.');
    const users = await this.people();
    const pick = (v: unknown, what: string) => {
      if (v == null || v === '') return null;
      const u = users.find((x) => x.id === String(v));
      if (!u) throw new NotFound(what);
      if (u.role !== 'pwvsb_officer') throw new BadRequest(`The ${what.toLowerCase()} must be central office staff.`);
      return u;
    };
    const head = pick(input.headId, 'Head');
    const deputy = pick(input.deputyId, 'Deputy');
    if ((head && head.id === user.id) || (deputy && deputy.id === user.id))
      throw new AccessDenied('hr.monitor', '(nobody names themselves)');
    if (head && deputy && head.id === deputy.id) throw new BadRequest('The head and the deputy must be different people.');
    return { unit, head, deputy };
  }

  /** The HR Administrator asks; it waits for the CoS, the DCoS or the CEO. One waiting ask per unit. */
  private async askHead(user: User, input: { unit?: unknown; headId?: unknown; deputyId?: unknown; reason?: unknown; until?: unknown }) {
    if (!(await this.asksInstalled())) throw new BadRequest(HEAD_ASKS_MISSING);
    const { unit, head, deputy } = await this.headPick(user, input);
    const reason = String(input.reason ?? '')
      .trim()
      .slice(0, 300);
    if (reason.length < 3) throw new BadRequest('Give the reason (a few words is enough).');
    const until = this.untilOf(input.until);
    const at = this.now();
    return this.store.transaction(async (tx) => {
      await tx.lock?.('headAsks', unit);
      const all = await tx.list('headAsks', {});
      if (all.some((a) => a.unit === unit && a.status === 'waiting'))
        throw new BadRequest(`A head change for ${unitLabel(unit)} is already waiting for the CoS, DCoS or CEO.`);
      const ask: HeadAsk = {
        id: `hda-${sha256Hex(`${unit}|${user.id}|${at}|${all.length}`).slice(0, 16)}`,
        unit,
        headId: head?.id ?? null,
        deputyId: deputy?.id ?? null,
        until: head || deputy ? until : null,
        reason,
        status: 'waiting',
        decided: null,
        by: user.name,
        byId: user.id,
        at,
      };
      await tx.insert('headAsks', ask);
      await tx.audit({
        at,
        actor: user.name,
        companyId: null,
        action: 'org.head_ask',
        entity: 'hr.monitor',
        entityId: ask.id,
        summary: `${unitLabel(unit)}: head ${head?.name ?? 'not named'}, deputy ${deputy?.name ?? 'none'} asked; waits for the CoS, DCoS or CEO. Reason: ${reason}`,
      });
      return { ...ask, asked: true as const };
    });
  }

  /** The CoS, the DCoS or the CEO approves or refuses an ask with a comment; the one who asked may withdraw it. */
  async decideHeadAsk(user: User, input: { id?: unknown; action?: unknown; note?: unknown }) {
    if (!(await this.installed())) throw new BadRequest(ORG_LINES_MISSING);
    if (!(await this.asksInstalled())) throw new BadRequest(HEAD_ASKS_MISSING);
    const ask = await this.store.get('headAsks', String(input.id ?? '').slice(0, 40));
    if (!ask || ask.status !== 'waiting') throw new BadRequest('That head change is not waiting.');
    const action = String(input.action ?? '');
    const note = String(input.note ?? '')
      .trim()
      .slice(0, 300);
    if (note.length < 3) throw new BadRequest('Give a comment (a few words is enough).');
    if (action === 'withdraw') {
      if (ask.byId !== user.id) throw new AccessDenied('hr.monitor', '(only the one who asked withdraws it)');
    } else {
      if (!setsWholeChart(user)) throw new AccessDenied('hr.monitor', '(the CoS, the DCoS or the CEO decides)');
      if (ask.byId === user.id) throw new AccessDenied('hr.monitor', '(never the one who asked)');
      if (action !== 'approve' && action !== 'refuse') throw new BadRequest('Approve or refuse.');
    }
    if (action === 'approve') {
      // Named exactly as asked, by the approver; the ask and the approver's comment go in the reason.
      const row = await this.nameHead(
        user,
        {
          unit: ask.unit,
          headId: ask.headId,
          deputyId: ask.deputyId,
          until: ask.until,
          reason: `${ask.reason} (asked by ${ask.by}; approved: ${note})`.slice(0, 300),
        },
        { ...ask, reason: note },
      );
      return row;
    }
    const at = this.now();
    return this.store.transaction(async (tx) => {
      await tx.lock?.('headAsks', ask.unit);
      const now = await tx.get('headAsks', ask.id);
      if (!now || now.status !== 'waiting') throw new BadRequest('That head change is no longer waiting.');
      const status = action === 'withdraw' ? ('withdrawn' as const) : ('refused' as const);
      await tx.update('headAsks', ask.id, { status, decided: { by: user.name, byId: user.id, at, note } });
      await tx.audit({
        at,
        actor: user.name,
        companyId: null,
        action: `org.head_ask_${status}`,
        entity: 'hr.monitor',
        entityId: ask.id,
        summary: `${unitLabel(ask.unit)}: head change asked by ${ask.by} ${status}. ${note}`,
      });
      return tx.get('headAsks', ask.id);
    });
  }

  /**
   * P141: add a department, rename any department, take an added one away, or change who is in an added one. The CEO
   * or the HR Director (the Chief of Staff or Deputy; the office's owners and global admins open Prima as the CEO).
   * A department Prima comes with keeps its rights and its people (they join it through their account); only its name
   * changes. The reason may be left empty: the chart says where the change was made.
   */
  async setUnit(
    user: User,
    input: { action?: unknown; unit?: unknown; label?: unknown; reason?: unknown; add?: unknown; remove?: unknown },
  ) {
    if (!(await this.unitsInstalled())) throw new BadRequest(ORG_UNITS_MISSING);
    if (!setsWholeChart(user)) throw new AccessDenied('hr.monitor', '(the CEO or the HR Director changes departments)');
    const action = String(input.action ?? '');
    if (!['add', 'rename', 'remove', 'members'].includes(action))
      throw new BadRequest('Choose what to do: add, rename, remove or change the people.');
    const reason =
      String(input.reason ?? '')
        .trim()
        .slice(0, 300) || 'Changed in the org chart';
    const label = String(input.label ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    const ids = (v: unknown) => (Array.isArray(v) ? [...new Set(v.map(String))].slice(0, 300) : []);
    return this.oneAtATime(async (tx) => {
      const rows = await this.unitRows(tx);
      const live = rows.filter((r) => !r.removed);
      const at = this.now();
      const base = { reason, by: user.name, byId: user.id, at };
      const names = [
        ...UNIT_HEAD_KEYS.map((k) => ({ key: k, label: live.find((r) => r.key === k)?.label || unitLabel(k) })),
        ...live.filter((r) => r.custom).map((r) => ({ key: r.key, label: r.label })),
      ];
      const checkLabel = (except?: string) => {
        if (label.length < 2 || label.length > 80) throw new BadRequest('Give the department a name of 2 to 80 characters.');
        if (names.some((x) => x.key !== except && x.label.toLowerCase() === label.toLowerCase()))
          throw new BadRequest(`There is already a department called ${label}.`);
      };
      let row: OrgUnit;
      let summary: string;
      if (action === 'add') {
        checkLabel();
        const slug =
          label
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '_')
            .replace(/^_+|_+$/g, '')
            .slice(0, 36) || 'dept';
        let key = `x_${slug}`;
        for (let n = 2; rows.some((r) => r.key === key); n++) key = `x_${slug}_${n}`;
        row = { id: `unit-${key}`, key, label, custom: true, removed: false, memberIds: [], ...base };
        await tx.insert('orgUnits', row);
        summary = `Department added: ${label}.`;
      } else {
        const unit = String(input.unit ?? '');
        const before = rows.find((r) => r.key === unit);
        const builtIn = isUnitKey(unit);
        if (!builtIn && !(before && before.custom && !before.removed)) throw new BadRequest('Choose the department.');
        if (action === 'rename') {
          checkLabel(unit);
          const old = before?.label || unitLabel(unit);
          row = { id: `unit-${unit}`, key: unit, label, custom: !builtIn, removed: false, memberIds: before?.memberIds ?? [], ...base };
          summary = `Department renamed: ${old} is now ${label}.`;
        } else if (action === 'remove') {
          if (builtIn) throw new BadRequest('A department Prima comes with cannot be taken away; rename it instead.');
          row = { ...before!, removed: true, ...base };
          summary = `Department taken away: ${before!.label}. Its people keep their own departments.`;
        } else {
          if (builtIn) throw new BadRequest('People join a department Prima comes with through their account (Members and roles).');
          const users = await this.people(tx);
          const known = new Set(users.map((u) => u.id));
          const add = ids(input.add).filter((x) => known.has(x));
          const drop = new Set(ids(input.remove));
          if (!add.length && !drop.size) throw new BadRequest('Choose who to add or take out.');
          const memberIds = [...new Set([...(before!.memberIds ?? []).filter((x) => !drop.has(x)), ...add])];
          row = { ...before!, memberIds, ...base };
          const who = (list: string[]) => list.map((x) => users.find((u) => u.id === x)?.name ?? 'someone').join(', ');
          summary = `${before!.label}: ${[add.length ? `added ${who(add)}` : '', drop.size ? `took out ${who([...drop])}` : ''].filter(Boolean).join('; ')}.`;
        }
        if (before) await tx.update('orgUnits', row.id, withoutId(row));
        else await tx.insert('orgUnits', row);
      }
      await tx.audit({
        at,
        actor: user.name,
        companyId: null,
        action: 'org.unit_set',
        entity: 'hr.monitor',
        entityId: row.id,
        summary: `${summary} Reason: ${reason}`,
      });
      return row;
    });
  }

  /** Home line for the CoS, the DCoS and the CEO: heads HR asked for. */
  async homeItems(user: User) {
    if (!setsWholeChart(user) || !(await this.installed()) || !(await this.asksInstalled())) return [];
    const waiting = (await this.store.list('headAsks', {})).filter(
      (a) => a.status === 'waiting' && a.byId !== user.id && a.headId !== user.id && a.deputyId !== user.id,
    );
    if (!waiting.length) return [];
    return [
      {
        tone: 'warn' as const,
        tag: 'HR',
        title: `${waiting.length} head change(s) to approve`,
        detail: waiting
          .slice(0, 3)
          .map((a) => `${unitLabel(a.unit)} (asked by ${a.by})`)
          .join(' · '),
        go: { view: 'orgchart' as const },
      },
    ];
  }
}

/** A row's fields without its id, for an update (the PostgreSQL store refuses a patch that names the id). */
function withoutId<T extends { id: unknown }>(row: T): Omit<T, 'id'> {
  const { id: _id, ...rest } = row;
  return rest;
}
