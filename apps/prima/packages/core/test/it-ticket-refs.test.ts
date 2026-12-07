import { describe, it, expect } from 'vitest';
import { MemoryStore, PrimaService, generateDataset } from '../src';
const now = '2026-11-01T08:00:00Z';
const fresh = () => {
  const ds = generateDataset({ today: '2026-11-01', now });
  const store = new MemoryStore(ds);
  return { ds, store, svc: new PrimaService(store, () => now) };
};
describe('one ticket reference allocator', () => {
  it('fails closed at numeric range exhaustion without inserting or repeating a reference', async () => {
    const { ds, svc } = fresh();
    ds.itTickets[0].ref = 'IT-999999999999999999';
    const before = ds.itTickets.length;
    await expect(
      svc.raiseItTicket(await svc.user('u-it-ex1'), { category: 'OTHER', priority: 'P3', title: 'Synthetic exhaustion', detail: '' }),
    ).rejects.toThrow(/exhausted/);
    expect(ds.itTickets).toHaveLength(before);
  });
  it('keeps same-clock simultaneous ordinary requests unique across store instances', async () => {
    const { ds, svc } = fresh(),
      other = new PrimaService(new MemoryStore(ds), () => now),
      u = await svc.user('u-it-ex1');
    const rows = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        (i % 2 ? svc : other).raiseItTicket(u, { category: 'OTHER', priority: 'P3', title: `Synthetic ${i}`, detail: '' }),
      ),
    );
    expect(new Set(rows.map((x) => x.id)).size).toBe(20);
    expect(new Set(rows.map((x) => x.ref)).size).toBe(20);
  });
  it('allocates beyond legacy maximum without renumbering duplicate historical refs', async () => {
    const { ds, svc } = fresh();
    ds.itTickets[0].ref = 'IT-90000';
    ds.itTickets[1].ref = 'IT-90000';
    const old = ds.itTickets.map((x) => ({ id: x.id, ref: x.ref }));
    const row = await svc.raiseItTicket(await svc.user('u-it-ex1'), {
      category: 'OTHER',
      priority: 'P3',
      title: 'Synthetic newer request',
      detail: '',
    });
    expect(row.ref).toBe('IT-90001');
    expect(ds.itTickets.slice(0, old.length).map((x) => ({ id: x.id, ref: x.ref }))).toEqual(old);
  });
  it('shares allocation between ordinary, website and CEO import writers at one clock', async () => {
    const { ds, svc } = fresh(),
      ceo = await svc.user('u-fauzan'),
      u = await svc.user('u-it-ex1'),
      reporter = await svc.user('u-ae-arsh');
    const text = 'Title,Requester,Channel,Urgency,About\nSynthetic imported unique,Test person,email,P3,Device';
    const input = { kind: 'tickets' as const, text, source: 'Synthetic fixture.csv' };
    const p = await svc.itImportPreview(ceo, input);
    expect(p.rows[0].errors).toEqual([]);
    const before = new Set(ds.itTickets.map((x) => x.id));
    await Promise.all([
      svc.raiseItTicket(u, { category: 'OTHER', priority: 'P3', title: 'Synthetic ordinary unique', detail: '' }),
      svc.websites.act(reporter, 'raiseIssue', { companyId: 'co-arsh', description: 'Synthetic website unique', severity: 'normal' }),
      svc.itImportApprove(ceo, { ...input, batchId: 'synthetic-mixed-001', previewToken: p.previewToken, skipRows: [] }),
    ]);
    const rows = ds.itTickets.filter((x) => !before.has(x.id));
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map((x) => x.ref)).size).toBe(3);
    expect(new Set(rows.map((x) => x.id)).size).toBe(3);
  });
});
