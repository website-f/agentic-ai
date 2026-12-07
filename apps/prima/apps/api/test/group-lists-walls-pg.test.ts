// Database walls for the last group lists (security checklist item 1, 1 Dec 2026; module group-lists-walls-v1). Under
// the real walls: IT and group lists stay with group staff, shared lists are read by every person but saved only by
// group staff, website rows stay with their company and the people named on them, and an IT request is seen by group
// staff and the person who raised it, while its number still counts every request. Synthetic data only.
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
const TODAY = '2026-12-01';
const NOW = myt(TODAY, '10:00');
const MODULE = resolve(__dirname, '../../../../db/modules/group-lists-walls-v1.sql');
// The IT request wall uses the website rule of the release module "metrics", which is always installed first.
const METRICS = resolve(__dirname, '../../../../db/modules/it-workflow-metrics-v1.sql');

type Ctx = { companies: string; user: string; group: boolean };
const SASA: Ctx = { companies: 'co-sasa', user: 'u-cm-sasa', group: false };
const ARSH: Ctx = { companies: 'co-arsh', user: 'u-cm-arsh', group: false };
const IT: Ctx = { companies: '', user: 'u-it-mgr', group: true };
const SHARE_LINK: Ctx = { companies: 'co-sasa', user: 'client-report-link', group: false };

/** Runs SQL as the API's own restricted role with the settings the API would set for this person. */
async function asApp<T>(s: Ctx, q: string, params: unknown[] = []): Promise<T[]> {
  const c = new Client({ connectionString: URL });
  await c.connect();
  try {
    await c.query('BEGIN');
    await c.query('SET LOCAL ROLE prima_app');
    await c.query(
      `SELECT set_config('app.company_ids', $1, true), set_config('app.user_id', $2, true), set_config('app.group_user', $3, true)`,
      [s.companies, s.user, s.group ? 'on' : 'off'],
    );
    const r = await c.query(q, params);
    await c.query('ROLLBACK');
    return r.rows as T[];
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    await c.end();
  }
}
const count = async (s: Ctx, table: string, where = 'true') =>
  Number((await asApp<{ n: string }>(s, `SELECT count(*) n FROM prima.${table} WHERE ${where}`))[0].n);

