/** Disposable localhost PostgreSQL; included in the normal API CI glob. Never a live database. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { before, after, beforeEach, describe, it } from 'node:test';
import { Client, type PoolClient } from 'pg';
import { ItCorrectionService, type User } from '@prima/core';
import { PgStore } from '../src/pg-store';
import { migrationSql } from '../src/schema';
const canonical = (v: any): any =>
  Array.isArray(v)
    ? v.map(canonical)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, canonical(v[k])]),
        )
      : v;
const hash = (v: unknown) =>
  createHash('sha256')
    .update(JSON.stringify(canonical(v)))
    .digest('hex');
const sql = migrationSql();
const BASE = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
const DB = 'prima_correction_sql_test',
  OWNER = 'prima_correction_owner_test';
const adminUrl = new URL(BASE);
const url = new URL(BASE);
url.pathname = '/' + DB;
url.username = OWNER;
url.password = 'synthetic-local-only';
async function connection(cs: string) {
  const c = new Client({ connectionString: cs });
  await c.connect();
  return c;
}
const manual = (kind: string) => ({
  kind,
  companyId: 'co-a',
  personUserId: null,
  createdById: 'it-a',
  version: 1,
  state: 'recorded',
  connection: 'not_connected',
  receipts: [],
});
const asset = {
  id: 'asset',
  tag: 'TAG',
  serial: 'SERIAL-A',
  model: 'Old',
  location: 'Room',
  kind: 'LAPTOP',
  ownerId: 'co-a',
  boughtOn: '2026-01-01',
  warrantyTo: null,
  status: 'spare',
  assignedTo: null,
  manual: manual('asset'),
};
const system = {
  id: 'system',
  name: 'System',
  note: 'Note',
  kind: 'other',
  ownerId: 'ceo',
  owner: 'CEO',
  access: [],
  reviewedOn: null,
  manual: manual('system'),
};
const intake = {
  id: 'intake',
  kind: 'join',
  personName: 'Synthetic',
  jobTitle: 'Staff',
  ownerId: 'co-a',
  on: '2026-11-02',
  ownerStaffId: 'it-a',
  steps: [{ key: 'identity', doneAt: null, by: null }],
  manual: manual('intake'),
};
function corrected(row: any, patch: object, byId = 'it-a') {
  return {
    ...row,
    ...patch,
    correction: {
      version: (row.correction?.version ?? 0) + 1,
      at: new Date().toISOString(),
      byId,
      reason: 'Fix verified typo',
      requestId: '11111111-1111-4111-8111-111111111111',
      previousHash: hash(row),
    },
  };
}
async function asApp(fn: (c: Client) => Promise<unknown>, who = 'it-a') {
  const c = await connection(url.toString());
  try {
    await c.query('BEGIN');
    await c.query('SET LOCAL ROLE prima_app');
    await c.query("SELECT set_config('app.user_id',$1,true),set_config('app.company_ids','co-a',true)", [who]);
    return await fn(c);
  } finally {
    await c.query('ROLLBACK');
    await c.end();
  }
}
async function asCommitted<T>(fn: (c: Client) => Promise<T>) {
  const c = await connection(url.toString());
  try {
    await c.query('BEGIN');
    await c.query('SET LOCAL ROLE prima_app');
    await c.query("SELECT set_config('app.user_id','it-a',true),set_config('app.company_ids','co-a',true)");
    const result = await fn(c);
    await c.query('COMMIT');
    return result;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    await c.end();
  }
}
const update = (c: Client, table: string, row: any) => c.query(`UPDATE prima.${table} SET data=$2 WHERE id=$1`, [row.id, row]);
describe('actual correction SQL on isolated non-superuser owner database', () => {
  before(async () => {
    assert.ok(['localhost', '127.0.0.1', '::1', '[::1]'].includes(adminUrl.hostname), 'Local disposable PostgreSQL only');
    const a = await connection(BASE);
    try {
      await a.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
      if (!(await a.query('SELECT 1 FROM pg_roles WHERE rolname=$1', [OWNER])).rowCount)
        await a.query(`CREATE ROLE ${OWNER} LOGIN CREATEDB CREATEROLE NOSUPERUSER NOBYPASSRLS PASSWORD 'synthetic-local-only'`);
      if ((await a.query("SELECT 1 FROM pg_roles WHERE rolname='prima_app'")).rowCount)
        await a.query(`GRANT prima_app TO ${OWNER} WITH ADMIN OPTION`);
      await a.query(`CREATE DATABASE ${DB} OWNER ${OWNER}`);
    } finally {
      await a.end();
    }
    const c = await connection(url.toString());
    try {
      await c.query(sql);
      await c.query(`GRANT prima_app TO ${OWNER}`);
      for (const id of ['it-a', 'it-b', 'lead', 'outsider'])
        await c.query('INSERT INTO prima.users(id,data) VALUES($1,$2)', [
          id,
          {
            id,
            name: id,
            role: 'pwvsb_officer',
            department: 'it',
            itRole: id === 'lead' ? 'lead' : 'executive',
            companyIds: id === 'outsider' ? [] : ['co-a'],
          },
        ]);
      await c.query('INSERT INTO prima.companies(id,data) VALUES($1,$2)', ['co-a', { id: 'co-a', name: 'Synthetic' }]);
    } finally {
      await c.end();
    }
  });
  beforeEach(async () => {
    const c = await connection(url.toString());
    try {
      await c.query('TRUNCATE prima.it_assets,prima.it_accounts,prima.it_onboarding,prima.it_manual_receipts');
      for (const [t, r] of [
        ['it_assets', asset],
        ['it_accounts', system],
        ['it_onboarding', intake],
      ] as const)
        await c.query(`INSERT INTO prima.${t}(id,data) VALUES($1,$2)`, [r.id, r]);
    } finally {
      await c.end();
    }
  });
  after(async () => {
    const c = await connection(BASE);
    try {
      await c.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    } finally {
      await c.end();
    }
  });
  it('production-style MYT service clock stores normalized UTC correction evidence', async () => {
    await asApp(async (c) => {
      const store = new PgStore(c as unknown as PoolClient);
      const actor = (await store.get('users', 'it-a')) as User;
      const myt = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().replace('Z', '+08:00');
      const service = new ItCorrectionService(store, () => myt);
      const result = await service.save(actor, 'asset', {
        requestId: '22222222-2222-4222-8222-222222222222',
        id: asset.id,
        expectedHash: hash(asset),
        reason: 'Verify production clock',
        serial: asset.serial,
        model: 'Clock verified',
        location: asset.location,
        warrantyTo: null,
      });
      assert.equal(result.terminal, 'committed');
      const saved = await store.get('itAssets', asset.id);
      assert.equal(saved?.correction?.at, new Date(myt).toISOString());
    });
  });
  for (const ownerId of ['unlinked', 'pwvsb', 'merdeka', 'goodwill', 'sasateam', 'pgl'])
    it('service commits ' + ownerId + ' correction, null-company audit and immutable receipt', async () => {
      const row = { ...asset, ownerId, manual: { ...asset.manual, companyId: ownerId === 'unlinked' ? null : ownerId } };
      const a = await connection(url.toString());
      try {
        await update(a, 'it_assets', row);
        await a.query(`UPDATE prima.users SET data=jsonb_set(data,'{companyIds}',$1::jsonb) WHERE id='it-a'`, [
          JSON.stringify(['co-a', ...(ownerId === 'unlinked' ? [] : [ownerId])]),
        ]);
      } finally {
        await a.end();
      }
      await asApp(async (c) => {
        const store = new PgStore(c as unknown as PoolClient),
          actor = (await store.get('users', 'it-a')) as User,
          service = new ItCorrectionService(store, () => new Date().toISOString());
        const requestId = '33333333-3333-4333-8333-333333333333';
        const result = await service.save(actor, 'asset', {
          requestId,
          id: asset.id,
          expectedHash: hash(row),
          reason: 'Verify retained source',
          serial: row.serial,
          model: 'Verified centrally',
          location: row.location,
          warrantyTo: null,
        });
        assert.equal(result.terminal, 'committed');
        assert.equal((await store.get('itManualReceipts', 'it-a:' + requestId))?.outcome, 'committed');
        const audits = (
          await c.query(`SELECT company_id,data FROM prima.audit WHERE data->>'action'='it.correction.asset' AND data->>'entityId'=$1`, [
            asset.id,
          ])
        ).rows;
        assert.equal(audits.length, 1);
        assert.equal(audits[0].company_id, null);
        assert.equal(audits[0].data.companyId, null);
      });
    });
  it('binds canonical nested old JSON and accepts exact changes with version increment', async () => {
    await asApp(async (c) => {
      const first = corrected(asset, { model: 'Verified' });
      assert.equal((await update(c, 'it_assets', first)).rowCount, 1);
      assert.equal((await update(c, 'it_assets', corrected(first, { location: 'Room Two' }))).rowCount, 1);
    });
  });
  for (const [name, patch] of [
    ['company', { ownerId: 'other' }],
    ['status', { status: 'disposed' }],
    ['provenance', { manual: { ...asset.manual, createdById: 'it-b' } }],
    ['invalid date', { warrantyTo: '2026-02-30' }],
    ['credentials', { model: 'password=bad' }],
  ] as const)
    it('rejects ' + name, async () => {
      await assert.rejects(asApp((c) => update(c, 'it_assets', corrected(asset, patch))));
    });
  for (const [name, patch] of [
    ['old hash', { previousHash: 'a'.repeat(64) }],
    ['skipped version', { version: 2 }],
    ['wrong actor', { byId: 'it-b' }],
    ['extra metadata', { extra: true }],
    ['no reason', { reason: '' }],
  ] as const)
    it('rejects correction ' + name, async () => {
      const row = corrected(asset, { model: 'New' });
      Object.assign(row.correction, patch);
      await assert.rejects(asApp((c) => update(c, 'it_assets', row)));
    });
  it('rejects correction null and hidden terminal changes without metadata update', async () => {
    await assert.rejects(asApp((c) => update(c, 'it_assets', { ...asset, correction: null, model: 'Bad' })));
    await assert.rejects(
      asApp(async (c) => {
        const row = corrected(asset, { model: 'New' });
        await update(c, 'it_assets', row);
        await update(c, 'it_assets', { ...row, model: 'Another' });
      }),
    );
  });
  it('requires actual company membership even with forged company setting', async () => {
    await assert.rejects(asApp((c) => update(c, 'it_assets', corrected(asset, { model: 'New' }, 'outsider')), 'outsider'));
  });
  it('central employers require explicit current actor grants, not a fabricated company row', async () => {
    const row = { ...asset, ownerId: 'pwvsb' };
    const c = await connection(url.toString());
    try {
      await update(c, 'it_assets', row);
    } finally {
      await c.end();
    }
    await assert.rejects(asApp((c) => update(c, 'it_assets', corrected(row, { model: 'New' }))));
    const a = await connection(url.toString());
    try {
      await a.query(`UPDATE prima.users SET data=jsonb_set(data,'{companyIds}','["co-a","pwvsb"]') WHERE id='it-a'`);
    } finally {
      await a.end();
    }
    await asApp((c) => update(c, 'it_assets', corrected(row, { model: 'New' })));
  });
  it('system creator or lead only; intake assignee or lead only', async () => {
    for (const [table, row, patch] of [
      ['it_accounts', system, { note: 'Correct note' }],
      ['it_onboarding', intake, { jobTitle: 'Correct title' }],
    ] as const) {
      await assert.rejects(asApp((c) => update(c, table, corrected(row, patch, 'it-b')), 'it-b'));
      await asApp((c) => update(c, table, corrected(row, patch, 'lead')), 'lead');
    }
  });
  it('blocks reviewed rename but permits descriptive note', async () => {
    const row = { ...system, reviewedOn: '2026-11-01' };
    const c = await connection(url.toString());
    try {
      await update(c, 'it_accounts', row);
    } finally {
      await c.end();
    }
    await assert.rejects(asApp((c) => update(c, 'it_accounts', corrected(row, { name: 'Rename' }))));
    await asApp((c) => update(c, 'it_accounts', corrected(row, { note: 'Correct note' })));
  });
  it('blocks completed intake and linked name change', async () => {
    for (const row of [
      { ...intake, steps: [{ key: 'identity', doneAt: '2026-11-01', by: 'Person' }] },
      { ...intake, manual: { ...intake.manual, personUserId: 'it-a' } },
    ]) {
      const c = await connection(url.toString());
      try {
        await update(c, 'it_onboarding', row);
      } finally {
        await c.end();
      }
      await assert.rejects(asApp((c) => update(c, 'it_onboarding', corrected(row, { personName: 'Other name' }))));
    }
  });
  it('normalizes full-width ASCII serial collisions and rejects ambiguous Unicode', async () => {
    const c = await connection(url.toString());
    try {
      await c.query('INSERT INTO prima.it_assets(id,data) VALUES($1,$2)', ['other', { ...asset, id: 'other', serial: 'DUPLICATE' }]);
    } finally {
      await c.end();
    }
    await assert.rejects(asApp((c) => update(c, 'it_assets', corrected(asset, { serial: 'ＤＵＰＬＩＣＡＴＥ' }))));
    await assert.rejects(asApp((c) => update(c, 'it_assets', corrected(asset, { serial: 'Aß' }))));
    await asApp((c) => update(c, 'it_assets', corrected(asset, { serial: '' })));
  });
  it('two committed connections with the same source hash produce one correction and one rejected receipt', async () => {
    const ids = ['44444444-4444-4444-8444-444444444444', '55555555-5555-4555-8555-555555555555'];
    const outcomes = await Promise.all(
      ids.map((requestId, index) =>
        asCommitted(async (c) => {
          const store = new PgStore(c as unknown as PoolClient),
            actor = (await store.get('users', 'it-a')) as User;
          return new ItCorrectionService(store, () => new Date().toISOString()).save(actor, 'asset', {
            requestId,
            id: asset.id,
            expectedHash: hash(asset),
            reason: 'Concurrent verified correction',
            serial: asset.serial,
            model: 'Concurrent ' + index,
            location: asset.location,
            warrantyTo: null,
          });
        }),
      ),
    );
    assert.deepEqual(outcomes.map((o) => o.terminal).sort(), ['committed', 'rejected']);
    await asApp(async (c) => {
      const store = new PgStore(c as unknown as PoolClient);
      assert.equal((await store.get('itAssets', asset.id))?.correction?.version, 1);
      const receipts = await Promise.all(ids.map((id) => store.get('itManualReceipts', 'it-a:' + id)));
      assert.deepEqual(receipts.map((r) => r?.outcome).sort(), ['committed', 'rejected']);
    });
  });
  it('injected audit failure rolls back the record and leaves no terminal receipt, even when outer transaction commits', async () => {
    class FailingAuditStore extends PgStore {
      override async audit(body: Parameters<PgStore['audit']>[0]): Promise<never> {
        await super.audit(body);
        throw Error('Synthetic audit failure after append');
      }
    }
    const requestId = '66666666-6666-4666-8666-666666666666';
    await asCommitted(async (c) => {
      const auditBefore = (await c.query('SELECT count(*)::int n FROM prima.audit')).rows[0].n;
      const store = new FailingAuditStore(c as unknown as PoolClient),
        actor = (await store.get('users', 'it-a')) as User;
      const service = new ItCorrectionService(store, () => new Date().toISOString());
      await assert.rejects(
        service.save(actor, 'asset', {
          requestId,
          id: asset.id,
          expectedHash: hash(asset),
          reason: 'Test atomic correction',
          serial: asset.serial,
          model: 'Must roll back',
          location: asset.location,
          warrantyTo: null,
        }),
        /outcome unavailable/,
      );
      assert.deepEqual(await store.get('itAssets', asset.id), asset);
      assert.equal(await store.get('itManualReceipts', 'it-a:' + requestId), undefined);
      assert.equal((await c.query('SELECT count(*)::int n FROM prima.audit')).rows[0].n, auditBefore);
    });
    await asApp(async (c) => {
      const store = new PgStore(c as unknown as PoolClient);
      assert.deepEqual(await store.get('itAssets', asset.id), asset);
      assert.equal(await store.get('itManualReceipts', 'it-a:' + requestId), undefined);
    });
  });
});
