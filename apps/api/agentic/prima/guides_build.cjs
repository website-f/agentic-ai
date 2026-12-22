// P212f: Prima's own guide cards (which screen, what to fill in, who approves, what if it is refused) and workflows
// (who does each step), in one small file the office AIs answer from (agents/prima_guides.py). From
// packages/core/src/guide-registry.ts and workflow-catalogue.ts. Run again after an upstream sync:
//
//   cd apps/prima && node ../api/agentic/prima/guides_build.cjs . > ../api/agentic/prima/guides.json
'use strict';
const path = require('node:path');
const Module = require('node:module');

const root = path.resolve(process.argv[2] || '.');
const esbuild = require(require.resolve('esbuild', { paths: [root, path.join(root, 'apps/web')] }));
const out = esbuild.buildSync({
  stdin: {
    contents: `import './packages/core/src/guide-registry';
export { allGuideCards } from './packages/core/src/guide-cards';
export { WORKFLOW_CATALOGUE, WORKFLOW_AREAS } from './packages/core/src/workflow-catalogue';`,
    resolveDir: root,
    loader: 'ts',
  },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  write: false,
  logLevel: 'error',
});
const m = new Module('guides');
m.paths = Module._nodeModulePaths(root);
m._compile(out.outputFiles[0].text, path.join(root, 'guides.cjs'));

const cards = m.exports.allGuideCards().map((c) => ({
  id: c.id,
  status: c.status,
  title: [c.title.en, c.title.bm],
  purpose: [c.purpose.en, c.purpose.bm],
  who: c.who.en,
  screen: c.screen.name,
  press: c.screen.action.en,
  fields: c.fields.map((f) => (f.required ? `${f.label}*` : f.label)),
  needs: c.sources.map((s) => s.what.en),
  save: c.steps.save.en,
  review: c.steps.review.en,
  returned: c.steps.returned.en,
}));
const areas = Object.fromEntries(m.exports.WORKFLOW_AREAS);
const workflows = m.exports.WORKFLOW_CATALOGUE.map((w) => ({
  id: w.code,
  status: w.status,
  area: areas[w.area] || w.area,
  name: w.name,
  by: w.by,
  trigger: w.trigger,
  steps: w.steps,
  proof: w.proof,
  note: w.note,
}));
process.stdout.write(`${JSON.stringify({ cards, workflows }, null, 0)}\n`);
