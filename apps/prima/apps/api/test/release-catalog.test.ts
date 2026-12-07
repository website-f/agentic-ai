import assert from 'node:assert/strict';
import { it, mock, afterEach } from 'node:test';
import * as db from '../src/db';
import * as manual from '../src/it-manual-readiness';
import * as operations from '../src/it-operations-readiness';
import * as procurement from '../src/procurement-readiness';
import * as rental from '../src/rental-correction-readiness';
import * as cleanup from '../src/it-cleanup-readiness';
import * as metrics from '../src/it-workflow-metrics-readiness';
import * as mail from '../src/connections-mail/pg-job-email-store';
import * as centralAdmin from '../src/central-admin-readiness';
import * as items from '../src/item-register-readiness';
import { releaseCatalogState, moduleCatalogProblems, RELEASE_MODULE_IDS } from '../src/release-catalog';
import { FINGERPRINT_QUERY, MODULE_FINGERPRINTS, MODULE_OVERLAYS } from '../src/release-module-fingerprints';
import { fingerprintProblems } from '../src/release-catalog';
import { OFFICE_PENDING_ALLOWANCES } from '../src/office-module-allowances';
const allFingerprints = () => Object.values(MODULE_FINGERPRINTS).flatMap((f) => Object.entries(f).map(([k, v]) => ({ k, v })));
const hash = 'a'.repeat(64);
afterEach(() => mock.restoreAll());
function fixture(
  options: { base?: unknown[]; fail?: string; releaseFails?: boolean; sessionChanged?: boolean; catalog?: { k: string; v: string }[] } = {},
) {
  const calls: string[] = [];
  let released: Error | undefined;
  let releaseCount = 0;
  const client = {
    query: async (sql: string) => {
      calls.push(sql);
      if (sql === options.fail) throw new Error('SECRET database details');
      return {
        rows: sql.startsWith('SELECT session_user')
          ? [{ unchanged_login: !options.sessionChanged }]
          : sql.startsWith('SELECT id')
            ? (options.base ?? [{ id: 1, migration_sha256: hash }])
            : sql === FINGERPRINT_QUERY
              ? (options.catalog ?? allFingerprints())
              : [],
      };
    },
    release: (error?: Error) => {
      releaseCount++;
      released = error;
      if (options.releaseFails) throw new Error('SECRET release details');
    },
  };
  mock.method(db, 'assertRestrictedLogin', async (c: unknown) => {
    assert.equal(c, client);
    calls.push('LOGIN');
  });
  for (const [mod, name] of [
    [manual, 'itManualProblems'],
    [operations, 'itOperationsProblems'],
    [procurement, 'procurementProblems'],
    [rental, 'rentalCorrectionProblems'],
    [cleanup, 'cleanupSchemaProblems'],
    [metrics, 'workflowMetricProblems'],
  ] as const)
    mock.method(mod as any, name, async () => []);
  mock.method(mail, 'jobEmailCatalogReadiness', async () => ({ ready: true }));
  mock.method(items, 'itemRegisterProblems', async () => []);
  // Agentic Office: the QR item register part two (item_register_v2) has its own hand-written check too.
  mock.method(items, 'itemRegisterV2Problems', async () => []);
  for (const name of [
    'centralAdminWallsProblems',
    'centralAdminPanelProblems',
    'centralAdminDelegationsProblems',
    'centralAdminLegalHoldsProblems',
  ] as const)
    mock.method(centralAdmin as any, name, async () => []);
  return {
    client,
    calls,
    pool: { connect: async () => client } as never,
    get released() {
      return released;
    },
    get releaseCount() {
      return releaseCount;
    },
  };
}
it('one checked-out restricted login and readonly transaction compose all five catalogs', async () => {
  const f = fixture();
  const r = await releaseCatalogState(f.pool, { baseSha256: hash });
  assert.equal(r.ready, true);
  assert.deepEqual(Object.keys(r.modules), RELEASE_MODULE_IDS);
  assert.equal(f.releaseCount, 1);
  assert.equal(f.calls[0], 'BEGIN READ ONLY');
  assert(f.calls.indexOf('LOGIN') < f.calls.indexOf('SET LOCAL ROLE prima_app'));
  assert.equal(f.calls.at(-1), 'ROLLBACK');
  assert(!f.calls.filter((c) => c !== FINGERPRINT_QUERY).some((c) => /COMMIT|INSERT|UPDATE|DELETE|GRANT/.test(c)));
  assert.match(FINGERPRINT_QUERY, /^SELECT /);
  assert(!/;\s*\S/.test(FINGERPRINT_QUERY));
});
for (const base of [
  [],
  [{ id: 1, migration_sha256: 'b'.repeat(64) }],
  [{ id: 2, migration_sha256: hash }],
  [
    { id: 1, migration_sha256: hash },
    { id: 1, migration_sha256: hash },
  ],
])
  it('missing, mismatched or ambiguous base fails closed ' + JSON.stringify(base), async () => {
    const f = fixture({ base });
    const r = await releaseCatalogState(f.pool, { baseSha256: hash });
    assert.equal(r.ready, false);
    assert(r.codes.includes('RELEASE_BASE_NOT_READY'));
  });
