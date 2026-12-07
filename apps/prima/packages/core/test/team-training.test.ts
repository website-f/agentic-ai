// Train my team (Fauzan, 28 Nov 2026: "The biggest problem now is staff that climb the ladder. Dont know how to train
// staff under him to do the things needed"). Synthetic data only.
import { describe, expect, it } from 'vitest';
import { LEAD_TRACK, MemoryStore, POSTS, PrimaService, generateDataset, myt, skillsOfPost } from '../src';

const NOW = myt('2026-11-28', '10:00');
const setup = (now = NOW) => {
  const ds = generateDataset({ today: '2026-11-28', now: NOW });
  const store = new MemoryStore(ds);
  const svc = new PrimaService(store, () => now);
  return { ds, svc, store };
};
// The IT line in the sample data: IT Manager -> IT Lead -> 4 IT Executives.
const MGR = 'u-it-mgr';
const LEAD = 'u-it-lead';
const EX = 'u-it-ex1';

describe('train my team: skill lists', () => {
  it("a post's skill list is its duties, what it decides and HR's own lines, once each", () => {
    const p = POSTS.find((x) => x.key === 'it_manager')!;
    const s = skillsOfPost('it_manager', [
      { id: 'it_manager', lines: ['Runs the monthly IT review.', p.duties[0]], reason: 'x', by: 'x', byId: 'x', at: NOW },
    ]);
    expect(s.length).toBe(p.duties.length + p.approves.length + 1);
    expect(s.filter((x) => x.from === 'hr').map((x) => x.text)).toEqual(['Runs the monthly IT review.']);
    expect(new Set(s.map((x) => x.key)).size).toBe(s.length);
    expect(skillsOfPost(null, [])).toEqual([]);
  });

  it('each person sees their own skill list and who coaches them; a coach sees their team', async () => {
    const { svc } = setup();
    const ex = await svc.training.board(await svc.user(EX));
    expect(ex.me.postLabel).toBe('IT Executive');
    expect(ex.me.total).toBeGreaterThan(0);
    expect(ex.me.notStarted).toBe(true);
    expect(ex.me.coach?.name).toBeTruthy();
    expect(ex.myTeam).toEqual([]);
    expect(ex.myTrack).toBeNull();
    expect(ex.group).toEqual([]);
    const lead = await svc.training.board(await svc.user(LEAD));
    expect(lead.myTeam.map((m) => m.id)).toContain(EX);
    expect(lead.myTeam.find((m) => m.id === EX)!.canSign).toBe(true);
    expect(lead.myTrack).not.toBeNull();
    const mgr = await svc.training.board(await svc.user(MGR));
    const t = mgr.teamsUnderMe.find((x) => x.id === LEAD)!;
    expect(t.team.map((m) => m.id)).toContain(EX);
    // The manager's manager may stand in as coach.
    expect(t.team.find((m) => m.id === EX)!.canSign).toBe(true);
    expect(t.canSignTrack).toBe(true);
  });
});

