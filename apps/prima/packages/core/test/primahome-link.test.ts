// The signed link to Prima Home (docs/prima-home/01-link-contract.md; Fauzan, 5 Dec 2026 "Go"). Mock data only, in
// memory. Proves that both sides agree byte for byte (Prima Home's gate-kit test vectors), and the inbox, outbox,
// statuses, scope and never-send rules of the contract.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MemoryStore,
  PrimaService,
  backoffSeconds,
  checkInbound,
  findNeverSendKey,
  gateKit,
  generateDataset,
  myt,
  parseInKeys,
  registerInboundHandler,
  usableInKey,
  type PrimaHomeKeyScope,
  type User,
} from '../src';

const V = JSON.parse(readFileSync(resolve(__dirname, 'fixtures/gate-kit-v1.json'), 'utf8'));
const TODAY = '2026-12-05';
const NOW = myt(TODAY, '10:30');

describe("Prima Home's gate-kit test vectors (both sides agree)", () => {
  it('QR: the signed pass, its Ed25519 signature and the QR text match', async () => {
    const signed = await gateKit.signPass(V.qr.claims, V.qr.privatePkcs8);
    expect(signed).toBe(V.qr.signedPass);
    const parsed = gateKit.parseQr(V.qrText)!;
    expect(parsed.claims).toEqual(V.qr.claims);
    expect(parsed.rotating).toBe(V.rotating.code);
    const keys = [{ qrKeyId: 'qr-test-2026a', publicKey: V.qr.publicKey, validFrom: V.qr.claims.validFrom - 3600, validTo: null }];
    expect(await gateKit.verifySignature(parsed, keys, V.qr.claims.validFrom + 60)).toBe(true);
    const tampered = gateKit.parseQr(V.qrText.replace('eyJ2Ijox', 'eyJ2Ijoy'));
    expect(tampered === null || !(await gateKit.verifySignature(tampered, keys, V.qr.claims.validFrom + 60))).toBe(true);
  });

  it('rotating code: the step, the code and one step either side', async () => {
    const seed = gateKit.fromBase64Url(V.rotating.seedBase64Url);
    expect(gateKit.toHex(seed)).toBe(V.rotating.seedHex);
    expect(Math.floor(V.rotating.atUnixMs / 1000 / 30)).toBe(V.rotating.step);
    expect(await gateKit.rotatingCode(seed, V.rotating.atUnixMs)).toBe(V.rotating.code);
    expect(await gateKit.rotatingCode(seed, V.rotating.atUnixMs - 30_000)).toBe(V.rotating.previousStepCode);
    expect(await gateKit.rotatingCode(seed, V.rotating.atUnixMs + 30_000)).toBe(V.rotating.nextStepCode);
    expect(await gateKit.checkRotatingCode(seed, V.rotating.previousStepCode, V.rotating.atUnixMs)).toBe(true);
    expect(await gateKit.checkRotatingCode(seed, V.rotating.code, V.rotating.atUnixMs + 90_000)).toBe(false);
  });

  it('typed code and watch-list ID hashes', async () => {
    expect(await gateKit.hashPassCode(V.typedCode.salt, V.typedCode.code)).toBe(V.typedCode.codeHash);
    expect(gateKit.normalizeIdNumber(V.watchId.idNumberAsTyped)).toBe(V.watchId.normalised);
    expect(gateKit.idLast4(V.watchId.idNumberAsTyped)).toBe(V.watchId.idLast4);
    expect(await gateKit.watchIdHash(V.watchId.salt, V.watchId.idKind, V.watchId.idNumberAsTyped)).toBe(V.watchId.idHash);
  });

  it('feed signature v2: string to sign, headers, and the check', async () => {
    const f = V.feedV2;
    const bodySha = await gateKit.sha256Hex(f.body);
    expect(await gateKit.stringToSign(f.method, f.path, f.timestamp, f.nonce, f.keyId, bodySha)).toBe(f.stringToSign);
    const headers = await gateKit.signFeedRequest({
      method: f.method,
      path: f.path,
      body: f.body,
      keyId: f.keyId,
      secret: gateKit.utf8(f.secretUtf8),
      now: new Date(f.timestamp),
      nonce: f.nonce,
    });
    expect(headers).toEqual(f.headers);
    const ok = await gateKit.verifyFeedRequest({
      method: f.method,
      path: f.path,
      body: f.body,
      headers: f.headers,
      now: new Date(f.timestamp),
      lookupSecret: async () => gateKit.utf8(f.secretUtf8),
      claimNonce: async () => true,
    });
    expect(ok).toEqual({ ok: true, keyId: f.keyId });
  });
});

