// Sign-in under the real restricted login (staging, 30 Nov 2026). The API's own login (prima_api) is NOINHERIT and may
// read only prima.users, prima.grants and prima.schema_info before it switches to prima_app. Modules five-gaps-v1
// (acting heads) and web-sessions-v1 (signed-in computers) add tables granted to prima_app only, so every read of them
// on the sign-in path must happen as prima_app. This test signs in as such a login, so a read made as the login itself
// fails here as it did on staging. Disposable localhost PostgreSQL and synthetic data only.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client } from 'pg';
import { addDays, myt, type PrimaService, type User } from '@prima/core';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';
import { resetWebSessionsCache, userForEntra, webSessionGate, type AuthedRequest } from '../src/auth';

const BASE = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
const LOGIN = 'prima_signin_restricted_test';
const PASSWORD = 'local-signin-test-only';
const TODAY = '2026-11-30';
const NOW = myt(TODAY, '10:00');
const req = (id: string, idle = 0) =>
  ({ headers: { 'x-prima-session': id, 'x-prima-idle': String(idle), 'x-prima-device': 'Windows · Edge' } }) as unknown as AuthedRequest;

describe('Sign-in under the restricted API login (PostgreSQL)', () => {
  let owner: Db;
  let db: Db;
  const sql = async (q: string, p: unknown[] = []) => {
    const c = new Client({ connectionString: BASE });
    await c.connect();
    try {
      return await c.query(q, p);
    } finally {
      await c.end();
    }
  };
  const mod = (name: string) => readFileSync(resolve(__dirname, `../../../../db/modules/${name}.sql`), 'utf8');

  before(async () => {
    process.env.DATABASE_URL = BASE;
    await resetDb(BASE, myt(TODAY, '08:00'));
    await sql(mod('five-gaps-v1'));
    await sql(mod('web-sessions-v1'));
    await sql(mod('accounts-access-v1'));
    await sql(mod('extra-posts-v1'));
    if (!(await sql('SELECT 1 FROM pg_roles WHERE rolname = $1', [LOGIN])).rowCount)
      await sql(`CREATE ROLE ${LOGIN} LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD '${PASSWORD}'`);
    await sql(`GRANT prima_app TO ${LOGIN}`);
    await sql(`GRANT USAGE ON SCHEMA prima TO ${LOGIN}`);
    await sql(`GRANT SELECT ON prima.users, prima.grants, prima.schema_info TO ${LOGIN}`);
    owner = new Db();
    const url = new URL(BASE);
    url.username = LOGIN;
    url.password = PASSWORD;
    process.env.DATABASE_URL = url.toString();
    resetWebSessionsCache();
    db = new Db();
    process.env.DATABASE_URL = BASE;
  });
  after(async () => {
    await db.onModuleDestroy();
    await owner.onModuleDestroy();
    resetWebSessionsCache();
  });

  it('the login itself cannot read the new tables, so the test is real', async () => {
    await assert.rejects(db.pool.query('SELECT 1 FROM prima.acting_heads LIMIT 1'), /permission denied/);
    await assert.rejects(db.pool.query('SELECT 1 FROM prima.web_sessions LIMIT 1'), /permission denied/);
  });

  it('signs in with the modules installed, and an acting head still carries the job', async () => {
    const asOwner = <T>(id: string, fn: (svc: PrimaService, u: User) => Promise<T>) => owner.asUser(id, fn, () => NOW);
    const as = <T>(id: string, fn: (svc: PrimaService, u: User) => Promise<T>) => db.asUser(id, fn, () => NOW);
    assert.equal((await as('u-fauzan', async (_svc, u) => u)).id, 'u-fauzan');
    await asOwner('u-cm-arsh', (svc, u) =>
      svc.nameActing(u, { actingId: 'u-ae-arsh', from: TODAY, to: addDays(TODAY, 2), reason: 'Annual leave 30 Nov to 2 Dec' }),
    );
    assert.equal((await as('u-ae-arsh', async (_svc, u) => u)).role, 'company_manager');
    await asOwner('u-it-mgr', (svc, u) => svc.nameActing(u, { actingId: 'u-it-lead', from: TODAY, to: TODAY, reason: 'Training course' }));
    assert.equal((await as('u-it-lead', async (_svc, u) => u)).itRole, 'manager');
  });

  it("starts, keeps and locks a tab line, and never shares another person's line", async () => {
    const tab = 'wtab0000000000000000000091';
    const r = req(tab);
    await webSessionGate(db, r, 'u-fin-t1-lead');
    assert.equal(r.webSessionId, tab);
    assert.equal((await sql(`SELECT data->>'userId' AS u FROM prima.web_sessions WHERE id = $1`, [tab])).rows[0].u, 'u-fin-t1-lead');
    await webSessionGate(db, req(tab), 'u-fin-t1-lead');
    await assert.rejects(webSessionGate(db, req(tab), 'u-it-mgr'), /another device/);
    await assert.rejects(webSessionGate(db, req(tab, 61 * 60), 'u-fin-t1-lead'), /locked/);
    assert.equal((await sql(`SELECT data->>'endReason' AS r FROM prima.web_sessions WHERE id = $1`, [tab])).rows[0].r, 'idle');
  });

  it('reads a guard phone session as that guard only (guard phone sign-in, staging 1 Dec 2026)', async () => {
    await assert.rejects(db.pool.query('SELECT 1 FROM prima.guard_phone_sessions LIMIT 1'), /permission denied/);
    const row = (id: string, userId: string) => ({
      id,
      phoneId: 'gp-x',
      userId,
      personId: 'p-x',
      companyId: 'co-sasa',
      startedAt: NOW,
      expiresAt: myt(TODAY, '20:00'),
      endedAt: null,
    });
    await sql('INSERT INTO prima.guard_phone_sessions (id, company_id, data) VALUES ($1, $2, $3), ($4, $5, $6)', [
      'gps-mine',
      'co-sasa',
      row('gps-mine', 'u-guard-sasa-1'),
      'gps-other',
      'co-sasa',
      row('gps-other', 'u-guard-sasa-2'),
    ]);
    assert.equal((await db.guardPhoneSession('gps-mine', 'u-guard-sasa-1'))?.userId, 'u-guard-sasa-1');
    // Another guard's session is not visible under the wall, even with its id.
    assert.equal(await db.guardPhoneSession('gps-other', 'u-guard-sasa-1'), undefined);
    assert.equal(await db.guardPhoneSession('gps-missing', 'u-guard-sasa-1'), undefined);
  });

  it('signs in a person with a linked extra post (staging 15 Dec 2026: permission denied on extra_post_shared)', async () => {
    const oid = 'efefefef-1515-1212-2026-151215121512';
    await assert.rejects(db.pool.query('SELECT prima.extra_post_shared($1)', [oid]), /permission denied/);
    for (const id of ['u-audit', 'u-it-ex2'])
      await sql(`UPDATE prima.users SET data = jsonb_set(data, '{entraOid}', to_jsonb($1::text)) WHERE id = $2`, [oid, id]);
    await sql(`INSERT INTO prima.extra_posts (id, data) VALUES ('xp-test', $1)`, [
      { id: 'xp-test', oid, userId: 'u-it-ex2', sameAsId: 'u-audit', status: 'linked' },
    ]);
    const post = (p?: string) => ({ headers: p ? { 'x-prima-post': p } : {} }) as never;
    assert.equal((await userForEntra(db, { oid, tid: 'x' } as never, post())).id, 'u-audit');
    assert.equal((await userForEntra(db, { oid, tid: 'x' } as never, post('u-it-ex2'))).id, 'u-it-ex2');
  });
});
