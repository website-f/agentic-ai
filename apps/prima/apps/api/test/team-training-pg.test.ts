// Train my team on PostgreSQL (Fauzan, 28 Nov 2026: "The biggest problem now is staff that climb the ladder. Dont know
// how to train staff under him to do the things needed"). Before module team-training-v1 the board shows the skill
// lists and every sign is refused in words; after it, the app role only adds signs as itself, never for its own
// account, and only the new holder answers a handover. Synthetic data only.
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
const mod = (name: string) => readFileSync(resolve(__dirname, `../../../../db/modules/${name}.sql`), 'utf8');

async function admin(sql: string, params: unknown[] = []) {
  const c = new Client({ connectionString: URL });
  await c.connect();
  try {
    return await c.query(sql, params);
  } finally {
    await c.end();
  }
}

describe('Train my team (PostgreSQL)', () => {
  let db: Db;
  before(async () => {
    await resetDb(URL, NOW);
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  it('before the module: the skill lists show and signing is refused in words', async () => {
    const b = await db.asUser(
      'u-it-lead',
      (svc, u) => svc.training.board(u),
      () => NOW,
    );
    assert.equal(b.installed, false);
    const ex = b.myTeam.find((m) => m.id === 'u-it-ex1')!;
    assert.ok(ex.total > 0);
    assert.equal(ex.canSign, false);
    await assert.rejects(
      db.asUser(
        'u-it-lead',
        (svc, u) => svc.training.signStep(u, { userId: 'u-it-ex1', skill: ex.skills[0].key, step: 'shown', note: 'Synthetic' }),
        () => NOW,
      ),
      /team-training-v1/,
    );
  });

  it('installs on its own, is repeat-safe and forces row-level security', async () => {
    await admin(mod('team-training-v1'));
    await admin(mod('team-training-v1'));
    const rls = (
      await admin(
        `SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname IN ('coach_signs','lead_tracks','post_handovers') ORDER BY relname`,
      )
    ).rows;
    assert.deepEqual(
      rls.map((r) => [r.relname, r.relrowsecurity, r.relforcerowsecurity]),
      [
        ['coach_signs', true, true],
        ['lead_tracks', true, true],
        ['post_handovers', true, true],
      ],
    );
  });

  it('the coach signs three steps; the person and their manager see it; the audit is written', async () => {
    const b = await db.asUser(
      'u-it-lead',
      (svc, u) => svc.training.board(u),
      () => NOW,
    );
    assert.equal(b.installed, true);
    const skill = b.myTeam.find((m) => m.id === 'u-it-ex1')!.skills[0].key;
    const sign = (step: string, extra: Record<string, unknown> = {}) =>
      db.asUser(
        'u-it-lead',
        (svc, u) => svc.training.signStep(u, { userId: 'u-it-ex1', skill, step, note: `Synthetic ${step}`, ...extra }),
        () => NOW,
      );
    await sign('shown');
    await sign('with');
    await sign('alone', { proof: 'Synthetic proof seen' });
    const me = await db.asUser(
      'u-it-ex1',
      (svc, u) => svc.training.board(u),
      () => NOW,
    );
    assert.equal(me.me.ready, 1);
    const mgr = await db.asUser(
      'u-it-mgr',
      (svc, u) => svc.training.board(u),
      () => NOW,
    );
    assert.equal(mgr.teamsUnderMe.find((t) => t.id === 'u-it-lead')!.track.teamReady, 1);
    const a = (await admin(`SELECT count(*)::int AS n FROM prima.audit WHERE data->>'action' = 'training.coach_step'`)).rows[0].n;
    assert.equal(a, 3);
  });

  it('the database refuses a bypass: own coaching, someone else as signer, changing or deleting a sign', async () => {
    const row = (by: string, trainee: string, id = 'cs-' + 'a'.repeat(24)) => ({
      id,
      kind: 'skill',
      traineeId: trainee,
      trainee: 'x',
      post: 'it_executive',
      skill: 'k',
      skillText: 'x',
      step: 'shown',
      note: 'Synthetic',
      by: 'x',
      byId: by,
      at: NOW,
    });
    await assert.rejects(
      db.asUser(
        'u-it-ex1',
        (svc) => (svc as any).store.insert('coachSigns', row('u-it-ex1', 'u-it-ex1')),
        () => NOW,
      ),
      /row-level security|check constraint/,
    );
    await assert.rejects(
      db.asUser(
        'u-it-ex1',
        (svc) => (svc as any).store.insert('coachSigns', row('u-it-lead', 'u-it-ex2')),
        () => NOW,
      ),
      /row-level security/,
    );
    await assert.rejects(
      db.asUser(
        'u-it-ex1',
        (svc) => (svc as any).store.insert('coachSigns', { ...row('u-it-ex1', 'u-it-ex2'), step: 'alone' }),
        () => NOW,
      ),
      /check constraint|proof/,
    );
    const id = (await admin(`SELECT id FROM prima.coach_signs LIMIT 1`)).rows[0].id;
    await assert.rejects(
      db.asUser(
        'u-it-lead',
        (svc) => (svc as any).store.update('coachSigns', id, { note: 'Changed' }),
        () => NOW,
      ),
      /permission denied|not found|0 rows/i,
    );
    const c = new Client({ connectionString: URL });
    await c.connect();
    try {
      await c.query('BEGIN');
      await c.query(`SET LOCAL ROLE prima_app`);
      await c.query(`SELECT set_config('app.user_id', 'u-it-lead', true)`);
      await assert.rejects(c.query(`DELETE FROM prima.coach_signs`), /permission denied/);
      await c.query('ROLLBACK');
    } finally {
      await c.end();
    }
    // A guard account reads nothing.
    const guard = (await admin(`SELECT id FROM prima.users WHERE data->>'role' = 'guard' LIMIT 1`)).rows[0].id;
    const seen = (await db
      .asUser(
        guard,
        (svc) => (svc as any).store.list('coachSigns', {}),
        () => NOW,
      )
      .catch(() => [])) as unknown[];
    assert.equal(seen.length, 0);
  });

  it('new manager track: their own manager starts and signs it; a self-start is refused by the database too', async () => {
    await db.asUser(
      'u-it-mgr',
      (svc, u) => svc.training.startTrack(u, { userId: 'u-it-lead', reason: 'Synthetic promotion' }),
      () => NOW,
    );
    await db.asUser(
      'u-it-mgr',
      (svc, u) => svc.training.signTrack(u, { userId: 'u-it-lead', item: 'meet-each', note: 'Synthetic met all' }),
      () => NOW,
    );
    const b = await db.asUser(
      'u-it-lead',
      (svc, u) => svc.training.board(u),
      () => NOW,
    );
    assert.equal(b.myTrack!.signed, 1);
    await assert.rejects(
      db.asUser(
        'u-it-lead',
        (svc) =>
          (svc as any).store.insert('leadTracks', {
            id: 'lt-self',
            userId: 'u-it-lead',
            name: 'x',
            post: 'it_lead',
            startedOn: '2026-11-28',
            reason: 'x',
            by: 'x',
            byId: 'u-it-lead',
            at: NOW,
          }),
        () => NOW,
      ),
      /row-level security|check constraint/,
    );
    const cos = await db.asUser(
      'u-cos',
      (svc, u) => svc.training.board(u),
      () => NOW,
    );
    assert.ok(cos.group.some((g) => g.id === 'u-it-lead' && g.track.signed === 1));
  });

  it('handover: only the two people, the writer, their managers and HR read it; only the new holder answers', async () => {
    const h = await db.asUser(
      'u-it-ex1',
      (svc, u) => svc.training.writeHandover(u, { toId: 'u-it-ex2', openWork: 'Synthetic open work', howTo: 'Synthetic how to' }),
      () => NOW,
    );
    const read = async (uid: string) =>
      (
        (await db.asUser(
          uid,
          (svc) => (svc as any).store.list('postHandovers', {}),
          () => NOW,
        )) as { id: string }[]
      ).some((x) => x.id === h.id);
    assert.equal(await read('u-it-ex2'), true);
    assert.equal(await read('u-it-lead'), true);
    assert.equal(await read('u-pwvsb-hr'), true);
    assert.equal(await read('u-it-ex3'), false);
    // The writer cannot answer it, nor change its words.
    await assert.rejects(
      db.asUser(
        'u-it-ex1',
        (svc) => (svc as any).store.update('postHandovers', h.id, { status: 'received' }),
        () => NOW,
      ),
      /not found|0 rows|row-level/i,
    );
    await assert.rejects(
      db.asUser(
        'u-it-ex2',
        (svc) => (svc as any).store.update('postHandovers', h.id, { openWork: ['Changed'] }),
        () => NOW,
      ),
      /Only the answer/,
    );
    await db.asUser(
      'u-it-ex2',
      (svc, u) => svc.training.receiveHandover(u, { id: h.id, status: 'gaps', note: 'Synthetic missing list' }),
      () => NOW,
    );
    const row = (await admin(`SELECT data FROM prima.post_handovers WHERE id = $1`, [h.id])).rows[0].data;
    assert.equal(row.status, 'gaps');
    await assert.rejects(
      db.asUser(
        'u-it-ex2',
        (svc) => (svc as any).store.update('postHandovers', h.id, { status: 'received' }),
        () => NOW,
      ),
      /not found|0 rows|already answered|row-level/i,
    );
  });
});
