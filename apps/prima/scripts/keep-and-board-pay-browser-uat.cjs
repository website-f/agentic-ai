// Run: build the demo, serve apps/web/dist-demo on 127.0.0.1:4179, then: node scripts/keep-and-board-pay-browser-uat.cjs <dir>.
// Synthetic browser UAT of keep periods for papers (rule ARCHIVE-KEEP) and the Finance Director's board pay settings
// (Fauzan, 29 Nov 2026: "Build all for. But make sure FD have button to on or off about board pay. Can change the
// amount or formula"). Demo build, made-up people and papers.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ? require('node:path').dirname(process.env.PLAYWRIGHT_MODULE) : 'playwright');
const BASE = process.env.BASE_URL || 'http://127.0.0.1:4179';
const S = require('./browser-shots.cjs').shotDir('keep-and-board-pay');
const results = [];
const step = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
};
// This month's staff pay is already sent for approval in the made-up data, so a board pay change starts next month.
const NEXT = (() => {
  const d = new Date(Date.now() + 8 * 3600_000);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 7);
})();
const OLD = Buffer.from('INVOIS (mock)\nNo: INV-2014-001\n');

(async () => {
  const b = await chromium.launch({ args: ['--no-proxy-server'] });
  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 390, height: 844 },
  ]) {
    console.log(`\n== viewport ${viewport.width}px ==`);
    const ctx = await b.newContext({ viewport, deviceScaleFactor: 2 });
    const p = await ctx.newPage();
    require('./phone-tabs.cjs')(p);
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.addInitScript(() => {
      try {
        if (!sessionStorage.getItem('uat-init')) {
          localStorage.clear();
          localStorage.setItem('prima.lang', 'en');
          sessionStorage.setItem('uat-init', '1');
        }
      } catch {}
    });
    await p.goto(BASE + '/');
    const shot = (n) => p.screenshot({ path: `${S}/${viewport.width}-${n}.png`, fullPage: false });
    const press = (loc) => loc.evaluate((e) => e.click());
    const nav = async (names) => {
      const visible = async () => {
        for (const n of names)
          for (const x of await p.getByRole('button', { name: n, exact: true }).all()) if (await x.isVisible()) return x;
        return null;
      };
      let btn = await visible();
      if (!btn) {
        const more = p.getByRole('button', { name: 'More', exact: true });
        if (await more.count()) {
          await more.last().click();
          await p.waitForTimeout(600);
          btn = await visible();
        }
      }
      if (!btn)
        for (const h of await p.locator('[data-nav-section]').all()) {
          if (!(await h.isVisible()) || (await h.getAttribute('aria-expanded')) === 'true') continue;
          await h.click();
          await p.waitForTimeout(200);
          btn = await visible();
          if (btn) break;
        }
      if (!btn) throw new Error('No visible button ' + names.join('/'));
      await btn.evaluate((e) => e.click());
      await p.waitForTimeout(1200);
    };
    const first = async (id) => {
      await p.evaluate((x) => localStorage.setItem('prima-demo-user', x), id);
      await p.reload();
      await p.waitForTimeout(2200);
      const ok = p.getByRole('button', { name: /I agree and will keep it confidential|Saya setuju/ });
      if (await ok.count()) {
        await ok.first().click();
        await p.waitForTimeout(600);
      }
    };
    const panel = (h) => p.locator('section.panel', { has: p.getByRole('heading', { name: h, exact: true }) }).first();

    // 1. The Finance Director opens Board pay and sets half the EPF share, SOCSO taken.
    await first('u-fd');
    await nav(['Staff payroll']);
    await press(p.getByRole('tab', { name: 'Board pay' }));
    await p.waitForTimeout(900);
    const bp = p.locator('[data-board-pay]');
    step(
      'the Finance Director sees Board pay, on, with the default',
      /Board pay on for 8 posts: the company pays the whole EPF employee share; SOCSO, EIS and LINDUNG not taken/.test(
        await bp.innerText(),
      ),
    );
    await bp.getByLabel('EPF employee share the company pays').selectOption('percent');
    await bp.getByLabel('Percentage').fill('50');
    await press(bp.getByLabel('Take SOCSO, EIS and LINDUNG'));
    await bp.getByLabel('Reason').fill('Board agreed half share (synthetic)');
    await press(bp.getByRole('button', { name: 'Save' }));
    await p.waitForTimeout(1500);
    const after = await bp.innerText();
    step('this month is sent for approval, so the change starts next month', after.includes(`a change starts from ${NEXT}`));
    step(
      'saved: half the share, SOCSO taken, with the reason on record',
      new RegExp(`From ${NEXT} \\(changed [^)]*\\): on, 8 posts, EPF 50%, SOCSO taken`).test(after) &&
        /Board agreed half share/.test(after),
      after.replace(/\s+/g, ' ').slice(0, 260),
    );
    await bp.scrollIntoViewIfNeeded();
    await shot('01-board-pay');

    // 1b. Review, 30 Nov 2026: changing only the EPF share keeps that month's SOCSO setting.
    step('the form shows what is set for that month (SOCSO ticked)', await bp.getByLabel('Take SOCSO, EIS and LINDUNG').isChecked());
    await bp.getByLabel('Percentage').fill('40');
    await bp.getByLabel('Reason').fill('Share lowered to 40% (synthetic)');
    await press(bp.getByRole('button', { name: 'Save' }));
    await p.waitForTimeout(1500);
    const epfOnly = await bp.innerText();
    step(
      'EPF-only change: SOCSO stays taken',
      new RegExp(`From ${NEXT} \\(changed EPF share\\): on, 8 posts, EPF 40%, SOCSO taken`).test(epfOnly),
      epfOnly.replace(/\s+/g, ' ').slice(0, 300),
    );
    await shot('01b-board-pay-epf-only');

    // 2. HR sees it but cannot change it.
    await first('u-pwvsb-hr');
    await nav(['Staff payroll']);
    await press(p.getByRole('tab', { name: 'Board pay' }));
    await p.waitForTimeout(900);
    step(
      'HR sees the settings without a Save button',
      new RegExp(`From ${NEXT} \\(changed EPF share\\): on, 8 posts, EPF 40%, SOCSO taken`).test(
        await p.locator('[data-board-pay]').innerText(),
      ) && (await p.locator('[data-board-pay]').getByRole('button', { name: 'Save' }).count()) === 0,
    );

    // 3. A Company Manager adds an old invoice; it shows past its keep period, and they keep it longer.
    await first('u-cm-sasa');
    await nav(['Old files and data']);
    const addP = panel('Add files');
    await addP.getByLabel('Files to add').setInputFiles([{ name: 'old invoice.txt', mimeType: 'text/plain', buffer: OLD }]);
    await p.waitForTimeout(1500);
    await addP.getByLabel('Date on old invoice.txt').fill('2014-03-01');
    await press(addP.getByRole('button', { name: /Save all/ }));
    await addP
      .getByText('Saved')
      .first()
      .waitFor({ timeout: 20000 })
      .catch(() => {});
    const find = panel('Find a file');
    await p.waitForTimeout(1200);
    await press(find.getByRole('tab', { name: /Past keep period/ }));
    await p.waitForTimeout(900);
    let t = await find.locator('.list').innerText();
    step('the old invoice is listed past its keep period', /old invoice/i.test(t), t.replace(/\s+/g, ' ').slice(0, 200));
    const keepSummary = await p.locator('[data-keep-periods]').innerText();
    step('the keep periods show', /Keep period of each folder/.test(keepSummary) && !/proposed/.test(keepSummary));
    await press(find.locator('[data-keep-longer]').first());
    await find.getByLabel('Keep to').fill('2027-12-31');
    await find.getByLabel('Reason to keep longer').fill('Client dispute still open (synthetic)');
    await press(find.getByRole('button', { name: 'Keep longer' }).last());
    await p.waitForTimeout(1200);
    t = await find.locator('.list').innerText();
    step('kept longer: it leaves the list', !/old invoice/i.test(t), t.replace(/\s+/g, ' ').slice(0, 200));
    await shot('02-past-keep');
    step('no page errors', errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
  await b.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();
