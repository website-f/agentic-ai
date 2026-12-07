import { describe, expect, it } from 'vitest';
import { AccessDenied, MemoryStore, PrimaService, generateDataset, gateConsentCovers, myt } from '../src';

// Synthetic data only. Prima Home opens a gate only with the company's signed consent (Fauzan, 4 Dec 2026).
const TODAY = '2026-12-05';
const NOW = myt(TODAY, '10:00');
const letter = (n: number) => ({
  kind: 'document' as const,
  name: `consent-${n}.pdf`,
  data: `data:application/pdf;base64,${Buffer.from(`synthetic signed letter ${n}`).toString('base64')}`,
});

async function setup() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  // The link has a company line only where IT tied a site to Prima Home (docs/prima-home/01).
  for (const c of ds.users.find((u) => u.id === 'u-cm-sasa')!.companyIds) {
    ds.grants.push({
      id: `gr-ph-goc-${c}`,
      userId: 'u-primahome-link',
      companyId: c,
      scope: 'monitor',
      basis: 'Synthetic test',
      validFrom: TODAY,
      validTo: '2027-12-31',
    } as (typeof ds.grants)[number]);
  }
  const svc = new PrimaService(new MemoryStore(ds), () => NOW);
  const cm = await svc.user('u-cm-sasa');
  const companyId = cm.companyIds[0];
  const sites = ds.sites.filter((s) => s.companyId === companyId);
  const exec = ds.users.find((u) => u.id === 'u-ae-sasa')!;
  const ceo = ds.users.find((u) => u.id === 'u-fauzan')!;
  const link = await svc.user('u-primahome-link');
  return { ds, svc, cm, companyId, sites, exec: await svc.user(exec.id), ceo: await svc.user(ceo.id), link };
}
const ask = (siteId: string, clientRef: string) => ({
  siteId,
  gate: 'Main barrier',
  visitRef: 'visit-0001',
  askedBy: 'resident',
  clientRef,
});

