// Sign-in check on PostgreSQL (Fauzan, 1 Dec 2026: "authenticator requested once a day or a week"; "let hr set what
// needed for each staff"; "Let act director and ceo wont need authenticator. Just done once a month"; rule SIGNIN-CHECK;
// module sign-in-checks-v1). Under the real walls: HR sets a person's lock time and Microsoft sign-in period, the walls
// refuse anyone else, a person's own line, and the CEO's or the ACT Director's; a new tab needs a Microsoft sign-in inside
// the period, read from the web app's ID token. Made-up tenant and keys, synthetic data only.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { createSign, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client } from 'pg';
import { myt, type PrimaService, type User } from '@prima/core';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';
import { entraSetup, resetEntraSetup, resetWebSessionsCache, webSessionGate, type AuthedRequest } from '../src/auth';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;
const TODAY = '2026-12-01';
const NOW = myt(TODAY, '10:00');
const TENANT = '11111111-2222-3333-4444-555555555555';
const SPA = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const API = 'cccccccc-1111-2222-3333-444444444444';
const OID = '99999999-8888-7777-6666-555555555555';
const key = generateKeyPairSync('rsa', { modulusLength: 2048 });
const keys = async (kid: string): Promise<KeyObject | null> => (kid === 'k1' ? key.publicKey : null);
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const sec = () => Math.floor(Date.now() / 1000);
function idToken(authAgoSeconds: number) {
  const head = b64({ alg: 'RS256', typ: 'JWT', kid: 'k1' });
  const body = b64({
    ver: '2.0',
    iss: `https://login.microsoftonline.com/${TENANT}/v2.0`,
    aud: SPA,
    tid: TENANT,
    oid: OID,
    auth_time: sec() - authAgoSeconds,
    exp: sec() + 3600,
  });
  return `${head}.${body}.${createSign('RSA-SHA256').update(`${head}.${body}`).sign(key.privateKey).toString('base64url')}`;
}
let n = 0;
const tab = () => `stab${String(++n).padStart(22, '0')}`;
const req = (id: string, token?: string) =>
  ({
    headers: {
      'x-prima-session': id,
      'x-prima-idle': '0',
      'x-prima-device': 'Windows · Edge',
      ...(token ? { 'x-prima-id-token': token } : {}),
    },
  }) as unknown as AuthedRequest;
const HOUR = 3600;
const DAY = 86_400;

