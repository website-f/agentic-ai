#!/usr/bin/env node
// Every browser journey, one after the other, on a fixed date (retest of 6 Dec 2026, step 7; run nightly by
// .github/workflows/nightly-journeys.yml). Made-up data only, no backend, no outside calls.
//   CI_SYNTHETIC_BROWSER=true PLAYWRIGHT_MODULE=<...>/playwright/index.mjs node scripts/run-all-journeys.cjs [name ...]
// Needs apps/web/dist-demo (npm run build:demo -w @prima/web) and apps/cms/dist (npm run build -w @prima/cms).
// JOURNEY_DATE (default below) fixes "today" in Node and in every page; JOURNEYS_OUT holds each journey's screenshots and
// log. The test version is served on 127.0.0.1:4179, and a copy with the IT pilot limit off on 127.0.0.1:5180 for
// journeys that use people outside the pilot (the built file is never changed).
const { spawn } = require('node:child_process');
const { readFileSync, mkdirSync, writeFileSync } = require('node:fs');
const { createServer } = require('node:http');
const os = require('node:os');
const path = require('node:path');

if (process.env.CI_SYNTHETIC_BROWSER !== 'true' || !process.env.PLAYWRIGHT_MODULE)
  throw Error('Synthetic browser opt-in and PLAYWRIGHT_MODULE required');
const root = path.resolve(__dirname, '..');
const DATE = process.env.JOURNEY_DATE || '2026-12-09T10:00:00+08:00';
const OUT = path.resolve(process.env.JOURNEYS_OUT || path.join(os.tmpdir(), 'prima-journeys'));
const PLAIN = 'http://127.0.0.1:4179';
const PILOT_OFF = 'http://127.0.0.1:5180';
const cms = path.join(root, 'apps/cms');

/**
 * name: [script, how it is called, which test version]
 * dir = the screenshot folder as the first argument; widths = once per width after the folder; cms = the CMS app folder
 * then the screenshot folder; none = no argument (the journey keeps its own output).
 */
const JOURNEYS = {
  // In the pull request checks too (ci.yml synthetic-browser and integrated_department_browser).
  'arisha-review': ['arisha-review-smoke.mjs', 'none', PLAIN],
  'it-import': ['it-import-smoke.mjs', 'none', PLAIN],
  'it-extraction': ['it-extraction-browser-smoke.mjs', 'none', PLAIN],
  'it-import-review': ['it-import-review-browser-smoke.mjs', 'none', PLAIN],
  connections: ['connections-browser-smoke.mjs', 'none', PLAIN],
  m365: ['m365-connections-browser-smoke.mjs', 'none', PLAIN],
  'website-policy': ['website-policy-browser-smoke.mjs', 'none', PLAIN],
  'job-emails': ['job-emails-browser.mjs', 'none', PLAIN],
  drawer: ['drawer-browser-smoke.mjs', 'none', PLAIN],
  'it-manual': ['it-manual-browser-smoke.mjs', 'none', PLAIN],
  'it-corrections': ['it-corrections-browser-smoke.mjs', 'none', PLAIN],
  'rental-correction': ['rental-correction-browser-smoke.mjs', 'none', PLAIN],
  procurement: ['procurement-browser-smoke.mjs', 'none', PLAIN],
  metrics: ['metrics-browser-smoke.mjs', 'none', PLAIN],
  cleanup: ['cleanup-browser-smoke.mjs', 'none', PLAIN],
  'hr-it': ['hr-it-browser-smoke.mjs', 'none', PLAIN],
  'it-onboarding': ['it-onboarding-browser-smoke.mjs', 'none', PLAIN],
  'hr-login-handover': ['hr-login-handover-browser-uat.cjs', 'dir', PLAIN],
  'hr-leave': ['hr-leave-browser-uat.cjs', 'dir', PLAIN],
  'hr-languages-appeal': ['hr-languages-appeal-browser-uat.cjs', 'dir', PLAIN],
  'key-in': ['key-in-documents-browser-uat.cjs', 'dir', PLAIN],
  archive: ['archive-browser-uat.cjs', 'dir', PLAIN],
  'data-cleanup': ['data-cleanup-browser-uat.cjs', 'dir', PLAIN],
  assistant: ['assistant-browser-uat.cjs', 'dir', PLAIN],
  'staff-history': ['staff-history-browser-uat.cjs', 'dir', PLAIN],
  rba: ['rba-browser-uat.cjs', 'dir', PLAIN],
  'finance-plan3': ['finance-plan3-browser-smoke.mjs', 'none', PLAIN],
  'central-admin': ['central-admin-browser-uat.mjs', 'none', PLAIN],
  'fw-recruitment-cost': ['fw-recruitment-cost-browser-smoke.mjs', 'none', PLAIN],
  'time-slip': ['time-slip-browser-smoke.mjs', 'none', PLAIN],
  'job-posts': ['hr-job-posts-browser-uat.cjs', 'dir', PILOT_OFF],
  'special-ops': ['special-ops-browser-uat.cjs', 'widths', PILOT_OFF],
  'cms-masterplan': ['cms-masterplan-browser-uat.cjs', 'widths', PILOT_OFF],
  'cms-roster': ['cms-roster-handover-uat.cjs', 'widths', PILOT_OFF],
  'cms-close': ['cms-close-dialog-uat.cjs', 'cms', PLAIN],
  'cms-restart': ['cms-restart-uat.cjs', 'cms', PLAIN],
  'mail-powerbi': ['connections-mail-powerbi-browser.mjs', 'none', PLAIN],
  // Nightly only.
  'accounts-access': ['accounts-access-browser-uat.cjs', 'dir', PLAIN],
  'archive-desk': ['archive-desk-browser-uat.cjs', 'dir', PLAIN],
  'auto-reports': ['auto-reports-browser-uat.cjs', 'dir', PILOT_OFF],
  'director-office': ['director-office-browser-uat.cjs', 'dir', PLAIN],
  'finance-gaps': ['finance-gaps-browser.mjs', 'none', PLAIN],
  'keep-and-board-pay': ['keep-and-board-pay-browser-uat.cjs', 'dir', PLAIN],
  'kkm-tender': ['kkm-tender-browser-uat.cjs', 'dir', PLAIN],
  'primahome-gate': ['primahome-gate-browser.cjs', 'none', PLAIN],
  'procurement-decisions': ['procurement-decisions-browser-uat.cjs', 'dir', PLAIN],
  'procurement-gaps': ['procurement-gaps-browser-uat.cjs', 'dir', PLAIN],
  'profit-controls': ['profit-controls-browser-uat.cjs', 'dir', PILOT_OFF],
  'screen-remove': ['screen-remove-browser-uat.cjs', 'dir', PLAIN],
  'screen-tools': ['screen-tools-browser-uat.cjs', 'dir', PLAIN],
  'shared-logins': ['shared-logins-browser-uat.cjs', 'dir', PLAIN],
  'shared-logins-groupwide': ['shared-logins-groupwide-browser-uat.cjs', 'dir', PLAIN],
  'shared-logins-leaver': ['shared-logins-leaver-browser-uat.cjs', 'dir', PLAIN],
  'site-pnl': ['site-pnl-browser-uat.cjs', 'dir', PILOT_OFF],
  'store-forms': ['store-forms-browser-uat.cjs', 'dir', PLAIN],
  'tender-brief': ['tender-brief-browser-uat.cjs', 'dir', PLAIN],
  'tender-flow': ['tender-flow-browser-uat.cjs', 'dir', PLAIN],
  'cms-phone-fallback': ['cms-phone-fallback-uat.cjs', 'cms', PLAIN],
};

