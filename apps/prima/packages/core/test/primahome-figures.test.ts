// Device status, service figures and the monthly report back to Prima Home (docs/prima-home/07; Fauzan, 5 Dec 2026
// "Proceed"). Synthetic data only, in memory.
import { describe, expect, it } from 'vitest';
import {
  MemoryStore,
  PrimaService,
  addDays,
  figuresProblem,
  findNeverSendKey,
  generateDataset,
  myt,
  suggestFigures,
  type ClientAccount,
  type PrimaHomeSite,
} from '../src';

const TODAY = '2026-12-05';
const NOW = myt(TODAY, '10:30');
let seq = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;

async function setup() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const clock = { now: NOW };
  const svc = new PrimaService(new MemoryStore(ds), () => clock.now);
  svc.primaHomeLinkOn = true;
  const dev = await svc.user('u-dev-sasa-001');
  const site = ds.sites.find((s) => s.id === dev.siteIds[0])!;
  ds.grants.push({
    id: 'gr-ph-fig',
    userId: 'u-primahome-link',
    companyId: site.companyId,
    scope: 'monitor',
    basis: 'Synthetic test',
    validFrom: TODAY,
    validTo: '2027-12-31',
  } as (typeof ds.grants)[number]);
  svc.primaHomeInKeys = [
    {
      keyId: 'ph-test-in-fig',
      secret: 'x'.repeat(40),
      companyId: site.companyId,
      sites: [{ siteId: site.id, estateId: 'est-sasa' }],
      notAfter: null,
    },
  ];
  ds.primaHomeSites.push({
    id: 'phs-FIGURESX',
    companyId: site.companyId,
    siteId: site.id,
    siteCode: site.code,
    siteName: site.name,
    estateId: 'est-sasa',
    from: '2026-11-01',
    until: null,
    status: 'active',
    reason: 'Synthetic tie',
    requestedBy: 'OM',
    requestedById: 'u-om-klang',
    requestedAt: myt('2026-11-01', '09:00'),
    decidedBy: 'CM',
    decidedById: 'u-cm-sasa',
    decidedAt: myt('2026-11-01', '10:00'),
    decisionNote: 'ok',
    screensOn: true,
    screensLog: [],
    endedAt: null,
    endedBy: null,
    endedById: null,
    endReason: null,
    keyScopeRemovedAt: null,
    keyScopeRemovedBy: null,
  } as PrimaHomeSite);
  const link = await svc.user('u-primahome-link');
  const om = await svc.user('u-om-klang');
  const send = async (kind: string, subjectId: string, payload: Record<string, unknown>, revision = 1) => {
    const r = await svc.primaHome.receive(link, 'ph-test-in-fig', {
      messages: [
        {
          messageId: uuid(),
          kind,
          version: 1,
          estateId: 'est-sasa',
          companyId: site.companyId,
          siteId: site.id,
          source: 'prima-home',
          subjectId,
          revision,
          correlationId: null,
          occurredAt: clock.now,
          sentAt: clock.now,
          keyId: 'ph-test-in-fig',
          payload,
        },
      ],
    });
    return r.results[0];
  };
  const out = (kind: string) => ds.primaHomeOutbox.filter((r) => r.kind === kind).map((r) => r.envelope.payload as Record<string, unknown>);
  return { ds, svc, clock, site, link, om, send, out };
}

