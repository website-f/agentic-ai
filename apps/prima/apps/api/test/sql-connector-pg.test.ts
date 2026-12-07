// The SQL Account office connector (Fauzan, 29 Nov 2026: "Can we tunnel to on premise server that host the sql?")
// against a real local PostgreSQL: the signed routes refuse a call without the connector's key and signature; the
// system sign-in u-sql-connector sees a company's posting jobs only through a company line the CEO gives it; a ready
// payment voucher is handed out once, and the connector's answer is recorded behind the company wall. Synthetic data on
// the throwaway test database; no SQL Account is called.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { addDays, dateOf } from '@prima/core';
import { Db, nowMyt } from '../src/db';
import { resetDb } from '../src/reset-db';
import { verifySpecialOpsFeed } from '../src/special-ops.controller';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;
const T1 = 'pwvsb';
const PAYEE = 'payee-pwvsb-001';
const NAME = 'SYARIKAT BEKALAN PEJABAT';
const sign = (byId: string) => ({ by: byId, byId, at: '2026-10-01T02:00:00.000Z', comment: 'synthetic' });

async function releaseOne(db: Db, amount: number, n: number) {
  const p = await db.asUser('u-fin-t1-de1', async (svc, u) => {
    const f = await svc.finance.desk(u);
    const bankId = f.companies.find((c) => c.companyId === T1)!.banks[0].id;
    return svc.finance.createPayment(u, T1, {
      payeeId: PAYEE,
      purpose: `Synthetic connector PG ${n}`,
      amount,
      dueOn: '2026-12-20',
      bankId,
      sqlRef: `PI-CPG-${n}`,
      evidence: ['i.pdf'],
      invoiceNo: `CPG-${n}`,
    });
  });
  await db.asUser('u-fin-t1-dep', (svc, u) => svc.finance.paymentStep(u, T1, p.id, 'review', { comment: 'ok' }));
  await db.asUser('u-fd', (svc, u) => svc.finance.paymentStep(u, T1, p.id, 'approve', { comment: 'Synthetic supplies approved.' }));
  await db.asUser('u-fin-t1-de2', (svc, u) =>
    svc.finance.paymentStep(u, T1, p.id, 'release', { bankRef: `M2U-CPG-${n}`, accountLast4: '1000', accountName: NAME }),
  );
  return p.id;
}

