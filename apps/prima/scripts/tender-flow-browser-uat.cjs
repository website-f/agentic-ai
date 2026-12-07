// Synthetic browser UAT of the shorter tender filling and submission (Fauzan, 1 Dec 2026: "Perkemaskan flow untuk
// pengisian tender. And submission."; decision card "Build all 8") on the demo build (no backend, no real data).
// Run: npm run demo:build, then node scripts/tender-flow-browser-uat.cjs <screenshot-dir>
//
// The Director Office's shared brief is put in the demo's saved actions. Then, in the browser: the company manager enters
// with a comment (teruskan); the next-step bar and Go there; Prima's tick on 02.01; Tick several (Cancel, then tick);
// Start preparing from the bar; Use from paper library (Cancel); Home line opens the tender; the slip with the receipt,
// the time lodged (a late time refused) and Record submission. Every Cancel is pressed.
const { createServer } = require('node:http');
const { readFileSync, mkdirSync, writeFileSync } = require('node:fs');
const { resolve, join } = require('node:path');
const { deflateSync } = require('node:zlib');
const { chromium } = require('playwright');
const S = require('./browser-shots.cjs').shotDir('tender-flow');
mkdirSync(S, { recursive: true });
const html = readFileSync(resolve(__dirname, '../apps/web/dist-demo/index.html'));
let failed = 0;
const step = (name, ok) => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
};

