// Site runbooks for CMS on PostgreSQL (Fauzan, 2 Dec 2026: "Built"; rule CMS-RUNBOOK). Synthetic data on the throwaway
// test database.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client } from 'pg';
import { myt, type PrimaService, type User } from '@prima/core';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;
const NOW = myt('2026-11-02', '10:00');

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

describe('Site runbooks (PostgreSQL)', () => {
  let db: Db;
  const as = <R>(id: string, fn: (svc: PrimaService, u: User) => Promise<R>) => db.asUser(id, fn, () => NOW);
  const entries = [
    {
      event: 'INTRUSION',
      steps: ['Send the site device to check the zone with a photo', 'Call the company PIC'],
      maxLevel: 'alert',
      cmsCallsAuthorities: false,
    },
    { event: 'GENERAL', steps: ['Instructions only for routine checks'], maxLevel: 'instruction' },
  ];

  before(async () => {
    await resetDb(URL, NOW);
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  it('before the module CMS still sends; after it the OM writes, the company manager approves, CMS stays within it', async () => {
    const siteId = await as('u-dev-sasa-001', async (_svc, u) => u.siteIds[0]);
    const view = await as('u-om-klang', (svc, u) => svc.siteRunbook(u, siteId));
    assert.equal(view.installed, false);
    await assert.rejects(
      as('u-om-klang', (svc, u) => svc.siteRunbookAct(u, siteId, { op: 'send', entries })),
      /not (installed|switched on)/,
    );
    const free = await as('u-cms-head', (svc, u) =>
      svc.sendDispatch(u, {
        siteId,
        level: 'alert',
        title: 'Check the gate',
        message: 'Check the main gate and send a photo.',
        proof: 'photo',
      }),
    );
    assert.equal(free.runbook, null);

    await admin(mod('site-runbooks-v1.sql'));
    await admin(mod('site-runbooks-v1.sql'));
    const sent = (await as('u-om-klang', (svc, u) => svc.siteRunbookAct(u, siteId, { op: 'send', entries }))) as {
      draft: { writtenAt: string };
    };
    const writtenAt = sent.draft.writtenAt;
    await assert.rejects(
      as('u-om-klang', (svc, u) => svc.siteRunbookAct(u, siteId, { op: 'approve', comment: 'Mine (synthetic)', writtenAt })),
    );
    await as('u-cm-sasa', (svc, u) =>
      svc.siteRunbookAct(u, siteId, { op: 'approve', comment: 'Agreed with the client (synthetic)', writtenAt }),
    );
    await assert.rejects(
      as('u-cms-head', (svc, u) =>
        svc.sendDispatch(u, {
          siteId,
          level: 'alert',
          title: 'Check the gate',
          message: 'Check the main gate and send a photo.',
          proof: 'photo',
        }),
      ),
      /allows up to an instruction/,
    );
    const d = await as('u-cms-head', (svc, u) =>
      svc.sendDispatch(u, {
        siteId,
        level: 'instruction',
        title: 'Gate check',
        message: 'Walk past the main gate on the next round.',
        proof: 'none',
      }),
    );
    assert.deepEqual(d.runbook, { version: 1, event: 'GENERAL' });
    const board = await as('u-cms-head', (svc, u) => svc.cmsDispatches(u));
    assert.equal(board.runbooks!.find((r) => r.siteId === siteId)!.version, 1);

    // Another company's manager cannot read the row; the database refuses an approval by the writer and any DELETE.
    const other = await db.asUser(
      'u-cm-arsh',
      async (_svc, _u, store) => store.get('siteRunbooks', `rbk-${siteId}`),
      () => NOW,
    );
    assert.equal(other ?? null, null);
    await assert.rejects(
      admin(
        `INSERT INTO prima.site_runbooks (id, company_id, data) VALUES ('rbk-x', 'co-sasa', '{"id":"rbk-x","siteId":"x","companyId":"co-sasa","approved":{"version":1,"entries":[],"comment":"self ok","writtenBy":{"userId":"u-a"},"approvedBy":{"userId":"u-a"}}}')`,
      ),
    );
    const del = (await admin(`SELECT has_table_privilege('prima_app', 'prima.site_runbooks', 'DELETE') AS d`)).rows[0].d;
    assert.equal(del, false);
  });
});
