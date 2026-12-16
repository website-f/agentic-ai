// P203: the SQL Account connector's system sign-in in the seed's shape (packages/core/src/seed.ts), added the way P202 added
// the tender watcher (one audit entry). Run once in the prima-setup container (prima_owner): node - < this file.
'use strict';
const core = require('/app/packages/core/dist/index.js');
const { PgStore } = require('/app/apps/api/dist/src/pg-store.js');
const { Client } = require(require.resolve('pg', { paths: ['/app/apps/api'] }));
(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try {
    await c.query('BEGIN');
    await c.query("SELECT set_config('app.company_ids', '', true)");
    const [u] = (await c.query("SELECT data FROM prima.users WHERE id = 'u-sql-connector' FOR UPDATE")).rows;
    if (u) {
      if (u.data.integration !== 'sql_connector') throw new Error('u-sql-connector is taken by another account');
      await c.query('ROLLBACK');
      console.log('sql connector: already there');
      return;
    }
    const user = {
      id: 'u-sql-connector', name: 'SQL Account office connector',
      title: 'System: collects finished payments and receipts to post into SQL Account on the office PC, and reports back',
      role: 'pwvsb_officer', integration: 'sql_connector', companyIds: [], siteIds: [],
    };
    await c.query('INSERT INTO prima.users (id, data) VALUES ($1, $2)', [user.id, user]);
    await new PgStore(c).audit({
      at: core.fromMs(Date.now()), actor: 'Office SQL connector setup (P203)', companyId: null, action: 'STAGING_SYSTEM_ACCOUNT',
      entity: 'user', entityId: user.id,
      summary: 'SQL Account connector system sign-in added (seed shape); it sees a company only through lines the CEO gives it',
    });
    await c.query('COMMIT');
    console.log('sql connector: added');
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    console.error('sql connector: stopped:', e.message);
    process.exitCode = 1;
  } finally {
    await c.end();
  }
})();
