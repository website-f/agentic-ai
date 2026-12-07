// CI-only synthetic Drawer lifecycle. No API/provider data or credentials.
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer } from 'vite';
if (process.env.CI_SYNTHETIC_BROWSER !== 'true' || !process.env.PLAYWRIGHT_MODULE)
  throw Error('CI synthetic browser tooling is required; no browser is installed here.');
const root = resolve(fileURLToPath(new URL('..', import.meta.url))),
  dir = await mkdtemp(resolve(root, '.drawer-browser-'));
let server, browser;
const diagnostics = [];
try {
  await writeFile(
    resolve(dir, 'index.html'),
    '<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/main.tsx"></script></body></html>',
  );
  await writeFile(
    resolve(dir, 'main.tsx'),
    `import React,{useState}from'react';import{createRoot}from'react-dom/client';import{Drawer}from'../apps/web/src/ui';import '../apps/web/src/styles.css';function Fixture(){const[outer,setOuter]=useState(false),[inner,setInner]=useState(false),[value,setValue]=useState('');return <><button onClick={()=>setOuter(true)}>Open synthetic job</button>{outer&&<Drawer title="Synthetic job" onClose={()=>setOuter(false)}><label>Job note<input aria-label="Job note" value={value} onChange={e=>setValue(e.target.value)}/></label><button onClick={()=>setInner(true)}>Open nested review</button>{inner&&<Drawer title="Nested review" onClose={()=>setInner(false)}><button>Nested action</button></Drawer>}</Drawer>}</>;}createRoot(document.getElementById('root')).render(<React.StrictMode><Fixture/></React.StrictMode>);`,
  );
  server = await createServer({
    configFile: false,
    root: dir,
    cacheDir: resolve(dir, '.vite-cache'),
    optimizeDeps: {
      entries: [resolve(dir, 'main.tsx')],
      include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime'],
    },
    esbuild: { jsx: 'automatic' },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [root] } },
    plugins: [
      {
        name: 'no-real-api',
        enforce: 'pre',
        resolveId(id, importer) {
          if (id === './api' && importer?.endsWith('/src/ui.tsx')) return '\0drawer-api';
        },
        load(id) {
          if (id === '\0drawer-api') return 'export class ApiError extends Error{};export const api={};';
        },
      },
    ],
  });
  await server.listen();
  const transformed = await server.transformRequest('/main.tsx');
  assert.ok(transformed?.code.includes('Open synthetic job'), 'Synthetic fixture must transform before browser navigation');
  await server.waitForRequestsIdle();
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
  browser = await chromium.launch({ headless: true });
  for (const viewport of [
    { width: 1440, height: 1000 },
    { width: 390, height: 844 },
  ]) {
    const page = await browser.newPage({ viewport }),
      errors = [];
    let outside = 0;
    page.on('pageerror', (e) => {
      errors.push(e.message);
      diagnostics.push({ kind: 'pageerror', width: viewport.width, message: e.message });
    });
    page.on('console', (m) => {
      if (m.type() === 'error') diagnostics.push({ kind: 'console', width: viewport.width, message: m.text() });
    });
    page.on('requestfailed', (r) =>
      diagnostics.push({ kind: 'requestfailed', width: viewport.width, url: r.url(), failure: r.failure()?.errorText }),
    );
    page.on('response', (r) => {
      if (r.status() >= 400) diagnostics.push({ kind: 'http', width: viewport.width, status: r.status(), url: r.url() });
    });
    await page.route('**/*', (r) => {
      const u = new URL(r.request().url());
      if (u.origin === origin && !u.pathname.startsWith('/api/')) return r.continue();
      outside++;
      return r.abort();
    });
    await page.goto(origin);
    const opener = page.getByRole('button', { name: 'Open synthetic job' });
    await opener.click();
    const outer = page.getByRole('dialog', { name: 'Synthetic job', exact: true });
    await outer.waitFor();
    assert.equal(await outer.evaluate((el) => document.activeElement === el), true);
    const note = outer.getByLabel('Job note');
    await note.fill('Synthetic work note');
    assert.equal(await note.evaluate((el) => document.activeElement === el), true, 'Inline close callback rerender must not reset focus');
    const nested = outer.getByRole('button', { name: 'Open nested review' });
    await nested.click();
    const inner = page.getByRole('dialog', { name: 'Nested review', exact: true });
    await inner.waitFor();
    assert.equal(await inner.evaluate((el) => document.activeElement === el), true);
    await page.keyboard.press('Escape');
    await inner.waitFor({ state: 'detached' });
    assert.equal(await outer.count(), 1);
    assert.equal(await nested.evaluate((el) => document.activeElement === el), true);
    await page.keyboard.press('Escape');
    await outer.waitFor({ state: 'detached' });
    assert.equal(await opener.evaluate((el) => document.activeElement === el), true);
    await opener.click();
    await outer.getByRole('button', { name: 'Close', exact: true }).click();
    await outer.waitFor({ state: 'detached' });
    assert.equal(await opener.evaluate((el) => document.activeElement === el), true);
    assert.equal(outside, 0);
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log('Drawer title, focus lifecycle, nested Escape and restoration passed at desktop/mobile widths. Focus trap not claimed.');
} catch (error) {
  for (const context of browser?.contexts() ?? [])
    for (const page of context.pages()) {
      try {
        diagnostics.push({ kind: 'page-snapshot', url: page.url(), body: (await page.locator('body').innerText()).slice(0, 4000) });
      } catch {
        diagnostics.push({ kind: 'page-snapshot-unavailable' });
      }
    }
  console.error('Synthetic Drawer startup/failure diagnostics', JSON.stringify(diagnostics));
  throw error;
} finally {
  await browser?.close();
  await server?.close();
  await rm(dir, { recursive: true, force: true });
}
