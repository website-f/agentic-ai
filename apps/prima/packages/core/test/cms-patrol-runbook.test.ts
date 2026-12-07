import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, myt, runbookAllows, visitWatch, type DutyPlan, type SiteRunbook } from '../src';

// Synthetic data only. CMS watches patrol officer visits against the published route, and dispatches within the site
// runbook the company approved (Fauzan, 2 Dec 2026: "Built").
const TODAY = '2026-11-04';

function fresh(at = myt(TODAY, '07:00')) {
  const ds = generateDataset({ today: TODAY, now: at });
  let clock = at;
  const svc = new PrimaService(new MemoryStore(ds), () => clock);
  return { ds, svc, setNow: (t: string) => (clock = t) };
}
const plus = (t: string, min: number) => new Date(Date.parse(t) + min * 60_000).toISOString();

describe('CMS watches patrol officer visits against the route', () => {
  it('marks a visit done, then a planned visit with no check-in as missed with an alert to call the officer and the OM', async () => {
    const { svc, ds, setNow } = fresh();
    const om = await svc.user('u-om-klang');
    const o = (await svc.duty.officers(om)).find((x) => x.access === 'manage')!;
    const pub = await svc.duty.publishRoute(om, o.id, TODAY, null);
    const visits = pub.tasks.filter((t) => t.kind === 'visit');
    expect(visits.length).toBeGreaterThanOrEqual(2);
    const [first, second] = visits;
    const head = await svc.user('u-cms-head');

    let w = await svc.cmsVisits(head);
    expect(w.rows.filter((r) => r.officerId === o.id).every((r) => r.state === 'upcoming')).toBe(true);

    // The officer checks in at the first site a few minutes after the planned start.
    setNow(plus(first.start, 5));
    const officer = await svc.user(o.id);
    const site1 = ds.sites.find((s) => s.id === first.siteId)!;
    await svc.startSiteVisit(officer, site1.id, {
      lat: site1.lat,
      lng: site1.lng,
      accuracyM: 8,
      purpose: 'Routine route visit (synthetic)',
    });
    w = await svc.cmsVisits(head);
    expect(w.rows.find((r) => r.taskId === first.id)!.state).toBe('done');
    expect(w.rows.find((r) => r.taskId === first.id)!.visit!.place).toBeTruthy();

    // Nobody turns up at the second site: missed once the grace after its end has passed.
    setNow(plus(second.end, 31));
    w = await svc.cmsVisits(head);
    const miss = w.rows.find((r) => r.taskId === second.id)!;
    expect(miss.state).toBe('missed');
    expect(miss.publishedBy).toBe(om.name);
    expect(w.counts.missed).toBeGreaterThanOrEqual(1);
    const cms = await svc.cms(head);
    expect(cms.alerts.some((a) => a.kind === 'Officer visit' && a.detail.includes(om.name))).toBe(true);
    expect(cms.duties.filter((d) => /visit|runbook/i.test(d.duty)).every((d) => d.status === 'in_app')).toBe(true);
  });

  it('is CMS only', async () => {
    const { svc } = fresh();
    await expect(svc.cmsVisits(await svc.user('u-om-klang'))).rejects.toThrow(/Not allowed/);
    await expect(svc.cmsVisits(await svc.user('u-cm-sasa'))).rejects.toThrow(/Not allowed/);
  });

  it('counts a late check-in as late and a visit off the plan separately (pure rule)', () => {
    const plan = {
      id: 'route-po-1-2026-11-04',
      companyId: 'co-x',
      kind: 'route',
      siteId: null,
      officerId: 'po-1',
      date: TODAY,
      status: 'published',
      warnings: [],
      basis: '',
      publishedAt: myt(TODAY, '07:00'),
      publishedBy: 'OM (synthetic)',
      tasks: [
        {
          id: 't1',
          who: 'po-1',
          whoName: 'Officer (synthetic)',
          postId: null,
          siteId: 's-1',
          kind: 'visit',
          title: 'Visit',
          start: myt(TODAY, '09:00'),
          end: myt(TODAY, '09:30'),
          minutes: 30,
        },
        {
          id: 't2',
          who: 'po-1',
          whoName: 'Officer (synthetic)',
          postId: null,
          siteId: 's-2',
          kind: 'visit',
          title: 'Visit',
          start: myt(TODAY, '10:00'),
          end: myt(TODAY, '10:30'),
          minutes: 30,
        },
      ],
    } as DutyPlan;
    const v = (id: string, siteId: string, at: string) => ({
      id,
      siteId,
      userId: 'po-1',
      companyId: 'co-x',
      startedAt: myt(TODAY, at),
      place: 'ON_SITE',
      distanceM: 10,
      status: 'closed',
    });
    const w = visitWatch({
      routes: [plan],
      visits: [v('v1', 's-1', '10:15'), v('v2', 's-3', '11:00')],
      date: TODAY,
      now: myt(TODAY, '10:45'),
      graceMin: 30,
      earlyMin: 60,
    });
    expect(w.rows.map((r) => [r.taskId, r.state])).toEqual([
      ['t1', 'late'],
      ['t2', 'due'],
    ]);
    expect(w.offPlan.map((x) => x.id)).toEqual(['v2']);
  });
});

