/** Disposable localhost PostgreSQL only. Actual RLS tests; no opt-in skipping or live deployment. */
import assert from 'node:assert/strict';
import { before, after, it } from 'node:test';
import { Client, type PoolClient } from 'pg';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { migrationSql } from '../src/schema';
import { cleanupSchemaProblems } from '../src/it-cleanup-readiness';
const base = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(base).hostname)) throw Error('Disposable localhost database required');
const DB = 'prima_cleanup_reconstruction_test',
  OWNER = 'prima_cleanup_reconstruction_owner';
const url = new URL(base);
url.pathname = '/' + DB;
url.username = OWNER;
url.password = 'local-test-only';
const now = () => new Date().toISOString();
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
const hash = (v: any) => createHash('sha256').update(serialize(v)).digest('hex');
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
      "SELECT set_config('app.user_id',$1,true),set_config('app.company_ids','merdeka',true),set_config('app.walls','asset_read,asset_write,act,offboard',true)",
      [uid],
    );
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    await c.end();
  }
}
const asset = (id: string) => ({
  id,
  tag: 'SYN-' + id,
  serial: 'SER-' + id,
  kind: 'LAPTOP',
  model: 'Synthetic',
  ownerId: 'merdeka',
  assignedTo: null,
  location: 'Synthetic stock',
  boughtOn: '',
  warrantyTo: null,
  status: 'spare',
  lastCheckedOn: null,
  purchaseId: null,
  maintenance: [],
  nextServiceOn: null,
  disposal: null,
  manual: {
    kind: 'asset',
    companyId: 'merdeka',
    unitLabel: '',
    receipts: [],
    version: 1,
    state: 'recorded',
    connection: 'not_connected',
    provenance: 'existing_stock',
    createdById: 'creator',
    createdAt: now(),
  },
});
const roots = [
  asset('eligible'),
  asset('pending'),
  asset('legacy-plan'),
  asset('rollback'),
  { ...asset('clean'), ownerId: 'pwvsb', manual: { ...asset('clean').manual, companyId: 'pwvsb' } },
  { ...asset('sibling'), ownerId: 'pwvsb', manual: { ...asset('sibling').manual, companyId: 'pwvsb' } },
];
const nominate = (root: any, uid = 'staff', requestId = randomUUID()) => {
  const input = {
      requestId,
      kind: 'asset',
      recordId: root.id,
      expectedHash: hash(root),
      originSummary: 'Documented synthetic-only fixture record',
      originProof: 'Synthetic documentary reference',
    },
    at = now();
  const e = { requestId, kind: 'nominate', hash: hash({ kind: 'nominate', input }), byId: uid, at, input };
  return {
    id: 'cleanup:' + randomUUID(),
    kind: 'asset',
    recordId: root.id,
    companyId: root.ownerId,
    recordHash: hash(root),
    creatorId: 'creator',
    originSummary: input.originSummary,
    originProof: input.originProof,
    nominatedById: uid,
    at,
    version: 1,
    status: 'pending',
    classification: 'unknown',
    decision: null,
    history: [e],
  };
};
const receipt = (n: any) => {
  const e = n.history.at(-1);
  return {
    id: e.byId + ':' + e.requestId,
    userId: e.byId,
    requestId: e.requestId,
    kind: e.kind,
    hash: e.hash,
    outcome: 'committed',
    recordId: n.id,
    version: n.version,
    message: null,
    at: e.at,
  };
};
async function commitNomination(n: any) {
  return as(n.nominatedById, async (c) => {
    await insert(c, 'it_cleanup_nominations', n);
    await insert(c, 'it_cleanup_receipts', receipt(n));
  });
}
const n = nominate(roots[0]);
const mod = (file: string) =>
  readFileSync(resolve(process.cwd(), process.cwd().endsWith('/apps/api') ? '../../db/modules/' + file : 'db/modules/' + file), 'utf8');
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
    await a.query(migrationSql());
    await a.query(`GRANT prima_app TO ${OWNER}`);
    for (const [id, itRole, companyIds] of [
      ['creator', 'executive', ['merdeka', 'pwvsb']],
      ['staff', 'executive', ['merdeka', 'pwvsb']],
      ['lead', 'lead', ['merdeka', 'pwvsb']],
      ['manager', 'manager', ['merdeka', 'pwvsb']],
      ['outside', 'lead', []],
    ] as const)
      await insert(a, 'users', {
        id,
        name: id,
        title: 'Synthetic',
        role: 'pwvsb_officer',
        department: 'it',
        itRole,
        companyIds,
        siteIds: [],
      });
    for (const root of roots) await insert(a, 'it_assets', root);
    await insert(a, 'it_jobs', {
      id: 'legacy-group',
      at: now(),
      planKey: 'inspection:merdeka:2026-11',
      title: 'Legacy grouped inspection',
      status: 'todo',
    });
    await a.query(mod('it-procurement-v1.sql'));
    await a.query(mod('rental-correction-v1.sql'));
    await a.query(mod('it-cleanup-v1.sql'));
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
it('actual forced-RLS catalog and private helper deny runtime callers', async () => {
  assert.deepEqual(await as('staff', (c) => cleanupSchemaProblems(c as unknown as PoolClient)), []);
  await assert.rejects(as('staff', (c) => c.query("SELECT prima.ic_root('asset','eligible')")));
  await assert.rejects(as('staff', (c) => c.query('SELECT * FROM prima.it_cleanup_plan_bindings')));
});
it('legacy missing/null/partial inventory proofs all remain dependencies', async () => {
  const a = await connect();
  try {
    for (const planAssetRefs of [undefined, null, {}, { asOf: '2026-11-01' }]) {
      const d = { id: 'probe', planKey: 'inspection:merdeka:2026-11', ...(planAssetRefs === undefined ? {} : { planAssetRefs }) };
      assert.equal(
        (await a.query("SELECT prima.ic_references('asset','eligible',$1,'it_jobs',$2,$3) found", [roots[0], d, d.id])).rows[0].found,
        true,
      );
    }
  } finally {
    await a.end();
  }
});
it('documentary nomination may be held for existing dependency without archiving', async () => {
  await commitNomination(n);
  const d = (await as('staff', (c) => c.query("SELECT prima.ic_dependencies('asset','eligible') result"))).rows[0].result;
  assert.equal(d.complete, true);
  assert.ok(d.reasons.length);
});
it('nomination without matching terminal receipt rolls back', async () => {
  const x = nominate(roots[3]);
  await assert.rejects(
    as('staff', (c) => insert(c, 'it_cleanup_nominations', x)),
    /receipt/i,
  );
  assert.equal((await as('staff', (c) => c.query('SELECT 1 FROM prima.it_cleanup_nominations WHERE id=$1', [x.id]))).rowCount, 0);
});
it('receipt cannot forge success, cross owner, wrong type or extra payload', async () => {
  const r = receipt(n);
  for (const patch of [
    { recordId: 'missing', requestId: randomUUID() },
    { userId: 'lead' },
    { version: '1' },
    { secretPayload: 'forbidden' },
  ])
    await assert.rejects(as('staff', (c) => insert(c, 'it_cleanup_receipts', { ...r, id: 'staff:' + randomUUID(), ...patch })));
});
it('abandon is owner-only and prevents delayed domain event across kinds', async () => {
  const x = nominate(roots[1]),
    e = x.history[0];
  await as('staff', (c) =>
    insert(c, 'it_cleanup_receipts', {
      id: 'staff:' + e.requestId,
      userId: 'staff',
      requestId: e.requestId,
      kind: 'restore',
      hash: 'abandoned',
      outcome: 'rejected',
      recordId: null,
      version: null,
      message: 'Request safely cancelled before any committed cleanup outcome.',
      at: now(),
    }),
  );
  await assert.rejects(commitNomination(x));
  assert.equal(
    (await as('lead', (c) => c.query('SELECT 1 FROM prima.it_cleanup_receipts WHERE id=$1', ['staff:' + e.requestId]))).rowCount,
    0,
  );
});
it('current scope and independent Lead required; Manager cannot decide', async () => {
  for (const uid of ['staff', 'manager', 'outside']) {
    const x = structuredClone(n),
      requestId = randomUUID(),
      input = {
        requestId,
        nominationId: x.id,
        expectedVersion: 1,
        classification: 'unknown',
        decision: 'hold',
        reason: 'Documentary review remains pending',
        evidenceReviewed: false,
      },
      at = now();
    x.version++;
    x.status = 'held';
    x.decision = { classification: 'unknown', decision: 'hold', reason: input.reason, evidenceReviewed: false, byId: uid, at } as any;
    x.history.push({ requestId, kind: 'decide', hash: hash({ kind: 'decide', input }), byId: uid, at, input } as any);
    await assert.rejects(
      as(uid, async (c) => {
        const result = await c.query('UPDATE prima.it_cleanup_nominations SET data=$1 WHERE id=$2', [x, x.id]);
        assert.equal(result.rowCount, 1);
        await insert(c, 'it_cleanup_receipts', receipt(x));
      }),
    );
  }
});
it('new group inventory proof requires exact complete current set and immutable updates', async () => {
  const at = now();
  for (const assets of [[], [{ id: 'eligible', hash: hash(roots[0]) }], [{ id: 'forged', hash: 'a'.repeat(64) }]])
    await assert.rejects(
      as('lead', (c) =>
        insert(c, 'it_jobs', {
          id: randomUUID(),
          at,
          planKey: 'inspection:merdeka:2026-11',
          planAssetRefs: { asOf: at.slice(0, 10), assets },
        }),
      ),
    );
  await assert.rejects(
    as('lead', (c) => c.query("UPDATE prima.it_jobs SET data=data||'{\"planAssetRefs\":{}}'::jsonb WHERE id='legacy-group'")),
  );
});
it('conditional dependency trigger and effective inherited restrictive owner policy fail closed', async () => {
  const a = await connect();
  try {
    await a.query('BEGIN');
    try {
      await a.query(
        'DROP TRIGGER ic_operational_guard ON prima.it_jobs; CREATE TRIGGER ic_operational_guard BEFORE INSERT OR UPDATE OR DELETE ON prima.it_jobs FOR EACH ROW WHEN(false) EXECUTE FUNCTION prima.ic_operational_guard()',
      );
      assert.equal(
        (
          await a.query(
            "SELECT tgqual IS NOT NULL conditional FROM pg_trigger WHERE tgrelid='prima.it_jobs'::regclass AND tgname='ic_operational_guard'",
          )
        ).rows[0].conditional,
        true,
      );
      await a.query('SET LOCAL ROLE prima_app');
      assert.notDeepEqual(await cleanupSchemaProblems(a as unknown as PoolClient), []);
    } finally {
      await a.query('ROLLBACK');
    }
    await a.query('BEGIN');
    try {
      // A policy on an RLS-disabled table is inert. Exercise real owner filtering,
      // including the owner's inherited prima_app membership, without changing production policy.
      assert.equal((await a.query("SELECT pg_has_role(current_user,'prima_app','USAGE') inherited")).rows[0].inherited, true);
      assert.ok((await a.query('SELECT count(*)::int count FROM prima.it_jobs')).rows[0].count > 0);
      await a.query(
        `ALTER TABLE prima.it_jobs ENABLE ROW LEVEL SECURITY; ALTER TABLE prima.it_jobs FORCE ROW LEVEL SECURITY; CREATE POLICY fixture_owner_read ON prima.it_jobs FOR SELECT TO ${OWNER} USING(true)`,
      );
      assert.ok((await a.query('SELECT count(*)::int count FROM prima.it_jobs')).rows[0].count > 0);
      await a.query('CREATE POLICY hidden_owner ON prima.it_jobs AS RESTRICTIVE FOR SELECT TO prima_app USING(false)');
      assert.equal((await a.query('SELECT count(*)::int count FROM prima.it_jobs')).rows[0].count, 0);
      await a.query('SET LOCAL ROLE prima_app');
      assert.notDeepEqual(await cleanupSchemaProblems(a as unknown as PoolClient), []);
    } finally {
      await a.query('ROLLBACK');
    }
  } finally {
    await a.end();
  }
});