it('invalid manifest never acquires database connection', async () => {
  const r = await releaseCatalogState(
    {
      connect: async () => {
        throw new Error('must not connect');
      },
    },
    { baseSha256: 'invalid' },
  );
  assert.deepEqual(r.codes, ['RELEASE_INVALID_MANIFEST']);
});
for (const [mod, name, id] of [
  [procurement, 'procurementProblems', 'procurement'],
  [rental, 'rentalCorrectionProblems', 'rental_corrections'],
  [cleanup, 'cleanupSchemaProblems', 'cleanup'],
  [metrics, 'workflowMetricProblems', 'metrics'],
] as const)
  it('mandatory module drift ' + id, async () => {
    const f = fixture();
    mock.method(mod as any, name, async () => ['internal details']);
    const r = await releaseCatalogState(f.pool, { baseSha256: hash });
    assert.equal(r.ready, false);
    assert.equal(r.modules[id].ready, false);
    assert(!JSON.stringify(r).includes('internal details'));
  });
it('mail v1/missing/drift cannot pass fifth module', async () => {
  const f = fixture();
  mock.method(mail, 'jobEmailCatalogReadiness', async () => ({ ready: false, reason: 'private catalog detail' }));
  const r = await releaseCatalogState(f.pool, { baseSha256: hash });
  assert.equal(r.modules.job_email.ready, false);
  assert(!JSON.stringify(r).includes('private'));
});
it('manual and operations dependencies cannot be omitted', async () => {
  const f = fixture();
  mock.method(operations, 'itOperationsProblems', async () => ['bad']);
  for (const id of ['procurement', 'rental_corrections', 'cleanup', 'metrics'] as const)
    assert.notDeepEqual(await moduleCatalogProblems(f.client as never, id), []);
});
it('item register drift or absence cannot pass the sixth module', async () => {
  const f = fixture();
  mock.method(items, 'itemRegisterProblems', async () => ['ITEM internal detail']);
  const r = await releaseCatalogState(f.pool, { baseSha256: hash });
  assert.equal(r.ready, false);
  assert.equal(r.modules.item_register.ready, false);
  assert(!JSON.stringify(r).includes('internal detail'));
});
it('unknown module is rejected without querying', async () => {
  assert.deepEqual(
    await moduleCatalogProblems(
      {
        query: async () => {
          throw Error('must not query');
        },
      } as never,
      'other' as never,
    ),
    ['RELEASE_UNKNOWN_MODULE'],
  );
});
it('wrong runtime login is rejected before role switch and raw error is not returned', async () => {
  const f = fixture();
  mock.method(db, 'assertRestrictedLogin', async () => {
    throw Error('SECRET wrong login');
  });
  const r = await releaseCatalogState(f.pool, { baseSha256: hash });
  assert.equal(r.ready, false);
  assert(!f.calls.includes('SET LOCAL ROLE prima_app'));
  assert(!JSON.stringify(r).includes('SECRET'));
  assert.equal(f.calls.at(-1), 'ROLLBACK');
});
it('query failure rolls back and sanitizes output', async () => {
  const f = fixture({ fail: 'SELECT id, migration_sha256 FROM prima.schema_info' });
  const r = await releaseCatalogState(f.pool, { baseSha256: hash });
  assert.equal(r.ready, false);
  assert(!JSON.stringify(r).includes('SECRET'));
  assert.equal(f.releaseCount, 1);
});
it('failed rollback destroys pooled client and never reports ready', async () => {
  const f = fixture({ fail: 'ROLLBACK' });
  const r = await releaseCatalogState(f.pool, { baseSha256: hash });
  assert.equal(r.ready, false);
  assert(f.released instanceof Error);
  assert(r.codes.includes('RELEASE_TRANSACTION_CLEANUP_FAILED'));
});
it('release failure is sanitized and fails closed', async () => {
  const f = fixture({ releaseFails: true });
  const r = await releaseCatalogState(f.pool, { baseSha256: hash });
  assert.equal(r.ready, false);
  assert(!JSON.stringify(r).includes('SECRET'));
});

