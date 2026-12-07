import assert from 'node:assert/strict';
import { it } from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { workflowMetricProblems, METRIC_PINS, METRIC_ARGS } from '../src/it-workflow-metrics-readiness';
const tables = ['it_metric_streams', 'it_metric_receipts', 'it_metric_targets', 'it_metric_calendars'];
function fixture(): any[][] {
  const rel = tables.map((relname) => ({
    relname,
    relowner: 123,
    relrowsecurity: true,
    relforcerowsecurity: true,
    owns: false,
    sel: true,
    ins: relname !== tables[3],
    upd: relname === tables[0],
    del: false,
    trunc: false,
  }));
  const funcs = Object.entries(METRIC_PINS).map(([proname, hash]) => ({
    proname,
    hash,
    args: (METRIC_ARGS as Record<string, string>)[proname],
    proowner: 123,
    prosecdef: !['wm_hash', 'wm_shape', 'wm_ref', 'wm_quality', 'wm_timestamp', 'wm_calendar_valid'].includes(proname),
    proconfig: ['search_path=pg_catalog, prima'],
    public_exec: false,
    runtime_exec: ['wm_active', 'wm_role', 'wm_visible', 'wm_lock', 'wm_boundary', 'wm_next_segment'].includes(proname),
  }));
  const pol = tables.flatMap((t) => {
    const active = "prima.wm_active(current_setting('app.user_id',true))",
      visible = 'prima.wm_visible(id)',
      own = "data->>'ownerId'=current_setting('app.user_id',true) AND " + active,
      receipt = "data#>>'{receipt,userId}'=current_setting('app.user_id',true) AND " + active;
    const rows: any[][] = [
      ['wm_owner', '*', 'true', 'true', 123],
      ['wm_read', 'r', t === tables[0] ? visible : t === tables[1] ? receipt : active, null, 456],
    ];
    if (t !== tables[3])
      rows.push([
        'wm_insert',
        'a',
        null,
        t === tables[0] ? own : t === tables[1] ? receipt : "prima.wm_role(current_setting('app.user_id',true),'manager')",
        456,
      ]);
    if (t === tables[0]) rows.push(['wm_update', 'w', visible, visible, 456]);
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
  const tr = [
    ...tables.map((t) => [
      t,
      'wm_guard',
      t === tables[0] ? 'wm_stream_guard' : t === tables[1] ? 'wm_receipt_guard' : 'wm_config_guard',
      31,
      false,
    ]),
    ...[tables[0], tables[2]].map((t) => [t, 'wm_terminal', 'wm_terminal_guard', 21, true]),
  ].map(([relname, tgname, proname, tgtype, d]) => ({
    relname,
    tgname,
    proname,
    tgtype,
    tgdeferrable: d,
    tginitdeferred: d,
    function_schema: 'prima',
    pronargs: 0,
    unconditional: true,
    tgnargs: 0,
    argbytes: 0,
    columns: '',
    tgenabled: 'O',
    exact_function: true,
  }));
  return [
    rel,
    [{ oid: 456, rolsuper: false, rolbypassrls: false, schema_create: false }],
    funcs,
    pol,
    tr,
    tables.flatMap((relname) => [
      { relname, attname: 'id', type: 'text', attnotnull: true },
      { relname, attname: 'data', type: 'jsonb', attnotnull: true },
    ]),
    tables.map((relname) => ({ relname, convalidated: true, indisvalid: true, definition: 'PRIMARY KEY (id)' })),
    [
      {
        indisunique: true,
        indisvalid: true,
        definition:
          "CREATE UNIQUE INDEX wm_active_owner ON prima.it_metric_streams USING btree ((data ->> 'ownerId'::text)) WHERE ((data ->> 'mode'::text) = 'active'::text)",
      },
    ],
    ['users', 'it_jobs', 'it_tickets', 'web_settings', 'web_issues', 'web_companies', 'web_sites', 'web_domains', 'companies'].map(
      (relname) => ({
        relname,
        relowner: 123,
        relkind: 'r',
        sel: true,
        upd: true,
        relrowsecurity: true,
        relforcerowsecurity: true,
        owner_read: true,
        restricted: false,
      }),
    ),
  ];
}
async function run(r: any[][]) {
  let n = 0;
  return workflowMetricProblems({ query: async () => ({ rows: r[n++] }) } as never);
}
it('exact synthetic catalog passes without claiming PostgreSQL execution', async () => assert.deepEqual(await run(fixture()), []));
for (const [name, change] of [
  ['missing table', (r: any[][]) => r[0].pop()],
  ['mixed owners', (r: any[][]) => (r[0][1].relowner = 9)],
  ['calendar runtime write', (r: any[][]) => (r[0][3].ins = true)],
  ['mutable receipt', (r: any[][]) => (r[0][1].upd = true)],
  ['runtime schema create', (r: any[][]) => (r[1][0].schema_create = true)],
  ['body drift', (r: any[][]) => (r[2][0].hash = 'bad')],
  ['private execute', (r: any[][]) => (r[2][0].runtime_exec = true)],
  ['PUBLIC execute', (r: any[][]) => (r[2][0].public_exec = true)],
  ['balanced overload', (r: any[][]) => (r[2][0] = { ...r[2][1] })],
  ['wrong function owner', (r: any[][]) => (r[2][0].proowner = 8)],
  ['extra policy', (r: any[][]) => r[3].push({ ...r[3][0] })],
  ['conditional trigger', (r: any[][]) => (r[4][0].unconditional = false)],
  ['column limited trigger', (r: any[][]) => (r[4][0].columns = '2')],
  ['trigger args', (r: any[][]) => (r[4][0].argbytes = 3)],
  ['wrong function OID', (r: any[][]) => (r[4][0].exact_function = false)],
  ['immediate receipt constraint', (r: any[][]) => (r[4][4].tginitdeferred = false)],
  ['nullable identity', (r: any[][]) => (r[5][0].attnotnull = false)],
  ['invalid primary key', (r: any[][]) => (r[6][0].indisvalid = false)],
  ['inactive uniqueness', (r: any[][]) => (r[7][0].indisunique = false)],
  ['wrong active predicate', (r: any[][]) => (r[7][0].definition = r[7][0].definition.replace('active', 'queued'))],
  ['hidden source', (r: any[][]) => (r[8][0].owner_read = false)],
  ['restrictive inherited source', (r: any[][]) => (r[8][0].restricted = true)],
  ['missing source', (r: any[][]) => r[8].pop()],
  ['source cannot be locked', (r: any[][]) => (r[8][0].upd = false)],
] as const)
  it('fails closed: ' + name, async () => {
    const r = fixture();
    change(r);
    assert.notDeepEqual(await run(r), []);
  });
it('sanitizes catalog errors', async () =>
  assert.deepEqual(
    await workflowMetricProblems({
      query: async () => {
        throw Error('private details');
      },
    } as never),
    ['METRICS_SCHEMA_UNAVAILABLE'],
  ));
it('every function pin matches actual isolated module', () => {
  const s = readFileSync(
    resolve(
      process.cwd(),
      process.cwd().endsWith('/apps/api') ? '../../db/modules/it-workflow-metrics-v1.sql' : 'db/modules/it-workflow-metrics-v1.sql',
    ),
    'utf8',
  );
  for (const [name, pin] of Object.entries(METRIC_PINS)) {
    const m = s.match(new RegExp('CREATE (?:OR REPLACE )?FUNCTION prima\\.' + name + '\\([^;]*?AS \\$\\$([\\s\\S]*?)\\$\\$;'));
    assert.ok(m, name);
    assert.equal(createHash('md5').update(m[1]).digest('hex'), pin, name);
  }
  assert.ok(s.trim().endsWith('COMMIT;'));
  assert.match(s, /DEFERRABLE INITIALLY DEFERRED/);
  assert.doesNotMatch(s, /GRANT UPDATE ON prima\.users/);
});

it('accepts PostgreSQL deparsed text-array path casts without weakening policy identity', async () => {
  const r = fixture();
  for (const row of r[3])
    for (const key of ['qual', 'chk'])
      if (typeof row[key] === 'string')
        row[key] = row[key]
          .replace("#>>'{receipt,userId}'", "#>> '{receipt,userId}'::text[]")
          .replace("'app.user_id',true", "'app.user_id'::text, true");
  assert.deepEqual(await run(r), []);
});
it('rejects changed JSON receipt path despite deparse cast normalization', async () => {
  const r = fixture();
  const row = r[3].find((x) => x.relname === 'it_metric_receipts' && x.polname === 'wm_read');
  row.qual = row.qual.replace("'{receipt,userId}'", "'{receipt,actorId}'::text[]");
  assert.notDeepEqual(await run(r), []);
});
it('never strips cast-looking text or parentheses inside quoted policy literals', async () => {
  for (const replacement of ['app.user_id::text', 'app.user_id()', 'app.user_ id']) {
    const r = fixture();
    const row = r[3].find((x) => x.relname === 'it_metric_receipts' && x.polname === 'wm_read');
    row.qual = row.qual.replace('app.user_id', replacement);
    assert.notDeepEqual(await run(r), []);
  }
});
