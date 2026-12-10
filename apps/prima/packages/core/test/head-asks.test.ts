// Heads asked by the HR Administrator (Fauzan, 9 Dec 2026: "So can hr admin do this and cos or hr director approve?").
// Synthetic data only.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, myt, unitHeadsOf } from '../src';

const NOW = myt('2026-12-09', '10:00');
const setup = () => {
  const ds = generateDataset({ today: '2026-12-09', now: NOW });
  return { ds, svc: new PrimaService(new MemoryStore(ds), () => NOW) };
};

describe('org chart: heads asked by the HR Administrator', () => {
  it('HR asks, the CoS approves with a comment, and the head is named as asked', async () => {
    const { ds, svc } = setup();
    const hr = await svc.user('u-pwvsb-hr');
    const chart = await svc.org.chart(hr);
    expect(chart.canNameHeads).toBe(false);
    expect(chart.asksHeads).toBe(true);
    const ask: any = await svc.org.setHead(hr, { unit: 'd_pdpa', headId: 'u-legal', reason: 'Synthetic: head of PDPA' });
    expect(ask).toMatchObject({ asked: true, status: 'waiting', unit: 'd_pdpa', headId: 'u-legal' });
    // Nothing is named yet; one waiting ask per unit.
    expect(unitHeadsOf(await svc.user('u-legal'))).not.toContain('d_pdpa');
    await expect(svc.org.setHead(hr, { unit: 'd_pdpa', headId: 'u-transport', reason: 'Synthetic again' })).rejects.toThrow(
      /already waiting/,
    );
    const home = await svc.org.homeItems(await svc.user('u-cos'));
    expect(home[0].title).toMatch(/1 head change/);
    expect((await svc.org.chart(await svc.user('u-cos'))).headAsks[0]).toMatchObject({ id: ask.id, canDecide: true, canWithdraw: false });
    // The asker and other staff cannot approve.
    await expect(svc.org.decideHeadAsk(hr, { id: ask.id, action: 'approve', note: 'Synthetic' })).rejects.toThrow(
      /CoS, the DCoS or the CEO/,
    );
    await expect(svc.org.decideHeadAsk(await svc.user('u-it-mgr'), { id: ask.id, action: 'approve', note: 'Synthetic' })).rejects.toThrow();
    await expect(svc.org.decideHeadAsk(await svc.user('u-cos'), { id: ask.id, action: 'approve', note: '' })).rejects.toThrow(/comment/);
    await svc.org.decideHeadAsk(await svc.user('u-cos'), { id: ask.id, action: 'approve', note: 'Synthetic: agreed' });
    expect(unitHeadsOf(await svc.user('u-legal'))).toContain('d_pdpa');
    expect(ds.headAsks[0]).toMatchObject({ status: 'approved', decided: { byId: 'u-cos' } });
    const row = ds.orgLines.find((l) => l.id === 'head-d_pdpa')!;
    expect(row).toMatchObject({ byId: 'u-cos', headId: 'u-legal' });
    expect(row.reason).toMatch(/asked by .*approved: Synthetic: agreed/);
    expect(ds.audit.some((a) => a.action === 'org.head_ask')).toBe(true);
    await expect(svc.org.decideHeadAsk(await svc.user('u-dcos'), { id: ask.id, action: 'refuse', note: 'Synthetic' })).rejects.toThrow(
      /not waiting/,
    );
  });

  it('the DCoS refuses; the asker withdraws; nobody decides an ask naming them; the CoS still names directly', async () => {
    const { ds, svc } = setup();
    const hr = await svc.user('u-pwvsb-hr');
    const a: any = await svc.org.setHead(hr, { unit: 'd_marketing', headId: 'u-legal', reason: 'Synthetic: legal head' });
    await svc.org.decideHeadAsk(await svc.user('u-dcos'), { id: a.id, action: 'refuse', note: 'Synthetic: not yet' });
    expect(ds.headAsks.find((x) => x.id === a.id)!.status).toBe('refused');
    const b: any = await svc.org.setHead(hr, { unit: 'd_marketing', headId: 'u-cos', reason: 'Synthetic: CoS heads legal' });
    await expect(svc.org.decideHeadAsk(await svc.user('u-cos'), { id: b.id, action: 'approve', note: 'Synthetic' })).rejects.toThrow(
      /names themselves/,
    );
    await expect(svc.org.decideHeadAsk(await svc.user('u-cos'), { id: b.id, action: 'withdraw', note: 'Synthetic' })).rejects.toThrow(
      /only the one who asked/,
    );
    await svc.org.decideHeadAsk(hr, { id: b.id, action: 'withdraw', note: 'Synthetic: wrong person' });
    expect(ds.headAsks.find((x) => x.id === b.id)!.status).toBe('withdrawn');
    const direct: any = await svc.org.setHead(await svc.user('u-cos'), {
      unit: 'd_marketing',
      headId: 'u-legal',
      reason: 'Synthetic: direct',
    });
    expect(direct.kind).toBe('head');
  });

  it('the database checks the same leaders as the app', () => {
    const sql = readFileSync(new URL('../../../db/modules/head-asks-v1.sql', import.meta.url), 'utf8');
    expect(sql).toContain("leadership' IN ('cos', 'deputy_cos')");
    expect(sql).toContain("department' = 'hr'");
  });
});
