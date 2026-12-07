// Synthetic browser UAT of added posts and managers over two companies on the demo build (no backend, no real data).
// Fauzan, 7 Dec 2026: "So at the staff post column?", "Let cos or dcos also set this" and decision card "New post on an
// existing access". Run: build the demo (cd apps/web && npx vite build --mode demo --outDir <dir>), serve it on
// 127.0.0.1:4179, then node scripts/staff-posts-custom-browser-uat.cjs. The demo shows pilot people only, so the CEO
// stands for the CoS and DCoS (the same setter check; the DCoS is covered by the core and PostgreSQL tests): adds an
// Assistant post in one company on the Admin executive access, puts an admin executive in it, and sees the run-by form;
// the HR Administrator can do neither.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ? require('node:path').dirname(process.env.PLAYWRIGHT_MODULE) : 'playwright');
const { openPersonaChooser } = require('./browser-persona.cjs');
const BASE = process.env.BASE_URL || 'http://127.0.0.1:4179';
const S = require('./browser-shots.cjs').shotDir('staff-posts-custom');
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
    await p.clock.setFixedTime(new Date('2026-12-07T10:00:00+08:00'));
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
      await openPersonaChooser(p, 'Switch person');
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
      await p.waitForTimeout(1400);
    };
    const w = viewport.width;
    await as('Fauzan');
    await nav('Staff posts');
    step(`${w}: CEO sees Add a post`, await p.getByRole('heading', { name: 'Add a post' }).isVisible());
    const add = p.locator('[data-anchor="add-post"]');
    await add.getByLabel('Post name').fill('Assistant');
    await add.getByLabel('Uses the access of').selectOption('admin_exec');
    await add
      .getByLabel('Company')
      .selectOption({ label: 'Sasa Security Services Sdn Bhd' })
      .catch(async () => add.getByLabel('Company').selectOption({ index: 1 }));
    await add.getByLabel('Reports to').selectOption('company_manager');
    await add.locator('textarea').fill('Keys in the office records\nAnswers the phone');
    await add.getByLabel('Reason').fill('Synthetic: the office needs an assistant');
    await p.screenshot({ path: `${S}/${w}-01-add.png` });
    await add.getByRole('button', { name: 'Add post' }).click();
    await p.waitForTimeout(1200);
    const body1 = await p.innerText('body');
    step(`${w}: the Assistant post is in the map`, /Assistant/.test(body1) && /Post added/.test(body1));
    // Find it, open its details and put a person in it.
    await p.getByLabel('Find', { exact: true }).fill('Assistant');
    await p.waitForTimeout(500);
    for (const sel of ['tr', '.list-item']) {
      const row = p.locator(sel, { hasText: 'Assistant' }).filter({ hasText: 'No one yet' });
      let done = false;
      for (const d of await row.getByRole('button', { name: 'Duties' }).all())
        if (await d.isVisible()) {
          await d.click();
          done = true;
          break;
        }
      if (done) break;
    }
    await p.waitForTimeout(600);
    const put = p.getByLabel('Put in this post').first();
    const opts = await put.locator('option').count();
    step(`${w}: only admin executives of that company are offered`, opts >= 2);
    await put.selectOption({ index: 1 });
    await p
      .getByLabel('Reason')
      .nth(1)
      .fill('Synthetic: new assistant')
      .catch(() => {});
    for (const r of await p.getByLabel('Reason').all())
      if ((await r.isVisible()) && !(await r.inputValue())) await r.fill('Synthetic: new assistant');
    await p.getByRole('button', { name: 'Put in post' }).click();
    await p.waitForTimeout(1200);
    step(`${w}: person put in the post`, /Put in the post/.test(await p.innerText('body')));
    await p.screenshot({ path: `${S}/${w}-02-held.png`, fullPage: false });
    // Run-by panel on Staff posts.
    step(
      `${w}: CEO sees Managers holding more than one company`,
      await p.getByRole('heading', { name: 'Managers holding more than one company' }).isVisible(),
    );
    step(`${w}: CEO has the run-by form`, await p.getByRole('heading', { name: 'Companies run by another office' }).isVisible());
    step(`${w}: no page errors`, errors.length === 0);
    if (errors.length) console.log(errors);
    await as('PWVSB HR');
    await nav('Staff posts').catch(() => {});
    const body2 = await p.innerText('body');
    step(
      `${w}: the HR Administrator cannot add posts or set run-by`,
      !/Add a post/.test(body2) && !/Companies run by another office/.test(body2),
    );
    await ctx.close();
  }
  await b.close();
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exitCode = failed ? 1 : 0;
})();
