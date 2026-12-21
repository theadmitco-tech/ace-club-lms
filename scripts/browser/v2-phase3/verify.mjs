import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdir,mkdtemp,copyFile,writeFile,readFile,symlink,rm} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright-core';
const repo=fileURLToPath(new URL('../../../',import.meta.url)),root=await mkdtemp(path.join(tmpdir(),'ace-checkout-browser-'));
const output=process.env.PHASE3_BROWSER_OUTPUT||path.join(tmpdir(),'ace-phase3-browser');await mkdir(output,{recursive:true});
const files=['src/app/auth/v2/callback/route.ts','src/lib/v2Environment.ts','src/lib/v2PaymentMode.ts','src/lib/server/v2ServiceClient.ts','src/app/courses/v2/checkout/CheckoutForm.tsx','src/app/courses/v2/checkout/checkout.module.css','src/components/courses/courses.module.css','src/lib/v2CoursePresentation.ts','src/lib/v2Products.ts','src/lib/v2Checkout.ts','src/lib/v2Portal.ts','src/lib/razorpayCheckout.ts','src/app/admin/v2/payments/PaymentRecovery.tsx','src/app/admin/v2/payments/payments.module.css','src/app/admin/v2/payments/PaymentsHeader.tsx'];
const put=async(f,s)=>{await mkdir(path.dirname(path.join(root,f)),{recursive:true});await writeFile(path.join(root,f),s);};
for(const f of files){await mkdir(path.dirname(path.join(root,f)),{recursive:true});await copyFile(path.join(repo,f),path.join(root,f));}
await symlink(path.join(repo,'node_modules'),path.join(root,'node_modules'),'dir');await copyFile(path.join(repo,'package.json'),path.join(root,'package.json'));await copyFile(path.join(repo,'tsconfig.json'),path.join(root,'tsconfig.json'));
await put('next.config.ts','export default {devIndicators:false};');
await put('src/utils/supabase/client.ts',`export function createClient(){return {auth:{signInWithOAuth:async(options:unknown)=>{(window as unknown as {oauth:unknown}).oauth=options;return {error:null};}}};}`);
await put('src/utils/supabase/server.ts',`export async function createClient(){return {auth:{exchangeCodeForSession:async(code:string):Promise<{error:null}>=>{void code;throw new Error('Synthetic interrupted exchange');}}};}`);
await put('src/lib/server/v2Checkout.ts',`export function isV2CheckoutEnabled(){return true;}`);
await put('src/components/AdminDraftNavigation.tsx',`export { default as AdminDraftLink } from 'next/link';`);
await put('src/app/layout.tsx',`export default function Layout({children}:{children:React.ReactNode}){return <html lang="en"><body style={{margin:0,fontFamily:'Arial',background:'#f7f8f4',color:'#24352f'}}>{children}</body></html>}`);
const id=n=>`10000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const batches=['quant','verbal','di','full_course'].map((product,i)=>({batchId:id(i+1),publicationRevision:1,productCode:product,entitlementProductCode:product==='full_course'?'full_batch':product+'_crash',title:'Synthetic '+product,sections:product==='full_course'?['quant','verbal','di']:[product],accessMonths:6,sessions:[{key:id(i+10),title:'Synthetic session',section:product==='full_course'?'quant':product}],events:[{key:id(i+20),title:'Synthetic live class',section:'quant',startsAt:'2027-01-10T13:30:00Z',endsAt:'2027-01-10T14:30:00Z'}]}));
const props={liveBatches:batches.filter(b=>b.entitlementProductCode==='full_batch'),availability:batches.map(b=>({batchId:b.batchId,placesRemaining:8})),email:'student@example.invalid',checkouts:[],renderedAt:Date.parse('2026-11-13T00:00:00Z')};
const prices={full_batch:3000000,quant_crash:1000000,verbal_crash:1000000,di_crash:1000000,'quant_crash,verbal_crash':1800000,'di_crash,quant_crash':1800000,'di_crash,verbal_crash':1800000,'di_crash,quant_crash,verbal_crash':2500000};
await put('src/app/courses/v2/checkout/page.tsx',`import Checkout from './CheckoutForm';import {parseCourseSelection} from '@/lib/v2CoursePresentation';import styles from '@/components/courses/courses.module.css';const prices:Record<string,number>=${JSON.stringify(prices)};export default async function Page({searchParams}:{searchParams:Promise<{mode?:string;auth?:string;course?:string|string[];renew?:string;owned?:string}>}){const {mode,auth,course,renew,owned}=await searchParams;const data:React.ComponentProps<typeof Checkout>={...${JSON.stringify(props)},offer:null};data.signInFailed=auth==='failed';if(mode==='signedout'||data.signInFailed)data.email=null;if(mode==='full')data.availability=data.availability.map(a=>({...a,placesRemaining:0}));const selection=parseCourseSelection(course);data.offer=renew==='1'?{kind:'renewal',amountPaise:25000,months:1}:selection?.length?{kind:'course',products:selection,amountPaise:prices[[...selection].sort().join(',')]??null,owned:owned==='quant'&&selection.includes('quant_crash')}:null;return <main className={styles.main}><h1>Course registration</h1><Checkout {...data}/></main>}`);
await put('src/app/recovery/page.tsx',`import Recovery from '@/app/admin/v2/payments/PaymentRecovery';import Header from '@/app/admin/v2/payments/PaymentsHeader';export default async function Page({searchParams}:{searchParams:Promise<{mode?:string;empty?:string}>}){const params=await searchParams;const mode=params.mode==='live'?'live':'test';return <main style={{padding:32}}><Header mode={mode}/><Recovery mode={mode} exceptions={params.empty?[]:[{id:'${id(50)}',state:'creating',amountPaise:1000000,products:['quant_crash'],issue:null}]}/></main>}`);
const reservation=createServer();await new Promise(r=>reservation.listen(0,'127.0.0.1',r));const port=reservation.address().port;await new Promise(r=>reservation.close(r));const origin=`http://localhost:${port}`;
const log=createWriteStream(path.join(output,'fixture-server.log')),results=[],errors=[];let server,browser;
const env={PATH:process.env.PATH,NODE_ENV:'production',NEXT_TELEMETRY_DISABLED:'1'};
const until=async fn=>{for(let i=0;i<100;i++){try{return await fn();}catch{await new Promise(r=>setTimeout(r,150));}}throw Error('Condition timed out');};
async function test(name,fn,width=1280){
 const context=await browser.newContext({viewport:{width,height:1000}}),requests=[];const state={result:{state:'review'},rejectVerify:false,failPrepare:false};
 await context.route('**/*',route=>{
  const u=new URL(route.request().url());
  if(u.href==='https://checkout.razorpay.com/v1/checkout.js')return route.fulfill({contentType:'application/javascript',body:`window.Razorpay=function(options){window.paymentOptions=options;this.open=function(){window.paymentOpened=true};this.on=function(event,callback){window.paymentFailure=callback}};`});
  if(u.origin!==origin)return route.abort();
  if(u.pathname==='/api/v2/checkout'){
   const body=route.request().postDataJSON();requests.push(body);
   if(body.action==='prepare'&&state.failPrepare){state.failPrepare=false;return route.abort();}
   if(body.action==='verify'&&state.rejectVerify)return route.fulfill({status:400,json:{error:'Payment signature could not be verified.'}});
   return route.fulfill({json:body.action==='prepare'?{id:body.id,key:'rzp_test_synthetic',orderId:'order_synthetic',amountPaise:1000000,currency:'INR',name:'Synthetic Student',email:'student@example.invalid',contact:'+919000000000'}:state.result});
  }
  return route.continue();
 });
 const page=await context.newPage();page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));
 try{await fn(page,requests,state);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);results.push({name,status:'passed'});console.info('PASS '+name);}catch(e){results.push({name,status:'failed',error:e.message});console.error('FAIL '+name+': '+e.message);await page.screenshot({path:path.join(output,'failed-'+name.replace(/\W/g,'-')+'.png'),fullPage:true});}finally{await context.close();}
}
async function fill(page,query='?course=quant',consent=/The selection and price/){await page.goto(origin+'/courses/v2/checkout'+query);await page.getByLabel('Full name',{exact:true}).fill('Synthetic Student');await page.getByLabel('Phone number').fill('+919000000000');await page.getByRole('checkbox',{name:consent}).check();await until(async()=>assert.equal(await page.getByRole('button',{name:'Continue to test payment'}).isEnabled(),true));}
async function confirm(page){await page.evaluate(()=>window.paymentOptions.handler({razorpay_order_id:'order_synthetic',razorpay_payment_id:'pay_synthetic',razorpay_signature:'synthetic-signature'}));}
try{
 const build=spawn(process.execPath,[path.join(repo,'node_modules/next/dist/bin/next'),'build','--webpack'],{cwd:root,env,stdio:['ignore','pipe','pipe']});build.stdout.pipe(log,{end:false});build.stderr.pipe(log,{end:false});assert.equal(await new Promise(r=>build.on('exit',r)),0,'Fixture build failed');
 server=spawn(process.execPath,[path.join(repo,'node_modules/next/dist/bin/next'),'start','--hostname','127.0.0.1','--port',String(port)],{cwd:root,env,stdio:['ignore','pipe','pipe']});server.stdout.pipe(log,{end:false});server.stderr.pipe(log,{end:false});await until(async()=>assert.equal((await fetch(origin+'/courses/v2/checkout')).status,200));browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||'/usr/bin/chromium',headless:true});
 await test('Registration requires sign-in and launches only the configured Google callback',async(page,requests)=>{await page.goto(origin+'/courses/v2/checkout?mode=signedout&course=quant');assert.equal(await page.getByRole('button',{name:'Continue to test payment'}).isEnabled(),false);await page.getByRole('button',{name:'Continue with Google'}).click();assert.deepEqual(await page.evaluate(()=>window.oauth),{provider:'google',options:{redirectTo:origin+'/auth/v2/callback'}});assert.equal(requests.length,0);});
 await test('Cancelled and interrupted signup returns show retry guidance without opening payment',async(page,requests)=>{
  for(const query of ['?error=access_denied','?code=synthetic-expired']){
   await page.goto(origin+'/auth/v2/callback'+query);
   await page.waitForURL('**/courses/v2/checkout?auth=failed');
   await page.getByRole('alert').filter({hasText:'Google sign-in could not be completed.'}).waitFor();
   assert.equal(await page.getByRole('button',{name:'Continue to test payment'}).count(),0);
   await page.getByRole('heading',{name:'Choose your programme first'}).waitFor();
   await page.getByRole('button',{name:'Continue with Google'}).click();
   await until(async()=>assert.deepEqual(await page.evaluate(()=>window.oauth),{provider:'google',options:{redirectTo:origin+'/auth/v2/callback'}}));
   assert.equal(requests.length,0);
  }
 });
 await test('Checkout shows the selection from the course page and refuses an invalid one',async page=>{await page.goto(origin+'/courses/v2/checkout?course=quant&course=verbal');await page.getByText('Quant + Verbal · Recorded',{exact:true}).waitFor();await page.getByText('₹18,000',{exact:true}).first().waitFor();await page.getByText(/No live classes are included/).waitFor();await page.goto(origin+'/courses/v2/checkout?course=full_course&course=quant');await page.getByRole('heading',{name:'Choose your programme first'}).waitFor();assert.equal(await page.getByRole('button',{name:'Continue to test payment'}).count(),0);});
 await test('Owned subjects cannot be paid for again',async page=>{await page.goto(origin+'/courses/v2/checkout?course=quant&owned=quant');await page.getByRole('alert').filter({hasText:'You already have one of these subjects'}).waitFor();await page.getByLabel('Full name',{exact:true}).fill('Synthetic Student');await page.getByLabel('Phone number').fill('+919000000000');await page.getByRole('checkbox',{name:/The selection and price/}).check();assert.equal(await page.getByRole('button',{name:'Continue to test payment'}).isEnabled(),false);});
 await test('Live Course sends its live batch and seat; recorded subjects send none',async(page,requests)=>{await fill(page,'?course=full_course');assert.equal(await page.getByLabel('Live batch').inputValue(),id(4));await page.getByRole('button',{name:'Continue to test payment'}).click();await until(async()=>assert.equal(requests.length,1));assert.deepEqual(requests[0].products,['full_batch']);assert.deepEqual(requests[0].batchIds,[id(4)]);assert.deepEqual(requests[0].liveIds,[id(4)]);});
 await test('Portal renewal starts its own checkout without products',async(page,requests)=>{await fill(page,'?renew=1',/The price is correct/);await page.getByText('Portal renewal',{exact:true}).waitFor();await page.getByText(/Reopens every subject/).waitFor();await page.getByRole('button',{name:'Continue to test payment'}).click();await until(async()=>assert.equal(requests.length,1));assert.equal(requests[0].action,'renew');assert.equal('products' in requests[0],false);assert.equal('amountPaise' in requests[0],false);});
 await test('Checkout uses explicit selection and consent without sending browser prices',async(page,requests)=>{await fill(page);await page.getByRole('button',{name:'Continue to test payment'}).click();await until(async()=>assert.equal(await page.evaluate(()=>window.paymentOpened),true));assert.deepEqual(requests[0].products,['quant_crash']);assert.deepEqual(requests[0].batchIds,[]);assert.deepEqual(requests[0].liveIds,[]);assert.equal(requests[0].acceptTerms,true);assert.equal('amountPaise' in requests[0],false);assert.equal(requests.length,1);});
 await test('A provider callback cannot show success when server verification fails',async(page,requests,state)=>{state.rejectVerify=true;await fill(page);await page.getByRole('button',{name:'Continue to test payment'}).click();await until(async()=>assert.equal(await page.evaluate(()=>window.paymentOpened),true));await confirm(page);await page.getByText('Payment signature could not be verified.',{exact:true}).waitFor();assert.equal(new URL(page.url()).hash,'');assert.equal(requests.at(-1).action,'verify');});
 await test('Captured payment conflicts show review guidance without requesting another payment',async(page,requests)=>{await fill(page);await page.getByRole('button',{name:'Continue to test payment'}).click();await until(async()=>assert.equal(await page.evaluate(()=>window.paymentOpened),true));await confirm(page);await page.getByText(/Payment was received and needs programme-team review/).waitFor();assert.equal(requests.filter(r=>r.action==='prepare').length,1);assert.equal(new URL(page.url()).hash,'');});
 await test('Interrupted checkout preparation reuses the same request identity',async(page,requests,state)=>{state.failPrepare=true;await fill(page);await page.getByRole('button',{name:'Continue to test payment'}).click();await until(async()=>assert.equal(requests.length,1));await until(async()=>assert.equal(await page.getByRole('button',{name:'Continue to test payment'}).isEnabled(),true));await page.getByRole('button',{name:'Continue to test payment'}).click();await until(async()=>assert.equal(requests.length,2));assert.equal(requests[0].id,requests[1].id);});
 await test('A full Live Course batch blocks payment while recordings stay available',async page=>{await fill(page,'?mode=full&course=quant');await page.goto(origin+'/courses/v2/checkout?mode=full&course=full_course');assert.equal(await page.getByLabel('Live batch').inputValue(),'');await page.locator('#live-batch option[disabled]').first().waitFor({state:'attached'});await page.getByLabel('Full name',{exact:true}).fill('Synthetic Student');await page.getByLabel('Phone number').fill('+919000000000');await page.getByRole('checkbox',{name:/The selection and price/}).check();assert.equal(await page.getByRole('button',{name:'Continue to test payment'}).isEnabled(),false);});
 await test('Mobile checkout exposes accessible labels and readable controls',async(page)=>{await fill(page);await page.addScriptTag({path:path.join(repo,'node_modules/axe-core/axe.min.js')});const violations=await page.evaluate(async()=>{const r=await window.axe.run(document.querySelector('main'),{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}});return r.violations.map(v=>({id:v.id,impact:v.impact}));});assert.deepEqual(violations,[]);assert.equal(await page.locator('input[type=tel]').evaluate(el=>el.getBoundingClientRect().right<=el.closest('section').getBoundingClientRect().right),true);await page.screenshot({path:path.join(output,'checkout-mobile.png'),fullPage:true});},390);
 await test('Dismissed and failed provider attempts show status without fulfillment',async(page,requests)=>{await fill(page);await page.getByRole('button',{name:'Continue to test payment'}).click();await until(async()=>assert.equal(await page.evaluate(()=>window.paymentOpened),true));await page.evaluate(()=>window.paymentFailure({}));await page.getByText(/The payment attempt failed/).waitFor();await page.evaluate(()=>window.paymentOptions.modal.ondismiss());await page.getByText(/Checkout closed/).waitFor();assert.equal(requests.length,1);assert.equal(new URL(page.url()).hash,'');});
 await test('Server-confirmed fulfillment returns to checkout history',async(page,requests,state)=>{state.result={state:'fulfilled'};await fill(page);await page.screenshot({path:path.join(output,'checkout-desktop.png'),fullPage:true});await page.getByRole('button',{name:'Continue to test payment'}).click();await until(async()=>assert.equal(await page.evaluate(()=>window.paymentOpened),true));await confirm(page);await page.waitForURL('**/checkout#history');assert.equal(requests.at(-1).action,'verify');});
 await test('Admin recovery requires an existing order and retains pending status',async(page,requests,state)=>{state.result={state:'pending'};await page.goto(origin+'/recovery');assert.equal(await page.getByRole('button',{name:'Verify and reconcile'}).isEnabled(),false);await page.getByLabel('Existing Razorpay Test Mode order ID').fill('order_existing');await page.getByRole('button',{name:'Verify and reconcile'}).click();await page.getByText('No captured payment is confirmed.',{exact:true}).waitFor();assert.equal(requests[0].action,'admin-recover');assert.equal(requests[0].orderId,'order_existing');});
 await test('Admin Live Mode labels and recovery use the Live environment',async(page,requests,state)=>{
  state.result={state:'fulfilled'};await page.goto(origin+'/recovery?mode=live');
  await page.getByText('Razorpay · Live payments',{exact:true}).waitFor();
  assert.equal(await page.getByText(/Test Mode/).count(),0);
  await page.getByLabel('Existing Razorpay Live Mode order ID').fill('order_existing');
  await page.getByRole('button',{name:'Verify and reconcile'}).click();
  await page.getByText('Verified payment fulfilled successfully.',{exact:true}).waitFor();
  assert.equal(requests[0].action,'admin-recover');
  await page.screenshot({path:path.join(output,'admin-payments-live.png'),fullPage:true});
 });
 await test('Admin payment views and empty queue remain clear and accessible',async(page)=>{
  await page.goto(origin+'/recovery?empty=1');
  await page.getByText('All caught up',{exact:true}).waitFor();
  assert.equal(await page.getByRole('link',{name:'Needs attention'}).getAttribute('aria-current'),'page');
  assert.equal(await page.getByRole('link',{name:'Purchase history'}).getAttribute('href'),'/admin/v2/payments/history');
  assert.equal(await page.getByRole('button',{name:'Verify and reconcile'}).count(),0);
  await page.addScriptTag({path:path.join(repo,'node_modules/axe-core/axe.min.js')});
  const violations=await page.evaluate(async()=> (await window.axe.run(document.querySelector('main'),{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}})).violations.map(v=>v.id));
  assert.deepEqual(violations,[]);
 });

}finally{
 await browser?.close();server?.kill('SIGTERM');log.end();const sourceHashes={};for(const file of files)sourceHashes[file]=createHash('sha256').update(await readFile(path.join(repo,file))).digest('hex');await writeFile(path.join(output,'results.json'),JSON.stringify({scope:'Local actual React components with synthetic provider script and API responses; no provider payment, OAuth session or hosted acceptance.',results,errors,sourceHashes},null,2)+'\n');await rm(root,{recursive:true,force:true});
}
assert.ok(results.length===17&&results.every(r=>r.status==='passed'));assert.deepEqual(errors,[]);
