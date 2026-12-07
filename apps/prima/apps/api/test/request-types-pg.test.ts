// Payment request types switch on PostgreSQL (Fauzan, 28 Nov 2026: "Let the button turn on by act director"). Before
// module request-types-v1 the types stay off; after it, only the ACT Director turns them on, everyone signed in reads
// the switch, and its history is never rewritten or deleted. Synthetic data only.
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
const NOW = myt('2026-11-28', '09:00');

async function admin(sql: string, params: unknown[] = []) {
  const c = new Client({ connectionString: URL });
  await c.connect();
  try {
    return await c.query(sql, params);
  } finally {
    await c.end();
  }
}
let db: Db;

describe('Payment request types switch (PostgreSQL)', () => {
  before(async () => {
    await resetDb(URL, NOW);
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  it('is off and not installed before the module; the ACT Director cannot switch it yet', async () => {
    const list = await db.asUser(
      'u-cm-sasa',
      (svc, u) => svc.financeRequests.list(u),
      () => NOW,
    );
    assert.deepEqual([list.typesOn, list.typesSwitch.installed, list.kinds.map((k) => k.id)], [false, false, ['general']]);
    await assert.rejects(
      db.asUser(
        'u-audit',
        (svc, u) => svc.financeRequests.setTypesSwitch(u, true, 'Checked the Teams forms.'),
        () => NOW,
      ),
      /request-types-v1/,
    );
  });

  it('after the module only the ACT Director turns it on; a company head then sees the types', async () => {
    await admin(readFileSync(resolve(__dirname, '../../../../db/modules/request-types-v1.sql'), 'utf8'));
    await assert.rejects(
      db.asUser(
        'u-fauzan',
        (svc, u) => svc.financeRequests.setTypesSwitch(u, true, 'Checked the Teams forms.'),
        () => NOW,
      ),
      /ACT Director/,
    );
    await db.asUser(
      'u-audit',
      (svc, u) => svc.financeRequests.setTypesSwitch(u, true, 'Checked all nine types against the Teams forms.'),
      () => NOW,
    );
    const list = await db.asUser(
      'u-cm-sasa',
      (svc, u) => svc.financeRequests.list(u),
      () => NOW,
    );
    assert.equal(list.typesOn, true);
    assert.ok(list.kinds.some((k) => k.id === 'jv_expense' && k.ceoOnly));
    // Loans go to the COO for the final approval (Fauzan, 2 Dec 2026), so they are not CEO-only.
    assert.ok(list.kinds.some((k) => k.id === 'loan_disbursement' && !k.ceoOnly));
    await db.asUser(
      'u-audit',
      (svc, u) => svc.financeRequests.setTypesSwitch(u, false, 'Holding while HR fixes the cleaner form.'),
      () => NOW,
    );
    const row = (await admin(`SELECT data FROM prima.request_type_switches`)).rows[0].data;
    assert.deepEqual(
      row.history.map((h: { on: boolean }) => h.on),
      [true, false],
    );
  });

  it('the database refuses a rewritten history, a delete, and a write by a company login', async () => {
    await assert.rejects(admin(`UPDATE prima.request_type_switches SET data = jsonb_set(data, '{history}', '[]')`), /never changed/);
    await assert.rejects(
      admin(`UPDATE prima.request_type_switches SET data = jsonb_set(data, '{history,0,reason}', '"edited"')`),
      /never changed/,
    );
    await assert.rejects(admin(`DELETE FROM prima.request_type_switches`), /never deleted/);
    const c = new Client({ connectionString: URL });
    await c.connect();
    try {
      await c.query('BEGIN');
      await c.query('SET LOCAL ROLE prima_app');
      await c.query(`SELECT set_config('app.user_id', 'u-cm-sasa', true), set_config('app.group_user', 'off', true)`);
      const r = await c.query(`UPDATE prima.request_type_switches SET data = jsonb_set(data, '{on}', 'true')`);
      assert.equal(r.rowCount, 0);
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM prima.request_type_switches`)).rows[0].n, 1);
      await c.query('ROLLBACK');
    } finally {
      await c.end();
    }
  });
});
