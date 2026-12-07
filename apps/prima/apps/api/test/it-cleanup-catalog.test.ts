import assert from 'node:assert/strict';
import { it } from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { cleanupSchemaProblems, CLEANUP_PINS, CLEANUP_ARGS } from '../src/it-cleanup-readiness';
const tables = ['it_cleanup_nominations', 'it_cleanup_archives', 'it_cleanup_receipts'];
function fixture(): any[][] {
  const rel = tables.map((relname) => ({
    relname,
    relowner: 123,
    relrowsecurity: true,
    relforcerowsecurity: true,
    owns: false,
    sel: true,
    ins: true,
    upd: relname !== 'it_cleanup_receipts',
    del: false,
    trunc: false,
  }));
  const funcs = Object.entries(CLEANUP_PINS).map(([proname, hash]) => ({
    proname,
    hash,
    args: CLEANUP_ARGS[proname],
    proowner: 123,
    prosecdef: !['ic_hash', 'ic_shape', 'ic_company', 'ic_dependencies_tables', 'ic_event'].includes(proname),
    proconfig: ['search_path=pg_catalog, prima'],
    public_exec: false,
    runtime_exec: ['ic_scope', 'ic_recovery_actor', 'ic_archived', 'ic_dependencies'].includes(proname),
  }));
  const pol = tables.flatMap((relname) => {
    const receipt = relname === tables[2],
      v = receipt
        ? "data->>'userId'=current_setting('app.user_id',true) AND prima.ic_recovery_actor(current_setting('app.user_id',true))"
        : "prima.ic_scope(current_setting('app.user_id',true),data->>'companyId')";
    const rows: any[][] = [
      ['ic_owner', '*', 'true', 'true', 123],
      ['ic_read', 'r', v, null, 456],
      ['ic_insert', 'a', null, v, 456],
    ];
    if (!receipt) rows.push(['ic_update', 'w', v, v, 456]);
    return rows.map(([polname, polcmd, qual, chk, r]) => ({ relname, polname, polcmd, qual, chk, polroles: [r], polpermissive: true }));
  });
  const deps = [
    'it_assets',
    'it_accounts',
    'it_onboarding',
    'it_purchases',
    'it_procurement_packets',
    'it_asset_inspections',
    'it_rental_bills',
    'it_rental_correction_requests',
    'it_rental_replacements',
    'it_access_requests',
    'it_jobs',
    'it_tickets',
    'it_import_reviews',
  ];
  const tr = [
    ...tables.map((t) => [t, 'ic_guard', 'ic_guard', 31, false]),
    ...tables.slice(0, 2).map((t) => [t, 'ic_terminal', 'ic_terminal_guard', 21, true]),
    ...deps.map((t) => [t, 'ic_operational_guard', 'ic_operational_guard', 31, false]),
    ['it_jobs', 'ic_admit_plan_guard', 'ic_admit_plan_guard', 23, false],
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
  pol.push({
    relname: 'it_cleanup_plan_bindings',
    polname: 'ic_owner',
    polcmd: '*',
    qual: 'true',
    chk: 'true',
    polroles: [123],
    polpermissive: true,
  });
  const cols = [...tables, 'it_cleanup_plan_bindings'].flatMap((relname) => [
    { relname, attname: 'id', type: 'text', attnotnull: true },
    { relname, attname: 'data', type: 'jsonb', attnotnull: true },
  ]);
  return [
    rel,
    [{ rolsuper: false, rolbypassrls: false, schema_create: false }],
    funcs,
    pol,
    [{ oid: 456 }],
    tr,
    cols,
    [...tables, 'it_cleanup_plan_bindings'].map((relname) => ({
      relname,
      convalidated: true,
      indisvalid: true,
      definition: 'PRIMARY KEY (id)',
    })),
    [...deps, 'users', 'it_cleanup_plan_bindings'].map((relname) => ({
      relname,
      relowner: 123,
      relkind: 'r',
      shape_ok: true,
      sel: true,
      relrowsecurity: true,
      relforcerowsecurity: true,
      owner_read: true,
      restricted: false,
    })),
    [{ sel: false, ins: false, upd: false, del: false, trunc: false }],
  ];
}
async function run(rows: any[][]) {
  let i = 0;
  return cleanupSchemaProblems({ query: async () => ({ rows: rows[i++] }) } as never);
}
it('exact synthetic catalog passes, not PostgreSQL execution proof', async () => assert.deepEqual(await run(fixture()), []));
for (const [name, mutate] of [
  ['missing table', (r: any[][]) => r[0].pop()],
  ['mixed owner', (r: any[][]) => (r[0][1].relowner = 999)],
  ['receipt mutable', (r: any[][]) => (r[0][2].upd = true)],
  ['runtime bypass', (r: any[][]) => (r[1][0].rolbypassrls = true)],
  ['body drift', (r: any[][]) => (r[2][0].hash = 'bad')],
  ['private execute', (r: any[][]) => (r[2][0].runtime_exec = true)],
  ['overload balanced', (r: any[][]) => (r[2][0] = { ...r[2][1] })],
  ['extra policy', (r: any[][]) => r[3].push({ ...r[3][0] })],
  ['conditional trigger', (r: any[][]) => (r[5][0].unconditional = false)],
  ['column limited', (r: any[][]) => (r[5][0].columns = '2')],
  ['trigger args', (r: any[][]) => (r[5][0].argbytes = 3)],
  ['missing dependency guard', (r: any[][]) => r[5].pop()],
  ['wrong OID', (r: any[][]) => (r[5][0].exact_function = false)],
  ['immediate constraint', (r: any[][]) => (r[5][3].tginitdeferred = false)],
  ['nullable ID', (r: any[][]) => (r[6][0].attnotnull = false)],
  ['invalid PK', (r: any[][]) => (r[7][0].indisvalid = false)],
  ['missing dependency table', (r: any[][]) => r[8].pop()],
  ['hidden owner data', (r: any[][]) => (r[8][0].owner_read = false)],
  ['restrictive owner policy', (r: any[][]) => (r[8][0].restricted = true)],
  ['wrong dependency owner', (r: any[][]) => (r[8][0].relowner = 555)],
] as const)
  it('fails closed ' + name, async () => {
    const r = fixture();
    mutate(r);
    assert.notDeepEqual(await run(r), []);
  });
it('sanitizes catalog failure', async () =>
  assert.deepEqual(
    await cleanupSchemaProblems({
      query: async () => {
        throw Error('private detail');
      },
    } as never),
    ['CLEANUP_SCHEMA_UNAVAILABLE'],
  ));
it('every private function body pin matches actual reconstructed module', () => {
  const sql = readFileSync(
    resolve(process.cwd(), process.cwd().endsWith('/apps/api') ? '../../db/modules/it-cleanup-v1.sql' : 'db/modules/it-cleanup-v1.sql'),
    'utf8',
  );
  for (const [name, pin] of Object.entries(CLEANUP_PINS)) {
    const m = sql.match(new RegExp('CREATE (?:OR REPLACE )?FUNCTION prima\\.' + name + '\\([^;]*?AS \\$\\$([\\s\\S]*?)\\$\\$;'));
    assert.ok(m, name);
    assert.equal(createHash('md5').update(m[1]).digest('hex'), pin, name);
  }
  assert.ok(sql.trim().endsWith('COMMIT;'));
  assert.match(sql, /DEFERRABLE INITIALLY DEFERRED/);
  assert.match(sql, /NOT EXISTS\(SELECT 1 FROM prima.it_cleanup_plan_bindings/);
  assert.match(sql, /Exact current protective inventory snapshot required/);
});
it('private binding ledger cannot be readable/writable by runtime', async () => {
  for (const key of ['sel', 'ins', 'upd', 'del', 'trunc']) {
    const r = fixture();
    r[9][0][key] = true;
    assert.notDeepEqual(await run(r), []);
  }
});
it('private binding policy cannot gain public reader', async () => {
  const r = fixture();
  r[3].push({ ...r[3].at(-1), polname: 'forged', polroles: [0] });
  assert.notDeepEqual(await run(r), []);
});
it('readiness has no recursive optional-module call', () => {
  const source = readFileSync(
    resolve(process.cwd(), process.cwd().endsWith('/apps/api') ? 'src/it-cleanup-readiness.ts' : 'apps/api/src/it-cleanup-readiness.ts'),
    'utf8',
  );
  const body = source.slice(
    source.indexOf('export async function cleanupSchemaProblems'),
    source.indexOf('export async function cleanupOptionalProblems'),
  );
  assert.doesNotMatch(body, /await (?:cleanupOptionalProblems|itManualProblems|procurementProblems|rentalCorrectionProblems)/);
});

it('dependency columns cannot hide references outside reviewed JSON shape', async () => {
  const r = fixture();
  r[8][0].shape_ok = false;
  assert.notDeepEqual(await run(r), []);
});
