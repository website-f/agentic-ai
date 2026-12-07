// Run: build the demo (npm run build:demo -w @prima/web), serve apps/web/dist-demo on 127.0.0.1:4179
// (npx vite preview --mode demo --outDir dist-demo --host 127.0.0.1 --port 4179 --strictPort from apps/web), then:
// node scripts/store-forms-browser-uat.cjs <screenshot-dir>.
// Synthetic browser UAT of the store papers in Prima (Fauzan, 2 Dec 2026: "Make sure in inventory have this"): the OM
// fills the item request like the paper form (purpose tick, form grid, Lain-lain), the OGM confirms, the storekeeper
// links the Lain-lain line and prints the form, the Procurement executive reads the SQL-style Stock Qty Balance and
// opens a disposal with the paper's fields. Demo build only: made-up people, nothing leaves the machine.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ? require('node:path').dirname(process.env.PLAYWRIGHT_MODULE) : 'playwright');
const BASE = process.env.BASE_URL || 'http://127.0.0.1:4179';
const S = require('./browser-shots.cjs').shotDir('store-forms');
const results = [];
const step = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
};

(async () => {
  const b = await chromium.launch({ args: ['--no-proxy-server'] });
  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 390, height: 844 },
  ]) {
    console.log(`\n== viewport ${viewport.width}px ==`);
    const ctx = await b.newContext({ viewport, deviceScaleFactor: 2, acceptDownloads: true });
    const p = await ctx.newPage();
    require('./phone-tabs.cjs')(p);
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.route('**/*', (r) => {
      const u = new URL(r.request().url());
      if (u.origin === BASE || u.protocol === 'blob:' || u.protocol === 'data:') return r.continue();
      return r.abort();
    });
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
    const shot = (n, el) =>
      el
        ? el.screenshot({ path: `${S}/${viewport.width}-${n}.png` })
        : p.screenshot({ path: `${S}/${viewport.width}-${n}.png`, fullPage: false });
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
      await p.waitForTimeout(1500);
    };
    const first = async (id) => {
      await p.evaluate((x) => localStorage.setItem('prima-demo-user', x), id);
      await p.reload();
      await p.waitForTimeout(2500);
      const ok = p.getByRole('button', { name: /I agree and will keep it confidential|Saya setuju/ });
      if (await ok.count()) {
        await ok.first().click();
        await p.waitForTimeout(600);
      }
    };
    const panel = () => p.locator('section', { has: p.getByRole('heading', { name: /Permohonan Pesanan Barang/ }) }).first();
    const download = async (button) => {
      const [d] = await Promise.all([p.waitForEvent('download', { timeout: 15000 }), button.click()]);
      return d.suggestedFilename();
    };
    try {
      // 1. The OM asks like the paper: purpose tick, the form grid, a Lain-lain box.
      await first('u-om-klang');
      await nav(['Duty', 'My details', 'Tugas', 'Butiran saya']);
      const sp = panel();
      await sp.getByRole('button', { name: 'Minta bekalan untuk tapak' }).click();
      await p.waitForTimeout(400);
      const site = sp.getByLabel('Tapak', { exact: true });
      const opts = await site.locator('option').all();
      let chosen = '';
      for (const o of opts.slice(1)) {
        const v = await o.getAttribute('value');
        const t = await o.innerText();
        if (v && t.includes('kerajaan')) {
          chosen = v;
          break;
        }
      }
      if (!chosen && opts.length > 1) chosen = await opts[1].getAttribute('value');
      await site.selectOption(chosen);
      await sp.getByRole('button', { name: 'Muat tapak' }).click();
      await p.waitForTimeout(1200);
      const grid = sp.locator('[data-anchor="form-fill"]');
      step(
        'the paper form grid shows for the site',
        (await grid.count()) > 0 && (await grid.innerText()).includes('BORANG PERMOHONAN BARANG'),
      );
      step(
        'purpose ticks from the paper',
        (await sp.getByRole('radiogroup', { name: 'Tujuan permohonan' }).innerText()).includes('Tender / site baru'),
      );
      await sp
        .getByLabel('Tender / site baru')
        .check()
        .catch(async () => {
          await sp.locator('input[name="purposeKind"]').first().check();
        });
      await grid.getByLabel('Cari perkara').fill('batton');
      const baton = grid.getByLabel(/^Batton Light/).first();
      step('Batton Light box matches the store item (stock shown)', (await grid.innerText()).includes('stor 72'));
      await baton.fill('2');
      await grid.getByLabel('Cari perkara').fill('wisel');
      await grid
        .getByLabel(/^Wisel/)
        .first()
        .fill('3');
      await shot('01-om-form-grid', grid);
      await grid.getByRole('button', { name: 'Masukkan ke permohonan' }).click();
      await p.waitForTimeout(400);
      step('a box with no store item goes as Lain-lain', (await sp.innerText()).includes('Lain-lain: Wisel x3'));
      const pt = sp.getByLabel('Dimulakan oleh');
      if (await pt.count()) await pt.fill('Synthetic patrol officer');
      await sp.getByRole('button', { name: 'Hantar permohonan' }).click();
      await p.waitForTimeout(1500);
      const sent = await p.locator('body').innerText();
      step(
        'the OM sends the request',
        /Permohonan dihantar|PKK-|KBK-|NEP-/.test(sent),
        (sent.match(/(PKK|KBK|NEP)-\d{8}-\d{3}/) ?? [''])[0],
      );
      const ref = (sent.match(/(PKK|KBK|NEP)-\d{8}-\d{3}/) ?? [''])[0];
      await shot('02-om-sent');
      // 2. The OGM confirms.
      await first('u-ogm');
      await nav(['Procurement', 'Perolehan']);
      await p
        .getByRole('tab', { name: /Store|Stor/ })
        .first()
        .click()
        .catch(() => {});
      await p.waitForTimeout(800);
      const og = panel();
      await og.scrollIntoViewIfNeeded();
      await og.getByRole('button', { name: ref }).click();
      await p.waitForTimeout(500);
      step(
        'the OGM sees the purpose and the Lain-lain line',
        (await og.innerText()).includes('Tujuan: Tender / site baru') && (await og.innerText()).includes('Lain-lain (stor pautkan'),
      );
      await og.getByRole('button', { name: 'Sahkan pesanan' }).click();
      await p.waitForTimeout(1200);
      step('the OGM confirms', (await og.innerText()).includes('Diluluskan'));
      // 3. The storekeeper links the Lain-lain line, checks stock and prints the paper form.
      await first('u-proc-store1');
      await nav(['Procurement', 'Perolehan']);
      await p
        .getByRole('tab', { name: /Store|Stor/ })
        .first()
        .click()
        .catch(() => {});
      await p.waitForTimeout(800);
      const st = panel();
      await st.scrollIntoViewIfNeeded();
      await st.getByRole('button', { name: ref }).click();
      await p.waitForTimeout(500);
      await st.getByRole('button', { name: 'Rekod semakan stok' }).click();
      await p.waitForTimeout(800);
      const msg = await p.locator('body').innerText();
      step(
        'the stock check waits for the Lain-lain line',
        /Lain-lain/.test(msg) && (await st.getByRole('button', { name: 'Rekod semakan stok' }).count()) > 0,
      );
      step(
        'the storekeeper sees the disposal form with the paper fields',
        (await p.getByText('Mohon pelupusan (satu barang)').count()) > 0,
      );
      await st.getByLabel(/^Cari barang stor untuk Wisel/).fill('badge');
      await st.getByRole('button', { name: 'Cari', exact: true }).click();
      await p.waitForTimeout(800);
      const pick = st.getByLabel(/^Barang stor untuk Wisel/);
      const val = await pick.locator('option').nth(1).getAttribute('value');
      await pick.selectOption(val);
      await shot('03-store-link', st);
      await st.getByRole('button', { name: 'Pautkan' }).click();
      await p.waitForTimeout(1000);
      step('the storekeeper links the line', (await st.innerText()).includes('Dipautkan'));
      await st.getByRole('button', { name: 'Rekod semakan stok' }).click();
      await p.waitForTimeout(1000);
      step('the stock check is recorded after linking', !(await st.getByRole('button', { name: 'Rekod semakan stok' }).count()));
      const name = await download(st.getByRole('button', { name: 'Cetak borang (seperti kertas)' }));
      step('the paper form downloads', /^Borang_mohon_barang_/.test(name), name);
      // 4. The Procurement executive: Stock Qty Balance (SQL layout) and a disposal with the paper's fields.
      await first('u-proc-exec');
      await nav(['Procurement', 'Perolehan']);
      await p
        .getByRole('tab', { name: /Store|Stor/ })
        .first()
        .click()
        .catch(() => {});
      await p.waitForTimeout(800);
      const papar = p.getByRole('button', { name: 'Papar', exact: true });
      await papar.scrollIntoViewIfNeeded();
      await papar.click();
      await p.waitForTimeout(1000);
      const tbl = p.locator('[data-anchor="stock-balance"]');
      const row = (await tbl.locator('tr', { hasText: 'GW-EQ-BATON' }).innerText()).replace(/\s+/g, ' ');
      step('Batton Light shows 6 BULK x 12 = 72 UNIT', /6 BULK 12 72 UNIT/.test(row), row);
      await shot('04-stock-balance', p.locator('section', { has: tbl }).first());
      step(
        'the balance PDF downloads',
        /^Stock_Qty_Balance_.*\.pdf$/.test(await download(p.getByRole('button', { name: 'PDF', exact: true }).first())),
      );
      step('the balance Excel downloads', /\.xlsx$/.test(await download(p.getByRole('button', { name: 'Excel', exact: true }))));
    } catch (e) {
      step('run', false, String(e && e.message).slice(0, 300));
      await shot('zz-error').catch(() => {});
    }
    step(`no page errors at ${viewport.width}px`, errors.length === 0, errors.join(' | ').slice(0, 300));
    await ctx.close();
  }
  await b.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();
