import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, myt, type SiteRunbook } from '../src';

// Shift start brief (idea 5, Fauzan 12 Dec 2026). Synthetic data only.
const TODAY = '2026-11-04';
const NOW = myt(TODAY, '07:00');

async function fresh() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const store = new MemoryStore(ds);
  const svc = new PrimaService(store, () => NOW);
  const dev = await svc.user('u-dev-sasa-001');
  const site = ds.sites.find((s) => s.id === dev.siteIds[0])!;
  const person = { userId: 'u-om-klang', name: 'Synthetic OM' };
  const rb: SiteRunbook = {
    id: `rbk-${site.id}`,
    companyId: site.companyId,
    siteId: site.id,
    approved: {
      version: 2,
      entries: [{ event: 'GUARD_SOS', steps: ['Call the guard', 'Call the OM'], maxLevel: 'OM', cmsCallsAuthorities: false } as never],
      writtenBy: person as never,
      approvedBy: { userId: 'u-cm-sasa', name: 'Synthetic CM' } as never,
      approvedAt: myt('2026-11-02', '10:00'),
      comment: 'ok',
    },
    draft: {
      entries: [{ event: 'GUARD_SOS', steps: ['DRAFT STEP NOT APPROVED'], maxLevel: 'OM', cmsCallsAuthorities: false } as never],
      writtenBy: person as never,
      writtenAt: myt('2026-11-03', '10:00'),
      status: 'waiting',
      returnNote: null,
    },
    history: [],
  };
  await store.insert('siteRunbooks', rb);
  return { ds, store, svc, dev, site };
}

describe('shift start brief (idea 5)', () => {
  it('shows the approved runbook only, never the draft, and offers Dibaca after a recent change', async () => {
    const { svc, dev } = await fresh();
    const b = await svc.shiftBrief(dev);
    expect(b.runbook?.version).toBe(2);
    expect(JSON.stringify(b)).not.toMatch(/DRAFT STEP/);
    expect(b.changed.map((c) => c.what)).toEqual(['runbook']);
    expect(b.readLine).toBe('Dibaca taklimat: runbook v2');
  });

  it('shows instructions only once the client signed them; an unsigned new version waits', async () => {
    const { svc, store, dev, site } = await fresh();
    const base = {
      version: 3,
      general: 'Check every vehicle at the gate',
      posts: [],
      emergency: 'Call 999',
      reporting: 'Report to the OM',
      by: 'Synthetic OM',
      byId: 'u-om-klang',
      at: myt('2026-11-01', '09:00'),
      history: [],
    };
    await store.update('sites', site.id, { instructions: { ...base, clientSigned: null } as never });
    let b = await svc.shiftBrief(dev);
    expect(b.instructions).toBeNull();
    expect(b.instructionsWaiting).toBe(true);
    const signed = { name: 'Client', role: 'Manager', on: '2026-10-01', ref: 'SIG-1', by: 'x', at: myt('2026-10-01', '09:00') };
    await store.update('sites', site.id, { instructions: { ...base, clientSigned: signed } as never });
    b = await svc.shiftBrief(dev);
    expect(b.instructions?.general).toBe('Check every vehicle at the gate');
    expect(b.changed.map((c) => c.what)).toEqual(['runbook']);
  });

  it('a device reads its own site only; cases show no descriptions on the device', async () => {
    const { ds, svc, dev, site } = await fresh();
    const other = ds.sites.find((s) => s.id !== site.id)!;
    await expect(svc.shiftBrief(dev, other.id)).rejects.toThrow();
    const b = await svc.shiftBrief(dev);
    for (const c of b.cases) expect('title' in c).toBe(false);
  });

  it('the company manager reads it; another company manager and a guard cannot', async () => {
    const { svc, site } = await fresh();
    const cm = await svc.user('u-cm-sasa');
    expect((await svc.shiftBrief(cm, site.id)).siteId).toBe(site.id);
    await expect(svc.shiftBrief(await svc.user('u-cm-arsh'), site.id)).rejects.toThrow();
    await expect(svc.shiftBrief(await svc.user('u-guard-sasa-1'), site.id)).rejects.toThrow();
  });
});