describe('Prima Home gate opening needs the company signed consent', () => {
  it('is off by default: every request is refused and logged', async () => {
    const { svc, ds, sites, link } = await setup();
    const r = await svc.primaHomeGateOpen(link, ask(sites[0].id, 'ph-req-00000001'));
    expect(r.allowed).toBe(false);
    expect(r.why).toMatch(/no confirmed written consent/);
    expect(ds.gateOpenRequests).toHaveLength(1);
    expect(ds.gateOpenRequests[0].decision).toBe('refused');
    // A resend gets the same answer and is kept once.
    expect((await svc.primaHomeGateOpen(link, ask(sites[0].id, 'ph-req-00000001'))).resent).toBe(true);
    expect(ds.gateOpenRequests).toHaveLength(1);
  });

  it('needs the scanned letter and a second person; only then the listed sites open', async () => {
    const { svc, ds, cm, companyId, sites, exec, link } = await setup();
    const base = {
      op: 'record' as const,
      siteIds: [sites[0].id],
      signedBy: 'Synthetic Director',
      signedRole: 'Director',
      signedOn: '2026-12-01',
    };
    await expect(svc.gateOpeningAct(exec, companyId, base)).rejects.toThrow(/scanned signed letter/);
    await expect(
      svc.gateOpeningAct(exec, companyId, { ...base, siteIds: ['site-of-another-company'], proof: [letter(1)] }),
    ).rejects.toThrow(/own sites/);
    await svc.gateOpeningAct(exec, companyId, { ...base, proof: [letter(1)] });
    const view = await svc.gateOpening(exec, companyId);
    expect(view.consent!.pending!.docs).toHaveLength(1);
    expect(view.canConfirm).toBe(false);
    // Still off while it waits.
    expect((await svc.primaHomeGateOpen(link, ask(sites[0].id, 'ph-req-00000002'))).allowed).toBe(false);
    // The person who recorded it cannot confirm it; the company manager can, with a comment.
    await expect(
      svc.gateOpeningAct(exec, companyId, { op: 'confirm', comment: 'Looks right', recordedAt: view.consent!.pending!.recordedAt }),
    ).rejects.toBeInstanceOf(AccessDenied);
    const cmView = await svc.gateOpening(cm, companyId);
    expect(cmView.canConfirm).toBe(true);
    await expect(
      svc.gateOpeningAct(cm, companyId, { op: 'confirm', comment: 'ok', recordedAt: cmView.consent!.pending!.recordedAt }),
    ).rejects.toThrow(/comment/);
    await svc.gateOpeningAct(cm, companyId, {
      op: 'confirm',
      comment: 'Checked against the signed letter',
      recordedAt: cmView.consent!.pending!.recordedAt,
    });
    const ok = await svc.primaHomeGateOpen(link, ask(sites[0].id, 'ph-req-00000003'));
    expect(ok.allowed).toBe(true);
    expect(ds.gateOpenRequests.find((x) => x.id === ok.ref)!.consentVersion).toBe(1);
    if (sites[1]) expect((await svc.primaHomeGateOpen(link, ask(sites[1].id, 'ph-req-00000004'))).why).toMatch(/not in the company/);
    expect(ds.audit.some((x) => x.action === 'site.gate_open_confirm')).toBe(true);
  });

  it('the company manager cannot confirm their own letter; the CEO can; withdrawing stops it at once', async () => {
    const { svc, companyId, sites, cm, ceo, link } = await setup();
    await svc.gateOpeningAct(cm, companyId, {
      op: 'record',
      siteIds: [sites[0].id],
      signedBy: 'Synthetic Director',
      signedRole: 'Director',
      signedOn: '2026-12-01',
      until: '2027-12-31',
      proof: [letter(2)],
    });
    const v = await svc.gateOpening(cm, companyId);
    await expect(
      svc.gateOpeningAct(cm, companyId, { op: 'confirm', comment: 'Confirming my own', recordedAt: v.consent!.pending!.recordedAt }),
    ).rejects.toThrow(/another person/);
    await svc.gateOpeningAct(ceo, companyId, {
      op: 'confirm',
      comment: 'Letter checked by the CEO',
      recordedAt: v.consent!.pending!.recordedAt,
    });
    expect((await svc.primaHomeGateOpen(link, ask(sites[0].id, 'ph-req-00000005'))).allowed).toBe(true);
    await svc.gateOpeningAct(cm, companyId, { op: 'withdraw', comment: 'Client asked to stop' });
    expect((await svc.primaHomeGateOpen(link, ask(sites[0].id, 'ph-req-00000006'))).allowed).toBe(false);
  });

  it('only the Prima Home link asks; another company and people outside the company do not see the log', async () => {
    const { svc, companyId, sites, cm } = await setup();
    await expect(svc.primaHomeGateOpen(cm, ask(sites[0].id, 'ph-req-00000007'))).rejects.toBeInstanceOf(AccessDenied);
    await expect(svc.gateOpening(await svc.user('u-cm-inas'), companyId)).rejects.toBeInstanceOf(AccessDenied);
    await expect(svc.gateOpening(await svc.user('u-primahome-link'), companyId)).rejects.toBeInstanceOf(AccessDenied);
  });

  it('a letter past its end date does not cover the site', () => {
    const consent = {
      id: 'goc-x',
      companyId: 'x',
      pending: null,
      history: [],
      active: {
        version: 1,
        siteIds: ['s1'],
        signedBy: 'A',
        signedRole: 'B',
        signedOn: '2026-01-01',
        until: '2026-06-30',
        docIds: ['d'],
        recordedBy: { userId: 'a', name: 'A' },
        confirmedBy: { userId: 'b', name: 'B' },
        confirmedAt: NOW,
        comment: 'fine ok',
      },
    };
    expect(gateConsentCovers(consent, 's1', '2026-06-30').ok).toBe(true);
    expect(gateConsentCovers(consent, 's1', '2026-07-01').ok).toBe(false);
  });
});
