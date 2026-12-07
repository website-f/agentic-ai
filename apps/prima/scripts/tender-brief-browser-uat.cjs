// Synthetic browser UAT of the tender watcher and the Director Office's tender brief (Fauzan, 1 Dec 2026: "Test from
// every angle and every button before we proceed") on the demo build (no backend, no real data, no outside site).
// Run: npm run demo:build, then node scripts/tender-brief-browser-uat.cjs <screenshot-dir>
//
// Director Office: adds a site, changes its pages, allows the watcher, records a check; one watcher run (as its own
// system sign-in, the way the server records it) lists two notices with their papers; drops one, records the other,
// which starts the brief already drafted; keys in the facts (wrong ones refused), checks the checklist, adds a paper,
// shares it. Companies: one enters, one says why not, one sees nothing before sharing. Every Cancel is pressed too.
const { createServer } = require('node:http');
const { readFileSync, mkdirSync, writeFileSync } = require('node:fs');
const { resolve, join } = require('node:path');
const { deflateSync } = require('node:zlib');
const { chromium } = require('playwright');
const S = require('./browser-shots.cjs').shotDir('tender-brief');
mkdirSync(S, { recursive: true });
const html = readFileSync(resolve(__dirname, '../apps/web/dist-demo/index.html'));
let failed = 0;
const step = (name, ok) => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
};

