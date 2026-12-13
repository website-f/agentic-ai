import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, SHARE_REQUEST_STANDARD, addDays, generateDataset, myt } from '../src';

// Idea 3 (Fauzan 12 Dec 2026): the client sees where its link requests stand and may score one closed request.
// Synthetic data only: the generated mock dataset.
const TODAY = '2026-10-26';
const NOW = myt(TODAY, '10:30');

async function fresh() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const svc = new PrimaService(new MemoryStore(ds), () => NOW);
  const cm = await svc.user('u-cm-sasa');
  const om = await svc.user('u-om-klang');
  const site =
    ds.sites.find(
      (s) =>
        s.companyId === 'co-sasa' &&
        (s.sector ?? 'private') === 'private' &&
        ['Selangor', 'Kuala Lumpur'].includes((s as { state?: string }).state ?? ''),
    ) ?? ds.sites.find((s) => s.companyId === 'co-sasa')!;
  const acct = await svc.addClientAccount(cm, {
    companyId: 'co-sasa',
    name: 'Synthetic Status Client',
    siteIds: [site.id],
    contractEndsOn: null,
  });
  const { link } = await svc.createClientShareLink(cm, acct.id, {
    recipient: 'Facilities manager',
    from: addDays(TODAY, -30),
    to: TODAY,
    days: 7,
  });
  const send = (what: string) =>
    svc.clientShareSend('co-sasa', acct.id, link.id, { kind: 'request', from: 'Facilities manager', requestKind: 'other', what });
  return { svc, cm, om, acct, link, send };
}
const reqs = async (svc: PrimaService, acctId: string) => (await svc['store'].get('clientAccounts', acctId))!.requests!;

describe('client sees request status (idea 3)', () => {
  it('open, done with the shown note, declined with only the standard line', async () => {
    const { svc, om, acct, link, send } = await fresh();
    await send('Extra guard for the open day');
    await send('Change gate hours');
    await send('Paint the guard house');
    const [a, b] = await reqs(svc, acct.id);
    await svc.closeClientRequest(om, acct.id, a.id, { status: 'done', outcome: 'Two guards added on Saturday', showClient: true });
    await svc.closeClientRequest(om, acct.id, b.id, { status: 'declined', outcome: 'Internal cost reason, not for client' });
    const r = await svc.clientShareReport('co-sasa', acct.id, link.id);
    const by = new Map(r.requests!.map((q) => [q.what, q]));
    expect(by.get('Extra guard for the open day')).toMatchObject({ status: 'Done', note: 'Two guards added on Saturday' });
    expect(by.get('Change gate hours')).toMatchObject({ status: 'Not taken forward', note: SHARE_REQUEST_STANDARD.declined });
    expect(JSON.stringify(r.requests)).not.toMatch(/Internal cost/);
    expect(by.get('Paint the guard house')).toMatchObject({ status: 'Open', note: '' });
  });

  it('requests staff logged for the client show too, with only the standard line unless ticked', async () => {
    const { svc, cm, om, acct, link } = await fresh();
    await svc.addClientRequest(cm, acct.id, { kind: 'other', what: 'Asked by phone for a spare key', from: 'Guard house', neededBy: null });
    const [q] = await reqs(svc, acct.id);
    await svc.closeClientRequest(om, acct.id, q.id, { status: 'done', outcome: 'Internal: key from store 3' });
    const r = await svc.clientShareReport('co-sasa', acct.id, link.id);
    expect(r.requests).toEqual([
      expect.objectContaining({ what: 'Asked by phone for a spare key', status: 'Done', note: SHARE_REQUEST_STANDARD.done }),
    ]);
  });

  it('the client scores one closed request once; an open one cannot be scored', async () => {
    const { svc, om, acct, link, send } = await fresh();
    await send('Extra guard for the open day');
    const [a] = await reqs(svc, acct.id);
    const score = () =>
      svc.clientShareSend('co-sasa', acct.id, link.id, { kind: 'feedback', from: 'Facilities manager', score: 5, requestId: a.id });
    await expect(score()).rejects.toThrow(/not closed/);
    await svc.closeClientRequest(om, acct.id, a.id, { status: 'done', outcome: 'Added' });
    await score();
    await expect(score()).rejects.toThrow(/already scored/);
    const acc = (await svc['store'].get('clientAccounts', acct.id))!;
    expect(acc.ratings.at(-1)).toMatchObject({ score: 5, requestId: a.id });
    expect((await svc.clientShareReport('co-sasa', acct.id, link.id)).requests![0].rated).toBe(true);
  });
});
