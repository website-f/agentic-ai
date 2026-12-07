import 'reflect-metadata';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MemoryStore, PrimaService, generateDataset, myt } from '@prima/core';
import { GraphPlannerGateway, plannerDue, plannerGraphConfiguration, plannerSyncMinutes } from '../src/planner-graph';

// Prima to Microsoft Planner (plan step 7; Fauzan, 2 Dec 2026, "Build now, switch on in January"). Synthetic ids and a
// pretend Microsoft only; no provider is called.
const tenant = '11111111-2222-3333-4444-555555555555';
const client = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const oid = '99999999-8888-7777-6666-555555555551';
const plan = 'SynPlanAbcdefghij0123';
const env = {
  PLANNER_OUT_ENABLED: 'true',
  ENTRA_TENANT_ID: tenant,
  PLANNER_CLIENT_ID: client,
  PLANNER_CLIENT_SECRET: 's'.repeat(30),
  PLANNER_PLAN_ID: plan,
};

type Call = { url: string; method: string; headers: Record<string, string>; body: string };
function fakeGraph(answer: (c: Call) => { status: number; json?: unknown }) {
  const calls: Call[] = [];
  const http = (async (url: string, init: RequestInit = {}) => {
    const c: Call = {
      url,
      method: init.method ?? 'GET',
      headers: (init.headers ?? {}) as Record<string, string>,
      body: typeof init.body === 'string' ? init.body : String(init.body ?? ''),
    };
    calls.push(c);
    if (url.includes('login.microsoftonline.com'))
      return new Response(JSON.stringify({ access_token: 'tok-synthetic', expires_in: 3600 }), { status: 200 });
    const a = answer(c);
    return new Response(a.json === undefined ? null : JSON.stringify(a.json), { status: a.status });
  }) as typeof fetch;
  return { http, calls };
}
const task = {
  id: 'wt-1',
  title: 'Synthetic branch visit report',
  dueAt: '2026-12-10',
  done: false,
  assigneeEmail: null,
  assigneeOid: oid,
  planId: 'mock-plan-pwvsb',
  taskId: null as string | null,
};

