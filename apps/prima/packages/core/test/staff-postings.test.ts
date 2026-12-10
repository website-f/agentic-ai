// Staff postings (Fauzan, 9 Dec 2026: "Yes. But let the hr admin do also. Some office staff have shifts and majority is
// office hours"). HR posts an office staff member to a place for dates; the receiving head accepts, then HR approves.
// Synthetic data only.
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, currentPosting, generateDataset, myt } from '../src';

const NOW = myt('2026-12-09', '10:00');
const setup = () => {
  const ds = generateDataset({ today: '2026-12-09', now: NOW });
  const store = new MemoryStore(ds);
  const svc = new PrimaService(store, () => NOW);
  const site = ds.sites.find((s) => s.companyId === 'co-sasa')!;
  return { ds, svc, store, site };
};

describe('staff postings', () => {
  it('HR posts an IT executive to a Sasa site on a shift; the Sasa head accepts, the HR Director approves', async () => {
    const { ds, svc, site } = setup();
    const hr = await svc.user('u-pwvsb-hr');
    const board = await svc.staffPostings.board(hr);
    expect(board.canPrepare).toBe(true);
    const place = board.places.find((p) => p.kind === 'site' && p.id === site.id)!;
    expect(place.hasHead).toBe(true);
    const p = await svc.staffPostings.propose(hr, {
      userId: 'u-it-ex2',
      placeKind: 'site',
      placeId: site.id,
      from: '2026-12-10',
      until: '2026-12-31',
      hours: 'shift',
      shiftStart: '20:00',
      shiftEnd: '08:00',
      reason: 'Synthetic: site system set-up',
    });
    expect(p.status).toBe('waiting_head');
    expect(p.headIds).toContain('u-cm-sasa');
    expect(p.hours).toEqual({ kind: 'shift', start: '20:00', end: '08:00' });
    // HR cannot jump the head; the person posted cannot decide.
    await expect(svc.staffPostings.decide(await svc.user('u-cos'), { id: p.id, approve: true, note: 'Synthetic' })).rejects.toThrow(
      /receiving head/,
    );
    await expect(svc.staffPostings.decide(await svc.user('u-it-ex2'), { id: p.id, approve: true, note: 'Synthetic' })).rejects.toThrow();
    const home = await svc.staffPostings.homeItems(await svc.user('u-cm-sasa'));
    expect(home[0].title).toMatch(/1 staff posting/);
    const a = await svc.staffPostings.decide(await svc.user('u-cm-sasa'), { id: p.id, approve: true, note: 'Synthetic: welcome' });
    expect(a!.status).toBe('waiting_hr');
    // The one who prepared it does not approve it.
    await expect(svc.staffPostings.decide(hr, { id: p.id, approve: true, note: 'Synthetic' })).rejects.toThrow(/never their own/);
    const b = await svc.staffPostings.decide(await svc.user('u-cos'), { id: p.id, approve: true, note: 'Synthetic: approved' });
    expect(b!.status).toBe('approved');
    expect(currentPosting(ds.staffPostings, 'u-it-ex2', '2026-12-09')).toBeNull();
    expect(currentPosting(ds.staffPostings, 'u-it-ex2', '2026-12-10')?.id).toBe(p.id);
    expect(ds.audit.filter((x) => x.action.startsWith('hr.posting_')).length).toBe(3);
  });

  it('refuses overlaps, past starts, own postings and non-HR; a refused posting is closed; an approved one is ended early', async () => {
    const { ds, svc, site } = setup();
    const hr = await svc.user('u-pwvsb-hr');
    const base = { userId: 'u-it-ex3', placeKind: 'department', placeId: 'finance', from: '2026-12-09', reason: 'Synthetic: help Finance' };
    await expect(svc.staffPostings.propose(await svc.user('u-it-mgr'), base)).rejects.toThrow(/HR prepares/);
    await expect(svc.staffPostings.propose(hr, { ...base, from: '2026-12-01' })).rejects.toThrow(/today or later/);
    await expect(svc.staffPostings.propose(hr, { ...base, userId: 'u-pwvsb-hr' })).rejects.toThrow(/Another person/);
    await expect(svc.staffPostings.propose(hr, { ...base, placeId: 'nowhere' })).rejects.toThrow(/from the list/);
    const p = await svc.staffPostings.propose(hr, base);
    await expect(svc.staffPostings.propose(hr, { ...base, placeKind: 'site', placeId: site.id, from: '2026-12-20' })).rejects.toThrow(
      /already has a posting/,
    );
    // Finance's head (the FD named in the org chart) may be missing in the made-up data: then HR approves alone.
    const cos = await svc.user('u-cos');
    if (p.status === 'waiting_head') {
      const head = await svc.user(p.headIds.find((h) => h !== 'u-cos')!);
      await svc.staffPostings.decide(head, { id: p.id, approve: true, note: 'Synthetic' });
    }
    await svc.staffPostings.decide(cos, { id: p.id, approve: true, note: 'Synthetic' });
    expect(currentPosting(ds.staffPostings, 'u-it-ex3', '2026-12-09')?.id).toBe(p.id);
    const mine = await svc.staffPostings.homeItems(await svc.user('u-it-ex3'));
    expect(mine.some((h) => /You are posted to Finance/.test(h.title))).toBe(true);
    const e = await svc.staffPostings.close(hr, 'end', { id: p.id, on: '2026-12-15', reason: 'Synthetic: work done' });
    expect(e!.status).toBe('ended');
    expect(currentPosting(ds.staffPostings, 'u-it-ex3', '2026-12-15')?.id).toBe(p.id);
    expect(currentPosting(ds.staffPostings, 'u-it-ex3', '2026-12-16')).toBeNull();
    await expect(svc.staffPostings.close(hr, 'end', { id: p.id, reason: 'Again' })).rejects.toThrow();
    // A refusal closes it.
    const q = await svc.staffPostings.propose(hr, { ...base, userId: 'u-it-ex4', placeKind: 'site', placeId: site.id });
    const r = await svc.staffPostings.decide(await svc.user('u-cm-sasa'), { id: q.id, approve: false, note: 'Synthetic: no desk' });
    expect(r!.status).toBe('refused');
  });

  it('shows each person only their own postings and those they head', async () => {
    const { svc, site } = setup();
    const hr = await svc.user('u-pwvsb-hr');
    await svc.staffPostings.propose(hr, {
      userId: 'u-it-ex2',
      placeKind: 'site',
      placeId: site.id,
      from: '2026-12-10',
      reason: 'Synthetic',
    });
    expect((await svc.staffPostings.board(await svc.user('u-it-ex2'))).postings.length).toBe(1);
    expect((await svc.staffPostings.board(await svc.user('u-cm-sasa'))).postings.length).toBe(1);
    expect((await svc.staffPostings.board(await svc.user('u-it-ex3'))).postings.length).toBe(0);
    expect((await svc.staffPostings.board(await svc.user('u-it-ex3'))).canPrepare).toBe(false);
  });
});
