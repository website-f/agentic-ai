import assert from 'node:assert/strict';
import { it } from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { procurementProblems, PROCUREMENT_PINS, PROCUREMENT_ARGS } from '../src/procurement-readiness';
const tables = ['it_purchase_finance_authorities', 'it_procurement_packets', 'it_procurement_receipts'];
function fixture(): any[][] {
  const rel = tables.map((relname) => ({
    relname,
    relowner: 123,
    relrowsecurity: true,
    relforcerowsecurity: true,
    owns: false,
    sel: true,
    ins: relname !== 'it_purchase_finance_authorities',
    upd: relname === 'it_procurement_packets',
    del: false,
    trunc: false,
  }));
  const funcs = Object.entries(PROCUREMENT_PINS).map(([proname, hash]) => ({
    proname,
    hash,
    args: PROCUREMENT_ARGS[proname],
    proowner: 123,
    prosecdef: !['ip_hash', 'ip_shape', 'ip_purchase_hash', 'ip_input', 'ip_authority_guard'].includes(proname),
    proconfig: ['search_path=pg_catalog, prima'],
    public_exec: false,
    runtime_exec: ['ip_role', 'ip_visible', 'ip_asset_admitted'].includes(proname),
  }));
  const pol = tables.flatMap((relname) => {
    const a = relname === tables[0],
      p = relname === tables[1],
      v = a
        ? "prima.ip_role(current_setting('app.user_id',true),'read')"
        : p
          ? 'prima.ip_visible(id)'
          : "data->>'userId'=current_setting('app.user_id',true) AND prima.ip_role(current_setting('app.user_id',true),'read')";
    const rows: any[][] = [
      ['ip_setup', '*', 'true', 'true', 123],
      ['ip_read', 'r', v, null, 0],
    ];
    if (p) rows.push(['ip_write', '*', v, v, 0]);
    else if (!a) rows.push(['ip_insert', 'a', null, v, 0]);
    return rows.map(([polname, polcmd, qual, chk, r]) => ({ relname, polname, polcmd, qual, chk, polroles: [r], polpermissive: true }));
  });
  const tr = [
    ['it_purchase_finance_authorities', 'ip_authority_guard', 31, false],
    ['it_procurement_packets', 'ip_guard', 31, false],
    ['it_procurement_packets', 'ip_terminal_guard', 21, true],
    ['it_procurement_receipts', 'ip_guard', 31, false],
    ['it_purchases', 'ip_purchase_guard', 27, false],
    ['it_assets', 'ip_stock_guard', 7, false],
  ].map(([relname, tgname, tgtype, d]) => ({
    relname,
    tgname,
    tgtype,
    tgdeferrable: d,
    tginitdeferred: d,
    proname: tgname,
    function_schema: 'prima',
    pronargs: 0,
    unconditional: true,
    tgnargs: 0,
    argbytes: 0,
    columns: '',
    tgenabled: 'O',
    exact_function: true,
  }));
  const cols = tables.flatMap((relname) => [
    { relname, attname: 'id', type: 'text', attnotnull: true },
    { relname, attname: 'data', type: 'jsonb', attnotnull: true },
  ]);
  return [
    rel,
    [{ rolsuper: false, rolbypassrls: false, schema_create: false }],
    funcs,
    pol,
    tr,
    cols,
    tables.map((relname) => ({ relname, convalidated: true, indisvalid: true, definition: 'PRIMARY KEY (id)' })),
  ];
}
async function run(rows: any[][]) {
  let i = 0;
  return procurementProblems({
    query: async (sql: string) => ({ rows: sql.includes('it_cleanup_%') ? [{ present: false }] : rows[i++] }),
  } as never);
}
it('exact synthetic catalog passes, not PostgreSQL execution proof', async () => assert.deepEqual(await run(fixture()), []));
for (const [name, mutate] of [
  ['missing relation', (r: any[][]) => r[0].pop()],
  ['mixed owner', (r: any[][]) => (r[0][1].relowner = 999)],
  ['RLS disabled', (r: any[][]) => (r[0][1].relforcerowsecurity = false)],
  ['runtime owner', (r: any[][]) => (r[0][1].owns = true)],
  ['authority writable', (r: any[][]) => (r[0][0].ins = true)],
  ['receipt mutable', (r: any[][]) => (r[0][2].upd = true)],
  ['deletable evidence', (r: any[][]) => (r[0][1].del = true)],
  ['conditional trigger', (r: any[][]) => (r[4][0].unconditional = false)],
  ['trigger arguments', (r: any[][]) => (r[4][0].argbytes = 4)],
  ['column limited trigger', (r: any[][]) => (r[4][0].columns = '2')],
  ['schema create', (r: any[][]) => (r[1][0].schema_create = true)],
  ['runtime bypass', (r: any[][]) => (r[1][0].rolbypassrls = true)],
  ['body drift', (r: any[][]) => (r[2][0].hash = 'bad')],
  ['internal execute', (r: any[][]) => (r[2][0].runtime_exec = true)],
  ['public function', (r: any[][]) => (r[2][0].public_exec = true)],
  ['function ownership', (r: any[][]) => (r[2][0].proowner = 999)],
  ['missing balanced overload', (r: any[][]) => (r[2][0] = { ...r[2][1] })],
  ['search path', (r: any[][]) => (r[2][0].proconfig = [])],
  ['extra policy', (r: any[][]) => r[3].push({ ...r[3][0] })],
  ['receipt owner bypass', (r: any[][]) => (r[3].at(-2).qual = 'true')],
  ['missing stock guard', (r: any[][]) => r[4].pop()],
  ['wrong function schema', (r: any[][]) => (r[4][0].function_schema = 'public')],
  ['wrong trigger oid', (r: any[][]) => (r[4][0].exact_function = false)],
  ['immediate receipt constraint', (r: any[][]) => (r[4][2].tginitdeferred = false)],
  ['nullable identity', (r: any[][]) => (r[5][0].attnotnull = false)],
  ['invalid primary index', (r: any[][]) => (r[6][0].indisvalid = false)],
] as const)
  it('fails closed ' + name, async () => {
    const r = fixture();
    mutate(r);
    assert.notDeepEqual(await run(r), []);
  });
it('sanitizes catalog failure', async () =>
  assert.deepEqual(
    await procurementProblems({
      query: async () => {
        throw Error('private detail');
      },
    } as never),
    ['CLEANUP_SCHEMA_UNAVAILABLE'],
  ));
it('every private function body pin matches actual reconstructed module', () => {
  const sql = readFileSync(
    resolve(
      process.cwd(),
      process.cwd().endsWith('/apps/api') ? '../../db/modules/it-procurement-v1.sql' : 'db/modules/it-procurement-v1.sql',
    ),
    'utf8',
  );
  for (const [name, pin] of Object.entries(PROCUREMENT_PINS)) {
    const m = sql.match(new RegExp('CREATE (?:OR REPLACE )?FUNCTION prima\\.' + name + '\\([^;]*?AS \\$\\$([\\s\\S]*?)\\$\\$;'));
    assert.ok(m, name);
    assert.equal(createHash('md5').update(m[1]).digest('hex'), pin, name);
  }
  assert.ok(sql.trim().endsWith('COMMIT;'));
  assert.match(sql, /DEFERRABLE INITIALLY DEFERRED/);
  assert.match(sql, /p->>'ownerId' IS DISTINCT FROM 'merdeka'/);
});
