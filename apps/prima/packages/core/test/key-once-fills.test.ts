// Item 12 (Fauzan, 3 Dec 2026, "12.yes"): six small key-once fills. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, invoiceSuggestion, myt, type Contract } from '../src';

const TODAY = '2026-10-26';
const NOW = myt(TODAY, '09:00');

function fresh() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  let t = Date.parse(NOW);
  const svc = new PrimaService(new MemoryStore(ds), () => new Date((t += 1000)).toISOString());
  return { ds, svc };
}

describe('key-once fills (item 12)', () => {
  it('fills the invoice amount from what Finance invoiced in SQL Account before the contract amount', () => {
    const c = {
      id: 'ct-1',
      companyId: 'c1',
      clientAccountId: 'ca-1',
      ref: 'CT-001',
      state: 'active',
      startOn: '2026-01-01',
      endOn: '2027-12-31',
      versions: [{ version: 1, effectiveFrom: '2026-01-01', billingMethod: 'FIXED', posts: [], fixedFee: 12000 }],
    } as unknown as Contract;
    const a = { id: 'ca-1', companyId: 'c1', invoices: [] };
    const billing = [
      {
        id: 'b1',
        contractId: 'ct-1',
        contractRef: 'CT-001',
        client: 'x',
        period: '2026-11',
        expected: 12000,
        invoice: { no: 'IV-0099', date: '2026-12-01', amount: 12345.6, note: '', by: 'f', byId: 'u', at: 'x' },
        none: null,
        history: [],
      },
    ];
    expect(invoiceSuggestion(a as never, [c], '2026-11', billing as never)).toMatchObject({
      amount: 12345.6,
      from: 'finance',
      invoiceNos: ['IV-0099'],
    });
    // Not yet invoiced by Finance: the contract's amount as before.
    expect(invoiceSuggestion(a as never, [c], '2026-11', [])).toMatchObject({ amount: 12000, from: 'contract' });
  });

  it('gives the claim km Prima knows and refuses a feed account', async () => {
    const { svc } = fresh();
    const me = await svc.user('u-it-ex3');
    const r = await svc.claimKmSuggestion(me, { date: TODAY, vehicle: 'CAR' });
    expect(r).toHaveProperty('km');
    expect(await svc.claimKmSuggestion(me, { date: '2099-01-01', vehicle: 'CAR' })).toEqual({ km: null, from: null });
  });

  it('lists the person’s public holidays for the overtime kind of day, and the MC panel names', async () => {
    const { svc } = fresh();
    const me = await svc.user('u-it-ex3');
    const ot = await svc.myOtClaims(me);
    expect(Array.isArray(ot.holidays)).toBe(true);
    for (const d of ot.holidays) expect(d <= TODAY).toBe(true);
    const names = await svc.mcPanelNames(me);
    expect(Array.isArray(names.names)).toBe(true);
  });

  it('starts a SOCSO claim from the office safety accident report, once', async () => {
    const { svc } = fresh();
    const hr = await svc.user('u-pwvsb-hr');
    const coord = await svc.user('u-it-ex3');
    const companyId = (await svc.officeOsh(hr)).staff.find((s) => s.personId === coord.personId)!.companyId;
    await svc.appointOshCoordinator(hr, { companyId, personId: coord.personId!, appointedOn: TODAY, trainingRef: null, note: '' });
    const other = (await svc.officeOsh(hr)).staff.find((s) => s.companyId === companyId && s.personId !== coord.personId)!;
    const i = await svc.reportOshIncident(coord, {
      companyId,
      incident: 'accident',
      occurredOn: TODAY,
      personId: other.personId,
      serious: false,
      description: 'Synthetic slip on a wet floor at the pantry',
    });
    const profile = await svc.guardProfile(hr, other.personId);
    expect(profile.socso.oshAccidents.map((o) => o.id)).toContain(i.id);
    const input = {
      type: 'WORK_ACCIDENT' as never,
      incidentAt: `${TODAY}T08:00:00+08:00`,
      toldAt: `${TODAY}T09:00:00+08:00`,
      place: 'Office',
      description: 'Synthetic slip on a wet floor at the pantry',
    };
    await expect(svc.startSocsoClaim(hr, coord.personId!, { ...input, oshIncidentId: i.id })).rejects.toThrow(/not this person/);
    const c = await svc.startSocsoClaim(hr, other.personId, { ...input, oshIncidentId: i.id });
    expect(c.oshIncidentId).toBe(i.id);
    await expect(svc.startSocsoClaim(hr, other.personId, { ...input, oshIncidentId: i.id })).rejects.toThrow(/already started/);
    expect((await svc.guardProfile(hr, other.personId)).socso.oshAccidents).toEqual([]);
    const detail = await svc.socsoClaimDetail(hr, c.id);
    expect(Array.isArray(detail.prefill.sickLeave)).toBe(true);
  });
});
