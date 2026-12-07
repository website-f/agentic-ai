// CI-only actual correction UI with synthetic transport; no provider/database access.
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer } from 'vite';
if (process.env.CI_SYNTHETIC_BROWSER !== 'true' || !process.env.PLAYWRIGHT_MODULE) throw Error('Approved synthetic browser CI only');
const root = resolve(fileURLToPath(new URL('..', import.meta.url))),
  dir = await mkdtemp(resolve(root, '.corrections-browser-'));
const harness = `
import React,{useState}from'react';import{createRoot}from'react-dom/client';import{ItCorrections}from'../apps/web/src/views/ItCorrections';import'../apps/web/src/styles.css';
const f=window.__correction={owner:'owner-a',calls:[],lose:false};
const fields={asset:{serial:'SYN-SERIAL',model:'Synthetic laptop',location:'Store',warrantyTo:null},system:{name:'Reviewed synthetic system',note:'Original note'},intake:{on:'2026-11-02',jobTitle:'Technician',personName:'Linked synthetic person'}};
const rows=()=>Object.entries(fields).map(([kind,values])=>({kind,id:kind+'-1',label:'Synthetic '+kind,expectedHash:'a'.repeat(64),version:0,canEdit:true,blockedReason:null,editableFields:kind==='asset'?Object.keys(values):kind==='system'?['note']:['on','jobTitle'],fields:values,cleanup:{entryOrigin:'manual',provenance:'unknown',archiveEligible:false,reasons:[],dependencyCompleteness:'unknown'}}));
window.__correctionCall=async(owner,action,input)=>{f.calls.push({owner,action,input});if(owner!==f.owner)throw Error('Account changed');if(action==='correctionBoard')return{serviceId:'it-manual',userId:owner,configuration:'ready',problems:[],scopeNotice:'Synthetic scoped records only',rows:owner==='owner-a'?rows():[]};const receipts=JSON.parse(sessionStorage.getItem('synthetic-corrections')||'{}');if(action==='manualReceipt')return receipts[owner+input.requestId]||{serviceId:'it-manual',userId:owner,kind:input.kind,found:false};if(!action.startsWith('correct'))throw Error('Unexpected action');const kind=action.slice(7).toLowerCase(),receipt={serviceId:'it-manual',userId:owner,requestId:input.requestId,kind,terminal:'committed',recordId:kind+'-1',version:1};receipts[owner+input.requestId]={...receipt,found:true};sessionStorage.setItem('synthetic-corrections',JSON.stringify(receipts));if(f.lose){f.lose=false;throw Error('Synthetic lost response')}return receipt;};
window.__correctionOwner=()=>f.owner;function Fixture(){const[mode,setMode]=useState('assets'),[revision,setRevision]=useState(0);window.__switchCorrectionOwner=()=>{f.owner='owner-b';setRevision(x=>x+1)};return <><nav>{['assets','systems','intake'].map(m=><button key={m} onClick={()=>setMode(m)}>{m}</button>)}</nav><ItCorrections key={mode} mode={mode}/><span hidden>{revision}</span></>};createRoot(document.getElementById('root')).render(<React.StrictMode><Fixture/></React.StrictMode>);
`;
let server, browser;
try {
  await writeFile(
    resolve(dir, 'index.html'),
    '<html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/main.tsx"></script></html>',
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
    plugins: [
      {
        name: 'correction-synthetic',
        enforce: 'pre',
        resolveId(id, from) {
          if (from?.endsWith('/views/ItCorrections.tsx') && id === '../App') return '\0fixture-app';
          if ((from?.endsWith('/views/ItCorrections.tsx') && id === '../api') || (from?.endsWith('/src/ui.tsx') && id === './api'))
            return '\0fixture-api';
        },
        load(id) {
          if (id === '\0fixture-app') return 'export const useApp=()=>({me:{user:{id:window.__correctionOwner()}}});';
          if (id === '\0fixture-api')
            return 'export class ApiError extends Error{};export const api={itManualAct:(...a)=>window.__correctionCall(...a)};';
        },
      },
    ],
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
      const u = new URL(r.request().url());
      if (u.origin === origin && !u.pathname.startsWith('/api/')) return r.continue();
      external++;
      return r.abort();
    });
    await page.goto(origin);
    const open = () => page.getByRole('button', { name: 'Review descriptive correction', exact: true }).click(),
      save = () => page.getByRole('button', { name: 'Save audited correction', exact: true }),
      confirm = () => page.getByRole('checkbox').check(),
      reason = () => page.getByLabel('Correction reason / evidence comment').fill('Synthetic evidence correction'),
      writes = () =>
        page.evaluate(() => window.__correction.calls.filter((x) => x.action.startsWith('correct') && x.action !== 'correctionBoard'));
    await open();
    await page.getByLabel('Model (empty means unknown)', { exact: true }).fill('Unsaved model');
    await page.getByRole('button', { name: 'Cancel unsaved correction', exact: true }).click();
    assert.equal((await writes()).length, 0);
    await open();
    await page.getByLabel('Model (empty means unknown)', { exact: true }).fill('Corrected model');
    await reason();
    await confirm();
    await page.getByLabel('Location (empty means unknown)', { exact: true }).fill('New store');
    assert.equal(await save().isDisabled(), true);
    await confirm();
    await save().focus();
    await page.keyboard.press('Enter');
    await page.getByText('Descriptive correction saved in Prima only.', { exact: false }).waitFor();
    let calls = await writes();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].action, 'correctAsset');
    assert.equal(calls[0].input.model, 'Corrected model');
    assert.equal(calls[0].input.expectedHash, 'a'.repeat(64));
    await page.getByRole('button', { name: 'Back to corrected records', exact: true }).click();
    await page.getByRole('button', { name: 'systems', exact: true }).click();
    await open();
    assert.equal(await page.getByLabel('System name', { exact: true }).count(), 0);
    await page.getByLabel('Descriptive system note', { exact: true }).fill('Corrected note');
    await reason();
    await confirm();
    await save().click();
    await page.getByText('Descriptive correction saved in Prima only.', { exact: false }).waitFor();
    calls = await writes();
    assert.equal(calls.at(-1).input.name, 'Reviewed synthetic system');
    await page.getByRole('button', { name: 'Back to corrected records', exact: true }).click();
    await page.getByRole('button', { name: 'intake', exact: true }).click();
    await open();
    assert.equal(await page.getByLabel('Unlinked person display name', { exact: true }).count(), 0);
    await page.getByLabel('Job title', { exact: true }).fill('Corrected technician');
    await reason();
    await confirm();
    await page.evaluate(() => (window.__correction.lose = true));
    await save().click();
    await page.getByRole('button', { name: 'Check correction receipt', exact: true }).last().waitFor();
    calls = await writes();
    assert.equal(calls.at(-1).input.personName, 'Linked synthetic person');
    await page.reload();
    await page.getByRole('button', { name: 'Check correction receipt', exact: true }).click();
    await page.getByRole('button', { name: 'Reload corrected records', exact: true }).waitFor();
    assert.equal((await writes()).length, 0, 'Recovery must not submit a new correction');
    await page.getByRole('button', { name: 'Reload corrected records', exact: true }).click();
    await open();
    await page.evaluate(() => window.__switchCorrectionOwner());
    await page.getByText('No records are available for correction in your current scope.', { exact: true }).waitFor();
    assert.equal(await page.getByLabel('Model (empty means unknown)', { exact: true }).count(), 0);
    assert.equal(external, 0);
    assert.deepEqual(errors, []);
    await context.close();
    console.log(
      'ok descriptive corrections, immutable fields, keyboard, cancel, confirmation reset, recovery and owner isolation ' +
        viewport.width +
        'px',
    );
  }
} finally {
  await browser?.close();
  await server?.close();
  await rm(dir, { recursive: true, force: true });
}
