import { AccessDenied, accessClosed } from './access';
import { sha256Hex } from './audit';
import { onOrgChart, seesWholeChart, setsWholeChart } from './org-structure';
import { RULES } from './rules';
import { BadRequest } from './service';
import { POSTS, postOf } from './staff-posts';
import type { PostNote } from './staff-posts';
import type { Store } from './store';
import { addDays, dateOf } from './time';
import type { Id, IsoDate, IsoDateTime, User } from './types';
import { lineManagerOf } from './work';

/**
 * Train my team (Fauzan, 28 Nov 2026: "The biggest problem now is staff that climb the ladder. Dont know how to train
 * staff under him to do the things needed").
 *
 * Built on the staff posts map (staff-posts.ts): each post's duties, what it approves and HR's own job description lines
 * become the post's skill list. Nothing new is invented per person and no permission is added: this screen only keeps
 * who coached whom on which line of their post, and when.
 *
 * 1. Skill list: every line of the person's post (duties, approvals, HR lines).
 * 2. Coaching in three steps (rule TEAM-TRAINING): the manager shows how, the person does it with the manager, then the
 *    person does it alone and the manager writes what they saw (the proof). The coach is the person's line manager, or
 *    that manager's own manager standing in. Nobody signs their own line. Each step is signed once and kept.
 * 3. Handover: the person leaving a post (or their manager, when they have gone) writes open work, contacts and how
 *    things are done for the new holder, who confirms it or says what is missing.
 * 4. New manager track: anyone with staff under them follows a fixed list of leading habits over 90 days. Their own line
 *    manager (or the HR Director or the CEO) starts it and signs each item with a comment; never the person themself.
 * 5. Progress: the coach sees their team, their manager sees each team under them, the HR Director, central HR and the
 *    group leaders see every team. Prima flags, people decide: nothing here moves, rates or disciplines anyone.
 *
 * Module team-training-v1 (not on the release list) holds prima.coach_signs, prima.lead_tracks and prima.post_handovers.
 */

export type CoachStep = 'shown' | 'with' | 'alone';
export const COACH_STEPS: readonly CoachStep[] = ['shown', 'with', 'alone'];
export const COACH_STEP_LABEL: Record<CoachStep, string> = {
  shown: 'Shown how',
  with: 'Did it with the manager',
  alone: 'Does it alone',
};

/** One coaching sign: a step of one skill line for one person, or one item of a new manager's track. Kept for good. */
export interface CoachSign {
  id: Id;
  kind: 'skill' | 'lead';
  /** The person being coached (the team member, or the new manager on the track). */
  traineeId: Id;
  trainee: string;
  /** The post key the skill belongs to (for a track item, the new manager's post at the time). */
  post: string;
  /** The skill key (a hash of the post and the line) or the track item key. */
  skill: string;
  /** The line as it read when signed. */
  skillText: string;
  /** The coaching step; track items are 'done'. */
  step: CoachStep | 'done';
  note: string;
  /** What the signer saw (required for "Does it alone"). */
  proof?: string;
  by: string;
  byId: Id;
  at: IsoDateTime;
}

/** A new manager's 90-day track, started by their own line manager, the HR Director or the CEO. */
export interface LeadTrack {
  id: Id;
  userId: Id;
  name: string;
  post: string;
  startedOn: IsoDate;
  reason: string;
  by: string;
  byId: Id;
  at: IsoDateTime;
}

/** A handover from the person leaving a post to the new holder. */
export interface PostHandover {
  id: Id;
  post: string;
  fromId: Id;
  from: string;
  toId: Id;
  to: string;
  openWork: string[];
  contacts: string[];
  howTo: string[];
  writtenBy: string;
  writtenById: Id;
  writtenAt: IsoDateTime;
  status: 'written' | 'received' | 'gaps';
  receivedAt?: IsoDateTime;
  receivedNote?: string;
  /** Who else may read it: the line managers of both people when it was written (the database reads this list). */
  seenBy: Id[];
}

