const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  vm = require('node:vm'),
  ts = require('typescript');
const read = (p) => fs.readFileSync('apps/web/src/' + p, 'utf8'),
  compile = (s) =>
    ts.transpileModule(s, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } })
      .outputText;
const client = {};
vm.runInNewContext(compile(read('it-cleanup/client.ts')), { exports: client, require: () => ({}) });
const hash = 'a'.repeat(64),
  record = () => ({
    kind: 'system',
    id: 's1',
    label: 'Synthetic system',
    recordHash: hash,
    archived: false,
    archiveVersion: 0,
    provenance: 'unknown',
    canNominate: true,
    blockedReasons: [],
    dependencyCompleteness: 'complete',
  }),
  nomination = () => ({
    id: 'n1',
    kind: 'system',
    recordId: 's1',
    companyId: 'co1',
    recordHash: hash,
    creatorId: 'creator',
    originSummary: 'Synthetic documented origin',
    originProof: 'Synthetic documentary reference',
    nominatedById: 'author',
    at: '2026-11-01T00:00:00Z',
    version: 1,
    status: 'pending',
    classification: 'unknown',
    decision: null,
    history: [],
    canDecide: true,
    canArchive: true,
    canRestore: false,
    blockedReasons: [],
    activeArchive: null,
  }),
  board = () => ({
    serviceId: 'it-cleanup',
    userId: 'lead',
    configuration: 'ready',
    problems: [],
    scopeNotice: 'Existing scope only',
    records: [record()],
    nominations: [nomination()],
  });
function harness() {
  let state = [],
    cursor = 0,
    calls = [],
    closed = 0,
    phase = 'editing',
    loaded = board();
  const exports = {},
    jsx = (type, props) => ({ type, props: props || {} }),
    session = {
      snapshot: () => ({ phase, pending: phase === 'uncertain' ? { requestId: 'pending' } : null }),
      save: (kind, payload) => calls.push({ kind, payload }),
      start() {},
      dispose() {},
    };
  vm.runInNewContext(compile(read('views/ItCleanup.tsx')), {
    exports,
    require: (id) =>
      id === 'react'
        ? {
            useState(v) {
              const i = cursor++;
              if (!(i in state)) state[i] = typeof v === 'function' ? v() : v;
              return [state[i], (v) => (state[i] = typeof v === 'function' ? v(state[i]) : v)];
            },
            useEffect() {},
            useMemo: (fn) => fn(),
            useReducer: () => [0, () => {}],
          }
        : id === 'react/jsx-runtime'
          ? { jsx, jsxs: jsx }
          : id === '../it-cleanup/client'
            ? { ...client, createCleanupSession: () => session }
            : id === '../ui'
              ? { ErrorNotice: 'ErrorNotice', Loading: 'Loading', useLoad: () => ({ data: loaded, error: null, reload() {} }) }
              : {},
  });
  return {
    calls,
    setPhase: (p) => (phase = p),
    get closed() {
      return closed;
    },
    render(action, b = board()) {
      cursor = 0;
      return exports.CleanupEditor({
        board: b,
        row: action === 'nominate' ? b.records[0] : b.nominations[0],
        action,
        session,
        onClose: () => closed++,
      });
    },
    panel(owner = 'lead', b = board()) {
      loaded = b;
      cursor = 0;
      return exports.CleanupPanel({ owner, kind: 'system' });
    },
  };
}
const nodes = (t) => (!t || typeof t !== 'object' ? [] : Array.isArray(t) ? t.flatMap(nodes) : [t, ...nodes(t.props?.children)]),
  text = (t) =>
    typeof t === 'string' || typeof t === 'number'
      ? String(t)
      : Array.isArray(t)
        ? t.map(text).join(' ')
        : t && typeof t === 'object'
          ? text(t.props?.children)
          : '',
  set = (t, label, value) =>
    nodes(t)
      .find((n) => n.props?.['aria-label'] === label)
      .props.onChange({ target: { value } }),
  checks = (t) => nodes(t).filter((n) => n.type === 'input' && n.props.type === 'checkbox'),
  submit = (t) =>
    nodes(t)
      .find((n) => n.type === 'form')
      .props.onSubmit({ preventDefault() {} });
