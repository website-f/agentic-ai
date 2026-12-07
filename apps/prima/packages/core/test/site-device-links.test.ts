import { describe, expect, it } from 'vitest';
import {
  MemoryStore,
  PrimaService,
  enrolSitePhone,
  generateDataset,
  myt,
  openSitePhoneSession,
  parseDeviceCode,
  randomCode,
  type User,
} from '../src';

// Site phone sign-in by a Prima device code (Fauzan, 30 Nov 2026; rule SITE-DEVICE-LINK). Synthetic data only.
const today = '2026-11-30';
const NOW = myt(today, '10:00');
const KEY = 'k'.repeat(43);

describe('Site phone device code (rule SITE-DEVICE-LINK)', () => {
  it('reads a typed code in any case and refuses lookalike letters', () => {
    expect(parseDeviceCode('k7m2qx - 9fht4wpa')).toEqual({ linkId: 'sdl-K7M2QX', secret: '9FHT4WPA' });
    expect(parseDeviceCode('K7M2QO-9FHT4WPA')).toBeNull();
    expect(parseDeviceCode('K7M2QX-9FHT4WP')).toBeNull();
    expect(randomCode(8)).toMatch(/^[2-9A-HJKMNP-Z]{8}$/);
  });

  it('runs ask, approve, show once, set up, session and cut off, with the right people only', async () => {
    const ds = generateDataset({ today, now: myt(today, '08:00') });
    const store = new MemoryStore(ds);
    const svc = new PrimaService(store, () => NOW);
    const user = (id: string) => ds.users.find((u) => u.id === id)! as User;
    const siteId = user('u-dev-sasa-001').siteIds[0];
    const om = user('u-om-klang');
    const it = user('u-it-mgr');
    const l = (await svc.siteDeviceAct(om, 'request', { siteId, reason: 'New phone for the main gate' })) as { id: string };
    await expect(svc.siteDeviceAct(om, 'decide', { id: l.id, approve: true, note: 'ok' })).rejects.toThrow(/IT Manager or IT Lead/);
    const d = (await svc.siteDeviceAct(it, 'decide', { id: l.id, approve: true, note: 'Phone checked' })) as { userId: string };
    const acct = ds.users.find((u) => u.id === d.userId)!;
    expect(acct).toMatchObject({ role: 'site_device', siteIds: [siteId] });
    await expect(svc.siteDeviceAct(it, 'showCode', { id: l.id })).rejects.toThrow(/only the person who asked/);
    const { code } = (await svc.siteDeviceAct(om, 'showCode', { id: l.id })) as { code: string };
    expect(JSON.stringify(ds.siteDeviceLinks)).not.toContain(code.slice(7));
    expect((await enrolSitePhone(store, NOW, { code, phoneKey: 'short' })).ok).toBe(false);
    const r = await enrolSitePhone(store, NOW, { code, phoneKey: KEY, label: 'Gate <b>phone</b>' });
    expect(r).toMatchObject({ ok: true, userId: d.userId });
    expect(ds.siteDeviceLinks[0].phoneLabel).toBe('Gate bphone/b');
    expect((await enrolSitePhone(store, NOW, { code, phoneKey: KEY })).ok).toBe(false);
    expect((await openSitePhoneSession(store, NOW, { linkId: l.id, phoneKey: KEY })).ok).toBe(true);
    const board = (await svc.siteDeviceAct(om, 'board', { siteId })) as { links: Record<string, unknown>[] };
    expect(Object.keys(board.links[0])).not.toContain('phoneKeyHash');
    await svc.siteDeviceAct(om, 'revoke', { id: l.id, reason: 'Phone lost' });
    expect((await openSitePhoneSession(store, NOW, { linkId: l.id, phoneKey: KEY })).ok).toBe(false);
  });

  it('stops a code after too many wrong tries', async () => {
    const ds = generateDataset({ today, now: myt(today, '08:00') });
    const store = new MemoryStore(ds);
    const svc = new PrimaService(store, () => NOW);
    const user = (id: string) => ds.users.find((u) => u.id === id)! as User;
    const siteId = user('u-dev-sasa-001').siteIds[0];
    const l = (await svc.siteDeviceAct(user('u-om-klang'), 'request', { siteId, reason: 'New phone for the main gate' })) as { id: string };
    await svc.siteDeviceAct(user('u-it-lead'), 'decide', { id: l.id, approve: true, note: 'Phone checked' });
    const { code } = (await svc.siteDeviceAct(user('u-om-klang'), 'showCode', { id: l.id })) as { code: string };
    const wrong = code.slice(0, 7) + (code[7] === '2' ? '3' : '2') + code.slice(8);
    for (let i = 0; i < 5; i++) expect((await enrolSitePhone(store, NOW, { code: wrong, phoneKey: KEY })).ok).toBe(false);
    expect((await enrolSitePhone(store, NOW, { code, phoneKey: KEY })).ok).toBe(false);
  });
});