function pdfBytes(lines) {
  const content = deflateSync(Buffer.from(lines.map((l, i) => `BT /F1 12 Tf 20 ${700 - i * 14} Td (${l}) Tj ET`).join('\n')));
  return Buffer.concat([
    Buffer.from(
      `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/Contents 4 0 R>>endobj\n4 0 obj<</Length ${content.length}/Filter/FlateDecode>>stream\n`,
    ),
    content,
    Buffer.from('\nendstream\nendobj\ntrailer<</Root 1 0 R>>\n%%EOF'),
  ]);
}
const dataUrl = (lines) => 'data:application/pdf;base64,' + pdfBytes(lines).toString('base64');
const myt = (ms) => new Date(ms + 8 * 3600_000).toISOString();
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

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
    const ctx = await b.newContext({
      viewport,
      serviceWorkers: 'block',
      acceptDownloads: true,
      permissions: ['clipboard-read', 'clipboard-write'],
    });
    await ctx.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()));
    const p = await ctx.newPage();
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('dialog', (d) => d.accept());
    await p.goto(origin);

    // The Director Office's brief, shared (as saved demo actions, replayed by the demo on load).
    const today = myt(Date.now()).slice(0, 10);
    const REF = `FLOW-${w}`;
    const TITLE = `Guarding services flow ${w} (mock)`;
    const closesOn = addDays(today, 20);
    const at = (i) => new Date(Date.now() - (10 - i) * 60_000).toISOString();
    const log = [
      {
        day: today,
        at: at(0),
        userId: 'u-pwvsb-doa',
        op: 'recordTenderOpportunity',
        made: 'OPP',
        args: [
          {
            kind: 'TENDER',
            ref: REF,
            title: TITLE,
            buyer: `Majlis Aliran ${w} (mock)`,
            channel: 'GOVERNMENT',
            source: 'Tender watcher',
            closesOn,
            guards: 8,
            note: '',
            companyIds: [],
          },
        ],
      },
      {
        day: today,
        at: at(1),
        userId: 'u-pwvsb-doa',
        op: 'addOpportunityPapers',
        args: [
          'OPP',
          'ARAHAN',
          [
            {
              kind: 'document',
              name: 'Arahan.pdf',
              data: dataUrl(['Petender hendaklah berdaftar dengan MOF kod bidang 220801.', 'Penyata bank tiga bulan terkini.']),
            },
          ],
        ],
      },
      {
        day: today,
        at: at(2),
        userId: 'u-pwvsb-doa',
        op: 'reviewOpportunityChecklist',
        args: ['OPP', { remove: [], add: [], note: 'Checked against the arahan' }],
      },
      { day: today, at: at(3), userId: 'u-pwvsb-doa', op: 'shareOpportunityBrief', args: ['OPP', ''] },
    ];
    await p.evaluate((l) => localStorage.setItem('prima-demo-log-v1', JSON.stringify(l)), log);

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
    const openTender = async () => {
      await p.locator('tr.clickable', { hasText: TITLE }).first().click();
      await drawer().locator('[data-anchor="tender-next"]').waitFor({ timeout: 10000 });
    };
    const next = () => drawer().locator('[data-anchor="tender-next"]');

    // ---- The company manager enters with a comment: that is the teruskan ----
    await as('u-cm-sasa');
    await nav('Tenders & quotes');
    const opp = p
      .locator('section.panel', { has: p.getByRole('heading', { name: 'Tenders and quotations found (peluang)' }) })
      .locator('.list-item', { hasText: REF })
      .first();
    await opp.waitFor({ timeout: 15000 });
    step(
      `${w}: the manager sees the plain enter button before writing a comment`,
      await opp.getByRole('button', { name: 'We are entering this', exact: true }).isVisible(),
    );
    await opp.getByLabel('Entry comment').fill('Within our area, guards ready');
    step(
      `${w}: with a comment the button says it is the teruskan`,
      await opp.getByRole('button', { name: 'We are entering this: teruskan' }).isVisible(),
    );
    await shot('01-enter');
    await opp.getByRole('button', { name: 'We are entering this: teruskan' }).click();
    await p.waitForTimeout(1200);
    step(`${w}: entered, teruskan recorded`, /teruskan recorded/.test(await p.innerText('body')));
    await nav('Home');
    await nav('Tenders & quotes');
    step(
      `${w}: the tender list shows the next step`,
      /Next: Section 02: 8 items left/.test(await p.locator('tr.clickable', { hasText: TITLE }).first().innerText()),
    );

    // ---- The admin team fills: next step, Go there, Prima's tick, Tick several ----
    await as('u-ae-sasa');
    await nav('Home');
    // Home folds lines of one kind into one with a count; open them.
    for (const more of await p.locator('.home-group > button[aria-expanded="false"]', { hasText: /^Tender \(/ }).all())
      if (await more.isVisible()) await more.click().catch(() => {});
    await p.waitForTimeout(500);
    const homeLine = p.locator('button, a, .list-item', { hasText: `Section 02: 8 items left, then start preparing: ${TITLE}` }).first();
    step(`${w}: Home has the admin team's next step for this tender`, await homeLine.isVisible().catch(() => false));
    await homeLine.click();
    await p.waitForTimeout(2000);
    step(
      `${w}: the Home line opens the tender itself`,
      await drawer()
        .locator('[data-anchor="tender-next"]')
        .isVisible()
        .catch(() => false),
    );
    if (
      !(await drawer()
        .locator('[data-anchor="tender-next"]')
        .isVisible()
        .catch(() => false))
    ) {
      await nav('Tenders & quotes');
      await openTender();
    }
    step(
      `${w}: next step bar names the step and who`,
      /Next: Section 02: 8 items left, then start preparing · Admin team/.test(await next().innerText()),
    );
    step(
      `${w}: next step bar gives the closing time`,
      /at 12:00 \(12 noon unless the tender record says otherwise\)/.test(await next().innerText()),
    );
    await shot('02-next');
    await next().getByRole('button', { name: 'Go there' }).click();
    await p.waitForTimeout(800);
    const guide = drawer().locator('[data-anchor="tender-guide"]');
    step(
      `${w}: Go there brings the tender guide into view`,
      await guide.evaluate((e) => {
        const r = e.getBoundingClientRect();
        return r.top < window.innerHeight && r.bottom > 0;
      }),
    );
    const s0201 = guide.locator('.list-item', { hasText: '02.01' }).first();
    step(
      `${w}: 02.01 is Prima checked, with the reason, and has no box to tick`,
      (await s0201.innerText()).includes('Prima checked') &&
        /tender brief was made from the arahan/.test(await s0201.innerText()) &&
        !(await s0201.locator('input[type=checkbox]').count()),
    );
    await guide.getByRole('button', { name: 'Tick several' }).click();
    const choose = guide.getByRole('checkbox', { name: /^Choose: 02\./ });
    step(`${w}: Tick several offers the 8 open section 02 items`, (await choose.count()) >= 8);
    await choose.nth(0).check();
    step(`${w}: the button counts what is chosen`, await guide.getByRole('button', { name: 'Tick 1 chosen' }).isVisible());
    await guide
      .locator('[data-tick-several]')
      .getByRole('button', { name: /^(Cancel|Close)$/ })
      .click();
    step(
      `${w}: Cancel leaves the items as they were`,
      !(await guide.getByRole('checkbox', { name: /^Choose:/ }).count()) &&
        /0?\s*1 of 36|1 of 36 done/.test(await guide.locator('h3').first().innerText()),
    );
    await guide.getByRole('button', { name: 'Tick several' }).click();
    for (let i = 0; i < 8; i++)
      await guide
        .getByRole('checkbox', { name: /^Choose: 02\.0[2-9]/ })
        .nth(i)
        .check();
    await guide.getByLabel('Note for the items').fill('SSM, MOF and KDN checked');
    await shot('03-tick-several');
    await guide.getByRole('button', { name: 'Tick 8 chosen' }).click();
    await p.waitForTimeout(1200);
    step(
      `${w}: 8 items ticked together`,
      /8 items ticked/.test(await p.innerText('body')) && /9 of 36/.test(await guide.locator('h3').first().innerText()),
    );
    step(
      `${w}: next step is now Start preparing, with the button in the bar`,
      /Next: Start preparing/.test(await next().innerText()) && (await next().getByRole('button', { name: 'Start preparing' }).isVisible()),
    );

    // ---- Paper library on an item: open and Cancel ----
    const g0301 = guide.locator('.list-item', { hasText: '04.01' }).first();
    await guide
      .locator('details', { hasText: '04 Kewangan' })
      .first()
      .evaluate((d) => {
        d.open = true;
      });
    await g0301.getByRole('button', { name: 'Use from paper library' }).click();
    await p.waitForTimeout(800);
    step(
      `${w}: Use from paper library opens the library choice`,
      /Tick with these papers|No papers in the library yet|not switched on/.test(await g0301.innerText()),
    );
    await g0301.getByRole('button', { name: /^(Cancel|Close)$/ }).click();
    step(
      `${w}: the library is not offered on an item that asks for no company paper`,
      !(await guide.locator('.list-item', { hasText: '04.05' }).first().getByRole('button', { name: 'Use from paper library' }).count()),
    );
    step(`${w}: Cancel closes the library choice`, !/Tick with these papers/.test(await g0301.innerText()));
    await noSideScroll('tender drawer');

    await next().getByRole('button', { name: 'Start preparing' }).click();
    await p.waitForTimeout(1200);
    step(`${w}: Start preparing from the bar`, /marked preparing/i.test(await p.innerText('body')));
    await openTender();
    step(
      `${w}: preparing: the next step counts the items left`,
      /Next: \d+ items left to fill · Admin team/.test(await next().innerText()),
    );

    // ---- Fill the rest by Tick several (guide and checklist), list and upload the file ----
    await next().getByRole('button', { name: 'Go there' }).click();
    await guide.getByRole('button', { name: 'Tick several' }).click();
    const boxes = guide.getByRole('checkbox', { name: /^Choose: / });
    const n = await boxes.count();
    for (let i = 0; i < n; i++) {
      const box = boxes.nth(i);
      const label = await box.getAttribute('aria-label');
      if (/04\.09|05\.01|05\.04/.test(label)) continue;
      await box.check();
    }
    await guide
      .locator('[data-tick-several]')
      .getByRole('button', { name: /^Tick \d+ chosen$/ })
      .click();
    await p.waitForTimeout(1200);
    const list = drawer().locator('[data-anchor="tender-checklist"]');
    if (await list.getByRole('button', { name: 'Tick several' }).count()) {
      await list.getByRole('button', { name: 'Tick several' }).click();
      const lb = list.getByRole('checkbox', { name: /^Choose: / });
      for (let i = 0; i < (await lb.count()); i++) await lb.nth(i).check();
      await list
        .locator('[data-tick-several]')
        .getByRole('button', { name: /^Tick \d+ chosen$/ })
        .click();
      await p.waitForTimeout(1200);
    } else {
      for (const c of await list.getByRole('checkbox', { name: /^Done: / }).all()) {
        await c.check();
        await p.waitForTimeout(600);
      }
    }
    const g0501 = guide.locator('.list-item', { hasText: '05.01' }).first();
    step(`${w}: 05.01 Prima checked once every checklist item is done`, (await g0501.innerText()).includes('Prima checked'));
    {
      const nt = await next().innerText();
      step(`${w}: next step is the bid files (${nt.split('\n')[0]})`, /Next: Bid files: 1 left/.test(nt));
    }
    await next().getByRole('button', { name: 'Go there' }).click();
    await p.waitForTimeout(500);
    await shot('04-files');
    await noSideScroll('bid files');

    // ---- Bid files: list the name, upload; Prima ticks 05.04 ----
    const files = drawer().locator('[data-anchor="tender-files"]');
    // The tender bot reads the brief's arahan and fills what is empty (MOF codes), showing the words it found.
    await files.locator('[data-bot-read]').click();
    await p.waitForTimeout(1200);
    step(
      `${w}: the bot fills from the papers`,
      /The bot filled .*mofCodes/.test(await p.innerText('body')) && /Tender bot read 1 paper/.test(await files.innerText()),
    );
    await files.getByRole('button', { name: /^What it found \(/ }).click();
    step(
      `${w}: what the bot found carries the paper's words`,
      /MOF codes: 220801/.test(await files.innerText()) && /kod bidang 220801/.test(await files.innerText()),
    );
    await files.getByRole('button', { name: 'Hide what it found' }).click();
    await files.getByRole('button', { name: 'List the file names' }).click();
    await files.getByLabel('Part of the bid').first().selectOption('HARGA');
    await files.getByLabel('File name the tender asks for').first().fill('Jadual Harga.pdf');
    await files.getByRole('button', { name: 'Save file names' }).click();
    await p.waitForTimeout(1000);
    await files.getByRole('button', { name: 'Upload', exact: true }).click();
    step(
      `${w}: the upload says Prima saves it under the tender's name`,
      /Prima saves it as Jadual Harga\.pdf/.test(await files.innerText()),
    );
    // Named anything on the computer: Prima saves it as the tender asks.
    const harga = join(S, 'scan 0001 final v2.pdf');
    writeFileSync(harga, pdfBytes(['Jadual harga']));
    await files.locator('input[type=file]').first().setInputFiles(harga);
    await p.waitForTimeout(800);
    await files.getByRole('button', { name: 'Save file' }).click();
    await p.waitForTimeout(1200);
    step(
      `${w}: the file is listed under the tender's name`,
      /Jadual Harga\.pdf/.test(await files.innerText()) && !/scan 0001/.test(await files.innerText()),
    );
    // The bot makes a file: Cancel first, then Guard strength from Prima's records, saved under the same name.
    await files.locator('[data-bot-file]').first().click();
    step(
      `${w}: the bot offers files from Prima's records and the library`,
      /Experience list/.test(await files.innerText()) && /Or a paper from the company library/.test(await files.innerText()),
    );
    await files.locator('[data-bot-file]').first().click();
    step(
      `${w}: Cancel closes the bot's choices`,
      !(await files
        .locator('[data-bot-pick]')
        .isVisible()
        .catch(() => false)),
    );
    await files.locator('[data-bot-file]').first().click();
    await files.locator('[data-bot-pick]').getByRole('button', { name: 'Guard strength' }).click();
    await p.waitForTimeout(1500);
    step(
      `${w}: the bot's file is marked for checking, under the asked name`,
      /Made by Prima, check it/.test(await files.innerText()) &&
        /Guard strength/.test(await files.innerText()) &&
        /Jadual Harga\.pdf/.test(await files.innerText()),
    );
    // Join: two PDFs chosen on Upload again become one file under the asked name.
    await files.getByRole('button', { name: 'Upload again' }).click();
    const j1 = join(S, 'harga bahagian 1.pdf');
    writeFileSync(j1, pdfBytes(['Harga bahagian 1']));
    const j2 = join(S, 'harga bahagian 2.pdf');
    writeFileSync(j2, pdfBytes(['Harga bahagian 2']));
    await files.locator('input[type=file]').first().setInputFiles(j1);
    await p.waitForTimeout(700);
    await files.locator('input[type=file]').first().setInputFiles(j2);
    await p.waitForTimeout(700);
    const joinBtn = files.getByRole('button', { name: 'Join 2 files and save' });
    step(`${w}: two PDFs offer Join 2 files and save`, await joinBtn.isVisible().catch(() => false));
    await joinBtn.click();
    await p.waitForTimeout(1500);
    step(
      `${w}: the joined file is kept under the asked name and says what it was joined from`,
      /joined from 2 files: harga bahagian 1\.pdf, harga bahagian 2\.pdf/.test(await files.innerText()) &&
        /Jadual Harga\.pdf/.test(await files.innerText()),
    );
    await shot('04b-joined');
    // Gather all bid files: one ZIP named by the tender number.
    const [dl] = await Promise.all([
      p.waitForEvent('download', { timeout: 10000 }).catch(() => null),
      files.locator('[data-gather]').click(),
    ]);
    const zipName = dl ? dl.suggestedFilename() : '';
    let zipOk = false;
    if (dl) {
      const zp = join(S, `${w}-${zipName}`);
      await dl.saveAs(zp);
      const z = readFileSync(zp).toString('latin1');
      zipOk = z.startsWith('PK') && z.includes('3 Harga/Jadual Harga.pdf') && z.includes('0 SENARAI FAIL - file list.txt');
    }
    step(
      `${w}: Gather all bid files downloads one ZIP with the envelope folders (${zipName})`,
      zipName === `${REF} bid files.zip` && zipOk,
    );
    step(
      `${w}: 05.04 Prima checked once the file is uploaded under its name`,
      (await guide.locator('.list-item', { hasText: '05.04' }).first().innerText()).includes('Prima checked'),
    );
    step(
      `${w}: next step goes to the company manager for the price`,
      /Next: Approve the final price \(04\.09\) · Company manager/.test(await next().innerText()),
    );

    // ---- The company manager approves the price, from Home ----
    await as('u-cm-sasa');
    await nav('Home');
    for (const more of await p.locator('.home-group > button[aria-expanded="false"]', { hasText: /^Tender \(/ }).all())
      if (await more.isVisible()) await more.click().catch(() => {});
    const priceLine = p.locator('button, .list-item', { hasText: `Approve the final price (04.09): ${TITLE}` }).first();
    step(`${w}: the manager's Home has the price approval line`, await priceLine.isVisible().catch(() => false));
    await priceLine.click();
    await p.waitForTimeout(2000);
    if (
      !(await next()
        .isVisible()
        .catch(() => false))
    ) {
      await nav('Tenders & quotes');
      await openTender();
    }
    const g0409 = guide.locator('.list-item', { hasText: '04.09' }).first();
    await guide
      .locator('details', { hasText: '04 Kewangan' })
      .first()
      .evaluate((d) => {
        d.open = true;
      });
    await g0409.getByRole('checkbox', { name: /^Done: 04\.09/ }).check();
    await p.waitForTimeout(1200);
    step(`${w}: next step: the preparer signs`, /Next: Sign as the preparer · Admin team/.test(await next().innerText()));

    // ---- Signatures ----
    await as('u-ae-sasa');
    await nav('Tenders & quotes');
    await openTender();
    await next().getByRole('button', { name: 'Go there' }).click();
    const sign = drawer().locator('[data-anchor="tender-sign"]');
    await sign.getByRole('button', { name: 'Sign as preparer' }).click();
    await p.waitForTimeout(1200);
    await as('u-cm-sasa');
    await nav('Tenders & quotes');
    await openTender();
    step(`${w}: next step: the manager signs`, /Next: Sign the bid · Company manager/.test(await next().innerText()));
    await sign.getByLabel('Check note').fill('All verified');
    await sign.getByRole('button', { name: 'Sign as company manager' }).click();
    await p.waitForTimeout(1200);

    // ---- The slip: receipt, time lodged, closing time ----
    await as('u-ae-sasa');
    await nav('Tenders & quotes');
    await openTender();
    step(
      `${w}: next step: lodge and record the slip`,
      /Next: Lodge the bid and record the slip · Admin team/.test(await next().innerText()),
    );
    await next().getByRole('button', { name: 'Go there' }).click();
    const slip = drawer().locator('[data-anchor="tender-slip"]');
    // ePerolehan helper: open in Edge, copy the tender number, the upload order.
    const ep = drawer().locator('[data-anchor="tender-eperolehan"]');
    step(
      `${w}: the ePerolehan helper opens the site in Edge`,
      (await ep.locator('[data-open-edge]').getAttribute('href')) === 'microsoft-edge:https://www.eperolehan.gov.my',
    );
    step(
      `${w}: the helper lists the files in upload order`,
      /1\. \[Harga\] Jadual Harga\.pdf/.test(await ep.innerText()) && /digital certificate/.test(await ep.innerText()),
    );
    await ep.locator('[data-copy="ref"]').click();
    await p.waitForTimeout(300);
    const clip = await p.evaluate(() => navigator.clipboard.readText()).catch(() => '');
    step(`${w}: Copy tender number copies it`, clip === REF && /Copied/.test(await ep.innerText()));
    await shot('05a-eperolehan');
    step(
      `${w}: the slip form gives the closing time`,
      /Closes .* at 12:00 \(no closing time on the tender record; Prima uses 12 noon\)/.test(await slip.innerText()),
    );
    const slipPath = join(S, 'Slip.pdf');
    writeFileSync(slipPath, pdfBytes(['Resit penghantaran']));
    await slip.locator('input[type=file]').first().setInputFiles(slipPath);
    await p.waitForTimeout(800);
    const rec = slip.getByRole('button', { name: 'Record submission' });
    step(`${w}: Record submission waits for the receipt number`, await rec.isDisabled());
    await slip.getByLabel('Receipt or transaction number').fill(`EP-UAT-${w}`);
    const good = await slip.getByLabel('Lodged at').inputValue();
    await slip.getByLabel('Lodged at').fill(`${closesOn}T13:00`);
    step(
      `${w}: a time after closing shows it is late and cannot be recorded`,
      /after the closing time/.test(await slip.innerText()) && (await rec.isDisabled()),
    );
    await slip.getByLabel('Lodged at').fill(good);
    await shot('05-slip');
    await rec.click();
    await p.waitForTimeout(1500);
    step(`${w}: submitted, slip kept`, /submitted\. Slip kept as proof/i.test(await p.innerText('body')));
    await p.waitForTimeout(800);
    step(
      `${w}: the record shows the receipt and the time lodged`,
      new RegExp(`Receipt EP-UAT-${w}`).test(await drawer().innerText()) && /Lodged /.test(await drawer().innerText()),
    );
    await noSideScroll('submitted tender');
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
