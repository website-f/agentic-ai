/** Actual Db.asUser grant resolver + PgStore, disposable localhost database only. Never a live migration. */
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { before, after, it } from 'node:test';
import { Client } from 'pg';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Db, nowMyt } from '../src/db';
import { dateOf, addDays, generateDataset, type MetricRef } from '@prima/core';
const base = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(base).hostname)) throw Error('Disposable localhost database required');
const DB = 'prima_metric_service_test',
  OWNER = 'prima_metric_service_owner',
  url = new URL(base);
url.pathname = '/' + DB;
url.username = OWNER;
url.password = 'local-test-only';
let db: Db | undefined;
const path = (f: string) => resolve(process.cwd(), process.cwd().endsWith('/apps/api') ? '../../' + f : f);
const ref: MetricRef = {
  workflow: 'website',
  recordId: 'metric-scope-ticket',
  stage: 'confirm',
  cycle: 1,
  coverageSegment: 1,
  complexity: 'unclassified',
};
before(async () => {
  const c = new Client({ connectionString: base });
  await c.connect();
  try {
    await c.query(`DROP DATABASE IF EXISTS ${DB} WITH(FORCE)`);
    if (!(await c.query('SELECT 1 FROM pg_roles WHERE rolname=$1', [OWNER])).rowCount)
      await c.query(`CREATE ROLE ${OWNER} LOGIN CREATEDB CREATEROLE PASSWORD 'local-test-only'`);
    if ((await c.query("SELECT 1 FROM pg_roles WHERE rolname='prima_app'")).rowCount)
      await c.query(`GRANT prima_app TO ${OWNER} WITH ADMIN OPTION`);
    await c.query(`CREATE DATABASE ${DB} OWNER ${OWNER}`);
  } finally {
    await c.end();
  }
  process.env.DATABASE_URL = url.toString();
  db = new Db();
  // Install the unchanged schema as its non-super owner, then seed only the domain
  // rows exercised below. A full application reset inserts unrelated HR/privacy
  // records and is deliberately not valid under this restricted fixture owner.
  await db.pool.query(readFileSync(path('db/migrations/001_init.sql'), 'utf8'));
  const seed = generateDataset({ today: dateOf(nowMyt()), now: nowMyt() });
  for (const row of seed.users) await db.pool.query('INSERT INTO prima.users(id,data)VALUES($1,$2)', [row.id, row]);
  for (const row of seed.companies) await db.pool.query('INSERT INTO prima.companies(id,data)VALUES($1,$2)', [row.id, row]);
  const template = seed.itJobs.find((row) => row.assigneeId === 'u-it-ex1');
  assert.ok(template);
  await db.pool.query('INSERT INTO prima.it_jobs(id,data)VALUES($1,$2)', [template.id, template]);
  for (const row of seed.itSettings) await db.pool.query('INSERT INTO prima.it_settings(id,data)VALUES($1,$2)', [row.id, row]);
  for (const row of seed.webSettings) await db.pool.query('INSERT INTO prima.web_settings(id,data)VALUES($1,$2)', [row.id, row]);
  assert.equal((await db.pool.query('SELECT rolsuper FROM pg_roles WHERE rolname=current_user')).rows[0].rolsuper, false);
  await db.pool.query(readFileSync(path('db/modules/it-workflow-metrics-v1.sql'), 'utf8'));
  const at = nowMyt(),
    ticket = {
      id: ref.recordId,
      ref: 'IT-METRIC-SCOPE',
      raisedById: 'u-it-ex1',
      raisedBy: 'Synthetic requester',
      category: 'WEBSITE',
      priority: 'P3',
      title: 'Synthetic website scope review',
      detail: 'Disposable grant test',
      at,
      status: 'resolved',
      assignedToId: 'u-it-ex2',
      assignedTo: 'Synthetic fixer',
      resolvedAt: at,
      resolvedById: 'u-it-ex2',
      resolvedBy: 'Synthetic fixer',
      resolution: 'Recorded synthetic evidence',
      confirmedAt: null,
      confirmedVia: null,
      reopened: 0,
      sourceRef: 'web:metric-scope-issue',
      webResolutionVersion: 1,
      webResolution: { version: 1, resolverId: 'u-it-ex2', resolverRole: 'executive', at },
      webHistory: [],
    };
  const issue = {
    id: 'metric-scope-issue',
    ref: 'WEB-METRIC-SCOPE',
    companyId: 'co-arsh',
    siteId: null,
    domainId: null,
    category: 'WEBSITE',
    description: 'Synthetic scope review',
    severity: 'normal',
    reportedBy: 'Synthetic requester',
    reportedById: 'u-it-ex1',
    at,
    ownerId: 'u-it-ex2',
    status: 'resolved',
    resolution: { note: 'Recorded synthetic evidence', evidence: 'Disposable test proof', by: 'Synthetic fixer', at },
    origin: { kind: 'manual' },
    urgent: null,
    history: [],
    itTicketId: ticket.id,
  };
  await db.pool.query('INSERT INTO prima.it_tickets(id,data)VALUES($1,$2)', [ticket.id, ticket]);
  await db.pool.query('INSERT INTO prima.web_issues(id,data)VALUES($1,$2)', [issue.id, issue]);
});
after(async () => {
  await db?.onModuleDestroy();
  const c = new Client({ connectionString: base });
  await c.connect();
  try {
    await c.query(`DROP DATABASE IF EXISTS ${DB} WITH(FORCE)`);
  } finally {
    await c.end();
  }
});
it('actual grants resolver denies ungranted website checker, admits explicit monitor grant, then revokes timing writes', async () => {
  const app = db!;
  const choices = () => app.asUser('u-it-mgr', (svc, u) => svc.itAct(u, 'metricsChoices', {})) as Promise<any>;
  assert.equal(
    (await choices()).refs.some((r: MetricRef) => r.recordId === ref.recordId),
    false,
  );
  await assert.rejects(app.asUser('u-it-mgr', (svc, u) => svc.itAct(u, 'metricsOpen', { requestId: randomUUID(), ref })));
  const id = 'metric-service-disposable-monitor',
    today = dateOf(nowMyt());
  await app.pool.query("INSERT INTO prima.grants(id,company_id,data)VALUES($1,'co-arsh',$2)", [
    id,
    {
      id,
      userId: 'u-it-mgr',
      companyId: 'co-arsh',
      scope: 'monitor',
      basis: 'Disposable metrics grant-resolver test',
      validFrom: today,
      validTo: addDays(today, 1),
    },
  ]);
  assert.ok((await choices()).refs.some((r: MetricRef) => r.recordId === ref.recordId));
  const receipt: any = await app.asUser('u-it-mgr', (svc, u) => svc.itAct(u, 'metricsOpen', { requestId: randomUUID(), ref }));
  assert.equal(receipt.terminal, 'committed');
  const board: any = await app.asUser('u-it-mgr', (svc, u) => svc.itAct(u, 'metricsBoard', {}));
  const row = board.rows.find((r: any) => r.stream.id === receipt.streamId);
  assert.ok(row.canTrackOwn);
  await app.pool.query('DELETE FROM prima.grants WHERE id=$1', [id]);
  assert.equal(
    (await choices()).refs.some((r: MetricRef) => r.recordId === ref.recordId),
    false,
  );
  await assert.rejects(
    app.asUser('u-it-mgr', (svc, u) =>
      svc.itAct(u, 'metricsCommand', {
        requestId: randomUUID(),
        streamId: receipt.streamId,
        expectedVersion: receipt.version,
        sourceVersion: row.currentSourceVersion,
        action: 'start',
        waiting: null,
      }),
    ),
  );
  const unchanged = await app.pool.query('SELECT data FROM prima.it_metric_streams WHERE id=$1', [receipt.streamId]);
  assert.equal(unchanged.rows[0].data.version, 1);
  assert.equal((await app.pool.query('SELECT data FROM prima.it_tickets WHERE id=$1', [ref.recordId])).rows[0].data.confirmedAt, null);
});
async function freshJob(id: string) {
  const a = await db!.pool.query("SELECT data FROM prima.it_jobs WHERE data->>'assigneeId'='u-it-ex1' LIMIT 1");
  const j = {
    ...a.rows[0].data,
    id,
    ref: id,
    title: id,
    status: 'todo',
    returns: 0,
    log: [],
    proof: [],
    submittedAt: null,
    acceptedAt: null,
    checkedBy: null,
    technical: false,
  };
  await db!.pool.query('INSERT INTO prima.it_jobs(id,data)VALUES($1,$2)', [id, j]);
  return { workflow: 'job', recordId: id, stage: 'work', cycle: 1, coverageSegment: 1, complexity: 'unclassified' } as MetricRef;
}
async function act(uid: string, action: string, input: Record<string, unknown>) {
  return db!.asUser(uid, (svc, u) => svc.itAct(u, action, input)) as Promise<any>;
}
async function command(uid: string, r: any, action: string) {
  const b = await act(uid, 'metricsBoard', {}),
    row = b.rows.find((x: any) => x.stream.id === r.streamId);
  return act(uid, 'metricsCommand', {
    requestId: randomUUID(),
    streamId: r.streamId,
    expectedVersion: r.version,
    sourceVersion: row.currentSourceVersion,
    action,
    waiting: null,
  });
}
it('actual PgStore lifecycle permits handoff/resume and closes only after source job submission with evidence', async () => {
  const rref = await freshJob('metric-service-lifecycle');
  let r = await act('u-it-ex1', 'metricsOpen', { requestId: randomUUID(), ref: rref });
  r = await command('u-it-ex1', r, 'start');
  r = await command('u-it-ex1', r, 'submit');
  assert.equal((await db!.pool.query('SELECT data FROM prima.it_jobs WHERE id=$1', [rref.recordId])).rows[0].data.status, 'todo');
  r = await command('u-it-ex1', r, 'resume');
  await act('u-it-ex1', 'jobStep', {
    id: rref.recordId,
    step: 'submit',
    note: 'Synthetic verified source work',
    proof: [
      {
        kind: 'document',
        name: 'synthetic.pdf',
        data: 'data:application/pdf;base64,' + Buffer.from('%PDF synthetic metrics service proof').toString('base64'),
      },
    ],
  });
  const before = await act('u-it-ex1', 'metricsBoard', {});
  assert.equal(before.rows.find((x: any) => x.stream.id === r.streamId).durations, null);
  const closed = await act('u-it-ex1', 'metricsSync', { requestId: randomUUID(), ref: rref });
  assert.equal(closed.terminal, 'committed');
  const after = await act('u-it-ex1', 'metricsBoard', {}),
    row = after.rows.find((x: any) => x.stream.id === r.streamId);
  assert.equal(row.stream.mode, 'closed');
  assert.equal(row.quality.requiredEvidenceComplete, true);
  assert.equal(row.quality.firstPassAccepted, null);
  assert.equal(row.durations.businessElapsedMinutes, null);
});
it('active identity losing IT role can recover only own receipt and tombstone a never-arrived UUID', async () => {
  const rref = await freshJob('metric-service-role-loss'),
    r = await act('u-it-ex1', 'metricsOpen', { requestId: randomUUID(), ref: rref });
  const saved = (await db!.pool.query("SELECT data FROM prima.users WHERE id='u-it-ex1'")).rows[0].data;
  try {
    await db!.pool.query('UPDATE prima.users SET data=data||\'{"department":"hr","itRole":null}\'::jsonb WHERE id=\'u-it-ex1\'');
    const receipt = await act('u-it-ex1', 'metricsReceipt', { requestId: r.requestId, kind: 'open' });
    assert.equal(receipt.streamId, r.streamId);
    const id = randomUUID();
    assert.equal((await act('u-it-ex1', 'metricsAbandon', { requestId: id, kind: 'open' })).terminal, 'rejected');
    assert.equal((await act('u-it-ex2', 'metricsReceipt', { requestId: r.requestId, kind: 'open' })).found, false);
    await assert.rejects(act('u-it-ex1', 'metricsOpen', { requestId: randomUUID(), ref: { ...rref, coverageSegment: 2 } }));
  } finally {
    await db!.pool.query("UPDATE prima.users SET data=$1 WHERE id='u-it-ex1'", [saved]);
  }
});
it('real RLS-hidden retired stream yields next scalar segment without exposing old owner history', async () => {
  const rref = await freshJob('metric-service-segment');
  await act('u-it-ex1', 'metricsOpen', { requestId: randomUUID(), ref: rref });
  await db!.pool.query('UPDATE prima.it_jobs SET data=data||\'{"assigneeId":"u-it-ex2"}\'::jsonb WHERE id=$1', [rref.recordId]);
  await act('u-it-ex1', 'metricsReconcile', { requestId: randomUUID(), ref: rref });
  const choices = await act('u-it-ex2', 'metricsChoices', {}),
    next = choices.refs.find((r: MetricRef) => r.recordId === rref.recordId);
  assert.equal(next.coverageSegment, 2);
  const visible = await db!.asUser('u-it-ex2', (_svc, _u, store) => store.list('itMetricStreams', {}));
  assert.equal(
    visible.some((s) => s.ref.recordId === rref.recordId),
    false,
  );
  await act('u-it-ex2', 'metricsOpen', { requestId: randomUUID(), ref: next });
  const old = await db!.pool.query(
    "SELECT data FROM prima.it_metric_streams WHERE data->'ref'->>'recordId'=$1 ORDER BY (data->'ref'->>'coverageSegment')::int",
    [rref.recordId],
  );
  assert.equal(old.rowCount, 2);
  assert.equal(old.rows[0].data.ownerId, 'u-it-ex1');
  assert.equal(old.rows[0].data.boundaryUnknown, true);
});
