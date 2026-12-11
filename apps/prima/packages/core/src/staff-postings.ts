import { AccessDenied, CENTRAL_EMPLOYER_IDS, isGroupLeader, isHrDirector } from './access';
import { sha256Hex } from './audit';
import { BadRequest, NotFound } from './service';
import type { Store } from './store';
import { UNIT_DEPARTMENTS, unitHeadsOf } from './unit-heads';
import { dateOf } from './time';
import type { Id, IsoDate, IsoDateTime, User } from './types';
import { registerWall } from './walls';

/**
 * Staff posting (Fauzan, 9 Dec 2026: "Yes. But let the hr admin do also. Some office staff have shifts and majority is
 * office hours"). HR posts an office staff member to a place for dates: a company site, a company office, a branch or a
 * central department. The receiving head accepts, then the HR Director or the HR Administrator approves, each with a
 * comment; nobody approves a posting they prepared or their own. The posting starts on its first day and ends on its
 * last day (or when HR or the receiving head ends it early, with a reason). History is kept; nothing is deleted.
 * Once approved it also (step 2, same day): checks the staff clock against a posted site's fence, and shows the person
 * their posted site or branch only (card "Only that site or branch"); the rest of the receiving company stays closed.
 */
export type PostingPlaceKind = 'site' | 'office' | 'branch' | 'department';
export interface PostingPlace {
  kind: PostingPlaceKind;
  /** Site id, company id (office), branch id, or department key. */
  id: Id;
  name: string;
  /** The company the place belongs to; null for a central department. */
  companyId: Id | null;
}
export interface PostingStep {
  role: 'receiving_head' | 'hr';
  approve: boolean;
  by: string;
  byId: Id;
  at: IsoDateTime;
  note: string;
}
export type PostingStatus = 'waiting_head' | 'waiting_hr' | 'approved' | 'refused' | 'cancelled' | 'ended';
export interface StaffPosting {
  id: Id;
  userId: Id;
  userName: string;
  place: PostingPlace;
  from: IsoDate;
  /** Last day; null while open-ended. */
  until: IsoDate | null;
  /** Office hours (the default) or a shift with its start and end time. */
  hours: { kind: 'office' } | { kind: 'shift'; start: string; end: string };
  reason: string;
  /** Who may accept for the receiving place, fixed when the posting is made (read by the database walls). */
  headIds: Id[];
  status: PostingStatus;
  steps: PostingStep[];
  ended: { on: IsoDate; by: string; byId: Id; at: IsoDateTime; reason: string } | null;
  byId: Id;
  by: string;
  at: IsoDateTime;
}

/**
 * HR prepares and approves postings: the HR Administrator and the HR Director (CoS or DCoS). P187: and the office's
 * system developer (User.developer, with the CEO's access), who has no boundaries; nobody approves their own posting.
 */
export function keepsPostings(u: User): boolean {
  return (
    !u.integration &&
    !u.accessClosedFrom &&
    ((u.role === 'pwvsb_officer' && u.department === 'hr') || isHrDirector(u) || (u.developer === true && u.role === 'director'))
  );
}
/** HR and group leaders see every posting. */
export function seesAllPostings(u: User): boolean {
  return keepsPostings(u) || (!u.integration && isGroupLeader(u));
}
registerWall('staff_posting_keep', keepsPostings);
registerWall('staff_posting_all', seesAllPostings);

const DEPARTMENT_NAME: Record<string, string> = {
  finance: 'Finance',
  hr: 'HR',
  fwm: 'Foreign Worker Management',
  it: 'IT',
  procurement: 'Procurement and Inventory',
  transport: 'Transport',
  arms_control: 'Arms Control',
  asset: 'Asset Management',
  audit: 'ACT (Audit, Compliance and Transformation)',
  operations: 'Operations',
  cms: 'CMS command centre',
  chief_of_staff: 'Chief of Staff office',
  director_office: 'Director Office',
  pdpa: 'PDPA office',
  legal: 'Legal',
  marketing: 'Marketing',
};
const POSTABLE_ROLES: User['role'][] = ['pwvsb_officer', 'company_manager', 'admin_exec'];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const tidy = (v: unknown) =>
  String(v ?? '')
    .replace(/\s+/g, ' ')
    .trim();
const note = (v: unknown, what: string) => {
  const t = tidy(v);
  if (t.length < 3 || t.length > 300) throw new BadRequest(`Give the ${what} (3 to 300 characters).`);
  return t;
};
const overlaps = (a: StaffPosting, from: IsoDate, until: IsoDate | null) =>
  (a.until === null || a.until >= from) && (until === null || a.from <= until);
