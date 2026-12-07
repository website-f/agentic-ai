// More database walls (penetration test, 29 Nov 2026; module more-walls-v1). Under the real walls: door readings stay
// behind the company wall, each person sees only their own confidentiality acceptance, IT access requests stay with
// group staff, and HR lists can be read by everyone but saved only by group staff. Synthetic data only.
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
const TODAY = '2026-11-30';
const NOW = myt(TODAY, '10:00');

/** Runs SQL as the API's own restricted role with the settings the API would set for this person. */
async function asApp<T>(settings: { companies: string; user: string; group: boolean }, q: string, params: unknown[] = []): Promise<T[]> {
  const c = new Client({ connectionString: URL });
  await c.connect();
  try {
    await c.query('BEGIN');
    await c.query('SET LOCAL ROLE prima_app');
    await c.query(
      `SELECT set_config('app.company_ids', $1, true), set_config('app.user_id', $2, true), set_config('app.group_user', $3, true)`,
      [settings.companies, settings.user, settings.group ? 'on' : 'off'],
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

describe('More database walls (PostgreSQL)', () => {
  let db: Db;
  const as = <T>(id: string, fn: (svc: PrimaService, u: User) => Promise<T>) => db.asUser(id, fn, () => NOW);
  before(async () => {
    await resetDb(URL, myt(TODAY, '08:00'));
    const c = new Client({ connectionString: URL });
    await c.connect();
    await c.query(readFileSync(resolve(__dirname, '../../../../db/modules/more-walls-v1.sql'), 'utf8'));
    // Applies twice without error.
    await c.query(readFileSync(resolve(__dirname, '../../../../db/modules/more-walls-v1.sql'), 'utf8'));
    await c.end();
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  it('door readings stay behind the company wall; group staff keep the group view', async () => {
    const arsh = await asApp<{ c: string }>(
      { companies: 'co-arsh', user: 'u-ae-arsh', group: false },
      "SELECT DISTINCT data->>'companyId' c FROM prima.door_events",
    );
    assert.ok(
      arsh.every((r) => r.c === 'co-arsh' || r.c === null),
      JSON.stringify(arsh),
    );
    const group = await asApp<{ n: string }>({ companies: '', user: 'u-cos', group: true }, 'SELECT count(*) n FROM prima.door_events');
    const all = await asApp<{ n: string }>(
      { companies: 'co-sasa', user: 'u-cm-sasa', group: false },
      "SELECT count(*) n FROM prima.door_events WHERE data->>'companyId' = 'co-arsh'",
    );
    assert.ok(Number(group[0].n) > 0);
    assert.equal(Number(all[0].n), 0);
    await assert.rejects(
      asApp(
        { companies: 'co-sasa', user: 'u-cm-sasa', group: false },
        `INSERT INTO prima.door_events (id, data) VALUES ('door-x', '{"id":"door-x","companyId":"co-arsh"}')`,
      ),
      /row-level security/,
    );
    // The door feed (a group account) still saves readings through the application.
    const r = await as(process.env.DOOR_FEED_USER_ID ?? 'u-door-sync', (svc, u) =>
      svc.doorIngest(u, [{ userId: 'u-cm-sasa', at: myt(TODAY, '08:31'), direction: 'in', door: 'Main door' }]),
    );
    assert.equal((r as { accepted: number }).accepted, 1);
  });

  it('each person sees only their own confidentiality acceptance', async () => {
    await as('u-ae-arsh', (svc, u) => svc.acceptConfidentiality(u));
    assert.equal((await as('u-ae-arsh', (svc, u) => svc.confidentiality(u))).accepted, true);
    await as('u-cm-sasa', (svc, u) => svc.acceptConfidentiality(u));
    const seen = await asApp<{ id: string }>(
      { companies: 'co-sasa', user: 'u-cm-sasa', group: false },
      'SELECT id FROM prima.confidentiality_acks',
    );
    assert.deepEqual(
      seen.map((x) => x.id),
      ['u-cm-sasa'],
    );
    const hr = await asApp<{ n: string }>(
      { companies: '', user: 'u-pwvsb-hr', group: true },
      'SELECT count(*) n FROM prima.confidentiality_acks',
    );
    assert.ok(Number(hr[0].n) >= 2);
  });

  it('IT access requests stay with group staff', async () => {
    const company = await asApp<{ n: string }>(
      { companies: 'co-sasa', user: 'u-cm-sasa', group: false },
      'SELECT count(*) n FROM prima.it_access_requests',
    );
    assert.equal(Number(company[0].n), 0);
    const it = await asApp<{ n: string }>(
      { companies: '', user: 'u-it-mgr', group: true },
      'SELECT count(*) n FROM prima.it_access_requests',
    );
    assert.ok(Number(it[0].n) > 0);
    const board = await as('u-it-mgr', (svc, u) => svc.itBoard(u));
    assert.ok(board);
  });

  it('HR lists are read by everyone and saved only by group staff', async () => {
    const read = await asApp<{ n: string }>(
      { companies: 'co-sasa', user: 'u-cm-sasa', group: false },
      'SELECT count(*) n FROM prima.public_holidays',
    );
    assert.ok(Number(read[0].n) > 0);
    await assert.rejects(
      asApp(
        { companies: 'co-sasa', user: 'u-cm-sasa', group: false },
        `INSERT INTO prima.public_holidays (id, data) VALUES ('ph-x', '{"id":"ph-x"}')`,
      ),
      /row-level security/,
    );
    const updated = await asApp(
      { companies: 'co-sasa', user: 'u-cm-sasa', group: false },
      `UPDATE prima.public_holidays SET data = data RETURNING id`,
    );
    assert.equal(updated.length, 0);
    // HR still adds a holiday through the application.
    const h = await as('u-pwvsb-hr', (svc, u) =>
      svc.addPublicHoliday(u, {
        date: '2026-12-31',
        name: 'Synthetic test holiday',
        states: ['Selangor'],
        compulsory: null,
        note: 'Test only',
      }),
    );
    assert.ok(h);
  });
});
