// P212: what each Prima post does (label, unit, who it reports to, duties, what it approves), from Prima's own post
// list (packages/core/src/staff-posts.ts), so an office AI knows whose work a request is (agents/work_fit.py).
// tests/test_p212_work_fit.py fails when a post is missing here, so this is run again after an upstream sync:
//
//   cd apps/prima && node ../api/agentic/prima/post_duties_build.cjs . > ../api/agentic/prima/post_duties.json
'use strict';
const path = require('node:path');
const Module = require('node:module');

const root = path.resolve(process.argv[2] || '.');
const esbuild = require(require.resolve('esbuild', { paths: [root, path.join(root, 'apps/web')] }));
const out = esbuild.buildSync({
  entryPoints: [path.join(root, 'packages/core/src/staff-posts.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  write: false,
  logLevel: 'error',
});
const m = new Module('staff-posts');
m.paths = Module._nodeModulePaths(root);
m._compile(out.outputFiles[0].text, path.join(root, 'staff-posts.cjs'));
const posts = {};
for (const p of m.exports.POSTS)
  posts[p.key] = { label: p.label, unit: p.unit, group: p.group, reports_to: p.reportsTo, duties: p.duties, approves: p.approves };
process.stdout.write(`${JSON.stringify({ posts }, null, 1)}\n`);
