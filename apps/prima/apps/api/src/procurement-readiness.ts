import { cleanupOptionalProblems } from './it-cleanup-readiness';
import type { PoolClient } from 'pg';
export const PROCUREMENT_PINS: Record<string, string> = {
  ip_hash: '983c0267f94a613629b2764a17a8daeb',
  ip_shape: 'e6c0a44988ad920c0a4532e4458d93a1',
  ip_active: 'da49c464dcd0a1cb471093bf952255ae',
  ip_role: 'f754ea5dd29c066a18a24873bf2092b3',
  ip_visible: '44b863df709a1ab894c61936dfb9284c',
  ip_purchase_hash: '681d6d93ffbfc4263a3b7507b1631425',
  ip_authority_guard: '687302a6e1f79da9fc645f1341fd2939',
  ip_input: '2ca87661f5fc58268c2589a8d0686ace',
  ip_guard: 'b705d7bed6efe9f062993bb08a5b706c',
  ip_terminal_guard: 'f2bf72f9e21b40bc4e816372138ef17f',
  ip_purchase_guard: '2a4bc85c69307d23618cf08b610d1b08',
  ip_asset_admitted: 'bf80c049439d578b6d595258b461c9c4',
  ip_stock_guard: '17529c48b1583e44ce1dc67268f0a13a',
};
export const PROCUREMENT_ARGS: Record<string, string> = {
  ip_hash: 'd jsonb',
  ip_shape: 'd jsonb,keys text[],strings text[],numbers text[]',
  ip_active: 'uid text',
  ip_role: 'uid text,need text',
  ip_visible: 'pid text',
  ip_purchase_hash: 'd jsonb',
  ip_authority_guard: '',
  ip_input: 'd jsonb,op jsonb',
  ip_guard: '',
  ip_terminal_guard: '',
  ip_purchase_guard: '',
  ip_asset_admitted: 'd jsonb',
  ip_stock_guard: '',
};
const tables = ['it_purchase_finance_authorities', 'it_procurement_packets', 'it_procurement_receipts'];
const norm = (v: unknown) =>
  String(v ?? '')
    .replace(/::text/g, '')
    .replace(/[\s()]/g, '');
