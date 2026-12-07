// Synthetic local UI regression. Never calls external providers or transmits worker records.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { openScreen } from './browser-nav.cjs';
const require = createRequire(import.meta.url),
  { generateDataset, myt } = require('../packages/core/dist');
if (process.env.CI_SYNTHETIC_BROWSER !== 'true' || !process.env.PLAYWRIGHT_MODULE) throw Error('Synthetic browser opt-in required');
const now = myt('2026-10-31', '12:00'),
  ds = generateDataset({ today: '2026-10-31', now, daysBack: 40 });
const worker = ds.people.find(
  (p) =>
    p.companyId === 'co-sasa' &&
    p.role === 'guard' &&
    p.nationality === 'NP' &&
    p.status === 'active' &&
    !ds.credentials.some((c) => c.personId === p.id && c.type === 'PLKS_PERMIT' && (!c.expiresOn || c.expiresOn >= '2026-10-31')),
);
assert(worker);
const site = ds.sites.find((s) => s.companyId === 'co-sasa');
const team = ds.finStatus.find((f) => f.companyId === 'co-sasa').team,
  fin = ds.users.find((u) => u.financeRole === 'leader' && u.financeTeam === team).id;
const html = await readFile(new URL('../apps/web/dist-demo/index.html', import.meta.url)),
  out = new URL('../artifacts/arrival-cash/', import.meta.url);
await mkdir(out, { recursive: true });
const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(html);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`,
  { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href),
  browser = await chromium.launch({ headless: true });
try {
  for (const width of [1440, 390]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.clock.setFixedTime(new Date(now));
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    let external = 0;
    await page.route('**/*', (r) => {
      const u = new URL(r.request().url());
      if (u.origin === origin) return r.continue();
      if (u.origin !== 'https://fonts.googleapis.com') external++;
      return r.abort();
    });
    const as = async (uid) => {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.goto(origin);
      await page.evaluate((u) => {
        localStorage.setItem('prima-demo-user', u);
        localStorage.setItem('prima-demo-all-staff', '1');
      }, uid);
      await page.reload();
      await page
        .getByRole('button', { name: /Saya setuju|I agree/ })
        .click({ timeout: 2500 })
        .catch(() => {});
      await page
        .getByRole('button', { name: 'EN', exact: true })
        .click({ timeout: 1000 })
        .catch(() => {});
      await openScreen(page, 'Arrival cash');
      await page.getByRole('heading', { name: 'Arrival cash advances', exact: true }).waitFor();
      await page.getByLabel('Arrival company', { exact: true }).selectOption('co-sasa');
      await page.setViewportSize({ width, height: 1000 });
    };
    const row = () => page.locator('article').filter({ has: page.getByRole('heading', { name: new RegExp(worker.name) }) });
    const file = async (tag) =>
      row()
        .getByLabel('Evidence (genuine receipt or review)')
        .setInputFiles({ name: tag + '.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\nSYNTHETIC ' + tag + '\n%%EOF') });
    await as('u-fwm-mgr');
    const form = page.locator('form').filter({ has: page.getByRole('heading', { name: 'New arrival request', exact: true }) });
    await form.getByLabel('Worker', { exact: true }).selectOption(worker.id);
    await form.getByLabel('Site', { exact: true }).selectOption(site.id);
    await form.getByLabel('Actual arrival date').fill('2026-10-01');
    await form.getByLabel('FWM recovery months').fill('3');
    await form.getByLabel('Unique request reference').fill('browser-arrival');
    await form.getByLabel('Amount (RM)').fill('120');
    await form.getByLabel('Purpose').fill('Synthetic food while awaiting PLKS');
    await form.getByLabel(/I checked recent/).check();
    await form.getByRole('button', { name: 'Submit request' }).click();
    await row()
      .getByText(/Awaiting CEO decision/)
      .waitFor();
    assert.match(await row().innerText(), /RM0.00 owed/);
    await as(fin);
    await row().getByLabel('Reviewed cap percentage').fill('30');
    await row().getByLabel('Effective month').fill('2026-10');
    await row().getByLabel('Expiry month').fill('2027-10');
    await row().getByLabel('Finance decision reference').fill('SYNTHETIC FINANCE');
    await row().getByLabel('Legal review reference').fill('SYNTHETIC ADVISER');
    await row().getByLabel('Reviewed arrival receivable account').fill('SYNTHETIC-ARRIVAL');
    await file('review');
    await row()
      .getByLabel(/I verified the evidence/)
      .check();
    await row().getByRole('button', { name: 'Record policy review' }).click();
    await row()
      .getByText(/Review recorded/)
      .waitFor();
    await as('u-fauzan');
    await row().getByLabel('Decision reason').fill('Synthetic CEO approval for exact amount');
    await row().getByRole('button', { name: 'Approve', exact: true }).click();
    await row()
      .getByText(/CEO approved/)
      .waitFor();
    assert.match(await row().innerText(), /RM0.00 owed/);
    await as('u-fwm-mgr');
    await row().getByLabel('Actual handover date').fill('2026-10-31');
    await row().getByLabel('Payment reference').fill('SYNTHETIC-HANDOVER');
    await file('receipt');
    await row()
      .getByLabel(/I verified the evidence/)
      .check();
    await row().getByRole('button', { name: 'Record handover with signed receipt' }).click();
    await row()
      .getByRole('heading', { name: new RegExp('RM120.00 owed') })
      .waitFor();
    await row().screenshot({ path: new URL(`arrival-${width}.png`, out).pathname });
    await as(fin);
    assert.match(await row().innerText(), /RM120.00 owed/);
    assert.match(await row().innerText(), /handover/);
    assert.deepEqual(errors, []);
    assert.equal(external, 0);
    await page.close();
    console.log(
      `PASS ${width}px: FWM request → Finance review → CEO decision → FWM genuine receipt handover → Finance debt and notices; no debt on approval, no external requests.`,
    );
  }
} finally {
  await browser.close();
  server.close();
}