const live = (p: StaffPosting) => p.status === 'waiting_head' || p.status === 'waiting_hr' || p.status === 'approved';

/** The approved posting a person is on today, if any. */
export function currentPosting(list: StaffPosting[], userId: Id, today: IsoDate): StaffPosting | null {
  return (
    list.find(
      (p) =>
        p.userId === userId &&
        (p.status === 'approved' || (p.status === 'ended' && !!p.ended)) &&
        p.from <= today &&
        (p.until === null || today <= p.until) &&
        (!p.ended || today <= p.ended.on),
    ) ?? null
  );
}

/** The shift a person works on a day under their posting; null on office hours or when not posted. */
export function postingShift(list: StaffPosting[], userId: Id, day: IsoDate): { start: string; end: string } | null {
  const p = currentPosting(list, userId, day);
  return p?.hours.kind === 'shift' ? { start: p.hours.start, end: p.hours.end } : null;
}

/**
 * What a posting shows the person posted (Fauzan, 9 Dec 2026, card "Only that site or branch"): their posted site or
 * branch, and nothing else of the receiving company. No company access is opened; the database hands over only this
 * summary while the posting is current (prima.posted_place, module staff-postings-place-v1).
 */
export interface PostedPlace {
  postingId: Id;
  kind: PostingPlaceKind;
  name: string;
  from: IsoDate;
  until: IsoDate | null;
  hours: StaffPosting['hours'];
  site: {
    code: string;
    name: string;
    client: string;
    address: string;
    lat: number;
    lng: number;
    geofenceM: number;
    branch: string | null;
    posts: number;
    shiftsToday: number;
    openCases: { ref: string; title: string; severity: string; openedAt: IsoDateTime }[];
  } | null;
  branch: { name: string; state: string; sites: { code: string; name: string; address: string }[] } | null;
}

export class StaffPostingService {
  constructor(
    private readonly store: Store,
    private readonly now: () => IsoDateTime,
  ) {}

  private async ready() {
    if (this.store.hasTable && !(await this.store.hasTable('staffPostings')))
      throw new BadRequest('Staff postings are not switched on yet. Ask IT (module staff-postings-v1).');
  }

  /** The places a person can be posted to, with who heads each. */
  private async places(users: User[]): Promise<(PostingPlace & { headIds: Id[] })[]> {
    const [companies, sites, branches] = await Promise.all([
      this.store.list('companies'),
      this.store.list('sites'),
      this.store.list('branches'),
    ]);
    const open = users.filter((u) => !u.integration && !u.accessClosedFrom);
    const companyHeads = (c: Id) =>
      CENTRAL_EMPLOYER_IDS.includes(c)
        ? open.filter((u) => unitHeadsOf(u).includes(`c_${c}`)).map((u) => u.id)
        : open.filter((u) => u.role === 'company_manager' && !u.branchId && u.companyIds.includes(c)).map((u) => u.id);
    const cname = new Map(companies.map((c) => [c.id, c.name]));
    return [
      ...companies.map((c) => ({
        kind: 'office' as const,
        id: c.id,
        name: `${c.name} office`,
        companyId: c.id,
        headIds: companyHeads(c.id),
      })),
      ...branches.map((b) => ({
        kind: 'branch' as const,
        id: b.id,
        name: `${b.name} branch (${cname.get(b.companyId) ?? b.companyId})`,
        companyId: b.companyId,
        headIds: [...new Set([...open.filter((u) => u.branchId === b.id).map((u) => u.id), ...companyHeads(b.companyId)])],
      })),
      ...sites.map((s) => ({
        kind: 'site' as const,
        id: s.id,
        name: `${s.name} (${cname.get(s.companyId) ?? s.companyId})`,
        companyId: s.companyId,
        headIds: companyHeads(s.companyId),
      })),
      ...UNIT_DEPARTMENTS.map((d) => ({
        kind: 'department' as const,
        id: d,
        name: DEPARTMENT_NAME[d] ?? d,
        companyId: null,
        headIds: open.filter((u) => unitHeadsOf(u).includes(`d_${d}`)).map((u) => u.id),
      })),
    ];
  }

  private sees(u: User, p: StaffPosting) {
    return seesAllPostings(u) || p.userId === u.id || p.headIds.includes(u.id);
  }

