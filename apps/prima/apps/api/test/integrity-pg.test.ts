// Integrity checks on PostgreSQL (recheck, Fauzan 28 Nov 2026): module integrity-v1. Before the module runs the hooks are
// skipped and the steps refuse with a clear message. After it runs: the company wall, roles, the money-post ask by a second
// person, append-only history, fixed identity, a decided ask that stays decided, and no delete. Synthetic data only.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client } from 'pg';
import { myt } from '@prima/core';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;
const NOW = myt('2026-11-28', '10:00');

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
const pdf = (name: string) => ({
  kind: 'document',
  name,
  data: `data:application/pdf;base64,${Buffer.from(`%PDF-1.4 ${name} ${Math.random()}`).toString('base64')}`,
});

describe('Integrity checks (PostgreSQL)', () => {
  let db: Db;
  before(async () => {
    await resetDb(URL, NOW);
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
  });
  const as = <T>(uid: string, fn: (svc: any, u: any) => Promise<T>) => db.asUser(uid, fn, () => NOW);
  const ia = (uid: string, op: string, i: Record<string, unknown> = {}) => as(uid, (svc, u) => svc.integrityAct(u, op, i));
  const rows = async (uid: string) =>
    (await as(uid, (svc) => svc.store.list('integrityRecs', {}))) as { id: string; kind: string; companyId: string }[];

  it('before the module: the board says not installed and the steps refuse plainly', async () => {
    const b = (await ia('u-cos', 'board')) as { installed: boolean };
    assert.equal(b.installed, false);
    await assert.rejects(ia('u-act-aud1', 'headcount.start', { companyId: 'co-sasa' }), /integrity-v1/);
  });

  it('after the module: wall, roles, second person for money posts, append-only, fixed identity, no delete', async () => {
    await admin(mod('integrity-v1.sql'));
    const h = (await ia('u-act-aud1', 'headcount.start', { companyId: 'co-sasa' })) as { id: string; rows: { personId: string }[] };
    await assert.rejects(ia('u-cm-sasa', 'headcount.start', { companyId: 'co-sasa' }));
    const cmPerson = (await admin(`SELECT data->>'personId' AS p FROM prima.users WHERE id = 'u-cm-sasa'`)).rows[0]?.p;
    const row = h.rows.find((r) => r.personId !== cmPerson)!;
    await ia('u-cm-sasa', 'headcount.seen', {
      id: h.id,
      personId: row.personId,
      seen: true,
      proof: [pdf('photo.pdf')],
      note: 'Seen at the site',
    });
    await assert.rejects(
      ia('u-cm-arsh', 'headcount.seen', { id: h.id, personId: row.personId, seen: true, proof: [pdf('p.pdf')], note: 'x y' }),
    );

    const code = (await ia('u-cm-sasa', 'place_code', {})) as { code: string };
    assert.match(code.code, /^\d{6}$/);

    assert.ok(
      (await rows('u-cm-sasa')).some((x) => x.id === h.id),
      'own company reads its sample',
    );
    assert.equal((await rows('u-cm-arsh')).filter((x) => x.companyId === 'co-sasa').length, 0, 'another company reads none of Sasa');

    // A money post asked by the CoS is set only when the DCoS or the CEO confirms it.
    await admin(mod('accounts-access-v1.sql'));
    await admin(mod('staff-posts-v1.sql'));
    const ask = (await as('u-cos', (svc, u) =>
      svc.posts.setPost(u, { userId: 'u-it-ex2', post: 'finance_leader', financeTeam: 3, reason: 'Synthetic move' }),
    )) as { pending?: boolean; askId?: string };
    assert.equal(ask.pending, true);
    assert.equal(
      (await admin(`SELECT data->>'financeRole' AS r FROM prima.users WHERE id = 'u-it-ex2'`)).rows[0].r,
      null,
      'not set by one person',
    );
    await assert.rejects(
      as('u-cos', (svc, u) => svc.posts.setPost(u, { userId: 'u-it-ex2', post: 'finance_leader', askId: ask.askId, reason: 'Own ask' })),
      /another of the CoS/,
    );
    await as('u-dcos', (svc, u) =>
      svc.posts.setPost(u, { userId: 'u-it-ex2', post: 'finance_leader', askId: ask.askId, reason: 'Second check done' }),
    );
    assert.equal((await admin(`SELECT data->>'financeRole' AS r FROM prima.users WHERE id = 'u-it-ex2'`)).rows[0].r, 'leader');
    assert.equal((await admin(`SELECT data->>'status' AS s FROM prima.integrity_recs WHERE id = $1`, [ask.askId])).rows[0].s, 'done');
    await assert.rejects(
      admin(
        `UPDATE prima.integrity_recs SET data = jsonb_set(jsonb_set(data, '{status}', '"waiting"'), '{history}', data->'history' || '[{"note":"x"}]'::jsonb) WHERE id = $1`,
        [ask.askId],
      ),
      /cannot change/,
    );

    await assert.rejects(admin(`DELETE FROM prima.integrity_recs WHERE id = $1`, [h.id]), /never deleted/);
    await assert.rejects(
      admin(`UPDATE prima.integrity_recs SET data = jsonb_set(data, '{history}', '[]'::jsonb) WHERE id = $1`, [h.id]),
      /append-only/,
    );
    await assert.rejects(
      admin(
        `UPDATE prima.integrity_recs SET data = jsonb_set(jsonb_set(data, '{kind}', '"exit"'), '{history}', data->'history' || '[{"note":"x"}]'::jsonb) WHERE id = $1`,
        [h.id],
      ),
      /immutable/,
    );
    await assert.rejects(
      admin(
        `INSERT INTO prima.integrity_recs (id, company_id, data) VALUES ('ipc-fake', 'co-sasa', '{"id":"ipc-fake","companyId":"co-sasa","kind":"place_code","day":"2026-11-28","history":[]}')`,
      ),
      /check/i,
    );
  });
});