/** Catalog only. Does not install SQL, return provider data or provision Finance authority. */
export async function procurementProblems(client: Pick<PoolClient, 'query'>): Promise<string[]> {
  try {
    const cleanupProblems = await cleanupOptionalProblems(client);
    if (cleanupProblems.length) return cleanupProblems;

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
          r.ins !== (r.relname !== 'it_purchase_finance_authorities') ||
          r.upd !== (r.relname === 'it_procurement_packets'),
      )
    )
      return ['PROCUREMENT_TABLE_BOUNDARY'];
    const owner = Number(rel.rows[0].relowner);
    const role = await client.query(
      `SELECT rolsuper,rolbypassrls,has_schema_privilege('prima_app','prima','CREATE') schema_create FROM pg_roles WHERE rolname='prima_app'`,
    );
    if (role.rows.length !== 1 || role.rows[0].rolsuper || role.rows[0].rolbypassrls || role.rows[0].schema_create)
      return ['PROCUREMENT_ROLE_BOUNDARY'];
    const fs = await client.query(
      `SELECT p.proname,p.proowner,p.prosecdef,p.proconfig,md5(p.prosrc) hash,pg_get_function_identity_arguments(p.oid) args,has_function_privilege('prima_app',p.oid,'EXECUTE') runtime_exec,
 EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') public_exec
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='prima' AND p.proname=ANY($1)`,
      [Object.keys(PROCUREMENT_PINS)],
    );
    if (
      fs.rows.length !== Object.keys(PROCUREMENT_PINS).length ||
      Object.keys(PROCUREMENT_PINS).some((n) => fs.rows.filter((r) => r.proname === n).length !== 1) ||
      fs.rows.some(
        (r) =>
          PROCUREMENT_PINS[r.proname] !== r.hash ||
          norm(r.args) !== norm(PROCUREMENT_ARGS[r.proname]) ||
          Number(r.proowner) !== owner ||
          r.prosecdef !== !['ip_hash', 'ip_shape', 'ip_purchase_hash', 'ip_input', 'ip_authority_guard'].includes(r.proname) ||
          r.public_exec ||
          r.runtime_exec !== ['ip_visible', 'ip_role', 'ip_asset_admitted'].includes(r.proname) ||
          JSON.stringify(r.proconfig) !== JSON.stringify(['search_path=pg_catalog, prima']),
      )
    )
      return ['PROCUREMENT_FUNCTION_BOUNDARY'];
    const pol = await client.query(
      `SELECT c.relname,p.polname,p.polcmd,p.polpermissive,p.polroles,pg_get_expr(p.polqual,p.polrelid) qual,pg_get_expr(p.polwithcheck,p.polrelid) chk FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='prima' AND c.relname=ANY($1)`,
      [tables],
    );
    for (const t of tables) {
      const authority = t === 'it_purchase_finance_authorities',
        packet = t === 'it_procurement_packets',
        v = authority
          ? "prima.ip_role(current_setting('app.user_id',true),'read')"
          : packet
            ? 'prima.ip_visible(id)'
            : "data->>'userId'=current_setting('app.user_id',true) AND prima.ip_role(current_setting('app.user_id',true),'read')";
      const expected: Record<string, [string, string | null, string | null, number]> = {
        ip_setup: ['*', 'true', 'true', owner],
        ip_read: ['r', v, null, 0],
      };
      if (packet) expected.ip_write = ['*', v, v, 0];
      else if (!authority) expected.ip_insert = ['a', null, v, 0];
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
        return ['PROCUREMENT_POLICY_BOUNDARY'];
    }
    const tr = await client.query(
      `SELECT c.relname,t.tgname,t.tgenabled,t.tgtype,t.tgdeferrable,t.tginitdeferred,t.tgqual IS NULL unconditional,t.tgnargs,octet_length(t.tgargs) argbytes,t.tgattr::text columns,p.proname,nf.nspname function_schema,p.pronargs,t.tgfoid=to_regprocedure('prima.'||t.tgname||'()') exact_function FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace nf ON nf.oid=p.pronamespace WHERE n.nspname='prima' AND NOT t.tgisinternal AND (c.relname=ANY($1) OR t.tgname IN ('ip_purchase_guard','ip_stock_guard'))`,
      [tables],
    );
    tr.rows = tr.rows.filter((r) => r.tgname !== 'ic_operational_guard');
    const expectedTriggers = [
      ['it_purchase_finance_authorities', 'ip_authority_guard', 31, false],
      ['it_procurement_packets', 'ip_guard', 31, false],
      ['it_procurement_packets', 'ip_terminal_guard', 21, true],
      ['it_procurement_receipts', 'ip_guard', 31, false],
      ['it_purchases', 'ip_purchase_guard', 27, false],
      ['it_assets', 'ip_stock_guard', 7, false],
    ] as const;
    if (
      tr.rows.length !== 6 ||
      expectedTriggers.some(
        ([t, name, type, deferred]) =>
          tr.rows.filter(
            (r) =>
              r.relname === t &&
              r.tgname === name &&
              r.proname === name &&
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
      return ['PROCUREMENT_TRIGGER_BOUNDARY'];
    const cols = await client.query(
      `SELECT c.relname,a.attname,a.atttypid::regtype::text type,a.attnotnull FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='prima' AND c.relname=ANY($1) AND a.attnum>0 AND NOT a.attisdropped`,
      [tables],
    );
    if (
      cols.rows.length !== 6 ||
      tables.some((t) => {
        const a = cols.rows.filter((r) => r.relname === t);
        return (
          a.length !== 2 ||
          !a.some((r) => r.attname === 'id' && r.type === 'text' && r.attnotnull) ||
          !a.some((r) => r.attname === 'data' && r.type === 'jsonb' && r.attnotnull)
        );
      })
    )
      return ['PROCUREMENT_COLUMN_BOUNDARY'];
    const pk = await client.query(
      `SELECT c.relname,k.convalidated,pg_get_constraintdef(k.oid) definition,i.indisvalid FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_index i ON i.indexrelid=k.conindid WHERE n.nspname='prima' AND c.relname=ANY($1) AND k.contype='p'`,
      [tables],
    );
    if (
      pk.rows.length !== 3 ||
      tables.some(
        (t) =>
          pk.rows.filter((r) => r.relname === t && r.convalidated && r.indisvalid && norm(r.definition) === 'PRIMARYKEYid').length !== 1,
      )
    )
      return ['PROCUREMENT_IDENTITY_BOUNDARY'];
    return [];
  } catch {
    return ['PROCUREMENT_SCHEMA_UNAVAILABLE'];
  }
}
