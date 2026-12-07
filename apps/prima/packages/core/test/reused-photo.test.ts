// Reused photo check and one receipt file on two claims (Fauzan, 2 Dec 2026: "I want all is built"). Synthetic data only.
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, dHashHex, generateDataset, myt, photoHashDistance, similarPhotoPairs } from '../src';
import type { EvidencePhoto } from '../src';

const TODAY = '2026-11-28';
const NOW = myt(TODAY, '10:00');

describe('picture fingerprint', () => {
  it('gives the same hash for the same scene a little brighter, and a far one for another scene', () => {
    const scene = Array.from({ length: 72 }, (_, i) => (i * 37) % 255);
    const brighter = scene.map((v) => Math.min(255, v + 3));
    const other = Array.from({ length: 72 }, (_, i) => (i * 91 + 13) % 255);
    const a = dHashHex(scene)!;
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(photoHashDistance(a, dHashHex(brighter)!)).toBeLessThanOrEqual(2);
    expect(photoHashDistance(a, dHashHex(other)!)).toBeGreaterThan(10);
    expect(dHashHex([1, 2, 3])).toBeNull();
    expect(photoHashDistance(a, 'nope')).toBe(64);
  });

  it('pairs near photos on different records only, and leaves out flat pictures', () => {
    const p = (id: string, record: string, phash: string) => ({ id, record, phash, at: `2026-11-2${id.length}T01:00:00Z`, label: id });
    const pairs = similarPhotoPairs([
      p('a', 'case-1', '0f0f0f0f0f0f0f0f'),
      p('b', 'case-1', '0f0f0f0f0f0f0f0e'),
      p('cc', 'case-2', '0f0f0f0f0f0f0f0e'),
      p('d', 'case-3', '0000000000000000'),
      p('e', 'case-4', '0000000000000000'),
    ]);
    expect(pairs.map((x) => [x.a.id, x.b.id].sort().join('-')).sort()).toEqual(['a-cc', 'b-cc']);
  });
});

describe('ACT flag lists', () => {
  it('lists two camera photos that look the same and one receipt file on two claims', async () => {
    const ds = generateDataset({ today: TODAY, now: NOW });
    const store = new MemoryStore(ds);
    const svc = new PrimaService(store, () => NOW);
    const base = (await store.list('evidencePhotos', {}))[0] as EvidencePhoto | undefined;
    const photo = (id: string, caseId: string, phash: string, source: EvidencePhoto['source'] = 'in_app_camera') =>
      ({
        ...(base ?? {}),
        id,
        companyId: 'c1',
        siteId: 's1',
        caseId,
        visitId: null,
        takenBy: `Officer ${id}`,
        capturedAt: NOW,
        receivedAt: NOW,
        lat: 3,
        lng: 101,
        accuracyM: 5,
        distanceM: 10,
        place: 'on_site',
        time: 'ok',
        sha256: id.padEnd(64, '0'),
        bytes: 10,
        image: '',
        caption: '',
        source,
        phash,
      }) as EvidencePhoto;
    await store.insert('evidencePhotos', photo('ph-1', 'case-x1', '3c3c3c3c3c3c3c3c'));
    await store.insert('evidencePhotos', photo('ph-2', 'case-x2', '3c3c3c3c3c3c3c3d'));
    await store.insert('evidencePhotos', photo('ph-3', 'case-x3', '3c3c3c3c3c3c3c3c', 'test_picture'));
    const claims = (await store.list('staffClaims', {})).filter((c) => c.status !== 'rejected');
    const doc = {
      id: 'doc-same',
      companyId: claims[0].companyId,
      caseId: null,
      followUpId: null,
      name: 'receipt.jpg',
      sha256: 'f'.repeat(64),
      data: '',
    };
    await store.insert('evidenceDocs', doc as never);
    await store.insert('staffClaims', { ...claims[0], id: 'clm-a', date: TODAY, receiptIds: ['doc-same'] });
    await store.insert('staffClaims', { ...claims[0], id: 'clm-b', date: TODAY, personName: 'Someone Else', receiptIds: ['doc-same'] });
    const groups = await svc.integrity.anomalies();
    const similar = groups.find((g) => g.key === 'similar_photos')!;
    expect(similar.items.map((i) => i.id)).toEqual(['photo:ph-1:ph-2']);
    const twice = groups.find((g) => g.key === 'receipt_file_twice')!;
    expect(twice.items).toHaveLength(1);
    expect(twice.items[0].ref).toBe('clm-a, clm-b');
  });
});