describe('Prima Home figures and reports back (07)', () => {
  it('checks figures: blanks are left out, numbers are whole, a shift figure needs its shift', () => {
    const day = { kind: 'day', from: '2026-12-04', to: '2026-12-04' };
    expect(figuresProblem({ period: day, source: 'OM count', figures: [] })).toMatch(/at least one/);
    expect(figuresProblem({ period: day, source: 'OM count', figures: [{ name: 'guards_present', value: 3 }] })).toMatch(/shift/);
    expect(figuresProblem({ period: day, source: 'OM count', figures: [{ name: 'patrol_rounds_done', value: 2.5 }] })).toMatch(
      /whole number/,
    );
    expect(figuresProblem({ period: day, source: 'guess', figures: [{ name: 'patrol_rounds_done', value: 2 }] })).toMatch(/where/);
    expect(
      figuresProblem({
        period: { kind: 'month', from: '2026-11-02', to: '2026-11-30' },
        source: 'roster',
        figures: [{ name: 'incidents_closed', value: 1 }],
      }),
    ).toMatch(/1st/);
    expect(
      figuresProblem({
        period: day,
        source: 'roster',
        figures: [
          { name: 'guards_contracted', shift: 'D', value: 4 },
          { name: 'shortfall_action', shift: 'D', text: 'Relief from 09:30' },
        ],
      }),
    ).toBeNull();
    // With no roster and no checkpoints, Prima leaves those figures out (Unknown), never 0.
    const s = suggestFigures(
      { from: '2026-12-04', to: '2026-12-04' },
      { shifts: [], attendance: [], checkpoints: [], scans: [], cases: [] },
    );
    expect(s.figures.map((f) => f.name)).toEqual(['incidents_closed']);
  });

  it('the OM sends a day; a correction needs a reason and rises in revision; no names or zeros for blanks', async () => {
    const { svc, site, om, out, ds } = await setup();
    const board = await svc.homeFiguresBoard(om, site.id, { kind: 'day', from: '2026-12-04' });
    expect(board).toMatchObject({
      installed: true,
      tied: true,
      canSend: true,
      period: { kind: 'day', from: '2026-12-04', to: '2026-12-04' },
    });
    const period = { kind: 'day' as const, from: '2026-12-04', to: '2026-12-04' };
    await svc.homeFiguresSend(om, site.id, {
      period,
      source: 'OM count',
      figures: [
        { name: 'guards_contracted', shift: 'D', value: 4 },
        { name: 'guards_present', shift: 'D', value: 3 },
        { name: 'shortfall_action', shift: 'D', text: 'Relief guard from 09:30' },
      ],
    });
    const sent = out('service.figures');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual({
      period,
      figures: [
        { name: 'guards_contracted', shift: 'D', value: 4 },
        { name: 'guards_present', shift: 'D', value: 3 },
        { name: 'shortfall_action', shift: 'D', text: 'Relief guard from 09:30' },
      ],
      source: 'OM count',
      checkedByRole: 'om',
    });
    expect(findNeverSendKey(sent[0])).toBeNull();
    // patrol rounds were not entered: absent, not 0.
    expect(JSON.stringify(sent[0])).not.toMatch(/patrol_rounds/);
    await expect(
      svc.homeFiguresSend(om, site.id, { period, source: 'OM count', figures: [{ name: 'guards_present', shift: 'D', value: 4 }] }),
    ).rejects.toThrow(/correcting/);
    await svc.homeFiguresSend(om, site.id, {
      period,
      source: 'OM count',
      figures: [{ name: 'guards_present', shift: 'D', value: 4 }],
      note: 'Relief arrived, counted late',
    });
    const rows = ds.primaHomeOutbox.filter((r) => r.kind === 'service.figures');
    expect(rows.map((r) => r.revision)).toEqual([1, 2]);
    expect(ds.homeFigures.map((f) => f.revision)).toEqual([1, 2]);
    // A guard device or another company's manager cannot send.
    await expect(
      svc.homeFiguresSend(await svc.user('u-dev-sasa-001'), site.id, {
        period,
        source: 'OM count',
        figures: [{ name: 'incidents_closed', value: 0 }],
      }),
    ).rejects.toThrow();
  });

  it('every 5 minutes: device.status; the monthly draft waits for the OM; the report link is for the tied estate only', async () => {
    const { svc, site, om, link, out, ds } = await setup();
    let r = await svc.homeFeedsSweep(link);
    expect(r).toMatchObject({ deviceStatus: 1, drafts: 1, coverage: 0, patrol: 0, incidents: 0 });
    expect(out('device.status')[0]).toMatchObject({ siteId: site.id, deviceOnline: false, lastSeenAt: null, queuedEntries: 0 });
    // The device syncs: online with its waiting count.
    await svc.primaHomeGateSync(await svc.user('u-dev-sasa-001'), { queued: 3 });
    await svc.homeFeedsSweep(link);
    expect(out('device.status')[1]).toMatchObject({ deviceOnline: true, queuedEntries: 3 });
    const rep = ds.homeReports.find((x) => x.month === '2026-11')!;
    expect(rep.status).toBe('draft');
    expect(out('report.monthly')).toHaveLength(0);
    expect((await svc.homeFiguresHomeItems(om)).some((h) => /2026-11/.test(h.title))).toBe(true);
    // A second sweep does not make a second draft.
    r = await svc.homeFeedsSweep(link);
    expect(r.drafts).toBe(0);
    expect(await svc.homeReportPage(link, 'est-sasa', rep.id)).toBeNull();
    await svc.homeReportSend(om, rep.id, {
      note: 'Shortfalls covered by relief',
      linkFor: (e, id) => `https://ps.example.test/r/${e}/${id}`,
    });
    const m = out('report.monthly')[0];
    expect(m).toMatchObject({ month: '2026-11', fileRef: `https://ps.example.test/r/est-sasa/${rep.id}`, checkedByRole: 'om' });
    expect((m.summary as string[]).at(-1)).toMatch(/Shortfalls covered/);
    expect(findNeverSendKey(m)).toBeNull();
    await expect(svc.homeReportSend(om, rep.id, {})).rejects.toThrow(/already sent/);
    expect(await svc.homeReportPage(link, 'est-sasa', rep.id)).not.toBeNull();
    expect(await svc.homeReportPage(link, 'est-other', rep.id)).toBeNull();
  });

  it('the later feeds are off by default; on, each daily message goes once and carries no names', async () => {
    const { svc, site, om, link, out, ds } = await setup();
    const yesterday = addDays(TODAY, -1);
    const twoBack = addDays(TODAY, -2);
    const post = ds.posts.find((p) => p.siteId === site.id)!;
    ds.shifts.push({
      id: 'sh-fig-1',
      companyId: site.companyId,
      siteId: site.id,
      postId: post.id,
      personId: null,
      date: yesterday,
      start: myt(yesterday, '07:00'),
      end: myt(yesterday, '19:00'),
      status: 'published',
    });
    ds.checkpoints.push({ id: 'cp-fig-1', companyId: site.companyId, siteId: site.id, name: 'Car park B', tagCode: 'CPFIG1' });
    ds.cases.push({
      id: 'case-fig-1',
      ref: 'C-FIG-1',
      companyId: site.companyId,
      siteId: site.id,
      type: 'INCIDENT',
      severity: 'P3',
      title: 'Gate arm stuck',
      description: '',
      reportedBy: 'OM',
      openedAt: myt(yesterday, '08:00'),
      slaDueAt: myt(yesterday, '12:00'),
      status: 'closed',
      owner: null,
      events: [{ at: myt(yesterday, '09:00'), by: 'OM', action: 'Closed' }],
    } as (typeof ds.cases)[number]);
    await svc.homeFeedsSweep(link);
    expect(out('duty.coverage')).toHaveLength(0);
    expect(out('patrol.rounds')).toHaveLength(0);
    expect(out('incident.summary')).toHaveLength(0);
    await svc.gateSettingsSet(om, site.id, { homeFeeds: { dutyCoverage: true, patrolRounds: true, incidentSummary: true } });
    await svc.homeFeedsSweep(link);
    await svc.homeFeedsSweep(link);
    const cov = out('duty.coverage');
    expect(cov).toHaveLength(1);
    expect(cov[0]).toMatchObject({ date: yesterday });
    expect((cov[0].shifts as { shift: string; contracted: number }[]).find((s) => s.shift === 'D')!.contracted).toBeGreaterThanOrEqual(1);
    const pr = out('patrol.rounds');
    expect(pr).toHaveLength(1);
    expect(pr[0]).toMatchObject({ date: twoBack });
    expect(pr[0].areas).toEqual([expect.objectContaining({ area: 'Whole site', rounds: expect.any(Number) })]);
    expect(JSON.stringify(pr)).not.toContain('Car park B');
    const inc = out('incident.summary').filter((p) => p.caseRef === 'C-FIG-1');
    expect(inc).toEqual([{ caseRef: 'C-FIG-1', date: yesterday, kind: 'INCIDENT', severity: 'P3', status: 'closed' }]);
    for (const p of [...cov, ...pr, ...out('incident.summary'), ...out('device.status')]) expect(findNeverSendKey(p)).toBeNull();
  });

  it('a service complaint lands on the client board via portal; a guarding change request becomes a client request and can be withdrawn', async () => {
    const { ds, site, send } = await setup();
    let account = ds.clientAccounts.find((a) => a.siteIds.includes(site.id) && a.stage !== 'ended');
    if (!account) {
      account = {
        id: 'ca-fig',
        companyId: site.companyId,
        name: 'Sample Estate MC',
        siteIds: [site.id],
        stage: 'active',
        startedOn: '2026-01-01',
        contractEndsOn: null,
        onboarding: [],
        offboarding: null,
        offboardReason: null,
        contacts: [],
        reports: [],
        ratings: [],
      } as unknown as ClientAccount;
      ds.clientAccounts.push(account);
    }
    expect(
      await send('complaint.service', 'complaint:c1', { complaintId: 'c1', kind: 'guard_service', text: 'Guard was asleep at 3am' }),
    ).toMatchObject({ status: 'saved' });
    const c = ds.clientAccounts.find((a) => a.id === account!.id)!.complaints!.find((x) => x.id === 'ph-cc-c1')!;
    expect(c).toMatchObject({ via: 'portal', siteId: site.id });
    expect(
      await send('guarding.change_request', 'gcr:r1', {
        requestId: 'r1',
        ref: 'GCR-1',
        kind: 'event_cover',
        from: '2026-12-20',
        to: '2026-12-21',
        text: 'Two more guards for the year-end party',
      }),
    ).toMatchObject({ status: 'saved' });
    let req = ds.clientAccounts.find((a) => a.id === account!.id)!.requests!.find((x) => x.id === 'ph-req-r1')!;
    expect(req).toMatchObject({ kind: 'temporary', status: 'open', neededBy: '2026-12-20' });
    await send('guarding.change_request', 'gcr:r1', { requestId: 'r1', kind: 'event_cover', withdrawn: true }, 2);
    req = ds.clientAccounts.find((a) => a.id === account!.id)!.requests!.find((x) => x.id === 'ph-req-r1')!;
    expect(req).toMatchObject({ status: 'declined', outcome: 'Withdrawn by the estate office' });
    expect(await send('complaint.service', 'complaint:bad', { complaintId: 'bad id!', text: 'x' })).toMatchObject({
      status: 'held',
      reason: 'bad_payload',
    });
  });
});
