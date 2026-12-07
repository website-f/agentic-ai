// Synthetic browser UAT of the KKM guide on the tender screen (Fauzan, 2 Dec 2026: "Kkm ruling"; card "All four") on
// the demo build (no backend, no real data). Run: npm run demo:build, then node scripts/kkm-tender-browser-uat.cjs <dir>
//
// The admin team opens the seeded health-department tender: the KKM part shows, TCC missing fails at opening, Add KKM
// checklist (once), Update answers (Cancel, then Save) with TCC, head office, equipment and its own price, the score
// chips and the HIJ; a tender of another buyer has no KKM part; the Director Office sees the KKM part without the
// buttons. Laptop and phone, no sideways scrolling, no page errors.
const { createServer } = require('node:http');
const { readFileSync, mkdirSync } = require('node:fs');
const { resolve } = require('node:path');
const { chromium } = require('playwright');
const S = require('./browser-shots.cjs').shotDir('kkm-tender');
mkdirSync(S, { recursive: true });
const html = readFileSync(resolve(__dirname, '../apps/web/dist-demo/index.html'));
let failed = 0;
const step = (name, ok) => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
};
const TITLE = 'Security services for district health clinics';

(async () => {
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const b = await chromium.launch();
  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 390, height: 844 },
  ]) {
    const w = viewport.width;
    const ctx = await b.newContext({ viewport, serviceWorkers: 'block' });
    await ctx.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()));
    const p = await ctx.newPage();
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('dialog', (d) => d.accept());
    await p.goto(origin);
    await p.evaluate(() => localStorage.removeItem('prima-demo-log-v1'));
    const as = async (id) => {
      await p.evaluate((u) => {
        localStorage.setItem('prima-demo-user', u);
        localStorage.setItem('prima.lang', 'en');
      }, id);
      await p.reload();
      await p.locator('main, .page, h1').first().waitFor({ timeout: 30000 });
      const ok = p.getByRole('button', { name: 'I agree and will keep it confidential' });
      if (
        await ok.waitFor({ state: 'visible', timeout: 2500 }).then(
          () => true,
          () => false,
        )
      )
        await ok.click();
      await p.waitForTimeout(800);
    };
    const nav = async (name) => {
      if (
        (
          await p
            .locator('h1')
            .first()
            .innerText()
            .catch(() => '')
        ).trim() === name
      )
        return;
      const visible = async () => {
        for (const x of await p.getByRole('button', { name, exact: true }).all()) if (await x.isVisible()) return x;
        return null;
      };
      let btn = await visible();
      if (!btn) {
        const more = p.getByRole('button', { name: 'More', exact: true });
        if (await more.count()) {
          await more.last().click();
          await p.waitForTimeout(600);
        }
        btn = await visible();
      }
      if (!btn)
        for (const h of await p.locator('[data-nav-section]').all()) {
          if (!(await h.isVisible()) || (await h.getAttribute('aria-expanded')) === 'true') continue;
          await h.click();
          await p.waitForTimeout(200);
          btn = await visible();
          if (btn) break;
        }
      if (!btn) {
        await p.screenshot({ path: `${S}/nav-missing-${name.replace(/\W+/g, '-')}.png` });
        throw new Error('No visible button ' + name);
      }
      await btn.click({ timeout: 3000 }).catch(() => btn.evaluate((e) => e.click()));
      await p.waitForTimeout(1500);
    };
    const shot = (n) => p.screenshot({ path: `${S}/${w}-${n}.png`, fullPage: false });
    const noSideScroll = async (label) =>
      step(`${w}: ${label}: no sideways scrolling`, await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    const drawer = () => p.locator('.drawer, [role="dialog"]').last();
    const kkm = () => drawer().locator('[data-anchor="tender-kkm"]');
    const openTender = async (title) => {
      await p.locator('tr.clickable', { hasText: title }).first().click();
      await drawer().locator('[data-anchor="tender-next"]').waitFor({ timeout: 10000 });
      await p.waitForTimeout(500);
    };

    // ---- The admin team on the health-department tender ----
    await as('u-ae-sasa');
    await nav('Tenders & quotes');
    await openTender(TITLE);
    step(`${w}: the KKM part shows on a health-department tender`, await kkm().isVisible());
    await kkm().scrollIntoViewIfNeeded();
    step(`${w}: TCC not shown fails at opening`, /TCC not shown: fails at opening/.test(await kkm().innerText()));
    step(`${w}: the HIJ is RM4,212.44 a guard a month`, /RM4,212\.44/.test(await kkm().locator('[data-kkm-hij]').innerText()));
    step(`${w}: the HIJ net wage is RM3,913.79`, /RM3,913\.79/.test(await kkm().locator('[data-kkm-hij]').innerText()));
    step(`${w}: marks lost are listed with how to get them`, (await kkm().locator('[data-kkm-lost] tbody tr').count()) > 5);
    await shot('01-kkm');
    const add = kkm().locator('[data-kkm-add]');
    step(`${w}: Add KKM checklist is offered`, await add.isVisible());
    await add.click();
    await p.waitForTimeout(1200);
    step(`${w}: KKM checklist added`, /KKM checklist added/.test(await p.innerText('body')));
    step(`${w}: Add KKM checklist is gone once added`, !(await kkm().locator('[data-kkm-add]').count()));
    step(`${w}: the checklist now has the TCC item`, /Sijil Pematuhan Cukai \(TCC\)/.test(await drawer().innerText()));
    await kkm().locator('[data-kkm-edit]').click();
    step(`${w}: the answers form opens`, await kkm().locator('[data-kkm-form]').isVisible());
    await kkm().locator('[data-kkm-yes="tcc"]').check();
    await kkm().getByRole('button', { name: 'Close' }).click();
    step(
      `${w}: Cancel keeps TCC as not shown`,
      /TCC not shown/.test(await kkm().innerText()) && !(await kkm().locator('[data-kkm-form]').count()),
    );
    await kkm().locator('[data-kkm-edit]').click();
    const f = kkm().locator('[data-kkm-form]');
    for (const k of ['tcc', 'specOk', 'insurance', 'kwsp', 'perkeso', 'computer', 'phoneFax', 'kdn', 'csg', 'pikm', 'credit'])
      await f.locator(`[data-kkm-yes="${k}"]`).check();
    await f.locator('[data-kkm="hq"]').selectOption('same');
    await f.locator('[data-kkm="uniformSets"]').selectOption('2');
    for (const k of ['gts', 'cone', 'walkie', 'raincoat']) await f.locator(`[data-kkm-eq="${k}"]`).check();
    await f.locator('[data-kkm="vehicles"]').fill('2');
    await f.locator('[data-kkm="staff"]').fill('6');
    await f.locator('[data-kkm="vettingMonths"]').fill('3');
    await f.locator('[data-kkm="liquidityRatio"]').fill('1.2');
    await f.locator('[data-kkm="currentRatio"]').fill('1.1');
    await f.locator('[data-kkm="experience5y"]').fill('5');
    await f.locator('[data-kkm="ourMonthly"]').fill('4300');
    await f.locator('[data-kkm="variancePct"]').fill('5');
    await shot('02-answers');
    await f.locator('[data-kkm-save]').click();
    await p.waitForTimeout(1500);
    step(`${w}: answers saved`, /KKM answers saved/.test(await p.innerText('body')));
    const txt = await kkm().innerText();
    step(`${w}: TCC no longer fails`, !/TCC not shown/.test(txt));
    step(
      `${w}: technical passes 70% with the answers`,
      /Technical \d+\/100/.test(txt) &&
        /Technical \(Jadual 4\): (\d+)/.test(txt) &&
        Number(txt.match(/Technical \(Jadual 4\): (\d+)/)[1]) >= 70,
    );
    step(
      `${w}: the own price sits within the 5% variance`,
      /within the 5% variance/.test(await kkm().locator('[data-kkm-price]').innerText()),
    );
    step(`${w}: the saved-by line shows`, /Answers saved by/.test(txt));
    await kkm().scrollIntoViewIfNeeded();
    await kkm().screenshot({ path: `${S}/${w}-03-kkm-part.png` });
    await noSideScroll('KKM part');

    // ---- Another buyer: no KKM part ----
    await p.keyboard.press('Escape');
    await p.waitForTimeout(500);
    await nav('Home');
    await nav('Tenders & quotes');
    await openTender('Guarding for public secondary schools');
    step(`${w}: a school tender has no KKM part`, !(await kkm().count()));

    // ---- The Director Office sees it without the buttons ----
    await as('u-pwvsb-doa');
    await nav('Tenders & quotes');
    const pick = p
      .locator('select')
      .filter({ has: p.locator('option', { hasText: /Sasa/ }) })
      .first();
    if (await pick.count()) {
      const v = await pick.locator('option', { hasText: /Sasa/ }).first().getAttribute('value');
      await pick.selectOption(v);
      await p.waitForTimeout(1200);
    }
    if (await p.locator('tr.clickable', { hasText: TITLE }).count()) {
      await openTender(TITLE);
      step(`${w}: the Director Office sees the KKM part`, await kkm().isVisible());
      step(`${w}: the Director Office has no Update answers button`, !(await kkm().locator('[data-kkm-edit]').count()));
    } else step(`${w}: the Director Office can open the company's tenders`, false);
    await noSideScroll('Director Office');
    await ctx.close();
    console.log(`${w}: page errors: ${errors.length ? errors.join(' | ') : 'none'}`);
    step(`${w}: no page errors`, errors.length === 0);
  }
  await b.close();
  server.close();
  console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
