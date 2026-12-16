// P202: the tender watcher's system sign-in, as staging made it (ops/staging-tender-watcher/watcher-account.cjs: the
// same shape as the seed, one audit entry). Run once in the prima-setup container (prima_owner): node - < this file.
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
    const [u] = (await c.query("SELECT data FROM prima.users WHERE id = 'u-tender-watcher' FOR UPDATE")).rows;
    if (u) {
      if (u.data.integration !== 'tender_watcher') throw new Error('u-tender-watcher is taken by another account');
      await c.query('ROLLBACK');
      console.log('tender watcher: already there');
      return;
    }
    const user = {
      id: 'u-tender-watcher', name: 'Tender watcher',
      title: 'System: reads the public pages of the tender sites the Director Office allowed and lists guarding notices',
      role: 'pwvsb_officer', integration: 'tender_watcher', companyIds: [], siteIds: [],
    };
    await c.query('INSERT INTO prima.users (id, data) VALUES ($1, $2)', [user.id, user]);
    await new PgStore(c).audit({
      at: core.fromMs(Date.now()), actor: 'Office tender watcher setup (P202)', companyId: null, action: 'STAGING_SYSTEM_ACCOUNT',
      entity: 'user', entityId: user.id,
      summary: 'Tender watcher system sign-in added, as on staging; it reads only the tender sites the Director Office allowed',
    });
    await c.query('COMMIT');
    console.log('tender watcher: added');
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    console.error('tender watcher: stopped:', e.message);
    process.exitCode = 1;
  } finally {
    await c.end();
  }
})();