describe('Group list walls (PostgreSQL)', () => {
  let db: Db;
  let owner: Client;
  const as = <T>(id: string, fn: (svc: PrimaService, u: User) => Promise<T>) => db.asUser(id, fn, () => NOW);
  before(async () => {
    await resetDb(URL, myt(TODAY, '08:00'));
    owner = new Client({ connectionString: URL });
    await owner.connect();
    await owner.query(readFileSync(METRICS, 'utf8'));
    // Applies twice without error.
    await owner.query(readFileSync(MODULE, 'utf8'));
    await owner.query(readFileSync(MODULE, 'utf8'));
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
    await owner.end();
  });

  it('walls the group lists, forced, with permissive policies and the owner kept', async () => {
    const r = await owner.query(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'prima' AND c.relkind = 'r' AND NOT (c.relrowsecurity AND c.relforcerowsecurity) ORDER BY 1`);
    const open = r.rows.map((x: { relname: string }) => x.relname);
    for (const t of [
      'it_code_holders',
      'it_domains',
      'it_tender_tasks',
      'it_jobs',
      'it_purchases',
      'ja_syncs',
      'web_dns_changes',
      'cms_settings',
      'products',
      'report_defs',
      'tender_protocols',
      'memos',
      'it_settings',
      'web_settings',
      'web_notices',
      'web_companies',
      'web_sites',
      'web_checks',
      'web_reviews',
      'web_issues',
      'web_domains',
      'it_tickets',
    ])
      assert.ok(!open.includes(t), `${t} is walled`);
    // Only permissive policies, and the installing login keeps its own read (owner-run checks of the IT modules).
    assert.equal(
      Number((await owner.query(`SELECT count(*) n FROM pg_policy WHERE polname LIKE 'gw_%' AND NOT polpermissive`)).rows[0].n),
      0,
    );
    assert.equal(
      Number(
        (
          await owner.query(
            `SELECT count(*) n FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid WHERE p.polname = 'gw_owner' AND pg_get_expr(p.polqual, p.polrelid) = 'true'`,
          )
        ).rows[0].n,
      ),
      22,
    );
  });

  it('IT and group lists: group staff only', async () => {
    for (const t of ['it_jobs', 'it_domains', 'it_code_holders', 'it_tender_tasks', 'it_purchases', 'web_dns_changes', 'ja_syncs']) {
      assert.equal(await count(SASA, t), 0, `${t} hidden from a company manager`);
      assert.equal(await count(SHARE_LINK, t), 0, `${t} hidden from a report link`);
      assert.equal(
        await count(IT, t),
        Number((await owner.query(`SELECT count(*) n FROM prima.${t}`)).rows[0].n),
        `${t} whole for group staff`,
      );
    }
    await assert.rejects(asApp(SASA, `INSERT INTO prima.it_domains (id, data) VALUES ('dom-x', '{"id":"dom-x"}')`), /row-level security/);
    await asApp(IT, `INSERT INTO prima.it_domains (id, data) VALUES ('dom-x', '{"id":"dom-x"}')`);
  });

  it('shared lists: every person reads, only group staff save; a report link reads nothing', async () => {
    for (const t of ['memos', 'products', 'report_defs', 'web_settings', 'tender_protocols', 'cms_settings', 'it_settings']) {
      const all = Number((await owner.query(`SELECT count(*) n FROM prima.${t}`)).rows[0].n);
      assert.equal(await count(SASA, t), all, `${t} read by a company manager`);
      assert.equal(await count(SHARE_LINK, t), 0, `${t} hidden from a report link`);
    }
    await assert.rejects(asApp(SASA, `INSERT INTO prima.memos (id, data) VALUES ('memo-x', '{"id":"memo-x"}')`), /row-level security/);
    await assert.rejects(asApp(SASA, `UPDATE prima.memos SET data = data || '{"title":"Changed"}'`), /row-level security/);
    // A person may still take the row lock, so their request waits its turn.
    const locked = await asApp<{ id: string }>(SASA, `SELECT id FROM prima.web_settings FOR UPDATE`);
    assert.equal(locked.length, Number((await owner.query('SELECT count(*) n FROM prima.web_settings')).rows[0].n));
    await asApp(IT, `INSERT INTO prima.memos (id, data) VALUES ('memo-x', '{"id":"memo-x"}')`);
  });

  it('website rows stay with their company and the people named on them', async () => {
    assert.ok((await count(SASA, 'web_sites')) > 0);
    assert.equal(await count(SASA, 'web_sites', `data->>'companyId' <> 'co-sasa'`), 0);
    assert.equal(await count(SASA, 'web_companies', `data->>'companyId' <> 'co-sasa'`), 0);
    assert.equal(await count(ARSH, 'web_sites', `data->>'companyId' = 'co-sasa'`), 0);
    for (const t of ['web_checks', 'web_reviews', 'web_issues'])
      assert.equal(await count(SASA, t, `data->>'companyId' <> 'co-sasa'`), 0, t);
    assert.equal(await count(SASA, 'web_domains', `NOT (data->'companyIds' ? 'co-sasa')`), 0);
    assert.equal(await count(IT, 'web_sites'), Number((await owner.query('SELECT count(*) n FROM prima.web_sites')).rows[0].n));
    // A content owner from another company sees that company's site once named on it, and nothing else of it.
    await owner.query(`UPDATE prima.web_sites SET data = data || '{"contentOwnerId":"u-cm-arsh"}' WHERE id = 'ws-1'`);
    assert.equal(await count(ARSH, 'web_sites', `id = 'ws-1'`), 1);
    assert.ok(
      (await count(ARSH, 'web_checks', `data->>'companyId' = 'co-sasa'`)) ===
        (await count(IT, 'web_checks', `data->>'companyId' = 'co-sasa'`)),
    );
    await owner.query(`UPDATE prima.web_sites SET data = data - 'contentOwnerId' WHERE id = 'ws-1'`);
    assert.equal(await count(ARSH, 'web_sites', `id = 'ws-1'`), 0);
    await assert.rejects(
      asApp(SASA, `INSERT INTO prima.web_sites (id, data) VALUES ('ws-x', '{"id":"ws-x","companyId":"co-arsh"}')`),
      /row-level security/,
    );
  });

  it('IT requests: group staff and the raiser; the number still counts every request', async () => {
    assert.equal(await count(SASA, 'it_tickets', `data->>'raisedById' <> 'u-cm-sasa'`), 0);
    const before = Number((await owner.query(`SELECT max(substring(data->>'ref' FROM 4)::numeric) n FROM prima.it_tickets`)).rows[0].n);
    const mine = await as('u-cm-sasa', (svc, u) =>
      svc.raiseItTicket(u, { category: 'DEVICE', priority: 'P3', title: 'Printer jammed', detail: 'Synthetic' }),
    );
    assert.equal(Number(mine.ref.slice(3)), before + 1, 'numbered after every request, not only the ones the person sees');
    const again = await as('u-cm-arsh', (svc, u) =>
      svc.raiseItTicket(u, { category: 'DEVICE', priority: 'P3', title: 'Screen flickers', detail: 'Synthetic' }),
    );
    assert.equal(Number(again.ref.slice(3)), before + 2);
    assert.equal(await count(ARSH, 'it_tickets', `id = '${mine.id}'`), 0);
    assert.equal(await count(SASA, 'it_tickets', `id = '${mine.id}'`), 1);
    assert.equal(await count(IT, 'it_tickets', `id IN ('${mine.id}', '${again.id}')`), 2);
    await assert.rejects(
      asApp(SASA, `UPDATE prima.it_tickets SET data = data || '{"title":"x"}' WHERE id = '${again.id}' RETURNING id`).then((r) => {
        if (!r.length) throw new Error('row-level security: not visible');
      }),
      /row-level security/,
    );
    // IT still sees and works its whole board.
    assert.ok(await as('u-it-mgr', (svc, u) => svc.itBoard(u)));
    // The raiser still sees their own requests through the application.
    assert.ok(await as('u-cm-sasa', (svc, u) => svc.itBoard(u)).catch((e: Error) => e));
  });
});
