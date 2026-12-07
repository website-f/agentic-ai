// Run: build the demo (npx vite build --mode demo --outDir dist-demo in apps/web), serve it on 127.0.0.1:4179, then:
// node scripts/screen-remove-browser-uat.cjs <screenshot-dir>
// Synthetic browser UAT of "? How to use" and "Remove" on the screen toolbar (Fauzan, 29 Nov 2026: "make sure staff can
// understand and use the system. Must be a way to key in or delete upload or download"). Demo build, made-up people,
// no backend, nothing leaves the machine.
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://127.0.0.1:4179';
const S = require('./browser-shots.cjs').shotDir('screen-remove');
const results = [];
const step = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
};

(async () => {
  const b = await chromium.launch({ args: ['--no-proxy-server'] });
  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 390, height: 844 },
  ]) {
    console.log(`\n== viewport ${viewport.width}px ==`);
    const ctx = await b.newContext({ viewport, deviceScaleFactor: 2 });
    const p = await ctx.newPage();
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.route('**/*', (r) => {
      const u = new URL(r.request().url());
      return u.origin === BASE || u.protocol === 'blob:' || u.protocol === 'data:' ? r.continue() : r.abort();
    });
    const shot = (n) => p.screenshot({ path: `${S}/${viewport.width}-${n}.png` });
    const as = async (id, hash, lang = 'en') => {
      await p.addInitScript(
        ([i, l]) => {
          try {
            localStorage.setItem('prima.lang', l);
            localStorage.setItem('prima-demo-user', i);
          } catch {}
        },
        [id, lang],
      );
      await p.goto(`${BASE}/#${hash}`);
      await p.evaluate(
        ([i, l]) => {
          localStorage.setItem('prima-demo-user', i);
          localStorage.setItem('prima.lang', l);
        },
        [id, lang],
      );
      await p.reload();
      await p.waitForTimeout(2500);
      const ok = p.getByRole('button', { name: /I agree and will keep it confidential|Saya setuju/ });
      if (await ok.count()) {
        await ok.first().click();
        await p.waitForTimeout(500);
      }
    };
    const tool = (t) => {
      // Button research (5 Dec 2026): the bar shows ? and one ••• menu; Upload, Key in, Download and Remove are in the menu.
      const sel = p.locator(`[data-screen-tools] [data-tool=${t === 'guide-menu' ? 'guide-menu' : t}]`);
      const open = async () => {
        if (t !== 'guide' && !(await sel.count())) {
          await p.locator('[data-screen-tools] [data-tool-menu]').first().click();
          await p.waitForTimeout(200);
        }
      };
      const shut = async () => {
        const more = p.locator('[data-screen-tools] [data-tool-menu][aria-expanded=true]');
        if (await more.count()) {
          await p.keyboard.press('Escape');
          await p.waitForTimeout(150);
        }
      };
      return {
        count: async () => {
          await open();
          const n = await sel.count();
          await shut();
          return n;
        },
        click: async () => {
          await open();
          await sel.first().click();
        },
        innerText: async () => {
          await open();
          const t = await sel.first().innerText();
          await shut();
          return t;
        },
      };
    };
    const drawer = p.locator('.drawer');

    // 1. Five tools on the screen, no sideways scroll on a phone.
    await as('u-pwvsb-arms', 'arms');
    step(
      'toolbar has How to use, Upload, Key in, Remove, Download',
      (
        await (async () => {
          const n = [];
          for (const t of ['guide', 'upload', 'keyin', 'remove', 'download']) n.push(await tool(t).count());
          return n;
        })()
      ).every((n) => n === 1),
    );
    const wide = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    step('no sideways scroll', !wide);
    await shot('01-arms-toolbar');

    // 2. How to use: what the screen is for, who it is for, the four buttons, and the person's tasks.
    await tool('guide').click();
    await p.waitForTimeout(1200);
    const g = await drawer.innerText();
    step(
      'How to use says what the screen is for and who',
      /What it is for/.test(g) && /Who it is for/.test(g),
      g.slice(0, 140).replace(/\n/g, ' | '),
    );
    step('How to use explains Remove', /Remove: take out a record or file put in by mistake/.test(g));
    await shot('02-arms-guide');
    await drawer.getByRole('button', { name: 'Close' }).click();

    // 3. Remove: the records Arms Control keeps, refusal for a vault that holds firearms.
    await tool('remove').click();
    await p.waitForTimeout(1500);
    const r = await drawer.innerText();
    step('Remove lists the arms records', /Armoury or safe/.test(r) && /Arms supplier/.test(r), r.slice(0, 160).replace(/\n/g, ' | '));
    await shot('03-arms-remove');
    step(
      'only fresh entries are offered, with the reason shown',
      /Only records keyed in during the last 7 days/.test(r) &&
        (await drawer
          .locator('h3', { hasText: /^Armoury or safe$/ })
          .locator('xpath=..')
          .getByRole('button', { name: 'Take out' })
          .count()) === 0,
    );
    await drawer.getByRole('button', { name: 'Close' }).click();

    // 4. Take out an unused record and put it back: a new supplier keyed in through Key in.
    await tool('keyin').click();
    await p.waitForTimeout(800);
    await drawer.getByRole('button', { name: /\+ Arms supplier/ }).click();
    await p.waitForTimeout(800);
    const form = p.locator('.drawer').last();
    await form.getByRole('textbox', { name: 'Supplier', exact: true }).fill('UAT Wrong Supplier (mock)');
    await form.getByRole('textbox', { name: 'Supplies', exact: true }).fill('Servicing');
    await form.getByRole('textbox', { name: 'Contact', exact: true }).fill('Desk (mock)');
    await form.getByRole('button', { name: /^Save/ }).click();
    await p.waitForTimeout(1200);
    for (const c of await p.locator('.drawer').getByRole('button', { name: 'Close' }).all()) await c.click().catch(() => {});
    await p.waitForTimeout(400);
    await tool('remove').click();
    await p.waitForTimeout(1500);
    const supBlock = drawer.locator('h3', { hasText: /^Arms supplier$/ }).locator('xpath=..');
    const row = supBlock.locator('li', { hasText: 'UAT Wrong Supplier (mock)' });
    step('the new supplier is listed', (await row.count()) === 1);
    await row.getByRole('button', { name: 'Take out' }).click();
    await drawer.getByLabel('Reason').fill('Keyed in by mistake (UAT)');
    await drawer.getByRole('button', { name: 'Confirm' }).click();
    await p.waitForTimeout(1500);
    const after = drawer.locator('h3', { hasText: /^Arms supplier$/ }).locator('xpath=..');
    step(
      'taken out of the list',
      (await after.locator('ul').first().locator('li', { hasText: 'UAT Wrong Supplier (mock)' }).count()) === 0 ||
        /Taken out \(/.test(await after.innerText()),
    );
    await after
      .locator('summary')
      .click()
      .catch(() => {});
    step('shown under Taken out with the reason', /Keyed in by mistake \(UAT\)/.test(await after.innerText()));
    await shot('05-arms-taken-out');
    await after.locator('li', { hasText: 'UAT Wrong Supplier (mock)' }).getByRole('button', { name: 'Put back' }).click();
    await drawer.getByLabel('Reason').fill('It was right after all (UAT)');
    await drawer.getByRole('button', { name: 'Confirm' }).click();
    await p.waitForTimeout(1500);
    step(
      'put back',
      (await drawer
        .locator('h3', { hasText: /^Arms supplier$/ })
        .locator('xpath=..')
        .locator('li', { hasText: 'UAT Wrong Supplier (mock)' })
        .getByRole('button', { name: 'Take out' })
        .count()) === 1,
    );
    await drawer.getByRole('button', { name: 'Close' }).click();

    // 5. Malay: a company executive on Leave-type screen sees Malay labels and the tab's own buttons.
    await as('u-ae-sasa', 'sites', 'ms');
    step(
      'Malay toolbar',
      (await tool('guide-menu').innerText()).includes('Cara guna') && (await tool('remove').innerText()).includes('Buang rekod'),
    );
    await tool('remove').click();
    await p.waitForTimeout(1500);
    step('Malay Remove panel opens', /Keluarkan|Tiada apa untuk anda keluarkan|Butang pada tab ini/.test(await drawer.innerText()));
    await shot('06-sites-remove-ms');
    step('no page errors', errors.length === 0, errors.slice(0, 3).join(' / '));
    await ctx.close();
  }
  await b.close();
  const failed = results.filter((x) => !x.ok).length;
  console.log(`\n${results.length - failed} of ${results.length} passed`);
  process.exitCode = failed ? 1 : 0;
})();