const KEY: PrimaHomeKeyScope = { keyId: 'ph-test-in-2026a', secret: 'x'.repeat(40), companyId: '', sites: [], notAfter: null };

function tie(site: { id: string; companyId: string; code: string; name: string }, estateId: string, over: Record<string, unknown> = {}) {
  return {
    id: `phs-${site.id
      .toUpperCase()
      .replace(/[^2-9A-HJKMNP-Z]/g, '')
      .padEnd(8, 'X')
      .slice(0, 8)}`,
    companyId: site.companyId,
    siteId: site.id,
    siteCode: site.code,
    siteName: site.name,
    estateId,
    from: '2026-12-01',
    until: null,
    status: 'active' as const,
    reason: 'Synthetic tie',
    requestedBy: 'OM',
    requestedById: 'u-om',
    requestedAt: NOW,
    decidedBy: 'CM',
    decidedById: 'u-cm',
    decidedAt: NOW,
    decisionNote: 'ok',
    screensOn: false,
    screensLog: [],
    endedBy: null,
    endedById: null,
    endedAt: null,
    endReason: null,
    keyScopeRemovedAt: null,
    keyScopeRemovedBy: null,
    ...over,
  };
}

function fresh() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const site = ds.sites[0];
  const other = ds.sites.find((s) => s.companyId !== site.companyId)!;
  ds.grants.push({
    id: 'gr-ph-test',
    userId: 'u-primahome-link',
    companyId: site.companyId,
    scope: 'monitor',
    basis: 'Synthetic test',
    validFrom: TODAY,
    validTo: '2027-12-31',
  } as (typeof ds.grants)[number]);
  // The site is tied to estate est-1 (02).
  ds.primaHomeSites.push(tie(site, 'est-1'));
  const store = new MemoryStore(ds);
  const key: PrimaHomeKeyScope = { ...KEY, companyId: site.companyId, sites: [{ siteId: site.id, estateId: 'est-1' }] };
  const svc = new PrimaService(store, () => NOW);
  svc.primaHomeLinkOn = true;
  svc.primaHomeInKeys = [key];
  return { ds, store, svc, site, other, key };
}

let n = 0;
function msg(site: { id: string; companyId: string }, over: Record<string, unknown> = {}) {
  n++;
  return {
    messageId: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    kind: 'pass.upserted',
    version: 1,
    estateId: 'est-1',
    companyId: site.companyId,
    siteId: site.id,
    source: 'prima-home',
    subjectId: 'pass_1',
    revision: 1,
    correlationId: 'pass_1',
    occurredAt: '2026-12-05T02:14:05.000Z',
    sentAt: '2026-12-05T02:14:07.100Z',
    keyId: 'ph-test-in-2026a',
    payload: { passId: 'pass_1' },
    ...over,
  };
}

async function feed(svc: PrimaService): Promise<User> {
  return (await svc.user('u-primahome-link'))!;
}

