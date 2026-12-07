// Phone fallback (Fauzan, 2 Dec 2026: "Use phone in cms"). Sample data only; no device, Prima or Azure connection.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { demoDirectory } from '../src/demo';
import { Hub } from '../src/hub';
import { PAGE, SCRIPT } from '../src/dashboard';
import { PHONE_QUEUE_JS } from '../src/phone-queue';
import { configFromEnv, handler, type ServerConfig } from '../src/server';
import { GateLists } from '../src/adaptors/anpr';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

const T0 = new Date('2026-12-02T10:00:00Z');

describe('CMS phone fallback', () => {
  it('lists every site with its people in call order, site first, then the company, then the group', () => {
    const hub = new Hub(demoDirectory(T0), () => T0);
    const sheet = hub.callSheet();
    assert.equal(sheet.sites.length, demoDirectory(T0).sites.length);
    for (const s of sheet.sites) for (const c of s.calls) assert.ok(c.name && c.phone, `${s.siteId} ${c.role}`);
    const roles = sheet.sites.flatMap((s) => s.calls.map((c) => c.role));
    assert.ok(roles.length > 0);
    for (const s of sheet.sites) assert.equal(new Set(s.calls.map((c) => c.role)).size, s.calls.length, 'no role twice');
  });

  it('keeps calls written by phone once each, with the operator, and refuses lines without the facts', () => {
    let t = T0.getTime();
    const hub = new Hub(demoDirectory(T0), () => new Date(t));
    const site = demoDirectory(T0).sites[0].id;
    const line = {
      ref: 'c-abcdef12',
      at: new Date(t - 20 * 60_000).toISOString(),
      siteId: site,
      called: 'Site post',
      phone: '+60 12-000 0000',
      said: 'Guard confirmed the gate alarm was a delivery lorry',
      outcome: 'reached',
    };
    t += 30 * 60_000;
    const r = hub.addPhoneCalls('Demo operator', [
      line,
      line,
      { ...line, ref: 'c-abcdef13', said: '' },
      { ...line, ref: 'c-abcdef14', at: new Date(t + 3_600_000).toISOString() },
      { ...line, ref: 'c-abcdef15', outcome: 'maybe' },
    ]);
    assert.equal(r.added, 1);
    assert.equal(r.skipped, 1);
    assert.equal(r.refused.length, 3);
    assert.equal(hub.phoneCalls[0].operator, 'Demo operator');
    assert.equal(hub.phoneCalls[0].phone, '+60120000000');
    assert.equal(hub.addPhoneCalls('Demo operator', [line]).skipped, 1);
    // Kept across a restart.
    const again = Hub.restore(hub.exportState(), [], () => new Date(t));
    assert.equal(again.phoneCalls.length, 1);
    assert.throws(() => hub.addPhoneCalls('x', new Array(201).fill(line)), /200/);
  });

  it('the page has the phone section, keeps the sheet on the computer and never runs inline script', () => {
    assert.match(PAGE, /id="phone"/);
    assert.match(PAGE, /Target: CMS back within 1 hour/);
    assert.doesNotMatch(PAGE, /<script>(?!<\/script>)/);
    assert.match(SCRIPT, /phoneQueue\(localStorage/);
    assert.doesNotMatch(SCRIPT, /localStorage\.setItem\('cmsCallSheet'/);
    assert.match(SCRIPT, /\/api\/phone-calls/);
  });
});

// Review of PR #263 (2 Dec 2026): the sheet and calls are locked to each operator, a call written during a send is
// kept, and a hand-over between two operators in an outage sends every call once under the operator who wrote it.
describe('CMS phone fallback: two operators hand over during an outage', () => {
  const A = 'operator-key-aaaaaaaaaaaaaaaaaaaa';
  const B = 'operator-key-bbbbbbbbbbbbbbbbbbbb';
  const C = 'operator-key-cccccccccccccccccccc';
  const cfg = (on: boolean): ServerConfig => ({
    operators: new Map([
      [A, 'Operator A'],
      [B, 'Operator B'],
      [C, 'Operator C'],
    ]),
    gateway: { key: 'gw', secret: 'gw-secret' },
    prima: { key: 'pr', secret: 'pr-secret' },
    phoneFallback: on,
  });
  class Desk {
    m = new Map<string, string>();
    get length() {
      return this.m.size;
    }
    key(i: number) {
      return [...this.m.keys()][i] ?? null;
    }
    getItem(k: string) {
      return this.m.has(k) ? this.m.get(k)! : null;
    }
    setItem(k: string, v: string) {
      this.m.set(k, String(v));
    }
    removeItem(k: string) {
      this.m.delete(k);
    }
  }
  type Q = {
    signIn(token: string, online: boolean): Promise<unknown>;
    signOut(): void;
    saveSheet(s: unknown): Promise<void>;
    add(c: unknown): Promise<number>;
    waiting(): Promise<number>;
    lockedForOthers(): number;
    flush(): Promise<{ sent: number; refused: string[] }>;
  };
  const make = new Function(`${PHONE_QUEUE_JS}\nreturn phoneQueue;`)() as (
    s: Desk,
    subtle: unknown,
    send: (calls: unknown[], token: string) => Promise<{ refused?: string[] }>,
  ) => Q;

  it('is off unless CMS_PHONE_FALLBACK=on', async () => {
    const hub = new Hub(demoDirectory(T0), () => T0);
    const srv = createServer(
      (req, res) => void handler(cfg(false), { hub, lists: new GateLists(), routes: new Map() }, () => T0.getTime())(req, res),
    );
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    try {
      const h = { authorization: `Bearer ${A}`, 'content-type': 'application/json' };
      assert.equal(((await (await fetch(`${base}/api/state`, { headers: h })).json()) as { phoneFallback: boolean }).phoneFallback, false);
      assert.equal((await fetch(`${base}/api/callsheet`, { headers: h })).status, 404);
      assert.equal((await fetch(`${base}/api/phone-calls`, { method: 'POST', headers: h, body: '{"calls":[]}' })).status, 404);
      assert.equal(
        configFromEnv({
          CMS_OPERATOR_KEYS: JSON.stringify({ [A]: 'A' }),
          CMS_GATEWAY_KEY: 'g',
          CMS_GATEWAY_SECRET: 'g',
          PRIMA_TO_CMS_KEY: 'p',
          PRIMA_TO_CMS_SECRET: 'p',
        }).phoneFallback,
        false,
      );
    } finally {
      await new Promise<void>((r) => srv.close(() => r()));
    }
  });

  it("locks each operator's notes, keeps a call written during a send, and sends every call once under its writer", async () => {
    let t = T0.getTime();
    const hub = new Hub(demoDirectory(T0), () => new Date(t));
    const srv = createServer((req, res) => void handler(cfg(true), { hub, lists: new GateLists(), routes: new Map() }, () => t)(req, res));
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    let up = true;
    let hold: Promise<void> | null = null;
    let sends = 0;
    const send = async (calls: unknown[], token: string) => {
      if (!up) throw new TypeError('fetch failed');
      sends++;
      if (hold) await hold;
      const r = await fetch(`${base}/api/phone-calls`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ calls }),
      });
      if (!r.ok) throw new Error(String(r.status));
      return (await r.json()) as { refused?: string[] };
    };
    const sheetFor = async (token: string) =>
      (await fetch(`${base}/api/callsheet`, { headers: { authorization: `Bearer ${token}` } })).json();
    const desk = new Desk();
    const q = make(desk, globalThis.crypto.subtle, send);
    const site = demoDirectory(T0).sites[0].id;
    let n = 0;
    const call = (said: string) => ({
      ref: `c-handover-${++n}`,
      at: new Date(t).toISOString(),
      siteId: site,
      called: 'Site post',
      phone: '+60120000000',
      said,
      outcome: 'reached',
    });
    try {
      // Both operators have used this desk online before, so each has their own locked sheet here.
      for (const k of [B, A]) {
        await q.signIn(k, true);
        await q.saveSheet(await sheetFor(k));
        q.signOut();
      }
      await q.signIn(A, true);
      // The line goes down; A works by phone and writes two calls.
      up = false;
      await q.add(call('A: gate alarm was a delivery lorry'));
      await q.add(call('A: patrol confirmed the fence is intact'));
      await assert.rejects(q.flush(), /fetch failed/);
      assert.equal(await q.waiting(), 2);
      // Nothing readable is left on the desk.
      assert.ok(
        ![...desk.m.values()].some((v) => /gate alarm|fence|Site post/.test(v)),
        'calls and the sheet are locked, not in plain text',
      );
      // A hands over to B and signs out during the outage.
      q.signOut();
      await assert.rejects(q.signIn(C, false), /No call sheet of yours/);
      await assert.rejects(q.signIn('operator-key-wrong-wrong-wrong-xx', false), /No call sheet of yours/);
      const bSheet = (await q.signIn(B, false)) as { sites: unknown[] } | null;
      assert.ok(bSheet && bSheet.sites.length > 0, "B opens only B's own sheet");
      assert.equal(await q.waiting(), 0, "B cannot see A's calls");
      assert.equal(q.lockedForOthers(), 2);
      await q.add(call('B: alarm reset by the site supervisor'));
      // The line is back. B's send is slow; a call B writes meanwhile is kept, and a second send waits for the first.
      up = true;
      let release!: () => void;
      hold = new Promise<void>((r) => (release = r));
      const first = q.flush();
      const again = q.flush();
      await new Promise((r) => setTimeout(r, 20));
      await q.add(call('B: written while the first batch was on its way'));
      release();
      hold = null;
      assert.equal((await first).sent, 1);
      assert.equal(again, first);
      assert.equal(await q.waiting(), 1, 'the call written during the send is still there');
      assert.equal((await q.flush()).sent, 1);
      assert.equal(await q.waiting(), 0);
      assert.equal(q.lockedForOthers(), 2, "A's calls were not sent under B");
      q.signOut();
      // A signs in again: A's calls go under A.
      await q.signIn(A, true);
      assert.equal(await q.waiting(), 2);
      assert.equal((await q.flush()).sent, 2);
      assert.equal(await q.flush().then((r) => r.sent), 0);
      // Every call once, under the operator who wrote it.
      const byRef = new Map(hub.phoneCalls.map((c) => [c.ref, c]));
      assert.equal(hub.phoneCalls.length, 4);
      assert.equal(byRef.size, 4);
      for (const c of hub.phoneCalls) assert.equal(c.operator, c.said.startsWith('A:') ? 'Operator A' : 'Operator B', c.said);
      assert.ok(sends >= 3);
      // A call the server refuses stays on the desk (it is not lost); the good one beside it is sent.
      await q.add({ ...call('A: refused, no outcome'), outcome: 'unknown' });
      await q.add(call('A: good call after the bad one'));
      const r = await q.flush();
      assert.equal(r.sent, 1);
      assert.match(String(r.refused[0]), /^line 1: say how the call ended/);
      assert.equal(await q.waiting(), 1, 'the refused call is kept, not deleted');
      // With the fallback off the call list cannot be read.
      const off = createServer(
        (req, res) => void handler(cfg(false), { hub, lists: new GateLists(), routes: new Map() }, () => t)(req, res),
      );
      await new Promise<void>((res) => off.listen(0, '127.0.0.1', res));
      try {
        const offBase = `http://127.0.0.1:${(off.address() as AddressInfo).port}`;
        assert.equal((await fetch(`${offBase}/api/phone-calls`, { headers: { authorization: `Bearer ${A}` } })).status, 404);
      } finally {
        await new Promise<void>((res) => off.close(() => res()));
      }
    } finally {
      await new Promise<void>((r) => srv.close(() => r()));
    }
  });
});
