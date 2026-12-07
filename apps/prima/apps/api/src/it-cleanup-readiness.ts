import type { PoolClient } from 'pg';
export const CLEANUP_PINS: Record<string, string> = {
  ic_hash: '983c0267f94a613629b2764a17a8daeb',
  ic_shape: 'e6c0a44988ad920c0a4532e4458d93a1',
  ic_actor: 'cf2c2fd8e07ae85ee428d64d67199afc',
  ic_scope: '809009a99b790c82db74fefba3f0cb0f',
  ic_root: '187fe7e8a0a3b7f97efbb66c56f3b9d1',
  ic_company: 'ec248b7dfde284362dd18cc8bca067c9',
  ic_eligible: '349a0fb245f9b682a33686fb05b8ae11',
  ic_unscoped_archived: '0dd328f8353d53162bdf65979c98cfb9',
  ic_archived: '6668043ee26f2cf0dede4e75f8424403',
  ic_dependencies_tables: 'a6753c7026a51b5757b3fcc2e194e91b',
  ic_visibility_ok: 'ed659edeb9ef8f74e6b7243dcc5c64c1',
  ic_references: 'f5ad99a37d7856c05a16fb5e49c95b96',
  ic_clear: 'dbcfaf030815ce9d0e9716b16f091b4c',
  ic_dependencies: '8a3d2e0ee1afb55fdbb212164fe72d19',
  ic_operational_guard: '371f2a6106cc337a8cb08206a962982b',
  ic_admit_plan_guard: 'b6f43f69cd3215ab264d8be9ae75aed1',
  ic_recovery_actor: '74f96d7ba9018d1c798929dcc8ffb48e',
  ic_source_known: 'f8266321b91a5454e7b0367687237477',
  ic_event: '84d490bd2d32c6991c451afab7fadedd',
  ic_guard: '455fc13282f2ae367031e5a2843cce0d',
  ic_terminal_guard: '129f884f0d3a67d4dcbd6c053a63f8b5',
};
export const CLEANUP_ARGS: Record<string, string> = {
  ic_hash: 'd jsonb',
  ic_shape: 'd jsonb,keys text[],strings text[],numbers text[]',
  ic_actor: 'uid text,lead boolean',
  ic_scope: 'uid text,company text',
  ic_root: 'kind text,rid text',
  ic_company: 'kind text,d jsonb',
  ic_eligible: 'kind text,d jsonb',
  ic_unscoped_archived: 'kind text,rid text',
  ic_archived: 'kind text,rid text',
  ic_dependencies_tables: '',
  ic_visibility_ok: '',
  ic_references: 'kind text,rid text,root jsonb,table_name text,d jsonb,physical_id text',
  ic_clear: 'kind text,rid text,root jsonb',
  ic_dependencies: 'kind text,rid text',
  ic_operational_guard: '',
  ic_admit_plan_guard: '',
  ic_recovery_actor: 'uid text',
  ic_source_known: 'kind text,d jsonb,uid text',
  ic_event: 'e jsonb,uid text',
  ic_guard: '',
  ic_terminal_guard: '',
};
const tables = ['it_cleanup_nominations', 'it_cleanup_archives', 'it_cleanup_receipts'];
const dependencies = [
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
const norm = (v: unknown) =>
  String(v ?? '')
    .replace(/::text/g, '')
    .replace(/[\s()]/g, '');
/** Catalog only. Does not install SQL, return provider data or provision Finance authority. */
export async function cleanupSchemaProblems(client: Pick<PoolClient, 'query'>): Promise<string[]> {
  try {
    const rel = await client.query(
      `SELECT c.relname,c.relowner,c.relrowsecurity,c.relforcerowsecurity,pg_has_role('prima_app',c.relowner,'USAGE') owns,
 has_table_privilege('prima_app',c.oid,'SELECT') sel,has_table_privilege('prima_app',c.oid,'INSERT') ins,has_table_privilege('prima_app',c.oid,'UPDATE') upd,has_table_privilege('prima_app',c.oid,'DELETE') del,has_table_privilege('prima_app',c.oid,'TRUNCATE') trunc
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='prima' AND c.relname=ANY($1)`,
      [tables],
    );
    if (
      rel.rows.length !== 3 ||
      new Set(rel.rows.map((r) => Number(r.relowner))).size !== 1 ||
      tables.some((t) => rel.rows.filter((r) => r.relname === t).length !== 1) ||
      rel.rows.some(
        (r) =>
          !r.relrowsecurity ||
          !r.relforcerowsecurity ||
          r.owns ||
          !r.sel ||
          r.del ||
          r.trunc ||
          !r.ins ||
          r.upd !== (r.relname !== 'it_cleanup_receipts'),
      )
    )
      return ['CLEANUP_TABLE_BOUNDARY'];
    const owner = Number(rel.rows[0].relowner);
    const role = await client.query(
      `SELECT rolsuper,rolbypassrls,has_schema_privilege('prima_app','prima','CREATE') schema_create FROM pg_roles WHERE rolname='prima_app'`,
    );
    if (role.rows.length !== 1 || role.rows[0].rolsuper || role.rows[0].rolbypassrls || role.rows[0].schema_create)
      return ['CLEANUP_ROLE_BOUNDARY'];
    const fs = await client.query(
      `SELECT p.proname,p.proowner,p.prosecdef,p.proconfig,md5(p.prosrc) hash,pg_get_function_identity_arguments(p.oid) args,has_function_privilege('prima_app',p.oid,'EXECUTE') runtime_exec,
 EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') public_exec
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='prima' AND p.proname=ANY($1)`,
      [Object.keys(CLEANUP_PINS)],
    );
    if (
      fs.rows.length !== Object.keys(CLEANUP_PINS).length ||
      Object.keys(CLEANUP_PINS).some((n) => fs.rows.filter((r) => r.proname === n).length !== 1) ||
      fs.rows.some(
        (r) =>
          CLEANUP_PINS[r.proname] !== r.hash ||
          norm(r.args) !== norm(CLEANUP_ARGS[r.proname]) ||
          Number(r.proowner) !== owner ||
          r.prosecdef !== !['ic_hash', 'ic_shape', 'ic_company', 'ic_dependencies_tables', 'ic_event'].includes(r.proname) ||
          r.public_exec ||
          r.runtime_exec !== ['ic_scope', 'ic_recovery_actor', 'ic_archived', 'ic_dependencies'].includes(r.proname) ||
          JSON.stringify(r.proconfig) !== JSON.stringify(['search_path=pg_catalog, prima']),
      )
    )
      return ['CLEANUP_FUNCTION_BOUNDARY'];
    const pol = await client.query(
      `SELECT c.relname,p.polname,p.polcmd,p.polpermissive,p.polroles,pg_get_expr(p.polqual,p.polrelid) qual,pg_get_expr(p.polwithcheck,p.polrelid) chk FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='prima' AND c.relname=ANY($1)`,
      [[...tables, 'it_cleanup_plan_bindings']],
    );
    const appRole = await client.query("SELECT oid FROM pg_roles WHERE rolname='prima_app'");
    if (appRole.rows.length !== 1) return ['CLEANUP_ROLE_BOUNDARY'];
    const app = Number(appRole.rows[0].oid);
    for (const t of tables) {
      const receipt = t === 'it_cleanup_receipts',
        v = receipt
          ? "data->>'userId'=current_setting('app.user_id',true) AND prima.ic_recovery_actor(current_setting('app.user_id',true))"
          : "prima.ic_scope(current_setting('app.user_id',true),data->>'companyId')";
      const expected: Record<string, [string, string | null, string | null, number]> = {
        ic_owner: ['*', 'true', 'true', owner],
        ic_read: ['r', v, null, app],
        ic_insert: ['a', null, v, app],
      };
      if (!receipt) expected.ic_update = ['w', v, v, app];
      const rows = pol.rows.filter((r) => r.relname === t);
      if (
        rows.length !== Object.keys(expected).length ||
        rows.some((r) => {
          const e = expected[r.polname];
          return (
            !e ||
            r.polcmd !== e[0] ||
            !r.polpermissive ||
            norm(r.qual) !== norm(e[1]) ||
            norm(r.chk) !== norm(e[2]) ||
            JSON.stringify(r.polroles) !== JSON.stringify([e[3]])
          );
        })
      )
        return ['CLEANUP_POLICY_BOUNDARY'];
    }
    const lp = pol.rows.filter((r) => r.relname === 'it_cleanup_plan_bindings');
    if (
      lp.length !== 1 ||
      lp[0].polname !== 'ic_owner' ||
      lp[0].polcmd !== '*' ||
      !lp[0].polpermissive ||
      norm(lp[0].qual) !== 'true' ||
      norm(lp[0].chk) !== 'true' ||
      JSON.stringify(lp[0].polroles) !== JSON.stringify([owner])
    )
      return ['CLEANUP_PRIVATE_BINDING_BOUNDARY'];
    const tr = await client.query(
      `SELECT c.relname,t.tgname,t.tgenabled,t.tgtype,t.tgdeferrable,t.tginitdeferred,t.tgqual IS NULL unconditional,t.tgnargs,octet_length(t.tgargs) argbytes,t.tgattr::text columns,p.proname,nf.nspname function_schema,p.pronargs,t.tgfoid=to_regprocedure('prima.'||CASE WHEN t.tgname='ic_terminal' THEN 'ic_terminal_guard' ELSE t.tgname END||'()') exact_function FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace nf ON nf.oid=p.pronamespace WHERE n.nspname='prima' AND NOT t.tgisinternal AND (c.relname=ANY($1) OR t.tgname LIKE 'ic_%')`,
      [tables],
    );
    const expectedTriggers: Array<[string, string, string, number, boolean]> = [
      ...tables.map((t) => [t, 'ic_guard', 'ic_guard', 31, false] as [string, string, string, number, boolean]),
      ...tables.slice(0, 2).map((t) => [t, 'ic_terminal', 'ic_terminal_guard', 21, true] as [string, string, string, number, boolean]),
      ...dependencies.map(
        (t) => [t, 'ic_operational_guard', 'ic_operational_guard', 31, false] as [string, string, string, number, boolean],
      ),
      ['it_jobs', 'ic_admit_plan_guard', 'ic_admit_plan_guard', 23, false],
    ];
    if (
      tr.rows.length !== expectedTriggers.length ||
      expectedTriggers.some(
        ([t, name, fn, type, deferred]) =>
          tr.rows.filter(
            (r) =>
              r.relname === t &&
              r.tgname === name &&
              r.proname === fn &&
              r.function_schema === 'prima' &&
              r.pronargs === 0 &&
              r.unconditional &&
              r.tgnargs === 0 &&
              r.argbytes === 0 &&
              r.columns === '' &&
              r.tgenabled === 'O' &&
              r.tgtype === type &&
              r.exact_function &&
              r.tgdeferrable === deferred &&
              r.tginitdeferred === deferred,
          ).length !== 1,
      )
    )
      return ['CLEANUP_TRIGGER_BOUNDARY'];
    const cols = await client.query(
      `SELECT c.relname,a.attname,a.atttypid::regtype::text type,a.attnotnull FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='prima' AND c.relname=ANY($1) AND a.attnum>0 AND NOT a.attisdropped`,
      [[...tables, 'it_cleanup_plan_bindings']],
    );
    if (
      cols.rows.length !== 8 ||
      [...tables, 'it_cleanup_plan_bindings'].some((t) => {
        const a = cols.rows.filter((r) => r.relname === t);
        return (
          a.length !== 2 ||
          !a.some((r) => r.attname === 'id' && r.type === 'text' && r.attnotnull) ||
          !a.some((r) => r.attname === 'data' && r.type === 'jsonb' && r.attnotnull)
        );
      })
    )
      return ['CLEANUP_COLUMN_BOUNDARY'];
    const pk = await client.query(
      `SELECT c.relname,k.convalidated,pg_get_constraintdef(k.oid) definition,i.indisvalid FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_index i ON i.indexrelid=k.conindid WHERE n.nspname='prima' AND c.relname=ANY($1) AND k.contype='p'`,
      [[...tables, 'it_cleanup_plan_bindings']],
    );
    if (
      pk.rows.length !== 4 ||
      [...tables, 'it_cleanup_plan_bindings'].some(
        (t) =>
          pk.rows.filter((r) => r.relname === t && r.convalidated && r.indisvalid && norm(r.definition) === 'PRIMARYKEYid').length !== 1,
      )
    )
      return ['CLEANUP_IDENTITY_BOUNDARY'];
    const dep = await client.query(
      `SELECT c.relname,c.relowner,c.relkind,(SELECT count(*)=2 FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped) AND EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attname='id' AND a.atttypid='text'::regtype AND a.attnotnull) AND EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attname='data' AND a.atttypid='jsonb'::regtype AND a.attnotnull) shape_ok,has_table_privilege($2::oid,c.oid,'SELECT') sel,c.relrowsecurity,c.relforcerowsecurity,
 EXISTS(SELECT 1 FROM pg_policy p WHERE p.polrelid=c.oid AND p.polpermissive AND p.polcmd IN ('*','r') AND pg_get_expr(p.polqual,p.polrelid)='true' AND EXISTS(SELECT 1 FROM unnest(p.polroles) pr WHERE pr=0 OR pg_has_role($2::oid,pr,'USAGE'))) owner_read,
 EXISTS(SELECT 1 FROM pg_policy p WHERE p.polrelid=c.oid AND NOT p.polpermissive AND p.polcmd IN ('*','r') AND EXISTS(SELECT 1 FROM unnest(p.polroles) pr WHERE pr=0 OR pg_has_role($2::oid,pr,'USAGE'))) restricted
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='prima' AND c.relname=ANY($1)`,
      [[...dependencies, 'users', 'it_cleanup_plan_bindings'], owner],
    );
    if (
      dep.rows.length !== dependencies.length + 2 ||
      [...dependencies, 'users', 'it_cleanup_plan_bindings'].some((t) => dep.rows.filter((r) => r.relname === t).length !== 1) ||
      dep.rows.some(
        (r) =>
          r.relkind !== 'r' ||
          !r.shape_ok ||
          Number(r.relowner) !== owner ||
          !r.sel ||
          (r.relrowsecurity && (!r.relforcerowsecurity || !r.owner_read || r.restricted)),
      )
    )
      return ['CLEANUP_DEPENDENCY_VISIBILITY'];
    const ledger = await client.query(
      `SELECT has_table_privilege('prima_app','prima.it_cleanup_plan_bindings','SELECT') sel,has_table_privilege('prima_app','prima.it_cleanup_plan_bindings','INSERT') ins,has_table_privilege('prima_app','prima.it_cleanup_plan_bindings','UPDATE') upd,has_table_privilege('prima_app','prima.it_cleanup_plan_bindings','DELETE') del,has_table_privilege('prima_app','prima.it_cleanup_plan_bindings','TRUNCATE') trunc`,
    );
    if (ledger.rows.length !== 1 || Object.values(ledger.rows[0]).some(Boolean)) return ['CLEANUP_PRIVATE_BINDING_BOUNDARY'];
    return [];
  } catch {
    return ['CLEANUP_SCHEMA_UNAVAILABLE'];
  }
}

/** No module-marker ambiguity: partial installations are never treated as absent. Nonrecursive. */
export async function cleanupOptionalProblems(client: Pick<PoolClient, 'query'>): Promise<string[]> {
  try {
    const m = await client.query(
      `SELECT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='prima' AND c.relname LIKE 'it_cleanup_%') OR EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='prima' AND starts_with(p.proname,'ic_')) OR EXISTS(SELECT 1 FROM pg_trigger WHERE starts_with(tgname,'ic_')) present`,
    );
    return m.rows.length === 1 && m.rows[0].present === false ? [] : cleanupSchemaProblems(client);
  } catch {
    return ['CLEANUP_SCHEMA_UNAVAILABLE'];
  }
}
