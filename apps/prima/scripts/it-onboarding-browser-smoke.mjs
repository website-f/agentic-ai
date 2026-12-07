// CI-only actual checklist component with synthetic callbacks; no API/provider writes.
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer } from 'vite';
if (process.env.CI_SYNTHETIC_BROWSER !== 'true' || !process.env.PLAYWRIGHT_MODULE) throw Error('Approved synthetic browser CI only');
const root = resolve(fileURLToPath(new URL('..', import.meta.url))),
  dir = await mkdtemp(resolve(root, '.onboarding-browser-'));
const harness = `import React,{useState}from'react';import{createRoot}from'react-dom/client';import{ItOnboardingStep}from'../apps/web/src/views/ItOnboardingStep';import'../apps/web/src/styles.css';const f=window.__steps={calls:[],release:null};function Fixture(){const[step,setStep]=useState({key:'close',label:'Record account closure evidence',doneAt:null,by:null,version:0}),[busy,setBusy]=useState(false);window.__stale=()=>setStep(s=>({...s,version:s.version+1}));return <ItOnboardingStep step={step} canTick={true} busy={busy} onSave={(done,evidence,version)=>{f.calls.push({done,evidence,version});setBusy(true);f.release=()=>{setStep(s=>({...s,doneAt:done?'2026-11-01T08:30:00Z':null,by:done?'Synthetic doer':null,evidenceRef:done?evidence:null,version:s.version+1}));setBusy(false)}}}/>};createRoot(document.getElementById('root')).render(<Fixture/>);`;
let server, browser;
try {
  await writeFile(
    resolve(dir, 'index.html'),
    '<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/main.tsx"></script></body></html>',
  );
  await writeFile(resolve(dir, 'main.tsx'), harness);
  server = await createServer({
    configFile: false,
    root: dir,
    cacheDir: resolve(dir, '.vite-cache'),
    optimizeDeps: {
      entries: [resolve(dir, 'main.tsx')],
      include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime'],
    },
    logLevel: 'error',
    esbuild: { jsx: 'automatic' },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [root] } },
  });
  await server.listen();
  await server.transformRequest('/main.tsx');
  await server.waitForRequestsIdle();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
  browser = await chromium.launch({ headless: true });
  for (const viewport of [
    { width: 1440, height: 1000 },
    { width: 390, height: 844 },
  ]) {
    const context = await browser.newContext({ viewport }),
      page = await context.newPage(),
      errors = [];
    let external = 0;
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (r) => {
      if (new URL(r.request().url()).origin === origin) return r.continue();
      external++;
      return r.abort();
    });
    await page.goto(origin);
    const record = page.getByRole('button', { name: 'Record step with evidence', exact: true });
    assert.equal(await record.isDisabled(), true);
    await page.getByLabel('Evidence reference / work comment', { exact: true }).fill('Synthetic closure reference');
    await record.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.__steps.calls.length === 1);
    assert.equal(await record.isDisabled(), true);
    assert.deepEqual(await page.evaluate(() => window.__steps.calls[0]), {
      done: true,
      evidence: 'Synthetic closure reference',
      version: 0,
    });
    await page.evaluate(() => window.__steps.release());
    await page.getByText('Staff-reported completion, not independently checked', { exact: false }).waitFor();
    await page.getByText('Evidence: Synthetic closure reference', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Discard draft and review current step', exact: true }).click();
    const reopen = page.getByRole('button', { name: 'Reopen recorded step', exact: true });
    assert.equal(await reopen.isDisabled(), true);
    await page.getByLabel('Reopening reason', { exact: true }).fill('Receipt needs correction');
    await reopen.click();
    await page.waitForFunction(() => window.__steps.calls.length === 2);
    assert.deepEqual(await page.evaluate(() => window.__steps.calls[1]), { done: false, evidence: 'Receipt needs correction', version: 1 });
    await page.evaluate(() => window.__steps.release());
    await page.getByRole('button', { name: 'Discard draft and review current step', exact: true }).click();
    await page.getByLabel('Evidence reference / work comment', { exact: true }).fill('Stale draft');
    await page.evaluate(() => window.__stale());
    await page.getByRole('alert').waitFor();
    assert.equal(await record.isDisabled(), true);
    assert.equal(await page.evaluate(() => window.__steps.calls.length), 2);
    assert.equal(external, 0);
    assert.deepEqual(errors, []);
    await context.close();
    console.log('ok checklist evidence, keyboard, busy, reopening and stale guard ' + viewport.width + 'px');
  }
} finally {
  await browser?.close();
  await server?.close();
  await rm(dir, { recursive: true, force: true });
}