it('admin session disguised by SET ROLE prima_api is refused', async () => {
  const f = fixture({ sessionChanged: true });
  const r = await releaseCatalogState(f.pool, { baseSha256: hash });
  assert.equal(r.ready, false);
  assert(!f.calls.includes('LOGIN'));
  assert(!f.calls.includes('SET LOCAL ROLE prima_app'));
  assert.equal(f.calls.at(-1), 'ROLLBACK');
});
it('optional Central Admin walls drift fails explicit walls and dependent panel diagnostics only', async () => {
  const f = fixture();
  mock.method(centralAdmin as any, 'centralAdminWallsProblems', async () => ['WALLS_POLICY_MISSING:corp_profiles']);
  assert.deepEqual(await moduleCatalogProblems(f.client as never, 'central_admin_walls'), ['RELEASE_CENTRAL_ADMIN_WALLS_NOT_READY']);
  assert.deepEqual(await moduleCatalogProblems(f.client as never, 'central_admin_panel'), ['RELEASE_CENTRAL_ADMIN_PANEL_NOT_READY']);
  const r = await releaseCatalogState(f.pool, { baseSha256: hash });
  assert.equal(r.ready, false);
  assert.equal(Object.keys(r.modules).length, 33); // 32 upstream + item_register_v2 (Agentic Office)assert.equal(r.modules.central_admin_walls.ready,false);assert.equal(r.modules.item_register.ready,true);assert(!JSON.stringify(r).includes('corp_profiles'));
});
it('optional panel drift does not affect walls', async () => {
  const f = fixture();
  mock.method(centralAdmin as any, 'centralAdminPanelProblems', async () => ['PANEL_APP_CAN_DELETE']);
  assert.deepEqual(await moduleCatalogProblems(f.client as never, 'central_admin_walls'), []);
  assert.deepEqual(await moduleCatalogProblems(f.client as never, 'central_admin_panel'), ['RELEASE_CENTRAL_ADMIN_PANEL_NOT_READY']);
});
it('Central Admin modules do not hang on IT manual or operations checks', async () => {
  const f = fixture();
  mock.method(operations, 'itOperationsProblems', async () => ['bad']);
  for (const id of ['central_admin_walls', 'central_admin_panel', 'central_admin_delegations', 'central_admin_legal_holds'] as const)
    assert.deepEqual(await moduleCatalogProblems(f.client as never, id), []);
});
for (const [name, id, other] of [
  ['centralAdminDelegationsProblems', 'central_admin_delegations', 'central_admin_panel'],
  ['centralAdminLegalHoldsProblems', 'central_admin_legal_holds', 'central_admin_delegations'],
] as const)
  it('optional drift is isolated and sanitized ' + id, async () => {
    const f = fixture();
    mock.method(centralAdmin as any, name, async () => ['SECRET internal']);
    assert.deepEqual(await moduleCatalogProblems(f.client as never, id), ['RELEASE_' + id.toUpperCase() + '_NOT_READY']);
    assert.deepEqual(await moduleCatalogProblems(f.client as never, other), []);
    assert.equal((await releaseCatalogState(f.pool, { baseSha256: hash })).ready, false);
  });
it('a fingerprinted module with one missing or changed catalogue entry fails only itself, without naming the entry', async () => {
  const drop = Object.keys(MODULE_FINGERPRINTS.time_slip).find((k) => k.startsWith('table:'))!;
  for (const catalog of [
    allFingerprints().filter((r) => r.k !== drop),
    allFingerprints().map((r) => (r.k === drop ? { k: r.k, v: r.v.replace('force=true', 'force=false') } : r)),
  ]) {
    const f = fixture({ catalog });
    const r = await releaseCatalogState(f.pool, { baseSha256: hash });
    assert.equal(r.ready, false);
    assert.equal(r.modules.time_slip.ready, false);
    assert.deepEqual(r.codes, ['RELEASE_TIME_SLIP_NOT_READY']);
    assert(!JSON.stringify(r).includes(drop));
  }
});
// Staging catch-up (Fauzan, 30 Nov 2026): a reviewed off-list module that changes a release module's walls is accepted
// whole, never part-applied, and never lets an unrelated extra policy through.
const withOverlay = (file: string, drop?: string) => {
  const o = MODULE_OVERLAYS[file];
  const m = new Map(allFingerprints().map((r) => [r.k, r.v] as [string, string | null]));
  for (const [k, v] of Object.entries(o)) if (k !== drop) m.set(k, v);
  return [...m].filter(([, v]) => v !== null).map(([k, v]) => ({ k, v: v as string }));
};
const touched = (file: string) =>
  Object.keys(MODULE_FINGERPRINTS).filter((id) =>
    Object.keys(MODULE_OVERLAYS[file]).some((k) => {
      const t = Object.keys(MODULE_FINGERPRINTS[id])
        .filter((x) => x.startsWith('table:'))
        .map((x) => x.slice(6));
      return k in MODULE_FINGERPRINTS[id] || t.includes(k.split(':')[1].split('.')[0]);
    }),
  );
