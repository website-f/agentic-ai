// Tie a site to a Prima Home estate, and switch Prima Home on per site (docs/prima-home/02; Fauzan, 5 Dec 2026 "Go").
// Mock data only, in memory.
import { describe, expect, it } from 'vitest';
import { AccessDenied, MemoryStore, PrimaService, generateDataset, myt, type PrimaHomeSite } from '../src';

const TODAY = '2026-12-05';
const NOW = myt(TODAY, '10:30');
let n = 0;

async function setup(now = NOW) {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const clock = { now };
  const svc = new PrimaService(new MemoryStore(ds), () => clock.now);
  svc.primaHomeLinkOn = true;
  const dev = await svc.user('u-dev-sasa-001');
  const site = ds.sites.find((s) => s.id === dev.siteIds[0])!;
  ds.grants.push({
    id: 'gr-ph-test',
    userId: 'u-primahome-link',
    companyId: site.companyId,
    scope: 'monitor',
    basis: 'Synthetic test',
    validFrom: TODAY,
    validTo: '2027-12-31',
  } as (typeof ds.grants)[number]);
  svc.primaHomeInKeys = [
    {
      keyId: 'ph-test-in-2026a',
      secret: 'x'.repeat(40),
      companyId: site.companyId,
      sites: [{ siteId: site.id, estateId: 'est-sasa' }],
      notAfter: null,
    },
  ];
  const om = await svc.user('u-om-klang');
  const cm = await svc.user('u-cm-sasa');
  const it = await svc.user('u-it-mgr');
  const link = await svc.user('u-primahome-link');
  return { ds, svc, clock, site, om, cm, it, link, dev };
}

const msg = (site: { id: string; companyId: string }, occurredAt: string) => ({
  messageId: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  kind: 'guard.task', // with no task fields: held bad_payload by its handler (since 10), after the tie checks
  version: 1,
  estateId: 'est-sasa',
  companyId: site.companyId,
  siteId: site.id,
  source: 'prima-home',
  subjectId: `pass_${n}`,
  revision: 1,
  correlationId: null,
  occurredAt,
  sentAt: occurredAt,
  keyId: 'ph-test-in-2026a',
  payload: { passId: `pass_${n}` },
});

