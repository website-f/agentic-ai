// Synthetic CI only. Actual component/session, no bank/provider/database calls.
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer } from 'vite';
if (process.env.CI_SYNTHETIC_BROWSER !== 'true' || !process.env.PLAYWRIGHT_MODULE) throw Error('Approved synthetic CI only');
const root = resolve(fileURLToPath(new URL('..', import.meta.url))),
  dir = await mkdtemp(resolve(root, '.rental-review-browser-'));
const harness = `
import React,{useState}from'react';import{createRoot}from'react-dom/client';import{RentalCorrections}from'../apps/web/src/views/RentalCorrections';import'../apps/web/src/styles.css';const hash='a'.repeat(64),f=window.__rental={owner:'staff',calls:[],lose:false};const original={id:'bill1',companyId:'company1',period:'2026-11',invoiceRef:'SYN-ORIGINAL',total:100,source:'configured_rates',paid:false,expectedHash:hash,canPropose:true,blockedReason:null,replacementId:null};const bill={id:'newbill1',companyId:'company1',period:'2026-11',invoiceRef:'SYN-REPLACE',total:90,source:'configured_rates',currency:'MYR',lines:[{kind:'LAPTOP',count:1,rate:90,amount:90}],assetSnapshot:[{id:'asset1',tag:'SYN-A1'}],evidence:'Synthetic evidence'};const rate={id:'rate1',version:1,effectiveOn:'2026-11-01',currency:'MYR',monthly:{LAPTOP:90}};
window.__rentalCall=async(owner,action,input)=>{f.calls.push({owner,action,input});if(owner!==f.owner)throw Error('Owner changed');if(action==='rentalCorrectionBoard'){const stage=sessionStorage.getItem('rental-stage')||'initial',request={request:{id:'review1',companyId:'company1',originalId:'bill1',originalHash:hash,originalSnapshot:{...bill,total:100},proposedBill:bill,rateSnapshot:rate,assetHashes:[{id:'asset1',hash}],reason:'Synthetic correction',requestedById:'staff',at:'2026-11-01',hash},revision:stage==='manager'?1:0,state:stage==='finance'?'replaced':stage==='manager'?'awaiting_finance':'awaiting_manager',blockedReason:null,reviews:[],canManagerReview:owner==='manager'&&stage==='proposed',canManagerApprove:owner==='manager'&&stage==='proposed',canFinanceReview:owner==='finance'&&stage==='manager',canCancel:false};return{serviceId:'it-rental-correction',userId:owner,configuration:'ready',problems:[],scopeNotice:'Synthetic authorized company only',capabilities:{canPropose:owner==='staff',isManager:owner==='manager',isFinance:owner==='finance'},bills:[{...original,canPropose:owner==='staff'&&stage==='initial',replacementId:stage==='finance'?'replacement1':null}],assets:[{id:'asset1',companyId:'company1',tag:'SYN-A1',kind:'LAPTOP',status:'in_use',billingVersion:hash}],rates:[rate],requests:stage==='initial'?[]:[request],replacements:stage==='finance'?[{replacement:{id:'replacement1',companyId:'company1',originalId:'bill1',requestId:'review1',requestHash:hash,managerReviewId:'manager-review1',financeReviewId:'finance-review1',bill,at:'2026-11-01'},expectedHash:hash,payment:sessionStorage.getItem('payment-ref')?{ref:sessionStorage.getItem('payment-ref'),byId:'finance',requestId:sessionStorage.getItem('payment-operation')}:null,canRecordPayment:owner==='finance'&&!sessionStorage.getItem('payment-ref')}]:[]};}
const receipts=JSON.parse(sessionStorage.getItem('rental-receipts')||'{}');if(action==='rentalCorrectionReceipt')return receipts[owner+input.requestId]||{serviceId:'it-rental-correction',userId:owner,requestId:input.requestId,kind:input.kind,found:false};const kind={rentalCorrectionPropose:'propose',rentalCorrectionManagerReview:'manager_review',rentalCorrectionFinanceReview:'finance_review',rentalCorrectionRecordPayment:'payment'}[action];if(!kind)throw Error('Unexpected operation');if(kind==='propose')sessionStorage.setItem('rental-stage','proposed');if(kind==='manager_review')sessionStorage.setItem('rental-stage','manager');if(kind==='finance_review')sessionStorage.setItem('rental-stage','finance');if(kind==='payment'){sessionStorage.setItem('payment-ref',input.ref);sessionStorage.setItem('payment-operation',input.requestId);}const r={serviceId:'it-rental-correction',userId:owner,requestId:input.requestId,kind,terminal:'committed',recordId:kind==='payment'?'payment1':'review1',version:1,found:true};receipts[owner+input.requestId]=r;sessionStorage.setItem('rental-receipts',JSON.stringify(receipts));if(f.lose){f.lose=false;throw Error('Synthetic lost response')}return r;};window.__rentalOwner=()=>f.owner;function Fixture(){const[revision,setRevision]=useState(0);window.__rentalSwitch=owner=>{f.owner=owner;setRevision(x=>x+1)};return <><RentalCorrections/><span hidden>{revision}</span></>};createRoot(document.getElementById('root')).render(<React.StrictMode><Fixture/></React.StrictMode>);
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
        name: 'rental-fixture',
        enforce: 'pre',
        resolveId(id, from) {
          if (from?.endsWith('/views/RentalCorrections.tsx') && id === '../App') return '\0rental-app';
          if ((from?.endsWith('/views/RentalCorrections.tsx') && id === '../api') || (from?.endsWith('/src/ui.tsx') && id === './api'))
            return '\0rental-api';
        },
        load(id) {
          if (id === '\0rental-app') return 'export const useApp=()=>({me:{user:{id:window.__rentalOwner()}}});';
          if (id === '\0rental-api')
            return 'export class ApiError extends Error{};export const api={itFinanceAct:(...a)=>window.__rentalCall(...a)};';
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
    const save = () => page.getByRole('button', { name: 'Save rental review action', exact: true }),
      confirm = () => page.getByLabel('I reviewed this exact record, evidence and intended action.', { exact: true }).check(),
      back = () => page.getByRole('button', { name: 'Back to rental review records', exact: true }).click();
    await page.getByRole('button', { name: 'Request correction for SYN-ORIGINAL', exact: true }).click();
    await page.getByLabel('Recorded rate version', { exact: true }).selectOption('rate1');
    await page.getByLabel('SYN-A1 · LAPTOP', { exact: true }).check();
    await page.getByLabel('Replacement invoice reference', { exact: true }).fill('SYN-REPLACE');
    await page.getByLabel('Correction reason', { exact: true }).fill('Synthetic correction');
    await page.getByLabel('Correction evidence reference', { exact: true }).fill('Synthetic evidence');
    await confirm();
    await page.evaluate(() => (window.__rental.lose = true));
    await save().click();
    await page.getByRole('button', { name: 'Check rental receipt', exact: true }).last().waitFor();
    await page.reload();
    await page.getByRole('button', { name: 'Check rental receipt', exact: true }).click();
    await page.getByRole('button', { name: 'Reload rental records', exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.__rental.calls.some((x) => x.action === 'rentalCorrectionPropose')), false);
    await page.getByRole('button', { name: 'Reload rental records', exact: true }).click();
    await page.evaluate(() => window.__rentalSwitch('manager'));
    await page.getByRole('button', { name: 'IT Manager fact review', exact: true }).click();
    await page.getByLabel('Review decision', { exact: true }).selectOption('approve');
    await page.getByLabel('Review reason / evidence note', { exact: true }).fill('Synthetic facts checked');
    await confirm();
    await save().focus();
    await page.keyboard.press('Enter');
    await back();
    assert.equal(
      await page.evaluate(() => window.__rental.calls.find((x) => x.action === 'rentalCorrectionManagerReview').input.id),
      'review1',
    );
    await page.evaluate(() => window.__rentalSwitch('finance'));
    await page.getByRole('button', { name: 'Finance replacement review', exact: true }).click();
    await page.getByLabel('Review decision', { exact: true }).selectOption('approve');
    await page.getByLabel('Review reason / evidence note', { exact: true }).fill('Synthetic finance review');
    await confirm();
    await save().click();
    await back();
    await page.getByText('Superseded by replacement replacement1; original is not payable.', { exact: false }).waitFor();
    await page.getByRole('button', { name: 'Record reference for replacement replacement1', exact: true }).click();
    await page.getByLabel('Actual payment reference', { exact: true }).fill('SYN-REF-ONLY');
    await confirm();
    await save().click();
    await back();
    const payment = await page.evaluate(() => window.__rental.calls.find((x) => x.action === 'rentalCorrectionRecordPayment'));
    assert.equal(payment.owner, 'finance');
    assert.equal(payment.input.replacementId, 'replacement1');
    assert.equal(payment.input.expectedHash, 'a'.repeat(64));
    assert.equal('originalId' in payment.input, false);
    assert.equal(external, 0);
    assert.deepEqual(errors, []);
    await context.close();
    console.log('ok rental correction review and payment-reference-only flow ' + viewport.width + 'px');
  }
} finally {
  await browser?.close();
  await server?.close();
  await rm(dir, { recursive: true, force: true });
}