it('the reviewed wall overlays are the eight expected modules and each touches a release module', () => {
  // tender-brief-walls-v1 (1 Dec 2026): companies read and answer the Director Office's shared tenders.
  // pay-formula-scopes-v1 (3 Dec 2026): a pay formula used for one post or one guard widens the scope check.
  // qms-lists-walls-v1 (6 Dec 2026): only group staff save the quality and compliance group lists.
  // run-by-dcos-v1 (7 Dec 2026): the Deputy Chief of Staff also sets which office runs a company.
  assert.deepEqual(Object.keys(MODULE_OVERLAYS), [
    'db/modules/arms-keeper-v1.sql',
    'db/modules/qms-lists-walls-v1.sql',
    'db/modules/bulk-load-ok-v1.sql',
    'db/modules/business-walls-v1.sql',
    'db/modules/cos-cover-v1.sql',
    'db/modules/run-by-dcos-v1.sql',
    'db/modules/tender-brief-walls-v1.sql',
    'db/modules/pay-formula-scopes-v1.sql',
  ]);
  for (const f of Object.keys(MODULE_OVERLAYS)) assert(touched(f).length > 0, f);
});
for (const file of Object.keys(MODULE_OVERLAYS))
  it('overlay applied whole passes, part-applied fails: ' + file, async () => {
    const ids = touched(file);
    for (const id of ids) assert.deepEqual(await fingerprintProblems(fixture({ catalog: withOverlay(file) }).client as never, id), [], id);
    const keys = Object.keys(MODULE_OVERLAYS[file]);
    if (keys.length > 1)
      for (const drop of keys) {
        const probs = (
          await Promise.all(ids.map((id) => fingerprintProblems(fixture({ catalog: withOverlay(file, drop) }).client as never, id)))
        ).flat();
        assert(probs.length > 0, drop);
      }
    const own = ids.flatMap((id) => Object.keys(MODULE_FINGERPRINTS[id]).filter((x) => x.startsWith('table:')));
    if (!own.length) return; // policies only on base tables (special_ops)
    const extra = withOverlay(file);
    const t = own[0].slice(6);
    extra.push({ k: `policy:${t}.allow_all`, v: '*,permissive,roles=public,using=x,check=x' });
    assert(
      (await Promise.all(ids.map((id) => fingerprintProblems(fixture({ catalog: extra }).client as never, id))))
        .flat()
        .some((p) => p.includes('allow_all')),
    );
  });

// Agentic Office (P151): the go-ahead modules change release entries (arms-keeper-v1 restates arms_wall, cos-cover-v1 adds
// run-link cover policies). Exactly the generated values pass; any other value on the same entry is still drift.
it('P151: the go-ahead modules’ exact catalogue changes pass the fingerprint check; any other value does not', async () => {
  const keys = Object.keys(OFFICE_PENDING_ALLOWANCES);
  assert(keys.length > 0);
  const owner = (k: string) =>
    Object.entries(MODULE_FINGERPRINTS).find(([, f]) => k in f)?.[0] ??
    Object.entries(MODULE_FINGERPRINTS).find(([, f]) => `table:${/^(?:policy|trigger):([^.]+)\./.exec(k)?.[1]}` in f)?.[0];
  const rows = new Map(Object.values(MODULE_FINGERPRINTS).flatMap((f) => Object.entries(f)));
  for (const [k, v] of Object.entries(OFFICE_PENDING_ALLOWANCES)) rows.set(k, v);
  const client = (m: Map<string, string>) => ({ query: async () => ({ rows: [...m].map(([k, v]) => ({ k, v })) }) }) as never;
  const ids = [...new Set(keys.map(owner))].filter((x): x is string => !!x);
  assert(ids.length > 0);
  for (const id of ids) assert.deepEqual(await fingerprintProblems(client(rows), id), [], id);
  // P176: the first entry may be a constraint (pay-formula-scopes-v1), which has no using= part to break.
  const k = keys.find((x) => /using=[0-9a-f]+/.test(OFFICE_PENDING_ALLOWANCES[x]))!;
  const bad = new Map(rows);
  bad.set(k, OFFICE_PENDING_ALLOWANCES[k].replace(/using=[0-9a-f]+/, 'using=00000000000000000000000000000000'));
  assert.notDeepEqual(await fingerprintProblems(client(bad), owner(k)!), []);
});