describe('SQL Account office connector on PostgreSQL', () => {
  let db: Db;
  let owner: Client;
  const env = { ...process.env };
  before(async () => {
    await resetDb(URL);
    owner = new Client({ connectionString: URL });
    await owner.connect();
    await owner.query(readFileSync(resolve(__dirname, '../../../../db/modules/sql-posting-v1.sql'), 'utf8'));
    process.env.SQL_POSTING_ENABLED = 'true';
    process.env.SQL_CONNECTOR_API_KEY = 'synthetic-connector-key';
    process.env.SQL_CONNECTOR_SIGNING_SECRET = 'synthetic-connector-secret';
    db = new Db();
  });
  after(async () => {
    process.env = env;
    await owner.end();
    await db.onModuleDestroy();
  });

  it('the routes take only a call signed with the connector key and secret, within 5 minutes', () => {
    const body = Buffer.from('{"max":5}');
    const ts = new Date().toISOString();
    const sig = createHmac('sha256', 'synthetic-connector-secret').update(`${ts}.`).update(body).digest('hex');
    const ok = { 'x-api-key': 'synthetic-connector-key', 'x-timestamp': ts, 'x-signature': sig };
    assert.equal(verifySpecialOpsFeed(ok, body, 'SQL_CONNECTOR'), true);
    assert.equal(verifySpecialOpsFeed({ ...ok, 'x-signature': '00' }, body, 'SQL_CONNECTOR'), false);
    assert.equal(verifySpecialOpsFeed({ ...ok, 'x-api-key': 'other' }, body, 'SQL_CONNECTOR'), false);
    assert.equal(verifySpecialOpsFeed(ok, body, 'SQL_CONNECTOR', Date.now() + 6 * 60_000), false);
    assert.equal(verifySpecialOpsFeed(ok, body, 'SQL_CONNECTOR', Date.now(), {}), false);
  });

  it('sees nothing without a company line; with one, posts once and records the answer behind the wall', async () => {
    // Set-up confirmed and the chart of accounts approved (as Finance would in the app), then switched on with a reason.
    const row = (await owner.query('SELECT data FROM prima.fin_status WHERE company_id = $1', [T1])).rows[0].data;
    row.sqlDiscovery = {
      companyFile: 'BOOK-PG',
      copyBook: 'COPY-PG',
      deployment: 'on_premises',
      version: '5.2025.1038.875',
      modules: { restApi: 'yes', asset: 'unknown', project: 'unknown', consolidation: 'unknown', bankFeed: 'unknown' },
      partnerDoc: 'synthetic.pdf',
      recorded: sign('u-fin-t1-de1'),
      confirmed: sign('u-fd'),
    };
    row.coaMaps = [
      {
        version: 1,
        from: '2026-01',
        accounts: [],
        na: [],
        banks: row.banks.map((b: { id: string }, i: number) => ({ bankId: b.id, code: `310-00${i}` })),
        projects: [],
        note: '',
        proposed: sign('u-fin-t1-de1'),
        approved: sign('u-fd'),
        returned: null,
      },
    ];
    await owner.query('UPDATE prima.fin_status SET data = $2 WHERE company_id = $1', [T1, row]);
    await db.asUser('u-fd', (svc, u) =>
      svc.financeSqlPosting.setSwitch(u, T1, {
        on: true,
        docTypes: { GL_PV: true },
        reason: 'Parallel month on the copy book (synthetic).',
      }),
    );
    await db.asUser('u-fin-t1-de1', (svc, u) => svc.financeSqlPosting.codeAction(u, T1, 'payeeCode', { payeeId: PAYEE, code: '400-S001' }));
    await db.asUser('u-fin-t1-dep', (svc, u) =>
      svc.financeSqlPosting.codeAction(u, T1, 'payeeCodeCheck', { payeeId: PAYEE, comment: 'Matches the SQL supplier list' }),
    );
    const id = await releaseOne(db, 321.5, 1);

    // No company line: the wall shows the connector no posting job at all.
    const none = await db.asUser('u-sql-connector', async (svc, u) =>
      svc.financeSqlPosting.connectorNext(5, await svc.visibleCompanyIdsOf(u)),
    );
    assert.equal(none.tasks.length, 0);

    const today = dateOf(nowMyt());
    await owner.query('INSERT INTO prima.grants (id, company_id, data) VALUES ($1, $2, $3)', [
      'grant-sql-connector-test',
      T1,
      {
        id: 'grant-sql-connector-test',
        userId: 'u-sql-connector',
        companyId: T1,
        scope: 'monitor',
        basis: 'Synthetic connector test only',
        validFrom: today,
        validTo: addDays(today, 1),
      },
    ]);
    const got = await db.asUser('u-sql-connector', async (svc, u) =>
      svc.financeSqlPosting.connectorNext(5, await svc.visibleCompanyIdsOf(u)),
    );
    const job = (await owner.query("SELECT data FROM prima.sql_postings WHERE data->>'sourceId' = $1", [id])).rows[0].data;
    const t = got.tasks.find((x) => x.jobId === job.id);
    assert.ok(t && t.kind === 'post');
    assert.equal(job.status, 'sending');
    const again = await db.asUser('u-sql-connector', async (svc, u) =>
      svc.financeSqlPosting.connectorNext(5, await svc.visibleCompanyIdsOf(u)),
    );
    assert.equal(
      again.tasks.some((x) => x.jobId === job.id),
      false,
    );

    await db.asUser('u-sql-connector', async (svc, u) =>
      svc.financeSqlPosting.connectorReport(
        { jobId: job.id, kind: 'post', ok: true, docNo: 'PV-PG-1', docKey: '1' },
        await svc.visibleCompanyIdsOf(u),
      ),
    );
    const done = (await owner.query('SELECT data FROM prima.sql_postings WHERE id = $1', [job.id])).rows[0].data;
    assert.equal(done.status, 'posted');
    assert.equal(done.sqlDocNo, 'PV-PG-1');
    await assert.rejects(
      db.asUser('u-sql-connector', async (svc, u) =>
        svc.financeSqlPosting.connectorReport(
          { jobId: job.id, kind: 'post', ok: true, docNo: 'PV-PG-2' },
          await svc.visibleCompanyIdsOf(u),
        ),
      ),
      /not waiting/,
    );
  });
});