describe('Prima Home link: keys, scope and never-send', () => {
  it('reads keys from PRIMAHOME_IN_KEYS_JSON, drops bad ones and never takes an out key inbound', () => {
    const keys = parseInKeys(
      JSON.stringify([
        { keyId: 'ph-live-in-2026a', secret: 's'.repeat(40), companyId: 'c1', sites: [{ siteId: 's1', estateId: 'e1' }], notAfter: null },
        { keyId: 'ph-live-out-2026a', secret: 's'.repeat(40), companyId: 'c1', sites: [] },
        { keyId: 'short', secret: 'too-short', companyId: 'c1', sites: [] },
        { keyId: 'ph-live-in-2025z', secret: 's'.repeat(40), companyId: 'c1', sites: [], notAfter: '2026-01-01T00:00:00Z' },
      ]),
    );
    expect(keys.map((k) => k.keyId)).toEqual(['ph-live-in-2026a', 'ph-live-in-2025z']);
    expect(usableInKey(keys, 'ph-live-in-2025z', Date.parse('2026-12-05T00:00:00Z'))).toBeNull();
    expect(usableInKey(keys, 'ph-live-out-2026a', Date.now())).toBeNull();
    expect(parseInKeys('not json')).toEqual([]);
  });

  it('refuses a message outside the key, an unknown kind or version, and a key id that is not the header', () => {
    const key = { ...KEY, companyId: 'c1', sites: [{ siteId: 's1', estateId: 'e1' }] };
    const base = msg({ id: 's1', companyId: 'c1' }, { estateId: 'e1' });
    expect(checkInbound(base, key).ok).toBe(true);
    expect(checkInbound({ ...base, siteId: 's2' }, key)).toMatchObject({ ok: false, reason: 'out_of_scope' });
    expect(checkInbound({ ...base, estateId: 'e2' }, key)).toMatchObject({ ok: false, reason: 'out_of_scope' });
    expect(checkInbound({ ...base, companyId: 'c2' }, key)).toMatchObject({ ok: false, reason: 'out_of_scope' });
    expect(checkInbound({ ...base, kind: 'pay.run' }, key)).toMatchObject({ ok: false, reason: 'unknown_kind' });
    expect(checkInbound({ ...base, version: 2 }, key)).toMatchObject({ ok: false, reason: 'unknown_version' });
    expect(checkInbound({ ...base, keyId: 'ph-other-in' }, key)).toMatchObject({ ok: false, reason: 'key_mismatch' });
    expect(checkInbound({ ...base, messageId: 'not-a-uuid' }, key)).toMatchObject({ ok: false, reason: 'bad_shape' });
  });

  it('never sends a guard staff number, a sealed bundle or a name outside companions, service vehicles and figures', () => {
    expect(findNeverSendKey({ gateRef: 'g1', inBy: { staffNo: 'G123' } })).toBe('inBy');
    expect(findNeverSendKey({ gateRef: 'g1', guard: { staffNo: 'G123' } })).toBe('guard.staffNo');
    expect(findNeverSendKey({ gateRef: 'g1', id: { sealed: 'xxx' } })).toBe('id.sealed');
    expect(findNeverSendKey({ name: 'Ali' })).toBe('name');
    expect(findNeverSendKey({ by: 'u-1' })).toBe('by');
    expect(findNeverSendKey({ companions: [{ name: 'Siti', idKind: 'mykad', idLast4: '1234' }] })).toBeNull();
    expect(
      findNeverSendKey({ serviceVehicles: [{ name: 'Lorry', plate: 'WXY1' }], figures: [{ name: 'guards_contracted', value: 4 }] }),
    ).toBeNull();
    expect(findNeverSendKey({ x: { companions: [{ name: 'ok' }] }, y: [{ name: 'no' }] })).toBe('y[0].name');
  });

  it('retries after 5 s, 30 s, 2 min, 10 min, then every 30 min', () => {
    expect([1, 2, 3, 4, 5, 9].map(backoffSeconds)).toEqual([5, 30, 120, 600, 1800, 1800]);
  });
});

