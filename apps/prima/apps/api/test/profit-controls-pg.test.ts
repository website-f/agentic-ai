// Profit controls (Fauzan, 28 Nov 2026) on PostgreSQL: the page reads for Finance, the CEO and the company manager, a
// reprice is proposed and approved on the contract record, and a client's extra work order is saved with its signed
// paper. No new table. Synthetic data only; the test resets the throwaway database.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;
const doc = (n: string) => ({
  kind: 'document' as const,
  name: `${n}.pdf`,
  data: `data:application/pdf;base64,${Buffer.from(`%PDF-1.4 ${n}`).toString('base64')}`,
});

describe('profit controls on PostgreSQL', () => {
  let db: Db;
  before(async () => {
    await resetDb(URL);
    db = new Db();
    await db.asUser('u-fd', (svc, u) =>
      svc.setSiteCostRates(u, {
        rates: { uniform: 50, equipment: 20, hostel_foreign: 150, transport_foreign: 80 },
        reason: 'Synthetic rates for the test',
      }),
    );
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  it('reads for Finance, the CEO and the company manager (own company only); others are refused', async () => {
    const fd = await db.asUser('u-fd', (svc, u) => svc.profitControls(u));
    assert.ok(fd.reprice.length > 0);
    const cm = await db.asUser('u-cm-sasa', (svc, u) => svc.profitControls(u));
    // The company manager cannot read the group cost rates here, so the check names them once as not set.
    assert.ok(cm.reprice.every((r) => r.companyId === 'co-sasa') && cm.reprice.length + cm.unchecked.contracts > 0);
    await db.asUser('u-fauzan', (svc, u) => svc.profitControls(u));
    await assert.rejects(
      db.asUser('u-pwvsb-hr', (svc, u) => svc.profitControls(u)),
      /profit controls/,
    );
  });

  it('keeps a reprice on the contract: the company manager proposes, the CEO approves', async () => {
    // The cost rates sit on the group Finance row, which the company wall shows to Finance and group leaders: the FD
    // sees the full check; the company manager proposes on it.
    const row = (await db.asUser('u-fd', (svc, u) => svc.profitControls(u))).reprice.find((r) => r.below && r.companyId === 'co-sasa')!;
    assert.ok(row);
    await db.asUser('u-cm-sasa', (svc, u) =>
      svc.profitControlAct(u, 'proposeReprice', {
        contractId: row.contractId,
        pct: Math.min(50, row.suggestedPct ?? 10),
        reason: 'Below cost after the check',
      }),
    );
    await assert.rejects(
      db.asUser('u-cm-sasa', (svc, u) =>
        svc.profitControlAct(u, 'decideReprice', { contractId: row.contractId, reason: 'Approve it myself please' }),
      ),
      /CEO/,
    );
    await db.asUser('u-fauzan', (svc, u) =>
      svc.profitControlAct(u, 'decideReprice', { contractId: row.contractId, approve: true, reason: 'Agreed: send the variation' }),
    );
    const after1 = (await db.asUser('u-fd', (svc, u) => svc.profitControls(u))).reprice.find((r) => r.contractId === row.contractId)!;
    assert.equal(after1.reprice!.decision!.approve, true);
  });

  it("saves a client's signed extra work order with its paper", async () => {
    const v = await db.asUser('u-cm-sasa', (svc, u) => svc.profitControls(u));
    const acct = v.clients.find((c) => c.siteIds.length)!;
    const month = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 7);
    await db.asUser('u-cm-sasa', (svc, u) =>
      svc.profitControlAct(u, 'addOrder', {
        accountId: acct.id,
        siteId: acct.siteIds[0],
        month,
        hours: 24,
        rate: 12,
        signer: 'Synthetic facility manager',
        proof: [doc('order')],
      }),
    );
    const row = await db.asUser('u-cm-sasa', (_svc, _u, store) => store.get('clientAccounts', acct.id));
    assert.equal(row!.extraOrders!.length, 1);
    assert.equal(row!.extraOrders![0].hours, 24);
  });
});
