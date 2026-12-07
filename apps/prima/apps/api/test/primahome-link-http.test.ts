// The signed link to Prima Home over real HTTP and the real database wall (docs/prima-home/01-link-contract.md
// "Acceptance checks"; Fauzan, 5 Dec 2026 "Go"). Uses the throwaway local test database, resets it and applies module
// primahome-link-v1. Synthetic keys and messages only; Prima Home is a stub in this test, never called.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { gateKit } from '@prima/core';
import { Client } from 'pg';
import { issueToken } from '../src/auth';
import { Db } from '../src/db';
import { createApp } from '../src/main';
import { resetDb } from '../src/reset-db';
import { sendDue } from '../src/primahome-sender';

const URL_ = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL_;
const SECRET_A = 'synthetic-ph-in-secret-A-0123456789abcdef';
const SECRET_B = 'synthetic-ph-in-secret-B-0123456789abcdef';
const SECRET_OLD = 'synthetic-ph-in-secret-old-0123456789abcd';
const PATH = '/api/integrations/primahome/v1/messages';

let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

describe('Prima Home link over HTTP', () => {
  let app: INestApplication;
  let base: string;
  let db: Db;
  let owner: Client;
  let A: { companyId: string; siteId: string };
  let B: { companyId: string; siteId: string };
  const saved = { ...process.env };

  async function start(env: Record<string, string | undefined>) {
    if (app) await app.close();
    for (const [k, v] of Object.entries(env))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    app = await createApp();
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  }

  const msg = (to: { companyId: string; siteId: string }, estateId: string, keyId: string, over: Record<string, unknown> = {}) => ({
    messageId: uuid(),
    kind: 'guard.task', // with no task fields: held bad_payload by its handler (every kind has one since 10)
    version: 1,
    estateId,
    companyId: to.companyId,
    siteId: to.siteId,
    source: 'prima-home',
    subjectId: `pass_${n}`,
    revision: 1,
    correlationId: null,
    occurredAt: new Date().toISOString(),
    sentAt: new Date().toISOString(),
    keyId,
    payload: { passId: `pass_${n}` },
    ...over,
  });

  async function signed(opts: {
    keyId?: string;
    secret?: string;
    body: unknown;
    signPath?: string;
    sendPath?: string;
    signMethod?: string;
    now?: Date;
    nonce?: string;
    tamper?: boolean;
  }) {
    const body = JSON.stringify(opts.body);
    const headers = await gateKit.signFeedRequest({
      method: opts.signMethod ?? 'POST',
      path: opts.signPath ?? PATH,
      body,
      keyId: opts.keyId ?? 'ph-test-in-2026a',
      secret: gateKit.utf8(opts.secret ?? SECRET_A),
      now: opts.now,
      nonce: opts.nonce,
    });
    const res = await fetch(`${base}${opts.sendPath ?? opts.signPath ?? PATH}`, {
      method: 'POST',
      headers,
      body: opts.tamper ? body.replace('pass_', 'pasz_') : body,
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, text };
  }

  const count = async (t: string) => Number((await owner.query(`SELECT count(*)::int AS n FROM prima.${t}`)).rows[0].n);

  before(async () => {
    await resetDb(URL_);
    owner = new Client({ connectionString: URL_ });
    await owner.connect();
    await owner.query(readFileSync(resolve(__dirname, '../../../../db/modules/primahome-link-v1.sql'), 'utf8'));
    const sites = (await owner.query(`SELECT id, company_id FROM prima.sites ORDER BY id`)).rows as { id: string; company_id: string }[];
    A = { companyId: sites[0].company_id, siteId: sites[0].id };
    const b = sites.find((s) => s.company_id !== A.companyId)!;
    B = { companyId: b.company_id, siteId: b.id };
    // IT gives the link's system sign-in a line for company A only.
    await owner.query('INSERT INTO prima.grants (id, company_id, data) VALUES ($1, $2, $3)', [
      'gr-ph-test-a',
      A.companyId,
      {
        id: 'gr-ph-test-a',
        userId: 'u-primahome-link',
        companyId: A.companyId,
        scope: 'monitor',
        basis: 'Synthetic link test only',
        validFrom: '2026-01-01',
        validTo: '2027-12-31',
      },
    ]);
    // Site A is tied to estate est-a (02).
    const tie = {
      id: 'phs-AAAAAAAA',
      companyId: A.companyId,
      siteId: A.siteId,
      siteCode: 'A',
      siteName: 'Site A',
      estateId: 'est-a',
      from: '2026-01-01',
      until: null,
      status: 'active',
      reason: 'Synthetic tie',
      requestedBy: 'OM',
      requestedById: 'u-om',
      requestedAt: '2026-01-01T09:00:00+08:00',
      decidedBy: 'CM',
      decidedById: 'u-cm',
      decidedAt: '2026-01-01T10:00:00+08:00',
      decisionNote: 'ok',
      screensOn: false,
      screensLog: [],
      endedBy: null,
      endedById: null,
      endedAt: null,
      endReason: null,
      keyScopeRemovedAt: null,
      keyScopeRemovedBy: null,
    };
    await owner.query('INSERT INTO prima.primahome_sites (id, company_id, data) VALUES ($1, $2, $3)', [tie.id, A.companyId, tie]);
    Object.assign(process.env, { ALLOW_DEV_LOGIN: 'true', DEV_TOKEN_SECRET: 'dev-secret-for-tests-only-0123456789' });
    db = new Db();
    await start({ PRIMAHOME_LINK: undefined });
  });

  after(async () => {
    await app?.close();
    await owner?.end();
    await db?.onModuleDestroy();
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  });

  it('answers 404 with PRIMAHOME_LINK unset, and sends nothing', async () => {
    const r = await signed({ body: { messages: [msg(A, 'est-a', 'ph-test-in-2026a')] } });
    assert.equal(r.status, 404);
    assert.deepEqual(await sendDue(db, false), { sent: 0, held: 0, retry: 0, batch: 0 });
    const keys = [
      {
        keyId: 'ph-test-in-2026a',
        secret: SECRET_A,
        companyId: A.companyId,
        sites: [{ siteId: A.siteId, estateId: 'est-a' }],
        notAfter: null,
      },
      {
        keyId: 'ph-test-in-2026b',
        secret: SECRET_B,
        companyId: B.companyId,
        sites: [{ siteId: B.siteId, estateId: 'est-b' }],
        notAfter: null,
      },
      {
        keyId: 'ph-test-in-2025z',
        secret: SECRET_OLD,
        companyId: A.companyId,
        sites: [{ siteId: A.siteId, estateId: 'est-a' }],
        notAfter: '2026-01-01T00:00:00Z',
      },
    ];
    await start({
      PRIMAHOME_LINK: 'on',
      PRIMAHOME_IN_KEYS_JSON: JSON.stringify(keys),
      PRIMAHOME_OUT_KEY_ID: 'ps-test-out-2026a',
      PRIMAHOME_OUT_SECRET: 'synthetic-ps-out-secret-0123456789abcdef',
      PRIMAHOME_BASE_URL: 'http://127.0.0.1:9',
    });
  });

  it('takes a v2-signed batch and gives each message its own status', async () => {
    const r = await signed({ body: { messages: [msg(A, 'est-a', 'ph-test-in-2026a'), msg(B, 'est-b', 'ph-test-in-2026a')] } });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(
      r.body.results.map((x: { status: string; reason?: string }) => [x.status, x.reason]),
      [
        ['held', 'bad_payload'],
        ['refused', 'out_of_scope'],
      ],
    );
  });

  it('refuses the v1 rule on this feed with 401', async () => {
    const body = JSON.stringify({ messages: [msg(A, 'est-a', 'ph-test-in-2026a')] });
    const ts = new Date().toISOString();
    const sig = createHmac('sha256', SECRET_A).update(`${ts}.`).update(body).digest('hex');
    const res = await fetch(`${base}${PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': 'ph-test-in-2026a', 'x-timestamp': ts, 'x-signature': sig },
      body,
    });
    assert.equal(res.status, 401);
  });

  it('answers 401 with no detail for a wrong method, path, body, old time, reused nonce, unknown, retired or out key', async () => {
    const body = { messages: [msg(A, 'est-a', 'ph-test-in-2026a')] };
    const cases = [
      await signed({ body, signMethod: 'PUT' }),
      await signed({ body, signPath: '/api/integrations/primahome/v1/heartbeat', sendPath: PATH }),
      await signed({ body, tamper: true }),
      await signed({ body, now: new Date(Date.now() - 6 * 60_000) }),
      await signed({ body, keyId: 'ph-nobody-in-2026a' }),
      await signed({ body, keyId: 'ph-test-in-2025z', secret: SECRET_OLD }),
      await signed({ body, keyId: 'ps-test-out-2026a', secret: 'synthetic-ps-out-secret-0123456789abcdef' }),
    ];
    for (const c of cases) {
      assert.equal(c.status, 401);
      assert.doesNotMatch(c.text, /nonce|skew|signature|hash|key/i);
    }
    const once = { messages: [msg(A, 'est-a', 'ph-test-in-2026a')] };
    assert.equal((await signed({ body: once, nonce: 'AAAAAAAAAAAAAAAAAAAAAA' })).status, 200);
    assert.equal((await signed({ body: once, nonce: 'AAAAAAAAAAAAAAAAAAAAAA' })).status, 401);
  });

  it('the same batch again: every message duplicate, and only the nonce table changes', async () => {
    const batch = { messages: [msg(A, 'est-a', 'ph-test-in-2026a'), msg(A, 'est-a', 'ph-test-in-2026a')] };
    assert.equal((await signed({ body: batch })).status, 200);
    const before = {
      inbox: await count('primahome_inbox'),
      outbox: await count('primahome_outbox'),
      audit: await count('audit'),
      nonces: await count('primahome_nonces'),
    };
    const again = await signed({ body: batch });
    assert.deepEqual(
      again.body.results.map((x: { status: string }) => x.status),
      ['duplicate', 'duplicate'],
    );
    assert.equal(await count('primahome_inbox'), before.inbox);
    assert.equal(await count('primahome_outbox'), before.outbox);
    assert.equal(await count('audit'), before.audit);
    assert.equal(await count('primahome_nonces'), before.nonces + 1);
  });

  it('RLS: the link signed in for company A never reads or writes company B rows', async () => {
    // A row for company B written by the owner (as if company B had its own line).
    const id = uuid();
    await owner.query('INSERT INTO prima.primahome_inbox (id, company_id, data) VALUES ($1, $2, $3)', [
      id,
      B.companyId,
      {
        id,
        companyId: B.companyId,
        siteId: B.siteId,
        estateId: 'est-b',
        kind: 'pass.upserted',
        subjectId: 'pass_b',
        revision: 1,
        correlationId: null,
        keyId: 'ph-test-in-2026b',
        occurredAt: new Date().toISOString(),
        receivedAt: new Date().toISOString(),
        status: 'held',
        reason: 'not_handled_yet',
        payload: {},
        appliedAt: null,
        closedAt: null,
        closedBy: null,
        closedReason: null,
      },
    ]);
    const seen = await db.asUser('u-primahome-link', (_svc, _u, store) => store.list('primaHomeInbox', {}));
    assert.ok(seen.length > 0);
    assert.ok(seen.every((r) => r.companyId === A.companyId));
    assert.equal(await db.asUser('u-primahome-link', (_svc, _u, store) => store.get('primaHomeInbox', id)), undefined);
    await assert.rejects(
      db.asUser('u-primahome-link', (_svc, _u, store) =>
        store.insert('primaHomeInbox', { ...seen[0], id: uuid(), companyId: B.companyId }),
      ),
      /row-level security|violates/,
    );
    // Company B's key is valid, but the link has no line for company B: refused, nothing saved.
    const r = await signed({ keyId: 'ph-test-in-2026b', secret: SECRET_B, body: { messages: [msg(B, 'est-b', 'ph-test-in-2026b')] } });
    assert.deepEqual(
      r.body.results.map((x: { status: string; reason?: string }) => [x.status, x.reason]),
      [['refused', 'out_of_scope']],
    );
    // Nothing is deleted, and a received message never changes.
    await assert.rejects(owner.query('DELETE FROM prima.primahome_inbox WHERE id = $1', [id]), /never deleted/);
    await assert.rejects(
      owner.query(`UPDATE prima.primahome_inbox SET data = jsonb_set(data, '{payload}', '{"x":1}') WHERE id = $1`, [id]),
      /never changes/,
    );
  });

  it('IT sees the site link and its held list through the wall; Prima Home kinds not built yet are counted, not listed', async () => {
    // A kind held for a later piece (as before piece 10): written by the owner, since every contract kind has a handler now.
    const id = uuid();
    await owner.query('INSERT INTO prima.primahome_inbox (id, company_id, data) VALUES ($1, $2, $3)', [
      id,
      A.companyId,
      {
        id,
        companyId: A.companyId,
        siteId: A.siteId,
        estateId: 'est-a',
        kind: 'guard.task',
        subjectId: 'later_1',
        revision: 1,
        correlationId: null,
        keyId: 'ph-test-in-2026a',
        occurredAt: new Date().toISOString(),
        receivedAt: new Date().toISOString(),
        status: 'held',
        reason: 'not_handled_yet',
        payload: {},
        appliedAt: null,
        closedAt: null,
        closedBy: null,
        closedReason: null,
      },
    ]);
    const view = await db.asUser('u-it-mgr', (svc, u) => svc.primaHome.siteLink(u, A.siteId));
    assert.equal(view.installed, true);
    assert.ok(view.held.length > 0);
    assert.ok(!JSON.stringify(view.held).includes('not_handled_yet'));
    assert.ok(view.waitingOnPrimaHome > 0);
    assert.match(view.link!.words, /working/);
  });

  it('02: a tie is write-once in its site, estate and request; company B never sees company A ties; one open tie per estate', async () => {
    await assert.rejects(
      owner.query(`UPDATE prima.primahome_sites SET data = jsonb_set(data, '{estateId}', '"est-z"') WHERE id = 'phs-AAAAAAAA'`),
      /keeps its site/,
    );
    await assert.rejects(owner.query(`DELETE FROM prima.primahome_sites WHERE id = 'phs-AAAAAAAA'`), /never deleted/);
    const other = {
      id: 'phs-BBBBBBBB',
      companyId: B.companyId,
      siteId: B.siteId,
      siteCode: 'B',
      siteName: 'Site B',
      estateId: 'est-a',
      from: '2026-01-01',
      until: null,
      status: 'requested',
      reason: 'Same estate',
      requestedBy: 'OM',
      requestedById: 'u-om',
      requestedAt: '2026-01-01T09:00:00+08:00',
      decidedBy: null,
      decidedById: null,
      decidedAt: null,
      decisionNote: null,
      screensOn: false,
      screensLog: [],
      endedBy: null,
      endedById: null,
      endedAt: null,
      endReason: null,
      keyScopeRemovedAt: null,
      keyScopeRemovedBy: null,
    };
    await assert.rejects(
      owner.query('INSERT INTO prima.primahome_sites (id, company_id, data) VALUES ($1, $2, $3)', [other.id, B.companyId, other]),
      /duplicate key|unique/,
    );
    // A company B manager sees no company A tie or message.
    const cmB = (
      await owner.query(`SELECT id FROM prima.users WHERE data->>'role' = 'company_manager' AND data->'companyIds' ? $1 LIMIT 1`, [
        B.companyId,
      ])
    ).rows[0]?.id as string | undefined;
    if (cmB) {
      const seen = await db.asUser(cmB, async (_svc, _u, store) => ({
        ties: await store.list('primaHomeSites', {}),
        inbox: await store.list('primaHomeInbox', {}),
      }));
      assert.ok(seen.ties.every((t) => t.companyId !== A.companyId));
      assert.ok(seen.inbox.every((t) => t.companyId !== A.companyId));
    }
  });

  it('the link system sign-in is refused on a screen route', async () => {
    const res = await fetch(`${base}/api/primahome/sites/${A.siteId}`, {
      headers: { authorization: `Bearer ${issueToken('u-primahome-link')}` },
    });
    assert.equal(res.status, 403);
  });

  it('Prima Home down for an hour: the outbox grows, then drains in order with the same messageIds', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const row = await db.asUser('u-primahome-link', (svc, _u, store) =>
        svc.primaHome.enqueue(store, {
          kind: 'gate.exited',
          companyId: A.companyId,
          siteId: A.siteId,
          estateId: 'est-a',
          subjectId: 'gate:http-1',
          payload: { gateRef: 'http-1' },
        }),
      );
      ids.push(row!.id);
    }
    const down = async () => {
      throw new Error('connect ECONNREFUSED');
    };
    assert.deepEqual(await sendDue(db, false, down), { sent: 0, held: 0, retry: 3, batch: 3 });
    // Wind the clock on: make every row due again, as after the hour.
    await owner.query(`UPDATE prima.primahome_outbox SET data = jsonb_set(data, '{nextTryAt}', '"2026-01-01T00:00:00+08:00"')`);
    const got: string[][] = [];
    const up = async (_url: string, init: { body: string }) => {
      const msgs = (JSON.parse(init.body).messages as { messageId: string }[]).map((m) => m.messageId);
      got.push(msgs);
      return { ok: true, status: 200, json: async () => ({ results: msgs.map((messageId) => ({ messageId, status: 'saved' })) }) };
    };
    assert.deepEqual(await sendDue(db, false, up), { sent: 3, held: 0, retry: 0, batch: 3 });
    assert.deepEqual(got, [ids]);
    assert.deepEqual(await sendDue(db, false, up), { sent: 0, held: 0, retry: 0, batch: 0 });
    await assert.rejects(
      owner.query(`UPDATE prima.primahome_outbox SET data = jsonb_set(data, '{sentAt}', 'null') WHERE id = $1`, [ids[0]]),
      /stays sent/,
    );
  });

  it('a payload with a guard staff number never reaches the outbox', async () => {
    const before = await count('primahome_outbox');
    await assert.rejects(
      db.asUser('u-primahome-link', (svc, _u, store) =>
        svc.primaHome.enqueue(store, {
          kind: 'gate.entered',
          companyId: A.companyId,
          siteId: A.siteId,
          estateId: 'est-a',
          subjectId: 'gate:x',
          payload: { gateRef: 'x', inBy: 'G0001' },
        }),
      ),
      /inBy/,
    );
    assert.equal(await count('primahome_outbox'), before);
  });
});