let cleanN: any, cleanA: any;
function decision(old: any, decision = 'archive', classification = 'verified_demo') {
  const requestId = randomUUID(),
    at = now(),
    input = {
      requestId,
      nominationId: old.id,
      expectedVersion: old.version,
      classification,
      decision,
      reason: 'Verified documentary synthetic origin',
      evidenceReviewed: true,
    },
    e = { requestId, kind: 'decide', hash: hash({ kind: 'decide', input }), byId: 'lead', at, input };
  return {
    ...old,
    version: old.version + 1,
    status: decision === 'archive' ? 'archived' : 'held',
    classification,
    decision: { classification, decision, reason: input.reason, evidenceReviewed: true, byId: 'lead', at },
    history: [...old.history, e],
  };
}
async function apply(c: Client, n: any, a?: any) {
  assert.equal((await c.query('UPDATE prima.it_cleanup_nominations SET data=$1 WHERE id=$2', [n, n.id])).rowCount, 1);
  if (a) {
    // Match the service's explicit update path. UPSERT runs BEFORE INSERT first,
    // correctly rejecting a version-2 restore as an invalid first archive.
    if ((await c.query('SELECT 1 FROM prima.it_cleanup_archives WHERE id=$1', [a.id])).rowCount)
      assert.equal((await c.query('UPDATE prima.it_cleanup_archives SET data=$1 WHERE id=$2', [a, a.id])).rowCount, 1);
    else await insert(c, 'it_cleanup_archives', a);
  }
  await insert(c, 'it_cleanup_receipts', receipt(n));
}
it('actual independent Lead archive and restore preserves root ID and evidence', async () => {
  cleanN = nominate(roots[4]);
  await commitNomination(cleanN);
  cleanN = decision(cleanN);
  cleanA = {
    id: 'asset:clean',
    kind: 'asset',
    recordId: 'clean',
    companyId: 'pwvsb',
    nominationId: cleanN.id,
    recordHash: hash(roots[4]),
    version: 1,
    archived: true,
    snapshot: roots[4],
    history: [cleanN.history.at(-1)],
  };
  await as('lead', (c) => apply(c, cleanN, cleanA));
  assert.equal((await as('staff', (c) => c.query("SELECT prima.ic_archived('asset','clean') archived"))).rows[0].archived, true);
  assert.deepEqual((await as('staff', (c) => c.query("SELECT data FROM prima.it_assets WHERE id='clean'"))).rows[0].data, roots[4]);
  const jobAt = now();
  await as('lead', (c) =>
    insert(c, 'it_jobs', {
      id: 'group-after-archive',
      at: jobAt,
      planKey: 'inspection:pwvsb:2026-11',
      planAssetRefs: {
        asOf: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur', year: 'numeric', month: '2-digit', day: '2-digit' }).format(
          new Date(jobAt),
        ),
        assets: [{ id: 'sibling', hash: hash(roots[5]) }],
      },
    }),
  );
  await assert.rejects(
    as('lead', (c) => c.query('UPDATE prima.it_assets SET data=data||\'{"location":"Forged"}\'::jsonb WHERE id=\'clean\'')),
  );
  const requestId = randomUUID(),
    at = now(),
    input = {
      requestId,
      nominationId: cleanN.id,
      expectedVersion: cleanN.version,
      expectedArchiveVersion: 1,
      expectedHash: cleanN.recordHash,
      reason: 'Restore reviewed synthetic record',
    },
    e = { requestId, kind: 'restore', hash: hash({ kind: 'restore', input }), byId: 'lead', at, input };
  cleanN = { ...cleanN, version: 3, status: 'restored', history: [...cleanN.history, e] };
  cleanA = { ...cleanA, version: 2, archived: false, history: [...cleanA.history, e] };
  await as('lead', (c) => apply(c, cleanN, cleanA));
  assert.equal((await as('staff', (c) => c.query("SELECT prima.ic_archived('asset','clean') archived"))).rows[0].archived, false);
});
it('archive decision cannot commit without exact marker even with receipt', async () => {
  const old = nominate({ ...roots[4] }),
    a = await connect();
  try {
    await a.query('BEGIN');
    await a.query('SET LOCAL ROLE prima_app');
    await a.query("SELECT set_config('app.user_id','staff',true)");
    await insert(a, 'it_cleanup_nominations', old);
    await insert(a, 'it_cleanup_receipts', receipt(old));
    await a.query('COMMIT');
  } finally {
    await a.end();
  }
  const x = decision(old);
  await assert.rejects(
    as('lead', (c) => apply(c, x)),
    /marker/i,
  );
});
it('current Lead removed company authority cannot archive stale reviewed data', async () => {
  const a = await connect();
  try {
    await a.query('BEGIN');
    await a.query("UPDATE prima.users SET data=data||'{\"companyIds\":[]}'::jsonb WHERE id='lead'");
    await a.query('SET LOCAL ROLE prima_app');
    await a.query("SELECT set_config('app.user_id','lead',true)");
    assert.equal((await a.query('SELECT * FROM prima.it_cleanup_nominations')).rowCount, 0);
    await a.query('ROLLBACK');
  } finally {
    await a.end();
  }
});
it('new legitimate group proof is exact and privately bound; forged old proof remains legacy-held', async () => {
  const a = await connect();
  try {
    const rows = (await a.query("SELECT data FROM prima.it_assets WHERE data->>'ownerId'='merdeka' ORDER BY id COLLATE \"C\" ")).rows.map(
      (r) => r.data,
    );
    const at = now(),
      proof = {
        asOf: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur', year: 'numeric', month: '2-digit', day: '2-digit' }).format(
          new Date(at),
        ),
        assets: rows.map((r) => ({ id: r.id, hash: hash(r) })),
      };
    await as('lead', (c) => insert(c, 'it_jobs', { id: 'new-bound', at, planKey: 'inspection:merdeka:2026-11', planAssetRefs: proof }));
    const binding = (await a.query("SELECT data FROM prima.it_cleanup_plan_bindings WHERE id='new-bound'")).rows[0].data;
    assert.equal(binding.refsHash, hash(proof));
    const d = { id: 'preinstalled-unbound', planKey: 'inspection:merdeka:2026-11', planAssetRefs: { asOf: proof.asOf, assets: [] } };
    assert.equal(
      (await a.query("SELECT prima.ic_references('asset','eligible',$1,'it_jobs',$2,$3) found", [roots[0], d, d.id])).rows[0].found,
      true,
    );
    await assert.rejects(
      as('lead', (c) =>
        c.query("UPDATE prima.it_jobs SET data=jsonb_set(data,'{planKey}','\"service:merdeka:2026-11\"') WHERE id='new-bound'"),
      ),
    );
  } finally {
    await a.end();
  }
});
it('simultaneous same-source nominations serialize and only one persists', async () => {
  const root = roots[3],
    outcomes = await Promise.allSettled([commitNomination(nominate(root)), commitNomination(nominate(root))]);
  assert.equal(outcomes.filter((x) => x.status === 'fulfilled').length, 1);
});
it('same UUID marker cannot be reused after active owner loses IT entitlement', async () => {
  const requestId = randomUUID(),
    a = await connect();
  try {
    await a.query('BEGIN');
    await a.query("UPDATE prima.users SET data=(data-'department'-'itRole')||'{\"role\":\"pwvsb_officer\"}'::jsonb WHERE id='staff'");
    await a.query('SET LOCAL ROLE prima_app');
    await a.query("SELECT set_config('app.user_id','staff',true)");
    await insert(a, 'it_cleanup_receipts', {
      id: 'staff:' + requestId,
      userId: 'staff',
      requestId,
      kind: 'nominate',
      hash: 'abandoned',
      outcome: 'rejected',
      recordId: null,
      version: null,
      message: 'Request safely cancelled before any committed cleanup outcome.',
      at: now(),
    });
    assert.equal((await a.query('SELECT 1 FROM prima.it_cleanup_receipts WHERE id=$1', ['staff:' + requestId])).rowCount, 1);
    await assert.rejects(insert(a, 'it_cleanup_nominations', nominate(roots[3], 'staff', requestId)));
    await a.query('ROLLBACK');
  } finally {
    await a.end();
  }
});
it('archive versus new dependency race serializes to exactly one committed action', async () => {
  const old = (
      await as('staff', (c) =>
        c.query("SELECT data FROM prima.it_cleanup_nominations WHERE data->>'recordId'='clean' AND data->>'status'='pending'"),
      )
    ).rows[0].data,
    x = decision(old),
    previous = (await as('lead', (c) => c.query("SELECT data FROM prima.it_cleanup_archives WHERE id='asset:clean'"))).rows[0].data,
    a = {
      ...previous,
      nominationId: x.id,
      version: previous.version + 1,
      archived: true,
      history: [...previous.history, x.history.at(-1)],
    },
    ticketId = 'race-ticket-' + randomUUID();
  const outcomes = await Promise.allSettled([
    as('lead', (c) => apply(c, x, a)),
    as('staff', (c) => insert(c, 'it_tickets', { id: ticketId, title: 'Synthetic dependency race', assetId: 'clean' })),
  ]);
  assert.equal(outcomes.filter((r) => r.status === 'fulfilled').length, 1);
  const archived = (await as('lead', (c) => c.query("SELECT prima.ic_archived('asset','clean') archived"))).rows[0].archived,
    ticket = (await as('staff', (c) => c.query('SELECT 1 FROM prima.it_tickets WHERE id=$1', [ticketId]))).rowCount;
  assert.equal(ticket, archived ? 0 : 1);
});