/** The fixed new manager track. Each item is due this many days after the track starts (rule TEAM-TRAINING). */
export const LEAD_TRACK: readonly { key: string; day: number; text: string }[] = Object.freeze([
  { key: 'meet-each', day: 30, text: 'Met each person under you one to one and wrote down what each one does now.' },
  { key: 'handover', day: 30, text: 'Got the handover from the person before you, or told your manager why there was none.' },
  { key: 'skill-gaps', day: 30, text: "Went through each person's skill list here and chose who to coach first, and on what." },
  { key: 'tasks-proof', day: 60, text: 'Gives work as tasks with a due date and proof, not by word of mouth.' },
  { key: 'weekly-1to1', day: 60, text: 'Has held a weekly 1:1 with each person for four weeks in a row.' },
  { key: 'coach-three', day: 60, text: 'Has taken at least one skill through all three steps with each person.' },
  { key: 'reasons', day: 60, text: 'Approves or returns work with a written reason, and never approves their own.' },
  { key: 'backup', day: 90, text: 'Has named a backup for each key duty of the team.' },
  { key: 'team-ready', day: 90, text: 'The team does at least half of its skill lines alone.' },
  { key: 'review', day: 90, text: 'Talked the 90 days through with their own manager and agreed what to work on next.' },
]);

export const TEAM_TRAINING_MISSING = 'Train my team is not switched on yet. Ask IT (module team-training-v1).';

const tidy = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/;
const text = (v: unknown, what: string, min = 3, max = 300) => {
  if (typeof v === 'string' && CONTROL.test(v)) throw new BadRequest(`${what}: plain text only.`);
  const t = tidy(v);
  if (t.length < min || t.length > max) throw new BadRequest(`${what} (${min} to ${max} characters).`);
  return t;
};
const lines = (v: unknown, what: string): string[] => {
  const raw = Array.isArray(v) ? (v as unknown[]) : typeof v === 'string' ? v.split('\n') : [];
  if (raw.some((l) => typeof l === 'string' && CONTROL.test(l))) throw new BadRequest(`${what}: plain text only.`);
  const out = raw.map(tidy).filter(Boolean);
  if (out.length > 30 || out.some((l) => l.length > 300)) throw new BadRequest(`${what}: at most 30 lines of at most 300 characters each.`);
  return out;
};

/** The key of one skill line: stable while the line's words stay the same. */
export function skillKey(post: string, line: string): string {
  return sha256Hex(`${post}|${line}`).slice(0, 16);
}

/** The skill list of a post: its duties, what it approves and HR's own lines (staff-posts.ts). */
export function skillsOfPost(post: string | null, notes: PostNote[]): { key: string; text: string; from: 'duty' | 'approves' | 'hr' }[] {
  const p = POSTS.find((x) => x.key === post);
  if (!p) return [];
  const out = [
    ...p.duties.map((t) => ({ text: t, from: 'duty' as const })),
    ...p.approves.map((t) => ({ text: `Decides: ${t}, with a written reason.`, from: 'approves' as const })),
    ...(notes.find((x) => x.id === p.key)?.lines ?? []).map((t) => ({ text: t, from: 'hr' as const })),
  ];
  const seen = new Set<string>();
  return out.map((s) => ({ ...s, key: skillKey(p.key, s.text) })).filter((s) => (seen.has(s.key) ? false : (seen.add(s.key), true)));
}

export class TeamTrainingService {
  constructor(
    private readonly store: Store,
    private readonly clock: () => IsoDateTime,
  ) {}

  private today(): IsoDate {
    return dateOf(this.clock());
  }

  private async installed(): Promise<boolean> {
    if (!this.store.hasTable) return true;
    for (const t of ['coachSigns', 'leadTracks', 'postHandovers'] as const) if (!(await this.store.hasTable(t))) return false;
    return true;
  }

  private async people() {
    const today = this.today();
    const all = await this.store.list('users', {});
    const users = all.filter((u) => onOrgChart(u, today) && u.role !== 'supervisor');
    const managerOf = new Map(users.map((u) => [u.id, lineManagerOf(u, users).manager?.id ?? null]));
    const under = (id: Id) => users.filter((u) => managerOf.get(u.id) === id);
    return { all, users, managerOf, under, today };
  }

  private async me(user: User): Promise<User> {
    const me = await this.store.get('users', user.id);
    if (!me || !onOrgChart(me, this.today()) || me.role === 'supervisor') throw new AccessDenied('view', '(office staff only)');
    return me;
  }

  /** Who may coach this person: their line manager, or that manager's own manager standing in. Never themself. */
  private coaches(traineeId: Id, managerOf: Map<Id, Id | null>): Id[] {
    const m = managerOf.get(traineeId) ?? null;
    const up = m ? (managerOf.get(m) ?? null) : null;
    return [m, up].filter((x): x is Id => !!x && x !== traineeId);
  }

