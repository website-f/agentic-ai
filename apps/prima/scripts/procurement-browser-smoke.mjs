// CI-only actual procurement panel/session; synthetic gateway and no provider/SQL/payment calls.
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer } from 'vite';
if (process.env.CI_SYNTHETIC_BROWSER !== 'true' || !process.env.PLAYWRIGHT_MODULE)
  throw Error('Existing synthetic CI browser tooling required; no local fallback.');
const root = resolve(fileURLToPath(new URL('..', import.meta.url))),
  dir = await mkdtemp(resolve(root, '.procurement-browser-'));
let server, browser;
const apiCode = `export class ApiError extends Error{};const items=[{index:0,kind:'LAPTOP',description:'Synthetic laptop',qty:2,unitPrice:100}],f=window.__procFixture={owner:'u1',writes:[],receipts:{},drop:true,received:0,matched:false,paid:0,row:{purchaseId:'p1',ref:'BUY-SYN',ownerId:'merdeka',status:'finance',source:'approved_untracked',purchaseHash:'a'.repeat(64),version:0,packet:null,approvedQuote:{supplier:'Synthetic',total:200,items},canIssuePO:true,canRecordReceipt:false,canCheckInvoice:false,canRequestAdvance:false,allowedAdvanceDecisionIds:[],payableAdvanceIds:[],normalPaymentEligible:false,canRecordPayment:false,receivedQty:null,outstandingQty:null,paidAmount:null,remainingAmount:null,problems:[]}};
export const api={itProcurementAct:async(owner,action,input)=>{if(owner!==f.owner)throw Error('Synthetic owner changed');if(action==='procurementBoard')return structuredClone({serviceId:'it-procurement',userId:owner,configuration:'ready',problems:[],rows:owner==='u1'?[f.row]:[]});if(action==='procurementReceipt')return f.receipts[input.requestId]??{serviceId:'it-procurement',userId:owner,requestId:input.requestId,kind:input.kind,found:false};const map={issuePurchaseOrder:'po',recordPurchaseReceipt:'receipt',checkPurchaseInvoice:'invoice',recordPurchasePayment:'payment'},kind=map[action];if(!kind)throw Error('Unsupported synthetic action');if(f.receipts[input.requestId])return f.receipts[input.requestId];f.writes.push({action,input,owner});const r=f.row;if(input.expectedVersion!==r.version)throw Error('Stale fixture version');r.version++;if(kind==='po'){r.packet={id:'p1',version:r.version,po:{id:'po1',revision:1,ref:input.poRef,issuedOn:input.issuedOn,supplier:'Synthetic',currency:'MYR',total:200,items,evidence:input.evidence,byId:owner,at:'2026-11-02T00:00:00Z'},receipts:[],invoiceChecks:[],advances:[],payments:[]};r.source='tracked';r.approvedQuote=null;r.canIssuePO=false;}else if(kind==='receipt'){f.received+=input.qty[0];r.packet.receipts.push({id:input.requestId,...input});}else if(kind==='invoice'){f.matched=f.received===2&&input.unitPrices[0]===100&&input.amount===200;r.packet.invoiceChecks.push({id:input.requestId,...input,matched:f.matched});}else{f.paid+=input.amount;r.packet.payments.push({id:input.requestId,...input});}r.packet.version=r.version;r.canRecordReceipt=f.received<2;r.canCheckInvoice=true;r.canRecordPayment=r.normalPaymentEligible=f.matched&&f.paid<200;r.receivedQty=[f.received];r.outstandingQty=[2-f.received];r.paidAmount=f.paid;r.remainingAmount=200-f.paid;const result={serviceId:'it-procurement',userId:owner,requestId:input.requestId,kind,terminal:'committed',recordId:'p1',version:r.version,message:null,replayed:false};f.receipts[input.requestId]=result;if(f.drop){f.drop=false;throw Error('Synthetic lost response after commit')}return result;}};`;
try {
  await writeFile(
    resolve(dir, 'index.html'),
    '<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/main.tsx"></script></body></html>',
  );
  await writeFile(
    resolve(dir, 'main.tsx'),
    `import React,{useState}from'react';import{createRoot}from'react-dom/client';import{ProcurementPanel}from'../apps/web/src/views/ItProcurement';import'../apps/web/src/styles.css';function Fixture(){const[owner,setOwner]=useState('u1');window.__setProcOwner=id=>{window.__procFixture.owner=id;setOwner(id)};return <ProcurementPanel key={owner} owner={owner}/>};createRoot(document.getElementById('root')).render(<React.StrictMode><Fixture/></React.StrictMode>);`,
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
        name: 'synthetic-procurement',
        enforce: 'pre',
        resolveId(id, importer) {
          if ((id === '../api' && importer?.endsWith('/views/ItProcurement.tsx')) || (id === './api' && importer?.endsWith('/src/ui.tsx')))
            return '\0proc-api';
          if (id === '../App' && importer?.endsWith('/views/ItProcurement.tsx')) return '\0proc-app';
        },
        load(id) {
          if (id === '\0proc-api') return apiCode;
          if (id === '\0proc-app') return 'export const useApp=()=>({me:{user:{id:window.__procFixture.owner}}})';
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
    const fill = async (values) => {
        for (const [label, value] of Object.entries(values)) await page.getByLabel(label, { exact: true }).fill(value);
      },
      save = async () => {
        await page.getByRole('checkbox').check();
        await page.getByRole('button', { name: 'Save procurement evidence' }).click();
      },
      reload = async () => {
        await page.getByRole('button', { name: 'Done, reload' }).click();
        await page.getByRole('heading', { name: 'IT purchase fulfilment', exact: true }).waitFor();
      };
    await page.getByRole('button', { name: 'Issue approved purchase order', exact: true }).click();
    assert.equal(await page.getByLabel('Actual PO issue date', { exact: true }).inputValue(), '');
    await fill({
      'Actual PO reference': 'PO-SYN',
      'Actual PO issue date': '2026-11-02',
      'Evidence reference': 'Synthetic approved quotation',
    });
    await save();
    await page.getByRole('button', { name: 'Check procurement receipt' }).waitFor();
    await page.getByRole('button', { name: 'Check procurement receipt' }).click();
    await reload();
    assert.equal(
      await page.evaluate(() => window.__procFixture.writes.length),
      1,
      'Lost response reconciles original operation without second create',
    );
    for (let i = 1; i <= 2; i++) {
      await page.getByRole('button', { name: 'Record actual goods receipt', exact: true }).click();
      await fill({
        'Actual delivery reference': 'DO-' + i,
        'Actual receipt date': '2026-11-02',
        'Evidence reference': 'Synthetic signed receipt ' + i,
        'Actual goods location': 'Store',
        'Actual quantity for item 1': '1',
      });
      await save();
      await reload();
      assert.equal(await page.evaluate(() => window.__procFixture.received), i);
    }
    await page.getByRole('button', { name: 'Check actual supplier invoice', exact: true }).click();
    await fill({
      'Actual invoice reference': 'INV-SYN',
      'Actual invoice date': '2026-11-02',
      'Evidence reference': 'Synthetic invoice',
      'Supplier on actual invoice': 'Synthetic',
      'Actual MYR amount': '200',
      'Actual quantity for item 1': '2',
      'Invoice unit price MYR for item 1': '100',
    });
    await save();
    await reload();
    await page.getByRole('button', { name: 'Record actual payment reference', exact: true }).click();
    await fill({
      'Actual payment reference': 'BANK-SYN',
      'Actual payment date': '2026-11-02',
      'Evidence reference': 'Recorded synthetic voucher',
      'Actual MYR amount': '200',
    });
    await page.getByLabel('Exact approved path', { exact: true }).selectOption('normal');
    await save();
    await reload();
    assert.equal(await page.evaluate(() => window.__procFixture.paid), 200);
    await page.evaluate(() => window.__setProcOwner('u2'));
    await page.getByText('No IT purchases for you to see.', { exact: false }).waitFor();
    assert.equal(await page.getByText('BUY-SYN', { exact: true }).count(), 0);
    assert.equal(outside, 0);
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log(
    'Synthetic procurement desktop/mobile normal sequence, partial receipt, lost-response recovery and owner isolation passed. No actual SQL/provider/payment execution.',
  );
} finally {
  await browser?.close();
  await server?.close();
  await rm(dir, { recursive: true, force: true });
}
