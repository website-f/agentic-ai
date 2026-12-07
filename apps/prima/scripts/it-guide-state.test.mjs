import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const compile = (p) =>
  ts.transpileModule(fs.readFileSync(new URL('../apps/web/src/' + p, import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  }).outputText;
const url = (s) => 'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
const { workflows, sourceTabs, nextJobSteps } = await import(url(compile('it-guide/catalog.ts')));
test('19 guidance groupings are unique, fixed and explicitly not deployed module/AI promises', () => {
  assert.equal(workflows.length, 19);
  assert.equal(new Set(workflows.map((x) => x.id)).size, 19);
  for (const f of workflows) {
    assert.ok(f.steps.length);
    assert.ok(f.inputs && f.checker && f.approver && f.overseer);
  }
  assert.match(workflows.find((f) => f.id === 'arisha_drafts_import').setup, /deterministic.*not a live answer/);
  assert.match(workflows.find((f) => f.id === 'powerbi_reference').setup, /not enabled/);
});
test('onboarding governance preserves two exact-scope approvals, HR application and Manager-approved delegation as pending', () => {
  const f = workflows.find((x) => x.id === 'joining_leaving'),
    text = f.steps.join(' ');
  assert.match(text, /CoS and the relevant Company Head must both approve.*HR Admin/);
  assert.match(text, /IT Lead.*delegation requires IT Manager approval/);
  assert.match(f.setup, /Directory verification and actual application remain unavailable/);
});
test('guide navigation is intersection of actual source role and rendered permitted tabs, never generic full access', () => {
  const all = ['mine', 'jobs', 'work', 'team', 'plan', 'assets', 'maintenance', 'rental', 'systems', 'onboarding', 'import', 'websites'];
  assert.deepEqual(sourceTabs({ role: 'team', kpis: null }, all), ['mine']);
  assert.deepEqual(sourceTabs({ role: 'hr', kpis: {} }, all), ['jobs', 'team']);
  assert.deepEqual(sourceTabs({ role: 'finance', kpis: {} }, all), ['assets', 'rental']);
  assert.equal(sourceTabs({ role: 'manager', kpis: {}, assigner: true }, all).includes('import'), false);
  assert.deepEqual(sourceTabs({ role: 'unknown', kpis: {} }, all), []);
  assert.deepEqual(sourceTabs({ role: 'view', kpis: {} }, ['jobs']), ['jobs']);
});
test('next actions require exact server booleans, expose only permitted records and flag missing proof', () => {
  const jobs = [
    {
      job: { id: 'a', title: 'Allowed synthetic job', status: 'doing', dueOn: '2026-11-02', proof: [], assignee: 'Synthetic' },
      can: { submit: true },
    },
    { job: { id: 'private', title: 'NO_PERMISSION', status: 'todo', dueOn: '2026-11-01' }, can: { start: false } },
    { job: { id: 'bad', title: 'TRUTHY_NOT_ALLOWED', status: 'todo' }, can: { start: 'yes' } },
  ];
  const result = nextJobSteps({ jobs });
  assert.equal(result.length, 1);
  assert.equal(result[0].id, 'a');
  assert.match(result[0].missing, /proof is missing/);
  assert.equal(result[0].recordVersion, null);
  assert.doesNotMatch(JSON.stringify(result), /NO_PERMISSION|TRUTHY_NOT_ALLOWED/);
});
test('reviewers get review guidance, not automatic approval; jobs sorted and bounded', () => {
  const jobs = Array.from({ length: 12 }, (_, i) => ({
    job: { id: String(i), title: 'Synthetic', status: 'submitted', dueOn: `2026-11-${String(12 - i).padStart(2, '0')}`, proof: [{}] },
    can: { accept: true },
    nextCheck: 'Manager',
  }));
  const result = nextJobSteps({ jobs });
  assert.equal(result.length, 8);
  assert.equal(result[0].dueOn, '2026-11-01');
  assert.match(result[0].action, /Review evidence/);
});
import { HttpApi } from './http-test-loader.mjs';
function client() {
  const c = new HttpApi('https://synthetic.invalid');
  c.ready = async () => ({
    ms: { account: () => ({ homeAccountId: 'a', tenantId: 't', localAccountId: 'o' }), token: async () => 'synthetic-token' },
  });
  return c;
}
test('guide transport pins same actor token and performs only GET identity/IT reads', async () => {
  const old = global.fetch,
    c = client(),
    calls = [];
  global.fetch = async (path, options) => {
    calls.push({ path, options });
    return { ok: true, json: async () => (path.endsWith('/me') ? { user: { id: 'u1' } } : { role: 'team', jobs: [] }) };
  };
  try {
    const result = await c.itGuidanceBoard('u1');
    assert.equal(result.userId, 'u1');
    assert.ok(result.observedAt);
    assert.deepEqual(
      calls.map((x) => [x.path, x.options.method]),
      [
        ['https://synthetic.invalid/api/me', 'GET'],
        ['https://synthetic.invalid/api/it', 'GET'],
      ],
    );
    assert.ok(calls.every((c) => c.options.headers.authorization === 'Bearer synthetic-token'));
  } finally {
    global.fetch = old;
  }
});
test('wrong/integration user and account switches reject guide data before disclosure', async () => {
  const old = global.fetch;
  try {
    for (const mode of ['wrong', 'integration', 'switch-before', 'switch-after']) {
      const c = client();
      let selected = 'a',
        reads = 0;
      c.ready = async () => ({
        ms: {
          account: () => ({ homeAccountId: selected, tenantId: 't', localAccountId: 'o' }),
          token: async () => {
            if (mode === 'switch-before') selected = 'b';
            return 'token';
          },
        },
      });
      global.fetch = async (path) => ({
        ok: true,
        json: async () => {
          if (path.endsWith('/me')) return { user: { id: mode === 'wrong' ? 'other' : 'u1', integration: mode === 'integration' } };
          reads++;
          if (mode === 'switch-after') selected = 'b';
          return { role: 'team', jobs: [] };
        },
      });
      await assert.rejects(c.itGuidanceBoard('u1'));
      assert.equal(reads, mode === 'switch-after' ? 1 : 0);
    }
  } finally {
    global.fetch = old;
  }
});

test('procurement and rental guide distinguish evidence recording from approvals and bank execution', () => {
  const p = workflows.find((x) => x.id === 'purchases');
  assert.match(p.steps.join(' '), /partial\/full receipts.*invoice quantities and unit prices/);
  assert.match(p.steps.join(' '), /separate advance exception.*COO then CEO/);
  assert.match(p.setup, /navigation is not authority/);
  assert.match(
    workflows.find((x) => x.id === 'rentals').steps.join(' '),
    /independent Manager.*Finance approves.*superseded original is not payable/,
  );
});