  /** Who may start and sign a new manager's track: their line manager, the HR Director or the CEO. Never themself. */
  private trackSigner(me: User, managerId: Id, managerOf: Map<Id, Id | null>): boolean {
    if (me.id === managerId || accessClosed(me, this.today())) return false;
    return managerOf.get(managerId) === me.id || setsWholeChart(me);
  }

  /** The board: my own skills, my team, my track as a new manager, the teams under me and (for HR and leaders) every team. */
  async board(user: User) {
    const me = await this.me(user);
    const installed = await this.installed();
    const { users, managerOf, under, today } = await this.people();
    const [notes, signs, tracks, handovers] = await Promise.all([
      this.store.list('postNotes', {}).catch(() => [] as PostNote[]),
      installed ? this.store.list('coachSigns', {}).catch(() => [] as CoachSign[]) : Promise.resolve([] as CoachSign[]),
      installed ? this.store.list('leadTracks', {}).catch(() => [] as LeadTrack[]) : Promise.resolve([] as LeadTrack[]),
      installed ? this.store.list('postHandovers', {}).catch(() => [] as PostHandover[]) : Promise.resolve([] as PostHandover[]),
    ]);
    const rule = RULES.teamTraining.value;
    const label = (key: string | null) => POSTS.find((p) => p.key === key)?.label ?? 'No post matched';
    const byId = new Map(users.map((u) => [u.id, u]));
    const whole = seesWholeChart(me);
    const closed = accessClosed(me, today);

    const skillView = (u: User) => {
      const post = postOf(u);
      const mine = signs.filter((s) => s.kind === 'skill' && s.traineeId === u.id && s.post === post);
      const skills = skillsOfPost(post, notes).map((s) => {
        const done = COACH_STEPS.map((step) => {
          const sg = mine.find((x) => x.skill === s.key && x.step === step);
          return {
            step,
            label: COACH_STEP_LABEL[step],
            signed: sg ? { by: sg.by, at: sg.at, note: sg.note, proof: sg.proof ?? null } : null,
          };
        });
        const next = done.find((d) => !d.signed)?.step ?? null;
        return { key: s.key, text: s.text, from: s.from, steps: done, next, ready: !next };
      });
      const last =
        mine
          .map((s) => s.at)
          .sort()
          .at(-1) ?? null;
      const ready = skills.filter((s) => s.ready).length;
      const started = skills.filter((s) => s.steps.some((d) => d.signed)).length;
      const stuck = !!last && ready < skills.length && dateOf(last) <= addDays(today, -rule.stuckDays);
      return {
        post,
        postLabel: label(post),
        skills,
        ready,
        started,
        total: skills.length,
        last,
        stuck,
        notStarted: !last && skills.length > 0,
      };
    };

    const member = (u: User) => {
      const v = skillView(u);
      return {
        id: u.id,
        name: u.name,
        title: u.title,
        ...v,
        canSign: installed && !closed && this.coaches(u.id, managerOf).includes(me.id),
      };
    };

    const trackView = (m: User) => {
      const t = tracks.filter((x) => x.userId === m.id).sort((a, b) => b.at.localeCompare(a.at))[0] ?? null;
      const mine = signs.filter((s) => s.kind === 'lead' && s.traineeId === m.id && (!t || s.at >= t.at));
      const team = under(m.id);
      const teamViews = team.map(skillView);
      const teamTotal = teamViews.reduce((a, v) => a + v.total, 0);
      const teamReady = teamViews.reduce((a, v) => a + v.ready, 0);
      const items = LEAD_TRACK.map((i) => {
        const sg = mine.find((s) => s.skill === i.key);
        const due = t ? addDays(t.startedOn, i.day) : null;
        return {
          key: i.key,
          day: i.day,
          text: i.text,
          due,
          overdue: !!due && !sg && due < today,
          signed: sg ? { by: sg.by, at: sg.at, note: sg.note } : null,
          // A live hint for the item the numbers can show; the signer still decides.
          hint:
            i.key === 'team-ready'
              ? `${teamReady} of ${teamTotal} skill lines done alone now (${teamTotal ? Math.round((100 * teamReady) / teamTotal) : 0}%; the track asks ${Math.round(rule.teamReadyShare * 100)}%).`
              : null,
        };
      });
      return {
        started: t ? { on: t.startedOn, by: t.by, reason: t.reason, endsOn: addDays(t.startedOn, rule.trackDays) } : null,
        items,
        signed: items.filter((i) => i.signed).length,
        overdue: items.filter((i) => i.overdue).length,
        teamSize: team.length,
        teamReady,
        teamTotal,
        teamStuck: teamViews.filter((v) => v.stuck).length,
        teamNotStarted: teamViews.filter((v) => v.notStarted).length,
      };
    };

    const leader = (m: User) => ({
      id: m.id,
      name: m.name,
      title: m.title,
      postLabel: label(postOf(m)),
      track: trackView(m),
      canSignTrack: installed && this.trackSigner(me, m.id, managerOf),
      handoverIn: (() => {
        const h = handovers.filter((x) => x.toId === m.id).sort((a, b) => b.writtenAt.localeCompare(a.writtenAt))[0];
        return h ? { status: h.status, from: h.from, at: h.writtenAt } : null;
      })(),
    });

    const myTeam = under(me.id);
    const below = myTeam.filter((u) => under(u.id).length > 0);
    const handoverView = (h: PostHandover) => ({
      id: h.id,
      post: label(h.post),
      from: h.from,
      to: h.to,
      toId: h.toId,
      writtenBy: h.writtenBy,
      writtenAt: h.writtenAt,
      openWork: h.openWork,
      contacts: h.contacts,
      howTo: h.howTo,
      status: h.status,
      receivedAt: h.receivedAt ?? null,
      receivedNote: h.receivedNote ?? null,
      canReceive: installed && !closed && h.toId === me.id && h.status === 'written',
    });
    const handoverSeen = (h: PostHandover) =>
      whole || h.toId === me.id || h.fromId === me.id || h.writtenById === me.id || h.seenBy.includes(me.id);
    // Whom I can hand over to: people in my own line (my manager's team, my team), and holders of my own post.
    const myManager = managerOf.get(me.id) ?? null;
    const myPost = postOf(me);
    const handoverTo = users.filter(
      (u) =>
        u.id !== me.id &&
        ((myManager && managerOf.get(u.id) === myManager) || managerOf.get(u.id) === me.id || (myPost && postOf(u) === myPost)),
    );
    // For whom I can write: myself, or someone who was under me and has left (their account closed) or moved.
    const handoverFrom = [
      me,
      ...(await this.store.list('users', {})).filter(
        (u) =>
          u.id !== me.id &&
          !u.integration &&
          u.role !== 'guard' &&
          u.role !== 'site_device' &&
          (u.reportsToId === me.id || managerOf.get(u.id) === me.id),
      ),
    ];

    return {
      installed,
      rule: {
        steps: COACH_STEPS.map((s) => ({ key: s, label: COACH_STEP_LABEL[s] })),
        trackDays: rule.trackDays,
        stuckDays: rule.stuckDays,
        teamReadyShare: rule.teamReadyShare,
        label: RULES.teamTraining.label,
      },
      me: {
        id: me.id,
        name: me.name,
        title: me.title,
        ...skillView(me),
        coach: (() => {
          const c = byId.get(managerOf.get(me.id) ?? '');
          return c ? { name: c.name, title: c.title } : null;
        })(),
      },
      myTeam: myTeam.map(member),
      myTrack: myTeam.length ? trackView(me) : null,
      teamsUnderMe: below.map((m) => ({ ...leader(m), team: under(m.id).map(member) })),
      group: whole
        ? users
            .filter((u) => under(u.id).length > 0)
            .map(leader)
            .sort((a, b) => b.track.overdue - a.track.overdue || b.track.teamStuck - a.track.teamStuck || a.name.localeCompare(b.name))
        : [],
      handovers: handovers
        .filter(handoverSeen)
        .sort((a, b) => b.writtenAt.localeCompare(a.writtenAt))
        .slice(0, 60)
        .map(handoverView),
      handoverTo: installed && !closed ? handoverTo.map((u) => ({ id: u.id, name: u.name, title: u.title, post: label(postOf(u)) })) : [],
      handoverFrom: installed && !closed ? handoverFrom.map((u) => ({ id: u.id, name: u.name, title: u.title, self: u.id === me.id })) : [],
    };
  }

