// CI-only actual cleanup panel/session with synthetic evidence. No SQL, live archive or provider calls.
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer } from 'vite';
if (process.env.CI_SYNTHETIC_BROWSER !== 'true' || !process.env.PLAYWRIGHT_MODULE)
  throw Error('Existing synthetic CI browser tooling required; no local fallback.');
const root = resolve(fileURLToPath(new URL('..', import.meta.url))),
  dir = await mkdtemp(resolve(root, '.cleanup-browser-'));
let server, browser;
const apiCode = `export class ApiError extends Error{};const f=window.__cleanupFixture={owner:'author',writes:[],receipts:{},drop:true,record:{kind:'system',id:'s1',label:'Synthetic training system',recordHash:'a'.repeat(64),archived:false,archiveVersion:0,provenance:'unknown',canNominate:true,blockedReasons:[],dependencyCompleteness:'complete'},nomination:null};export const api={itCleanupAct:async(owner,action,i)=>{if(owner!==f.owner)throw Error('Synthetic account changed');if(action==='cleanupBoard'){const r=structuredClone(f.record);r.canNominate=owner==='author'&&!f.nomination;const n=f.nomination?structuredClone(f.nomination):null;if(n){n.canDecide=owner==='lead'&&['pending','held'].includes(n.status);n.canArchive=n.canDecide;n.canRestore=owner==='lead'&&n.status==='archived'}return{serviceId:'it-cleanup',userId:owner,configuration:'ready',problems:[],scopeNotice:'Synthetic scoped records',records:owner==='other'?[]:[r],nominations:owner==='other'||!n?[]:[n]}}if(action==='cleanupReceipt')return f.receipts[i.requestId]??{serviceId:'it-cleanup',userId:owner,requestId:i.requestId,kind:i.kind,found:false,terminal:null};const kind={cleanupNominate:'nominate',cleanupDecide:'decide',cleanupRestore:'restore'}[action];if(!kind)throw Error('Unsupported synthetic action');if(f.receipts[i.requestId])return f.receipts[i.requestId];f.writes.push({owner,action,input:i});if(kind==='nominate'){if(owner!=='author')throw Error('Wrong synthetic nominator');f.nomination={id:'n1',kind:'system',recordId:'s1',companyId:'co1',recordHash:f.record.recordHash,creatorId:'creator',originSummary:i.originSummary,originProof:i.originProof,nominatedById:owner,at:'2026-11-01T00:00:00Z',version:1,status:'pending',classification:'unknown',decision:null,history:[],canDecide:false,canArchive:false,canRestore:false,blockedReasons:[],activeArchive:null}}else{if(owner!=='lead'||i.expectedVersion!==f.nomination.version)throw Error('Wrong actor or stale version');f.nomination.version++;if(kind==='decide'){if(i.classification!=='verified_demo'||!i.evidenceReviewed||i.decision!=='archive')throw Error('Missing attestation');f.record.archived=true;f.record.archiveVersion++;f.record.provenance='verified_demo';f.nomination.status='archived';f.nomination.classification='verified_demo';f.nomination.decision={classification:i.classification,decision:i.decision,reason:i.reason,evidenceReviewed:i.evidenceReviewed,byId:owner,at:'2026-11-01T00:00:00Z'};f.nomination.activeArchive={nominationId:'n1',version:f.record.archiveVersion,recordHash:f.record.recordHash}}else{if(i.expectedArchiveVersion!==f.record.archiveVersion||i.expectedHash!==f.record.recordHash)throw Error('Wrong archive');f.record.archived=false;f.record.archiveVersion++;f.nomination.status='restored';f.nomination.activeArchive=null}}const result={serviceId:'it-cleanup',userId:owner,requestId:i.requestId,kind,found:true,terminal:'committed',recordId:'n1',version:f.nomination.version,message:null,replayed:false};f.receipts[i.requestId]=result;if(f.drop){f.drop=false;throw Error('Synthetic lost committed response')}return result;}};`;
try {
  await writeFile(
    resolve(dir, 'index.html'),
    '<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/main.tsx"></script></body></html>',
  );
  await writeFile(
    resolve(dir, 'main.tsx'),
    `import React,{useState}from'react';import{createRoot}from'react-dom/client';import{CleanupPanel}from'../apps/web/src/views/ItCleanup';import'../apps/web/src/styles.css';function Fixture(){const[owner,setOwner]=useState('author');window.__setCleanupOwner=id=>{window.__cleanupFixture.owner=id;setOwner(id)};return <CleanupPanel key={owner} owner={owner} kind="system"/>};createRoot(document.getElementById('root')).render(<React.StrictMode><Fixture/></React.StrictMode>);`,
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
        name: 'synthetic-cleanup',
        enforce: 'pre',
        resolveId(id, importer) {
          if ((id === '../api' && importer?.endsWith('/views/ItCleanup.tsx')) || (id === './api' && importer?.endsWith('/src/ui.tsx')))
            return '\0cleanup-api';
          if (id === '../App' && importer?.endsWith('/views/ItCleanup.tsx')) return '\0cleanup-app';
        },
        load(id) {
          if (id === '\0cleanup-api') return apiCode;
          if (id === '\0cleanup-app') return 'export const useApp=()=>({me:{user:{id:window.__cleanupFixture.owner}}})';
        },
      },
    ],
  });
  await server.listen();
  await server.transformRequest('/main.tsx');
  await server.waitForRequestsIdle();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port,
    { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
  browser = await chromium.launch({ headless: true });
  for (const viewport of [
    { width: 1440, height: 1000 },
    { width: 390, height: 844 },
  ]) {
    const page = await browser.newPage({ viewport }),
      errors = [];
    let outside = 0;
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (r) => {
      if (new URL(r.request().url()).origin === origin) return r.continue();
      outside++;
      return r.abort();
    });
    await page.goto(origin);
    const save = async () => {
        await page.getByLabel('I reviewed this exact record and action.', { exact: false }).check();
        await page.getByRole('button', { name: 'Save exact cleanup review action' }).click();
      },
      reload = async () => {
        await page.getByRole('button', { name: 'Reload after recorded cleanup action' }).click();
        await page.getByRole('heading', { name: 'Controlled demo-record review', exact: true }).waitFor();
      };
    await page.getByRole('button', { name: 'Nominate with documentary origin evidence' }).click();
    await page.getByLabel('Documentary origin summary', { exact: true }).fill('Synthetic training-only record documented at creation');
    await page.getByRole('button', { name: 'Cancel unsaved cleanup review' }).click();
    assert.equal(await page.evaluate(() => window.__cleanupFixture.writes.length), 0);
    await page.getByRole('button', { name: 'Nominate with documentary origin evidence' }).click();
    await page.getByLabel('Documentary origin summary', { exact: true }).fill('Synthetic training-only record documented at creation');
    await page.getByLabel('Documentary origin proof reference', { exact: true }).fill('Synthetic training documentary reference TEST-001');
    await save();
    await page.getByRole('button', { name: 'Check cleanup receipt', exact: true }).click();
    await reload();
    assert.equal(await page.evaluate(() => window.__cleanupFixture.writes.length), 1);
    await page.evaluate(() => window.__setCleanupOwner('lead'));
    await page.getByRole('button', { name: 'Review documentary nomination' }).click();
    await page.getByLabel('Recorded classification', { exact: true }).selectOption('verified_demo');
    await page.getByLabel('Review decision', { exact: true }).selectOption('archive');
    await page.getByLabel('Review reason', { exact: true }).fill('Independent synthetic documentary proof reviewed');
    await page.getByLabel('I independently reviewed the documentary origin evidence', { exact: false }).check();
    await save();
    await reload();
    assert.equal(await page.evaluate(() => window.__cleanupFixture.record.archived), true);
    await page.getByRole('button', { name: 'Review exact recoverable archive for restoration' }).click();
    await page.getByLabel('Restoration reason', { exact: true }).fill('Restore same-ID synthetic training record');
    await page.getByLabel('I reviewed this exact record and action.', { exact: false }).check();
    await page.getByRole('button', { name: 'Save exact cleanup review action' }).focus();
    await page.keyboard.press('Enter');
    await reload();
    assert.equal(await page.evaluate(() => window.__cleanupFixture.record.archived), false);
    assert.equal(await page.evaluate(() => window.__cleanupFixture.writes[2].input.expectedArchiveVersion), 1);
    await page.evaluate(() => window.__setCleanupOwner('other'));
    await page.getByText('No records for you to clean up.', { exact: true }).waitFor();
    assert.equal(await page.getByRole('heading', { name: 'Synthetic training system' }).count(), 0);
    assert.equal(outside, 0);
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log(
    'Synthetic cleanup desktop/mobile documentary nomination, exact archive/restore, lost-response receipt and owner isolation passed. No live archive/provider/SQL execution.',
  );
} finally {
  await browser?.close();
  await server?.close();
  await rm(dir, { recursive: true, force: true });
}
