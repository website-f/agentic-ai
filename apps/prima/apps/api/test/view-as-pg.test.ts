// Staging View as on PostgreSQL (Fauzan, 30 Nov 2026; apps/api/src/view-as.ts). A listed Microsoft account reads as
// another person: GET only, every transaction READ ONLY, logged on the audit chain, never a feed or a closed account,
// never with a test token, and nowhere but staging. Synthetic data and made-up keys only; no Microsoft call.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { createSign, generateKeyPairSync } from 'node:crypto';
import type { ExecutionContext } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { Client } from 'pg';
import { keepsPostings, myt } from '@prima/core';
import { AuthGuard, entraSetup, issueToken, resetEntraSetup, verifiedEntraAssertion, type AuthedRequest } from '../src/auth';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';
import { applyOfficeViewAs, readOnlyRequest, resetViewAsAudit, viewAsConfig, viewAsOf, viewAsScope } from '../src/view-as';
import { linkEntra } from '../src/entra-link';
import { ViewAsController } from '../src/view-as.controller';
import { createApp } from '../src/main';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;
const tenant = '11111111-2222-3333-4444-555555555555';
const apiId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const spa = 'cccccccc-1111-2222-3333-444444444444';
const VIEWER_OID = '99999999-8888-7777-6666-555555555555';
const OTHER_OID = '12121212-3434-5656-7878-909090909090';
const VIEWER = 'u-pwvsb-hr';
const OTHER = 'u-it-lead';
const TARGET = 'u-fauzan';
const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
function jwt(oid: string) {
  const sec = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'RS256', typ: 'JWT', kid: 'synthetic-key' });
  const body = b64({
    ver: '2.0',
    iss: `https://login.microsoftonline.com/${tenant}/v2.0`,
    aud: `api://${apiId}`,
    azp: spa,
    tid: tenant,
    oid,
    scp: 'access_as_user',
    nbf: sec - 60,
    exp: sec + 3600,
  });
  return `${head}.${body}.${createSign('RSA-SHA256').update(`${head}.${body}`).sign(pair.privateKey).toString('base64url')}`;
}
const ctx = (r: AuthedRequest) => ({ switchToHttp: () => ({ getRequest: () => r }) }) as unknown as ExecutionContext;
const req = (token: string, viewAs: string | null, method = 'GET') =>
  ({ method, headers: { authorization: `Bearer ${token}`, ...(viewAs ? { 'x-prima-view-as': viewAs } : {}) } }) as unknown as AuthedRequest;
/** Run fn inside the per-request scope the API's middleware gives every request. */
function inScope<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((ok, no) => viewAsScope({} as Request, {} as Response, (() => fn().then(ok, no)) as NextFunction));
}