describe('Prima Home: tie a site to an estate', () => {
  it('the OM asks, never approves their own; the company manager approves with a comment', async () => {
    const { svc, site, om, cm } = await setup();
    await expect(
      svc.primaHomeSiteAct(cm, site.id, 'ask', { estateId: 'est-sasa', from: TODAY, reason: 'Client signed for Prima Home' }),
    ).rejects.toBeInstanceOf(AccessDenied);
    await expect(
      svc.primaHomeSiteAct(om, site.id, 'ask', { estateId: 'x', from: TODAY, reason: 'Client signed for Prima Home' }),
    ).rejects.toThrow(/estate id/);
    await expect(
      svc.primaHomeSiteAct(om, site.id, 'ask', { estateId: 'est-sasa', from: '2026-12-01', reason: 'Client signed for Prima Home' }),
    ).rejects.toThrow(/start date/);
    const t = (await svc.primaHomeSiteAct(om, site.id, 'ask', {
      estateId: 'est-sasa',
      from: TODAY,
      reason: 'Client signed for Prima Home',
    })) as PrimaHomeSite;
    expect(t.status).toBe('requested');
    await expect(
      svc.primaHomeSiteAct(om, site.id, 'ask', { estateId: 'est-other', from: TODAY, reason: 'A second estate' }),
    ).rejects.toThrow(/already has/);
    await expect(svc.primaHomeSiteAct(om, site.id, 'decide', { id: t.id, approve: true, note: 'Approving my own' })).rejects.toBeInstanceOf(
      AccessDenied,
    );
    await expect(svc.primaHomeSiteAct(cm, site.id, 'decide', { id: t.id, approve: true, note: '' })).rejects.toThrow(/comment/);
    const ok = (await svc.primaHomeSiteAct(cm, site.id, 'decide', {
      id: t.id,
      approve: true,
      note: 'Contract has the Prima Home clause',
    })) as PrimaHomeSite;
    expect(ok.status).toBe('active');
    const board = await svc.primaHomeSiteBoard(om, site.id);
    expect(board.active?.estateId).toBe('est-sasa');
    expect(board.screensOn).toBe(false);
    expect(board.can.switchScreens).toBe(true);
  });

  it('screens: off by default; with the tie active but screens off, messages are kept and the device shows nothing', async () => {
    const { svc, site, om, cm, link } = await setup();
    const t = (await svc.primaHomeSiteAct(om, site.id, 'ask', {
      estateId: 'est-sasa',
      from: TODAY,
      reason: 'Client signed for Prima Home',
    })) as PrimaHomeSite;
    await svc.primaHomeSiteAct(cm, site.id, 'decide', { id: t.id, approve: true, note: 'Contract has the Prima Home clause' });
    const r = await svc.primaHome.receive(link, 'ph-test-in-2026a', { messages: [msg(site, '2026-12-05T02:00:00.000Z')] });
    // Kept and held by its handler (a task with no fields); the tie is fine.
    expect(r.results[0]).toMatchObject({ status: 'held', reason: 'bad_payload' });
    expect(await svc.primaHomeScreensOn(site.id)).toBeNull();
    await expect(svc.primaHomeSiteAct(cm, site.id, 'screens', { on: true, reason: 'Pilot starts today' })).rejects.toBeInstanceOf(
      AccessDenied,
    );
    await svc.primaHomeSiteAct(om, site.id, 'screens', { on: true, reason: 'Pilot starts today' });
    expect((await svc.primaHomeScreensOn(site.id))?.estateId).toBe('est-sasa');
    await expect(svc.primaHomeSiteAct(om, site.id, 'screens', { on: true, reason: 'Again' })).rejects.toThrow(/already on/);
  });

  it('no tie, or a tie that ended yesterday: messages are held no_site_tie', async () => {
    const { svc, site, om, cm, link, clock, it } = await setup();
    const none = await svc.primaHome.receive(link, 'ph-test-in-2026a', { messages: [msg(site, '2026-12-05T02:00:00.000Z')] });
    expect(none.results[0]).toMatchObject({ status: 'held', reason: 'no_site_tie' });
    const t = (await svc.primaHomeSiteAct(om, site.id, 'ask', {
      estateId: 'est-sasa',
      from: TODAY,
      reason: 'Client signed for Prima Home',
    })) as PrimaHomeSite;
    await svc.primaHomeSiteAct(cm, site.id, 'decide', { id: t.id, approve: true, note: 'Contract has the Prima Home clause' });
    await svc.primaHomeSiteAct(cm, site.id, 'end', { id: t.id, until: TODAY, reason: 'Contract ended with the client' });
    // Still holds today, up to its last day.
    expect(
      (await svc.primaHome.receive(link, 'ph-test-in-2026a', { messages: [msg(site, '2026-12-05T08:00:00.000Z')] })).results[0].reason,
    ).toBe('bad_payload');
    clock.now = myt('2026-12-06', '09:00');
    const after = await svc.primaHome.receive(link, 'ph-test-in-2026a', { messages: [msg(site, '2026-12-06T01:00:00.000Z')] });
    expect(after.results[0]).toMatchObject({ status: 'held', reason: 'no_site_tie' });
    // IT is reminded to take the key scope out, and marks it done.
    const board = await svc.primaHomeSiteBoard(it, site.id);
    expect(board.keyScopeReminders.map((x) => x.id)).toEqual([t.id]);
    await expect(svc.primaHomeSiteAct(om, site.id, 'keyRemoved', { id: t.id })).rejects.toBeInstanceOf(AccessDenied);
    await svc.primaHomeSiteAct(it, site.id, 'keyRemoved', { id: t.id });
    expect((await svc.primaHomeSiteBoard(it, site.id)).keyScopeReminders).toEqual([]);
  });

  it('a site changing hands: the next tie may start the day after the old one ends, not before', async () => {
    const { svc, site, om, cm } = await setup();
    const t = (await svc.primaHomeSiteAct(om, site.id, 'ask', {
      estateId: 'est-sasa',
      from: TODAY,
      reason: 'Client signed for Prima Home',
    })) as PrimaHomeSite;
    await svc.primaHomeSiteAct(cm, site.id, 'decide', { id: t.id, approve: true, note: 'Contract has the Prima Home clause' });
    await svc.primaHomeSiteAct(om, site.id, 'end', { id: t.id, until: '2027-02-28', reason: 'Site changes hands on 1 March' });
    await expect(
      svc.primaHomeSiteAct(om, site.id, 'ask', { estateId: 'est-sasa-2', from: '2027-02-15', reason: 'New estate record' }),
    ).rejects.toThrow(/already has/);
    const next = (await svc.primaHomeSiteAct(om, site.id, 'ask', {
      estateId: 'est-sasa-2',
      from: '2027-03-01',
      reason: 'New estate record',
    })) as PrimaHomeSite;
    expect(next.status).toBe('requested');
  });

  it('a guard or the site device cannot see or act on the tie', async () => {
    const { svc, site, dev } = await setup();
    await expect(
      svc.primaHomeSiteAct(dev, site.id, 'ask', { estateId: 'est-sasa', from: TODAY, reason: 'Client signed for Prima Home' }),
    ).rejects.toBeInstanceOf(AccessDenied);
  });
});
