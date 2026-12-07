// Guard duty marks on PostgreSQL (Fauzan, 3 Dec 2026: "Work run in prima need to be ready"; "Make it at all sites not
// just pilot"; rule OPS-DUTY-RUN). Synthetic data on the throwaway test database.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client } from 'pg';
import { myt, type PrimaService, type Store, type User } from '@prima/core';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;
const DAY = '2026-11-02';
const NOW = myt(DAY, '06:00');
const GUARD = 'u-guard-sasa-1';

async function admin(sql: string, params: unknown[] = []) {
  const c = new Client({ connectionString: URL });
  await c.connect();
  try {
    return await c.query(sql, params);
  } finally {
    await c.end();
  }
}
const mod = (f: string) => readFileSync(resolve(__dirname, `../../../../db/modules/${f}`), 'utf8');

describe('Guard duty marks (PostgreSQL)', () => {
  let db: Db;
  let now = NOW;
  const as = <R>(id: string, fn: (svc: PrimaService, u: User, store: Store) => Promise<R>) => db.asUser(id, fn, () => now);

  before(async () => {
    await resetDb(URL, NOW);
    await admin(mod('cleaning-ops-v1.sql'));
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  it('refuses marks before the module, then the guard marks once, the OM sees it, and nothing can be changed', async () => {
    const shift = await as(
      GUARD,
      async (_svc, u, store) =>
        (await store.list('shifts', { personId: u.personId! }))
          .filter((s) => s.date === DAY && s.status === 'published')
          .sort((a, b) => a.start.localeCompare(b.start))[0],
    );
    assert.ok(shift, 'the guard has a shift on the day');
    let om: string | null = null;
    for (const id of ['u-om-klang', 'u-om-kl', 'u-om-johor', 'u-om-penang']) {
      const a = await as(id, async (svc, u, store) => {
        const site = await store.get('sites', shift.siteId);
        return site ? svc.cleaning.access(u, site) : null;
      }).catch(() => null);
      if (a === 'manage') {
        om = id;
        break;
      }
    }
    assert.ok(om, 'an OM covers the site');
    await as(om!, (svc, u) => svc.duty.publishPosts(u, shift.siteId, DAY));
    now = shift.start;
    const mine = await as(GUARD, async (svc, u, store) => svc.duty.myDuties((await store.get('people', u.personId!))!));
    const d = mine.duties.find((x) => x.canMark)!;
    assert.ok(d);
    await assert.rejects(
      as(GUARD, async (svc, u, store) =>
        svc.duty.markDuty(u, (await store.get('people', u.personId!))!, { planId: d.planId, taskId: d.taskId, result: 'done' }),
      ),
      /not switched on|not installed/,
    );

    await admin(mod('duty-marks-v1.sql'));
    await admin(mod('duty-marks-v1.sql'));
    const r = await as(GUARD, async (svc, u, store) =>
      svc.duty.markDuty(u, (await store.get('people', u.personId!))!, { planId: d.planId, taskId: d.taskId, result: 'done' }),
    );
    assert.equal(r.ok, true);
    const view = await as(om!, (svc, u) => svc.duty.posts(u, shift.siteId, DAY));
    assert.equal(view.run.find((x) => x.taskId === d.taskId)?.state, 'done');

    // Another company's manager cannot read the mark; the app login cannot change or delete it; a not-done needs a reason.
    const other = await db.asUser(
      'u-cm-arsh',
      async (_svc, _u, store) => store.get('dutyMarks', `dmk-${d.taskId}`),
      () => now,
    );
    assert.equal(other ?? null, null);
    const priv = (
      await admin(
        `SELECT has_table_privilege('prima_app', 'prima.duty_marks', 'UPDATE') AS u, has_table_privilege('prima_app', 'prima.duty_marks', 'DELETE') AS d`,
      )
    ).rows[0];
    assert.deepEqual([priv.u, priv.d], [false, false]);
    await assert.rejects(
      admin(
        `INSERT INTO prima.duty_marks (id, company_id, data) VALUES ('dmk-t1', 'co-sasa', '{"id":"dmk-t1","taskId":"t1","companyId":"co-sasa","result":"not_done","note":""}')`,
      ),
    );
  });
});
