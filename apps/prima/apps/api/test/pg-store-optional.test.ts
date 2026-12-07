import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { PoolClient } from 'pg';
import { PgStore } from '../src/pg-store';
for (const table of ['qmsFoundation', 'qmsRequirements', 'compProfiles', 'regRisks', 'regSettings'] as const) {
  it(`missing optional ${table} fails before querying absent relation`, async () => {
    const calls: string[] = [];
    // Office P148: one catalogue query per request answers every "is it installed" check (cached per store).
    const client = {
      query: async (sql: string) => {
        calls.push(sql);
        assert.match(sql, /^SELECT (to_regclass|c\.relname FROM pg_class)/);
        return sql.startsWith('SELECT to_regclass') ? { rows: [{ ok: false }] } : { rows: [] };
      },
    } as unknown as PoolClient;
    const store = new PgStore(client);
    await assert.rejects(() => store.list(table), /not (installed|switched on)/);
    await assert.rejects(() => store.get(table, 'x'), /not (installed|switched on)/);
    await assert.rejects(() => store.lock(table, 'x'), /not (installed|switched on)/);
    await assert.rejects(() => store.insert(table, { id: 'x' } as never), /not (installed|switched on)/);
    await assert.rejects(() => store.update(table, 'x', {}), /not (installed|switched on)/);
    assert.ok(calls.length >= 1 && calls.length <= 5);
  });
}
