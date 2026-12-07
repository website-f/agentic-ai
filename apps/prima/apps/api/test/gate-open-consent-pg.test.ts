// Prima Home gate opening with the company's signed consent, on PostgreSQL (Fauzan, 4 Dec 2026; rule
// GATE-OPEN-CONSENT; module gate-open-consent-v1). Synthetic data on the throwaway test database.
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
const NOW = myt('2026-12-05', '10:00');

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
const letter = {
  kind: 'document' as const,
  name: 'consent.pdf',
  data: `data:application/pdf;base64,${Buffer.from('synthetic signed letter').toString('base64')}`,
};

describe('Prima Home gate opening (PostgreSQL)', () => {
  let db: Db;
  const as = <R>(id: string, fn: (svc: PrimaService, u: User) => Promise<R>) => db.asUser(id, fn, () => NOW);

  before(async () => {
    await resetDb(URL, NOW);
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  it('is off before the module and by default after it; a confirmed letter opens only its sites; the log is write-once and walled', async () => {
    const siteId = await as('u-dev-sasa-001', async (_svc, u) => u.siteIds[0]);
    const companyId = await as('u-cm-sasa', async (_svc, u) => u.companyIds[0]);
    await admin('INSERT INTO prima.grants (id, company_id, data) VALUES ($1, $2, $3)', [
      'gr-ph-goc',
      companyId,
      {
        id: 'gr-ph-goc',
        userId: 'u-primahome-link',
        companyId,
        scope: 'monitor',
        basis: 'Synthetic link test only',
        validFrom: '2026-01-01',
        validTo: '2027-12-31',
      },
    ]);
    const ask = (clientRef: string) =>
      as('u-primahome-link', (svc, u) =>
        svc.primaHomeGateOpen(u, { siteId, gate: 'Main barrier', visitRef: 'visit-0001', askedBy: 'resident', clientRef }),
      );

    const before = await as('u-cm-sasa', (svc, u) => svc.gateOpening(u, companyId));
    assert.equal(before.installed, false);
    await assert.rejects(ask('ph-req-pg-0001'), /not switched on/);

    await admin(mod('gate-open-consent-v1.sql'));
    await admin(mod('gate-open-consent-v1.sql'));
    assert.equal((await ask('ph-req-pg-0002')).allowed, false);

    await as('u-ae-sasa', (svc, u) =>
      svc.gateOpeningAct(u, companyId, {
        op: 'record',
        siteIds: [siteId],
        signedBy: 'Synthetic Director',
        signedRole: 'Director',
        signedOn: '2026-12-01',
        proof: [letter],
      }),
    );
    const v = await as('u-cm-sasa', (svc, u) => svc.gateOpening(u, companyId));
    await as('u-cm-sasa', (svc, u) =>
      svc.gateOpeningAct(u, companyId, {
        op: 'confirm',
        comment: 'Checked against the letter (synthetic)',
        recordedAt: v.consent!.pending!.recordedAt,
      }),
    );
    const ok = await ask('ph-req-pg-0003');
    assert.equal(ok.allowed, true);
    assert.equal((await ask('ph-req-pg-0003')).resent, true);

    // CMS sees the log; another company's manager reads nothing of it.
    const cms = await as('u-cms-head', (svc, u) => svc.cmsGateOpenings(u));
    assert.ok(cms.rows.some((r) => r.id === ok.ref));
    const other = await db.asUser(
      'u-cm-arsh',
      async (_svc, _u, store) => store.list('gateOpenRequests', { companyId }),
      () => NOW,
    );
    assert.equal(other.length, 0);

    // The database refuses a letter confirmed by the person who recorded it, and any change or delete of the log.
    await assert.rejects(
      admin(
        `INSERT INTO prima.gate_open_consents (id, company_id, data) VALUES ('goc-co-x', 'co-x', '{"id":"goc-co-x","companyId":"co-x","active":{"version":1,"siteIds":["s"],"docIds":["d"],"comment":"self ok","recordedBy":{"userId":"u-a"},"confirmedBy":{"userId":"u-a"}}}')`,
      ),
    );
    const priv = (
      await admin(
        `SELECT has_table_privilege('prima_app', 'prima.gate_open_requests', 'UPDATE') AS u, has_table_privilege('prima_app', 'prima.gate_open_requests', 'DELETE') AS d, has_table_privilege('prima_app', 'prima.gate_open_consents', 'DELETE') AS cd`,
      )
    ).rows[0];
    assert.deepEqual(priv, { u: false, d: false, cd: false });
  });
});