  /**
   * Home and bell lines (recheck round 2): a handover the new holder must confirm, 90-day track items overdue that this
   * person signs, and team members whose coaching has stalled.
   */
  async homeItems(user: User): Promise<{ tone: 'warn' | 'info'; tag: string; title: string; detail: string; go: { view: 'training' } }[]> {
    if (user.integration || user.role === 'guard' || user.role === 'site_device') return [];
    if (!(await this.installed())) return [];
    const b = await this.board(user);
    const go = { view: 'training' as const };
    const out: { tone: 'warn' | 'info'; tag: string; title: string; detail: string; go: { view: 'training' } }[] = [];
    for (const h of b.handovers.filter((x) => x.canReceive))
      out.push({
        tone: 'warn',
        tag: 'Handover',
        title: `Confirm the handover for ${h.post} from ${h.from}`,
        detail: 'Read it, then press I got it all or say what is missing.',
        go,
      });
    for (const t of b.teamsUnderMe.filter((x) => x.canSignTrack && x.track.overdue > 0))
      out.push({
        tone: 'warn',
        tag: 'New manager track',
        title: `${t.name}: ${t.track.overdue} track item${t.track.overdue === 1 ? '' : 's'} overdue`,
        detail: 'Sign each item that is done, with a note.',
        go,
      });
    const stuck = b.myTeam.filter((m) => m.canSign && m.stuck);
    if (stuck.length)
      out.push({
        tone: 'info',
        tag: 'Coaching',
        title: `${stuck.length} of your team ${stuck.length === 1 ? 'has' : 'have'} no coaching step signed lately`,
        detail: stuck
          .slice(0, 3)
          .map((m) => m.name)
          .join(', '),
        go,
      });
    return out;
  }

