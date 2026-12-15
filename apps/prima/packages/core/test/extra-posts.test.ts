// One person, more than one post, linked in Accounts and access (Fauzan, 12 Dec 2026: "Yes add. Make need ceo approval
// as a button that can turn on and off by ceo. For now, to make sure staff entered all, make no need approval from ceo").
// Synthetic data only.
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, myt } from '../src';
import type { User } from '../src';

const NOW = myt('2026-12-12', '10:00');
const OID = '11111111-2222-3333-4444-555555555555';
const setup = async () => {
  const ds = generateDataset({ today: '2026-12-12', now: NOW });
  const store = new MemoryStore(ds);
  const svc = new PrimaService(store, () => NOW);
  await store.update('users', 'u-audit', { entraOid: OID } as Partial<User>);
  return { svc, store };
};

describe('Extra post for the same person', () => {
  it('starts with no CEO approval: IT links at once, with a reason, and the account takes the same Microsoft sign-in', async () => {
    const { svc, store } = await setup();
    const it = await svc.user('u-it-mgr');
    const b = await svc.extraPosts.board(it);
    expect(b).toMatchObject({ installed: true, ceoApproves: false, canAsk: true, canDecide: false, canSwitch: false });
    expect(b.people.map((p) => p.id)).toContain('u-audit');
    await expect(svc.extraPosts.ask(it, { userId: 'u-it-ex2', sameAsId: 'u-audit', reason: '' })).rejects.toThrow(/reason/);
    const r = await svc.extraPosts.ask(it, { userId: 'u-it-ex2', sameAsId: 'u-audit', reason: 'Synthetic: two jobs for now' });
    expect(r).toMatchObject({ status: 'linked' });
    expect(r).not.toHaveProperty('oid');
    expect((await store.get('users', 'u-it-ex2'))!.entraOid).toBe(OID);
    // A linked account is no longer offered, and a third and fourth post are checked against the cap of 3.
    await svc.extraPosts.ask(it, { userId: 'u-it-ex3', sameAsId: 'u-audit', reason: 'Synthetic: third' });
    const fourth = (await store.list('users')).find((u) => !u.entraOid && u.role === 'pwvsb_officer' && u.id !== 'u-fauzan')!;
    await expect(svc.extraPosts.ask(it, { userId: fourth.id, sameAsId: 'u-audit', reason: 'Synthetic: fourth' })).rejects.toThrow(
      /3 posts/,
    );
    expect((await store.list('audit')).some((a) => a.action === 'account.extra_post')).toBe(true);
  });

  it('only the CEO turns approval on; then a link waits, the CEO decides with a comment, never on their own request', async () => {
    const { svc, store } = await setup();
    const it = await svc.user('u-it-mgr');
    const ceo = await svc.user('u-fauzan');
    await expect(svc.extraPosts.setRule(it, { ceoApproves: true, reason: 'Synthetic' })).rejects.toThrow();
    await svc.extraPosts.setRule(ceo, { ceoApproves: true, reason: 'Synthetic: everyone entered' });
    const w = await svc.extraPosts.ask(it, { userId: 'u-it-ex2', sameAsId: 'u-audit', reason: 'Synthetic: wait' });
    expect(w).toMatchObject({ status: 'waiting' });
    expect((await store.get('users', 'u-it-ex2'))!.entraOid).toBeFalsy();
    await expect(svc.extraPosts.decide(it, { id: w.id, approve: true, comment: 'Synthetic' })).rejects.toThrow();
    await expect(svc.extraPosts.decide(ceo, { id: w.id, approve: true, comment: '' })).rejects.toThrow(/reason/);
    const d = await svc.extraPosts.decide(ceo, { id: w.id, approve: true, comment: 'Synthetic: fine' });
    expect(d).toMatchObject({ status: 'linked', decidedBy: 'Fauzan' });
    expect((await store.get('users', 'u-it-ex2'))!.entraOid).toBe(OID);
    // The CEO's own link goes in at once even while the switch is on.
    const own = await svc.extraPosts.ask(ceo, { userId: 'u-it-ex3', sameAsId: 'u-audit', reason: 'Synthetic: CEO links' });
    expect(own).toMatchObject({ status: 'linked' });
  });

  it('refuses a guard, an account already on Microsoft, and a person with no Microsoft account; staff outside IT/HR cannot see it', async () => {
    const { svc, store } = await setup();
    const it = await svc.user('u-it-mgr');
    const guard = (await store.list('users')).find((u) => u.role === 'guard')!;
    await expect(svc.extraPosts.ask(it, { userId: guard.id, sameAsId: 'u-audit', reason: 'Synthetic' })).rejects.toThrow(/open staff/);
    await expect(svc.extraPosts.ask(it, { userId: 'u-audit', sameAsId: 'u-audit', reason: 'Synthetic' })).rejects.toThrow(/two different/);
    await expect(svc.extraPosts.ask(it, { userId: 'u-it-ex2', sameAsId: 'u-it-ex3', reason: 'Synthetic' })).rejects.toThrow(/no Microsoft/);
    const guardUser = await svc.user(guard.id);
    await expect(svc.extraPosts.board(guardUser)).rejects.toThrow();
  });

  it('IT or HR unlinks a wrong link with a reason; the account loses the sign-in; never on their own accounts', async () => {
    const { svc, store } = await setup();
    const it = await svc.user('u-it-mgr');
    const r = await svc.extraPosts.ask(it, { userId: 'u-it-ex2', sameAsId: 'u-audit', reason: 'Synthetic: wrong person' });
    expect((await svc.extraPosts.board(it)).canUnlink).toBe(true);
    await expect(svc.extraPosts.act(it, 'unlink', { id: r.id, reason: '' })).rejects.toThrow(/reason/);
    // Staff outside IT and HR cannot; nor can the person on either side of the link.
    await expect(svc.extraPosts.act(await svc.user('u-fin-t1-de1'), 'unlink', { id: r.id, reason: 'Synthetic' })).rejects.toThrow();
    await expect(svc.extraPosts.act(await svc.user('u-it-ex2'), 'unlink', { id: r.id, reason: 'Synthetic' })).rejects.toThrow();
    const u = await svc.extraPosts.act(it, 'unlink', { id: r.id, reason: 'Synthetic: linked to the wrong person' });
    expect(u).toMatchObject({ status: 'unlinked', unlinkedBy: expect.any(String), unlinkReason: 'Synthetic: linked to the wrong person' });
    expect(u).not.toHaveProperty('oid');
    expect((await store.get('users', 'u-it-ex2'))!.entraOid).toBeFalsy();
    expect((await store.get('users', 'u-audit'))!.entraOid).toBe(OID);
    // Once unlinked it cannot be unlinked again, and the account can be linked again to the right person.
    await expect(svc.extraPosts.act(it, 'unlink', { id: r.id, reason: 'Synthetic again' })).rejects.toThrow(/not linked/);
    expect((await svc.extraPosts.board(it)).accounts.map((a) => a.id)).toContain('u-it-ex2');
  });
});
