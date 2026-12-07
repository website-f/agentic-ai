// Site profit and loss (Fauzan, 27 Nov 2026) on PostgreSQL: before the proposed module is installed the statement still
// shows but entries and month close say not installed; once installed (here only, on the throwaway test database) the
// FD records an entry and closes a month, the rows sit behind the company wall and cannot be changed in place.
// Synthetic data only; the test resets the throwaway database.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { myt, type PrimaService, type Store, type User } from '@prima/core';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;
// A fixed day, not the real clock: a month can be closed only from the 10th of the next month, so a real-clock test
// failed on days 1 to 9 of every month.
const NOW = myt('2026-11-20', '10:00');
const clock = () => NOW;
const lastMonth = () => '2026-10';

describe('site profit and loss on PostgreSQL', () => {
  let db: Db;
  let owner: Client;
  const as = <R>(id: string, fn: (svc: PrimaService, u: User, store: Store) => Promise<R>) => db.asUser(id, fn, clock);
  before(async () => {
    await resetDb(URL, NOW);
    db = new Db();
    owner = new Client({ connectionString: URL });
    await owner.connect();
  });
  after(async () => {
    await owner.end();
    await db.onModuleDestroy();
  });

  it('not installed: the statement shows, entries and close say not installed', async () => {
    const v = await as('u-fd', (svc, u) => svc.sitePnl(u, lastMonth()));
    assert.equal(v.installed, false);
    assert.ok(v.sites.length > 0);
    const site = v.sites[0];
    await assert.rejects(
      as('u-fd', (svc, u) =>
        svc.addSitePnlEntry(u, {
          siteId: site.siteId,
          month: lastMonth(),
          kind: 'repairs',
          amount: 100,
          ref: 'PV-1',
          reason: 'Gate motor repaired',
        }),
      ),
      /not (installed|switched on)/,
    );
    await assert.rejects(
      as('u-fd', (svc, u) =>
        svc.closeSitePnlMonth(u, {
          outstandingChecked: true,
          companyId: site.companyId,
          month: lastMonth(),
          reason: 'Month closed in SQL Account',
        }),
      ),
      /not (installed|switched on)/,
    );
    assert.equal(v.canMarkTeam || v.canMarkCollection, false);
  });

  it('installed: entries and close work, the wall holds, rows cannot be changed', async () => {
    const moduleSql = readFileSync(resolve(__dirname, '../../../../db/modules/site-pnl-v1.sql'), 'utf8');
    await owner.query(moduleSql);
    await owner.query(moduleSql); // repeat-safe
    const v = await as('u-fd', (svc, u) => svc.sitePnl(u, lastMonth()));
    assert.equal(v.installed, true);
    const site = v.sites.find((s) => s.companyId === 'co-arsh') ?? v.sites[0];
    const e = await as('u-fd', (svc, u) =>
      svc.addSitePnlEntry(u, {
        siteId: site.siteId,
        month: lastMonth(),
        kind: 'client_deduction',
        amount: 250,
        ref: 'CN-1',
        reason: 'Client penalty for a late relief',
      }),
    );
    const after1 = await as('u-fd', (svc, u) => svc.sitePnl(u, lastMonth()));
    assert.equal(after1.sites.find((s) => s.siteId === site.siteId)!.entries.length, 1);
    await as('u-fd', (svc, u) =>
      svc.closeSitePnlMonth(u, {
        outstandingChecked: true,
        companyId: site.companyId,
        month: lastMonth(),
        reason: 'Month closed in SQL Account; outstanding items checked',
      }),
    );
    await assert.rejects(
      as('u-fd', (svc, u) =>
        svc.addSitePnlEntry(u, {
          siteId: site.siteId,
          month: lastMonth(),
          kind: 'repairs',
          amount: 10,
          ref: 'PV-2',
          reason: 'Late repair bill',
        }),
      ),
      /closed/,
    );
    const closed = await as('u-fd', (svc, u) => svc.sitePnl(u, lastMonth()));
    assert.ok(closed.sites.find((s) => s.siteId === site.siteId)!.closed);
    // Another company's manager does not see these rows.
    const other = site.companyId === 'co-sasa' ? 'u-cm-arsh' : 'u-cm-sasa';
    const seen = await as(other, (_svc, _u, store) => store.list('sitePnlEntries'));
    assert.equal(
      seen.some((r) => r.id === e.id),
      false,
    );
    // Team award check: Finance records the invoice paid on a private site (behind the same wall, insert only).
    const priv = v.sites.find(
      (s) => s.companyId === site.companyId && (v.team.find((t) => t.siteId === s.siteId)?.scopeNote ?? '').indexOf('Government') < 0,
    );
    if (priv) {
      const mark = await as('u-fd', (svc, u) =>
        svc.recordSiteTeamMark(u, {
          siteId: priv.siteId,
          kind: 'collection',
          month: lastMonth(),
          reason: 'Client paid in full this month',
          paid: true,
          receiptRef: 'OR-1',
        }),
      ).catch((e: Error) => e);
      if (!(mark instanceof Error)) {
        const again = await as('u-fd', (svc, u) => svc.sitePnl(u, lastMonth()));
        assert.equal(again.team.find((t) => t.siteId === priv.siteId)?.collection?.receiptRef, 'OR-1');
      } else assert.match(mark.message, /private-sector/);
    }
    // Model 4B hold on the group row: ACT verifies, the CEO lifts; a company manager who cannot read the group row sees it on.
    assert.equal((await as('u-fd', (svc, u) => svc.sitePnl(u, lastMonth()))).model4bHold.on, true);
    await as('u-act-mgr', (svc, u) =>
      svc.model4bHoldAct(u, { step: 'act_verified', ref: 'ACT-PG-1', reason: 'Synthetic: P1 controls tested on PostgreSQL' }),
    );
    await assert.rejects(
      as('u-cm-sasa', (svc, u) =>
        svc.model4bHoldAct(u, { step: 'lift', ref: 'AUTH-PG-1', reason: 'Synthetic: a manager tries to lift it' }),
      ),
      /CEO/,
    );
    await as('u-fauzan', (svc, u) =>
      svc.model4bHoldAct(u, { step: 'lift', ref: 'AUTH-PG-1', reason: 'Synthetic: written release after ACT verification' }),
    );
    assert.equal((await as('u-fauzan', (svc, u) => svc.sitePnl(u, lastMonth()))).model4bHold.on, false);
    // Attendance spot check by ACT on the closed month (register G2).
    await as('u-act-mgr', (svc, u) =>
      svc.recordSpotCheck(u, {
        siteId: site.siteId,
        month: lastMonth(),
        on: `${lastMonth()}-15`,
        seen: 1,
        expected: 2,
        ref: 'SPOT-PG-1',
        reason: 'Synthetic: one post empty',
      }),
    );
    const spotted = (await as('u-fd', (svc, u) => svc.sitePnl(u, lastMonth()))).team.find((t) => t.siteId === site.siteId);
    if (spotted) assert.equal(spotted.spotCheck?.seen, 1);
    for (const t of ['site_pnl_entries', 'site_pnl_closes', 'site_team_marks']) {
      const grants = await owner.query(
        "SELECT privilege_type FROM information_schema.role_table_grants WHERE table_schema='prima' AND table_name=$1 AND grantee='prima_app' ORDER BY 1",
        [t],
      );
      assert.deepEqual(
        grants.rows.map((r) => r.privilege_type),
        ['INSERT', 'SELECT'],
      );
    }
  });
});