describe('Site runbook the company approved', () => {
  it('the OM writes, the company manager approves with a comment, and CMS messages stay within it', async () => {
    const { svc, ds } = fresh(myt('2026-11-04', '10:30'));
    const dev = await svc.user('u-dev-sasa-001');
    const site = ds.sites.find((s) => s.id === dev.siteIds[0])!;
    const om = await svc.user('u-om-klang');
    const cm = await svc.user('u-cm-sasa');
    const head = await svc.user('u-cms-head');

    // Before a runbook CMS may still ask the site to check; the message is marked as outside any runbook.
    const before = await svc.sendDispatch(head, {
      siteId: site.id,
      level: 'alert',
      title: 'Check the gate',
      message: 'Check the main gate and send a photo.',
      proof: 'photo',
    });
    expect(before.runbook).toBeNull();

    // Only the OM covering the site writes; the Johor OM and the company manager cannot.
    expect((await svc.siteRunbook(om, site.id)).canWrite).toBe(true);
    await expect(svc.siteRunbookAct(await svc.user('u-om-johor'), site.id, { op: 'save', entries: [] })).rejects.toThrow();
    await expect(
      svc.siteRunbookAct(cm, site.id, {
        op: 'save',
        entries: [{ event: 'INTRUSION', steps: ['Call the guard on post'], maxLevel: 'alert' }],
      }),
    ).rejects.toThrow(/Not allowed/);
    await expect(
      svc.siteRunbookAct(om, site.id, { op: 'save', entries: [{ event: 'INTRUSION', steps: [], maxLevel: 'alert' }] }),
    ).rejects.toThrow(/at least one step/);
    const entries = [
      {
        event: 'INTRUSION',
        steps: ['Send the site device to check the zone with a photo', 'Call the company PIC with what was found'],
        maxLevel: 'alert',
        cmsCallsAuthorities: false,
      },
      {
        event: 'FIRE',
        steps: ['Call Bomba on 999 and then the company PIC', 'Send an urgent alert to the site device'],
        maxLevel: 'urgent',
        cmsCallsAuthorities: true,
      },
      { event: 'GENERAL', steps: ['Instructions only, for routine checks the company asked for'], maxLevel: 'instruction' },
    ];
    const sent = (await svc.siteRunbookAct(om, site.id, { op: 'send', entries })) as SiteRunbook;
    const writtenAt = sent.draft!.writtenAt;
    await expect(svc.siteRunbookAct(om, site.id, { op: 'save', entries })).rejects.toThrow(/with the company manager/);
    await expect(svc.siteRunbookAct(cm, site.id, { op: 'approve', comment: 'Agreed with the client (synthetic)' })).rejects.toThrow(
      /changed since you opened it/,
    );
    await expect(svc.siteRunbookAct(om, site.id, { op: 'approve', comment: 'Looks right (synthetic)' })).rejects.toThrow(/Not allowed/);
    await expect(svc.siteRunbookAct(cm, site.id, { op: 'approve', comment: '', writtenAt })).rejects.toThrow(/comment/);
    const ok = (await svc.siteRunbookAct(cm, site.id, {
      op: 'approve',
      comment: 'Agreed with the client (synthetic)',
      writtenAt,
    })) as SiteRunbook;
    expect(ok.approved!.version).toBe(1);
    expect(ok.approved!.approvedBy.userId).toBe(cm.id);
    expect(ok.draft).toBeNull();

    // An alert with no alarm is above the GENERAL line (instruction only): refused, the company decides.
    await expect(
      svc.sendDispatch(head, {
        siteId: site.id,
        level: 'alert',
        title: 'Check the gate',
        message: 'Check the main gate and send a photo.',
        proof: 'photo',
      }),
    ).rejects.toThrow(/allows up to an instruction/);
    const d = await svc.sendDispatch(head, {
      siteId: site.id,
      level: 'instruction',
      title: 'Gate check',
      message: 'Walk past the main gate on the next round.',
      proof: 'none',
    });
    expect(d.runbook).toEqual({ version: 1, event: 'GENERAL' });
    const board = await svc.cmsDispatches(head);
    expect(board.runbooks!.find((r) => r.siteId === site.id)!.entries.length).toBe(3);

    // A new draft does not change what CMS follows until it is approved; the company manager can send it back.
    const sent2 = (await svc.siteRunbookAct(om, site.id, { op: 'send', entries: entries.slice(0, 1) })) as SiteRunbook;
    await svc.siteRunbookAct(cm, site.id, { op: 'return', comment: 'Keep the fire steps (synthetic)', writtenAt: sent2.draft!.writtenAt });
    const view = await svc.siteRunbook(om, site.id);
    expect(view.runbook!.draft!.status).toBe('returned');
    expect(view.runbook!.approved!.entries.length).toBe(3);
  });

  it('pure rule: nothing for the kind refuses, no runbook allows', () => {
    expect(runbookAllows(null, 'FIRE', 'urgent')).toEqual({ ok: true, entry: null, version: null });
    const rb = {
      approved: { version: 2, entries: [{ event: 'PANIC', steps: ['Call the PIC now'], maxLevel: 'none', cmsCallsAuthorities: false }] },
    } as unknown as SiteRunbook;
    expect(runbookAllows(rb, 'FIRE', 'instruction').ok).toBe(false);
    const r = runbookAllows(rb, 'PANIC', 'instruction');
    expect(r.ok === false && /phone the company/.test(r.why)).toBe(true);
  });
});