  /** The coach signs one step of one skill line for a person on their team. */
  async signStep(user: User, input: Record<string, unknown>) {
    if (!(await this.installed())) throw new BadRequest(TEAM_TRAINING_MISSING);
    const me = await this.me(user);
    if (accessClosed(me, this.today())) throw new AccessDenied('view', '(your access is closed)');
    const { users, managerOf } = await this.people();
    const traineeId = String(input.userId ?? '');
    const trainee = users.find((u) => u.id === traineeId);
    if (!trainee) throw new BadRequest('Choose the person you coached.');
    if (trainee.id === me.id) throw new AccessDenied('view', '(nobody signs their own coaching)');
    if (!this.coaches(trainee.id, managerOf).includes(me.id))
      throw new AccessDenied('view', "(only the person's line manager, or that manager's own manager, signs their coaching)");
    const step = String(input.step ?? '') as CoachStep;
    if (!COACH_STEPS.includes(step)) throw new BadRequest('Choose the step: shown how, did it with you, or does it alone.');
    const post = postOf(trainee);
    const notes = await this.store.list('postNotes', {}).catch(() => [] as PostNote[]);
    const skill = skillsOfPost(post, notes).find((s) => s.key === String(input.skill ?? ''));
    if (!skill || !post) throw new BadRequest("Choose a line of this person's post.");
    const note = text(input.note, 'Write what you coached');
    const proof = step === 'alone' ? text(input.proof, 'Write what you saw them do alone (or the record it is in)') : undefined;
    const signs = (await this.store.list('coachSigns', {})).filter(
      (s) => s.kind === 'skill' && s.traineeId === trainee.id && s.post === post && s.skill === skill.key,
    );
    const idx = COACH_STEPS.indexOf(step);
    if (signs.some((s) => s.step === step)) throw new BadRequest('This step is already signed.');
    if (idx > 0 && !signs.some((s) => s.step === COACH_STEPS[idx - 1]))
      throw new BadRequest(`Sign "${COACH_STEP_LABEL[COACH_STEPS[idx - 1]]}" first.`);
    return this.store.transaction(async (tx) => {
      const at = this.clock();
      const row: CoachSign = {
        id: `cs-${sha256Hex(`${trainee.id}|${post}|${skill.key}|${step}`).slice(0, 24)}`,
        kind: 'skill',
        traineeId: trainee.id,
        trainee: trainee.name,
        post,
        skill: skill.key,
        skillText: skill.text,
        step,
        note,
        ...(proof ? { proof } : {}),
        by: me.name,
        byId: me.id,
        at,
      };
      await tx.insert('coachSigns', row);
      await tx.audit({
        at,
        actor: me.name,
        companyId: null,
        action: 'training.coach_step',
        entity: 'hr.monitor',
        entityId: row.id,
        summary: `${trainee.name}: ${COACH_STEP_LABEL[step]} on "${skill.text}". ${note}`.slice(0, 900),
      });
      return row;
    });
  }

