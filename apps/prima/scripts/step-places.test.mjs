// P177b: where each workflow step is done (apps/web/src/sop/step-places.ts). Every workflow of the catalogue (core
// workflow-catalogue.ts) has one place per step; every place is a menu screen; a tab only where that screen opens it from
// a link (useRouteTab with that tab). Run: node --test scripts/step-places.test.mjs (from apps/prima). Source files only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.resolve(here, '../apps/web/src');
const core = path.resolve(here, '../packages/core/src');
const read = (f) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
const load = (file) => {
  const out = ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(out, { exports: mod.exports, module: mod, require: () => ({}) });
  return mod.exports;
};
const { STEP_PLACES } = load(path.join(web, 'sop/step-places.ts'));
const { WORKFLOW_CATALOGUE } = load(path.join(core, 'workflow-catalogue.ts'));

const app = read(path.join(web, 'App.tsx'));
const navBlock = app.slice(app.indexOf('const NAV:'), app.indexOf('\n];', app.indexOf('const NAV:')));
const menu = new Set([...navBlock.matchAll(/view:\s*'([^']+)',\s*label:/g)].map((m) => m[1]));

// The file each menu screen is drawn from: the case in App.tsx renders a component loaded with lazyView from a view file.
const fileOfComponent = new Map([...app.matchAll(/const (\w+) = lazyView\(\(\) => import\('\.\/views\/([\w/]+)'\)/g)].map((m) => [m[1], m[2]]));
// Screens App.tsx imports directly: import { A, B as C } from './views/X'.
for (const m of app.matchAll(/^import \{([^}]+)\} from '\.\/views\/([\w/]+)';/gm))
  for (const part of m[1].split(','))
    {
      const name = part.trim().split(/\s+as\s+/).pop();
      if (name && !name.startsWith('type ')) fileOfComponent.set(name, m[2]);
    }
const caseBlock = (view) => {
  const at = app.indexOf(`case '${view}':`);
  if (at < 0) return '';
  const next = app.indexOf('case ', at + 6);
  return app.slice(at, next < 0 ? at + 600 : next);
};
/** Every source file reachable (one import level deep) from a screen's view file: tabs often live in a sub-panel file. */
function screenSources(view) {
  const files = new Set();
  for (const [comp, file] of fileOfComponent) if (new RegExp(`<${comp}[\\s/>]`).test(caseBlock(view))) files.add(file);
  const seen = new Set();
  const out = [];
  for (const f of files) {
    const p = path.join(web, 'views', `${f}.tsx`);
    if (!fs.existsSync(p) || seen.has(p)) continue;
    seen.add(p);
    const src = read(p);
    out.push(src);
    for (const m of src.matchAll(/from '\.\/([\w/]+)'/g)) {
      const q = path.join(web, 'views', `${m[1]}.tsx`);
      if (fs.existsSync(q) && !seen.has(q)) {
        seen.add(q);
        out.push(read(q));
      }
    }
  }
  return out.join('\n');
}


test('every workflow has one place per step', () => {
  assert.ok(WORKFLOW_CATALOGUE.length > 100, `workflows: ${WORKFLOW_CATALOGUE.length}`);
  for (const w of WORKFLOW_CATALOGUE) {
    const p = STEP_PLACES[w.code];
    assert.ok(Array.isArray(p), `${w.code} has step places`);
    assert.equal(p.length, w.steps.length, `${w.code}: ${p.length} places for ${w.steps.length} steps`);
  }
  const extra = Object.keys(STEP_PLACES).filter((c) => !WORKFLOW_CATALOGUE.some((w) => w.code === c));
  assert.deepEqual(extra, [], 'no places for a workflow that is not in the catalogue');
});

test('every place is a menu screen, and a tab only where that screen opens it from a link', () => {
  for (const [code, list] of Object.entries(STEP_PLACES))
    list.forEach((p, i) => {
      if (p === 'auto' || p === 'outside') return;
      assert.ok(p.view || p.gap, `${code} step ${i + 1}: a screen, or what is missing`);
      if (!p.view) return;
      assert.ok(menu.has(p.view), `${code} step ${i + 1}: ${p.view} is a menu screen`);
      if (!p.tab) return;
      const src = screenSources(p.view);
      assert.ok(/useRouteTab</.test(src), `${code} step ${i + 1}: ${p.view} reads its tab from the link (useRouteTab)`);
      assert.ok(src.includes(`'${p.tab}'`) || src.includes(`"${p.tab}"`), `${code} step ${i + 1}: ${p.view} has a tab '${p.tab}'`);
    });
});
