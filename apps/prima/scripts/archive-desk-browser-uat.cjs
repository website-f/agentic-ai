// Run: build the demo, serve apps/web/dist-demo on 127.0.0.1:4179, then: node scripts/archive-desk-browser-uat.cjs <dir>.
// Synthetic browser UAT of the document desk (Fauzan, 29 Nov 2026: "Who sort and put all document uploaded in the
// right place. Read the document and determine what supposedly data from document sit in"; "make sure they can just
// upload all files they have, then prima can automaticly put in places"). Demo build, made-up people and papers.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ? require('node:path').dirname(process.env.PLAYWRIGHT_MODULE) : 'playwright');
const BASE = process.env.BASE_URL || 'http://127.0.0.1:4179';
const S = require('./browser-shots.cjs').shotDir('archive-desk');
const results = [];
const step = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
};
const OFFER = Buffer.from('SURAT TAWARAN (mock)\nNama: Mohd Rizal bin Jaafar\nNo. Pekerja: SASA0001\nNo. KP: 010808-10-1234\n');
const MEMO = Buffer.from('MEMO (mock)\nPerkara: kehadiran Mohd Rizal bin Jaafar\n');
const LICENCE = Buffer.from('LESEN AGENSI PERSENDIRIAN (mock)\nNo. Lesen: KDN/PA/8235\nTarikh tamat: 26/01/2028\n');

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
      await btn.scrollIntoViewIfNeeded().catch(() => {});
      await btn.click({ timeout: 3000 }).catch(() => btn.evaluate((e) => e.click()));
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

    // 1. The Company Manager drops three papers in at once and saves without checking any of them.
    await first('u-cm-sasa');
    await nav(['Old files and data']);
    const addP = panel('Add files');
    await addP.getByLabel('Files to add').setInputFiles([
      { name: 'offer letter.txt', mimeType: 'text/plain', buffer: OFFER },
      { name: 'memo.txt', mimeType: 'text/plain', buffer: MEMO },
      { name: 'lesen kdn.txt', mimeType: 'text/plain', buffer: LICENCE },
    ]);
    await p.waitForTimeout(1500);
    await addP.getByRole('button', { name: /Save all/ }).click();
    await addP
      .getByText('Saved')
      .nth(2)
      .waitFor({ timeout: 20000 })
      .catch(async () => console.log('ADD PANEL:', (await addP.innerText()).replace(/\s+/g, ' ').slice(0, 600), errors));
    step('three papers saved in one go', (await addP.getByText('Saved').count()) === 3);

    const find = panel('Find a file');
    await p.waitForTimeout(1200);
    let t = await find.locator('.list').innerText();
    step(
      'Prima tagged the offer letter to the person by staff number',
      /Person: Mohd Rizal bin Jaafar/.test(t),
      t.replace(/\s+/g, ' ').slice(0, 200),
    );
    step('and the licence paper to its licence', /Licence: .*KDN\/PA\/8235/.test(t));

    // 2. Only the unsure paper waits to be sorted.
    await find.getByRole('tab', { name: /To sort/ }).click();
    await p.waitForTimeout(900);
    t = await find.locator('.list').innerText();
    step(
      'only the name-only memo waits in To sort',
      /memo/i.test(t) && !/offer letter/i.test(t) && !/lesen kdn/i.test(t),
      t.replace(/\s+/g, ' ').slice(0, 200),
    );
    await find.scrollIntoViewIfNeeded();
    await shot('01-to-sort');
    const memo = find.locator('.list-item', { hasText: /memo/i }).first();
    // On a phone the bottom menu can sit over a row; the test presses the buttons directly.
    const press = (l) => l.evaluate((e) => e.click());
    step('the memo is suggested for the full name only', (await memo.locator('[data-about]').innerText()).match(/Person:/g)?.length === 1);
    await press(memo.getByRole('button', { name: 'Sort', exact: true }));
    await p.waitForTimeout(400);
    await press(memo.locator('[data-sort-panel] button', { hasText: '✓' }));
    await p.waitForTimeout(900);
    step('after sorting nothing waits', /No files/.test(await find.locator('.list').innerText()));

    // 3. The person's file: look them up and see both papers about them.
    await find.getByRole('tab', { name: 'All', exact: true }).click();
    await p.waitForTimeout(700);
    await find.getByLabel(/File of a person/).fill('Rizal bin Jaafar');
    await press(find.getByRole('button', { name: 'Look up', exact: true }).first());
    await p.waitForTimeout(800);
    await press(
      find
        .locator('[data-about-picker]')
        .first()
        .getByRole('button', { name: /Person: Mohd Rizal bin Jaafar/ })
        .first(),
    );
    await p.waitForTimeout(900);
    t = await find.locator('.list').innerText();
    step(
      "the person's file holds the offer letter and the memo, not the licence",
      /offer letter/i.test(t) && /memo/i.test(t) && !/lesen kdn/i.test(t),
      t.replace(/\s+/g, ' ').slice(0, 200),
    );
    await shot('02-person-file');
    await press(find.locator('[data-file-of] button'));
    await p.waitForTimeout(700);

    // 4. The licence paper fills the licence record's own form; nothing is saved by Prima.
    const lic = find.locator('.list-item', { hasText: /lesen kdn/i }).first();
    await press(lic.getByRole('button', { name: 'Fill a record from this paper', exact: true }));
    await p.waitForTimeout(900);
    await press(lic.locator('[data-fill] button').first());
    await p.waitForTimeout(1500);
    const drawer = p.locator('[data-prefilled]');
    step('the licence form opens with a note that values come from the paper', (await drawer.count()) === 1);
    const expiry = await p
      .getByLabel('Expires on', { exact: true })
      .inputValue()
      .catch(() => '');
    step('the expiry date from the paper is filled in', expiry === '2028-01-26', expiry);
    await shot('03-fill-licence');

    step('no page errors', errors.length === 0, errors.join(' | ').slice(0, 300));
    await ctx.close();
  }
  await b.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
