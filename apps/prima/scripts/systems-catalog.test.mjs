// P177n: the proposed Systems design (/prima-new). Every menu screen sits in exactly one business system, each system is
// described in English and Malay, a person sees only the systems their own menu reaches, and the Systems addresses
// (#sys, #sys/hr, #sys/hr:today) never take a Prima screen's address. Offline: reads and compiles source files only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const load = async (path) => {
  const out = ts.transpileModule(read(path), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(out).toString('base64')}`);
};

const app = read('../apps/web/src/App.tsx');
const navBlock = app.slice(app.indexOf('const NAV:'), app.indexOf('\n];', app.indexOf('const NAV:')));
const menu = [...navBlock.matchAll(/view:\s*'([^']+)',\s*label:\s*'([^']+)'/g)].map((m) => m[1]);
const { SYSTEMS, systemOf, systemsFor, placeOfHash, hashOfPlace, say } = await load('../apps/web/src/systems/catalog.ts');

test('every menu screen sits in exactly one system, and no system names a screen outside the menu', () => {
  assert.ok(menu.length > 60, 'menu parsed');
  const placed = SYSTEMS.flatMap((s) => s.groups.flatMap((g) => g.views));
  for (const v of menu) assert.equal(placed.filter((x) => x === v).length, 1, `${v} placed once`);
  for (const v of placed) assert.ok(menu.includes(v), `${v} is a menu screen`);
  assert.equal(new Set(placed).size, placed.length, 'no screen twice');
  for (const v of menu) assert.ok(systemOf(v), `${v} has a system`);
});

test('the business systems the owner named are all there', () => {
  const ids = SYSTEMS.map((s) => s.id);
  for (const id of ['my', 'hr', 'pay', 'stock', 'buy', 'it', 'ops', 'finance', 'sales', 'gov', 'board', 'docs']) assert.ok(ids.includes(id), id);
  assert.equal(new Set(ids).size, ids.length, 'ids unique');
  // HR holds what HR's workflows need (staff, attendance and the clock, posts, the org chart).
  for (const v of ['hr', 'attendance', 'staffclock', 'posts', 'orgchart', 'people']) assert.equal(systemOf(v).id, 'hr', `${v} in HR`);
  for (const v of ['mine', 'clock', 'home', 'claims']) assert.equal(systemOf(v).id, 'my', `${v} in My work`);
  for (const v of ['purchasing', 'equiprequests']) assert.equal(systemOf(v).id, 'buy', `${v} in Procurement`);
  for (const v of ['items', 'sitestock', 'assets']) assert.equal(systemOf(v).id, 'stock', `${v} in Inventory`);
});

test('each system has a short line, plain steps and Malay words', () => {
  for (const s of SYSTEMS) {
    for (const w of [s.title, s.blurb, s.about, ...s.todo, ...s.groups.map((g) => g.title), ...(s.extras ?? []).flatMap((e) => [e.title, e.blurb])]) {
      assert.ok(w.en && w.ms, `${s.id}: both languages`);
    }
    assert.ok(s.blurb.en.length <= 70 && s.blurb.ms.length <= 80, `${s.id} line is short`);
    assert.ok(s.todo.length >= 2, `${s.id} says what to do`);
    assert.ok(s.groups.length >= 1 && s.groups.every((g) => g.views.length), `${s.id} has screens`);
    for (const e of s.extras ?? []) for (const v of e.needs) assert.equal(systemOf(v).id, s.id, `${s.id}:${e.id} needs its own screens`);
  }
  assert.equal(say(SYSTEMS[1].title, 'en'), 'HR');
  assert.equal(say(SYSTEMS[0].title, 'mix'), 'Kerja saya');
});

test('a person sees only the systems their menu reaches, with only their screens', () => {
  const guard = [{ view: 'mine' }, { view: 'clock' }, { view: 'sop' }];
  const g = systemsFor(guard);
  assert.deepEqual(g.map((s) => s.def.id), ['my', 'docs']);
  assert.deepEqual(g[0].items.map((i) => i.view), ['clock', 'mine']);
  assert.equal(g[0].extras.length, 0);
  const hr = systemsFor([{ view: 'attendance' }, { view: 'staffclock' }, { view: 'hr' }]);
  assert.deepEqual(hr.map((s) => s.def.id), ['hr']);
  assert.deepEqual(hr[0].extras.map((e) => e.id), ['today', 'import']);
  // Only Attendance: the import, not the staff clock board.
  assert.deepEqual(systemsFor([{ view: 'attendance' }])[0].extras.map((e) => e.id), ['import']);
  // A screen added to the menu later and not placed yet is never lost: it shows under More.
  assert.deepEqual(systemsFor([{ view: 'brand-new-screen' }]).map((s) => s.def.id), ['more']);
});

test('Systems addresses round-trip and never take a screen address', () => {
  for (const p of [{ kind: 'home' }, { kind: 'system', id: 'hr' }, { kind: 'system', id: 'hr', page: 'today' }, { kind: 'system', id: 'hr', page: 'import' }])
    assert.deepEqual(placeOfHash(hashOfPlace(p)), p);
  assert.deepEqual(placeOfHash(''), { kind: 'home' });
  for (const v of menu) assert.deepEqual(placeOfHash(`#${v}`), { kind: 'screen' }, v);
  assert.deepEqual(placeOfHash('#hr/leave'), { kind: 'screen' });
  assert.deepEqual(placeOfHash('#sys/nothing'), { kind: 'home' });
});

test('the boot switch is small: App.tsx only hands its pieces to the Systems shell', () => {
  assert.ok(app.includes("from './systems/boot'"), 'App.tsx reads the switch');
  const boot = read('../apps/web/src/systems/boot.ts');
  assert.match(boot, /ui'\) === 'new'/, '?ui=new turns it on');
});