test('documentary form sends exact original hash and requires explicit confirmation', () => {
  const h = harness();
  let t = h.render('nominate');
  set(t, 'Documentary origin summary', ' Actual synthetic origin ');
  set(t, 'Documentary origin proof reference', ' Actual synthetic proof ');
  t = h.render('nominate');
  submit(t);
  assert.equal(h.calls.length, 0);
  checks(t)[0].props.onChange({ target: { checked: true } });
  submit(h.render('nominate'));
  assert.equal(h.calls[0].payload.expectedHash, hash);
  assert.equal(h.calls[0].payload.originProof, 'Actual synthetic proof');
});
test('hold-only reviewer never sees archive option and no Manager fallback text', () => {
  const h = harness(),
    b = board();
  b.nominations[0].canArchive = false;
  const t = h.render('decide', b);
  assert(!nodes(t).some((n) => n.type === 'option' && n.props.value === 'archive'));
  assert.match(text(t), /only a hold decision/);
  assert.match(text(h.panel('lead', b)), /no Manager fallback/);
});
test('archive demands separate evidence attestation and explicit reviewed decision', () => {
  const h = harness();
  let t = h.render('decide');
  set(t, 'Recorded classification', 'verified_demo');
  set(t, 'Review decision', 'archive');
  set(t, 'Review reason', 'Documented demo evidence checked');
  t = h.render('decide');
  checks(t)[1].props.onChange({ target: { checked: true } });
  submit(h.render('decide'));
  assert.equal(h.calls.length, 0);
  t = h.render('decide');
  checks(t)[0].props.onChange({ target: { checked: true } });
  t = h.render('decide');
  checks(t)[1].props.onChange({ target: { checked: true } });
  submit(h.render('decide'));
  assert.equal(h.calls[0].payload.evidenceReviewed, true);
  assert.equal(h.calls[0].payload.expectedVersion, 1);
});
test('background change cannot rebase old evidence/version and account switch hides draft', () => {
  const h = harness();
  h.render('decide');
  const b = board();
  b.nominations[0].version = 2;
  let t = h.render('decide', b);
  assert.match(text(t), /cannot adopt/);
  assert.equal(nodes(t).find((n) => n.type === 'fieldset').props.disabled, true);
  b.userId = 'other';
  t = h.render('decide', b);
  assert.match(text(t), /old draft details are hidden/);
  assert(!text(t).includes('Synthetic documentary reference'));
});
test('pending close preserves recovery; pre-submit cancellation does not write', () => {
  const h = harness();
  let t = h.render('nominate');
  nodes(t)
    .find((n) => n.type === 'button' && text(n).includes('Cancel unsaved'))
    .props.onClick();
  assert.equal(h.closed, 1);
  assert.equal(h.calls.length, 0);
  h.setPhase('uncertain');
  t = h.render('nominate');
  assert.match(text(t), /preserve pending identity/);
  assert.equal(nodes(t).find((n) => n.type === 'fieldset').props.disabled, true);
});
test('stale account board never displays prior documentary records; setup has no actions', () => {
  const h = harness();
  let t = h.panel('other');
  assert.equal(t.type, 'Loading');
  const b = board();
  b.configuration = 'setup_required';
  b.records[0].canNominate = false;
  b.nominations[0].canDecide = false;
  b.nominations[0].canArchive = false;
  t = h.panel('lead', b);
  assert.match(text(t), /All cleanup actions are unavailable/);
  assert(!nodes(t).some((n) => n.type === 'button' && /Nominate with|Review documentary nomination/.test(text(n))));
});
test('cleanup transport and navigation are dedicated and do not add destructive generic actions', () => {
  assert.match(read('views/ItManual.tsx'), /correctionVisible\(me.user\).*ItCleanup mode=\{mode\}/);
  assert.match(read('views/ItCleanup.tsx'), /api.itCleanupAct\(owner,'cleanupBoard'/);
  assert.doesNotMatch(read('it-cleanup/client.ts'), /deleteRecord|deleteAsset|localStorage.*payload/);
});

test('receipt-only recovery remains mounted independently of IT navigation without a board request', () => {
  const app = read('App.tsx'),
    view = read('views/ItCleanup.tsx'),
    recovery = view.slice(view.indexOf('export function CleanupReceiptRecovery'));
  assert.match(app, /CleanupReceiptRecovery key=\{`\$\{me.user.id\}:\$\{route.view\}`\}/);
  assert.match(recovery, /\['cleanupReceipt','cleanupAbandon'\]/);
  assert.doesNotMatch(recovery, /cleanupBoard|session.save/);
});

test('deterministic guide describes capability-gated documentary review without automatic cleanup', () => {
  const s = read('it-guide/catalog.ts');
  assert.match(s, /Nomination does not prove demo origin/);
  assert.match(s, /server capability are available/);
  assert.match(s, /no Manager fallback/);
});
function recoveryHarness(owner = 'former-it', options = {}) {
  let state = [],
    cursor = 0,
    effects = [],
    cleanup = [],
    calls = [],
    release;
  const listeners = new Map(),
    window = { addEventListener: (k, f) => listeners.set(k, f), removeEventListener: (k) => listeners.delete(k) };
  const memory = options.memory ?? new Map(),
    key = 'prima:it-cleanup:' + encodeURIComponent(owner),
    uuid = '12345678-1234-4123-8123-123456789abc';
  if (!options.empty && !memory.has(key)) memory.set(key, JSON.stringify({ requestId: uuid, kind: 'nominate' }));
  const manual = {},
    actualClient = {},
    exports = {},
    jsx = (type, props) => ({ type, props: props || {} }),
    storage = { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: (k) => memory.delete(k) };
  vm.runInNewContext(compile(read('it-manual/session.ts')), { exports: manual, require: () => ({}) });
  vm.runInNewContext(compile(read('it-cleanup/client.ts')), {
    exports: actualClient,
    require: (id) => (id === '../it-manual/session' ? manual : {}),
    localStorage: storage,
    navigator: {
      locks: {
        request: (key, opts, fn) =>
          options.lock ? options.lock(fn) : options.delayed ? new Promise((r) => (release = () => r(fn({})))) : fn({}),
      },
    },
  });
  vm.runInNewContext(compile(read('views/ItCleanup.tsx')), {
    exports,
    window,
    require: (id) =>
      id === 'react'
        ? {
            useState(v) {
              const i = cursor++;
              if (!(i in state)) state[i] = typeof v === 'function' ? v() : v;
              return [state[i], (v) => (state[i] = typeof v === 'function' ? v(state[i]) : v)];
            },
            useEffect(fn, deps) {
              const i = cursor++;
              if (!(i in state) || state[i].deps.some((v, k) => v !== deps[k])) {
                state[i]?.cleanup?.();
                state[i] = { deps };
                effects.push(() => {
                  const c = fn();
                  state[i].cleanup = c;
                  return c;
                });
              }
            },
            useMemo(fn, deps) {
              const i = cursor++;
              if (!(i in state) || JSON.stringify(state[i].deps) !== JSON.stringify(deps)) state[i] = { deps, v: fn() };
              return state[i].v;
            },
            useReducer: () => [0, () => {}],
          }
        : id === 'react/jsx-runtime'
          ? { jsx, jsxs: jsx }
          : id === '../it-cleanup/client'
            ? actualClient
            : id === '../api'
              ? {
                  api: {
                    itCleanupAct: async (expected, a, i) => {
                      calls.push({ expected, a, i });
                      if (options.denied) throw Error('Identity closed');
                      return {
                        serviceId: 'it-cleanup',
                        userId: expected,
                        requestId: i.requestId,
                        kind: i.kind,
                        found: true,
                        terminal: a === 'cleanupReceipt' ? 'committed' : 'rejected',
                        recordId: a === 'cleanupReceipt' ? 'n1' : null,
                        version: a === 'cleanupReceipt' ? 1 : null,
                        message: null,
                      };
                    },
                  },
                }
              : {},
  });
  const render = () => {
    cursor = 0;
    const out = exports.CleanupReceiptRecovery({ owner });
    while (effects.length) {
      const c = effects.shift()();
      if (c) cleanup.push(c);
    }
    return out;
  };
  return {
    render,
    calls,
    memory,
    key,
    newPanel: (call) =>
      actualClient.createCleanupSession(
        owner,
        call,
        () => {},
        undefined,
        () => uuid,
      ),
    notify: () => listeners.get('prima:cleanup-marker')?.(),
    release: () => release?.(),
    dispose() {
      cleanup.forEach((c) => c());
    },
  };
}
test('actual global receipt component recovers after IT loss without board or mutation', async () => {
  for (const action of ['Check my own cleanup receipt', 'Resolve or safely close my own cleanup attempt']) {
    const h = recoveryHarness(),
      t = h.render();
    assert.match(text(t), /does not open the IT register/);
    await nodes(t)
      .find((n) => n.type === 'button' && text(n) === action)
      .props.onClick();
    await new Promise((r) => setImmediate(r));
    assert.equal(h.calls.length, 1);
    assert.equal(h.calls[0].expected, 'former-it');
    assert.equal(h.calls[0].a, action.startsWith('Check') ? 'cleanupReceipt' : 'cleanupAbandon');
    assert.equal(h.memory.has(h.key), false);
    assert(!h.calls.some((c) => c.a === 'cleanupBoard' || ['cleanupNominate', 'cleanupDecide', 'cleanupRestore'].includes(c.a)));
    h.dispose();
  }
});
test('actual recovery owner-switch disposal cancels delayed lock without clearing original marker', async () => {
  const old = recoveryHarness('old-owner', { delayed: true }),
    t = old.render();
  const p = nodes(t)
    .find((n) => n.type === 'button' && text(n) === 'Check my own cleanup receipt')
    .props.onClick();
  old.dispose();
  const next = recoveryHarness('new-owner', { memory: old.memory });
  next.render();
  old.release();
  await p;
  await new Promise((r) => setImmediate(r));
  assert.equal(old.calls.length, 0);
  assert.equal(next.calls.length, 0);
  assert.equal(old.memory.has(old.key), true);
  next.dispose();
});
test('actual global recovery denied for closed identity preserves UUID rather than implying cancellation', async () => {
  const h = recoveryHarness('closed-owner', { denied: true });
  let t = h.render();
  await nodes(t)
    .find((n) => n.type === 'button' && text(n) === 'Resolve or safely close my own cleanup attempt')
    .props.onClick();
  await new Promise((r) => setImmediate(r));
  t = h.render();
  assert.equal(h.memory.has(h.key), true);
  assert.match(text(t), /Cancellation is not confirmed/);
  assert.equal(h.calls[0].a, 'cleanupAbandon');
  h.dispose();
});

test('already mounted receipt recovery observes later same-tab marker without route or role grant', async () => {
  const h = recoveryHarness('later-owner', { empty: true });
  assert.equal(h.render(), null);
  h.memory.set(h.key, JSON.stringify({ requestId: '12345678-1234-4123-8123-123456789abc', kind: 'nominate' }));
  h.notify();
  const t = h.render();
  assert.match(text(t), /previous save needs its receipt checked/);
  await nodes(t)
    .find((n) => n.type === 'button' && text(n) === 'Check my own cleanup receipt')
    .props.onClick();
  await new Promise((r) => setImmediate(r));
  assert.equal(h.calls[0].a, 'cleanupReceipt');
  assert.equal(h.memory.has(h.key), false);
  h.dispose();
});

test('mounted global notice retires only after a sibling removes the resolved marker', () => {
  const h = recoveryHarness();
  assert.match(text(h.render()), /previous save/);
  h.memory.delete(h.key);
  h.notify();
  assert.equal(h.render(), null);
  assert.equal(h.calls.length, 0);
  h.dispose();
});

test('mounted global recovery and panel share one lock and retain the same unresolved UUID', async () => {
  let held = false,
    finish,
    writes = 0;
  const lock = async (fn) => {
    if (held) return fn(null);
    held = true;
    try {
      return await fn({});
    } finally {
      held = false;
    }
  };
  const h = recoveryHarness('shared-owner', { empty: true, lock });
  assert.equal(h.render(), null);
  const panel = h.newPanel(async (a, i) => {
    writes++;
    return new Promise(
      (r) =>
        (finish = () =>
          r({
            serviceId: 'it-cleanup',
            userId: 'shared-owner',
            requestId: i.requestId,
            kind: 'nominate',
            found: true,
            terminal: 'committed',
            recordId: 'n1',
            version: 1,
          })),
    );
  });
  const pending = panel.save('nominate', {});
  h.notify();
  let t = h.render();
  const before = h.memory.get(h.key);
  nodes(t)
    .find((n) => n.type === 'button' && text(n) === 'Check my own cleanup receipt')
    .props.onClick();
  await new Promise((r) => setImmediate(r));
  assert.equal(h.calls.length, 0);
  assert.equal(h.memory.get(h.key), before);
  assert.equal(writes, 1);
  finish();
  await pending;
  h.notify();
  assert.equal(h.render(), null);
  assert.equal(h.memory.has(h.key), false);
  panel.dispose();
  h.dispose();
});

test('completed or dismissed global recovery observes a later distinct pending operation', async () => {
  for (const dismiss of [false, true]) {
    const h = recoveryHarness();
    let t = h.render();
    nodes(t)
      .find((n) => n.type === 'button' && text(n) === 'Check my own cleanup receipt')
      .props.onClick();
    await new Promise((r) => setImmediate(r));
    t = h.render();
    if (dismiss) {
      nodes(t)
        .find((n) => n.type === 'button' && text(n) === 'Dismiss recorded recovery result')
        .props.onClick();
      assert.equal(h.render(), null);
    }
    const next = '22345678-1234-4123-8123-123456789abc';
    h.memory.set(h.key, JSON.stringify({ requestId: next, kind: 'restore' }));
    h.notify();
    t = h.render();
    assert.match(text(t), new RegExp(next));
    assert.equal(h.calls.length, 1);
    h.dispose();
  }
});
