// Work run in Prima at every site (Fauzan, 3 Dec 2026: "Work run in prima need to be ready"; "Make it at all sites not
// just pilot"): the duty plan comes from the published monthly roster with its break plan, each guard sees their own
// duties on their phone and marks them done once, and the OM sees done, late and missed. Mock data only.
import { describe, expect, it } from 'vitest';
import {
  FACE_DESCRIPTOR_LEN,
  MemoryStore,
  PrimaService,
  RULES,
  dutyMarkWindow,
  dutyRunState,
  generateDataset,
  myt,
  planPosts,
  toMs,
  type Dataset,
  type Shift,
  type Site,
  type User,
} from '../src';

const TODAY = '2026-10-26';
const NOW = myt(TODAY, '06:00');
const GUARD = 'u-guard-sasa-1';
const PIN = '4826';
const me = Array.from({ length: FACE_DESCRIPTOR_LEN }, (_, i) => Math.sin(i + 1) / 10);
const pic = (name: string) => 'data:image/jpeg;base64,' + btoa(name);
const min = 60_000;

function fresh() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  let now = NOW;
  const svc = new PrimaService(new MemoryStore(ds), () => now);
  return { ds, svc, at: (iso: string) => (now = iso) };
}

async function omFor(svc: PrimaService, ds: Dataset, site: Site): Promise<User> {
  for (const u of ds.users.filter((x) => x.role === 'pwvsb_officer' && x.department === 'operations' && x.opsTier === 'om')) {
    const user = await svc.user(u.id);
    if ((await svc.cleaning.access(user, site)) === 'manage') return user;
  }
  throw new Error('no OM covers the site');
}

/** The guard's own published shift today (first one), its site and the OM covering it. */
async function setUp() {
  const f = fresh();
  const g = await f.svc.user(GUARD);
  const person = f.ds.people.find((p) => p.id === g.personId)!;
  const shift = f.ds.shifts
    .filter((s) => s.personId === person.id && s.status === 'published' && s.date === TODAY)
    .sort((a, b) => a.start.localeCompare(b.start))[0]!;
  const site = f.ds.sites.find((s) => s.id === shift.siteId)!;
  const om = await omFor(f.svc, f.ds, site);
  return { ...f, g, person, shift, site, om };
}

describe('duty plan breaks from the monthly roster', () => {
  const site = { id: 's1', name: 'Test site', armed: false, patrolIntervalMin: 120 } as unknown as Site;
  const shift = (id: string, who: string): Shift => ({
    id,
    companyId: 'c1',
    siteId: 's1',
    postId: 'p1',
    personId: who,
    date: TODAY,
    start: myt(TODAY, '08:00'),
    end: myt(TODAY, '20:00'),
    status: 'published',
  });
  const base = {
    site,
    date: TODAY,
    posts: [{ id: 'p1', name: 'Gate', guardsPerShift: 2 }],
    checkpoints: 4,
    names: new Map([
      ['a', 'A'],
      ['b', 'B'],
    ]),
  };

  it('uses the roster break plan (IKEA: paid breaks) in pieces no longer than the plan allows, in turns', () => {
    const out = planPosts({
      ...base,
      shifts: [shift('x1', 'a'), shift('x2', 'b')],
      breaks: { minutesPerShift: 120, maxSegmentMinutes: 60, paid: true },
    });
    for (const who of ['a', 'b']) {
      const br = out.tasks.filter((t) => t.who === who && t.kind === 'meal');
      expect(br.reduce((n, t) => n + t.minutes, 0)).toBe(120);
      expect(br.every((t) => t.minutes <= 60 && /paid/.test(t.title))).toBe(true);
    }
    // Never both guards away at once.
    const a = out.tasks.filter((t) => t.who === 'a' && t.kind === 'meal');
    const b = out.tasks.filter((t) => t.who === 'b' && t.kind === 'meal');
    for (const x of a) for (const y of b) expect(toMs(x.start) < toMs(y.end) && toMs(y.start) < toMs(x.end)).toBe(false);
  });

  it('without a break plan keeps its own meal breaks', () => {
    const out = planPosts({ ...base, shifts: [shift('x1', 'a')] });
    expect(out.tasks.filter((t) => t.kind === 'meal').map((t) => t.minutes)).toEqual([30, 30]);
  });

  it('runs a 19-hour duty from start to end with no gap', () => {
    const long: Shift = {
      ...shift('x1', 'a'),
      start: myt(TODAY, '06:00'),
      end: new Date(toMs(myt(TODAY, '06:00')) + 19 * 3600_000).toISOString(),
    };
    const mine = planPosts({ ...base, shifts: [long] }).tasks.sort((x, y) => x.start.localeCompare(y.start));
    expect(toMs(mine[0].start)).toBe(toMs(long.start));
    expect(toMs(mine.at(-1)!.end)).toBe(toMs(long.end));
    for (let i = 1; i < mine.length; i++) expect(toMs(mine[i].start)).toBe(toMs(mine[i - 1].end));
  });
});

