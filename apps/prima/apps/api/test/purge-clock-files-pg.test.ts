// Plan step 4 (Fauzan, 2 Dec 2026; card "Build steps 2-5, library 7 years"): 12 months after its month a clocking
// file's read lines are cleared inside its row; the row, attendance and the library file stay; a file is kept while a
// case at its site is open or a real guard pay run for its month is unpaid. Disposable local PostgreSQL, synthetic rows.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client } from 'pg';
import { purgeClockFiles } from '../src/purge-clock-files';
import { resetDb } from '../src/reset-db';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(new globalThis.URL(URL).hostname))
  throw Error('Disposable localhost database required');
const NOW = Date.parse('2027-12-15T02:00:00.000Z');
const CO = 'co-sasa';

describe('clocking files 12-month clean-up (plan step 4)', () => {
  let c: Client;
  const sql = (f: string) => readFileSync(join(__dirname, '../../../../db/modules', f), 'utf8');
  const file = (id: string, siteId: string, month: string) => ({
    id,
    companyId: CO,
    siteId,
    month,
    source: 'gep',
    fileName: `${id}.pdf`,
    by: 'OM (synthetic)',
    byId: 'u-om-syn',
    at: `${month}-28T10:00:00+08:00`,
    linesRead: 3,
    stints: [{ staffNo: 'S-1', date: `${month}-01`, in: '07:00', out: '19:00' }],
    scans: [{ checkpoint: 'Gate A', at: `${month}-01T08:00:00+08:00` }],
    unread: 1,
    unreadLines: [{ line: 9, text: 'unreadable line' }],
  });
  before(async () => {
    await resetDb(URL);
    c = new Client({ connectionString: URL });
    await c.connect();
  });
  after(async () => {
    await c.end();
  });

  it('does nothing before the module is installed', async () => {
    await c.query('DROP TABLE IF EXISTS prima.clock_files CASCADE');
    await c.query('DROP TABLE IF EXISTS prima.clock_numbers CASCADE');
    const r = await purgeClockFiles(c as never, 'synthetic test', false, NOW);
    assert.equal(r.installed, false);
  });

  it('counts only files older than 12 months, and keeps one at a site with an open case or an unpaid real pay run', async () => {
    await c.query(sql('clocking-files-v1.sql'));
    const rows = [
      file('cf-old', 'site-a', '2026-10'),
      file('cf-case', 'site-b', '2026-10'),
      file('cf-pay', 'site-c', '2026-09'),
      file('cf-trial', 'site-d', '2026-08'),
      file('cf-recent', 'site-a', '2026-12'),
    ];
    for (const r of rows) await c.query('INSERT INTO prima.clock_files (id, company_id, data) VALUES ($1, $2, $3)', [r.id, CO, r]);
    await c.query('DELETE FROM prima.cases');
    await c.query('INSERT INTO prima.cases (id, company_id, data) VALUES ($1, $2, $3)', [
      'case-syn',
      CO,
      { id: 'case-syn', companyId: CO, siteId: 'site-b', status: 'open', ref: 'C-SYN', openedAt: '2027-12-01T08:00:00+08:00' },
    ]);
    const run = (id: string, period: string, trial: boolean) =>
      c.query('INSERT INTO prima.guard_pay_runs (id, company_id, data) VALUES ($1, $2, $3)', [
        id,
        CO,
        { id, companyId: CO, period, trial, paid: null },
      ]);
    await c.query(`DELETE FROM prima.guard_pay_runs WHERE id LIKE 'gpr-syn%'`);
    await run('gpr-syn-real', '2026-09', false);
    await run('gpr-syn-trial', '2026-08', true);
    const r = await purgeClockFiles(c as never, 'synthetic test', false, NOW);
    assert.equal(r.clearBefore, '2026-12');
    assert.equal(r.cleared, 2); // cf-old and cf-trial
    assert.equal(r.held, 2);
    assert.equal(r.applied, false);
    const kept = (await c.query(`SELECT jsonb_array_length(data->'stints') AS n FROM prima.clock_files WHERE id = 'cf-old'`)).rows[0].n;
    assert.equal(kept, 1); // a dry run changes nothing
  });

  it('applies only with the PDPA OK, clears the read lines inside the row and keeps the row', async () => {
    await assert.rejects(purgeClockFiles(c as never, 'synthetic test', true, NOW), /not (installed|switched on) yet|No PDPA officer OK/);
    await c.query(sql('pdpa-officer-v1.sql'));
    await c.query('INSERT INTO prima.pdpa_purge_oks (id, data) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
      'pok-cf',
      {
        id: 'pok-cf',
        okOn: '2027-12-15',
        validUntil: '2027-12-21',
        by: 'PDPA officer (synthetic)',
        at: '2027-12-15T08:00:00+08:00',
        reason: 'Synthetic clean-up check',
        runs: [],
      },
    ]);
    const r = await purgeClockFiles(c as never, 'synthetic test', true, NOW);
    assert.equal(r.cleared, 2);
    const got = (await c.query(`SELECT id, data FROM prima.clock_files ORDER BY id`)).rows as {
      id: string;
      data: Record<string, unknown>;
    }[];
    assert.equal(got.length, 5);
    const old = got.find((x) => x.id === 'cf-old')!.data;
    assert.deepEqual([old.stints, old.scans, old.unreadLines], [[], [], []]);
    assert.equal((old.cleared as { stints: number }).stints, 1);
    assert.equal(old.fileName, 'cf-old.pdf');
    assert.equal((got.find((x) => x.id === 'cf-case')!.data.stints as unknown[]).length, 1);
    assert.equal((got.find((x) => x.id === 'cf-recent')!.data.stints as unknown[]).length, 1);
    // A second run finds nothing more to clear.
    assert.equal((await purgeClockFiles(c as never, 'synthetic test', true, NOW)).cleared, 0);
  });
});