describe('Prima to Microsoft Planner sender', () => {
  it('is off unless switched on with every setting', () => {
    assert.equal(plannerGraphConfiguration({}), null);
    assert.equal(plannerGraphConfiguration({ ...env, PLANNER_OUT_ENABLED: 'false' }), null);
    assert.equal(plannerGraphConfiguration({ ...env, PLANNER_PLAN_ID: '' }), null);
    assert.equal(plannerGraphConfiguration({ ...env, PLANNER_CLIENT_ID: 'not-a-guid' }), null);
    assert.equal(plannerGraphConfiguration({ ...env, PLANNER_CLIENT_SECRET: ' ' }), null);
    assert.deepEqual(plannerGraphConfiguration(env), { tenantId: tenant, clientId: client, clientSecret: 's'.repeat(30), planId: plan });
    assert.equal(plannerSyncMinutes({}), 15);
    assert.equal(plannerSyncMinutes({ PLANNER_SYNC_MINUTES: '2' }), 15);
    assert.equal(plannerSyncMinutes({ PLANNER_SYNC_MINUTES: '30' }), 30);
    assert.equal(plannerDue('2026-12-10'), '2026-12-10T09:30:00Z');
  });

  it('creates a new task in the approved plan, assigned to the person', async () => {
    const g = fakeGraph(() => ({ status: 201, json: { id: 'SynTaskAbcdefghij01' } }));
    const gw = new GraphPlannerGateway(plannerGraphConfiguration(env)!, g.http);
    assert.deepEqual(await gw.push(task), { taskId: 'SynTaskAbcdefghij01' });
    const post = g.calls.find((c) => c.method === 'POST' && c.url.endsWith('/planner/tasks'))!;
    assert.equal(post.headers.authorization, 'Bearer tok-synthetic');
    const body = JSON.parse(post.body);
    assert.equal(body.planId, plan, 'the configured plan, never the stand-in plan id');
    assert.equal(body.title, task.title);
    assert.equal(body.dueDateTime, '2026-12-10T09:30:00Z');
    assert.equal(body.percentComplete, 0);
    assert.deepEqual(Object.keys(body.assignments), [oid]);
    // A person with no Microsoft link goes in unassigned.
    const g2 = fakeGraph(() => ({ status: 201, json: { id: 'SynTaskAbcdefghij02' } }));
    await new GraphPlannerGateway(plannerGraphConfiguration(env)!, g2.http).push({ ...task, assigneeOid: null });
    assert.deepEqual(JSON.parse(g2.calls.find((c) => c.method === 'POST' && c.url.endsWith('/planner/tasks'))!.body).assignments, {});
  });

  it('updates a known task with its version, marks done at 100%, and makes it again if deleted in Planner', async () => {
    const g = fakeGraph((c) => (c.method === 'GET' ? { status: 200, json: { '@odata.etag': 'W/"syn-1"' } } : { status: 204 }));
    const gw = new GraphPlannerGateway(plannerGraphConfiguration(env)!, g.http);
    assert.deepEqual(await gw.push({ ...task, taskId: 'SynTaskAbcdefghij01', done: true }), { taskId: 'SynTaskAbcdefghij01' });
    const patch = g.calls.find((c) => c.method === 'PATCH')!;
    assert.equal(patch.headers['if-match'], 'W/"syn-1"');
    assert.equal(JSON.parse(patch.body).percentComplete, 100);
    const gone = fakeGraph((c) => (c.method === 'GET' ? { status: 404 } : { status: 201, json: { id: 'SynTaskAbcdefghij03' } }));
    assert.deepEqual(
      await new GraphPlannerGateway(plannerGraphConfiguration(env)!, gone.http).push({ ...task, taskId: 'SynTaskAbcdefghij01' }),
      { taskId: 'SynTaskAbcdefghij03' },
    );
  });

  it("reports a refusal without Microsoft's reply or the secret", async () => {
    const g = fakeGraph(() => ({ status: 403, json: { error: { message: 'secret-detail-from-provider' } } }));
    const gw = new GraphPlannerGateway(plannerGraphConfiguration(env)!, g.http);
    await assert.rejects(
      gw.push(task),
      (e: Error) =>
        /Planner did not take the new task \(403\)/.test(e.message) && !e.message.includes('secret-detail') && !e.message.includes('sss'),
    );
    await assert.rejects(gw.push({ ...task, taskId: 'bad id!' }), /not valid/);
  });

  it("the Planner system sign-in sends the waiting tasks with each person's Microsoft link", async () => {
    const ds = generateDataset({ today: '2026-12-02', now: myt('2026-12-02', '10:00') });
    const store = new MemoryStore(ds);
    const svc = new PrimaService(store, () => myt('2026-12-02', '10:00'));
    const pending = (await store.list('workTasks', {})).filter((t) => t.planner?.state === 'pending');
    assert.ok(pending.length > 0, 'the synthetic data has tasks waiting for Planner');
    await store.update('users', pending[0].userId, { entraOid: oid });
    const sent: { id: string; assigneeOid?: string | null }[] = [];
    svc.plannerGateway = {
      mode: 'graph',
      push: async (t) => (sent.push(t), { taskId: `SynTask${t.id.replace(/[^A-Za-z0-9]/g, '').padEnd(12, 'x')}` }),
    };
    const r = await svc.plannerSync(await svc.user('u-planner-sync'));
    assert.equal(r.mode, 'graph');
    assert.equal(r.sent, pending.length);
    assert.equal(sent.find((t) => t.id === pending[0].id)!.assigneeOid, oid);
    assert.equal((await store.get('workTasks', pending[0].id))!.planner!.state, 'synced');
  });
});
