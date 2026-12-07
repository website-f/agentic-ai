// Synthetic in-memory integration. Explicit reviewed-core path prevents silently testing an old main backend.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { pathToFileURL } from 'node:url';
if (!process.env.PRIMA_REVIEWED_CORE_MODULE) throw Error('Provide the reviewed core build path; no live server is used');
const core = await import(pathToFileURL(process.env.PRIMA_REVIEWED_CORE_MODULE).href);
const { MemoryStore, PrimaService, generateDataset, myt, sha256Hex } = core.default ?? core;
function uri(path) {
  let code = ts.transpileModule(fs.readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  }).outputText;
  for (const name of ['it-import-review-contract', 'it-import-review-recovery'])
    if (code.includes(`'./${name}'`)) code = code.replaceAll(`'./${name}'`, JSON.stringify(uri(`../apps/web/src/api/${name}.ts`)));
  return 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
}
const { syntheticContractReviewClient } = await import(uri('../apps/web/src/api/it-import-review-contract-client.ts'));
const { ImportReviewSession } = await import(uri('../apps/web/src/views/it-import-review-state.ts'));
async function fixture() {
  const start = myt('2026-10-31', '10:00'),
    clock = { now: start },
    store = new MemoryStore(generateDataset({ today: '2026-10-31', now: start })),
    svc = new PrimaService(store, () => clock.now),
    ceo = await svc.user('u-fauzan');
  const eid = '22222222-2222-4222-8222-222222222222',
    id = '11111111-1111-4111-8111-111111111111',
    text = 'Synthetic printer note urgency P2.';
  await store.audit({
    at: start,
    actor: ceo.id,
    companyId: null,
    action: 'arisha.extraction.terminal',
    entity: 'arisha_extraction',
    entityId: eid,
    summary: JSON.stringify({ sourceSha256: sha256Hex(text), kind: 'tickets', outcome: 'success' }),
  });
  let marker = null,
    lose = false;
  const calls = [];
  const directory = async () => [{ id: 'u-it-ex1', name: 'Synthetic authorized executive', itRole: 'executive' }];
  const options = {
    syntheticOnly: true,
    ownerId: 'u-fauzan',
    directory,
    requestId: () => id,
    markers: {
      read: async () => marker,
      save: async (m) => {
        marker = structuredClone(m);
      },
      clearConfirmed: async () => {
        marker = null;
      },
    },
    transport: {
      request: async (method, path, body) => {
        calls.push({ method, path, body });
        let result;
        if (path === '/api/arisha/it-import') return { enabled: true, ready: true, problems: await svc.itImportReviews.problems() };
        if (path.endsWith('/reviews')) {
          result = await svc.itImportReviews.create(ceo, body);
          if (lose) {
            lose = false;
            throw Error('Lost response after committed create');
          }
        } else {
          const parts = path.split('/'),
            rid = parts[5],
            action = parts[6];
          result =
            method === 'GET'
              ? await svc.itImportReviews.get(ceo, rid)
              : action === 'approve'
                ? await svc.itImportReviews.approve(ceo, rid, body)
                : action === 'refresh'
                  ? await svc.itImportReviews.refresh(ceo, rid, body)
                  : await svc.itImportReviews.update(ceo, rid, body);
        }
        return structuredClone(result);
      },
    },
  };
  const fields = {
    title: 'Synthetic printer task',
    category: 'device',
    priority: 'P2',
    requester: 'Synthetic staff',
    channel: 'Teams',
    raisedOn: null,
    detail: null,
    itPerson: 'u-it-ex1',
  };
  const extraction = {
    extractionId: eid,
    kind: 'tickets',
    source: { label: 'Synthetic fixture', sha256: sha256Hex(text), canonicalText: text },
    rows: [
      {
        row: 1,
        fields: Object.fromEntries(
          Object.entries(fields).map(([k, raw]) => [
            k,
            { raw, start: k === 'priority' ? text.indexOf('P2') : null, end: k === 'priority' ? text.indexOf('P2') + 2 : null },
          ]),
        ),
        errors: [],
        warnings: [],
      },
    ],
    expiresAt: new Date(Date.parse(start) + 900000).toISOString(),
    operationalWrites: 0,
    readyForT9Preview: false,
    warnings: [],
  };
  const make = () =>
    new ImportReviewSession(syntheticContractReviewClient(options), { id: 'u-fauzan', opsTier: 'ceo' }, () => Date.parse(clock.now));
  return { make, clock, store, svc, ceo, calls, extraction, id, lose: () => (lose = true) };
}
test('real reviewed core: create, recover after16min, edit without source, approve once and retire receipt', async () => {
  const f = await fixture();
  let s = f.make();
  await s.load();
  s.handoff(f.extraction);
  await s.preview();
  assert.equal(s.getSnapshot().phase, 'review');
  assert(s.canApprove());
  f.clock.now = new Date(Date.parse(f.clock.now) + 16 * 60000).toISOString();
  s = f.make();
  await s.load();
  await s.resume(f.id);
  s.edit(2, 'title', 'Synthetic corrected printer task');
  await s.preview();
  assert.equal(s.getSnapshot().phase, 'review');
  assert.equal(s.getSnapshot().snapshot.version, 2);
  assert(s.canApprove());
  await s.approve();
  assert.equal(s.getSnapshot().phase, 'done');
  assert.equal(s.getSnapshot().receipt.created.length, 1);
  assert.equal(await s.startAnother(), true);
  assert.equal(f.calls.filter((c) => c.path.endsWith('/approve')).length, 1);
});
test('real reviewed core: lost create response recovers same ledger with GET only', async () => {
  const f = await fixture();
  f.lose();
  let s = f.make();
  await s.load();
  s.handoff(f.extraction);
  await s.preview();
  assert.equal(s.getSnapshot().phase, 'uncertain');
  s = f.make();
  await s.load();
  await s.resume(f.id);
  assert.equal(s.getSnapshot().phase, 'review');
  assert.equal(f.calls.filter((c) => c.path.endsWith('/reviews')).length, 1);
  assert.equal((await f.store.list('itImportReviews', {})).length, 1);
});