describe('train my team: coaching in three steps', () => {
  it('steps go in order, once each, with proof for "alone", and the person becomes ready', async () => {
    const { svc, store } = setup();
    const lead = await svc.user(LEAD);
    const board = await svc.training.board(lead);
    const skill = board.myTeam.find((m) => m.id === EX)!.skills[0];
    await expect(
      svc.training.signStep(lead, { userId: EX, skill: skill.key, step: 'with', note: 'Did a ticket together.' }),
    ).rejects.toThrow(/Shown how/);
    await svc.training.signStep(lead, { userId: EX, skill: skill.key, step: 'shown', note: 'Showed how to log a ticket.' });
    await expect(svc.training.signStep(lead, { userId: EX, skill: skill.key, step: 'shown', note: 'Again.' })).rejects.toThrow(
      /already signed/,
    );
    await svc.training.signStep(lead, { userId: EX, skill: skill.key, step: 'with', note: 'Did two tickets together.' });
    await expect(svc.training.signStep(lead, { userId: EX, skill: skill.key, step: 'alone', note: 'Did it alone.' })).rejects.toThrow(
      /saw them do alone/,
    );
    await svc.training.signStep(lead, {
      userId: EX,
      skill: skill.key,
      step: 'alone',
      note: 'Handles tickets alone.',
      proof: 'Closed 5 tickets this week; requesters confirmed.',
    });
    const after = await svc.training.board(await svc.user(EX));
    const s = after.me.skills.find((x) => x.key === skill.key)!;
    expect(s.ready).toBe(true);
    expect(s.steps.map((x) => !!x.signed)).toEqual([true, true, true]);
    expect(after.me.ready).toBe(1);
    expect(after.me.notStarted).toBe(false);
    const audit = (await store.list('audit', {})).filter((a) => a.action === 'training.coach_step');
    expect(audit.length).toBe(3);
  });

  it('nobody signs their own line, and only the line manager or their manager coaches', async () => {
    const { svc } = setup();
    const ex = await svc.user(EX);
    const own = (await svc.training.board(ex)).me.skills[0];
    await expect(svc.training.signStep(ex, { userId: EX, skill: own.key, step: 'shown', note: 'Self.' })).rejects.toThrow(/own coaching/);
    const ex2 = await svc.user('u-it-ex2');
    await expect(svc.training.signStep(ex2, { userId: EX, skill: own.key, step: 'shown', note: 'Peer.' })).rejects.toThrow(/line manager/);
    const ceo = await svc.user('u-fauzan');
    await expect(svc.training.signStep(ceo, { userId: EX, skill: own.key, step: 'shown', note: 'CEO.' })).rejects.toThrow(/line manager/);
    const lead = await svc.user(LEAD);
    await expect(svc.training.signStep(lead, { userId: EX, skill: 'not-a-line', step: 'shown', note: 'x y z' })).rejects.toThrow(
      /line of this person/,
    );
    await expect(svc.training.signStep(lead, { userId: EX, skill: own.key, step: 'shown', note: 'x' })).rejects.toThrow(/3 to 300/);
    await expect(svc.training.signStep(lead, { userId: EX, skill: own.key, step: 'shown', note: 'bad\u0001text' })).rejects.toThrow(
      /plain text/,
    );
    // The manager's manager stands in.
    const mgr = await svc.user(MGR);
    await svc.training.signStep(mgr, { userId: EX, skill: own.key, step: 'shown', note: 'Showed while the lead was on leave.' });
  });

  it('a person with no new sign for 30 days and lines left is flagged as stuck', async () => {
    const early = setup();
    const lead = await early.svc.user(LEAD);
    const skill = (await early.svc.training.board(lead)).myTeam.find((m) => m.id === EX)!.skills[0];
    await early.svc.training.signStep(lead, { userId: EX, skill: skill.key, step: 'shown', note: 'Showed how.' });
    const later = new PrimaService(early.store, () => myt('2027-01-05', '10:00'));
    const b = await later.training.board(await later.user(LEAD));
    expect(b.myTeam.find((m) => m.id === EX)!.stuck).toBe(true);
    expect(b.myTrack!.teamStuck).toBe(1);
  });
});