function pdfBytes(lines) {
  const content = deflateSync(
    Buffer.from(lines.map((l, i) => `BT /F1 12 Tf 20 ${700 - i * 14} Td (${l.replace(/[()\\]/g, (c) => `\\${c}`)}) Tj ET`).join('\n')),
  );
  return Buffer.concat([
    Buffer.from(
      `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/Contents 4 0 R>>endobj\n4 0 obj<</Length ${content.length}/Filter/FlateDecode>>stream\n`,
    ),
    content,
    Buffer.from('\nendstream\nendobj\ntrailer<</Root 1 0 R>>\n%%EOF'),
  ]);
}
const ARAHAN = [
  'Petender hendaklah berdaftar dengan MOF kod bidang 222301.',
  'Sijil keahlian PPKKM yang sah hendaklah dilampirkan.',
  'Penyata bank enam (6) bulan terkini.',
  'Lawatan tapak adalah wajib.',
];
const PINDAAN = ['Pindaan: tarikh tutup dilanjutkan.', 'Salinan sijil SSM hendaklah disahkan.'];
const pindaanPath = join(S, 'Pindaan-1.pdf');
writeFileSync(pindaanPath, pdfBytes(PINDAAN));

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
    const body = () => p.innerText('body');
    const click = async (scope, name) => {
      await scope
        .getByRole('button', { name: name === 'Cancel' ? /^(Cancel|Close)$/ : name, exact: true })
        .first()
        .click();
      await p.waitForTimeout(700);
    };
    const shot = (n) => p.screenshot({ path: `${S}/${w}-${n}.png`, fullPage: false });
    const noSideScroll = async (label) =>
      step(`${w}: ${label}: no sideways scrolling`, await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    const BUYER = `Majlis Ujian ${w} (mock)`;
    const sitesPanel = () => p.locator('section.panel', { has: p.getByRole('heading', { name: 'Sites to check for tenders' }) });
    const site = () => sitesPanel().locator('.list-item', { hasText: BUYER }).first();

    // ---- Director Office: the tender sites ----
    await as('u-pwvsb-doa');
    await nav('Director Office');
    await p.getByRole('heading', { name: 'Sites to check for tenders' }).waitFor({ timeout: 15000 });
    const sites = p.locator('section.panel', { has: p.getByRole('heading', { name: 'Sites to check for tenders' }) });
    await click(sites, 'Add a site');
    await click(sites, 'Cancel');
    step(`${w}: Add a site, Cancel closes the form`, !(await sites.getByText('Buyer or portal').count()));
    await click(sites, 'Add a site');
    await sites.locator('label.field', { hasText: 'Buyer or portal' }).locator('input').fill(BUYER);
    await sites.locator('label.field', { hasText: 'Web addresses' }).locator('textarea').fill('https://tender.example.gov.my/iklan');
    await click(sites, 'Add');
    step(`${w}: the new site is listed`, (await site().count()) === 1);
    await site().scrollIntoViewIfNeeded();
    await shot('01-site-added');

    await click(site(), 'Change pages');
    await click(site(), 'Cancel');
    await click(site(), 'Change pages');
    await site().locator('textarea').fill('https://tender.example.gov.my/iklan\nhttps://tender.example.gov.my/sebutharga');
    await click(site(), 'Save pages');
    step(`${w}: Change pages saves a second page`, /sebutharga/.test(await site().innerText()));

    await click(site(), 'Let the watcher read this site');
    await click(site(), 'Cancel');
    await click(site(), 'Let the watcher read this site');
    await site().locator('input').last().fill('Terms of use page read 1 Dec: no ban on reading public notices');
    await click(site(), 'Allow');
    step(`${w}: the watcher is allowed on the site`, /Read by the watcher daily/.test(await site().innerText()));
    // A page on another site: the site's terms must be read again.
    await click(site(), 'Change pages');
    await site()
      .locator('textarea')
      .fill('https://tender.example.gov.my/iklan\nhttps://tender.example.gov.my/sebutharga\nhttps://other.example.com/tender');
    await click(site(), 'Save pages');
    step(
      `${w}: a page on a new site takes the watcher's permission away`,
      !/Read by the watcher daily/.test(await site().innerText()) && /Let the watcher read this site/.test(await site().innerText()),
    );
    await click(site(), 'Change pages');
    await site().locator('textarea').fill('https://tender.example.gov.my/iklan\nhttps://tender.example.gov.my/sebutharga');
    await click(site(), 'Save pages');
    await click(site(), 'Let the watcher read this site');
    await site().locator('input').last().fill('Terms read again 1 Dec: no ban');
    await click(site(), 'Allow');
    step(`${w}: allowed again after the terms are read again`, /Read by the watcher daily/.test(await site().innerText()));

    await click(site(), 'Record a check');
    await click(site(), 'Cancel');
    await click(site(), 'Record a check');
    await site().locator('textarea').fill('Iklan page read; 2 guarding notices seen (mock)');
    await click(site(), 'Save check');
    step(`${w}: Record a check saves the check`, /2 guarding notices seen/.test(await site().innerText()));
    await shot('02-site-allowed-checked');

    // ---- One watcher run, as its own system sign-in (the server's daily run) ----
    const ref1 = `UJ/${w}/01`,
      ref2 = `UJ/${w}/02`;
    await p.evaluate(
      ({ buyer, ref1, ref2, arahan }) => {
        const log = JSON.parse(localStorage.getItem('prima-demo-log-v1') || '[]');
        const add = [...log].reverse().find((c) => c.op === 'addTenderSource' && JSON.stringify(c.args).includes(buyer));
        const last = log[log.length - 1];
        log.push({
          day: last.day,
          at: last.at,
          userId: 'u-tender-watcher',
          op: 'recordTenderWatch',
          args: [
            add.made,
            {
              pages: [
                { url: 'https://tender.example.gov.my/iklan', outcome: 'READ', note: '' },
                { url: 'https://tender.example.gov.my/sebutharga', outcome: 'READ', note: '' },
              ],
              finds: [
                {
                  key: 'k1-' + ref1,
                  title: 'Perkhidmatan kawalan keselamatan, Zon Ujian (mock)',
                  ref: ref1,
                  closesOn: '2026-12-28',
                  link: 'https://tender.example.gov.my/notis/1',
                  word: 'kawalan keselamatan',
                  docs: [
                    { name: 'Arahan kepada petender', url: 'https://tender.example.gov.my/doc/arahan.pdf' },
                    { name: 'Jadual harga', url: 'https://tender.example.gov.my/doc/harga.xlsx' },
                  ],
                  papers: [
                    { name: 'Arahan kepada petender', url: 'https://tender.example.gov.my/doc/arahan.pdf', text: arahan.join('\n') },
                  ],
                },
                {
                  key: 'k2-' + ref2,
                  title: 'Perkhidmatan pembersihan bangunan (mock)',
                  ref: ref2,
                  closesOn: '2026-12-20',
                  link: 'https://tender.example.gov.my/notis/2',
                  word: 'perkhidmatan',
                },
              ],
            },
          ],
        });
        localStorage.setItem('prima-demo-log-v1', JSON.stringify(log));
      },
      { buyer: BUYER, ref1, ref2, arahan: ARAHAN },
    );
    await as('u-pwvsb-doa');
    await nav('Director Office');
    await site().waitFor({ timeout: 15000 });
    await site().scrollIntoViewIfNeeded();
    const siteText = await site().innerText();
    step(`${w}: the watcher's run is shown on the site`, /Last run .*2 of 2 page\(s\) read, 2 new/.test(siteText));
    step(
      `${w}: each find shows the documents the watcher found`,
      /Documents the watcher found on the notice/.test(siteText) && /Jadual harga/.test(siteText),
    );
    step(
      `${w}: the papers the watcher read are shown, never their text`,
      /Papers the watcher read: Arahan kepada petender/.test(siteText) && !/Penyata bank/.test(siteText),
    );
    await shot('03-watcher-finds');
    await noSideScroll('tender sites with finds');

    const find2 = site().locator('div.small', { hasText: 'Found by the watcher' }).filter({ hasText: 'pembersihan bangunan' }).first();
    await click(find2, 'Not for us');
    await click(find2, 'Cancel');
    await click(find2, 'Not for us');
    await find2.locator('input').fill('Cleaning only, not guarding');
    await click(find2, 'Drop it');
    await click(site(), 'Answered finds (1)');
    step(
      `${w}: the dropped find moves to answered with its reason`,
      /Not for us: Perkhidmatan pembersihan bangunan \(mock\)/.test(await site().innerText()) &&
        /Cleaning only/.test(await site().innerText()),
    );
    await click(site(), 'Hide answered finds');

    const find1 = site().locator('div.small', { hasText: 'Found by the watcher' }).filter({ hasText: 'Zon Ujian' }).first();
    await click(find1, 'Record as opportunity');
    await click(find1, 'Cancel');
    await click(find1, 'Record as opportunity');
    await click(find1, 'Record');
    step(
      `${w}: the recorded find is answered`,
      /Answered finds \(2\)/.test(await site().innerText()) && !/Record as opportunity/.test(await site().innerText()),
    );

    // ---- The opportunity starts with the brief drafted from the watcher's paper ----
    const opp = () =>
      p
        .locator('section.panel', { has: p.getByRole('heading', { name: 'Tenders and quotations found (peluang)' }) })
        .locator('.list-item', { hasText: ref1 })
        .first();
    await opp().scrollIntoViewIfNeeded();
    let t = await opp().innerText();
    step(
      `${w}: the opportunity lists where to get the tender papers`,
      /Where to get the tender papers/.test(t) && /Notice/.test(t) && /Jadual harga/.test(t),
    );
    step(
      `${w}: the brief is already drafted from the arahan the watcher read`,
      /Not shared yet/.test(t) && /MOF/i.test(t) && /Papers read: Arahan kepada petender/.test(t),
    );
    step(`${w}: our tender guide is shown with the brief`, /Our tender guide \(Panduan Kerja Tender\)/.test(t));
    step(`${w}: sharing waits for the check`, !(await opp().getByRole('button', { name: 'Share with every company' }).count()));
    await shot('04-brief-drafted');

    // Facts: a floor above the ceiling is refused; then the right facts.
    await click(opp(), 'Key in the tender facts (budget, ceiling and floor price)');
    await click(opp(), 'Cancel');
    await click(opp(), 'Key in the tender facts (budget, ceiling and floor price)');
    const fact = (label) => opp().locator('label', { hasText: label }).locator('input').first();
    await fact("Buyer's budget for the whole term (RM)").fill('1200000');
    await fact('Where the budget is in the papers').fill('Iklan, perenggan 3');
    await fact('Ceiling price given by the tender').fill('2500');
    await fact('Floor price given by the tender').fill('2600');
    await fact('Contract months').fill('24');
    await fact('Day posts').fill('4');
    await fact('Night posts').fill('4');
    await fact('MOF codes (6 digits, comma between)').fill('222301');
    await click(opp(), 'Save facts');
    step(
      `${w}: a floor price above the ceiling is refused`,
      /floor/i.test(await opp().innerText()) && (await opp().getByRole('button', { name: 'Save facts' }).count()) === 1,
    );
    await fact('MOF codes (6 digits, comma between)').fill('2223');
    await fact('Floor price given by the tender').fill('2100');
    await click(opp(), 'Save facts');
    step(
      `${w}: a MOF code that is not 6 digits is refused`,
      (await opp().getByRole('button', { name: 'Save facts' }).count()) === 1 && /6 digits; check 2223/.test(await opp().innerText()),
    );
    await fact('MOF codes (6 digits, comma between)').fill('222301');
    await opp().locator('label', { hasText: 'Site visit is mandatory' }).locator('input').check();
    await opp().locator('label', { hasText: 'Site visit date' }).locator('input').fill('2026-12-10');
    await click(opp(), 'Save facts');
    t = await opp().innerText();
    step(
      `${w}: the facts show the buyer's figures and the sums`,
      /Buyer's budget RM1,200,000 for 24 months/.test(t) &&
        /about RM50,000 a month/.test(t) &&
        /Ceiling price RM2,500/.test(t) &&
        /Floor price RM2,100/.test(t) &&
        /about 10 guards/.test(t) &&
        /site visit .*\(mandatory\)/.test(t),
    );
    step(`${w}: the brief says each company prices its own bid`, /Each company works out its own price for its bid/.test(t));
    await click(opp(), 'Change the tender facts');
    await click(opp(), 'Cancel');

    // Add a paper (the PINDAAN) through the paper picker.
    await click(opp(), 'Add tender papers');
    await click(opp(), 'Cancel');
    await click(opp(), 'Add tender papers');
    await opp().locator('select').first().selectOption('PINDAAN');
    await opp().locator('input[type=file]').first().setInputFiles(pindaanPath);
    await p.waitForTimeout(1200);
    await click(opp(), 'Read the papers');
    t = await opp().innerText();
    step(`${w}: the added paper is read into the brief`, /Pindaan-1\.pdf/.test(t));

    // Check the checklist: remove one, add one, a note under 3 letters keeps the button off.
    const first = opp().locator('ol li').first();
    const firstLabel = (await first.locator('strong').innerText()).trim();
    await first.locator('input[type=checkbox]').check();
    await opp().locator('label', { hasText: 'Add a missing item (optional)' }).locator('input').fill(`Slip lawatan tapak ${w}`);
    await opp().locator('label', { hasText: 'Note on your check' }).locator('input').fill('ok');
    step(
      `${w}: Save my check stays off for a note under 3 letters`,
      await opp().getByRole('button', { name: 'Save my check' }).isDisabled(),
    );
    await opp().locator('label', { hasText: 'Note on your check' }).locator('input').fill('Checked line by line against the arahan');
    await click(opp(), 'Save my check');
    t = await opp().innerText();
    step(
      `${w}: the check is saved: item removed, item added, who checked`,
      !t.includes(firstLabel) && t.includes(`Slip lawatan tapak ${w}`) && /Checked by .*Checked line by line/.test(t),
    );
    await shot('05-brief-checked');

    // ---- A company before sharing sees no brief ----
    await as('u-ae-arsh');
    await nav('Tenders & quotes');
    await p.locator('.list-item', { hasText: ref1 }).first().waitFor({ timeout: 15000 });
    t = await p.locator('.list-item', { hasText: ref1 }).first().innerText();
    step(`${w}: before sharing a company sees no brief`, !/Tender brief/.test(t) && !/Checked line by line/.test(t));

    // ---- Share ----
    await as('u-pwvsb-doa');
    await nav('Director Office');
    await opp().waitFor({ timeout: 15000 });
    await opp().scrollIntoViewIfNeeded();
    await opp().locator('label', { hasText: 'Note to every company (optional)' }).locator('input').fill('Lawatan tapak wajib 10 Dis');
    await click(opp(), 'Share with every company');
    t = await opp().innerText();
    step(
      `${w}: shared with every company, and fixed after sharing`,
      /Shared with every company/.test(t) && !/Add tender papers|Save my check|Change the tender facts/.test(t),
    );
    step(`${w}: the answered count starts at 0`, /0 of \d+ companies answered/.test(t));
    await shot('06-brief-shared');

    // ---- Companies answer ----
    await as('u-cm-sasa');
    const home = await body();
    step(`${w}: the company's home says a tender is waiting for its answer`, /from the Director Office: enter or not/.test(home));
    await nav('Tenders & quotes');
    const cOpp = () => p.locator('.list-item', { hasText: ref1 }).first();
    await cOpp().waitFor({ timeout: 15000 });
    await cOpp().scrollIntoViewIfNeeded();
    t = await cOpp().innerText();
    step(
      `${w}: the company is told only about its own answer`,
      /Your company has not answered yet/.test(t) && !/No company entering yet/.test(t),
    );
    step(
      `${w}: the company sees the same brief, facts and note`,
      /Shared with every company/.test(t) &&
        /Ceiling price RM2,500/.test(t) &&
        /Note to companies: Lawatan tapak wajib/.test(t) &&
        t.includes(`Slip lawatan tapak ${w}`),
    );
    step(
      `${w}: the company cannot change the brief`,
      !(await cOpp().locator('input[type=checkbox]').count()) && !/Save my check|Add tender papers/.test(t),
    );
    await shot('07-company-sees-brief');
    await noSideScroll('company tender list');
    await click(cOpp(), 'We are entering this');
    t = await cOpp().innerText();
    step(`${w}: the company is entered`, /own entry/.test(t));

    await as('u-ae-arsh');
    await nav('Tenders & quotes');
    await cOpp().waitFor({ timeout: 15000 });
    await cOpp().scrollIntoViewIfNeeded();
    await click(cOpp(), 'We are not entering');
    await click(cOpp(), 'Cancel');
    await click(cOpp(), 'We are not entering');
    await cOpp().locator('input').last().fill('no');
    step(
      `${w}: Send answer stays off for a reason under 3 letters`,
      await cOpp().getByRole('button', { name: 'Send answer' }).isDisabled(),
    );
    await cOpp().locator('input').last().fill('Outside our licence area');
    await click(cOpp(), 'Send answer');
    t = await cOpp().innerText();
    // It may still change its mind and enter before closing (entering clears the "not entering" answer).
    step(
      `${w}: the company's answer is shown and it is not asked again`,
      /not entering \(Outside our licence area\)/.test(t) && !(await cOpp().getByRole('button', { name: 'We are not entering' }).count()),
    );
    await shot('08-company-not-entering');

    // ---- The Director Office sees every answer ----
    await as('u-pwvsb-doa');
    await nav('Director Office');
    await opp().waitFor({ timeout: 15000 });
    await opp().scrollIntoViewIfNeeded();
    t = await opp().innerText();
    step(
      `${w}: the Director Office sees who entered and who said no, with the reason`,
      /own entry/.test(t) && /not entering \(Outside our licence area\)/.test(t) && /2 of \d+ companies answered/.test(t),
    );
    await shot('09-doa-sees-answers');

    // ---- Record what was found by hand, stop the watcher, stop and watch again ----
    const opps = p.locator('section.panel', { has: p.getByRole('heading', { name: 'Tenders and quotations found (peluang)' }) });
    await click(opps, 'Record what was found');
    await click(opps, 'Cancel');
    await click(opps, 'Record what was found');
    await opps.locator('label.field', { hasText: 'Title' }).locator('input').fill(`Kawalan tapak manual ${w} (mock)`);
    await opps.locator('label.field', { hasText: 'Buyer or client' }).locator('input').fill('Syarikat Ujian (mock)');
    await opps.locator('label.field', { hasText: 'Closes on' }).locator('input').fill('2026-12-30');
    await opps.locator('label.field', { hasText: 'Where found' }).locator('input').fill('Newspaper');
    await click(opps, 'Save');
    step(`${w}: a tender recorded by hand is listed with an empty brief to start`, /Kawalan tapak manual/.test(await opps.innerText()));
    await site().scrollIntoViewIfNeeded();
    await click(site(), 'Stop the watcher here');
    step(`${w}: Stop the watcher here takes the permission away`, /Let the watcher read this site/.test(await site().innerText()));
    await click(site(), 'Stop watching');
    await click(sites, 'Show sites no longer watched');
    step(`${w}: a site no longer watched is shown on request`, /Not watched/.test(await site().innerText()));
    await click(site(), 'Watch again');
    step(`${w}: Watch again puts the site back`, !/Not watched/.test(await site().innerText()));
    await shot('10-site-stopped-and-back');

    step(`${w}: no page errors`, errors.length === 0);
    if (errors.length) console.log(errors.slice(0, 5).join('\n'));
    await ctx.close();
  }
  await b.close();
  server.close();
  console.log(failed ? `${failed} step(s) failed` : 'All steps passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
