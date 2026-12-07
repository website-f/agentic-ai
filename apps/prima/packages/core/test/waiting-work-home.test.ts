import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, myt } from '../src';
import { preparePayout } from './payout-helper';

// Second workflow recheck (3 Dec 2026): work that waited with nobody told now reaches the person on Home or the bell.
// Synthetic data only.
function fresh(day: string, time = '09:00') {
  const ds = generateDataset({ today: day, now: myt(day, time), daysBack: 40 });
  let clock = myt(day, time);
  const svc = new PrimaService(new MemoryStore(ds), () => clock);
  return { ds, svc, setNow: (t: string) => (clock = t) };
}
const tags = async (svc: PrimaService, id: string) => (await svc.alertItems(await svc.user(id))).map((i) => `${i.tag}: ${i.title}`);

describe('wage advances reach the OM, the approver and Finance', () => {
  it('reminds the OM before the 20th, then the OD or OGM to approve, then Finance to pay on the 20th', async () => {
    const { svc, setNow } = fresh('2026-11-16');
    const om = await svc.user('u-om-klang');
    expect((await tags(svc, om.id)).some((t) => /Wage advance: Set this month's wage advances before the 20th/.test(t))).toBe(true);
    const board = await svc.guardAdvances(om, {});
    await svc.setGuardAdvances(om, { companyId: board.companyId, basis: 'company', amount: 200, reason: 'All guards (synthetic)' });
    const a = (await svc.guardAdvances(om, { companyId: board.companyId })).advances.find((x) => x.status === 'pending')!;
    const approver = a.approverTier === 'ogm' ? 'u-ogm' : 'u-opsdir';
    const line = (await svc.alertItems(await svc.user(approver))).find((i) => i.tag === 'Wage advance')!;
    expect(line.title).toMatch(/to approve before the 20th/);
    expect(line.go.view).toBe('advances');
    // The approver's own work is never theirs to approve, and the OM sees no approve line.
    expect((await tags(svc, om.id)).some((t) => /to approve/.test(t))).toBe(false);
    const pending = (await svc.guardAdvances(await svc.user(approver), { companyId: board.companyId })).advances
      .filter((x) => x.can.approve)
      .map((x) => x.id);
    await svc.approveGuardAdvances(await svc.user(approver), pending, 'Approved for the 20th (synthetic)');
    // Before the 20th Finance has nothing to pay yet; on the 20th it does.
    expect((await tags(svc, 'u-fd')).some((t) => /approved wage advance/.test(t))).toBe(false);
    setNow(myt('2026-11-20', '09:00'));
    await preparePayout(svc, 'guard_advance', a.id);
    expect((await tags(svc, 'u-fd')).some((t) => /Wage advance: Pay \d+ approved wage advance/.test(t))).toBe(true);
  });
});

describe('site runbooks reach the company manager and the OM', () => {
  it('tells the company manager one waits, and the OM when it is sent back', async () => {
    const { svc, ds } = fresh('2026-11-04', '10:30');
    const dev = await svc.user('u-dev-sasa-001');
    const site = ds.sites.find((s) => s.id === dev.siteIds[0])!;
    const om = await svc.user('u-om-klang');
    const cm = await svc.user('u-cm-sasa');
    const entries = [{ event: 'INTRUSION', steps: ['Send the site device to check the zone with a photo'], maxLevel: 'alert' }];
    const sent = (await svc.siteRunbookAct(om, site.id, { op: 'send', entries })) as { draft: { writtenAt: string } };
    const wait = (await svc.home(cm)).todo.find((i) => i.tag === 'CMS runbook')!;
    expect(wait.title).toContain('approve or send back');
    expect(wait.go).toMatchObject({ view: 'sites', siteId: site.id, anchor: 'cms-runbook' });
    // The writer is not asked to approve their own writing.
    expect((await svc.alertItems(om)).some((i) => i.tag === 'CMS runbook')).toBe(false);
    await svc.siteRunbookAct(cm, site.id, { op: 'return', comment: 'Add the fire steps (synthetic)', writtenAt: sent.draft.writtenAt });
    const back = (await svc.alertItems(om)).find((i) => i.tag === 'CMS runbook')!;
    expect(back.title).toContain('sent back');
    expect(back.detail).toContain('Add the fire steps');
    expect((await svc.home(cm)).todo.some((i) => i.tag === 'CMS runbook')).toBe(false);
  });
});

describe('shared patrol officer pay reaches Finance', () => {
  it("in the first 10 days, tells Finance what last month's shares are to bill", async () => {
    const { svc, setNow } = fresh('2026-12-05');
    const fd = await svc.user('u-fd');
    const r = await svc.sharedOfficerPay(fd, {});
    expect(r.period).toBe('2026-11');
    const owed = r.officers.some((o) => o.shares.some((x) => x.owesHome && (x.amount ?? 0) > 0));
    const line = (await svc.alertItems(fd)).find((i) => i.tag === 'Shared officers');
    expect(!!line).toBe(owed);
    if (line) expect(line.go).toMatchObject({ view: 'guardpay', anchor: 'shared-officers' });
    setNow(myt('2026-12-15', '09:00'));
    expect((await svc.alertItems(fd)).some((i) => i.tag === 'Shared officers')).toBe(false);
  });
});
