/** Restricted disposable localhost PostgreSQL only. Never cloud databases. */
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { before, after, describe, it } from 'node:test';
import { Client, type PoolClient } from 'pg';
import { HrItIntakeService, type User } from '@prima/core';
import { PgStore } from '../src/pg-store';
import { migrationSql } from '../src/schema';
import { hrItProblems } from '../src/hr-it-readiness';
const BASE = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test',
  source = new URL(BASE);
if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(source.hostname)) throw Error('Requires disposable localhost PostgreSQL');
const DB = 'prima_hr_it_rls_test',
  OWNER = 'prima_hr_it_owner_test',
  tenant = '11111111-1111-4111-8111-111111111111',
  oid = '22222222-2222-4222-8222-222222222222';
const url = new URL(BASE);
url.pathname = '/' + DB;
url.username = OWNER;
url.password = 'local-test-only';
const oldTenant = process.env.ENTRA_TENANT_ID;
async function connect(s: string) {
  const c = new Client({ connectionString: s });
  await c.connect();
  return c;
}
async function as<T>(id: string, fn: (c: Client) => Promise<T>) {
  const c = await connect(url.toString());
  try {
    await c.query('BEGIN');
    await c.query('SET LOCAL ROLE prima_app');
    await c.query(
      "SELECT set_config('app.user_id',$1,true),set_config('app.company_ids','co-a',true),set_config('app.hr_it_tenant',$2,true)",
      [id, tenant],
    );
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    await c.end();
  }
}
const rawUsers = [
  { id: 'hr', department: 'hr' },
  { id: 'staff', department: 'ops' },
  { id: 'other', department: 'ops' },
  { id: 'cos', leadership: 'cos' },
  { id: 'head', role: 'company_manager' },
  { id: 'admin', department: 'hr' },
  { id: 'lead', department: 'it', itRole: 'lead' },
  { id: 'mgr', department: 'it', itRole: 'manager' },
  { id: 'exec', department: 'it', itRole: 'executive' },
  { id: 'missing-role' },
  { id: 'closed', department: 'hr', accessClosedFrom: '2020-01-01' },
  { id: 'integration', department: 'hr', integration: { kind: 'synthetic' } },
];
const users = rawUsers.map((u) => ({ role: 'pwvsb_officer', name: u.id, companyIds: ['co-a'], siteIds: [], ...u }));
const now = () => new Date().toISOString();
async function save(actor: string, kind: any, input: any) {
  return as(actor, async (c) => {
    const st = new PgStore(c as unknown as PoolClient);
    return new HrItIntakeService(st, now).save((await st.get('users', actor)) as User, kind, input);
  });
}
async function request() {
  const result = await save('hr', 'request', {
    operationId: randomUUID(),
    workflow: 'onboard',
    subject: { kind: 'existing_user', id: 'staff' },
    companyId: 'co-a',
    proposedRole: 'guard',
    startOn: '2026-11-02',
    reason: 'Synthetic bounded coordination',
  });
  assert.equal(result.terminal, 'committed');
  return result.recordId!;
}
async function row(id: string) {
  return (await as('hr', (c) => c.query('SELECT data FROM prima.hr_it_requests WHERE id=$1', [id]))).rows[0].data;
}
const update = (c: Client, table: string, id: string, data: any) => c.query(`UPDATE prima.${table} SET data=$2 WHERE id=$1`, [id, data]);
const insert = (c: Client, t: string, r: any) => c.query(`INSERT INTO prima.${t}(id,data) VALUES($1,$2)`, [r.id, r]);
let id: string;
describe('HR IT intake restricted database boundaries', () => {
  before(async () => {
    process.env.ENTRA_TENANT_ID = tenant;
    const c = await connect(BASE);
    try {
      await c.query(`DROP DATABASE IF EXISTS ${DB} WITH(FORCE)`);
      if (!(await c.query('SELECT 1 FROM pg_roles WHERE rolname=$1', [OWNER])).rowCount)
        await c.query(`CREATE ROLE ${OWNER} LOGIN CREATEDB CREATEROLE PASSWORD 'local-test-only'`);
      if ((await c.query("SELECT 1 FROM pg_roles WHERE rolname='prima_app'")).rowCount)
        await c.query(`GRANT prima_app TO ${OWNER} WITH ADMIN OPTION`);
      await c.query(`CREATE DATABASE ${DB} OWNER ${OWNER}`);
    } finally {
      await c.end();
    }
    const a = await connect(url.toString());
    try {
      assert.equal((await a.query('SELECT rolsuper FROM pg_roles WHERE rolname=current_user')).rows[0].rolsuper, false);
      await a.query(migrationSql());
      await a.query(`GRANT prima_app TO ${OWNER}`);
      for (const u of users) await insert(a, 'users', u);
      await insert(a, 'companies', { id: 'co-a', name: 'Synthetic company' });
      for (const [kind, userId] of [
        ['company_head', 'head'],
        ['hr_administrator', 'admin'],
      ])
        await insert(a, 'hr_it_authority_mappings', {
          id: 'map-' + userId,
          kind,
          companyId: 'co-a',
          userId,
          version: 1,
          active: true,
          validFrom: '2026-01-01',
          validUntil: null,
          provenance: 'Synthetic administrative fixture',
        });
    } finally {
      await a.end();
    }
  });
  after(async () => {
    if (oldTenant === undefined) delete process.env.ENTRA_TENANT_ID;
    else process.env.ENTRA_TENANT_ID = oldTenant;
    const c = await connect(BASE);
    try {
      await c.query(`DROP DATABASE IF EXISTS ${DB} WITH(FORCE)`);
    } finally {
      await c.end();
    }
  });
  it('reviewed catalog works under non-superuser runtime role', async () => assert.deepEqual(await as('hr', hrItProblems), []));
  it('actual service creates one scoped request and concurrent retries return one receipt', async () => {
    const operationId = randomUUID(),
      input = {
        operationId,
        workflow: 'onboard',
        subject: { kind: 'existing_user', id: 'staff' },
        companyId: 'co-a',
        proposedRole: 'guard',
        startOn: '2026-11-02',
        reason: 'Synthetic bounded coordination',
      };
    const results = await Promise.all([save('hr', 'request', input), save('hr', 'request', input)]);
    assert.equal(results[0].terminal, 'committed');
    assert.equal(results[0].recordId, results[1].recordId);
    assert.deepEqual(results.map((x) => x.replayed).sort(), [false, true]);
    id = results[0].recordId!;
  });
  it('ordinary executives and unrelated staff cannot read request or fabricate self edits', async () => {
    for (const actor of ['exec', 'other', 'missing-role', 'closed', 'integration'])
      assert.equal((await as(actor, (c) => c.query('SELECT id FROM prima.hr_it_requests'))).rowCount, 0);
    assert.equal((await as('staff', (c) => c.query('SELECT id FROM prima.hr_it_requests'))).rowCount, 1);
    const r = await row(id);
    await assert.rejects(as('staff', (c) => update(c, 'hr_it_requests', id, { ...r, proposedRole: 'company_manager' })));
  });
  it('mapping table cannot be bootstrapped by app and admin versions cannot revive approval', async () => {
    await assert.rejects(as('mgr', (c) => insert(c, 'hr_it_authority_mappings', { id: 'fake' })));
    await assert.rejects(as('hr', (c) => c.query('UPDATE prima.hr_it_authority_mappings SET data=data||\'{"active":false}\'')));
    const a = await connect(url.toString());
    try {
      await a.query('BEGIN');
      await assert.rejects(a.query("UPDATE prima.hr_it_authority_mappings SET data=data||'{\"active\":false}' WHERE id='map-head'"));
    } finally {
      await a.query('ROLLBACK');
      await a.end();
    }
  });
  it('missing optional role fields cannot become NULL-authorized delegation writers', async () => {
    const d = {
      id: 'delegation:' + randomUUID(),
      requestId: id,
      targetKey: 'existing_user:staff',
      delegateId: 'exec',
      task: 'prepare_link_request',
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
      version: 1,
      status: 'requested',
      requestedById: 'missing-role',
      requestedAt: now(),
      approvedById: null,
      approvedAt: null,
      revokedById: null,
      revokedAt: null,
      reason: 'Synthetic request',
      note: '',
    };
    await assert.rejects(as('missing-role', (c) => insert(c, 'hr_it_delegations', d)));
  });
  it('collection-only delegation is visible to delegate but cannot write immutable technical identity', async () => {
    let r = await row(id);
    const d = await save('lead', 'delegation_request', {
      operationId: randomUUID(),
      id,
      expectedVersion: r.version,
      delegateId: 'exec',
      task: 'collect_identity_details',
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
      reason: 'Collect evidence only',
    });
    assert.equal(d.terminal, 'committed');
    assert.equal((await as('lead', (c) => c.query('SELECT id FROM prima.hr_it_delegations WHERE id=$1', [d.recordId]))).rowCount, 1);
    const approved = await save('mgr', 'delegation_decision', {
      operationId: randomUUID(),
      delegationId: d.recordId,
      expectedVersion: 1,
      decision: 'approve',
      note: 'Synthetic independent approval',
    });
    assert.equal(approved.terminal, 'committed');
    assert.equal((await as('exec', (c) => c.query('SELECT id FROM prima.hr_it_delegations WHERE id=$1', [d.recordId]))).rowCount, 1);
    r = await row(id);
    const result = await save('exec', 'technical', {
      operationId: randomUUID(),
      id,
      expectedVersion: r.version,
      tenantId: tenant,
      oid,
      upnLabel: 'test@example.invalid',
      evidenceRef: 'Synthetic reference',
      delegationId: d.recordId,
    });
    assert.equal(result.terminal, 'rejected');
  });
  it('exact-version distinct scope approvals and HR review remain readable through RLS', async () => {
    let r = await row(id);
    assert.equal(
      (
        await save('lead', 'technical', {
          operationId: randomUUID(),
          id,
          expectedVersion: r.version,
          tenantId: tenant,
          oid,
          upnLabel: 'test@example.invalid',
          evidenceRef: 'Synthetic reference',
          delegationId: null,
        })
      ).terminal,
      'committed',
    );
    r = await row(id);
    assert.equal((await save('hr', 'submit', { operationId: randomUUID(), id, expectedVersion: r.version })).terminal, 'committed');
    r = await row(id);
    for (const [actor, approvalKind] of [
      ['cos', 'cos'],
      ['head', 'company_head'],
    ])
      assert.equal(
        (
          await save(actor, 'scope_review', {
            operationId: randomUUID(),
            id,
            expectedVersion: r.version,
            approvalKind,
            decision: 'approve',
            note: 'Synthetic exact-scope review',
          })
        ).terminal,
        'committed',
      );
    assert.equal(
      (await save('admin', 'hr_review', { operationId: randomUUID(), id, expectedVersion: r.version, note: 'Synthetic handoff only' }))
        .terminal,
      'committed',
    );
    assert.equal((await as('admin', (c) => c.query("SELECT id FROM prima.hr_it_approvals WHERE data->>'requestId'=$1", [id]))).rowCount, 3);
  });
  it('approval immutable and wrong hash/sequence rejected by direct runtime SQL', async () => {
    const r = await row(id),
      ap = {
        id: 'approval:' + randomUUID(),
        requestId: id,
        version: r.version,
        hash: 'a'.repeat(64),
        kind: 'cos',
        actorId: 'cos',
        at: now(),
        decision: 'approve',
        note: 'Synthetic forged hash',
        sequence: 4,
        mappingId: null,
        mappingVersion: null,
      };
    await assert.rejects(as('cos', (c) => insert(c, 'hr_it_approvals', ap)));
    await assert.rejects(as('cos', (c) => c.query('UPDATE prima.hr_it_approvals SET data=data||\'{"decision":"return"}\'')));
  });
  it('owner receipts immutable and other owners cannot read them', async () => {
    assert.equal((await as('other', (c) => c.query('SELECT id FROM prima.hr_it_receipts'))).rowCount, 0);
    await assert.rejects(as('hr', (c) => c.query('DELETE FROM prima.hr_it_receipts')));
    await assert.rejects(as('hr', (c) => c.query('UPDATE prima.hr_it_receipts SET data=data||\'{"outcome":"rejected"}\'')));
  });
  it('readiness rejects missing guards and mapping write privilege', async () => {
    for (const sql of [
      'DROP TRIGGER hr_it_guard ON prima.hr_it_requests',
      'GRANT INSERT ON prima.hr_it_authority_mappings TO prima_app',
      'GRANT EXECUTE ON FUNCTION prima.hr_it_latest_approval(jsonb,text) TO prima_app',
      'ALTER TABLE prima.hr_it_requests DISABLE ROW LEVEL SECURITY',
    ]) {
      const a = await connect(url.toString());
      try {
        await a.query('BEGIN');
        await a.query(sql);
        assert.notDeepEqual(await hrItProblems(a), []);
      } finally {
        await a.query('ROLLBACK');
        await a.end();
      }
    }
  });
});
