/** Real restricted PostgreSQL service/transaction coverage, disposable localhost only; no live cleanup. */
import assert from 'node:assert/strict';
import { before, after, it } from 'node:test';
import { Client, type PoolClient } from 'pg';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ItCleanupService, cleanupHash, type User } from '@prima/core';
import { PgStore } from '../src/pg-store';
import { migrationSql } from '../src/schema';
const BASE = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(BASE).hostname)) throw Error('Disposable localhost PostgreSQL only');
const DB = 'prima_cleanup_service_test',
  OWNER = 'prima_cleanup_service_owner';
const url = new URL(BASE);
url.pathname = '/' + DB;
url.username = OWNER;
url.password = 'synthetic-local-only';
const connect = async (cs = url.toString()) => {
  const c = new Client({ connectionString: cs });
  await c.connect();
  return c;
};
const clock = () => new Date(Date.now() + 8 * 3600000).toISOString().replace('Z', '+08:00');
const mod = (name: string) =>
  readFileSync(resolve(process.cwd(), process.cwd().endsWith('/apps/api') ? '../../db/modules/' + name : 'db/modules/' + name), 'utf8');
const asset = (id: string) => ({
  id,
  tag: 'SYN-' + id,
  serial: 'SER-' + id,
  kind: 'LAPTOP',
  model: 'Synthetic training only',
  ownerId: 'merdeka',
  assignedTo: null,
  location: 'Synthetic lab',
  boughtOn: '',
  warrantyTo: null,
  status: 'spare',
  lastCheckedOn: null,
  purchaseId: null,
  maintenance: [],
  nextServiceOn: null,
  disposal: null,
  manual: {
    kind: 'asset',
    companyId: 'merdeka',
    unitLabel: '',
    version: 1,
    state: 'recorded',
    connection: 'not_connected',
    receipts: [],
    provenance: 'existing_stock',
    createdById: 'creator',
    createdAt: new Date().toISOString(),
  },
});
async function as<T>(uid: string, fn: (s: ItCleanupService, u: User, store: PgStore, c: Client) => Promise<T>) {
  const c = await connect();
  try {
    await c.query('BEGIN');
    await c.query('SET LOCAL ROLE prima_app');
    await c.query(
      "SELECT set_config('app.user_id',$1,true),set_config('app.company_ids','merdeka',true),set_config('app.walls','asset_read,asset_write,act,offboard',true)",
      [uid],
    );
    const store = new PgStore(c as unknown as PoolClient),
      u = (await store.get('users', uid))!;
    const value = await fn(new ItCleanupService(store, clock), u, store, c);
    await c.query('COMMIT');
    return value;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    await c.end();
  }
}
async function createRoot() {
  const row = asset('asset-' + randomUUID()),
    c = await connect();
  try {
    await c.query('INSERT INTO prima.it_assets(id,data)VALUES($1,$2)', [row.id, row]);
  } finally {
    await c.end();
  }
  return row;
}
const input = (r: ReturnType<typeof asset>) => ({
  requestId: randomUUID(),
  kind: 'asset',
  recordId: r.id,
  expectedHash: cleanupHash(r),
  originSummary: 'Original documented synthetic-only training fixture',
  originProof: 'Synthetic origin document TEST-LOCAL',
});
async function nominate(r: ReturnType<typeof asset>) {
  const i = input(r),
    result = await as('staff', (s, u) => s.save(u, 'nominate', i));
  assert.equal(result.terminal, 'committed');
  return { i, result };
}
const decision = (id: string, version: number) => ({
  requestId: randomUUID(),
  nominationId: id,
  expectedVersion: version,
  classification: 'verified_demo',
  decision: 'archive',
  reason: 'Reviewed original documentary training-only evidence.',
  evidenceReviewed: true,
});
before(async () => {
  const a = await connect(BASE);
  try {
    await a.query(`DROP DATABASE IF EXISTS ${DB} WITH(FORCE)`);
    if (!(await a.query('SELECT 1 FROM pg_roles WHERE rolname=$1', [OWNER])).rowCount)
      await a.query(`CREATE ROLE ${OWNER} LOGIN CREATEDB CREATEROLE NOSUPERUSER NOBYPASSRLS PASSWORD 'synthetic-local-only'`);
    if ((await a.query("SELECT 1 FROM pg_roles WHERE rolname='prima_app'")).rowCount)
      await a.query(`GRANT prima_app TO ${OWNER} WITH ADMIN OPTION`);
    await a.query(`CREATE DATABASE ${DB} OWNER ${OWNER}`);
  } finally {
    await a.end();
  }
  const c = await connect();
  try {
    const role = (await c.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];
    assert.equal(role.rolsuper, false);
    assert.equal(role.rolbypassrls, false);
    await c.query(migrationSql());
    await c.query(`GRANT prima_app TO ${OWNER}`);
    for (const [id, itRole] of [
      ['creator', 'executive'],
      ['staff', 'executive'],
      ['lead', 'lead'],
      ['manager', 'manager'],
    ])
      await c.query('INSERT INTO prima.users(id,data)VALUES($1,$2)', [
        id,
        { id, name: id, title: 'Synthetic', role: 'pwvsb_officer', department: 'it', itRole, companyIds: ['merdeka'], siteIds: [] },
      ]);
    await c.query(mod('it-procurement-v1.sql'));
    await c.query(mod('rental-correction-v1.sql'));
    await c.query(mod('it-cleanup-v1.sql'));
  } finally {
    await c.end();
  }
});
after(async () => {
  const a = await connect(BASE);
  try {
    await a.query(`DROP DATABASE IF EXISTS ${DB} WITH(FORCE)`);
  } finally {
    await a.end();
  }
});
it('actual service commits MYT-clock nomination, independent archive, same-ID restore and durable recovery', async () => {
  const root = await createRoot(),
    { i, result } = await nominate(root);
  const replay = await as('staff', (s, u) => s.save(u, 'nominate', i));
  assert.equal(replay.recordId, result.recordId);
  const d = decision(result.recordId!, result.version!);
  const archived = await as('lead', (s, u) => s.save(u, 'decide', d));
  assert.equal(archived.terminal, 'committed');
  await as('lead', async (s, u, store) => {
    assert.equal(await store.itCleanupArchived('asset', root.id), true);
    assert.deepEqual(await store.get('itAssets', root.id), root);
    const a = (await store.list('itCleanupArchives', {})).find((a) => a.recordId === root.id)!;
    const r = await s.save(u, 'restore', {
      requestId: randomUUID(),
      nominationId: result.recordId,
      expectedVersion: archived.version,
      expectedArchiveVersion: a.version,
      expectedHash: a.recordHash,
      reason: 'Restore the same reviewed training record.',
    });
    assert.equal(r.terminal, 'committed');
    assert.equal(await store.itCleanupArchived('asset', root.id), false);
    assert.deepEqual(await store.get('itAssets', root.id), root);
  });
});
it('concurrent actual service decisions yield one archived winner and one durable rejection', async () => {
  const r = await createRoot(),
    { result } = await nominate(r);
  const outcomes = await Promise.all([
    as('lead', (s, u) => s.save(u, 'decide', decision(result.recordId!, result.version!))),
    as('lead', (s, u) => s.save(u, 'decide', decision(result.recordId!, result.version!))),
  ]);
  assert.equal(outcomes.filter((x) => x.terminal === 'committed').length, 1);
  assert.equal(outcomes.filter((x) => x.terminal === 'rejected').length, 1);
});
it('actual SQL transaction rolls back marker, decision, audit and receipt on storage failure', async () => {
  const root = await createRoot(),
    { result } = await nominate(root),
    d = decision(result.recordId!, result.version!);
  await assert.rejects(
    as('lead', async (s, u, store) => {
      store.audit = async () => {
        throw Error('Synthetic audit storage failure');
      };
      return s.save(u, 'decide', d);
    }),
    /outcome unavailable/,
  );
  await as('lead', async (_s, _u, store) => {
    assert.equal(await store.itCleanupArchived('asset', root.id), false);
    assert.equal((await store.get('itCleanupNominations', result.recordId!))?.status, 'pending');
    assert.equal(await store.get('itCleanupReceipts', `lead:${d.requestId}`), undefined);
  });
});
it('explicit abandon prevents a delayed service write and Manager never gains Lead authority', async () => {
  const root = await createRoot(),
    i = input(root);
  await as('staff', (s, u) => s.abandon(u, { requestId: i.requestId, kind: 'nominate' }));
  assert.equal((await as('staff', (s, u) => s.save(u, 'nominate', i))).terminal, 'rejected');
  const { result } = await nominate(root);
  assert.equal((await as('manager', (s, u) => s.save(u, 'decide', decision(result.recordId!, result.version!)))).terminal, 'rejected');
});
