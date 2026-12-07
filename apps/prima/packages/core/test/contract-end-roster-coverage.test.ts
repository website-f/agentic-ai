// Review fix (Fauzan, 29 Nov 2026): when a contract ends, each published shift after its last day is checked against
// the other contracts for that date. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, myt } from '../src';
import type { Contract } from '../src';

const TODAY = '2026-11-30';

async function setup(replacement: ((c: Contract) => Partial<Contract>) | null) {
  const ds = generateDataset({ today: TODAY, now: myt(TODAY, '10:00') });
  const store = new MemoryStore(ds);
  let tick = Date.parse(myt(TODAY, '10:00'));
  const svc = new PrimaService(store, () => new Date((tick += 1000)).toISOString());
  const c = ds.contracts.find(
    (x) =>
      x.state === 'active' &&
      x.endOn > '2027-01-31' &&
      x.siteIds.length > 0 &&
      !ds.contracts.some((y) => y.id !== x.id && y.siteIds.some((s) => x.siteIds.includes(s))),
  )!;
  expect(c).toBeTruthy();
  const siteId = c.siteIds[0];
  if (replacement)
    await store.insert('contracts', {
      ...structuredClone(c),
      id: `${c.id}-replacement`,
      ref: `${c.ref}-R`,
      state: 'awarded',
      startOn: '2026-12-15',
      endOn: '2027-12-14',
      endedOn: null,
      rosterCleared: null,
      source: null,
      siteIds: [siteId],
      ...replacement(c),
    } as Contract);
  const tmpl = ds.shifts.find((s) => s.siteId === siteId) ?? ds.shifts[0];
  const dates = ['2026-11-30', '2026-12-01', '2026-12-14', '2026-12-15', '2026-12-20'];
  for (const date of dates)
    await store.insert('shifts', {
      ...tmpl,
      id: `sh-cov-${date}`,
      siteId,
      companyId: c.companyId,
      date,
      start: myt(date, '08:00'),
      end: myt(date, '20:00'),
      status: 'published',
    });
  const cm = ds.users.find((u) => u.role === 'company_manager' && u.companyIds.includes(c.companyId))!;
  await svc.contractStep(cm, c.id, 'terminate', 'Client ended the service (synthetic)');
  const status = async (date: string) => (await store.get('shifts', `sh-cov-${date}`))!.status;
  return { store, c, status };
}

describe('contract end: roster coverage is checked for each shift date', () => {
  it('a 30 Nov end with a replacement from 15 Dec takes 1-14 Dec off and keeps 15 Dec onwards', async () => {
    const { store, c, status } = await setup(() => ({}));
    expect(await status('2026-11-30')).toBe('published');
    expect(await status('2026-12-01')).toBe('draft');
    expect(await status('2026-12-14')).toBe('draft');
    expect(await status('2026-12-15')).toBe('published');
    expect(await status('2026-12-20')).toBe('published');
    const ended = (await store.get('contracts', c.id))!;
    expect(ended.rosterCleared).toMatchObject({ after: '2026-11-30', kept: 2, dates: { from: '2026-12-01' } });
    expect(ended.rosterCleared!.count).toBeGreaterThanOrEqual(2);
    expect(ended.rosterCleared!.dates!.to < '2026-12-15').toBe(true);
    const a = (await store.list('audit', {})).find((x) => x.action === 'roster.contract_end' && x.entityId === c.id)!;
    expect(a.summary).toMatch(/covered by another contract kept/);
  });

  it('an unconfirmed replacement (price below the quote, no COO confirmation) covers nothing', async () => {
    const { status } = await setup(() => ({
      source: {
        kind: 'quotation',
        id: 'q-synthetic',
        ref: 'Q-SYN-1',
        quoted: 10000,
        contracted: 9000,
        belowQuote: true,
        reason: 'Synthetic',
        coo: null,
      } as Contract['source'],
    }));
    for (const d of ['2026-12-01', '2026-12-14', '2026-12-15', '2026-12-20']) expect(await status(d)).toBe('draft');
  });

  it('a confirmed below-quote replacement does cover its dates', async () => {
    const { status } = await setup(() => ({
      source: {
        kind: 'quotation',
        id: 'q-synthetic',
        ref: 'Q-SYN-1',
        quoted: 10000,
        contracted: 9000,
        belowQuote: true,
        reason: 'Synthetic',
        coo: { by: 'COO', byId: 'u-coo', at: myt(TODAY, '09:00'), note: 'Confirmed' },
      } as Contract['source'],
    }));
    expect(await status('2026-12-14')).toBe('draft');
    expect(await status('2026-12-15')).toBe('published');
  });

  it('a terminated contract, or one at another site, covers nothing', async () => {
    const t = await setup(() => ({ state: 'terminated', endedOn: '2026-12-31' }));
    expect(await t.status('2026-12-20')).toBe('draft');
    const o = await setup(() => ({ siteIds: ['site-not-this-one'] }));
    expect(await o.status('2026-12-20')).toBe('draft');
  });

  it('a replacement that ends before a shift date does not cover it', async () => {
    const { status } = await setup(() => ({ startOn: '2026-12-01', endOn: '2026-12-15' }));
    expect(await status('2026-12-01')).toBe('published');
    expect(await status('2026-12-15')).toBe('published');
    expect(await status('2026-12-20')).toBe('draft');
  });

  it('with no other contract every later published shift comes off', async () => {
    const { status } = await setup(null);
    for (const d of ['2026-12-01', '2026-12-14', '2026-12-15', '2026-12-20']) expect(await status(d)).toBe('draft');
    expect(await status('2026-11-30')).toBe('published');
  });
});