describe('where a duty stands (rule OPS-DUTY-RUN)', () => {
  const t = { start: myt(TODAY, '10:00'), end: myt(TODAY, '10:15') };
  const r = RULES.dutyRun.value;
  it('opens shortly before, is late after the end, closes and is missed later', () => {
    expect(dutyMarkWindow(t, toMs(t.start) - (r.openBeforeMin + 1) * min).open).toBe(false);
    expect(dutyMarkWindow(t, toMs(t.start)).open).toBe(true);
    expect(dutyMarkWindow(t, toMs(t.end) + (r.lateAfterMin + 1) * min)).toMatchObject({ open: true, late: true });
    expect(dutyMarkWindow(t, toMs(t.end) + (r.closeAfterMin + 1) * min).open).toBe(false);
    expect(dutyRunState(t, null, toMs(t.start) - 60 * min)).toBe('to_come');
    expect(dutyRunState(t, null, toMs(t.start))).toBe('now');
    expect(dutyRunState(t, null, toMs(t.end) + (r.closeAfterMin + 1) * min)).toBe('missed');
    expect(dutyRunState(t, { result: 'done', late: true }, 0)).toBe('late');
    expect(dutyRunState(t, { result: 'not_done', late: false }, 0)).toBe('not_done');
  });
});

describe('guards mark their own duties; the OM sees how it went', () => {
  it('the guard sees only their own duties, marks one done once, and the OM sees it', async () => {
    const f = await setUp();
    await f.svc.duty.publishPosts(f.om, f.site.id, TODAY);
    f.at(f.shift.start);
    const mine = await f.svc.duty.myDuties(f.person);
    expect(mine.duties.length).toBeGreaterThan(0);
    const plan = f.ds.dutyPlans.find((p) => p.id === `duty-${f.site.id}-${TODAY}`)!;
    const myTaskIds = new Set(plan.tasks.filter((t) => t.who === f.person.id).map((t) => t.id));
    expect(mine.duties.every((d) => myTaskIds.has(d.taskId))).toBe(true);
    const first = mine.duties.find((d) => d.canMark)!;
    expect(first).toBeTruthy();
    const r = await f.svc.duty.markDuty(f.g, f.person, { planId: first.planId, taskId: first.taskId, result: 'done' });
    expect(r).toMatchObject({ ok: true, late: false });
    await expect(f.svc.duty.markDuty(f.g, f.person, { planId: first.planId, taskId: first.taskId, result: 'done' })).rejects.toThrow(
      /already marked/,
    );
    const view = await f.svc.duty.posts(f.om, f.site.id, TODAY);
    expect(view.run.find((x) => x.taskId === first.taskId)?.state).toBe('done');
    expect(view.runTotals.done).toBe(1);
  });

  it("refuses another guard's duty, a duty not yet open, and not done without a reason", async () => {
    const f = await setUp();
    await f.svc.duty.publishPosts(f.om, f.site.id, TODAY);
    const plan = f.ds.dutyPlans.find((p) => p.id === `duty-${f.site.id}-${TODAY}`)!;
    const mine = plan.tasks.filter((t) => t.who === f.person.id).sort((a, b) => a.start.localeCompare(b.start));
    f.at(new Date(toMs(mine[0].start) - 60 * min).toISOString());
    await expect(f.svc.duty.markDuty(f.g, f.person, { planId: plan.id, taskId: mine[0].id, result: 'done' })).rejects.toThrow(/opens/);
    f.at(mine[0].start);
    await expect(f.svc.duty.markDuty(f.g, f.person, { planId: plan.id, taskId: mine[0].id, result: 'not_done', note: '' })).rejects.toThrow(
      /why/,
    );
    const other = plan.tasks.find((t) => t.who !== f.person.id);
    if (other)
      await expect(f.svc.duty.markDuty(f.g, f.person, { planId: plan.id, taskId: other.id, result: 'done' })).rejects.toThrow(
        /Not allowed/,
      );
    const ok = await f.svc.duty.markDuty(f.g, f.person, {
      planId: plan.id,
      taskId: mine[0].id,
      result: 'not_done',
      note: 'Gate jammed, OM told',
    });
    expect(ok.ok).toBe(true);
  });

  it('shows a duty never marked as missed, and publishing again keeps what was already marked', async () => {
    const f = await setUp();
    await f.svc.duty.publishPosts(f.om, f.site.id, TODAY);
    const id = `duty-${f.site.id}-${TODAY}`;
    const plan = f.ds.dutyPlans.find((p) => p.id === id)!;
    const mine = plan.tasks.filter((t) => t.who === f.person.id).sort((a, b) => a.start.localeCompare(b.start));
    f.at(mine[0].start);
    await f.svc.duty.markDuty(f.g, f.person, { planId: id, taskId: mine[0].id, result: 'done' });
    f.at(new Date(toMs(mine[1].end) + (RULES.dutyRun.value.closeAfterMin + 5) * min).toISOString());
    const view = await f.svc.duty.posts(f.om, f.site.id, TODAY);
    expect(view.run.find((x) => x.taskId === mine[1].id)?.state).toBe('missed');
    // A roster change, then publish again: the marked duty stays on the plan.
    f.shift.end = new Date(toMs(f.shift.end) - 60 * min).toISOString();
    await f.svc.duty.publishPosts(f.om, f.site.id, TODAY);
    const again = f.ds.dutyPlans.find((p) => p.id === id)!;
    expect(again.tasks.some((t) => t.id === mine[0].id)).toBe(true);
    const later = again.tasks.filter((t) => t.who === f.person.id && t.id !== mine[0].id);
    expect(later.every((t) => toMs(t.start) >= toMs(mine[0].end))).toBe(true);
  });
});

