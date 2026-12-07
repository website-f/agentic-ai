// Home to-do folding and Malay lines (staff ease recheck, Fauzan 29 Nov 2026). Synthetic lines only; no browser or data.
const fs = require('node:fs'),
  vm = require('node:vm'),
  assert = require('node:assert/strict'),
  path = require('node:path'),
  ts = require('typescript');
const load = (file, req) => {
  const src = fs.readFileSync(path.join(__dirname, '../src', file), 'utf8');
  const js = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const out = {};
  vm.runInNewContext(js, {
    exports: out,
    require: req,
    console,
    Node: { TEXT_NODE: 3 },
    MutationObserver: class {},
    document: {},
    localStorage: { getItem: () => null, setItem() {} },
  });
  return out;
};
const stub = (id) =>
  id === 'react'
    ? {
        useState: (x) => [x, () => {}],
        useEffect: () => {},
        createContext: () => ({}),
        useContext: () => ({}),
        useMemo: (f) => f(),
        useCallback: (f) => f,
      }
    : {};

// 1. Three or more lines of one kind fold into one, where the first stood; fewer stay as they are; nothing is cut.
const { groupHome, homeKind, groupTitle } = load('views/Home.tsx', stub);
const line = (tag, title, tone = 'warn') => ({ tag, title, detail: '', tone, go: { view: 'home' } });
const items = [
  line('Alert ×22', 'Guard absent: A', 'crit'),
  line('Licence', 'KDN licence expires in 58 days'),
  line('Alert ×3', 'Late clock-in: B'),
  line('Rostered', 'C is rostered but not allowed to work'),
  line('Alert ×1', 'Late clock-in: D'),
  line('Rostered', 'E is rostered but not allowed to work'),
  ...Array.from({ length: 50 }, (_, i) => line('Guard papers', `Guard ${i}`)),
];
assert.equal(homeKind(items[0]), 'Alert');
const rows = groupHome(items);
assert.deepEqual(JSON.parse(JSON.stringify(rows.map((r) => (r.kind === 'one' ? r.item.title : `${r.key}×${r.items.length}`)))), [
  'Alert×3',
  'KDN licence expires in 58 days',
  'C is rostered but not allowed to work',
  'E is rostered but not allowed to work',
  'Guard papers×50',
]);
assert.equal(rows[0].tone, 'crit', 'a folded line takes its most urgent tone');
assert.equal(
  rows.reduce((n, r) => n + (r.kind === 'one' ? 1 : r.items.length), 0),
  items.length,
  'every line can still be reached',
);
assert.equal(groupTitle('Rostered', 10), 'Guards rostered who cannot work (10)');
assert.equal(groupTitle('Something new', 4), 'Something new (4)');

// 2. The lines Prima writes on Home come out in Malay.
const { tr } = load('i18n.ts', stub);
assert.equal(tr('To do now', 'ms'), 'Perlu dibuat sekarang');
assert.equal(tr('Guards rostered who cannot work (10)', 'ms'), 'Pengawal dalam jadual yang tidak boleh bertugas (10)');
assert.equal(tr('Bishnu Karki is rostered but not allowed to work', 'ms'), 'Bishnu Karki dijadualkan tetapi tidak dibenarkan bertugas');
assert.equal(tr('repeats every 5 min until acted on', 'ms'), 'berulang setiap 5 minit sehingga tindakan diambil');
assert.equal(tr('Guard absent: Tan Wei Ming', 'ms'), 'Pengawal tidak hadir: Tan Wei Ming');
assert.equal(tr('3 companies not yet accepted by KDN', 'ms'), '3 syarikat belum diterima KDN');
assert.equal(tr('Unknown words stay (2)', 'ms'), 'Unknown words stay (2)');
assert.equal(tr('Guard absent: Tan Wei Ming', 'en'), 'Guard absent: Tan Wei Ming');
// 3. Batch 2 lines (29 Nov 2026).
// Office: tr() shows ISO months as month names first (tidy), then translates the line.
assert.equal(tr('2026-12 mileage rates carried forward from 2026-11', 'ms'), 'Kadar perbatuan Dis 2026 dibawa dari Nov 2026');
assert.equal(tr('Acknowledge all 4', 'ms'), 'Akui kesemua 4');
assert.equal(tr('Find a replacement for 2 shifts', 'ms'), 'Cari pengganti untuk 2 syif');
assert.equal(tr('Confirm 1 swap', 'ms'), 'Sahkan 1 pertukaran');
assert.equal(tr('12 guard papers run out in the next 14 days', 'ms'), '12 dokumen pengawal tamat dalam 14 hari akan datang');
assert.equal(tr('Weekly renewals', 'ms'), 'Pembaharuan minggu ini');
assert.equal(tr('Use the JA date for these 3', 'en'), 'Use the JA date for these 3');

// 4. Prima suggests the JA date only where its own date has passed and JA has a later one.
const { jaDateSuggestions } = load('views/Fwm.tsx', (id) => (id === 'react' ? stub(id) : new Proxy({}, { get: () => () => null })));
const sug = jaDateSuggestions(
  [
    { person: { id: 'p1' }, prima: '2026-11-01', ja: '2027-11-01' },
    { person: { id: 'p2' }, prima: '2027-01-01', ja: '2027-11-01' },
    { person: { id: 'p3' }, prima: '2026-11-01', ja: '2026-10-01' },
    { person: { id: null }, prima: '2026-11-01', ja: '2027-11-01' },
  ],
  '2026-11-30',
);
assert.deepEqual(JSON.parse(JSON.stringify(sug.map((r) => r.person.id))), ['p1']);
console.log('home-group: all checks passed');
