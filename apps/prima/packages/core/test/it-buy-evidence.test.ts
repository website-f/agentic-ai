import { describe, it, expect } from 'vitest';
import { generateDataset, MemoryStore, PrimaService } from '../src';
import { distinctOnlineComparisons, onlineComparisonKey } from '../src/it-buy-evidence';
const at = '2026-11-01T03:00:00Z';
const entry = (n: string) => ({
  source: `Source ${n}`,
  amount: 100,
  ref: `https://market.example/item/${n}`,
  at,
  by: 'Synthetic',
  proof: [{ sha256: n.repeat(64), name: 'proof.pdf', mime: 'application/pdf' as const, bytes: 10, data: '', by: 'Synthetic', at }],
});
const proof = (n: string) => ({
  kind: 'document' as const,
  name: `${n}.pdf`,
  data: `data:application/pdf;base64,${Buffer.from('%PDF-1.4 ' + n).toString('base64')}`,
});
const fresh = () => {
  const ds = generateDataset({ today: '2026-11-01', now: at });
  const svc = new PrimaService(new MemoryStore(ds), () => at);
  const p = ds.itPurchases.find((p) => p.status === 'quoting')!;
  p.online = [];
  return { ds, svc, p, ex: ds.users.find((u) => u.id === 'u-it-ex2')!, coo: ds.users.find((u) => u.id === 'u-coo')! };
};
describe('IT pilot online comparison evidence', () => {
  it('normalizes only tracking and fragment; rejects credentials and unsafe scheme without fetching', () => {
    expect(onlineComparisonKey('https://market.example/item?utm_source=x&item=3#price')).toBe('https://market.example/item?item=3');
    for (const u of ['javascript:alert(1)', 'http://market.example', 'https://user:secret@market.example', 'not a URL'])
      expect(onlineComparisonKey(u)).toBeNull();
  });
  it('two marketplace listings need distinct sources, URLs and evidence hashes', () => {
    const a = entry('a'),
      b = entry('b');
    expect(distinctOnlineComparisons([a, b])).toHaveLength(2);
    for (const other of [
      { ...b, source: ' SOURCE A ' },
      { ...b, ref: a.ref + '?utm_source=dup#price' },
      { ...b, proof: a.proof },
      { ...b, proof: a.proof.map((p) => ({ ...p, sha256: p.sha256.toUpperCase() })) },
    ])
      expect(distinctOnlineComparisons([a, other])).toHaveLength(1);
  });
  it('legacy missing link/proof/date cannot satisfy the new evidence count', () => {
    for (const row of [
      { ...entry('a'), ref: '' },
      { ...entry('a'), proof: [] },
      { ...entry('a'), at: 'unknown' },
    ])
      expect(distinctOnlineComparisons([row])).toHaveLength(0);
  });
  it('rejects repeat evidence under changed source/link, and malformed links without mutation', async () => {
    const f = fresh();
    await f.svc.itBuyStep(f.ex, f.p.id, 'online', { source: 'A', ref: 'https://a.example/item', amount: 100, proof: [proof('a')] });
    for (const body of [
      { source: 'B', ref: 'https://b.example/item', amount: 100, proof: [proof('a')] },
      { source: 'B', ref: 'https://a.example/item?utm_source=changed', amount: 100, proof: [proof('b')] },
      { source: 'B', ref: 'javascript:x', amount: 100, proof: [proof('b')] },
    ])
      await expect(f.svc.itBuyStep(f.ex, f.p.id, 'online', body)).rejects.toThrow();
    expect(f.ds.itPurchases.find((p) => p.id === f.p.id)!.online).toHaveLength(1);
  });
  it('existing deficient pending approvals cannot bypass the updated evidence rule', async () => {
    const f = fresh();
    f.p.status = 'coo';
    await expect(f.svc.itBuyStep(f.coo, f.p.id, 'decide', { decision: 'approve' })).rejects.toThrow(/three supplier quotations and one/);
    expect((await f.svc.itBuyStep(f.coo, f.p.id, 'decide', { decision: 'reject', note: 'Missing comparison evidence' })).status).toBe(
      'rejected',
    );
  });
});