describe('duty plan from the published monthly roster', () => {
  it('uses the published roster days (with their own times) instead of the shift list', async () => {
    const f = await setUp();
    const month = TODAY.slice(0, 7);
    const vId = `rv-test-${f.site.id}`;
    f.ds.rosterVersions.push({
      id: vId,
      companyId: f.site.companyId,
      siteId: f.site.id,
      month,
      version: 1,
      status: 'published',
      preparedById: f.om.id,
      steps: [],
      changeReason: null,
      replacesId: null,
      createdAt: NOW,
      publishedAt: NOW,
      replacedById: null,
      lastCheck: null,
    });
    const start = myt(TODAY, '07:00');
    const end = new Date(toMs(start) + 19 * 3600_000).toISOString();
    f.ds.rosterDays.push({
      id: `rd-test-1`,
      companyId: f.site.companyId,
      rosterVersionId: vId,
      removed: false,
      actualById: null,
      actualCorrection: null,
      absDecision: null,
      personId: f.person.id,
      siteId: f.site.id,
      postId: null,
      date: TODAY,
      planned: 'WORK_D',
      actual: null,
      plannedStart: start,
      plannedEnd: end,
    });
    const r = await f.svc.duty.posts(f.om, f.site.id, TODAY);
    expect(r.source).toBe('monthly_roster');
    const mine = r.preview.tasks.filter((t) => t.who === f.person.id).sort((a, b) => a.start.localeCompare(b.start));
    expect(toMs(mine[0].start)).toBe(toMs(start));
    expect(toMs(mine.at(-1)!.end)).toBe(toMs(end));
    // Only the roster's duties: the old shift list is not used for this month.
    expect(new Set(r.preview.tasks.map((t) => t.who))).toEqual(new Set([f.person.id]));
  });
});

describe('on the guard phone', () => {
  it('the signed-in guard lists and marks their own duties through the phone session', async () => {
    const f = await setUp();
    await f.svc.setStaffPin(await f.svc.user('u-cm-sasa'), f.person.id, PIN);
    const code = await f.svc.guardPhone.issueCode(await f.svc.user('u-cm-sasa'), f.person.id);
    const en = await f.svc.guardPhone.enrol(f.g, {
      phoneId: code.phoneId,
      code: code.code,
      staffNo: f.person.staffNo,
      deviceLabel: 'test',
    });
    if (!en.ok) throw new Error(en.message);
    await f.svc.guardPhone.registerFace(f.g, en.device, { pin: PIN, photo: pic('reg'), descriptor: me, descriptorBy: 'phone' });
    await f.svc.decideFace(await f.svc.user('u-pwvsb-hr'), f.person.id, true, 'Matches the guard card photo');
    const si = await f.svc.guardPhone.signIn(f.g, en.device, {
      pin: PIN,
      face: { engine: 'phone', descriptor: me, live: true, photo: pic('in') },
    });
    if (!si.ok) throw new Error(si.message);
    await f.svc.duty.publishPosts(f.om, f.site.id, TODAY);
    f.at(f.shift.start);
    const list = await f.svc.guardPhone.myDuties(f.g, si.session.id);
    const d = list.duties.find((x) => x.canMark)!;
    expect((await f.svc.guardPhone.markDuty(f.g, si.session.id, { planId: d.planId, taskId: d.taskId, result: 'done' })).ok).toBe(true);
    expect(f.ds.dutyMarks).toHaveLength(1);
    expect(f.ds.audit.some((a) => a.action === 'duty.mark')).toBe(true);
  });
});
