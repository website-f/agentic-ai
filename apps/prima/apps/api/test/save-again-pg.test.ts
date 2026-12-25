// Agentic Office (P217). A row saved again as a whole, on PostgreSQL. 51 places do so (a face, a website, a legal
// point, a reporting line): it worked in the demo store and, on a real database, only the first time ("Something went
// wrong"), because the row carries its own id. Another id or company is still refused. Synthetic data only.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client } from 'pg';
import { myt } from '@prima/core';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;
const NOW = myt('2026-12-25', '10:00');

describe('A row saved again (PostgreSQL)', () => {
  let db: Db;
  const as = <T>(uid: string, fn: (svc: any, u: any, store: any) => Promise<T>) => db.asUser(uid, fn as never, () => NOW) as Promise<T>;
  before(async () => {
    await resetDb(URL, NOW);
    const c = new Client({ connectionString: URL });
    await c.connect();
    await c.query(readFileSync(resolve(__dirname, '../../../../db/modules/org-lines-v1.sql'), 'utf8'));
    await c.end();
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  it('the confidentiality rule, a legal point and a reporting line can each be saved a second time', async () => {
    for (const note of ['first', 'second']) {
      await as('u-it-mgr', (svc, u) => svc.acceptConfidentiality(u));
      const point = await as('u-fauzan', (svc, u) =>
        svc.updateHrLegalCheck(u, 'face-data', { status: 'in_review', directorId: null, note: `Asked the lawyer, ${note} time` }),
      );
      assert.ok(point);
      await as('u-it-mgr', (svc, u) => svc.org.setLine(u, { userId: 'u-it-ex1', managerId: 'u-it-mgr', reason: `Helps me, ${note}` }));
    }
    const rows = await as('u-fauzan', async (_svc, _u, store) => [
      (await store.get('hrLegalChecks', 'face-data')).history.length,
      (await store.get('orgLines', 'line-u-it-ex1')).reason,
    ]);
    assert.deepEqual(rows, [2, 'Helps me, second']);
  });

  it('another id or another company is refused, and nothing changes', async () => {
    const [id, companyId] = await as('u-fauzan', async (_svc, _u, store) => {
      const p = (await store.list('people', {})).find((x: { companyId?: string }) => x.companyId);
      return [p.id as string, p.companyId as string];
    });
    for (const patch of [{ id: 'someone-else' }, { companyId: 'co-other' }, { companyId: null }])
      await assert.rejects(
        as('u-fauzan', (_svc, _u, store) => store.update('people', id, patch)),
        /cannot be changed/,
      );
    const same = await as('u-fauzan', (_svc, _u, store) => store.update('people', id, { id, companyId }));
    assert.equal((same as { companyId: string }).companyId, companyId);
  });
});
