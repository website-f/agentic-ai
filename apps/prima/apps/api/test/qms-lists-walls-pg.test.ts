// Database walls for the quality and compliance group lists (second retest, 6 Dec 2026; module qms-lists-walls-v1).
// Before it, any app session could write qms_requirements, qms_foundation, comp_profiles and qms_items at database level
// and only the service said no. Under the module: every signed-in person reads, group staff save, a report link reads
// nothing, and ACT's starter list still loads through the app. Synthetic data only; throwaway local database.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client } from 'pg';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;
const mod = (f: string) => readFileSync(resolve(__dirname, '../../../../db/modules', f), 'utf8');
const TABLES = ['qms_requirements', 'qms_foundation', 'comp_profiles', 'qms_items'];

type Ctx = { companies: string; user: string; group: boolean };
const CM: Ctx = { companies: 'co-sasa', user: 'u-cm-sasa', group: false };
const ACT: Ctx = { companies: '', user: 'u-audit', group: true };
const LINK: Ctx = { companies: 'co-sasa', user: 'client-report-link', group: false };

async function asApp<T>(s: Ctx, q: string): Promise<T[]> {
  const c = new Client({ connectionString: URL });
  await c.connect();
  try {
    await c.query('BEGIN');
    await c.query('SET LOCAL ROLE prima_app');
    await c.query(
      `SELECT set_config('app.company_ids', $1, true), set_config('app.user_id', $2, true), set_config('app.group_user', $3, true)`,
      [s.companies, s.user, s.group ? 'on' : 'off'],
    );
    const r = await c.query(q);
    await c.query('ROLLBACK');
    return r.rows as T[];
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    await c.end();
  }
}

describe('Quality list walls (PostgreSQL)', () => {
  let db: Db;
  let owner: Client;
  before(async () => {
    await resetDb(URL);
    owner = new Client({ connectionString: URL });
    await owner.connect();
    await owner.query(mod('quality-compliance-v1.sql'));
    await owner.query(mod('it-workflow-metrics-v1.sql'));
    await owner.query(mod('group-lists-walls-v1.sql'));
    // Applies twice without error.
    await owner.query(mod('qms-lists-walls-v1.sql'));
    await owner.query(mod('qms-lists-walls-v1.sql'));
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
    await owner.end();
  });

  it('replaces the open policy with permissive read and group-staff save, owner kept', async () => {
    const r = await owner.query(
      `SELECT c.relname t, p.polname n, p.polpermissive perm FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
      WHERE c.relname = ANY($1) ORDER BY 1, 2`,
      [TABLES],
    );
    for (const t of TABLES) {
      const names = r.rows.filter((x: { t: string }) => x.t === t).map((x: { n: string }) => x.n);
      assert.deepEqual(names, ['gw_insert', 'gw_owner', 'gw_read', 'gw_update'], t);
    }
    assert.ok(r.rows.every((x: { perm: boolean }) => x.perm));
  });

  it('ACT loads the starter list through the app; a company manager reads it', async () => {
    const loaded = (await db.asUser('u-audit', (svc, u) => svc.quality.act(u, 'loadStarter', {}))) as { added: number };
    assert.ok(loaded.added > 30);
    const cm = (await db.asUser('u-cm-sasa', (svc, u) => svc.quality.register(u))) as { rows: unknown[] };
    assert.equal(cm.rows.length, loaded.added);
  });

  it('a company manager cannot write the group lists in the database; group staff can; a report link reads nothing', async () => {
    for (const t of TABLES) {
      await assert.rejects(asApp(CM, `INSERT INTO prima.${t} (id, data) VALUES ('x-wall', '{"id":"x-wall"}')`), /row-level security/, t);
      await asApp(ACT, `INSERT INTO prima.${t} (id, data) VALUES ('x-wall', '{"id":"x-wall"}')`);
      assert.equal((await asApp(LINK, `SELECT 1 FROM prima.${t}`)).length, 0, `${t} hidden from a report link`);
    }
    await assert.rejects(asApp(CM, `UPDATE prima.qms_requirements SET data = data || '{"title":"Changed"}'`), /row-level security/);
  });
});
