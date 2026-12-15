import { AccessDenied, accessClosed } from './access';
import { accountRoles } from './accounts-access';
import { sha256Hex } from './audit';
import { BadRequest, NotFound } from './service';
import type { Store } from './store';
import { dateOf } from './time';
import type { Id, IsoDateTime, User } from './types';

/**
 * One person, more than one post (Fauzan, 12 Dec 2026: "Yes proceed. Because some job are done by one person for now";
 * then "Yes add. Make need ceo approval as a button that can turn on and off by ceo. For now, to make sure staff entered
 * all, make no need approval from ceo"). In Accounts and access, IT or HR links a second Prima account (one with no
 * Microsoft account yet) to the same person as an account that has one, so that person signs in once and picks the post
 * under My post. At most MAX_EXTRA_POSTS accounts per person. The CEO's switch decides whether a link waits for the
 * CEO; it starts off. In the database every write goes through prima.extra_post_* (module extra-posts-v1).
 */
export const MAX_EXTRA_POSTS = 3;

export interface ExtraPost {
  id: Id;
  userId: Id;
  sameAsId: Id;
  status: 'waiting' | 'linked' | 'refused' | 'unlinked';
  reason: string;
  by: string;
  byId: Id;
  at: IsoDateTime;
  decidedBy?: string | null;
  decidedAt?: IsoDateTime | null;
  comment?: string | null;
  /** Taken off again (Fauzan, 15 Dec 2026, "Yes proceed" to an Unlink for a wrong link): who, when and why. */
  unlinkedBy?: string | null;
  unlinkedAt?: IsoDateTime | null;
  unlinkReason?: string | null;
  /** The Microsoft account, kept for sign-in; never sent to a screen. */
  oid?: string;
}

export interface ExtraPostRule {
  id: 'rule';
  ceoApproves: boolean;
  by: string;
  byId: Id;
  at: IsoDateTime;
  reason: string;
}

const tidy = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const CONTROL = /[\u0000-\u001f\u007f]/;

function reasonOf(v: unknown): string {
  const r = tidy(v);
  if (r.length < 3 || r.length > 300 || CONTROL.test(String(v ?? ''))) throw new BadRequest('Give the reason (3 to 300 characters).');
  return r;
}

const openStaff = (u: User | undefined, today: string): u is User =>
  !!u && !u.integration && u.role !== 'guard' && u.role !== 'site_device' && !accessClosed(u, today);

export class ExtraPostsService {
  constructor(
    private readonly store: Store,
    private readonly clock: () => IsoDateTime,
  ) {}

  private async installed(tx: Store = this.store) {
    return !tx.hasTable || (await tx.hasTable('extraPosts'));
  }

  private async rule(tx: Store): Promise<boolean> {
    const r = (await tx.list('extraPostRule', {}).catch(() => [] as ExtraPostRule[]))[0];
    return r?.ceoApproves === true;
  }