it('job binding cannot be borrowed through JSON identity or another dependency table', async () => {
  await assert.rejects(
    as('lead', (c) => c.query("UPDATE prima.it_jobs SET data=jsonb_set(data,'{id}','\"new-bound\"') WHERE id='legacy-group'")),
  );
  await assert.rejects(as('lead', (c) => c.query("UPDATE prima.it_jobs SET id='forged-physical' WHERE id='new-bound'")));
  const a = await connect();
  try {
    const d = (await a.query("SELECT data FROM prima.it_jobs WHERE id='new-bound'")).rows[0].data;
    for (const table of ['it_tickets', 'it_import_reviews'])
      assert.equal(
        (
          await a.query("SELECT prima.ic_references('asset','absent-protected',$1,$2,$3,$4) found", [
            { id: 'absent-protected', ownerId: 'merdeka', tag: 'not-mentioned' },
            table,
            d,
            'new-bound',
          ])
        ).rows[0].found,
        true,
      );
    assert.equal(
      (
        await a.query("SELECT prima.ic_references('asset','absent-protected',$1,'it_jobs',$2,'legacy-physical-id') found", [
          { id: 'absent-protected', ownerId: 'merdeka', tag: 'not-mentioned' },
          d,
        ])
      ).rows[0].found,
      true,
    );
  } finally {
    await a.end();
  }
});