describe('Prima Home link: the inbox', () => {
  it('saves a new message once; the same batch again is all duplicate and changes nothing', async () => {
    const { svc, store, site, key } = fresh();
    const u = await feed(svc);
    const batch = {
      messages: [msg(site, { kind: 'guard.task', subjectId: 'gt_1' }), msg(site, { kind: 'guard.task', subjectId: 'gt_2' })],
    };
    const first = await svc.primaHome.receive(u, key.keyId, batch);
    // A message its handler cannot use (here a guard task with no task fields): kept and held, never lost. Every kind
    // in the contract has a handler since piece 10, so not_handled_yet is no longer reachable from the catalogue.
    expect(first.results.map((r) => r.status)).toEqual(['held', 'held']);
    expect(first.results[0].reason).toBe('bad_payload');
    const before = JSON.stringify(store.data.primaHomeInbox);
    const again = await svc.primaHome.receive(u, key.keyId, batch);
    expect(again.results.map((r) => r.status)).toEqual(['duplicate', 'duplicate']);
    expect(JSON.stringify(store.data.primaHomeInbox)).toBe(before);
  });

  it('applies revisions 1, 3, 2 of a pass as saved, saved, stale', async () => {
    const { svc, site, key } = fresh();
    const seen: number[] = [];
    registerInboundHandler('passkeys.update', async ({ env }) => {
      seen.push(env.revision);
      return { status: 'saved' };
    });
    const u = await feed(svc);
    const m = (revision: number) => msg(site, { kind: 'passkeys.update', subjectId: 'keys', revision });
    const r = await svc.primaHome.receive(u, key.keyId, { messages: [m(1), m(3), m(2)] });
    expect(r.results.map((x) => x.status)).toEqual(['saved', 'saved', 'stale']);
    expect(seen).toEqual([1, 3]);
  });

  it('refuses a message for a site outside the key, and the whole call for an unknown key or with the link off', async () => {
    const { svc, other, key, site } = fresh();
    const u = await feed(svc);
    const r = await svc.primaHome.receive(u, key.keyId, { messages: [msg(other)] });
    expect(r.results[0]).toMatchObject({ status: 'refused', reason: 'out_of_scope' });
    await expect(svc.primaHome.receive(u, 'ph-nobody-in', { messages: [msg(site)] })).rejects.toThrow(/Unknown key/);
    svc.primaHomeLinkOn = false;
    await expect(svc.primaHome.receive(u, key.keyId, { messages: [msg(site)] })).rejects.toThrow(/off/);
  });

  it('only the link system sign-in may post to the feed', async () => {
    const { svc, key, site } = fresh();
    const ceo = (await svc.user('u-fauzan'))!;
    await expect(svc.primaHome.receive(ceo, key.keyId, { messages: [msg(site)] })).rejects.toThrow(/Only the Prima Home link/);
  });

  it('the reconcile answer counts one Malaysia day at one site, both directions', async () => {
    const { svc, store, site, key } = fresh();
    const u = await feed(svc);
    await svc.primaHome.receive(u, key.keyId, {
      messages: [msg(site, { subjectId: 'pass_r1' }), msg(site, { subjectId: 'pass_r2', occurredAt: '2026-12-05T17:00:00.000Z' })],
    });
    await store.transaction((tx) =>
      svc.primaHome.enqueue(tx, {
        kind: 'gate.exited',
        companyId: site.companyId,
        siteId: site.id,
        estateId: 'est-1',
        subjectId: 'gate:1',
        payload: { gateRef: 'g1' },
        occurredAt: '2026-12-05T03:00:00.000Z',
      }),
    );
    const day = await svc.primaHome.reconcile(u, key.keyId, { date: TODAY, siteId: site.id });
    // 17:00 UTC on the 5th is 1 AM on the 6th in Malaysia.
    expect(day.received['pass.upserted'].count).toBe(1);
    expect(day.sent['gate.exited'].count).toBe(1);
  });
});