  /** What Accounts and access shows: the switch, the links and who can be linked. */
  async board(user: User) {
    const today = dateOf(this.clock());
    const me = await this.store.get('users', user.id);
    const r = accountRoles(me, today);
    if (!r.view) throw new AccessDenied('view', '(Accounts and Access: IT, HR, the HR Director and the CEO only)');
    const installed = await this.installed();
    if (!installed)
      return {
        installed,
        ceoApproves: false,
        canAsk: false,
        canUnlink: false,
        canDecide: false,
        canSwitch: false,
        rows: [],
        accounts: [],
        people: [],
      };
    const [rows, users] = await Promise.all([this.store.list('extraPosts', {}), this.store.list('users', {})]);
    const name = (id: Id) => users.find((u) => u.id === id)?.name ?? id;
    const live = users.filter((u) => openStaff(u, today));
    return {
      installed,
      ceoApproves: await this.rule(this.store),
      canAsk: r.prepare || r.approve,
      canUnlink: r.prepare || r.approve,
      canDecide: r.ceo,
      canSwitch: r.ceo,
      rows: rows
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, 50)
        .map(({ oid: _o, ...x }) => ({ ...x, name: name(x.userId), sameAs: name(x.sameAsId) })),
      /** Accounts with no Microsoft account yet: the extra post. */
      accounts: live.filter((u) => !u.entraOid).map((u) => ({ id: u.id, name: u.name, title: u.title })),
      /** Accounts already signed in with Microsoft: the person it belongs to. */
      people: live.filter((u) => !!u.entraOid).map((u) => ({ id: u.id, name: u.name, title: u.title })),
    };
  }

  /** IT, HR, the HR Director or the CEO links an extra post; it waits for the CEO only while the CEO's switch is on. */
  async ask(user: User, input: Record<string, unknown>) {
    const reason = reasonOf(input.reason);
    if (!(await this.installed())) throw new BadRequest('Extra posts are not switched on yet. Ask IT (module extra-posts-v1).');
    const userId = String(input.userId ?? '').slice(0, 160);
    const sameAsId = String(input.sameAsId ?? '').slice(0, 160);
    const at = this.clock();
    const id = `xpost-${sha256Hex(`${userId}|${sameAsId}|${at}|${user.id}`).slice(0, 16)}`;
    return this.store.transaction(async (tx) => {
      if (tx.extraPost) {
        const row = (await tx.extraPost('ask', { id, userId, sameAsId, reason })) as unknown as ExtraPost;
        await this.audit(
          user,
          at,
          id,
          `${row.status === 'linked' ? 'Linked' : 'Asked to link'} ${userId} as another post of the same person as ${sameAsId}. Reason: ${reason}`,
          tx,
        );
        return row;
      }
      const today = dateOf(at);
      const me = await tx.get('users', user.id);
      const r = accountRoles(me, today);
      if (!me || !(r.prepare || r.approve)) throw new AccessDenied('view', '(IT, HR, the HR Director or the CEO links an extra post)');
      const [target, same] = [await tx.get('users', userId), await tx.get('users', sameAsId)];
      if (!target || !same) throw new NotFound('Staff member');
      this.checkPair(target, same, today);
      const holders = (await tx.list('users', {})).filter((u) => u.entraOid === same.entraOid);
      if (holders.length >= MAX_EXTRA_POSTS) throw new BadRequest(`${same.name} already holds ${MAX_EXTRA_POSTS} posts, the most allowed.`);
      if ((await tx.list('extraPosts', {})).some((x) => x.userId === userId && x.status === 'waiting'))
        throw new BadRequest(`${target.name} is already waiting for the CEO.`);
      const now = !(await this.rule(tx)) || r.ceo;
      const row: ExtraPost = {
        id,
        userId,
        sameAsId,
        status: now ? 'linked' : 'waiting',
        reason,
        by: me.name,
        byId: me.id,
        at,
        oid: same.entraOid!,
      };
      if (now) await tx.update('users', userId, { entraOid: same.entraOid } as Partial<User>);
      await tx.insert('extraPosts', row);
      await this.audit(
        me,
        at,
        id,
        `${now ? 'Linked' : 'Asked to link'} ${target.name} as another post of the same person as ${same.name}. Reason: ${reason}`,
        tx,
      );
      const { oid: _o, ...out } = row;
      return out;
    });
  }

  /** The CEO approves or refuses a waiting link, with a comment. */
  async decide(user: User, input: Record<string, unknown>) {
    const comment = reasonOf(input.comment);
    const ok = input.approve === true;
    const id = String(input.id ?? '').slice(0, 160);
    const at = this.clock();
    return this.store.transaction(async (tx) => {
      if (tx.extraPost) {
        const row = await tx.extraPost('decide', { id, ok, comment });
        await this.audit(user, at, id, `${ok ? 'Approved' : 'Refused'} the extra post link. ${comment}`, tx);
        return row;
      }
      const today = dateOf(at);
      const me = await tx.get('users', user.id);
      if (!accountRoles(me, today).ceo) throw new AccessDenied('view', '(the CEO approves an extra post)');
      const row = await tx.get('extraPosts', id);
      if (!row || row.status !== 'waiting') throw new BadRequest('That link is not waiting.');
      const [target, same] = [await tx.get('users', row.userId), await tx.get('users', row.sameAsId)];
      if (ok) {
        if (!target || !same) throw new NotFound('Staff member');
        this.checkPair(target, same, today);
        if ((await tx.list('users', {})).filter((u) => u.entraOid === same.entraOid).length >= MAX_EXTRA_POSTS)
          throw new BadRequest(`${same.name} already holds ${MAX_EXTRA_POSTS} posts, the most allowed.`);
        await tx.update('users', row.userId, { entraOid: same.entraOid } as Partial<User>);
      }
      const patch = {
        status: ok ? ('linked' as const) : ('refused' as const),
        decidedBy: me!.name,
        decidedAt: at,
        comment,
        oid: same?.entraOid ?? row.oid,
      };
      await tx.update('extraPosts', id, patch);
      await this.audit(me!, at, id, `${ok ? 'Approved' : 'Refused'} the extra post link for ${target?.name ?? row.userId}. ${comment}`, tx);
      return { ...row, ...patch, oid: undefined };
    });
  }

  /** The CEO turns the approval on or off, with a reason. */
  async setRule(user: User, input: Record<string, unknown>) {
    const reason = reasonOf(input.reason);
    const on = input.ceoApproves === true;
    const at = this.clock();
    return this.store.transaction(async (tx) => {
      if (tx.extraPost) {
        const row = await tx.extraPost('rule', { on, reason });
        await this.audit(user, at, 'extra-post-rule', `CEO approval for extra posts ${on ? 'on' : 'off'}. Reason: ${reason}`, tx);
        return row;
      }
      const me = await tx.get('users', user.id);
      if (!accountRoles(me, dateOf(at)).ceo) throw new AccessDenied('view', '(the CEO turns the approval for extra posts on or off)');
      const row: ExtraPostRule = { id: 'rule', ceoApproves: on, by: me!.name, byId: me!.id, at, reason };
      if (await tx.get('extraPostRule', 'rule')) await tx.update('extraPostRule', 'rule', row);
      else await tx.insert('extraPostRule', row);
      await this.audit(me!, at, 'extra-post-rule', `CEO approval for extra posts ${on ? 'on' : 'off'}. Reason: ${reason}`, tx);
      return row;
    });
  }

  /**
   * IT, HR, the HR Director or the CEO takes a wrong link off again, with a reason (Fauzan, 15 Dec 2026: "Yes proceed"
   * to an Unlink button). The extra account loses the person's Microsoft sign-in and keeps its own records; the link
   * row is kept as unlinked. Nobody unlinks a link on their own accounts.
   */
  async unlink(user: User, input: Record<string, unknown>) {
    const reason = reasonOf(input.reason);
    if (!(await this.installed())) throw new BadRequest('Extra posts are not switched on yet. Ask IT (module extra-posts-v1).');
    const id = String(input.id ?? '').slice(0, 160);
    const at = this.clock();
    return this.store.transaction(async (tx) => {
      if (tx.extraPost) {
        const row = await tx.extraPost('unlink', { id, reason });
        await this.audit(user, at, id, `Unlinked the extra post. Reason: ${reason}`, tx);
        return row;
      }
      const me = await tx.get('users', user.id);
      const r = accountRoles(me, dateOf(at));
      if (!me || !(r.prepare || r.approve)) throw new AccessDenied('view', '(IT, HR, the HR Director or the CEO unlinks an extra post)');
      const row = await tx.get('extraPosts', id);
      if (!row || row.status !== 'linked') throw new BadRequest('That link is not linked now.');
      if (row.userId === me.id || row.sameAsId === me.id)
        throw new AccessDenied('view', '(nobody unlinks their own extra post; someone else in IT or HR does)');
      const target = await tx.get('users', row.userId);
      if (target?.entraOid && row.oid && target.entraOid.toLowerCase() === row.oid.toLowerCase())
        await tx.update('users', row.userId, { entraOid: undefined } as Partial<User>);
      const patch = { status: 'unlinked' as const, unlinkedBy: me.name, unlinkedAt: at, unlinkReason: reason };
      await tx.update('extraPosts', id, patch);
      await this.audit(me, at, id, `Unlinked ${target?.name ?? row.userId} from the same person's sign-in. Reason: ${reason}`, tx);
      const { oid: _o, ...out } = { ...row, ...patch };
      return out;
    });
  }

  /** One door for the screen: ask, decide, rule or unlink. */
  act(user: User, action: string, input: Record<string, unknown>) {
    if (action === 'ask') return this.ask(user, input);
    if (action === 'unlink') return this.unlink(user, input);
    if (action === 'decide') return this.decide(user, input);
    if (action === 'rule') return this.setRule(user, input);
    throw new BadRequest('Unknown action');
  }

  private checkPair(target: User, same: User, today: string) {
    if (target.id === same.id) throw new BadRequest('Choose two different accounts.');
    if (!openStaff(target, today) || !openStaff(same, today)) throw new BadRequest('Both accounts must be open staff accounts.');
    if (target.entraOid) throw new BadRequest(`${target.name} is already signed in with a Microsoft account.`);
    if (!same.entraOid) throw new BadRequest(`${same.name} has no Microsoft account yet: link it first in Accounts and access.`);
  }

  private async audit(me: User, at: IsoDateTime, id: Id, summary: string, tx: Store = this.store) {
    await tx.audit({
      at,
      actor: me.name,
      companyId: null,
      action: 'account.extra_post',
      entity: 'user',
      entityId: id,
      summary: summary.slice(0, 900),
    });
  }
}
