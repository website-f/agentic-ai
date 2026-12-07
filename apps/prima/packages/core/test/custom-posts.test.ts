// Added posts (Fauzan, 7 Dec 2026, decision card "New post on an existing access"): the CoS, DCoS or CEO adds a post
// with its own name, company or unit, reports-to and duties on an existing post's access; never a new permission.
// Synthetic data only.
import { describe, expect, it } from 'vitest';
import { AccessDenied, MemoryStore, PrimaService, generateDataset, myt } from '../src';

const NOW = myt('2026-12-07', '10:00');
const setup = () => {
  const ds = generateDataset({ today: '2026-12-07', now: NOW });
  const store = new MemoryStore(ds);
  const svc = new PrimaService(store, () => NOW);
  return { ds, svc, store };
};

describe('added posts', () => {
  it('the DCoS adds an Assistant post in one company on the Admin executive access, puts a person in it, and the map shows it', async () => {
    const { ds, svc } = setup();
    const dcos = await svc.user('u-dcos');
    const r = await svc.posts.setCustom(dcos, {
      label: 'Assistant',
      basedOn: 'admin_exec',
      companyId: 'co-sasa',
      unit: 'Company office',
      reportsTo: 'company_manager',
      duties: 'Keys in the office records\nAnswers the phone',
      reason: 'Synthetic: the office needs an assistant',
    });
    expect(r.id).toMatch(/^cp-[a-f0-9]{12}$/);
    // Only a person on the base post in that company.
    await expect(svc.posts.holdCustom(dcos, { id: r.id, userId: 'u-ae-arsh', reason: 'Synthetic' })).rejects.toThrow(/must first hold/);
    await svc.posts.holdCustom(dcos, { id: r.id, userId: 'u-ae-sasa', reason: 'Synthetic: new assistant' });
    const before = JSON.stringify(ds.users.find((u) => u.id === 'u-ae-sasa'));
    const m = await svc.posts.map(dcos);
    const row = m.rows.find((x) => x.key === r.id)!;
    expect(row.label).toBe('Assistant');
    expect(row.custom?.basedOn).toBe('admin_exec');
    expect(row.holders.map((h) => h.id)).toEqual(['u-ae-sasa']);
    expect(row.duties).toEqual(['Keys in the office records', 'Answers the phone']);
    // Not listed again under the base post, and it sits right after the post it reports to's own subtree start.
    expect(m.rows.find((x) => x.key === 'admin_exec')!.holders.some((h) => h.id === 'u-ae-sasa')).toBe(false);
    expect(m.rows.find((x) => x.key === r.id)!.level).toBe(m.rows.find((x) => x.key === 'company_manager')!.level + 1);
    // No account field changed: the access is the base post's.
    expect(JSON.stringify(ds.users.find((u) => u.id === 'u-ae-sasa'))).toBe(before);
    expect(ds.audit.some((a) => a.action === 'org.post_custom_added')).toBe(true);
    expect(ds.audit.some((a) => a.action === 'org.post_custom_holder')).toBe(true);
  });

  it('a central Data entry post sits on Finance data entry with no company; names are unique; ending needs it empty', async () => {
    const { ds, svc } = setup();
    const cos = await svc.user('u-cos');
    const r = await svc.posts.setCustom(cos, {
      label: 'Data entry clerk',
      basedOn: 'finance_data_entry',
      unit: 'Finance',
      reportsTo: 'finance_leader',
      duties: ['Keys in bills'],
      reason: 'Synthetic',
    });
    expect(ds.postCustoms.find((c) => c.id === r.id)?.companyId).toBeNull();
    await expect(
      svc.posts.setCustom(cos, {
        label: 'data entry clerk',
        basedOn: 'finance_data_entry',
        unit: 'Finance',
        reportsTo: 'finance_leader',
        duties: ['x'],
        reason: 'Synthetic',
      }),
    ).rejects.toThrow(/already there/);
    await expect(
      svc.posts.setCustom(cos, {
        label: 'IT Lead',
        basedOn: 'it_executive',
        unit: 'IT',
        reportsTo: 'it_manager',
        duties: ['x'],
        reason: 'Synthetic',
      }),
    ).rejects.toThrow(/already there/);
    // A company office post needs its company.
    await expect(
      svc.posts.setCustom(cos, {
        label: 'Clerk',
        basedOn: 'admin_exec',
        unit: 'Company office',
        reportsTo: 'company_manager',
        duties: ['x'],
        reason: 'Synthetic',
      }),
    ).rejects.toThrow(/one licensed company/);
    const de = ds.users.find((u) => u.financeRole === 'data_entry' && !u.integration)!;
    await svc.posts.holdCustom(cos, { id: r.id, userId: de.id, reason: 'Synthetic' });
    await expect(svc.posts.endCustom(cos, { id: r.id, reason: 'Synthetic' })).rejects.toThrow(/people out/);
    await svc.posts.holdCustom(cos, { id: r.id, userId: de.id, hold: false, reason: 'Synthetic' });
    await svc.posts.endCustom(cos, { id: r.id, reason: 'Synthetic: not needed' });
    expect((await svc.posts.map(cos)).rows.some((x) => x.key === r.id)).toBe(false);
  });

  it('only the CoS, DCoS or CEO adds posts; nobody puts themselves in one', async () => {
    const { svc } = setup();
    const add = {
      label: 'Assistant',
      basedOn: 'admin_exec',
      companyId: 'co-sasa',
      unit: 'Company office',
      reportsTo: 'company_manager',
      duties: ['x'],
      reason: 'Synthetic',
    };
    for (const id of ['u-gm-sasa', 'u-pwvsb-hr', 'u-ae-sasa'])
      await expect(svc.posts.setCustom(await svc.user(id), add), id).rejects.toBeInstanceOf(AccessDenied);
    const ceo = await svc.user('u-fauzan');
    const r = await svc.posts.setCustom(ceo, add);
    expect((await svc.posts.map(await svc.user('u-gm-sasa'))).customs.canSet).toBe(false);
    const cos = await svc.user('u-cos');
    await expect(svc.posts.holdCustom(cos, { id: r.id, userId: 'u-cos', reason: 'Synthetic' })).rejects.toThrow();
  });
});