describe('Staging View as (PostgreSQL)', () => {
  let db: Db;
  const keys = [
    'ENTRA_TENANT_ID',
    'ENTRA_API_CLIENT_ID',
    'ENTRA_SPA_CLIENT_ID',
    'ENTRA_API_APP_ID_URI',
    'ENTRA_SCOPE',
    'ALLOW_DEV_LOGIN',
    'DEV_TOKEN_SECRET',
    'LEADERSHIP_ONBOARDING_ONLY',
    'VIEW_AS',
    'VIEW_AS_VIEWERS',
    'PRIMA_STAGE',
    'PRIMA_ROLLOUTS',
    'SHARED_SIGN_IN_OIDS',
  ];
  const saved = new Map<string, string | undefined>();
  const sql = async (q: string, p: unknown[] = []) => {
    const c = new Client({ connectionString: URL });
    await c.connect();
    try {
      return await c.query(q, p);
    } finally {
      await c.end();
    }
  };
  const viewAsAudits = async () =>
    (await sql(`SELECT data FROM prima.audit WHERE data->>'action' = 'VIEW_AS' ORDER BY seq`)).rows.map((r) => r.data);
  before(async () => {
    for (const k of keys) {
      saved.set(k, process.env[k]);
      delete process.env[k];
    }
    Object.assign(process.env, {
      ENTRA_TENANT_ID: tenant,
      ENTRA_API_CLIENT_ID: apiId,
      ENTRA_SPA_CLIENT_ID: spa,
      ALLOW_DEV_LOGIN: 'true',
      DEV_TOKEN_SECRET: 'synthetic-only',
      PRIMA_ROLLOUTS: 'all_office',
    });
    resetEntraSetup();
    entraSetup(async (kid) => (kid === 'synthetic-key' ? pair.publicKey : null));
    await resetDb(URL, myt('2026-11-30', '08:00'));
    await sql(`UPDATE prima.users SET data = jsonb_set(data, '{entraOid}', to_jsonb($2::text)) WHERE id = $1`, [VIEWER, VIEWER_OID]);
    await sql(`UPDATE prima.users SET data = jsonb_set(data, '{entraOid}', to_jsonb($2::text)) WHERE id = $1`, [OTHER, OTHER_OID]);
    await sql(`UPDATE prima.users SET data = jsonb_set(data, '{accessClosedFrom}', '"2026-01-01"') WHERE id = 'u-it-mgr'`);
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
    for (const k of keys) {
      const v = saved.get(k);
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    resetEntraSetup();
  });
  beforeEach(() => {
    Object.assign(process.env, { VIEW_AS: 'on', PRIMA_STAGE: 'staging', VIEW_AS_VIEWERS: VIEWER_OID.toUpperCase() });
    resetViewAsAudit();
  });

  it('is for staging only, and off with no valid viewer', () => {
    process.env.PRIMA_STAGE = 'production';
    assert.throws(() => viewAsConfig(), /staging only/);
    delete process.env.PRIMA_STAGE;
    assert.throws(() => viewAsConfig(), /staging only/);
    assert.equal(viewAsConfig({ VIEW_AS: 'on', PRIMA_STAGE: 'staging', VIEW_AS_VIEWERS: 'not-a-guid' }).on, false);
    assert.equal(viewAsConfig({ PRIMA_STAGE: 'staging', VIEW_AS_VIEWERS: VIEWER_OID }).on, false);
    assert.equal(viewAsConfig({}).on, false);
  });

  it('serves a listed viewer as the chosen person, read only, with no Microsoft assertion, and logs it once', async () => {
    const r = req(jwt(VIEWER_OID), TARGET);
    await inScope(async () => {
      assert.equal(await new AuthGuard(db).canActivate(ctx(r)), true);
      assert.equal(r.userId, TARGET);
      assert.equal(verifiedEntraAssertion(r), null, 'no Microsoft call can be made as the person viewed');
      assert.deepEqual(viewAsOf(r), { viewerId: VIEWER, targetId: TARGET });
      assert.equal(readOnlyRequest(), true);
      // Reading works under the person's own rules...
      const me = await db.asUser(r.userId!, async (_svc, u) => u);
      assert.equal(me.id, TARGET);
      // ...and nothing can be written, whatever a route tries.
      await assert.rejects(
        db.asUser(r.userId!, async (_svc, _u, store) =>
          store.audit({
            at: myt('2026-11-30', '09:00'),
            actor: 'x',
            companyId: null,
            action: 'TEST',
            entity: 'user',
            entityId: 'x',
            summary: 'x',
          }),
        ),
        /read-only transaction/,
      );
      const status = await new ViewAsController(db).status(r);
      assert.deepEqual(status, { allowed: true, viewerId: VIEWER, viewingId: TARGET, posts: [] });
      const people = await new ViewAsController(db).people(r);
      assert.ok(people.some((p) => p.id === TARGET));
      assert.ok(!people.some((p) => p.id === 'u-analytics-feed'), 'no system feeds');
      assert.ok(!people.some((p) => p.id === 'u-it-mgr'), 'no closed accounts');
      assert.ok(!('entraOid' in (people[0] as object)), 'only the fields the bar needs');
    });
    await inScope(async () => {
      await new AuthGuard(db).canActivate(ctx(req(jwt(VIEWER_OID), TARGET)));
    });
    const logged = await viewAsAudits();
    assert.equal(logged.length, 1, 'one line per person every 30 minutes');
    assert.equal(logged[0].entityId, TARGET);
    assert.match(logged[0].summary, /viewed Prima as .* read only/);
  });

  it('never serves a view before its audit line is saved, even for a request that arrives while the save runs', async () => {
    let release!: () => void;
    const gate = new Promise<void>((ok) => (release = ok));
    let saving = 0;
    const slow = Object.create(db) as Db;
    slow.asUser = (async (...a: Parameters<Db['asUser']>) => {
      saving++;
      await gate;
      return db.asUser(...a);
    }) as Db['asUser'];
    const guard = new AuthGuard(slow);
    const r1 = req(jwt(VIEWER_OID), 'u-coo');
    const r2 = req(jwt(VIEWER_OID), 'u-coo');
    let served = 0;
    const p1 = inScope(() => guard.canActivate(ctx(r1)).then((v) => (served++, v)));
    await new Promise((ok) => setTimeout(ok, 50));
    const p2 = inScope(() => guard.canActivate(ctx(r2)).then((v) => (served++, v)));
    await new Promise((ok) => setTimeout(ok, 50));
    assert.equal(saving, 1, 'one save for the pair');
    assert.equal(served, 0, 'neither request is served while the audit line is unsaved');
    assert.equal(r1.userId, undefined);
    assert.equal(r2.userId, undefined);
    assert.equal((await viewAsAudits()).filter((a) => a.entityId === 'u-coo').length, 0);
    release();
    await Promise.all([p1, p2]);
    assert.equal(r1.userId, 'u-coo');
    assert.equal(r2.userId, 'u-coo');
    assert.equal((await viewAsAudits()).filter((a) => a.entityId === 'u-coo').length, 1);
  });

  it('refuses every waiting view when the audit line cannot be saved, then tries again', async () => {
    let fail!: (e: Error) => void;
    const gate = new Promise<void>((_ok, no) => (fail = no));
    gate.catch(() => undefined);
    let saving = 0;
    const broken = Object.create(db) as Db;
    broken.asUser = (async () => {
      saving++;
      await gate;
    }) as unknown as Db['asUser'];
    const guard = new AuthGuard(broken);
    const r1 = req(jwt(VIEWER_OID), 'u-cos');
    const r2 = req(jwt(VIEWER_OID), 'u-cos');
    const p1 = inScope(() => guard.canActivate(ctx(r1)));
    const p2 = inScope(() => guard.canActivate(ctx(r2)));
    while (saving === 0) await new Promise((ok) => setTimeout(ok, 5));
    await new Promise((ok) => setTimeout(ok, 30));
    fail(new Error('synthetic audit failure'));
    await assert.rejects(p1, /could not be saved/);
    await assert.rejects(p2, /could not be saved/);
    for (const r of [r1, r2]) {
      assert.equal(r.userId, undefined);
      assert.equal(viewAsOf(r), null);
    }
    assert.equal((await viewAsAudits()).filter((a) => a.entityId === 'u-cos').length, 0);
    const r3 = req(jwt(VIEWER_OID), 'u-cos');
    await inScope(() => new AuthGuard(db).canActivate(ctx(r3)));
    assert.equal(r3.userId, 'u-cos');
    assert.equal((await viewAsAudits()).filter((a) => a.entityId === 'u-cos').length, 1, 'the next request saves it');
  });

  it('refuses anything but reading while viewing', async () => {
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      await inScope(async () => {
        await assert.rejects(new AuthGuard(db).canActivate(ctx(req(jwt(VIEWER_OID), TARGET, method))), /read only/);
      });
    }
  });

  it('without a View as header the viewer is just themself, with writes and Microsoft as usual', async () => {
    const r = req(jwt(VIEWER_OID), null, 'POST');
    await inScope(async () => {
      await new AuthGuard(db).canActivate(ctx(r));
      assert.equal(r.userId, VIEWER);
      assert.equal(readOnlyRequest(), false);
      assert.ok(verifiedEntraAssertion(r));
      assert.deepEqual(await new ViewAsController(db).status(r), { allowed: true, viewerId: VIEWER, viewingId: null, posts: [] });
    });
  });

  it('refuses an account not on the list, and everyone when switched off', async () => {
    const before = (await viewAsAudits()).length;
    await inScope(async () => {
      await assert.rejects(new AuthGuard(db).canActivate(ctx(req(jwt(OTHER_OID), TARGET))), /not allowed/);
      const plain = req(jwt(OTHER_OID), null);
      await new AuthGuard(db).canActivate(ctx(plain));
      assert.equal((await new ViewAsController(db).status(plain)).allowed, false);
      await assert.rejects(new ViewAsController(db).people(plain), /not allowed/);
    });
    process.env.VIEW_AS = 'off';
    await inScope(async () => {
      await assert.rejects(new AuthGuard(db).canActivate(ctx(req(jwt(VIEWER_OID), TARGET))), /not allowed/);
    });
    assert.equal((await viewAsAudits()).length, before, 'refusals log nothing new');
  });

  it('never works with a test token, a feed, a closed account or an unknown person', async () => {
    await inScope(async () => {
      await assert.rejects(new AuthGuard(db).canActivate(ctx(req(issueToken(VIEWER), TARGET))), /Microsoft sign-in/);
      await assert.rejects(new AuthGuard(db).canActivate(ctx(req(jwt(VIEWER_OID), 'u-analytics-feed'))), /system feed/);
      await assert.rejects(new AuthGuard(db).canActivate(ctx(req(jwt(VIEWER_OID), 'u-it-mgr'))), /closed/);
      await assert.rejects(new AuthGuard(db).canActivate(ctx(req(jwt(VIEWER_OID), 'u-nobody'))), /not in Prima/);
      await assert.rejects(new AuthGuard(db).canActivate(ctx(req(jwt(VIEWER_OID), "x' OR 1=1"))), /Choose a person/);
    });
  });

  it('refuses rather than run unguarded when the request has no scope', async () => {
    await assert.rejects(new AuthGuard(db).canActivate(ctx(req(jwt(VIEWER_OID), TARGET))), /not available/);
  });

  it('over real HTTP: the app gives each request its scope, so /me answers as the person and writes are refused', async () => {
    const app = await createApp();
    await app.listen(0, '127.0.0.1');
    try {
      const base = await app.getUrl();
      const h = (viewAs: string | null) => ({
        authorization: `Bearer ${jwt(VIEWER_OID)}`,
        'content-type': 'application/json',
        ...(viewAs ? { 'x-prima-view-as': viewAs } : {}),
      });
      const me = await fetch(`${base}/api/me`, { headers: h(TARGET) });
      assert.equal(me.status, 200);
      assert.equal(((await me.json()) as { user: { id: string } }).user.id, TARGET);
      const self = await fetch(`${base}/api/me`, { headers: h(null) });
      assert.equal(((await self.json()) as { user: { id: string } }).user.id, VIEWER);
      const status = await fetch(`${base}/api/view-as`, { headers: h(TARGET) });
      assert.deepEqual(await status.json(), { allowed: true, viewerId: VIEWER, viewingId: TARGET, posts: [] });
      // The confidentiality prompt while viewing is the viewer's own (review, 30 Nov 2026: the viewed person's prompt left
      // the viewer stuck). Agreeing happens as yourself; nothing is recorded for the person viewed.
      const conf = async () =>
        (await (await fetch(`${base}/api/me/confidentiality`, { headers: h(TARGET) })).json()) as { accepted: boolean; viewAs?: boolean };
      assert.deepEqual([(await conf()).accepted, (await conf()).viewAs], [false, true]);
      assert.equal((await fetch(`${base}/api/me/confidentiality`, { method: 'POST', headers: h(TARGET), body: '{}' })).status, 403);
      assert.equal((await fetch(`${base}/api/me/confidentiality`, { method: 'POST', headers: h(null), body: '{}' })).status, 201);
      assert.deepEqual([(await conf()).accepted, (await conf()).viewAs], [true, true]);
      assert.equal((await sql(`SELECT count(*)::int n FROM prima.confidentiality_acks WHERE id = $1`, [TARGET])).rows[0].n, 0);
      const write = await fetch(`${base}/api/org/inbox/x/read`, { method: 'POST', headers: h(TARGET), body: '{}' });
      assert.equal(write.status, 403);
      assert.match(((await write.json()) as { message: string }).message, /read only/);
    } finally {
      await app.close();
    }
  });
  it('staging post switch: a View as account linked to two accounts works as the post it picks, nobody else can', async () => {
    const SECOND = 'u-audit'; // the ACT Director, her second post
    await sql(`UPDATE prima.users SET data = jsonb_set(data, '{entraOid}', to_jsonb($2::text)) WHERE id = $1`, [SECOND, VIEWER_OID]);
    const post = (p: string | null, method = 'GET') =>
      ({
        method,
        headers: { authorization: `Bearer ${jwt(VIEWER_OID)}`, ...(p ? { 'x-prima-post': p } : {}) },
      }) as unknown as AuthedRequest;
    try {
      await inScope(async () => {
        // No post named: the first by id. Both are hers, with writes and Microsoft as usual.
        const a = post(null);
        assert.equal(await new AuthGuard(db).canActivate(ctx(a)), true);
        assert.equal(a.userId, SECOND);
        assert.equal(verifiedEntraAssertion(a)?.userId, SECOND);
        const st = await new ViewAsController(db).status(a);
        assert.equal(st.viewerId, SECOND);
        assert.deepEqual(
          st.posts.map((p) => p.id),
          [SECOND, VIEWER],
        );
        assert.ok(!('entraOid' in st.posts[0]));
      });
      await inScope(async () => {
        const b = post(VIEWER, 'POST');
        assert.equal(await new AuthGuard(db).canActivate(ctx(b)), true);
        assert.equal(b.userId, VIEWER);
        assert.equal(readOnlyRequest(), false, 'a post is a whole account: not read only');
      });
      // Not one of her own posts: refused, never another person's account.
      await inScope(async () => assert.rejects(new AuthGuard(db).canActivate(ctx(post(TARGET))), /Choose one of your own posts/));
      // Off, or not on the View as list: two links are refused at sign-in, as everywhere else.
      process.env.VIEW_AS_VIEWERS = OTHER_OID;
      await inScope(async () => assert.rejects(new AuthGuard(db).canActivate(ctx(post(VIEWER))), /more than one staff record/));
      delete process.env.VIEW_AS;
      process.env.VIEW_AS_VIEWERS = VIEWER_OID;
      await inScope(async () => assert.rejects(new AuthGuard(db).canActivate(ctx(post(null))), /more than one staff record/));
      // Live too (Fauzan, 12 Dec 2026): the owner's SHARED_SIGN_IN_OIDS list lets the same person hold both posts on any
      // stage, with no View as: the status shows only the posts and the one in use.
      process.env.PRIMA_STAGE = 'production';
      process.env.SHARED_SIGN_IN_OIDS = `not-a-guid, ${VIEWER_OID.toUpperCase()}`;
      await inScope(async () => {
        const c = post(SECOND, 'POST');
        assert.equal(await new AuthGuard(db).canActivate(ctx(c)), true);
        assert.equal(c.userId, SECOND);
        assert.equal(readOnlyRequest(), false);
        const st = (await new ViewAsController(db).status(c)) as { allowed: boolean; postId?: string; posts: { id: string }[] };
        assert.equal(st.allowed, false);
        assert.equal(st.postId, SECOND);
        assert.deepEqual(
          st.posts.map((p) => p.id),
          [SECOND, VIEWER],
        );
      });
      await inScope(async () => assert.rejects(new AuthGuard(db).canActivate(ctx(post(TARGET))), /Choose one of your own posts/));
      // At most three posts: a fourth link is refused at sign-in.
      await sql(`UPDATE prima.users SET data = jsonb_set(data, '{entraOid}', to_jsonb($1::text)) WHERE id IN ('u-it-ex2','u-it-ex3')`, [
        VIEWER_OID,
      ]);
      await inScope(async () => assert.rejects(new AuthGuard(db).canActivate(ctx(post(null))), /Choose one of your own posts/));
      await sql(`UPDATE prima.users SET data = data - 'entraOid' WHERE id IN ('u-it-ex2','u-it-ex3')`);
      delete process.env.SHARED_SIGN_IN_OIDS;
      await inScope(async () => assert.rejects(new AuthGuard(db).canActivate(ctx(post(null))), /more than one staff record/));
    } finally {
      await sql(`UPDATE prima.users SET data = data - 'entraOid' WHERE id = $1`, [SECOND]);
    }
  });
  it('P187: the office system developer views as anyone through the office, read only and audited, on any stage', async () => {
    const dev = {
      id: 'u-off-p187dev',
      name: 'Synthetic Developer',
      title: 'Developer',
      role: 'director',
      opsTier: 'ceo',
      companyIds: [],
      siteIds: [],
      developer: true,
    };
    const admin = { ...dev, id: 'u-off-p187admin', name: 'Synthetic Admin', developer: undefined };
    await sql(`INSERT INTO prima.users (id, data) VALUES ($1, $2), ($3, $4)`, [dev.id, dev, admin.id, admin]);
    // Production: the staging switch is off, and the developer's View as still works (it is not the Microsoft one).
    Object.assign(process.env, { PRIMA_STAGE: 'production' });
    delete process.env.VIEW_AS;
    delete process.env.VIEW_AS_VIEWERS;
    const office = (viewAs: string | null, method = 'GET') =>
      ({
        method,
        headers: viewAs ? { 'x-prima-view-as': viewAs } : {},
        office: { user: dev.id, via: 'person' },
      }) as unknown as AuthedRequest;
    try {
      assert.equal(keepsPostings(dev as never), true, 'the developer prepares staff postings like HR');
      assert.equal(keepsPostings(admin as never), false, 'a full-access admin does not');
      await inScope(async () => {
        const r = office(TARGET);
        assert.equal(await applyOfficeViewAs(db, r, dev as never), TARGET);
        assert.equal(readOnlyRequest(), true);
        assert.deepEqual(viewAsOf(r), { viewerId: dev.id, targetId: TARGET });
        r.userId = TARGET;
        const st = await new ViewAsController(db).status(r);
        assert.equal(st.allowed, true);
        assert.equal(st.viewerId, dev.id);
      });
      await inScope(async () => {
        await assert.rejects(applyOfficeViewAs(db, office(TARGET, 'POST'), dev as never), /read only/);
      });
      await inScope(async () => {
        await assert.rejects(applyOfficeViewAs(db, office(TARGET), admin as never), /system developer only/);
        const plain = office(null);
        assert.equal(await applyOfficeViewAs(db, plain, dev as never), dev.id);
        assert.equal(readOnlyRequest(), false);
        plain.userId = admin.id;
        assert.equal((await new ViewAsController(db).status(plain)).allowed, false);
      });
      const lines = (await viewAsAudits()).filter((a) => a.entityId === TARGET && String(a.summary).startsWith('Synthetic Developer'));
      assert.equal(lines.length, 1);
    } finally {
      await sql(`DELETE FROM prima.users WHERE id IN ($1, $2)`, [dev.id, admin.id]);
    }
  });

  it('the IT link tool adds a second post only for an account on the owner list, at most three', async () => {
    const SHARED_OID = 'abababab-cdcd-efef-0101-232323232323';
    const c = await db.pool.connect();
    try {
      await linkEntra(c, 'u-it-ex2', SHARED_OID, 'Synthetic IT');
      await assert.rejects(linkEntra(c, 'u-it-ex3', SHARED_OID, 'Synthetic IT'), /already linked to u-it-ex2/);
      process.env.SHARED_SIGN_IN_OIDS = SHARED_OID;
      assert.match(await linkEntra(c, 'u-it-ex3', SHARED_OID, 'Synthetic IT'), /another post of the same person \(also u-it-ex2\)/);
      await linkEntra(c, 'u-it-ex4', SHARED_OID, 'Synthetic IT');
      await assert.rejects(linkEntra(c, 'u-it-ex1', SHARED_OID, 'Synthetic IT'), /already holds 3 posts/);
    } finally {
      delete process.env.SHARED_SIGN_IN_OIDS;
      for (const id of ['u-it-ex2', 'u-it-ex3', 'u-it-ex4'])
        await sql(`UPDATE prima.users SET data = data - 'entraOid' WHERE id = $1`, [id]);
      c.release();
    }
  });
});
