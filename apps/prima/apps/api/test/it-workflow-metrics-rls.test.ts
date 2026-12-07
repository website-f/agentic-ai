/** Disposable localhost PostgreSQL only; no live installation, credentials or provider calls. */
import assert from 'node:assert/strict';
import { before, after, it } from 'node:test';
import { Client, type PoolClient } from 'pg';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { workflowMetricProblems } from '../src/it-workflow-metrics-readiness';
const base = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(base).hostname)) throw Error('Disposable localhost database required');
const DB = 'prima_workflow_metrics_test',
  OWNER = 'prima_workflow_metrics_owner',
  url = new URL(base);
url.pathname = '/' + DB;
url.username = OWNER;
url.password = 'local-test-only';
const serialize = (v: any): string =>
  v === null || typeof v !== 'object'
    ? JSON.stringify(v)
    : Array.isArray(v)
      ? '[' + v.map(serialize).join(',') + ']'
      : '{' +
        Object.keys(v)
          .sort()
          .map((k) => JSON.stringify(k) + ':' + serialize(v[k]))
          .join(',') +
        '}';
const hash = (v: any) => createHash('sha256').update(serialize(v)).digest('hex'),
  now = () => new Date().toISOString();
async function connect(cs = url.toString()) {
  const c = new Client({ connectionString: cs });
  await c.connect();
  return c;
}
async function insert(c: Client, t: string, d: any) {
  return c.query(`INSERT INTO prima.${t}(id,data)VALUES($1,$2)`, [d.id, d]);
}
async function as<T>(uid: string, fn: (c: Client) => Promise<T>) {
  const c = await connect();
  try {
    await c.query('BEGIN');
    await c.query('SET LOCAL ROLE prima_app');
    await c.query(
      "SELECT set_config('app.user_id',$1,true),set_config('app.company_ids','merdeka',true),set_config('app.walls','act,asset_read,asset_write',true)",
      [uid],
    );
    const result = await fn(c);
    await c.query('COMMIT');
    return result;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    await c.end();
  }
}
const users = [
  ['staff', 'executive'],
  ['other', 'executive'],
  ['lead', 'lead'],
  ['manager', 'manager'],
].map(([id, itRole]) => ({ id, name: id, role: 'pwvsb_officer', department: 'it', itRole, companyIds: ['merdeka'], siteIds: [] }));
const job = (id: string) => ({
  id,
  assigneeId: 'staff',
  status: 'doing',
  returns: 0,
  technical: true,
  dueOn: '2099-01-01',
  log: [],
  proof: [],
  submittedAt: null,
  acceptedAt: null,
  checkedBy: null,
});
const path = (f: string) => resolve(process.cwd(), process.cwd().endsWith('/apps/api') ? '../../' + f : f);
before(async () => {
  const c = await connect(base);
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
  const a = await connect();
  try {
    assert.equal((await a.query('SELECT rolsuper FROM pg_roles WHERE rolname=current_user')).rows[0].rolsuper, false);
    await a.query(readFileSync(path('db/migrations/001_init.sql'), 'utf8'));
    await a.query(`GRANT prima_app TO ${OWNER}`);
    for (const u of users) await insert(a, 'users', u);
    for (const id of [
      'happy',
      'rollback',
      'cancel',
      'race-one',
      'race-two',
      'boundary',
      'forged',
      'segment',
      'completed',
      'misattributed',
      'review',
    ])
      await insert(a, 'it_jobs', job(id));
    await a.query(readFileSync(path('db/modules/it-workflow-metrics-v1.sql'), 'utf8'));
  } finally {
    await a.end();
  }
});
after(async () => {
  const c = await connect(base);
  try {
    await c.query(`DROP DATABASE IF EXISTS ${DB} WITH(FORCE)`);
  } finally {
    await c.end();
  }
});
async function opening(id: string, uid = 'staff', segment = 1): Promise<any> {
  const ref = { workflow: 'job', recordId: id, stage: 'work', cycle: 1, coverageSegment: segment, complexity: 'unclassified' },
    c = await connect();
  let sourceVersion: string;
  try {
    sourceVersion = (await c.query('SELECT prima.wm_source_hash($1,$2,prima.wm_source($2)) hash', [uid, ref])).rows[0].hash;
  } finally {
    await c.end();
  }
  const at = now(),
    requestId = randomUUID(),
    sid = 'metric:' + hash(ref),
    e = {
      id: requestId,
      streamId: sid,
      sequence: 1,
      requestId,
      payloadHash: hash({ action: 'open', ref }),
      actorId: uid,
      at,
      action: 'opened',
      sourceVersion,
      mode: 'queued',
      waiting: null,
    };
  return {
    id: sid,
    ref,
    ownerId: uid,
    sourceVersion,
    openedAt: at,
    version: 1,
    mode: 'queued',
    target: null,
    closedQuality: null,
    boundaryUnknown: false,
    calendar: null,
    events: [e],
    coverage: 'prospective_only',
  };
}
function receipt(s: any) {
  const e = s.events.at(-1),
    kind = ({ opened: 'open', domain_closed: 'sync', boundary_unknown: 'reconcile' } as any)[e.action] ?? e.action;
  return {
    id: e.actorId + ':' + e.requestId,
    receipt: {
      serviceId: 'it-workflow-metrics',
      userId: e.actorId,
      requestId: e.requestId,
      kind,
      terminal: 'committed',
      streamId: s.id,
      version: s.version,
      payloadHash: e.payloadHash,
      at: e.at,
    },
  };
}
async function save(s: any, update = false) {
  return as(s.events.at(-1).actorId, async (c) => {
    if (update) assert.equal((await c.query('UPDATE prima.it_metric_streams SET data=$1 WHERE id=$2', [s, s.id])).rowCount, 1);
    else await insert(c, 'it_metric_streams', s);
    await insert(c, 'it_metric_receipts', receipt(s));
  });
}
function transition(s: any, action: string, waiting: any = null) {
  const x = structuredClone(s),
    requestId = randomUUID(),
    at = now(),
    mode = ({ start: 'active', resume: 'active', pause: 'queued', wait: 'external_wait', submit: 'submitted' } as any)[action],
    input = { requestId, streamId: s.id, expectedVersion: s.version, sourceVersion: s.sourceVersion, action, waiting };
  x.version++;
  x.mode = mode;
  x.events.push({
    id: requestId,
    streamId: s.id,
    sequence: x.version,
    requestId,
    payloadHash: hash(input),
    actorId: s.ownerId,
    at,
    action,
    sourceVersion: s.sourceVersion,
    mode,
    waiting,
  });
  return x;
}
it('actual forced RLS and exact catalog; private source helper denied without user UPDATE grant', async () => {
  assert.deepEqual(await as('staff', (c) => workflowMetricProblems(c as unknown as PoolClient)), []);
  await assert.rejects(as('staff', (c) => c.query('SELECT prima.wm_source(\'{"workflow":"job"}\')')));
  assert.equal(
    (await as('staff', (c) => c.query("SELECT has_table_privilege('prima_app','prima.users','UPDATE') allowed"))).rows[0].allowed,
    false,
  );
});
it('real owner can open/start/wait/resume/pause; receipts persist exact kinds', async () => {
  let s = await opening('happy');
  await save(s);
  for (const action of ['start', 'wait', 'resume', 'pause']) {
    s = transition(
      s,
      action,
      action === 'wait'
        ? { reason: 'supplier', ownerId: 'other', note: 'Await supplier evidence', reviewAt: new Date(Date.now() + 3600000).toISOString() }
        : null,
    );
    await save(s, true);
  }
  assert.equal((await as('staff', (c) => c.query('SELECT data FROM prima.it_metric_streams WHERE id=$1', [s.id]))).rows[0].data.version, 5);
  assert.equal((await as('other', (c) => c.query('SELECT data FROM prima.it_metric_receipts'))).rowCount, 0);
});
it('missing terminal receipt rolls back operation', async () => {
  const s = await opening('rollback');
  await assert.rejects(
    as('staff', (c) => insert(c, 'it_metric_streams', s)),
    /receipt/i,
  );
  assert.equal((await as('staff', (c) => c.query('SELECT 1 FROM prima.it_metric_streams WHERE id=$1', [s.id]))).rowCount, 0);
});
it('exact UUID abandon prevents later arrival across kinds', async () => {
  const s = await opening('cancel'),
    e = s.events[0],
    kind = 'target';
  await as('staff', (c) =>
    insert(c, 'it_metric_receipts', {
      id: 'staff:' + e.requestId,
      receipt: {
        serviceId: 'it-workflow-metrics',
        userId: 'staff',
        requestId: e.requestId,
        kind,
        terminal: 'rejected',
        streamId: null,
        version: null,
        payloadHash: hash({ abandoned: kind, requestId: e.requestId }),
        at: now(),
      },
    }),
  );
  await assert.rejects(save(s));
});
it('forged source, extra fields and numeric-string version cannot start timing', async () => {
  for (const patch of [{ sourceVersion: '0'.repeat(64) }, { version: '1' }, { hiddenPayload: 'forbidden' }, { ownerId: 'other' }]) {
    const s = { ...(await opening('forged')), ...patch };
    await assert.rejects(save(s));
  }
});
it('two simultaneous active streams for same owner cannot double-count', async () => {
  const a = await opening('race-one'),
    b = await opening('race-two');
  await save(a);
  await save(b);
  const results = await Promise.allSettled([save(transition(a, 'start'), true), save(transition(b, 'start'), true)]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
});
it('immutable history cannot be rewritten and fabricated success cannot recover', async () => {
  const s = await opening('forged');
  await save(s);
  const x = transition(s, 'start');
  x.events[0].at = '2000-01-01T00:00:00Z';
  await assert.rejects(save(x, true));
  const r = receipt(s);
  r.id = 'staff:' + randomUUID();
  r.receipt.requestId = r.id.slice(6);
  r.receipt.version = 99;
  await assert.rejects(as('staff', (c) => insert(c, 'it_metric_receipts', r)));
});
it('boundary change closes with permanent unknown quality and permits only next prospective segment', async () => {
  let s = await opening('segment');
  await save(s);
  const a = await connect();
  try {
    await a.query("UPDATE prima.it_jobs SET data=jsonb_set(data,'{assigneeId}','\"other\"') WHERE id='segment'");
  } finally {
    await a.end();
  }
  assert.equal((await as('staff', (c) => c.query('SELECT prima.wm_boundary($1) changed', [s.id]))).rows[0].changed, true);
  const requestId = randomUUID(),
    at = now();
  s = {
    ...s,
    version: 2,
    mode: 'closed',
    boundaryUnknown: true,
    closedQuality: {
      firstPassAccepted: null,
      returnCount: null,
      reopenedCount: null,
      requiredEvidenceComplete: null,
      errorCount: null,
      requesterConfirmed: null,
      evidenceRefs: [],
    },
    events: [
      ...s.events,
      {
        id: requestId,
        streamId: s.id,
        sequence: 2,
        requestId,
        payloadHash: hash({ action: 'boundary_unknown', ref: s.ref }),
        actorId: 'staff',
        at,
        action: 'boundary_unknown',
        sourceVersion: s.sourceVersion,
        mode: 'closed',
        waiting: null,
      },
    ],
  };
  await save(s, true);
  assert.equal((await as('other', (c) => c.query('SELECT 1 FROM prima.it_metric_streams WHERE id=$1', [s.id]))).rowCount, 0);
  assert.equal((await as('other', (c) => c.query('SELECT prima.wm_next_segment($1) segment', [s.ref]))).rows[0].segment, 2);
  await assert.rejects(save(await opening('segment', 'other', 3)));
  await save(await opening('segment', 'other', 2));
});
it('conditional trigger, private EXECUTE drift and disabled uniqueness fail readiness', async () => {
  const a = await connect();
  try {
    for (const ddl of [
      'GRANT EXECUTE ON FUNCTION prima.wm_source(jsonb) TO prima_app',
      'DROP INDEX prima.wm_active_owner',
      'DROP TRIGGER wm_guard ON prima.it_metric_streams;CREATE TRIGGER wm_guard BEFORE INSERT OR UPDATE OR DELETE ON prima.it_metric_streams FOR EACH ROW WHEN(false) EXECUTE FUNCTION prima.wm_stream_guard()',
    ]) {
      await a.query('BEGIN');
      await a.query(ddl);
      await a.query('SET LOCAL ROLE prima_app');
      assert.notDeepEqual(await workflowMetricProblems(a as unknown as PoolClient), []);
      await a.query('ROLLBACK');
    }
  } finally {
    await a.end();
  }
});

it('runtime cannot configure a calendar or access private source authority', async () => {
  await assert.rejects(
    as('manager', (c) =>
      insert(c, 'it_metric_calendars', {
        id: 'calendar:1',
        calendar: {
          version: 1,
          timezone: 'Asia/Kuala_Lumpur',
          weekdays: [1, 2, 3, 4, 5],
          windows: [{ fromMinute: 540, toMinute: 1020 }],
          holidays: [],
        },
      }),
    ),
  );
  await assert.rejects(
    as('staff', (c) =>
      c.query('SELECT prima.wm_authority($1,$2)', [
        'other',
        { workflow: 'job', recordId: 'completed', stage: 'work', cycle: 1, coverageSegment: 1, complexity: 'unclassified' },
      ]),
    ),
  );
});
async function finishSource(s: any, byId: string) {
  const a = await connect(),
    at = now();
  try {
    await a.query('UPDATE prima.it_jobs SET data=data||$1::jsonb WHERE id=$2', [
      { status: 'submitted', submittedAt: at, log: [{ what: 'submit', byId, at }] },
      s.ref.recordId,
    ]);
    const sourceVersion = (await a.query('SELECT prima.wm_source_hash($1,$2,prima.wm_source($2)) hash', [s.ownerId, s.ref])).rows[0].hash,
      requestId = randomUUID(),
      quality = {
        firstPassAccepted: null,
        returnCount: 0,
        reopenedCount: null,
        requiredEvidenceComplete: false,
        errorCount: null,
        requesterConfirmed: null,
        evidenceRefs: [],
      };
    return {
      ...s,
      sourceVersion,
      version: s.version + 1,
      mode: 'closed',
      closedQuality: quality,
      events: [
        ...s.events,
        {
          id: requestId,
          streamId: s.id,
          sequence: s.version + 1,
          requestId,
          payloadHash: hash({ action: 'domain_closed', ref: s.ref }),
          actorId: s.ownerId,
          at,
          action: 'domain_closed',
          sourceVersion,
          mode: 'closed',
          waiting: null,
        },
      ],
    };
  } finally {
    await a.end();
  }
}
it('normal close is tied to actual source submit actor, date and quality', async () => {
  const s = await opening('completed');
  await save(s);
  const closed = await finishSource(s, 'staff');
  await save(closed, true);
  assert.equal(
    (await as('staff', (c) => c.query('SELECT data FROM prima.it_metric_streams WHERE id=$1', [s.id]))).rows[0].data.boundaryUnknown,
    false,
  );
});
it('another actor completion is not credited to old owner; only unknown boundary permitted', async () => {
  const s = await opening('misattributed');
  await save(s);
  const forged = await finishSource(s, 'other');
  await assert.rejects(save(forged, true));
  assert.equal((await as('staff', (c) => c.query('SELECT prima.wm_boundary($1) changed', [s.id]))).rows[0].changed, true);
});
it('Manager observer does not reassign a Lead-owned review timer', async () => {
  const a = await connect();
  let s: any;
  try {
    await a.query("UPDATE prima.it_jobs SET data=data||$1::jsonb WHERE id='review'", [
      { status: 'submitted', submittedAt: now(), log: [{ what: 'submit', byId: 'staff', at: now() }] },
    ]);
    s = await opening('review', 'lead');
    s.ref.stage = 'check';
    s.id = 'metric:' + hash(s.ref);
    s.sourceVersion = (await a.query('SELECT prima.wm_source_hash($1,$2,prima.wm_source($2)) hash', ['lead', s.ref])).rows[0].hash;
    Object.assign(s.events[0], { streamId: s.id, sourceVersion: s.sourceVersion, payloadHash: hash({ action: 'open', ref: s.ref }) });
  } finally {
    await a.end();
  }
  await save(s);
  const owner = await connect();
  try {
    const observed = (await owner.query('SELECT prima.wm_authority($1,$2) authority', ['manager', s.ref])).rows[0].authority;
    assert.equal(observed.ownerId, 'lead');
    assert.equal(observed.boundaryChanged, false);
    assert.equal(observed.canTrackOwn, false);
  } finally {
    await owner.end();
  }
});
it('linked website scope does not gain all-company visibility from definer existence', async () => {
  const a = await connect();
  try {
    await a.query("INSERT INTO prima.companies(id,data)VALUES('ungranted',$1)", [{ id: 'ungranted', name: 'Synthetic ungranted company' }]);
    await insert(a, 'web_issues', { id: 'scope-issue', companyId: 'ungranted', itTicketId: 'scope-ticket' });
    await a.query('BEGIN');
    await a.query("SELECT set_config('app.company_ids','',true)");
    assert.equal(
      (await a.query("SELECT prima.wm_web_scope('manager',$1) visible", [{ id: 'scope-ticket', sourceRef: 'web:scope-issue' }])).rows[0]
        .visible,
      false,
    );
    await a.query("SELECT set_config('app.company_ids','ungranted',true)");
    assert.equal(
      (await a.query("SELECT prima.wm_web_scope('manager',$1) visible", [{ id: 'scope-ticket', sourceRef: 'web:scope-issue' }])).rows[0]
        .visible,
      true,
    );
    await a.query("SELECT set_config('app.company_ids','',true)");
    assert.equal(
      (await a.query("SELECT prima.wm_web_scope('manager',$1) visible", [{ id: 'scope-ticket', sourceRef: 'web:scope-issue' }])).rows[0]
        .visible,
      false,
    );
    await a.query('ROLLBACK');
  } finally {
    await a.end();
  }
});