describe('train my team: new manager track', () => {
  it("the new manager's own manager starts and signs it; never the person themself", async () => {
    const { svc, store } = setup();
    const lead = await svc.user(LEAD);
    const mgr = await svc.user(MGR);
    await expect(svc.training.startTrack(lead, { userId: LEAD, reason: 'Self start' })).rejects.toThrow(/never the person/);
    await expect(svc.training.startTrack(await svc.user('u-it-ex2'), { userId: LEAD, reason: 'Peer start' })).rejects.toThrow(
      /line manager/,
    );
    await expect(svc.training.startTrack(await svc.user('u-fauzan'), { userId: EX, reason: 'No team' })).rejects.toThrow(/nobody under/);
    await expect(svc.training.signTrack(mgr, { userId: LEAD, item: 'meet-each', note: 'Met all four.' })).rejects.toThrow(
      /Start the track/,
    );
    await svc.training.startTrack(mgr, { userId: LEAD, startedOn: '2026-11-01', reason: 'Promoted to IT Lead on 1 Nov.' });
    await expect(svc.training.startTrack(mgr, { userId: LEAD, reason: 'Again' })).rejects.toThrow(/already running/);
    await expect(svc.training.startTrack(mgr, { userId: LEAD, startedOn: '2026-01-01', reason: 'Old' })).rejects.toThrow(/days back/);
    await svc.training.signTrack(mgr, { userId: LEAD, item: 'meet-each', note: 'Met all four and wrote it down.' });
    await expect(svc.training.signTrack(mgr, { userId: LEAD, item: 'meet-each', note: 'Twice.' })).rejects.toThrow(/already signed/);
    await expect(svc.training.signTrack(lead, { userId: LEAD, item: 'handover', note: 'Self sign.' })).rejects.toThrow(/never the person/);
    const b = await svc.training.board(lead);
    expect(b.myTrack!.started!.on).toBe('2026-11-01');
    expect(b.myTrack!.signed).toBe(1);
    expect(b.myTrack!.items.length).toBe(LEAD_TRACK.length);
    // Day 30 was 1 Dec: not overdue yet on 28 Nov.
    expect(b.myTrack!.overdue).toBe(0);
    expect(b.myTrack!.items.find((i) => i.key === 'team-ready')!.hint).toMatch(/of \d+ skill lines/);
    const later = new PrimaService(store, () => myt('2026-12-10', '10:00'));
    const b2 = await later.training.board(await later.user(LEAD));
    expect(b2.myTrack!.overdue).toBe(2);
    // The HR Director sees every team in the group view; IT staff do not.
    const cos = await svc.training.board(await svc.user('u-cos'));
    expect(cos.group.some((g) => g.id === LEAD && g.track.signed === 1)).toBe(true);
    expect((await svc.training.board(await svc.user('u-it-ex2'))).group).toEqual([]);
    // The HR Director may sign too.
    await svc.training.signTrack(await svc.user('u-cos'), {
      userId: LEAD,
      item: 'reasons',
      note: 'Every IT check had a reason this month.',
    });
  });
});

describe('train my team: handover', () => {
  it('the person leaving writes it, only the new holder confirms or says what is missing', async () => {
    const { svc } = setup();
    const ex1 = await svc.user(EX);
    const b = await svc.training.board(ex1);
    expect(b.handoverTo.some((p) => p.id === 'u-it-ex2')).toBe(true);
    expect(b.handoverTo.some((p) => p.id === 'u-fauzan')).toBe(false);
    await expect(svc.training.writeHandover(ex1, { toId: 'u-fauzan', openWork: 'x y z' })).rejects.toThrow(/own line/);
    await expect(svc.training.writeHandover(ex1, { toId: 'u-it-ex2' })).rejects.toThrow(/open work or how/);
    const h = await svc.training.writeHandover(ex1, {
      toId: 'u-it-ex2',
      openWork: 'Ticket 12 laptop swap\nDomain renewal due 5 Dec',
      contacts: 'Supplier desk',
      howTo: 'Laptops are imaged from the shared image.',
    });
    expect(h.openWork.length).toBe(2);
    await expect(svc.training.receiveHandover(ex1, { id: h.id, status: 'received' })).rejects.toThrow(/new holder/);
    const ex2 = await svc.user('u-it-ex2');
    await expect(svc.training.receiveHandover(ex2, { id: h.id, status: 'gaps' })).rejects.toThrow(/missing/);
    await svc.training.receiveHandover(ex2, { id: h.id, status: 'gaps', note: 'No login list for the supplier portal.' });
    await expect(svc.training.receiveHandover(ex2, { id: h.id, status: 'received' })).rejects.toThrow(/already answered/);
    // The manager sees it; a different team member does not.
    expect((await svc.training.board(await svc.user(LEAD))).handovers.some((x) => x.id === h.id && x.status === 'gaps')).toBe(true);
    expect((await svc.training.board(await svc.user('u-it-ex3'))).handovers.some((x) => x.id === h.id)).toBe(false);
  });
});