describe('Prima Home link: the outbox', () => {
  it('enqueues with a rising revision per subject, sends urgent kinds first, keeps a subject in order', async () => {
    const { svc, store, site } = fresh();
    const u = await feed(svc);
    const put = (kind: 'gate.entered' | 'walkin.request', subjectId: string) =>
      store.transaction((tx) =>
        svc.primaHome.enqueue(tx, {
          kind,
          companyId: site.companyId,
          siteId: site.id,
          estateId: 'est-1',
          subjectId,
          payload: { requestId: subjectId },
        }),
      );
    const a = await put('gate.entered', 'gate:1');
    const b = await put('gate.entered', 'gate:1');
    const w = await put('walkin.request', 'walkin:1');
    expect([a!.revision, b!.revision, w!.revision]).toEqual([1, 2, 1]);
    expect(w!.urgent).toBe(true);
    expect((await svc.primaHome.due(u, true)).map((r) => r.id)).toEqual([w!.id]);
    expect((await svc.primaHome.due(u, false)).map((r) => r.id)).toEqual([a!.id, b!.id, w!.id]);
  });

  it('refuses a payload carrying a guard staff number, and writes nothing', async () => {
    const { svc, store, site } = fresh();
    await expect(
      store.transaction((tx) =>
        svc.primaHome.enqueue(tx, {
          kind: 'gate.entered',
          companyId: site.companyId,
          siteId: site.id,
          estateId: 'est-1',
          subjectId: 'gate:9',
          payload: { gateRef: 'g9', guard: { staffNo: 'G0001' } },
        }),
      ),
    ).rejects.toThrow(/staffNo/);
    expect(store.data.primaHomeOutbox).toHaveLength(0);
  });

  it('writes nothing with the link off', async () => {
    const { svc, store, site } = fresh();
    svc.primaHomeLinkOn = false;
    const r = await store.transaction((tx) =>
      svc.primaHome.enqueue(tx, {
        kind: 'gate.exited',
        companyId: site.companyId,
        siteId: site.id,
        estateId: 'est-1',
        subjectId: 'gate:1',
        payload: { gateRef: 'g1' },
      }),
    );
    expect(r).toBeNull();
    expect(store.data.primaHomeOutbox).toHaveLength(0);
  });

  it('Prima Home down: retries with backoff, keeps the messageId, then drains; held answers go to the held list', async () => {
    let now = NOW;
    const { store, site } = fresh();
    const svc = new PrimaService(store, () => now);
    svc.primaHomeLinkOn = true;
    const u = await feed(svc);
    const row = await store.transaction((tx) =>
      svc.primaHome.enqueue(tx, {
        kind: 'gate.exited',
        companyId: site.companyId,
        siteId: site.id,
        estateId: 'est-1',
        subjectId: 'gate:1',
        payload: { gateRef: 'g1' },
      }),
    );
    const send = () =>
      svc.primaHome.due(u, false).then((rows) => rows.map((r) => ({ id: r.id, sentAt: new Date().toISOString(), keyId: 'ps-test-out' })));
    expect(await svc.primaHome.recordSend(u, await send(), { ok: false, error: 'connect ECONNREFUSED' })).toEqual({
      sent: 0,
      held: 0,
      retry: 1,
    });
    expect(await send()).toEqual([]); // waits 5 s
    now = myt(TODAY, '10:31');
    const again = await send();
    expect(again.map((r) => r.id)).toEqual([row!.id]);
    expect(await svc.primaHome.recordSend(u, again, { ok: true, results: [{ messageId: row!.id, status: 'saved' }] })).toEqual({
      sent: 1,
      held: 0,
      retry: 0,
    });
    expect(store.data.primaHomeOutbox[0]).toMatchObject({ attempts: 2, answer: { status: 'saved' } });
    expect(store.data.primaHomeOutbox[0].envelope.messageId).toBe(row!.id);

    // An exit that crossed ahead of its entry is not a person's job; any other held answer is.
    const ex = await store.transaction((tx) =>
      svc.primaHome.enqueue(tx, {
        kind: 'gate.exited',
        companyId: site.companyId,
        siteId: site.id,
        estateId: 'est-1',
        subjectId: 'gate:2',
        payload: { gateRef: 'g2' },
      }),
    );
    const wr = await store.transaction((tx) =>
      svc.primaHome.enqueue(tx, {
        kind: 'walkin.request',
        companyId: site.companyId,
        siteId: site.id,
        estateId: 'est-1',
        subjectId: 'walkin:2',
        payload: { requestId: 'w2' },
      }),
    );
    const r2 = await svc.primaHome.recordSend(u, await send(), {
      ok: true,
      results: [
        { messageId: ex!.id, status: 'held', reason: 'unknown_gate_ref' },
        { messageId: wr!.id, status: 'held', reason: 'unknown_unit' },
      ],
    });
    expect(r2).toEqual({ sent: 1, held: 1, retry: 0 });
    const it = await svc.user('u-it-mgr');
    const view = await svc.primaHome.siteLink(it, site.id);
    expect(view.held.map((h) => [h.way, h.kind, h.reason])).toEqual([['out', 'walkin.request', 'held: unknown_unit']]);
    await expect(svc.primaHome.closeHeld(it, site.id, 'out', wr!.id, 'no')).rejects.toThrow(/reason/);
    await svc.primaHome.closeHeld(it, site.id, 'out', wr!.id, 'Visitor left; office told by phone.');
    expect((await svc.primaHome.siteLink(it, site.id)).held).toEqual([]);
  });

  it('no answer for 24 hours puts the message on the held list', async () => {
    let now = NOW;
    const { store, site } = fresh();
    const svc = new PrimaService(store, () => now);
    svc.primaHomeLinkOn = true;
    const u = await feed(svc);
    await store.transaction((tx) =>
      svc.primaHome.enqueue(tx, {
        kind: 'device.status',
        companyId: site.companyId,
        siteId: site.id,
        estateId: 'est-1',
        subjectId: 'dev',
        payload: { deviceOnline: true },
      }),
    );
    now = myt('2026-12-06', '10:31');
    const rows = (await svc.primaHome.due(u, false)).map((r) => ({ id: r.id, sentAt: '', keyId: 'k' }));
    expect(await svc.primaHome.recordSend(u, rows, { ok: false, error: 'timeout' })).toEqual({ sent: 0, held: 1, retry: 0 });
  });

  it('the held list is for IT and the OM covering the site only', async () => {
    const { svc, store, site } = fresh();
    const guard = store.data.users.find((x) => x.role === 'guard');
    const someone = store.data.users.find((x) => x.role === 'company_manager')!;
    await expect(svc.primaHome.siteLink(someone, site.id)).rejects.toThrow(/Only IT and the OM/);
    if (guard) await expect(svc.primaHome.siteLink(guard, site.id)).rejects.toThrow(/Only IT and the OM/);
    await expect(svc.primaHome.siteLink((await feed(svc))!, site.id)).rejects.toThrow(/Only IT and the OM/);
  });
});