function serve(port, html) {
  const server = createServer((req, res) => {
    if (req.method !== 'GET') return res.writeHead(405).end();
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(html);
  });
  return new Promise((ok, bad) => server.once('error', bad).listen(port, '127.0.0.1', () => ok(server)));
}

function run(name, [script, how, base]) {
  const dir = path.join(OUT, name);
  mkdirSync(dir, { recursive: true });
  const env = {
    ...process.env,
    JOURNEY_DATE: DATE,
    NODE_PATH: path.dirname(path.dirname(process.env.PLAYWRIGHT_MODULE)),
    NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --require ${path.join(__dirname, 'journey-clock.cjs')}`.trim(),
    BASE_URL: base,
    UAT_URL: base,
    UAT_SHOTS_DIR: dir,
    UAT_SCREENSHOTS: dir,
    TIME_SLIP_UAT_DIR: dir,
    M365_UAT_DIR: dir,
  };
  const calls =
    how === 'dir'
      ? [[dir]]
      : how === 'widths'
        ? [
            [dir, '1280'],
            [dir, '390'],
          ]
        : how === 'cms'
          ? [[cms, dir]]
          : [[]];
  const log = [];
  return calls.reduce(
    (prev, args) =>
      prev.then(
        (ok) =>
          new Promise((done) => {
            if (!ok) return done(false);
            // Run from the output folder so any file a journey writes beside itself lands there, never in the repo.
            const p = spawn(process.execPath, [path.join(__dirname, script), ...args], { cwd: dir, env });
            p.stdout.on('data', (d) => log.push(d));
            p.stderr.on('data', (d) => log.push(d));
            p.once('exit', (code) => {
              writeFileSync(path.join(dir, 'run.txt'), Buffer.concat(log));
              done(code === 0);
            });
          }),
      ),
    Promise.resolve(true),
  );
}

(async () => {
  const pick = process.argv.slice(2);
  for (const n of pick) if (!JOURNEYS[n]) throw Error(`Unknown journey ${n}`);
  const html = readFileSync(path.join(root, 'apps/web/dist-demo/index.html'), 'utf8');
  const off = html.replace(/on:!0,((?:shortcuts:!\d,)?area:"it")/, 'on:!1,$1');
  if (off === html) throw Error('IT pilot flag not found in the test version');
  const servers = [await serve(4179, html), await serve(5180, off)];
  const results = [];
  try {
    for (const name of pick.length ? pick : Object.keys(JOURNEYS)) {
      const t = Date.now();
      const ok = await run(name, JOURNEYS[name]);
      results.push({ name, ok, seconds: Math.round((Date.now() - t) / 1000) });
      console.log(`${ok ? 'PASS' : 'FAIL'} ${name} (${results.at(-1).seconds} s)`);
    }
  } finally {
    for (const s of servers) await new Promise((ok) => s.close(ok));
  }
  writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify({ date: DATE, results }, null, 2));
  const failed = results.filter((r) => !r.ok);
  console.log(
    `${results.length - failed.length} of ${results.length} journeys pass on ${DATE}.${failed.length ? ` Failed: ${failed.map((r) => r.name).join(', ')}` : ''}`,
  );
  if (failed.length) process.exitCode = 1;
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
