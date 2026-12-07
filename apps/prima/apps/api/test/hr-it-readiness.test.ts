import assert from 'node:assert/strict';
import { it } from 'node:test';
import { hrItProblems, HR_IT_FUNCTION_PINS } from '../src/hr-it-readiness';
function fixture() {
  const tables = ['hr_it_requests', 'hr_it_approvals', 'hr_it_delegations', 'hr_it_authority_mappings', 'hr_it_receipts'];
  const rel = tables.map((relname) => ({
    relname,
    relrowsecurity: true,
    relforcerowsecurity: true,
    relowner: 123,
    owns: false,
    sel: true,
    ins: relname !== 'hr_it_authority_mappings',
    upd: ['hr_it_requests', 'hr_it_delegations'].includes(relname),
    del: false,
    trunc: false,
  }));
  const funcs = Object.entries(HR_IT_FUNCTION_PINS).map(([proname, p]) => ({
    proname,
    hash: p.hash,
    prosecdef: p.definer,
    function_owner: 123,
    app_owns: false,
    app_exec: ['hr_it_visible', 'hr_it_mapping_visible', 'hr_it_validate', 'hr_it_active'].includes(proname),
    public_exec: false,
    proconfig: ['search_path=pg_catalog, prima'],
  }));
  const policies = tables.flatMap((t) => {
    const read =
      t === 'hr_it_requests'
        ? 'prima.hr_it_visible(data)'
        : t === 'hr_it_receipts'
          ? "data->>'userId'=current_setting('app.user_id',true)"
          : t === 'hr_it_authority_mappings'
            ? 'prima.hr_it_mapping_visible(data)'
            : `EXISTS(SELECT 1 FROM prima.hr_it_requests r WHERE r.id=${t}.data->>'requestId' AND prima.hr_it_visible(r.data))`;
    const rows: any[] = [
      ['hr_it_read', 'r', read, null, 0],
      ['hr_it_setup', '*', 'true', 'true', 123],
    ];
    if (t !== 'hr_it_authority_mappings') rows.push(['hr_it_insert', 'a', null, 'true', 0]);
    if (['hr_it_requests', 'hr_it_delegations'].includes(t)) rows.push(['hr_it_update', 'w', read, 'true', 0]);
    return rows.map(([polname, polcmd, qual, chk, role]) => ({
      relname: t,
      polname,
      polcmd,
      qual,
      chk,
      polroles: [role],
      polpermissive: true,
    }));
  });
  const triggers = tables.map((relname) => ({
    relname,
    tgenabled: 'O',
    tgtype: relname === 'hr_it_authority_mappings' ? 31 : 23,
    proname: relname === 'hr_it_authority_mappings' ? 'hr_it_mapping_guard' : 'hr_it_guard',
    exact_function: true,
  }));
  const columns = tables.flatMap((relname) => [
    { relname, attname: 'id', type: 'text', attnotnull: true },
    { relname, attname: 'data', type: 'jsonb', attnotnull: true },
  ]);
  const keys = tables.map((relname) => ({ relname, convalidated: true, definition: 'PRIMARY KEY (id)' }));
  const definitions = {
    hr_it_subject_active:
      "CREATE UNIQUE INDEX hr_it_subject_active ON prima.hr_it_requests USING btree ((data #>> '{subject,kind}'::text[]), (data #>> '{subject,id}'::text[]), (data ->> 'companyId'::text)) WHERE ((data ->> 'status'::text) <> 'cancelled'::text)",
    hr_it_target_active:
      "CREATE UNIQUE INDEX hr_it_target_active ON prima.hr_it_requests USING btree ((data ->> 'targetUserId'::text), (data ->> 'companyId'::text)) WHERE (((data ->> 'status'::text) <> 'cancelled'::text) AND ((data ->> 'targetUserId'::text) IS NOT NULL))",
    hr_it_approval_sequence:
      "CREATE UNIQUE INDEX hr_it_approval_sequence ON prima.hr_it_approvals USING btree ((data ->> 'requestId'::text), (data ->> 'sequence'::text))",
    hr_it_mapping_identity:
      "CREATE UNIQUE INDEX hr_it_mapping_identity ON prima.hr_it_authority_mappings USING btree ((data ->> 'kind'::text), (data ->> 'companyId'::text), (data ->> 'userId'::text))",
  };
  const indexes = Object.entries(definitions).map(([name, definition]) => ({ name, definition, indisunique: true, indisvalid: true }));
  return [rel, [{ rolsuper: false, rolbypassrls: false }], funcs, policies, triggers, columns, keys, indexes];
}
async function run(rows: any[][]) {
  let i = 0;
  return hrItProblems({ query: async () => ({ rows: rows[i++] }) } as never);
}
it('reviewed synthetic catalog passes, not proof of live PostgreSQL', async () => assert.deepEqual(await run(fixture()), []));
for (const [name, mutate] of [
  ['mixed table ownership', (r: any[][]) => (r[0][2].relowner = 999)],
  ['mapping app INSERT', (r: any[][]) => (r[0][3].ins = true)],
  ['approval UPDATE', (r: any[][]) => (r[0][1].upd = true)],
  ['receipt DELETE', (r: any[][]) => (r[0][4].del = true)],
  ['disabled FORCE', (r: any[][]) => (r[0][0].relforcerowsecurity = false)],
  ['app owns table', (r: any[][]) => (r[0][0].owns = true)],
  ['bypass role', (r: any[][]) => (r[1][0].rolbypassrls = true)],
  ['function drift', (r: any[][]) => (r[2][0].hash = 'bad')],
  ['function wrong security mode', (r: any[][]) => (r[2][0].prosecdef = !r[2][0].prosecdef)],
  ['public function execution', (r: any[][]) => (r[2][0].public_exec = true)],
  ['internal helper execute leaked', (r: any[][]) => (r[2].find((x) => x.proname === 'hr_it_latest_approval').app_exec = true)],
  ['wrong definer owner', (r: any[][]) => (r[2][0].function_owner = 999)],
  ['app owns definer', (r: any[][]) => (r[2][0].app_owns = true)],
  [
    'unqualified outer policy',
    (r: any[][]) => {
      const p = r[3].find((x) => x.relname === 'hr_it_approvals' && x.polname === 'hr_it_read');
      p.qual = p.qual.replace('hr_it_approvals.data', 'data');
    },
  ],
  ['widened read policy', (r: any[][]) => (r[3][0].qual += ' OR true')],
  ['missing mapping guard', (r: any[][]) => r[4].splice(3, 1)],
  ['duplicate table guard', (r: any[][]) => (r[4][1].relname = r[4][0].relname)],
  ['nullable payload', (r: any[][]) => (r[5][1].attnotnull = false)],
  ['missing PK', (r: any[][]) => r[6].pop()],
  ['lost duplicate index', (r: any[][]) => r[7].pop()],
  ['invalid index', (r: any[][]) => (r[7][0].indisvalid = false)],
] as const)
  it('fails closed: ' + name, async () => {
    const f = fixture();
    mutate(f);
    assert.notDeepEqual(await run(f), []);
  });
it('errors do not expose database contents', async () =>
  assert.deepEqual(
    await hrItProblems({
      query: async () => {
        throw Error('private');
      },
    } as never),
    ['HR_IT_SCHEMA_UNAVAILABLE'],
  ));