  /** The new manager's line manager (or the HR Director or the CEO) starts their 90-day track. */
  async startTrack(user: User, input: Record<string, unknown>) {
    if (!(await this.installed())) throw new BadRequest(TEAM_TRAINING_MISSING);
    const me = await this.me(user);
    const { users, managerOf, under, today } = await this.people();
    const m = users.find((u) => u.id === String(input.userId ?? ''));
    if (!m) throw new BadRequest('Choose the new manager.');
    if (!this.trackSigner(me, m.id, managerOf))
      throw new AccessDenied('view', '(their own line manager, the HR Director or the CEO starts the track; never the person themself)');
    if (!under(m.id).length) throw new BadRequest('This person has nobody under them yet.');
    const on = String(input.startedOn ?? today);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(on) || on > today || on < addDays(today, -RULES.teamTraining.value.trackDays))
      throw new BadRequest(`The start date is today or up to ${RULES.teamTraining.value.trackDays} days back.`);
    const reason = text(input.reason, 'Give the reason, for example "promoted to IT Lead on 1 Dec"');
    const tracks = await this.store.list('leadTracks', {});
    if (tracks.some((t) => t.userId === m.id && addDays(t.startedOn, RULES.teamTraining.value.trackDays) >= today))
      throw new BadRequest('A track is already running for this person.');
    return this.store.transaction(async (tx) => {
      const at = this.clock();
      const row: LeadTrack = {
        id: `lt-${m.id}-${on}`,
        userId: m.id,
        name: m.name,
        post: postOf(m) ?? '',
        startedOn: on,
        reason,
        by: me.name,
        byId: me.id,
        at,
      };
      await tx.insert('leadTracks', row);
      await tx.audit({
        at,
        actor: me.name,
        companyId: null,
        action: 'training.track_start',
        entity: 'hr.monitor',
        entityId: row.id,
        summary: `New manager track for ${m.name} from ${on}. Reason: ${reason}`.slice(0, 900),
      });
      return row;
    });
  }

  /** The signer signs one item of a running new manager track, with a comment. */
  async signTrack(user: User, input: Record<string, unknown>) {
    if (!(await this.installed())) throw new BadRequest(TEAM_TRAINING_MISSING);
    const me = await this.me(user);
    const { users, managerOf } = await this.people();
    const m = users.find((u) => u.id === String(input.userId ?? ''));
    if (!m) throw new BadRequest('Choose the new manager.');
    if (!this.trackSigner(me, m.id, managerOf))
      throw new AccessDenied('view', '(their own line manager, the HR Director or the CEO signs the track; never the person themself)');
    const item = LEAD_TRACK.find((i) => i.key === String(input.item ?? ''));
    if (!item) throw new BadRequest('Choose the track item.');
    const t = (await this.store.list('leadTracks', {})).filter((x) => x.userId === m.id).sort((a, b) => b.at.localeCompare(a.at))[0];
    if (!t) throw new BadRequest('Start the track first.');
    const note = text(input.note, 'Write what you saw');
    const signs = await this.store.list('coachSigns', {});
    if (signs.some((s) => s.kind === 'lead' && s.traineeId === m.id && s.skill === item.key && s.at >= t.at))
      throw new BadRequest('This item is already signed.');
    return this.store.transaction(async (tx) => {
      const at = this.clock();
      const row: CoachSign = {
        id: `cs-${sha256Hex(`${t.id}|${item.key}`).slice(0, 24)}`,
        kind: 'lead',
        traineeId: m.id,
        trainee: m.name,
        post: t.post,
        skill: item.key,
        skillText: item.text,
        step: 'done',
        note,
        by: me.name,
        byId: me.id,
        at,
      };
      await tx.insert('coachSigns', row);
      await tx.audit({
        at,
        actor: me.name,
        companyId: null,
        action: 'training.track_sign',
        entity: 'hr.monitor',
        entityId: row.id,
        summary: `${m.name}, new manager track: "${item.text}" signed. ${note}`.slice(0, 900),
      });
      return row;
    });
  }

  /** The person leaving a post (or their manager, for someone who has gone) writes the handover for the new holder. */
  async writeHandover(user: User, input: Record<string, unknown>) {
    if (!(await this.installed())) throw new BadRequest(TEAM_TRAINING_MISSING);
    const me = await this.me(user);
    if (accessClosed(me, this.today())) throw new AccessDenied('view', '(your access is closed)');
    const { all, users, managerOf } = await this.people();
    const fromId = String(input.fromId ?? me.id);
    const from = fromId === me.id ? me : all.find((u) => u.id === fromId && (u.reportsToId === me.id || managerOf.get(u.id) === me.id));
    if (!from) throw new AccessDenied('view', '(you write your own handover, or one for someone who was under you)');
    const to = users.find((u) => u.id === String(input.toId ?? ''));
    if (!to || to.id === from.id) throw new BadRequest('Choose the new holder (not the same person).');
    if (to.id === me.id) throw new BadRequest('A handover goes to someone else.');
    const myManager = managerOf.get(me.id) ?? null;
    const fromPost = postOf(from);
    const allowed =
      (myManager && managerOf.get(to.id) === myManager) ||
      managerOf.get(to.id) === me.id ||
      (!!fromPost && postOf(to) === fromPost) ||
      (fromId !== me.id && managerOf.get(to.id) === me.id);
    if (!allowed) throw new BadRequest('Hand over to someone in your own line or who holds the same post.');
    const openWork = lines(input.openWork, 'Open work');
    const contacts = lines(input.contacts, 'Contacts');
    const howTo = lines(input.howTo, 'How things are done');
    if (!openWork.length && !howTo.length) throw new BadRequest('Write the open work or how things are done (one line each).');
    return this.store.transaction(async (tx) => {
      const at = this.clock();
      const seenBy = [...new Set([managerOf.get(from.id), managerOf.get(to.id), myManager].filter((x): x is Id => !!x))];
      const row: PostHandover = {
        id: `ho-${sha256Hex(`${from.id}|${to.id}|${at}`).slice(0, 24)}`,
        post: fromPost ?? postOf(to) ?? '',
        fromId: from.id,
        from: from.name,
        toId: to.id,
        to: to.name,
        openWork,
        contacts,
        howTo,
        writtenBy: me.name,
        writtenById: me.id,
        writtenAt: at,
        status: 'written',
        seenBy,
      };
      await tx.insert('postHandovers', row);
      await tx.audit({
        at,
        actor: me.name,
        companyId: null,
        action: 'training.handover',
        entity: 'hr.monitor',
        entityId: row.id,
        summary: `Handover from ${from.name} to ${to.name}: ${openWork.length} open work, ${contacts.length} contacts, ${howTo.length} how-to line(s).`,
      });
      return row;
    });
  }

  /** The new holder confirms the handover, or says what is missing. */
  async receiveHandover(user: User, input: Record<string, unknown>) {
    if (!(await this.installed())) throw new BadRequest(TEAM_TRAINING_MISSING);
    const me = await this.me(user);
    if (accessClosed(me, this.today())) throw new AccessDenied('view', '(your access is closed)');
    const h = await this.store.get('postHandovers', String(input.id ?? ''));
    if (!h || h.toId !== me.id) throw new AccessDenied('view', '(only the new holder confirms a handover)');
    if (h.status !== 'written') throw new BadRequest('This handover is already answered.');
    const status = input.status === 'gaps' ? 'gaps' : input.status === 'received' ? 'received' : null;
    if (!status) throw new BadRequest('Say whether you got it all, or what is missing.');
    const note = status === 'gaps' ? text(input.note, 'Write what is missing') : tidy(input.note).slice(0, 300) || 'Received.';
    return this.store.transaction(async (tx) => {
      const at = this.clock();
      // Read again inside the transaction so two answers at once cannot both land.
      const fresh = await tx.get('postHandovers', h.id);
      if (!fresh || fresh.status !== 'written') throw new BadRequest('This handover is already answered.');
      const row = await tx.update('postHandovers', h.id, { status, receivedAt: at, receivedNote: note });
      await tx.audit({
        at,
        actor: me.name,
        companyId: null,
        action: 'training.handover_received',
        entity: 'hr.monitor',
        entityId: h.id,
        summary: `Handover from ${h.from}: ${status === 'gaps' ? `missing: ${note}` : 'received'}.`.slice(0, 900),
      });
      return row;
    });
  }
}
