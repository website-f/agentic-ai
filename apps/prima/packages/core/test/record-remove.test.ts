// Padam / Remove on every screen (Fauzan, 29 Nov 2026; decision card "Take out of lists, keep on record"). Synthetic data only.
import { describe, expect, it } from 'vitest';
import { MemoryStore, NOT_REMOVABLE, PrimaService, RECORD_KINDS, REMOVABLE_KINDS, SCREEN_TOOLS, generateDataset, myt } from '../src';

const TODAY = '2026-11-29';
const NOW = myt(TODAY, '10:30');
const setup = () => {
  const ds = generateDataset({ today: TODAY, now: NOW });
  cur = ds;
  const store = new MemoryStore(ds);
  return { ds, store, svc: new PrimaService(store, () => NOW) };
};
const user = async (_svc: PrimaService, id: string, ds = cur!) => ds.users.find((u) => u.id === id)!;
let cur: ReturnType<typeof generateDataset> | null = null;

describe('Padam / Remove: a record keyed in by mistake', () => {
  it('is taken out of lists with a reason, stays on record, and can be put back', async () => {
    const { svc, store, ds } = setup();
    const arms = await user(svc, 'u-pwvsb-arms');
    await svc.saveRecord(arms, 'armsSupplier', null, null, {
      name: 'Wrong Supplier (mock)',
      supplies: 'Servicing',
      contact: 'Desk (mock)',
    });
    const row = ds.armsSuppliers.find((s) => s.name === 'Wrong Supplier (mock)')!;
    expect(row).toBeTruthy();
    const panel = await svc.removal.panel(arms, 'arms');
    expect(panel.groups.find((g) => g.kind === 'armsSupplier')!.rows.some((r) => r.id === row.id)).toBe(true);

    await expect(svc.removal.remove(arms, 'armsSupplier', row.id, 'oops')).rejects.toThrow(/at least 10/);
    await svc.removal.remove(arms, 'armsSupplier', row.id, 'Keyed in twice by mistake');
    // Out of every list, still in the database and the audit trail.
    expect((await store.list('armsSuppliers', {})).some((s) => s.id === row.id)).toBe(false);
    expect((await store.get('armsSuppliers', row.id))?.name).toBe('Wrong Supplier (mock)');
    expect(ds.audit.some((a) => a.action === 'record.removed' && a.entityId === row.id && /Keyed in twice/.test(a.summary))).toBe(true);
    const after = await svc.removal.panel(arms, 'arms');
    const g = after.groups.find((x) => x.kind === 'armsSupplier')!;
    expect(g.rows.some((r) => r.id === row.id)).toBe(false);
    expect(g.removed.some((r) => r.id === row.id && r.reason === 'Keyed in twice by mistake')).toBe(true);
    await expect(svc.removal.remove(arms, 'armsSupplier', row.id, 'Keyed in twice by mistake')).rejects.toThrow(/already taken out/);

    await svc.removal.restore(arms, 'armsSupplier', row.id, 'It was right after all');
    expect((await store.list('armsSuppliers', {})).some((s) => s.id === row.id)).toBe(true);
    expect(ds.audit.some((a) => a.action === 'record.restored' && a.entityId === row.id)).toBe(true);
  });

  it('refuses a record something else uses, and anyone who does not keep it', async () => {
    const { svc, ds, store } = setup();
    const arms = await user(svc, 'u-pwvsb-arms');
    const vault = ds.vaults.find((v) => ds.firearms.some((f) => JSON.stringify(f).includes(JSON.stringify(v.id))))!;
    expect(vault).toBeTruthy();
    await expect(svc.removal.remove(arms, 'vault', vault.id, 'Keyed in by mistake here')).rejects.toThrow(/active record/);
    // A fresh vault keyed in by form that firearms already point to is refused too.
    const fresh = `vault-${Date.parse(NOW).toString(36)}-99`;
    await store.insert('vaults', { ...vault, id: fresh });
    await store.insert('firearms', { ...ds.firearms[0], id: 'fa-link-test', vaultId: fresh });
    await expect(svc.removal.remove(arms, 'vault', fresh, 'Keyed in by mistake here')).rejects.toThrow(
      /is used in .*firearms.*cannot be taken out/,
    );
    const supplier = ds.armsSuppliers[0];
    const it = await user(svc, 'u-it-lead');
    await expect(svc.removal.remove(it, 'armsSupplier', supplier.id, 'Keyed in by mistake here')).rejects.toThrow();
  });

  it('never takes out an active record: an insurance claim sent to the insurer, or anything older than 7 days', async () => {
    const { svc, ds, store } = setup();
    const cm = ds.users.find((u) => u.role === 'company_manager' && u.companyIds.length)!;
    const claim = ds.insuranceClaims.find((c) => cm.companyIds.includes(c.companyId)) ?? {
      ...ds.insuranceClaims[0],
      companyId: cm.companyIds[0],
    };
    const freshId = `insuranceClaim-${Date.parse(NOW).toString(36)}-7`;
    await store.insert('insuranceClaims', { ...claim, id: freshId, companyId: cm.companyIds[0], status: 'notified' } as never);
    await expect(svc.removal.remove(cm, 'insuranceClaim', freshId, 'Keyed in by mistake here')).rejects.toThrow(
      /moved past its first step/,
    );
    const oldId = `insuranceClaim-${(Date.parse(NOW) - 8 * 86_400_000).toString(36)}-8`;
    await store.insert('insuranceClaims', { ...claim, id: oldId, companyId: cm.companyIds[0], status: 'to_notify' } as never);
    await expect(svc.removal.remove(cm, 'insuranceClaim', oldId, 'Keyed in by mistake here')).rejects.toThrow(/more than 7 days ago/);
    const panel = await svc.removal.panel(cm, 'insurance');
    const g = panel.groups.find((x) => x.kind === 'insuranceClaim');
    expect(g?.rows.some((r) => r.id === freshId || r.id === oldId) ?? false).toBe(false);
  });

  it('never removes a company, a staff record or a tenancy', async () => {
    const { svc } = setup();
    const ceo = await user(svc, 'u-fauzan');
    for (const k of ['company', 'officeStaff', 'amTenancy'] as const) {
      expect(REMOVABLE_KINDS).not.toContain(k);
      await expect(svc.removal.remove(ceo, k, 'x', 'Keyed in by mistake here')).rejects.toThrow(NOT_REMOVABLE[k]!.slice(0, 20));
    }
    // Every removable kind sits on a screen's Remove panel.
    const placed = new Set(Object.values(SCREEN_TOOLS).flatMap((t) => t.records ?? []));
    for (const k of REMOVABLE_KINDS) expect(placed.has(k), `${k} (${RECORD_KINDS[k].label})`).toBe(true);
  });
});
