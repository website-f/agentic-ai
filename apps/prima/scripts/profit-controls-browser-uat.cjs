// Synthetic browser UAT of the profit controls (Fauzan, 28 Nov 2026) on the demo build (no backend, no real data).
// Build and serve the demo as for scripts/site-pnl-browser-uat.cjs, then node scripts/profit-controls-browser-uat.cjs <dir>.
// The Finance Director opens Finance > Sites billed and profit and sees the five controls; the company manager of Sasa
// sees them on the company page and proposes a reprice. Phone and desktop widths.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ? require('node:path').dirname(process.env.PLAYWRIGHT_MODULE) : 'playwright');
const { openPersonaChooser } = require('./browser-persona.cjs');
const BASE = process.env.BASE_URL || 'http://127.0.0.1:4179';
const S = require('./browser-shots.cjs').shotDir('profit-controls');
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
    await p.clock.setFixedTime(new Date('2026-11-28T10:00:00+08:00'));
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
    const panel = () => p.locator('[data-testid="profit-controls"]');

    await as('Sharifah Nadia');
    await nav('Finance');
    await p.getByRole('tab', { name: 'Sites billed and profit' }).click();
    await p.waitForTimeout(3000);
    await panel()
      .waitFor({ state: 'visible', timeout: 20000 })
      .catch(() => {});
    step(`${w}: unset cost rates are named once`, /contracts cannot be checked yet/.test(await panel().innerText()));
    // The FD enters the shared cost rates (synthetic), and the check runs.
    const boxes = p.getByPlaceholder('Rate not set');
    const n = Math.min(4, await boxes.count());
    for (let i = 0; i < n; i++) await boxes.nth(i).fill(['50', '20', '150', '80'][i % 4]);
    await p
      .locator('label.field', { hasText: 'Where the rates come from' })
      .locator('input')
      .first()
      .fill('Synthetic rates for the browser check');
    await p.getByRole('button', { name: 'Save rates' }).first().click();
    await p.waitForTimeout(3000);
    const t = (await panel().count()) ? await panel().innerText() : '';
    step(
      `${w}: FD sees the five profit controls`,
      ["Contracts below today's cost", 'Renewals to price', 'Fix or exit', 'Extra hours', 'Collections'].every((x) => t.includes(x)),
    );
    step(`${w}: FD sees contracts to reprice`, (await panel().locator('table').first().locator('tbody tr').count()) > 0);
    await panel().scrollIntoViewIfNeeded();
    await p.screenshot({ path: `${S}/${w}-pc-01-fd.png`, fullPage: false });
    step(`${w}: no sideways page scroll`, await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));

    await as('Nor Azlina binti Hashim');
    await nav('Company today');
    await panel()
      .waitFor({ state: 'visible', timeout: 20000 })
      .catch(() => {});
    const propose = panel().getByRole('button', { name: 'Propose a reprice' }).first();
    step(`${w}: the company manager can propose a reprice`, (await propose.count()) > 0);
    if (await propose.count()) {
      await propose.scrollIntoViewIfNeeded();
      await propose.click();
      await p.waitForTimeout(500);
      await panel().getByPlaceholder('Reason (at least 10 characters)').first().fill('Synthetic: below cost after the wage rise');
      await panel().getByRole('button', { name: 'Send to the CEO' }).first().click();
      await p.waitForTimeout(2000);
      step(`${w}: reprice waits for the CEO`, /waiting for the CEO/.test(await panel().innerText()));
      await p.screenshot({ path: `${S}/${w}-pc-02-cm-reprice.png`, fullPage: false });
    }
    step(`${w}: no page errors (${errors.join('; ')})`, errors.length === 0);
    await ctx.close();
  }
  await b.close();
  process.exit(failed ? 1 : 0);
})();
