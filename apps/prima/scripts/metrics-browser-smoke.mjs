// CI-only actual timing panel/session, synthetic source-backed gateway; no staff observation or domain writes.
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer } from 'vite';
if (process.env.CI_SYNTHETIC_BROWSER !== 'true' || !process.env.PLAYWRIGHT_MODULE)
  throw Error('Existing synthetic CI browser tooling required; no local fallback.');
const root = resolve(fileURLToPath(new URL('..', import.meta.url))),
  dir = await mkdtemp(resolve(root, '.metrics-browser-'));
let server, browser;
const apiCode = `export class ApiError extends Error{};const hash='a'.repeat(64),at='2026-11-02T01:00:00Z',ref={workflow:'job',recordId:'job-synthetic',stage:'work',cycle:1,coverageSegment:1,complexity:'unclassified'},quality={firstPassAccepted:null,returnCount:null,reopenedCount:null,requiredEvidenceComplete:null,errorCount:null,requesterConfirmed:null,evidenceRefs:[]},f=window.__metricsFixture={owner:'u1',writes:[],receipts:{},drop:true,row:null,domainStatus:'todo'};export const api={itMetricsAct:async(owner,action,i)=>{if(owner!==f.owner)throw Error('Synthetic account changed');const identity={serviceId:'it-workflow-metrics',userId:owner};if(action==='metricsChoices')return {...identity,configuration:'ready',problems:[],refs:owner==='u1'?[ref]:[],choices:owner==='u1'?[{ref,label:'Synthetic assigned job'}]:[],coverage:[{workflow:'job',stages:['work','check','approve'],state:'adapter_available'},...['asset_entry','import_review','inspection','rental_bill','procurement','onboarding','connection_setup'].map(workflow=>({workflow,stages:[],state:'not_instrumented'}))],canReviewTargets:false};if(action==='metricsBoard')return structuredClone({...identity,configuration:'ready',problems:[],rows:owner==='u1'&&f.row?[f.row]:[],cohorts:[]});if(action==='metricsRecovery')return {...identity,rows:[]};if(action==='metricsReceipt')return f.receipts[i.requestId]??{...identity,requestId:i.requestId,kind:i.kind,found:false,terminal:null,recordId:null,version:null};if(!['metricsOpen','metricsCommand'].includes(action)||owner!=='u1')throw Error('Unsupported synthetic action');if(f.receipts[i.requestId])return f.receipts[i.requestId];const kind=action==='metricsOpen'?'open':i.action;f.writes.push({owner,action,input:i});if(kind==='open'){f.row={stream:{id:'stream1',ref,ownerId:owner,sourceVersion:hash,openedAt:at,version:1,mode:'queued',target:null,closedQuality:null,boundaryUnknown:false,calendar:null,events:[{id:i.requestId,streamId:'stream1',sequence:1,requestId:i.requestId,payloadHash:hash,actorId:owner,at,action:'opened',sourceVersion:hash,mode:'queued',waiting:null}],coverage:'prospective_only'},currentSourceVersion:hash,eligibleWaitOwnerIds:['u1'],durations:{activeMinutes:0,queueMinutes:0,externalWaitMinutes:0,handoffWaitMinutes:0,elapsedMinutes:0,businessElapsedMinutes:null,measurement:'staff_recorded_workflow_intervals',asOf:at,clockValid:true},measurementIssue:null,quality,canTrackOwn:true,allowedActions:['start','wait'],canOversee:false,canSyncTerminal:false,canReconcileBoundary:false}}else{const r=f.row;if(i.expectedVersion!==r.stream.version||i.sourceVersion!==hash||!r.allowedActions.includes(kind))throw Error('Stale or unpermitted synthetic transition');r.stream.version++;r.stream.mode=kind==='wait'?'external_wait':kind==='submit'?'submitted':kind==='pause'?'queued':'active';r.stream.events.push({id:i.requestId,streamId:'stream1',sequence:r.stream.version,requestId:i.requestId,payloadHash:hash,actorId:owner,at,action:kind,sourceVersion:hash,mode:r.stream.mode,waiting:i.waiting});r.allowedActions=r.stream.mode==='active'?['pause','wait','submit']:r.stream.mode==='queued'?['start','wait']:['resume']}const result={...identity,requestId:i.requestId,kind,found:true,terminal:'committed',streamId:'stream1',recordId:'stream1',version:f.row.stream.version,payloadHash:hash,at};f.receipts[i.requestId]=result;if(f.drop){f.drop=false;throw Error('Synthetic lost committed response')}return result;}};`;
try {
  await writeFile(
    resolve(dir, 'index.html'),
    '<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/main.tsx"></script></body></html>',
  );
  await writeFile(
    resolve(dir, 'main.tsx'),
    `import React,{useState}from'react';import{createRoot}from'react-dom/client';import{MetricsPanel}from'../apps/web/src/views/ItMetrics';import'../apps/web/src/styles.css';function Fixture(){const[owner,setOwner]=useState('u1');window.__setMetricsOwner=id=>{window.__metricsFixture.owner=id;setOwner(id)};return <MetricsPanel key={owner} owner={owner}/>};createRoot(document.getElementById('root')).render(<React.StrictMode><Fixture/></React.StrictMode>);`,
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
        name: 'synthetic-metrics',
        enforce: 'pre',
        resolveId(id, importer) {
          if ((id === '../api' && importer?.endsWith('/views/ItMetrics.tsx')) || (id === './api' && importer?.endsWith('/src/ui.tsx')))
            return '\0metrics-api';
          if (id === '../App' && importer?.endsWith('/views/ItMetrics.tsx')) return '\0metrics-app';
        },
        load(id) {
          if (id === '\0metrics-api') return apiCode;
          if (id === '\0metrics-app') return 'export const useApp=()=>({me:{user:{id:window.__metricsFixture.owner}}})';
        },
      },
    ],
  });
  await server.listen();
  await server.transformRequest('/main.tsx');
  await server.transformRequest('\0metrics-api');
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
        await page.getByRole('checkbox').check();
        await page.getByRole('button', { name: 'Save timing step' }).click();
      },
      reload = async () => {
        await page.getByRole('button', { name: 'Done, reload' }).click();
        await page.getByRole('heading', { name: 'Workflow time and quality', exact: true }).waitFor();
      },
      action = async (name) => {
        await page.getByRole('button', { name, exact: true }).click();
        await save();
        await reload();
      };
    await page.getByRole('button', { name: 'Start timing this job' }).click();
    await page.getByRole('button', { name: 'Cancel this step' }).click();
    assert.equal(await page.evaluate(() => window.__metricsFixture.writes.length), 0);
    await page.getByRole('button', { name: 'Start timing this job' }).click();
    await save();
    await page.getByRole('button', { name: 'Check my last step' }).click();
    await reload();
    assert.equal(await page.evaluate(() => window.__metricsFixture.writes.length), 1);
    await action('Start work');
    await page.getByRole('button', { name: 'Waiting for someone outside', exact: true }).click();
    await page.getByLabel('Waiting for', { exact: true }).selectOption('supplier');
    await page.getByLabel('Prima staff who follows up', { exact: true }).selectOption('u1');
    await page.getByLabel('Note (no passwords)', { exact: true }).fill('Await synthetic supplier delivery');
    await page.getByLabel('Check again on (Malaysia time)', { exact: true }).fill('2026-11-03T10:30');
    await save();
    await reload();
    assert.equal(await page.evaluate(() => window.__metricsFixture.writes.at(-1).input.waiting.reviewAt), '2026-11-03T02:30:00.000Z');
    await action('Resume work');
    await action('Ready to hand over');
    assert.equal(await page.evaluate(() => window.__metricsFixture.domainStatus), 'todo');
    await page.getByRole('button', { name: 'Resume work', exact: true }).click();
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Save timing step' }).focus();
    await page.keyboard.press('Enter');
    await reload();
    assert.equal(await page.evaluate(() => window.__metricsFixture.row.stream.mode), 'active');
    await page.evaluate(() => window.__setMetricsOwner('u2'));
    await page.getByText('No new job to time for you right now.', { exact: true }).waitFor();
    assert.equal(await page.getByText('Synthetic assigned job', { exact: true }).count(), 0);
    assert.equal(outside, 0);
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log(
    'Synthetic timing desktop/mobile prospective intervals, external wait, ready/resume, lost-response recovery and owner isolation passed. No attendance, domain approval or provider execution.',
  );
} finally {
  await browser?.close();
  await server?.close();
  await rm(dir, { recursive: true, force: true });
}
