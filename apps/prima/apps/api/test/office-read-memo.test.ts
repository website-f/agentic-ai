// Agentic Office (P201, speed): the per-request read memo and the table-check cache (office-read-memo.ts).
// No database: a stand-in connection that records what is sent. The real store runs in every PG test.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PoolClient } from 'pg';
import { PgStore } from '../src/pg-store';
import { OfficeReadMemo, plainStoreRead, watchedClient } from '../src/office-read-memo';

function fakeClient(rows: () => unknown[]) {
  const sent: string[] = [];
  const client = {
    query: async (text: string | { text: string }) => {
      const sql = typeof text === 'string' ? text : text.text;
      sent.push(sql);
      if (sql.startsWith('SELECT to_regclass')) return { rows: [{ ok: true }], rowCount: 1 };
      if (sql.startsWith('SELECT data FROM')) return { rows: rows().map((data) => ({ data: structuredClone(data) })), rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
    release: () => undefined,
  };
  return { client: client as unknown as PoolClient, sent };
}

describe('Agentic Office read memo (P201)', () => {
  it('knows the store reads from anything that may write or change who is reading', () => {
    assert.equal(plainStoreRead('SELECT data FROM prima.grants'), true);
    assert.equal(plainStoreRead('SELECT data FROM prima.people WHERE company_id = ANY($1::text[])'), true);
    assert.equal(plainStoreRead(`SELECT data FROM prima.audit WHERE data @> $1::jsonb ORDER BY seq`), true);
    assert.equal(
      plainStoreRead(
        `SELECT data FROM prima.sites WHERE company_id = $1 AND coalesce(data->'entryRemoved', 'null'::jsonb) = 'null'::jsonb`,
      ),
      true,
    );
    assert.equal(plainStoreRead('SELECT to_regclass($1) IS NOT NULL AS ok'), true);
    for (const sql of [
      'INSERT INTO prima.grants (id, data) VALUES ($1, $2)',
      'UPDATE prima.users SET data = $2 WHERE id = $1',
      'DELETE FROM prima.grants WHERE id = $1',
      `SELECT set_config('app.company_ids', $1, true)`,
      'SET LOCAL ROLE prima_app',
      'SAVEPOINT unit',
      'RELEASE SAVEPOINT unit',
      'SELECT data FROM prima.users WHERE id = $1 FOR UPDATE',
      'SELECT data FROM prima.users WHERE id = prima.next_ref($1)',
      'SELECT prima.speak_up_next_number() AS n',
      'SELECT pg_advisory_xact_lock(hashtext($1))',
      'WITH x AS (DELETE FROM prima.grants RETURNING *) SELECT data FROM x',
      'SELECT data FROM prima.users; DELETE FROM prima.users',
    ])
      assert.equal(plainStoreRead(sql), false, sql);
    assert.equal(plainStoreRead(undefined), false);
  });

  it('P217: the two asks that only look do not count as a write', () => {
    assert.equal(plainStoreRead('SELECT r FROM prima.speak_up_meta() AS r'), true);
    assert.equal(
      plainStoreRead(`SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'prima' AND c.relname = ANY($1) AND c.relrowsecurity AND c.relforcerowsecurity`),
      true,
    );
    for (const sql of [
      'SELECT r FROM prima.speak_up_add($1) AS r',
      `SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'prima' AND c.relname = ANY($1); DELETE FROM prima.users`,
    ])
      assert.equal(plainStoreRead(sql), false, sql);
  });

  it('P217: a screen that only reads keeps every table until something is written', async () => {
    const { client, sent } = fakeClient(() => [{ id: 'r1' }]);
    const store = new PgStore(client);
    store.officeMemo.on = true;
    const reads = () => sent.filter((s) => s.startsWith('SELECT data FROM prima.pay_changes')).length;
    await store.list('payChanges');
    await store.list('payChanges');
    assert.equal(reads(), 2); // off: read each time, as before
    store.officeMemo.all = true;
    const a = await store.list('payChanges');
    const b = await store.list('payChanges');
    assert.equal(reads(), 3);
    assert.notEqual(a, b); // each caller its own list
    await client.query("SELECT set_config('app.company_ids', $1, true)");
    await (store as unknown as { client: PoolClient }).client.query("SELECT set_config('app.company_ids', $1, true)");
    await store.list('payChanges');
    assert.equal(reads(), 4); // who is reading may have changed: read again
  });

  it('reads a reference table once while nothing is written, each caller getting its own copy', async () => {
    const { client, sent } = fakeClient(() => [{ id: 'g1', userId: 'u1', companyIds: ['c1'] }]);
    const store = new PgStore(client);
    store.officeMemo.on = true;
    const a = await store.list('users');
    const b = await store.list('users');
    assert.equal(sent.filter((s) => s === 'SELECT data FROM prima.users').length, 1);
    assert.deepEqual(a, b);
    assert.notEqual(a[0], b[0]);
    (a[0] as unknown as { companyIds: string[] }).companyIds.push('c2');
    assert.deepEqual((await store.list('users'))[0], b[0], 'changing one result never changes another');
    // Grants: read once, a new list each time (sorting one never reorders another), the same rows.
    const g1 = await store.list('grants');
    const g2 = await store.list('grants');
    assert.equal(sent.filter((s) => s === 'SELECT data FROM prima.grants').length, 1);
    assert.notEqual(g1, g2);
    assert.equal(g1[0], g2[0]);
    // A different filter is its own read; a table outside the memo is always read.
    await store.list('grants', { userId: 'u1' } as never);
    await store.list('cases');
    await store.list('cases');
    assert.equal(sent.filter((s) => s.startsWith('SELECT data FROM prima.cases')).length, 2);
  });

  it('forgets everything after any write, lock, savepoint or change of reading rights', async () => {
    let version = 1;
    const { client, sent } = fakeClient(() => [{ id: 'g1', version }]);
    const store = new PgStore(client);
    store.officeMemo.on = true;
    assert.equal((await store.list('grants'))[0].id, 'g1');
    for (const write of [
      () => store.transaction(async () => undefined),
      () => (store as unknown as { client: PoolClient }).client.query(`SELECT set_config('app.walls', '', true)`),
      () => (store as unknown as { client: PoolClient }).client.query('UPDATE prima.grants SET data = data'),
    ]) {
      version++;
      await write();
      assert.equal(((await store.list('grants'))[0] as unknown as { version: number }).version, version);
    }
    assert.equal(sent.filter((s) => s === 'SELECT data FROM prima.grants').length, 4);
  });

  it('is off until switched on, so reads before the reading rights are set are never kept', async () => {
    const { client, sent } = fakeClient(() => [{ id: 'l1' }]);
    const store = new PgStore(client);
    await store.list('orgLines');
    await store.list('orgLines');
    assert.equal(sent.filter((s) => s === 'SELECT data FROM prima.org_lines').length, 2);
  });

  it('remembers a table that exists for the rest of the request, and asks again about a missing one', async () => {
    const { client, sent } = fakeClient(() => []);
    const store = new PgStore(client);
    assert.equal(await store.hasTable('cases'), true);
    assert.equal(await store.hasTable('cases'), true);
    assert.equal(sent.filter((s) => s.startsWith('SELECT to_regclass')).length, 1);
    await new PgStore(client).hasTable('cases');
    assert.equal(sent.filter((s) => s.startsWith('SELECT to_regclass')).length, 2, 'a new request asks again');
    let asked = 0;
    const missing = {
      query: async () => (asked++, { rows: [{ ok: false }], rowCount: 1 }),
    } as unknown as PoolClient;
    const m = new PgStore(missing);
    assert.equal(await m.hasTable('leaveRequests'), false);
    assert.equal(await m.hasTable('leaveRequests'), false);
    assert.equal(asked, 2);
  });

  it('a failed read is not kept', async () => {
    const memo = new OfficeReadMemo();
    memo.on = true;
    await assert.rejects(memo.read('SELECT data FROM prima.grants', [], async () => Promise.reject(new Error('down'))));
    assert.deepEqual(await memo.read('SELECT data FROM prima.grants', [], async () => [1]), [1]);
    const watched = watchedClient({ query: async () => ({ rows: [] }) } as unknown as PoolClient, memo);
    await watched.query('INSERT INTO prima.audit (seq, data) VALUES (1, $1)');
    assert.deepEqual(await memo.read('SELECT data FROM prima.grants', [], async () => [2]), [2]);
  });
});