describe('Sign-in check (PostgreSQL)', () => {
  let db: Db;
  const saved = { ...process.env };
  const as = <T>(id: string, fn: (svc: PrimaService, u: User) => Promise<T>) => db.asUser(id, fn, () => NOW);
  const sql = async (q: string, p: unknown[] = []) => {
    const c = new Client({ connectionString: URL });
    await c.connect();
    try {
      return await c.query(q, p);
    } finally {
      await c.end();
    }
  };
  const asApp = async (userId: string, q: string, p: unknown[] = []) => {
    const c = new Client({ connectionString: URL });
    await c.connect();
    try {
      await c.query('BEGIN');
      await c.query('SET LOCAL ROLE prima_app');
      await c.query(`SELECT set_config('app.user_id', $1, true)`, [userId]);
      await c.query(`SELECT set_config('app.group_user', 'off', true)`);
      const r = await c.query(q, p);
      await c.query('COMMIT');
      return r;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      await c.end();
    }
  };
  const module = (name: string) => readFileSync(resolve(__dirname, `../../../../db/modules/${name}.sql`), 'utf8');
  let exec: User;

  before(async () => {
    await resetDb(URL, myt(TODAY, '08:00'));
    await sql(module('web-sessions-v1'));
    Object.assign(process.env, { ENTRA_TENANT_ID: TENANT, ENTRA_SPA_CLIENT_ID: SPA, ENTRA_API_CLIENT_ID: API, SIGNIN_CHECK: 'on' });
    resetEntraSetup();
    entraSetup(keys);
    resetWebSessionsCache();
    db = new Db();
    exec = (await sql(`SELECT data FROM prima.users WHERE data->>'role' = 'admin_exec' ORDER BY id LIMIT 1`)).rows[0].data as User;
  });
  after(async () => {
    process.env = saved;
    resetEntraSetup();
    resetWebSessionsCache();
    await db.onModuleDestroy();
  });

  it('before the module: HR cannot set it, and a new tab is not asked for a sign-in time', async () => {
    assert.equal((await as('u-pwvsb-hr', (svc, u) => svc.signInChecksBoard(u))).installed, false);
    await assert.rejects(
      as('u-pwvsb-hr', (svc, u) => svc.setSignInCheck(u, { userId: exec.id, fresh: 'daily', reason: 'Synthetic reason text' })),
      /not (set up|switched on)/,
    );
    await webSessionGate(db, req(tab()), exec.id, undefined, OID);
    await sql(module('sign-in-checks-v1'));
    await sql(module('sign-in-checks-v1'));
    resetWebSessionsCache();
    await db.onModuleDestroy();
    db = new Db();
  });

  it('a new tab needs a Microsoft sign-in inside the period: weekly by default, daily once HR sets it', async () => {
    await assert.rejects(
      webSessionGate(db, req(tab()), exec.id, undefined, OID),
      (e: { response?: { code?: string } }) => e.response?.code === 'signin_check',
    );
    await assert.rejects(
      webSessionGate(db, req(tab(), idToken(8 * DAY)), exec.id, undefined, OID),
      (e: { response?: { code?: string } }) => e.response?.code === 'signin_check',
    );
    const ok = tab();
    await webSessionGate(db, req(ok, idToken(2 * DAY)), exec.id, undefined, OID);
    const row = (await sql(`SELECT data FROM prima.web_sessions WHERE id = $1`, [ok])).rows[0].data;
    assert.ok(row.signedInAt);
    // Signed in for a different account: refused.
    await assert.rejects(
      webSessionGate(db, req(tab(), idToken(HOUR)), exec.id, undefined, '00000000-0000-0000-0000-000000000000'),
      /sign-in check/,
    );

    await as('u-pwvsb-hr', (svc, u) =>
      svc.setSignInCheck(u, { userId: exec.id, lockMinutes: 30, fresh: 'daily', reason: 'Handles the counter cash box' }),
    );
    // The open tab's Microsoft sign-in is two days old: locked at its next request for a fresh sign-in.
    await assert.rejects(
      webSessionGate(db, req(ok), exec.id, undefined, OID),
      (e: { response?: { code?: string } }) => e.response?.code === 'signin_check',
    );
    assert.equal((await sql(`SELECT data->>'endReason' AS r FROM prima.web_sessions WHERE id = $1`, [ok])).rows[0].r, 'fresh_sign_in');
    await assert.rejects(webSessionGate(db, req(tab(), idToken(2 * DAY)), exec.id, undefined, OID), /sign-in check/);
    await webSessionGate(db, req(tab(), idToken(2 * HOUR)), exec.id, undefined, OID);
    const me = await as(exec.id, (svc, u) => svc.mySignInCheck(u));
    assert.equal(me?.lockMinutes, 30);
  });

  it("the walls: only HR writes, never their own line, never the CEO's or the ACT Director's; others read only their own", async () => {
    const line = (id: string, byId: string) => ({
      id,
      userId: id,
      companyId: 'pwvsb',
      lockMinutes: 60,
      fresh: 'weekly',
      reason: 'Synthetic reason text',
      by: 'x',
      byId,
      at: NOW,
      history: [],
    });
    const insert = (who: string, id: string) =>
      asApp(who, `INSERT INTO prima.sign_in_checks (id, company_id, data) VALUES ($1, 'pwvsb', $2)`, [id, line(id, who)]);
    await assert.rejects(insert(exec.id, 'u-cos'), /row-level security/);
    await assert.rejects(insert('u-pwvsb-hr', 'u-pwvsb-hr'), /row-level security/);
    await assert.rejects(insert('u-pwvsb-hr', 'u-fauzan'), /row-level security/);
    await assert.rejects(insert('u-pwvsb-hr', 'u-audit'), /row-level security/);
    await assert.rejects(
      asApp('u-pwvsb-hr', `INSERT INTO prima.sign_in_checks (id, company_id, data) VALUES ('u-it-mgr', 'pwvsb', $1)`, [
        line('u-it-mgr', 'u-cos'),
      ]),
      /row-level security/,
    );
    await insert('u-pwvsb-hr', 'u-it-mgr');
    // The person changes nothing on their own line.
    const upd = await asApp(exec.id, `UPDATE prima.sign_in_checks SET data = data || '{"fresh":"weekly"}' WHERE id = $1`, [exec.id]);
    assert.equal(upd.rowCount, 0);
    assert.equal((await asApp(exec.id, `SELECT id FROM prima.sign_in_checks`)).rows.map((r) => r.id).join(), exec.id);
    assert.ok((await asApp('u-pwvsb-hr', `SELECT id FROM prima.sign_in_checks`)).rowCount! >= 2);
    await assert.rejects(asApp(exec.id, `DELETE FROM prima.sign_in_checks WHERE id = $1`, [exec.id]), /permission denied/);
    // The board through the app: HR and group leaders, not others.
    const board = await as('u-cos', (svc, u) => svc.signInChecksBoard(u));
    assert.equal(board.rows.find((r) => r.userId === exec.id)?.fresh, 'daily');
    assert.equal(board.rows.find((r) => r.userId === 'u-fauzan')?.fresh, 'monthly');
    await assert.rejects(
      as(exec.id, (svc, u) => svc.signInChecksBoard(u)),
      /HR sets/,
    );
  });
});
