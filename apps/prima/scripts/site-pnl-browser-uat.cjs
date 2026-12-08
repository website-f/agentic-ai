// Synthetic browser UAT of the site profit and loss and the Model 4B team award (Fauzan, 27 Nov 2026: "A proper pnl
// for site. To calculate om elaunce") on the demo build (no backend, no real data). Run: build the demo (cd apps/web &&
// npx vite build --mode demo --outDir <dir>), turn the IT pilot persona limit off in index.html (on:!0,shortcuts:!1,area:"it" ->
// on:!1,shortcuts:!1,area:"it"), serve it on 127.0.0.1:4179, then node scripts/site-pnl-browser-uat.cjs <screenshot-dir>.
// The Finance Director opens Finance > Sites billed and profit and sees every OM; the Klang OM opens Operations and
// sees only their own row; the CEO sees the panel too. Phone and desktop widths.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ? require('node:path').dirname(process.env.PLAYWRIGHT_MODULE) : 'playwright');
const { openPersonaChooser } = require('./browser-persona.cjs');
const BASE = process.env.BASE_URL || 'http://127.0.0.1:4179';
const S = require('./browser-shots.cjs').shotDir('site-pnl');
let failed = 0;
const step = (name, ok) => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
};
(async () => {
  const b = await chromium.launch({ args: ['--no-proxy-server'] });
  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 390, height: 844 },
  ]) {
    const ctx = await b.newContext({ viewport });
    const p = await ctx.newPage();
    require('./phone-tabs.cjs')(p);
    await p.clock.setFixedTime(new Date('2026-11-27T10:00:00+08:00'));
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.route('**/*', (r) => (new URL(r.request().url()).origin === BASE ? r.continue() : r.abort()));
    await p.goto(BASE + '/');
    await p.evaluate(() => {
      localStorage.clear();
      localStorage.setItem('prima.lang', 'en');
    });
    await p.reload();
    const as = async (who) => {
      const shown = async () => {
        for (const x of await p.getByRole('button', { name: 'Switch person', exact: true }).all()) if (await x.isVisible()) return x;
        return null;
      };
      if (!(await p.locator('.persona').first().isVisible()) && !(await shown())) {
        await p
          .getByRole('button', { name: 'More', exact: true })
          .last()
          .click({ timeout: 2000 })
          .catch(() => {});
        await p.waitForTimeout(600);
      }
      if (await shown()) {
        await (await shown()).click();
        await p.locator('.persona').first().waitFor({ state: 'visible' });
      } else await openPersonaChooser(p, 'Switch person');
      await p.waitForSelector('.persona');
      await p.locator('.persona', { hasText: who }).first().click();
      await p.waitForTimeout(1800);
      const ok = p.getByRole('button', { name: 'I agree and will keep it confidential' });
      if (await ok.count()) {
        await ok.click();
        await p.waitForTimeout(600);
      }
    };
    const nav = async (name) => {
      const visible = async () => {
        for (const x of await p.getByRole('button', { name, exact: true }).all()) if (await x.isVisible()) return x;
        return null;
      };
      let btn = await visible();
      if (!btn) {
        await p
          .getByRole('button', { name: 'More', exact: true })
          .last()
          .click({ timeout: 2000 })
          .catch(() => {});
        await p.waitForTimeout(600);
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
      if (!btn) throw new Error('No visible button ' + name);
      await btn.scrollIntoViewIfNeeded().catch(() => {});
      await btn.click({ timeout: 3000 }).catch(() => btn.evaluate((e) => e.click()));
      await p.waitForTimeout(2500);
    };
    const w = viewport.width;
    const panelOf = () => p.locator('section.panel', { has: p.locator('h3', { hasText: /^Site profit and loss/ }) });
    // Tables over 25 rows open with 20 (long tables, 29 Nov 2026): show every row before looking for a site.
    const showAll = async (panel) => {
      for (const b of await panel.getByRole('button', { name: /^Show all \d+ rows/ }).all()) await b.click().catch(() => {});
      await p.waitForTimeout(500);
    };

    await as('Sharifah Nadia');
    await nav('Finance');
    await p.getByRole('tab', { name: 'Sites billed and profit' }).click();
    await p.waitForTimeout(3000);
    const fd = panelOf();
    await fd.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
    const fdText = (await fd.count()) ? await fd.innerText() : '';
    // On a phone a wide table shows as cards, with each column's title in data-label (29 Nov 2026).
    const awardColumn =
      /Team award \(provisional\)/i.test(fdText) || (await fd.locator('td[data-label="Team award (provisional)"]').count()) > 0;
    step(`${w}: FD sees the site profit and loss`, /Operations Managers/i.test(fdText) && awardColumn);
    const omRows = await fd.locator('table').first().locator('tbody tr').count();
    step(`${w}: FD sees several OMs (${omRows})`, omRows > 1);
    await fd.scrollIntoViewIfNeeded();
    await p.screenshot({ path: `${S}/${w}-01-fd-site-pnl.png`, fullPage: false });
    // Open the first site and read its statement and team award.
    // A private site with figures, so the team award shows.
    await showAll(fd);
    const siteRow = fd.locator('table').nth(1).locator('tbody tr', { hasText: /Sasa/ }).filter({ hasText: /%\)/ }).first();
    await siteRow.scrollIntoViewIfNeeded().catch(() => {});
    await siteRow.click().catch(() => {});
    await p.waitForTimeout(1500);
    const after = await fd.innerText();
    step(
      `${w}: a site shows its statement and the team award`,
      /Net site profit|Gross profit/i.test(after) && /Team award \(Model 4B\)/i.test(after),
    );
    await p.screenshot({ path: `${S}/${w}-02-fd-site-open.png`, fullPage: false });
    const noScroll = await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    step(`${w}: no sideways page scroll`, noScroll);

    // The COO sets duty weights on a private site (Fauzan, 27 Nov 2026: "set weight").
    await as('Ahmad Faisal');
    await nav('Regional ops');
    const coo = panelOf();
    await coo.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
    // A private site in the team award's scope (not a branch-partner site) in the synthetic demo data.
    await showAll(coo);
    const cooRow = coo.locator('table').nth(1).locator('tbody tr', { hasText: 'International School Bangi 13' }).first();
    // Wait for the row and the form instead of fixed pauses: the nightly runner is slower than a laptop.
    await cooRow.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
    await cooRow.scrollIntoViewIfNeeded().catch(() => {});
    await cooRow.click().catch(() => {});
    const hasWeights = await coo
      .getByRole('button', { name: 'Save duty weights' })
      .first()
      .waitFor({ timeout: 15000 })
      .then(() => true)
      .catch(() => false);
    step(`${w}: the COO sees the duty weights form`, hasWeights);
    if (hasWeights) {
      const box = coo.getByLabel(/^Weight for /).first();
      if (await box.count()) await box.fill('2');
      await coo
        .locator('label', { hasText: 'Why (for any check below)' })
        .locator('input')
        .first()
        .fill('Synthetic: OM runs this site day to day');
      await coo.getByRole('button', { name: 'Save duty weights' }).first().click();
      // Wait for the answer instead of a fixed 2 s: the nightly runner is slower than a laptop.
      const saved = await p
        .getByText(/Duty weights saved|Set duty weights from/i)
        .first()
        .waitFor({ timeout: 15000 })
        .then(() => true)
        .catch(() => false);
      step(`${w}: duty weights saved`, saved);
      await p.screenshot({ path: `${S}/${w}-04-coo-duty-weights.png`, fullPage: false });
    }

    await as('Azman bin Osman');
    await nav('Regional ops');
    const om = panelOf();
    await om.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
    const omText = (await om.count()) ? await om.innerText() : '';
    const rows = (await om.count()) ? await om.locator('table').first().locator('tbody tr').count() : 0;
    step(
      `${w}: the OM sees the panel with only their own row (${rows})`,
      /Operations Managers/i.test(omText) && rows <= 1 && !/Sharifah|Close the month/.test(omText),
    );
    await om.scrollIntoViewIfNeeded().catch(() => {});
    await p.screenshot({ path: `${S}/${w}-03-om-own-row.png`, fullPage: false });

    step(`${w}: no page errors (${errors.slice(0, 2).join(' | ')})`, errors.length === 0);
    await ctx.close();
  }
  await b.close();
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
