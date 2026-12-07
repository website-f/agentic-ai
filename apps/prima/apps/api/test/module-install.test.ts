import assert from 'node:assert/strict';
import { it, afterEach, mock } from 'node:test';
import * as catalog from '../src/release-catalog';
import * as manual from '../src/it-manual-readiness';
import * as operations from '../src/it-operations-readiness';
import { installSelectedModule } from '../src/module-install';
import { releaseArtifact } from '../src/release-artifact';
afterEach(() => mock.restoreAll());
function fixture(o: { present?: boolean; owner?: boolean; base?: boolean; ready?: boolean; failAfter?: boolean } = {}) {
  let wrote = false;
  const calls: string[] = [];
  mock.method(manual, 'itManualProblems', async () => []);
  mock.method(operations, 'itOperationsProblems', async () => []);
  mock.method(catalog, 'moduleCatalogProblems', async () => (o.ready === false || (wrote && o.failAfter) ? ['BAD'] : []));
  const a = releaseArtifact();
  return {
    a,
    calls,
    c: {
      query: async (sql: string) => {
        calls.push(sql);
        if (sql.includes('CREATE TABLE prima.it_metric_streams')) wrote = true;
        if (sql.includes('AS allowed')) return { rows: [{ allowed: o.owner !== false }] };
        if (sql.startsWith('SELECT migration_sha256'))
          return { rows: [{ migration_sha256: o.base === false ? 'bad' : a.manifest.base.sha256 }] };
        if (sql.includes(' AS present')) return { rows: [{ present: o.present === true }] };
        return { rows: [] };
      },
    } as never,
    input: {
      id: 'metrics' as const,
      releaseSha256: a.sha256,
      moduleSha256: a.manifest.modules.find((x) => x.id === 'metrics')!.sha256,
      confirm: 'INSTALL_SELECTED_MODULE',
    },
  };
}
it('exact selected absent module runs once within owner transaction then verifies before commit', async () => {
  const f = fixture();
  assert.equal((await installSelectedModule(f.c, f.input)).status, 'installed');
  assert.equal(f.calls[0], 'BEGIN');
  assert.equal(f.calls.at(-1), 'COMMIT');
  assert.equal(f.calls.filter((x) => x.includes('CREATE TABLE prima.it_metric_streams')).length, 1);
  assert.ok(!f.calls.some((x) => /PASSWORD|TRUNCATE|db-setup/.test(x)));
});
it('exact complete repeated installation is a no-write verified skip', async () => {
  const f = fixture({ present: true });
  assert.equal((await installSelectedModule(f.c, f.input)).status, 'already_installed');
  assert.equal(f.calls.at(-1), 'ROLLBACK');
  assert.ok(!f.calls.some((x) => x.includes('CREATE TABLE')));
});
it('partial/drifted module, missingbase orwrongowner refuses withoutDDL', async () => {
  for (const o of [{ present: true, ready: false }, { base: false }, { owner: false }]) {
    mock.restoreAll();
    const f = fixture(o);
    await assert.rejects(installSelectedModule(f.c, f.input));
    assert.ok(!f.calls.some((x) => x.includes('CREATE TABLE')));
    assert.equal(f.calls.at(-1), 'ROLLBACK');
  }
});
it('failed postcheck rolls back installed DDL, never stampssuccess', async () => {
  const f = fixture({ failAfter: true });
  await assert.rejects(installSelectedModule(f.c, f.input));
  assert.equal(f.calls.at(-1), 'ROLLBACK');
  assert.ok(!f.calls.includes('COMMIT'));
});
it('missing orwrong exact confirmation/hash refuses before database access', async () => {
  const f = fixture();
  await assert.rejects(installSelectedModule(f.c, { ...f.input, confirm: 'yes' }));
  await assert.rejects(installSelectedModule(f.c, { ...f.input, moduleSha256: '0'.repeat(64) }));
  assert.deepEqual(f.calls, []);
});
it('lost COMMIT response is reported as unconfirmed, never falsely as rollback proof', async () => {
  const f = fixture();
  const c = f.c as unknown as { query: (sql: string) => Promise<unknown> };
  const query = c.query;
  c.query = async (sql) => {
    if (sql === 'COMMIT') throw Error('synthetic lost response');
    return query(sql);
  };
  await assert.rejects(installSelectedModule(f.c, f.input), /outcome is unconfirmed; inspect exact catalog/);
});
