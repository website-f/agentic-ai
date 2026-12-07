// Signed-in computers on PostgreSQL (Fauzan, 29 Nov 2026; rule WEB-IDLE-LOCK; module web-sessions-v1). Under the real
// walls: nothing is checked before the module runs; a tab's line starts, stays awake with use, locks when left; a
// person ends their own and the IT Manager ends another's with a reason. Synthetic data only.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client } from 'pg';
import { myt, type PrimaService, type User } from '@prima/core';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';
import { resetWebSessionsCache, webSessionGate, type AuthedRequest } from '../src/auth';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;
const TODAY = '2026-11-30';
const NOW = myt(TODAY, '10:00');
const TAB = 'wtab0000000000000000000001';
const req = (id: string, idle = 0) =>
  ({ headers: { 'x-prima-session': id, 'x-prima-idle': String(idle), 'x-prima-device': 'Windows · Edge' } }) as unknown as AuthedRequest;

describe('Signed-in computers (PostgreSQL)', () => {
  let db: Db;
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
  before(async () => {
    await resetDb(URL, myt(TODAY, '08:00'));
    resetWebSessionsCache();
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  it('checks nothing and refuses to sign out before the module runs', async () => {
    await webSessionGate(db, req(TAB), 'u-fin-t1-lead');
    assert.equal((await as('u-fin-t1-lead', (svc, u) => svc.webSessionsBoard(u, TAB))).installed, false);
    await assert.rejects(
      as('u-fin-t1-lead', (svc, u) => svc.endWebSession(u, TAB, '')),
      /not (set up|switched on)/,
    );
    await sql(readFileSync(resolve(__dirname, '../../../../db/modules/web-sessions-v1.sql'), 'utf8'));
    await sql(readFileSync(resolve(__dirname, '../../../../db/modules/web-sessions-v1.sql'), 'utf8'));
    resetWebSessionsCache();
    await db.onModuleDestroy();
    db = new Db();
  });

  it('starts a line, locks it after 60 minutes left alone for Finance, and refuses a copied id', async () => {
    const r = req(TAB);
    await webSessionGate(db, r, 'u-fin-t1-lead');
    assert.equal(r.webSessionId, TAB);
    const row = (await sql(`SELECT data FROM prima.web_sessions WHERE id = $1`, [TAB])).rows[0].data;
    assert.equal(row.userId, 'u-fin-t1-lead');
    assert.equal(row.label, 'Windows · Edge');
    await assert.rejects(webSessionGate(db, req(TAB), 'u-it-mgr'), /signed out/);
    await assert.rejects(webSessionGate(db, req(TAB, 61 * 60), 'u-fin-t1-lead'), /locked/);
    assert.equal((await sql(`SELECT data->>'endReason' AS r FROM prima.web_sessions WHERE id = $1`, [TAB])).rows[0].r, 'idle');
    await assert.rejects(webSessionGate(db, req(TAB), 'u-fin-t1-lead'), /locked|signed out/);
    await assert.rejects(webSessionGate(db, req('bad id'), 'u-fin-t1-lead'), /Reload/);
  });

  it('a person sees and ends their own; the IT Manager ends another with a reason, under the walls', async () => {
    const mine = 'wtab0000000000000000000002';
    const other = 'wtab0000000000000000000003';
    await webSessionGate(db, req(mine), 'u-fin-t1-lead');
    await webSessionGate(db, req(other), 'u-fin-t1-lead');
    const board = await as('u-fin-t1-lead', (svc, u) => svc.webSessionsBoard(u, mine));
    assert.equal(board.installed, true);
    assert.equal(board.mine.length, 2);
    assert.equal(board.others.length, 0);
    await as('u-it-mgr', (svc, u) => svc.webSessionsBoard(u)).then((b) => assert.ok(b.others.some((x) => x.id === other)));
    await assert.rejects(
      as('u-it-mgr', (svc, u) => svc.endWebSession(u, other, '')),
      /Say why/,
    );
    await as('u-it-mgr', (svc, u) => svc.endWebSession(u, other, 'Left open on the front desk PC'));
    await assert.rejects(webSessionGate(db, req(other), 'u-fin-t1-lead'), /another device/);
    assert.equal((await as('u-fin-t1-lead', (svc, u) => svc.endMyOtherWebSessions(u, mine))).ended, 0);
    await as('u-fin-t1-lead', (svc, u) => svc.endWebSession(u, mine, ''));
    await assert.rejects(webSessionGate(db, req(mine), 'u-fin-t1-lead'), /signed out/);
    const audit = await sql(`SELECT count(*)::int AS n FROM prima.audit_log WHERE data->>'action' = 'web_session.end'`).catch(() => ({
      rows: [{ n: -1 }],
    }));
    assert.ok(audit.rows[0].n !== 0);
  });
});
