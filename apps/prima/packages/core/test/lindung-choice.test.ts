// LINDUNG 24 Jam opt-out record (Fauzan, 29 Nov 2026: "Yes put"). Synthetic data only.
import { describe, expect, it } from 'vitest';
import { AccessDenied, MemoryStore, PrimaService, generateDataset, myt } from '../src';

const TODAY = '2026-11-29';
const NOW = myt(TODAY, '09:00');
const form = () => ({
  kind: 'document' as const,
  name: 'Synthetic form.pdf',
  data: `data:application/pdf;base64,${Buffer.from('%PDF-1.4 synthetic').toString('base64')}`,
});

function fresh() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  let t = Date.parse(NOW);
  const svc = new PrimaService(new MemoryStore(ds), () => new Date((t += 1000)).toISOString());
  return { ds, svc };
}

describe('LINDUNG 24 Jam choice', () => {
  it('HR records an opt-out only with the signed form, and payroll status follows it', async () => {
    const { ds, svc } = fresh();
    const p = ds.people.find((x) => x.nationality === 'MY' && x.role === 'office' && x.status === 'active' && x.companyId === 'co-sasa')!;
    const hr = await svc.user('u-pwvsb-hr');
    expect((await svc.guardProfile(hr, p.id)).socso.canSetLindung).toBe(true);
    await expect(svc.setLindungChoice(hr, p.id, { optOut: true, signedOn: '2026-08-20' })).rejects.toThrow(/TIDAK MENYERTAI/);
    await expect(svc.setLindungChoice(hr, p.id, { optOut: true, signedOn: '2099-01-01', proof: [form()] })).rejects.toThrow(/future/);
    await svc.setLindungChoice(hr, p.id, { optOut: true, signedOn: '2026-08-20', proof: [form()] });
    let prof = await svc.guardProfile(hr, p.id);
    expect(prof.socso.lindung).toBe('opted_out');
    expect(prof.socso.lindungChoice).toMatchObject({ optOut: true, signedOn: '2026-08-20', hasForm: true });
    // Rejoining needs no form.
    await svc.setLindungChoice(hr, p.id, { optOut: false, signedOn: '2026-11-28', note: 'Worker asked to join' });
    prof = await svc.guardProfile(hr, p.id);
    expect(prof.socso.lindung).toBe('covered');
    expect(prof.socso.lindungChoice?.optOut).toBe(false);
  });

  it('refuses foreign workers and people without the HR pay grant', async () => {
    const { ds, svc } = fresh();
    const hr = await svc.user('u-pwvsb-hr');
    const np = ds.people.find((x) => x.nationality === 'NP' && x.status === 'active')!;
    const fwmOrHr = (await svc.guardProfile(await svc.user('u-fauzan'), np.id)).socso;
    expect(fwmOrHr.canSetLindung).toBe(false);
    await expect(
      svc.setLindungChoice(await svc.user('u-fauzan'), np.id, { optOut: true, signedOn: '2026-08-20', proof: [form()] }),
    ).rejects.toThrow();
    const my = ds.people.find((x) => x.nationality === 'MY' && x.role === 'office' && x.status === 'active' && x.companyId === 'co-sasa')!;
    await expect(
      svc.setLindungChoice(await svc.user('u-cm-arsh'), my.id, { optOut: true, signedOn: '2026-08-20', proof: [form()] }),
    ).rejects.toBeInstanceOf(AccessDenied);
    void hr;
  });
});
