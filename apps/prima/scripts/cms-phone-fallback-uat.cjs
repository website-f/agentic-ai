#!/usr/bin/env node
// Browser check of the CMS phone fallback (Fauzan, 2 Dec 2026: "Use phone in cms"). Synthetic sample directory, in
// memory, local only, port 8098. Run nightly by scripts/run-all-journeys.cjs (the fallback is switched on for this server).
// Run: npm run build -w @prima/cms; node scripts/cms-phone-fallback-uat.cjs apps/cms <out-dir>
const path = require('node:path');
const D = path.resolve(process.argv[2], 'dist/src');
const OUT = process.argv[3];
const { Hub } = require(D + '/hub.js');
const { demoDirectory } = require(D + '/demo.js');
const { startHttp } = require(D + '/server.js');
const { GateLists } = require(D + '/adaptors/anpr.js');
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
(async () => {
  const dir = demoDirectory();
  const hub = new Hub(dir);
  const key = 'uat-operator-key-0123456789abcdef';
  const cfg = {
    phoneFallback: true,
    operators: new Map([[key, 'UAT operator']]),
    gateway: { key: 'g'.repeat(24), secret: 's'.repeat(24) },
    prima: { key: 'p'.repeat(24), secret: 'q'.repeat(24) },
  };
  const state = { hub, lists: new GateLists(), routes: new Map() };
  let srv = startHttp(cfg, state, 8098);
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1280, height: 900 } });
  await p.goto('http://127.0.0.1:8098/');
  await p.fill('#token', key);
  await p.click('#signin button');
  // The call sheet arrives and is kept on this computer.
  await p.waitForFunction(() => document.querySelectorAll('#sheetRows tr').length > 0, null, { timeout: 15000 });
  const rows = await p.locator('#sheetRows tr').count();
  assert.equal(rows, dir.sites.length);
  // Kept locked to this operator's key (review of PR #263): stored, but no site name readable in it.
  const kept = await p.evaluate(() =>
    Object.keys(localStorage)
      .filter((k) => k.startsWith('cmsPhone:') && k.endsWith(':sheet'))
      .map((k) => localStorage.getItem(k)),
  );
  assert.equal(kept.length, 1);
  assert.ok(!kept[0].includes(dir.sites[0].name));
  await p.fill('#sheetFind', dir.sites[0].name);
  assert.equal(await p.locator('#sheetRows tr').count(), 1);
  await p.fill('#sheetFind', '');
  if (OUT) await p.screenshot({ path: path.join(OUT, 'cms-phone-1-sheet.png'), fullPage: false });
  // The server goes away: after two failed refreshes the page is in phone mode.
  await new Promise((r) => srv.close(r));
  srv.closeAllConnections?.();
  await p.waitForSelector('#phoneMode:not([hidden])', { timeout: 30000 });
  assert.match(await p.textContent('#phoneState'), /cannot reach its server since .* Target back by/);
  await p.selectOption('#callSite', dir.sites[0].id);
  await p.fill('#callWho', 'Site post');
  await p.fill('#callPhone', '+60 12-000 0000');
  await p.selectOption('#callOutcome', 'reached');
  await p.fill('#callSaid', 'Guard confirmed the gate alarm was a delivery lorry');
  await p.click('#callForm button');
  assert.match(await p.textContent('#callsWaiting'), /1 call\(s\) of yours kept/);
  if (OUT) await p.screenshot({ path: path.join(OUT, 'cms-phone-2-down.png'), fullPage: false });
  // The line is back: the call is sent and kept once in the CMS record.
  srv = startHttp(cfg, state, 8098);
  await p.waitForFunction(
    () =>
      /No calls waiting|Back online/.test(document.body.textContent || '') &&
      !Object.keys(localStorage).some(
        (k) => k.startsWith('cmsPhone:') && k.endsWith(':calls') && (JSON.parse(localStorage.getItem(k) || '{}').n || 0) > 0,
      ),
    null,
    { timeout: 30000 },
  );
  assert.equal(hub.phoneCalls.length, 1);
  assert.equal(hub.phoneCalls[0].operator, 'UAT operator');
  assert.equal(hub.phoneCalls[0].siteId, dir.sites[0].id);
  if (OUT) await p.screenshot({ path: path.join(OUT, 'cms-phone-3-back.png'), fullPage: false });
  await b.close();
  await new Promise((r) => srv.close(r));
  srv.closeAllConnections?.();
  console.log(`CMS phone fallback: sheet ${rows} sites, phone mode on outage, 1 call sent back. PASS`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