  /** Postings this person may see, newest first, and what they may do with each. */
  async board(user: User) {
    if (user.integration) throw new AccessDenied('view', '(staff postings)');
    const installed = !this.store.hasTable || (await this.store.hasTable('staffPostings'));
    if (!installed) return { installed, canPrepare: false, mine: null, postings: [], people: [], places: [] };
    const today = dateOf(this.now());
    const all = (await this.store.list('staffPostings', {})).filter((p) => this.sees(user, p));
    const canPrepare = keepsPostings(user);
    const users = canPrepare ? await this.store.list('users', {}) : [];
    return {
      installed,
      canPrepare,
      mine: await this.postedPlace(user),
      postings: all
        .sort((a, b) => b.at.localeCompare(a.at))
        .map((p) => ({ ...p, current: currentPosting([p], p.userId, today) !== null, can: this.can(user, p, today) })),
      people: users
        .filter((u) => POSTABLE_ROLES.includes(u.role) && !u.integration && !u.accessClosedFrom && u.id !== user.id)
        .map((u) => ({ id: u.id, name: u.name, title: u.title }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      places: canPrepare ? (await this.places(users)).map(({ headIds, ...p }) => ({ ...p, hasHead: headIds.length > 0 })) : [],
    };
  }

  private can(user: User, p: StaffPosting, today: IsoDate) {
    const mine = p.userId === user.id || p.byId === user.id;
    return {
      accept: p.status === 'waiting_head' && p.headIds.includes(user.id) && !mine,
      approve: p.status === 'waiting_hr' && keepsPostings(user) && !mine && !p.steps.some((s) => s.byId === user.id),
      cancel: (p.status === 'waiting_head' || p.status === 'waiting_hr') && (p.byId === user.id || keepsPostings(user)),
      end:
        p.status === 'approved' &&
        !p.ended &&
        (p.until === null || p.until >= today) &&
        (keepsPostings(user) || p.headIds.includes(user.id)),
    };
  }

  async act(user: User, action: string, input: Record<string, unknown>) {
    if (action === 'propose') return this.propose(user, input);
    if (action === 'decide') return this.decide(user, input);
    if (action === 'cancel' || action === 'end') return this.close(user, action, input);
    throw new BadRequest('Unknown action');
  }

  /** HR posts a person to a place for dates, with office hours or a shift. */
  async propose(user: User, input: Record<string, unknown>) {
    if (!keepsPostings(user)) throw new AccessDenied('hr.monitor', '(HR prepares staff postings)');
    await this.ready();
    const today = dateOf(this.now());
    const from = String(input.from ?? '');
    const until = input.until ? String(input.until) : null;
    if (!DAY.test(from) || (until !== null && !DAY.test(until))) throw new BadRequest('Give the first day (and the last day, if known).');
    if (from < today) throw new BadRequest('A posting starts today or later.');
    if (until !== null && until < from) throw new BadRequest('The last day is on or after the first day.');
    let hours: StaffPosting['hours'] = { kind: 'office' };
    if (input.hours === 'shift') {
      const start = String(input.shiftStart ?? '');
      const end = String(input.shiftEnd ?? '');
      if (!TIME.test(start) || !TIME.test(end) || start === end) throw new BadRequest('Give the shift start and end (HH:MM).');
      hours = { kind: 'shift', start, end };
    }
    const reason = note(input.reason, 'reason');
    return this.store.transaction(async (tx) => {
      await tx.lock?.('staffPostings', 'postings');
      const users = await tx.list('users', {});
      const who = users.find((u) => u.id === String(input.userId ?? ''));
      if (!who || !POSTABLE_ROLES.includes(who.role) || who.integration || who.accessClosedFrom)
        throw new BadRequest('Choose an office staff member.');
      if (who.id === user.id) throw new BadRequest('Another person in HR posts you.');
      const place = (await this.places(users)).find((p) => p.kind === input.placeKind && p.id === String(input.placeId ?? ''));
      if (!place) throw new BadRequest('Choose the place from the list.');
      const clash = (await tx.list('staffPostings', {})).find(
        (p) => p.userId === who.id && live(p) && !p.ended && overlaps(p, from, until),
      );
      if (clash) throw new BadRequest(`${who.name} already has a posting to ${clash.place.name} in those dates. End or cancel it first.`);
      const at = this.now();
      const headIds = place.headIds.filter((h) => h !== who.id);
      const row: StaffPosting = {
        id: `spo-${sha256Hex(`${who.id}|${place.kind}|${place.id}|${from}|${at}`).slice(0, 16)}`,
        userId: who.id,
        userName: who.name,
        place: { kind: place.kind, id: place.id, name: place.name, companyId: place.companyId },
        from,
        until,
        hours,
        reason,
        headIds,
        // With no head named for the place, HR approves alone and the record says so.
        status: headIds.length ? 'waiting_head' : 'waiting_hr',
        steps: [],
        ended: null,
        byId: user.id,
        by: user.name,
        at,
      };
      await tx.insert('staffPostings', row);
      await tx.audit({
        at,
        actor: user.name,
        companyId: place.companyId,
        action: 'hr.posting_propose',
        entity: 'hr.monitor',
        entityId: row.id,
        summary:
          `${who.name} posted to ${place.name} from ${from}${until ? ` to ${until}` : ''}${headIds.length ? '' : ' (no head named for the place: HR approves alone)'}. Reason: ${reason}`.slice(
            0,
            900,
          ),
      });
      return row;
    });
  }

  /** The receiving head accepts or refuses, then HR approves or refuses; each with a comment. */
  async decide(user: User, input: Record<string, unknown>) {
    await this.ready();
    const approve = input.approve === true;
    const comment = note(input.note, 'comment');
    return this.store.transaction(async (tx) => {
      const id = String(input.id ?? '').slice(0, 40);
      await tx.lock?.('staffPostings', id);
      const p = await tx.get('staffPostings', id);
      if (!p || !this.sees(user, p)) throw new NotFound('Posting');
      const can = this.can(user, p, dateOf(this.now()));
      if (!can.accept && !can.approve)
        throw new AccessDenied('hr.monitor', '(the receiving head, then HR, decide a posting; never their own)');
      const at = this.now();
      const step: PostingStep = { role: can.accept ? 'receiving_head' : 'hr', approve, by: user.name, byId: user.id, at, note: comment };
      const status: PostingStatus = !approve ? 'refused' : can.accept ? 'waiting_hr' : 'approved';
      await tx.update('staffPostings', p.id, { steps: [...p.steps, step], status });
      await tx.audit({
        at,
        actor: user.name,
        companyId: p.place.companyId,
        action: 'hr.posting_decide',
        entity: 'hr.monitor',
        entityId: p.id,
        summary:
          `${p.userName} to ${p.place.name}: ${step.role === 'hr' ? 'HR' : 'receiving head'} ${approve ? 'agreed' : 'refused'}. ${comment}`.slice(
            0,
            900,
          ),
      });
      return tx.get('staffPostings', p.id);
    });
  }

  /** Cancel a waiting posting, or end an approved one on a day (today or later), with a reason. */
  async close(user: User, action: 'cancel' | 'end', input: Record<string, unknown>) {
    await this.ready();
    const reason = note(input.reason, 'reason');
    const today = dateOf(this.now());
    return this.store.transaction(async (tx) => {
      const id = String(input.id ?? '').slice(0, 40);
      await tx.lock?.('staffPostings', id);
      const p = await tx.get('staffPostings', id);
      if (!p || !this.sees(user, p)) throw new NotFound('Posting');
      const can = this.can(user, p, today);
      if (!(action === 'cancel' ? can.cancel : can.end))
        throw new AccessDenied('hr.monitor', `(this posting cannot be ${action === 'cancel' ? 'cancelled' : 'ended'} by you)`);
      const at = this.now();
      let patch: Partial<StaffPosting>;
      if (action === 'cancel') patch = { status: 'cancelled', ended: { on: today, by: user.name, byId: user.id, at, reason } };
      else {
        const on = String(input.on ?? today);
        if (!DAY.test(on) || on < today || on < p.from || (p.until !== null && on > p.until))
          throw new BadRequest('The last day is today or later, inside the posting.');
        patch = { status: 'ended', ended: { on, by: user.name, byId: user.id, at, reason } };
      }
      await tx.update('staffPostings', p.id, patch);
      await tx.audit({
        at,
        actor: user.name,
        companyId: p.place.companyId,
        action: `hr.posting_${action}`,
        entity: 'hr.monitor',
        entityId: p.id,
        summary:
          `${p.userName} to ${p.place.name} ${action === 'cancel' ? 'cancelled' : `ends on ${patch.ended!.on}`}. Reason: ${reason}`.slice(
            0,
            900,
          ),
      });
      return tx.get('staffPostings', p.id);
    });
  }

  /** The person's own posted site or branch today, with only what they need there; null when not posted there. */
  async postedPlace(user: User): Promise<PostedPlace | null> {
    if (user.integration || (this.store.hasTable && !(await this.store.hasTable('staffPostings')))) return null;
    if (this.store.postedPlace) return this.store.postedPlace();
    const today = dateOf(this.now());
    const p = currentPosting(await this.store.list('staffPostings', { userId: user.id }), user.id, today);
    if (!p) return null;
    const out: PostedPlace = {
      postingId: p.id,
      kind: p.place.kind,
      name: p.place.name,
      from: p.from,
      until: p.ended?.on ?? p.until,
      hours: p.hours,
      site: null,
      branch: null,
    };
    if (p.place.kind === 'site') {
      const site = await this.store.get('sites', p.place.id);
      if (site) {
        const branch = await this.store.get('branches', site.branchId);
        out.site = {
          code: site.code,
          name: site.name,
          client: site.client,
          address: site.address,
          lat: site.lat,
          lng: site.lng,
          geofenceM: site.geofenceM,
          branch: branch?.name ?? null,
          posts: (await this.store.list('posts', { siteId: site.id })).length,
          shiftsToday: (await this.store.list('shifts', { siteId: site.id })).filter((x) => x.date === today && x.status === 'published')
            .length,
          openCases: (await this.store.list('cases', { siteId: site.id }))
            .filter((c) => c.status !== 'closed')
            .sort((x, y) => y.openedAt.localeCompare(x.openedAt))
            .slice(0, 20)
            .map((c) => ({ ref: c.ref, title: c.title, severity: c.severity, openedAt: c.openedAt })),
        };
      }
    } else if (p.place.kind === 'branch') {
      const b = await this.store.get('branches', p.place.id);
      if (b)
        out.branch = {
          name: b.name,
          state: b.state,
          sites: (await this.store.list('sites', { companyId: b.companyId }))
            .filter((x) => x.branchId === b.id)
            .map((x) => ({ code: x.code, name: x.name, address: x.address }))
            .sort((x, y) => x.code.localeCompare(y.code)),
        };
    }
    return out;
  }

  /** Postings this sign-in may read (the database walls decide on PostgreSQL); none before the module. */
  async readable(): Promise<StaffPosting[]> {
    if (this.store.hasTable && !(await this.store.hasTable('staffPostings'))) return [];
    return this.store.list('staffPostings', {});
  }

  /**
   * The person as the staff clock sees them: posted to a site today, their clock base is that site's fence; otherwise
   * their own base (office places get a pin in a later step).
   */
  async clockUser(user: User): Promise<User> {
    if (user.integration || (this.store.hasTable && !(await this.store.hasTable('staffPostings')))) return user;
    const mine = currentPosting(await this.store.list('staffPostings', { userId: user.id }), user.id, dateOf(this.now()));
    if (mine?.place.kind !== 'site') return user;
    const site = await this.store.get('sites', mine.place.id);
    if (!site || typeof site.lat !== 'number' || typeof site.lng !== 'number') return user;
    return { ...user, base: { name: site.name, lat: site.lat, lng: site.lng, radiusM: site.geofenceM } };
  }

  /** Home lines: postings waiting for this person, and their own posting starting or running. */
  async homeItems(user: User) {
    if (user.integration || (this.store.hasTable && !(await this.store.hasTable('staffPostings')))) return [];
    const today = dateOf(this.now());
    const list = (await this.store.list('staffPostings', {})).filter((p) => this.sees(user, p));
    const waiting = list.filter((p) => {
      const c = this.can(user, p, today);
      return c.accept || c.approve;
    });
    const out: { tone: 'warn' | 'info'; tag: string; title: string; detail: string; go: { view: 'postings' } }[] = [];
    if (waiting.length)
      out.push({
        tone: 'warn',
        tag: 'HR',
        title: `${waiting.length} staff posting(s) to decide`,
        detail: waiting
          .slice(0, 3)
          .map((p) => `${p.userName} to ${p.place.name}`)
          .join(' · '),
        go: { view: 'postings' },
      });
    const mine = currentPosting(list, user.id, today);
    if (mine)
      out.push({
        tone: 'info',
        tag: 'Posting',
        title: `You are posted to ${mine.place.name}`,
        detail: `${mine.from} to ${mine.ended?.on ?? mine.until ?? 'further notice'}, ${mine.hours.kind === 'shift' ? `shift ${mine.hours.start}-${mine.hours.end}` : 'office hours'}`,
        go: { view: 'postings' },
      });
    return out;
  }
}
