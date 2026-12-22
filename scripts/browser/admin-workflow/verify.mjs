import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
import {createWriteStream} from 'node:fs';
import {mkdir,readFile,writeFile,rm,copyFile} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright-core';
import {createFixtureApp,repo,sources} from '../v2-phase2/fixture-app.mjs';
import {initialState,respond,id} from '../v2-phase2/fixtures.mjs';
import {V2_DEFAULT_STUDY_PLAN} from '../../../src/lib/v2StudyPlan.ts';
const output=path.resolve(process.env.ADMIN_WORKFLOW_OUTPUT||path.join(tmpdir(),'ace-admin-workflow-browser'));
await mkdir(output,{recursive:true});let state=initialState();
function mockFixture(){
 const batch=state.drafts[0]?.id??'none';
 const students=[{id:id(701),name:'Asha Rao',email:'asha@example.test',batchIds:[batch]},{id:id(702),name:'Dev Mehta',email:'dev@example.test',batchIds:[batch]},{id:id(703),name:'Ira Shah',email:'ira@example.test',batchIds:[batch]},{id:id(704),name:'Kabir Sen',email:'kabir@example.test',batchIds:[]}];
 const sec=(section,total,correct,extra={})=>({section,totalQuestions:total,correctAnswers:correct,unansweredQuestions:null,accuracy:Math.round(correct*10000/total)/100,sectionScore:null,percentile:null,...extra});
 let n=0;const log=(userId,testDate,extra)=>({id:id(800+(++n)),userId,testType:'full',provider:'GMAT Official',testName:null,testDate,overallScore:null,overallPercentile:null,notes:null,createdAt:testDate+'T10:00:00Z',...extra});
 const logs=[
  log(id(701),'2026-10-04',{testName:'Official Mock 1',overallScore:595,overallPercentile:62,sections:[sec('quant',21,12,{sectionScore:78}),sec('verbal',23,14,{sectionScore:79}),sec('di',20,9,{sectionScore:74})]}),
  log(id(701),'2026-10-25',{provider:'GMAT Club',testName:'GC 3',overallScore:625,sections:[sec('quant',21,14,{sectionScore:80}),sec('verbal',23,15,{sectionScore:80}),sec('di',20,11,{sectionScore:76})]}),
  log(id(701),'2026-11-15',{testName:'Official Mock 2',overallScore:655,overallPercentile:81,notes:'Ran out of time on DI.\nReview table analysis.',sections:[sec('quant',21,16,{sectionScore:83}),sec('verbal',23,17,{sectionScore:81}),sec('di',20,11,{sectionScore:77})]}),
  log(id(701),'2026-12-06',{testName:'Official Mock 3',overallScore:685,overallPercentile:90,sections:[sec('quant',21,17,{sectionScore:85}),sec('verbal',23,19,{sectionScore:83}),sec('di',20,13,{sectionScore:80})]}),
  log(id(701),'2026-10-12',{testType:'sectional',provider:'Target Test Prep',sections:[sec('quant',20,13)]}),
  log(id(701),'2026-11-02',{testType:'sectional',provider:'Target Test Prep',sections:[sec('quant',20,16,{percentile:78})]}),
  log(id(701),'2026-11-20',{testType:'sectional',provider:'Experts’ Global',sections:[sec('verbal',23,17,{sectionScore:82})]}),
  log(id(701),'2026-12-01',{testType:'sectional',provider:'GMAT Club',sections:[sec('di',14,9)]}),
  log(id(702),'2026-11-08',{provider:'Manhattan Prep',testName:'MP CAT 1',overallScore:615,sections:[sec('quant',21,15),sec('verbal',23,13),sec('di',20,10)]}),
  ...Array.from({length:6},(_,i)=>log(id(702),'2026-11-'+String(10+i*3).padStart(2,'0'),{testType:'sectional',provider:'GMAT Club',sections:[sec('quant',10,9)]})),
  log(id(703),'2026-12-10',{testType:'sectional',provider:'Experts’ Global',sections:[sec('quant',10,5)]}),
 ];
 return {students,logs};
}
function studentDirectory(q='',page=1) {
 const query=q.toLowerCase();
 if(query==='unavailable')return {rows:[],hasNext:false,error:true};
 const access=index=>index%4===0?{products:['Full Course'],status:'active',expiresAt:'2027-01-01T00:00:00Z'}:index%4===1?{products:['Quant'],status:'expired',expiresAt:'2026-02-01T00:00:00Z'}:index%4===2?{products:[],status:'none',expiresAt:null}:{products:['Verbal','DI'],status:'active',expiresAt:'2027-03-01T00:00:00Z'};
 const data=Array.from({length:26},(_,index)=>({id:id(601+index),full_name:'Synthetic Student '+String(index+1).padStart(2,'0'),email:'student'+(index+1)+'@example.test',is_active:index%3!==1,access:access(index),batches:index%3})).filter(row=>!query||row.full_name.toLowerCase().includes(query)||row.email.includes(query));
 return {rows:data.slice((page-1)*25,page*25),hasNext:data.length>page*25,error:false};
}
const studyPlanTopics={quant:['Fractions + Percentages + Ratios & Mixtures + SI/CI','Pipes & Cisterns + Work & Time + Speed, Time, Distance','Probability + Permutation & Combination','Polynomials + Functions + Equations + Inequalities','Number Properties + Multiples & Factors + Powers & Roots + Exponents','Averages + Descriptive Stats + Set Theory + Progressions'],verbal:['RC Intro to Tone + CR Inferences','RC Mind-Mapping + CR Finding the Assumptions','RC Primary Purpose + CR Strengthen/Weaken the Conclusion','RC Point of View + CR Evaluate the Conclusion','RC Inferences + CR Paradoxes','RC Function & Role + CR Boldface'],di:['Data Sufficiency','Graphical Interpretation','Table Analysis','Multi-Source Reasoning']};
const studyPlanSessions=[...Object.entries(studyPlanTopics).flatMap(([section,topics],s)=>topics.map((topic,n)=>({section,key:id(700+s*10+n),title:`${{quant:'QA',verbal:'VA',di:'DI'}[section]} ${n+1}: ${topic}`}))),{section:'quant',key:id(790),title:'Geometry extras'}];
const backend=createServer(async(req,res)=>{try{let body='';for await(const part of req)body+=part;const method=req.url.slice(1),args=JSON.parse(body);const result=method==='fixtureMockLogs'?mockFixture():method==='fixtureHelpRead'?(state.help??null):method==='fixtureHelpSave'?((state.help?.revision??0)!==args[1]?null:(state.help={revision:(state.help?.revision??0)+1,content:args[0],updatedAt:'2026-12-15T07:00:00Z'})):method==='fixtureStudyPlanRead'?(state.studyPlan??null):method==='fixtureStudyPlanSave'?((state.studyPlan?.revision??0)!==args[1]?null:(state.studyPlan={revision:(state.studyPlan?.revision??0)+1,plan:args[0],updatedAt:'2026-12-15T06:30:00Z'})):method==='fixtureStudyPlanSessions'?studyPlanSessions:method==='fixtureContentWorkspace'?{items:[],courses:state.drafts.filter(d=>!d.events.some(e=>e.kind==='live')).map(d=>({batchId:d.id,title:d.title,productCode:d.productCode,publicationRevision:1,sessions:d.sessions,anchors:d.sessions}))}:method==='fixtureStudentDirectory'?studentDirectory(...args):await respond(state,method,args);res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(result));}catch{res.writeHead(500).end('Synthetic interruption');}});
await new Promise(resolve=>backend.listen(0,'127.0.0.1',resolve));
const root=await createFixtureApp(backend.address().port,true);
const put=async(file,body)=>{await mkdir(path.dirname(path.join(root,file)),{recursive:true});await writeFile(path.join(root,file),body);};
const extra=['src/app/admin/v2/students/ManualEnrollment.tsx','src/lib/v2BulkEnrollment.ts','src/lib/v2LiveClassKeys.ts','src/app/admin/v2/students/EndLiveBatch.tsx','src/app/admin/v2/students/actions.ts','src/app/admin/v2/students/page.tsx','src/app/admin/v2/students/students.module.css','src/app/admin/v2/students/enrollment.module.css','src/app/admin/page.tsx','src/app/admin/v2/students/[studentId]/page.tsx','src/app/admin/v2/students/[studentId]/studentAccess.module.css','src/app/admin/v2/study-plan/page.tsx','src/app/admin/v2/study-plan/StudyPlanBoard.tsx','src/app/admin/v2/study-plan/actions.ts','src/app/admin/v2/study-plan/studyPlan.module.css','src/lib/v2StudyPlan.ts','src/app/admin/v2/help/page.tsx','src/app/admin/v2/help/HelpEditor.tsx','src/app/admin/v2/help/actions.ts','src/app/admin/v2/help/help.module.css','src/lib/v2Help.ts','src/lib/mockLogs.ts','src/app/admin/v2/mocks/page.tsx','src/app/admin/v2/mocks/AdminMockOverview.tsx','src/app/admin/v2/mocks/[studentId]/page.tsx','src/app/admin/v2/mocks/mockPerformance.module.css','src/components/mocks/MockChart.tsx','src/components/mocks/MockAnalyticsView.tsx','src/components/mocks/MockHistory.tsx','src/components/mocks/mocks.module.css'];
const testedSourceHashes={};for(const file of [...sources,...extra])testedSourceHashes[file]=createHash('sha256').update(await readFile(path.join(repo,file))).digest('hex');
for(const file of extra){await mkdir(path.dirname(path.join(root,file)),{recursive:true});await copyFile(path.join(repo,file),path.join(root,file));}
await put('src/app/admin/page.tsx',`import {redirect} from 'next/navigation';export default function Page(){redirect('/admin/v2/content');}`);
await put('src/app/admin/v2/content/page.tsx',`export default function Page(){return <h1>Course content</h1>}`);
await put('src/lib/server/v2ContentPublishing.ts',`import {call} from '@/lib/server/fixture';export function isV2ContentPublishingEnabled(){return true;}export async function readContentWorkspace():Promise<{items:{id:string;deleted:boolean;draft_revision:number;published_revision:number|null;document:{title:string}}[];courses:import('@/lib/v2ContentPublishing').ContentCourse[]}>{return call('fixtureContentWorkspace');}`);
await put('src/utils/supabase/server.ts',`import {call} from '@/lib/server/fixture';
type Row={id:string;full_name:string;email:string;is_active:boolean};
type ProfileQuery={select(_fields:string):ProfileQuery;eq(_field:string,_value:string):ProfileQuery;ilike(_field:string,value:string):ProfileQuery;order(_field:string,_options?:{ascending?:boolean}):ProfileQuery;range(from:number,to:number):Promise<{data:Row[]|null;error:{message:string}|null}>};
type ManualRow={id:string;product_code:string;starts_at:string;expires_at:string;revoked_at:string|null;reason:string};
type ManualQuery={select(_fields:string):ManualQuery;eq(_field:string,_value:string):ManualQuery;order(_field:string,_options?:{ascending?:boolean}):Promise<{data:ManualRow[]|null;error:{message:string}|null}>};
type Client={from(table:'v2_manual_access'):ManualQuery;from(table:'profiles'):ProfileQuery;rpc(name:string,args?:Record<string,unknown>):Promise<{data:unknown;error:{message:string}|null}>};
export async function createClient():Promise<Client>{
  const from=(table:string):ManualQuery|ProfileQuery=>{
    if(table==='v2_manual_access'){const manual:ManualQuery={select(){return manual;},eq(){return manual;},async order(){return {data:[],error:null};}};return manual;}
    if(table!=='profiles')throw Error('Unexpected fixture table');
    let pattern='';const query:ProfileQuery={select(){return query;},eq(){return query;},ilike(_field:string,value:string){pattern=value;return query;},order(){return query;},async range(from:number,to:number){return call('fixtureStudentDirectory',pattern,from,to) as Promise<{data:Row[]|null;error:{message:string}|null}>;}};return query;
  };
  // Database functions called directly by Admin actions answer success; these tests do not invoke them.
  return {from,async rpc(){return {data:null,error:null};}} as Client;
}`);
await put('src/lib/server/adminStudentDirectory.ts',`import {call} from '@/lib/server/fixture';export type DirectoryAccess={products:string[];status:'active'|'expired'|'revoked'|'none';expiresAt:string|null};export async function readStudentDirectory(q:string,page:number):Promise<{rows:{id:string;full_name:string|null;email:string|null;is_active:boolean;access:DirectoryAccess|null;batches:number|null}[];hasNext:boolean;error:boolean}>{return call('fixtureStudentDirectory',q,page);}`);
await put('src/lib/server/v2StudyPlan.ts',`import {call} from '@/lib/server/fixture';import {V2_DEFAULT_STUDY_PLAN,parseV2StudyPlan,type V2LibrarySession,type V2StudyPlanRecord} from '@/lib/v2StudyPlan';
export type V2StudyPlanSaveResult={status:'saved';record:V2StudyPlanRecord}|{status:'conflict'|'error';message:string};
export async function readV2StudyPlan():Promise<V2StudyPlanRecord|null>{return (await call('fixtureStudyPlanRead') as V2StudyPlanRecord|null)??{revision:0,plan:V2_DEFAULT_STUDY_PLAN,updatedAt:null};}
export async function saveV2StudyPlan(plan:unknown,expected:unknown):Promise<V2StudyPlanSaveResult>{if(!parseV2StudyPlan(plan))return {status:'error',message:'The Study Plan is incomplete.'};const record=await call('fixtureStudyPlanSave',plan,expected) as V2StudyPlanRecord|null;return record?{status:'saved',record}:{status:'conflict',message:'Another save changed the Study Plan after this page opened. Reload to see it, then make your changes again.'};}
export async function readV2LibrarySessions():Promise<V2LibrarySession[]|null>{return await call('fixtureStudyPlanSessions') as V2LibrarySession[];}`);
await put('src/lib/server/mockLogs.ts',`import {call} from '@/lib/server/fixture';import {parseMockLogs,type MockLog} from '@/lib/mockLogs';
export type AdminMockStudent={id:string;name:string;email:string;batchIds:string[]};
export async function listAdminMockLogs():Promise<{students:AdminMockStudent[];logs:MockLog[]}|null>{const data=await call('fixtureMockLogs') as {students:AdminMockStudent[];logs:unknown};return {students:data.students,logs:parseMockLogs(data.logs)};}`);
await put('src/lib/server/v2Help.ts',`import {call} from '@/lib/server/fixture';import {V2_DEFAULT_HELP_QUESTIONS,parseV2HelpContent,type V2HelpRecord} from '@/lib/v2Help';
export type V2HelpSaveResult={status:'saved';record:V2HelpRecord}|{status:'conflict'|'error';message:string};
export async function readV2HelpContent():Promise<V2HelpRecord|null>{return (await call('fixtureHelpRead') as V2HelpRecord|null)??{revision:0,content:{questions:V2_DEFAULT_HELP_QUESTIONS,email:'',phone:''},updatedAt:null};}
export async function saveV2HelpContent(content:unknown,expected:unknown):Promise<V2HelpSaveResult>{if(!parseV2HelpContent(content))return {status:'error',message:'Some Help content is incomplete.'};const record=await call('fixtureHelpSave',content,expected) as V2HelpRecord|null;return record?{status:'saved',record}:{status:'conflict',message:'Another save changed the Help page after this page opened. Reload to see it, then make your changes again.'};}`);
await put('src/lib/server/v2CourseWorkspace.ts',`export function historyPage(value:unknown){return typeof value==='string'&&/^[1-9]\\d{0,4}$/.test(value)?Number(value):1;}`);
await put('src/lib/server/adminStudentAccess.ts',`export async function readAdminStudentAccess(studentId:string){const expired=studentId.endsWith('602'),failed=studentId.endsWith('603'),empty=studentId.endsWith('604'),batchFailed=studentId.endsWith('605');return {
profile:{error:null,data:{full_name:'Synthetic Student',email:'student@example.test',is_active:true}},purchases:{error:failed?'Unavailable':null,data:[{id:'purchase',confirmed_at:'2026-01-01T00:00:00Z',expires_at:expired?'2026-02-01T00:00:00Z':'2027-01-01T00:00:00Z',revoked_at:null,v2_product_grants:[{product_code:'full_batch'}]}]},
enrollments:{error:batchFailed?'Unavailable':null,data:[{batch_id:'${id(10)}',active:true,revision:1}]},registrations:{error:null,data:[{batch_id:'${id(10)}',active:false,revision:1}]},batches:{status:'ready',drafts:(empty?[]:[
{id:'${id(10)}',productCode:'full_course',title:'Synthetic live batch',events:[{kind:'live'}]},
{id:'${id(11)}',productCode:'full_course',title:'Full Course · Learning library',events:[]},
{id:'${id(12)}',productCode:'di',title:'DI · Learning library',events:[{kind:'outline'}]},
{id:'${id(13)}',productCode:'verbal',title:'Verbal · Learning library',events:[]},
{id:'${id(14)}',productCode:'quant',title:'Quant · Learning library',events:[]},
{id:'${id(15)}',productCode:'quant',title:'Quant live batch',events:[{kind:'live'}]}
]) as import('@/lib/v2Batches').V2BatchDraft[]},checkedAt:Date.parse('2026-11-04T00:00:00Z')};}`);
const reservation=createServer();await new Promise(resolve=>reservation.listen(0,'127.0.0.1',resolve));const port=reservation.address().port;await new Promise(resolve=>reservation.close(resolve));
const origin=`http://127.0.0.1:${port}`,next=path.join(repo,'node_modules/next/dist/bin/next'),env={PATH:process.env.PATH,NODE_ENV:'production',NEXT_TELEMETRY_DISABLED:'1'};
const log=createWriteStream(path.join(output,'fixture-server.log'));const results=[],errors=[],blocked=[];let browser,server;
const until=async(check)=>{for(let n=0;n<100;n++){try{return await check();}catch{await new Promise(r=>setTimeout(r,150));}}throw Error('Condition timed out');};
async function test(name,fn,width=1440,timeZone='Asia/Kolkata'){if(process.env.ADMIN_WORKFLOW_FILTER&&!new RegExp(process.env.ADMIN_WORKFLOW_FILTER).test(name))return;state=initialState();state.templates[0].productCode='quant';state.templates[0].document.title='Synthetic Quant';state.drafts[0].productCode='quant';const context=await browser.newContext({viewport:{width,height:1000},reducedMotion:'reduce',timezoneId:timeZone});await context.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin===origin)return route.continue();blocked.push(url.origin);return route.abort();});const page=await context.newPage();page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message));try{await fn(page);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);results.push({name,status:'passed'});await page.screenshot({path:path.join(output,name.replace(/\W/g,'-')+'.png'),fullPage:true});console.info('PASS '+name);}catch(error){results.push({name,status:'failed',error:error.message});await writeFile(path.join(output,'failed-'+name.replace(/\W/g,'-')+'.json'),JSON.stringify({calls:state.calls,stack:error.stack,recovery:await page.evaluate(()=>Object.fromEntries(Object.entries(sessionStorage)))},null,2));console.error('FAIL '+name+': '+error.message);await page.screenshot({path:path.join(output,'failed-'+name.replace(/\W/g,'-')+'.png'),fullPage:true});}finally{await context.close();}}
function seedCurriculum() {
 const empty={recordings:[],materials:[],preSessionReads:[],postSessionReads:[]};
 const base=structuredClone(state.drafts[0]);
 const libraries=['quant','verbal','di'].map((subject,index)=>({...base,id:id(800+index),productCode:subject,title:subject+' library',events:[],sessions:[
 {key:'ace00001'+id(800+index).slice(8),title:'Read before the course',section:subject,content:structuredClone(empty)},
 {key:id(900+index),title:subject+' foundations',section:subject,content:structuredClone(empty)},
 {key:'ace00002'+id(800+index).slice(8),title:'Read after the course',section:subject,content:structuredClone(empty)}]}));
 state.drafts.push(...libraries);return libraries;
}
const timeButton=(page,label,index=0)=>page.getByRole('button',{name:new RegExp(label.replace(/[()]/g,'\\$&'))}).nth(index);
const pickTime=async(page,label,display,index=0)=>{await timeButton(page,label,index).click();await page.getByRole('option',{name:display,exact:true}).click();};
const timeText=async(page,label,index=0)=>(await timeButton(page,label,index).textContent()).trim();
const button=(page,name)=>page.getByRole('button',{name:name==='Open batch'?/^Open batch:/:name,exact:true});
try{
 const build=spawn(process.execPath,[next,'build','--webpack'],{cwd:root,env,stdio:['ignore','pipe','pipe']});build.stdout.pipe(log,{end:false});build.stderr.pipe(log,{end:false});assert.equal(await new Promise(resolve=>build.on('exit',resolve)),0,'Fixture build failed');
 server=spawn(process.execPath,[next,'start','--hostname','127.0.0.1','--port',String(port)],{cwd:root,env,stdio:['ignore','pipe','pipe']});server.stdout.pipe(log,{end:false});server.stderr.pipe(log,{end:false});await until(async()=>assert.equal((await fetch(origin+'/admin')).status,200));browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||'/usr/bin/chromium'});
 const dragTo=async(page,source,target)=>{await target.scrollIntoViewIfNeeded();await source.scrollIntoViewIfNeeded();const from=await source.boundingBox(),to=await target.boundingBox();await page.mouse.move(from.x+from.width/2,from.y+Math.min(from.height/2,20));await page.mouse.down();await page.mouse.move(from.x+from.width/2+12,from.y+20,{steps:4});await page.mouse.move(to.x+to.width/2,to.y+to.height/2,{steps:12});await page.mouse.up();};
 const slot=(page,week,index)=>page.locator(`[data-slot="Week ${week} · class ${index+1}"]`);
 const weekEnd=(page,week)=>page.locator(`[data-slot="Week ${week} · add a class"]`);
 const noOverflow=async page=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true,'The page scrolls sideways');
 await test('Study Plan arranges classes by drag and drop, saves, and keeps the result',async page=>{
  await page.goto(origin+'/admin/v2/study-plan');await page.getByRole('heading',{name:'Study Plan',exact:true}).waitFor();
  assert.equal(await page.getByRole('navigation',{name:'Admin navigation',exact:true}).getByRole('button',{name:'Study Plan',exact:true}).getAttribute('aria-current'),'page');
  await page.getByText('Students currently see the built-in eight-week timetable',{exact:false}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Save plan',exact:true}).isDisabled(),true);
  // Dragging QA 2 onto QA 1's Sunday swaps the two classes.
  await dragTo(page,slot(page,2,2).getByText('Pipes & Cisterns',{exact:false}),slot(page,1,2));
  await until(async()=>assert.match(await slot(page,1,2).textContent(),/QA 2.*Pipes & Cisterns/));
  assert.match(await slot(page,2,2).textContent(),/QA 1.*Fractions/);
  await page.getByText('Unsaved changes',{exact:true}).waitFor();
  // Take DI 2 off, then put it back at the end of the week with the keyboard-friendly Place here.
  await slot(page,3,0).getByRole('button',{name:'Take DI 2 off the plan'}).click();
  assert.doesNotMatch(await page.locator('[data-week="3"]').textContent(),/DI 2/);
  await page.getByRole('button',{name:/^DI, \d+ of 4 in the plan$/}).click();
  const di2=page.getByRole('button',{name:/^DI 2: Graphical Interpretation\. Not in the plan/});await di2.click();assert.equal(await di2.getAttribute('aria-pressed'),'true');
  await page.getByRole('button',{name:'Place DI 2 in Week 3',exact:true}).click();
  assert.match(await slot(page,3,2).textContent(),/DI 2.*Graphical Interpretation/);
  await page.getByRole('button',{name:/^DI 2: Graphical Interpretation\. Week 3 · class 3/}).waitFor();
  // A week takes as many classes as Admin adds: a fourth class in Week 2.
  await dragTo(page,page.getByRole('button',{name:/^Programme: New event/}),weekEnd(page,2));
  const event=page.getByRole('textbox',{name:'Programme name'});await event.waitFor();await event.fill('Doubt clearing');await event.press('Enter');
  assert.match(await slot(page,2,3).textContent(),/Doubt clearing/);
  // A session without a number can't be placed, and says why.
  await page.getByRole('button',{name:/^Quant, /}).click();await page.getByText('Add a number to its name',{exact:false}).waitFor();
  // A new week, with a mock dragged in and named.
  await page.getByRole('button',{name:'+ Add week 9',exact:true}).click();
  await dragTo(page,page.getByRole('button',{name:/^Mock: New mock/}),weekEnd(page,9));
  const name=page.getByRole('textbox',{name:'Mock name'});await name.waitFor();await name.fill('Practice Mock');await name.press('Enter');
  assert.match(await slot(page,9,0).textContent(),/Practice Mock/);
  await page.getByRole('button',{name:'Save plan',exact:true}).click();await page.getByText(/^Saved ·/).waitFor();
  assert.equal(state.studyPlan.revision,1);assert.equal(state.studyPlan.plan.weeks.length,10);
  assert.deepEqual(state.studyPlan.plan.weeks[1].items[2],{kind:'session',section:'quant',number:2,title:'Pipes & Cisterns + Work & Time + Speed, Time, Distance'});
  assert.deepEqual(state.studyPlan.plan.weeks[2].items.map(item=>item.title).slice(3),['Doubt clearing']);assert.equal(state.studyPlan.plan.weeks[3].items.length,3);
  await page.reload();await page.getByRole('heading',{name:'Study Plan',exact:true}).waitFor();
  assert.match(await slot(page,9,0).textContent(),/Practice Mock/);assert.equal(await page.getByText('Students currently see the built-in',{exact:false}).count(),0);
 });
 await test('Study Plan reports a save made in another tab',async page=>{
  await page.goto(origin+'/admin/v2/study-plan');await page.getByRole('heading',{name:'Study Plan',exact:true}).waitFor();
  state.studyPlan={revision:4,plan:structuredClone(V2_DEFAULT_STUDY_PLAN),updatedAt:'2026-12-15T06:30:00Z'};
  await slot(page,1,0).getByRole('button',{name:'Take Programme off the plan'}).click();
  await page.getByRole('button',{name:'Save plan',exact:true}).click();
  await page.getByRole('alert').filter({hasText:'Another save changed the Study Plan'}).waitFor();assert.equal(state.studyPlan.revision,4);
 });
 await test('Study Plan board reads cleanly on a laptop',async page=>{
  await page.goto(origin+'/admin/v2/study-plan');await page.getByRole('heading',{name:'Study Plan',exact:true}).waitFor();
  await noOverflow(page);await page.screenshot({path:path.join(output,'admin-study-plan.png'),fullPage:true});
 },1280);
 await test('Study Plan board stacks on a phone',async page=>{
  await page.goto(origin+'/admin/v2/study-plan');await page.getByRole('heading',{name:'Study Plan',exact:true}).waitFor();
  await noOverflow(page);await page.screenshot({path:path.join(output,'admin-study-plan-mobile.png'),fullPage:true});
 },390);
 await test('Mock Performance summarises the batch and each student, read-only',async page=>{
  await page.goto(origin+'/admin/v2/mocks');await page.getByRole('heading',{name:'Mock Performance',exact:true,level:1}).waitFor();
  const overview=page.getByRole('region',{name:/^Overview/});const metric=label=>overview.getByText(label,{exact:true}).locator('..').locator('strong').textContent();
  assert.equal(await metric('Full mocks'),'5');assert.equal(await metric('Sectionals'),'11');assert.equal(await metric('Not logged yet'),'1 of 4');assert.equal(await metric('Avg latest score'),'650');
  // Quant: Asha 88/124 = 70.97%, Dev 69/81 = 85.19%, Ira 5/10 = 50%; each student's accuracy first, then the mean.
  assert.equal(await metric('Avg Quant accuracy'),'68.7%');
  const rows=page.locator('tbody tr');assert.equal(await rows.count(),4);assert.match(await rows.first().textContent(),/Ira Shah/);
  await page.getByRole('button',{name:/^Latest/}).click();assert.match(await rows.first().textContent(),/Asha Rao.*685/);
await page.getByLabel('Batch',{exact:true}).selectOption({label:'No live batch'});assert.equal(await rows.count(),1);assert.equal(await metric('Not logged yet'),'1 of 1');await page.getByRole('button',{name:'Clear'}).click();
  await page.getByLabel('Type',{exact:true}).selectOption('sectional');await page.getByLabel('Section',{exact:true}).selectOption('quant');assert.equal(await metric('Sectionals'),'9');assert.equal(await metric('Full mocks'),'0');
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:/^Export CSV/}).click()]);
  const csv=(await readFile(await download.path(),'utf8')).replace(/^\uFEFF/,'').split('\r\n');assert.equal(csv.length,10);assert.match(csv[0],/^Student,Email,Batch,Date,Provider/);assert.ok(csv.slice(1).every(line=>/,Sectional,Quant,/.test(line)));
  await page.getByRole('button',{name:'Clear'}).click();await page.getByPlaceholder('Search by name or email').fill('dev');assert.equal(await rows.count(),1);await page.getByPlaceholder('Search by name or email').fill('');
  assert.equal(await page.getByRole('button',{name:/^(Edit|Delete)/}).count(),0);
  await page.screenshot({path:path.join(output,'admin-mock-performance.png'),fullPage:true});
  await page.getByRole('link',{name:/Asha Rao/}).click();await page.getByRole('heading',{name:'Asha Rao',level:1}).waitFor();
  await page.getByText('Providers used',{exact:true}).locator('..').getByText('Experts’ Global, GMAT Club, GMAT Official, Target Test Prep').waitFor();
  assert.equal(await page.getByRole('region',{name:'Test history'}).locator('tbody > tr').count(),8);assert.equal(await page.getByRole('button',{name:/^(Edit|Delete)/}).count(),0);
  await page.getByRole('region',{name:'Test history'}).getByRole('button',{name:'Details'}).nth(1).click();await page.getByText('Ran out of time on DI.',{exact:false}).waitFor();
  await page.screenshot({path:path.join(output,'admin-mock-student.png'),fullPage:true});
  await page.setViewportSize({width:390,height:900});await page.screenshot({path:path.join(output,'admin-mock-student-mobile.png'),fullPage:true});
 },1440);
 await test('Help editor skips blank questions and points to an unfinished one',async page=>{
  await page.goto(origin+'/admin/v2/help');await page.getByRole('heading',{name:'Help',exact:true,level:1}).waitFor();
  await page.getByRole('button',{name:'Add question',exact:true}).click();
  assert.equal(await page.getByRole('region',{name:'Unsaved changes'}).count(),0,'A blank question alone should not ask to be saved');
  assert.equal(await page.getByRole('textbox',{name:'Question',exact:true}).getAttribute('aria-invalid'),null);
  await page.getByRole('textbox',{name:'Question',exact:true}).fill('Where are the slides?');
  await page.getByRole('button',{name:'Save changes',exact:true}).click();
  await page.getByRole('region',{name:'Unsaved changes'}).getByRole('alert').filter({hasText:'finish the highlighted question'}).waitFor();
  assert.equal(await page.getByRole('textbox',{name:/^Answer/}).getAttribute('aria-invalid'),'true');assert.equal(state.help,undefined);
  await page.waitForTimeout(800);await page.screenshot({path:path.join(output,'admin-help-unfinished.png')});
  await page.getByRole('button',{name:'Discard',exact:true}).click();await page.getByRole('region',{name:'Unsaved changes'}).waitFor({state:'hidden'});
 },1280);
 await test('Help editor changes contact details and adds, reorders and deletes questions',async page=>{
  await page.goto(origin+'/admin/v2/help');await page.getByRole('heading',{name:'Help',exact:true,level:1}).waitFor();
  assert.equal(await page.getByRole('navigation',{name:'Admin navigation',exact:true}).getByRole('button',{name:'Help',exact:true}).getAttribute('aria-current'),'page');
  const questions=page.getByRole('region',{name:/^Common questions/});const titles=()=>questions.locator('li strong').allTextContents();
  assert.equal((await titles()).length,6);
  await page.getByRole('textbox',{name:'Email'}).fill('team@example');await page.getByText('Enter a full email address',{exact:false}).waitFor();
  await page.getByRole('button',{name:'Save changes',exact:true}).click();await page.getByRole('alert').filter({hasText:'Some fields need attention'}).waitFor();assert.equal(state.help,undefined);
  await page.getByRole('textbox',{name:'Email'}).fill('team@example.com');await page.getByRole('textbox',{name:'Phone'}).fill('+91 98765 43210');
  await page.getByRole('button',{name:'Add question',exact:true}).click();
  await page.getByRole('textbox',{name:'Question',exact:true}).fill('Where are the slides?');await page.getByRole('textbox',{name:/^Answer/}).fill('Under each session.\n\nAsk the team if one is missing.');
  await page.getByRole('button',{name:'Done',exact:true}).click();
  await page.getByRole('button',{name:'Move question 7 up',exact:true}).click();
  await page.getByRole('button',{name:'Delete question 1',exact:true}).click();
  assert.deepEqual((await titles()).slice(4),['Where are the slides?','Where do I find the weekly schedule?']);
  await page.getByRole('button',{name:'Save changes',exact:true}).click();await page.getByText(/^Saved ·/).waitFor();
  assert.equal(state.help.revision,1);assert.equal(state.help.content.email,'team@example.com');assert.equal(state.help.content.phone,'+91 98765 43210');
  assert.equal(state.help.content.questions.length,6);assert.deepEqual(state.help.content.questions[4],{question:'Where are the slides?',answer:'Under each session.\n\nAsk the team if one is missing.'});
  await page.reload();await page.getByRole('heading',{name:'Help',exact:true,level:1}).waitFor();assert.equal(await page.getByRole('textbox',{name:'Phone'}).inputValue(),'+91 98765 43210');
  await page.getByRole('textbox',{name:'Phone'}).fill('');state.help.revision=7;await page.getByRole('button',{name:'Save changes',exact:true}).click();
  await page.getByRole('alert').filter({hasText:'Another save changed the Help page'}).waitFor();
 });
 await test('Add student opens a focused enrollment dialog',async page=>{
  await page.goto(origin+'/admin/v2/students');await page.getByRole('heading',{name:'Students',exact:true,level:1}).waitFor();
  await page.getByRole('button',{name:'Add student',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Add a student',exact:true});await dialog.waitFor();
  assert.equal(await dialog.getByRole('radio',{name:/^Full Course/}).isChecked(),true);assert.equal(await dialog.getByRole('checkbox').count(),0);
  await dialog.getByRole('textbox',{name:'Full name'}).fill('Synthetic Learner');await dialog.getByRole('textbox',{name:'Email'}).fill('learner@example.com');
  await page.screenshot({path:path.join(output,'admin-add-student.png')});
  await page.setViewportSize({width:390,height:900});await page.screenshot({path:path.join(output,'admin-add-student-mobile.png')});
  await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
 },1280);
 await test('Several students are enrolled from a pasted list, and only failures are retried',async page=>{
  const sent=[];let failOnce=true;
  await page.route('**/api/admin/v2/manual-enrollment',async route=>{const body=route.request().postDataJSON();sent.push(body);
   if(body.email==='ravi@example.com'&&failOnce){failOnce=false;return route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({error:'The selected live batch is full.'})});}
   return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({studentId:'00000000-0000-4000-8000-000000000001',expiresAt:null})});});
  await page.goto(origin+'/admin/v2/students');await page.getByRole('heading',{name:'Students',exact:true,level:1}).waitFor();
  await page.getByRole('button',{name:'Add student',exact:true}).click();
  await page.getByRole('button',{name:'Several students',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Add several students',exact:true});await dialog.waitFor();
  await dialog.getByRole('textbox',{name:/^Students/}).fill('Full Name,Email address\nAsha Rao,asha@example.com\nRavi Kumar,ravi@example.com\n,\nCareers,');
  await dialog.getByRole('textbox',{name:'Note or payment reference'}).fill('Partner cohort');
  await dialog.getByRole('button',{name:'Enroll students',exact:true}).click();
  await dialog.getByRole('alert').filter({hasText:'1 of 2 could not be enrolled'}).waitFor();
  await dialog.getByText('The selected live batch is full.').waitFor();
  await dialog.getByRole('status').filter({hasText:'1 of 2 enrolled · 2 lines without an email skipped.'}).waitFor();
  assert.deepEqual(sent.map(item=>[item.name,item.email,item.product]),[['Asha Rao','asha@example.com','full_batch'],['Ravi Kumar','ravi@example.com','full_batch']]);
  await page.screenshot({path:path.join(output,'admin-add-students-bulk.png')});
  await dialog.getByRole('button',{name:'Enroll students',exact:true}).click();
  await dialog.getByRole('button',{name:'Done',exact:true}).waitFor();
  assert.equal(sent.length,3,'only the failed student is sent again');assert.equal(sent[2].email,'ravi@example.com');
  assert.notEqual(sent[2].requestId,sent[0].requestId);
 },1280);
 await test('Help editor reads cleanly on a laptop and a phone',async page=>{
  await page.goto(origin+'/admin/v2/help');await page.getByRole('heading',{name:'Help',exact:true,level:1}).waitFor();
  await page.getByRole('button',{name:/^How do I join a live class\?/}).click();
  await noOverflow(page);await page.screenshot({path:path.join(output,'admin-help.png'),fullPage:true});
  await page.setViewportSize({width:390,height:900});await noOverflow(page);await page.screenshot({path:path.join(output,'admin-help-mobile.png'),fullPage:true});
 },1280);
 await test('Batch archive cancellation and restoration preserve the active list',async page=>{
  await page.goto(origin+'/admin/v2/batches');
  await page.getByRole('button',{name:'Archive batch: Synthetic batch',exact:true}).click();
  await page.getByRole('alertdialog',{name:'Archive Synthetic batch',exact:true}).getByRole('button',{name:'Cancel',exact:true}).click();
  assert.equal((state.archives??[]).length,0);
  await page.getByRole('button',{name:'Archive batch: Synthetic batch',exact:true}).click();
  await page.getByRole('alertdialog',{name:'Archive Synthetic batch',exact:true}).getByRole('button',{name:'Archive batch',exact:true}).click();
  await until(async()=>assert.equal(await page.getByRole('button',{name:'Open batch: Synthetic batch',exact:true}).count(),0));
  await button(page,'Archived').click();
  await page.getByRole('button',{name:'Restore batch: Synthetic batch',exact:true}).waitFor();
  await page.screenshot({path:path.join(output,'batch-archived.png'),fullPage:true});
  await page.getByRole('button',{name:'Restore batch: Synthetic batch',exact:true}).click();
  await page.getByRole('alertdialog',{name:'Restore Synthetic batch',exact:true}).getByRole('button',{name:'Restore batch',exact:true}).click();
  await page.getByRole('button',{name:'Archive batch: Synthetic batch',exact:true}).waitFor();
  assert.equal(state.archives[0].archived,false);
 });
 await test('Student directory searches, clears and paginates without claiming course access',async page=>{
  await page.goto(origin+'/admin/v2/students');
  assert.equal(await page.getByRole('link',{name:/^View access:/}).count(),25);
  await page.getByRole('heading',{name:'Students',exact:true}).waitFor();
  await page.addScriptTag({path:path.join(repo,'node_modules/axe-core/axe.min.js')});
  assert.deepEqual(await page.evaluate(async()=>{const r=await window.axe.run(document.querySelector('main'),{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}});return r.violations.map(v=>v.id);}),[]);
  await page.screenshot({path:path.join(output,'students-directory-desktop.png'),fullPage:true});
  await page.getByRole('link',{name:'Next page',exact:true}).click();await until(async()=>assert.equal(await page.getByRole('link',{name:/^View access:/}).count(),1));
  await page.getByLabel('Search by name or email',{exact:true}).fill('Student 02');await button(page,'Search').click();
  assert.equal(new URL(page.url()).searchParams.has('page'),false);assert.equal(await page.getByRole('link',{name:/^View access:/}).count(),1);
  await page.getByText('Inactive account',{exact:true}).waitFor();assert.equal(await page.getByText('Active access',{exact:true}).count(),0);
  await page.getByRole('link',{name:'Clear search',exact:true}).click();await until(async()=>assert.equal(await page.getByRole('link',{name:/^View access:/}).count(),25));assert.equal(await page.getByLabel('Search by name or email',{exact:true}).inputValue(),'');
  await page.getByRole('link',{name:'View access: Synthetic Student 01',exact:true}).click();await page.getByRole('heading',{name:'Synthetic Student',exact:true}).waitFor();
 });
 await test('Student directory empty and failure states offer distinct recovery',async page=>{
  await page.goto(origin+'/admin/v2/students?q=nobody');await page.getByRole('heading',{name:'No students found',exact:true}).waitFor();
  await page.getByRole('link',{name:'Clear search',exact:true}).waitFor();assert.equal(await page.getByRole('link',{name:/^View access:/}).count(),0);
  await page.goto(origin+'/admin/v2/students?q=unavailable');await page.getByRole('alert').filter({hasText:'Students could not be loaded'}).waitFor();
  await page.getByRole('link',{name:'Try again',exact:true}).waitFor();assert.equal(await page.getByText(/students shown/).count(),0);
  await page.goto(origin+'/admin/v2/students?page=99');await page.getByRole('link',{name:'Go to the first page',exact:true}).click();await until(async()=>assert.equal(await page.getByRole('link',{name:/^View access:/}).count(),25));
 });
 await test('Student directory stays readable at narrow browser widths',async page=>{
  await page.goto(origin+'/admin/v2/students');await page.getByRole('link',{name:/^View access:/}).first().waitFor();
  for(const width of [750,390,320]){await page.setViewportSize({width,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);}
 });
 await test('Batch search clears with keyboard focus and preserves the status filter',async page=>{
  await page.goto(origin+'/admin/v2/batches');await button(page,'Not published').click();
  const search=page.getByRole('searchbox',{name:'Find a batch'});await search.fill('No matching course');
  await page.getByRole('heading',{name:'No matching batches',exact:true}).waitFor();
  await button(page,'Clear batch search').click();assert.equal(await search.inputValue(),'');
  assert.equal(await search.evaluate(el=>el===document.activeElement),true);
  assert.equal(await button(page,'Not published').getAttribute('aria-pressed'),'true');
  await button(page,'Open batch').waitFor();
  await page.addScriptTag({path:path.join(repo,'node_modules/axe-core/axe.min.js')});
  const violations=await page.evaluate(async()=>{const r=await window.axe.run(document.querySelector('main'),{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}});return r.violations.map(v=>v.id);});assert.deepEqual(violations,[]);
  await page.screenshot({path:path.join(output,'batch-list-desktop.png'),fullPage:true});
 });
 await test('Batch form keeps seven long curriculum titles and scheduling controls readable',async page=>{
  const [library]=seedCurriculum();const lesson=structuredClone(library.sessions[1]);
  library.sessions.splice(1,1,...Array.from({length:7},(_,index)=>({...structuredClone(lesson),key:id(910+index),title:`QA ${index+1}: Fractions + Percentages + Ratios & Mixtures + Simple and Compound Interest`})));
  await page.goto(origin+'/admin/v2/batches');await button(page,'Create batch').click();
  assert.equal(await page.getByLabel('Date',{exact:true}).count(),7);
  assert.equal(await page.getByRole('checkbox',{name:'Live class',exact:true}).count(),7);
  assert.equal(await page.getByRole('button',{name:/^Remove class [1-7]$/}).count(),0);
  await page.getByLabel('Date',{exact:true}).first().fill('2026-12-10');
  await page.addScriptTag({path:path.join(repo,'node_modules/axe-core/axe.min.js')});
  const violations=await page.evaluate(async()=>{const r=await window.axe.run(document.querySelector('main'),{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}});return r.violations.map(v=>v.id);});assert.deepEqual(violations,[]);
  await page.screenshot({path:path.join(output,'batch-seven-classes.png'),fullPage:true});
 });
 await test('Sessions without live classes keep their content and a weekly pattern dates the rest',async page=>{
  const [library]=seedCurriculum();const lesson=structuredClone(library.sessions[1]);
  library.sessions.splice(1,1,...Array.from({length:4},(_,index)=>({...structuredClone(lesson),key:id(930+index),title:`Session ${index+1}`})));
  await page.goto(origin+'/admin/v2/batches');await button(page,'Create batch').click();
  await page.getByLabel('Batch name',{exact:true}).fill('Pattern batch');
  await page.getByRole('group',{name:'Class 4'}).getByRole('checkbox',{name:'Live class',exact:true}).uncheck();
  await page.getByLabel('First class on',{exact:true}).fill('2026-12-05');
  await button(page,'Fill 3 dates').click();
  assert.deepEqual(await page.getByLabel('Date',{exact:true}).evaluateAll(items=>items.map(item=>item.value)),['2026-12-05','2026-12-06','2026-12-12']);
  await page.getByText('Sat, 5 Dec, 2026',{exact:false}).first().waitFor();
  await button(page,'Undo last change').click();
  assert.deepEqual(await page.getByLabel('Date',{exact:true}).evaluateAll(items=>items.map(item=>item.value)),['','','']);
  await button(page,'Fill 3 dates').click();
  await button(page,'Save batch draft').click();await page.getByRole('heading',{name:'Live classes',exact:true,level:2}).waitFor();
  const created=state.drafts.find(item=>item.title==='Pattern batch');
  assert.equal(created.events.length,3);assert.equal(created.sessions.length,4);
  const linked=state.calls.find(call=>call.method==='saveV2BatchDraft').args[2][0];assert.equal(linked.sessionKeys.length,4);
 });
 await test('Schedule dates can be cleared and undone and recovery can be kept or discarded',async page=>{
  seedCurriculum();await page.goto(origin+'/admin/v2/batches');await button(page,'Create batch').click();
  await page.getByLabel('Batch name',{exact:true}).fill('Recovery walkthrough');
  await page.getByLabel('Date',{exact:true}).fill('2026-12-10');
  await button(page,'Clear date').click();assert.equal(await page.getByLabel('Date',{exact:true}).inputValue(),'');
  await button(page,'Undo last change').click();assert.equal(await page.getByLabel('Date',{exact:true}).inputValue(),'2026-12-10');
  await pickTime(page,'Start time (IST)','8:30 pm');await button(page,'Undo last change').click();assert.match(await timeText(page,'Start time (IST)'),/7:00 pm/);
  page.on('dialog',dialog=>dialog.accept());await page.reload();await button(page,'Create batch').click();
  await page.getByRole('heading',{name:'Continue where you left off'}).waitFor();
  await page.screenshot({path:path.join(output,'recovery-panel.png'),fullPage:true});
  await button(page,'Restore edits').click();assert.equal(await page.getByLabel('Batch name',{exact:true}).inputValue(),'Recovery walkthrough');assert.equal(await page.getByLabel('Date',{exact:true}).inputValue(),'2026-12-10');
  await page.screenshot({path:path.join(output,'schedule-undo.png'),fullPage:true});
  await page.reload();await button(page,'Create batch').click();await button(page,'Start fresh').click();await button(page,'Keep edits').click();await button(page,'Restore edits').waitFor();
  await button(page,'Start fresh').click();await button(page,'Discard edits').click();assert.equal(await page.getByLabel('Batch name',{exact:true}).inputValue(),'');assert.equal(await page.getByLabel('Date',{exact:true}).inputValue(),'');
  await page.reload();await button(page,'Create batch').click();assert.equal(await button(page,'Restore edits').count(),0);assert.equal(state.calls.filter(call=>/saveV2/.test(call.method)).length,0);
 });
 await test('Adding a class focuses its name and Undo restores removed class details',async page=>{
  seedCurriculum();await page.goto(origin+'/admin/v2/batches');await button(page,'Create batch').click();
  await page.getByLabel('Date',{exact:true}).fill('2026-12-10');await pickTime(page,'Start time (IST)','8:30 pm');await button(page,'+ Add extra class').click();
  assert.equal(await page.getByLabel('Class name',{exact:true}).evaluate(el=>el===document.activeElement),true);await page.getByLabel('Class name',{exact:true}).fill('Extra class');
  await button(page,'Remove class 2').click();await button(page,'Undo').click();
  await page.getByRole('heading',{name:'quant foundations',exact:true}).waitFor();assert.equal(await page.getByLabel('Class name',{exact:true}).inputValue(),'Extra class');
  assert.equal(await page.getByLabel('Date',{exact:true}).first().inputValue(),'2026-12-10');assert.match(await timeText(page,'Start time (IST)'),/8:30 pm/);
  assert.equal(await page.getByLabel('Class name',{exact:true}).evaluate(el=>el===document.activeElement),true);assert.equal(state.calls.filter(call=>/saveV2/.test(call.method)).length,0);
 });
 await test('Four primary destinations open directly in course content',async page=>{await page.goto(origin+'/admin');await page.getByRole('heading',{name:'Course content'}).waitFor();assert.equal(new URL(page.url()).pathname,'/admin/v2/content');const nav=page.getByRole('navigation',{name:'Admin navigation',exact:true});assert.equal(await nav.getByRole('button').count(),6);for(const label of ['Course content','Batches','Students','Mock Performance','Study Plan','Help'])await nav.getByRole('button',{name:label,exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Account management',exact:true}).isVisible(),false);await page.getByText('More tools',{exact:true}).click();await button(page,'Account management').waitFor();await button(page,'Payments').waitFor();assert.equal(await nav.getByRole('button',{name:'Students',exact:true}).evaluate(el=>{const box=el.getBoundingClientRect();return box.bottom<=el.parentElement.getBoundingClientRect().bottom;}),true);await page.getByText('More tools',{exact:true}).click();});
 await test('Live batches include combined subjects while content libraries stay separate',async page=>{
  const original=structuredClone(state.templates[0]);state.templates.push({...original,id:id(999),productCode:'full_course',document:{...original.document,title:'Retained combined template'}});state.drafts.push({...structuredClone(state.drafts[0]),id:id(998),productCode:'full_course',title:'Retained combined batch'});
  await page.goto(origin+'/admin/v2/templates');for(const subject of ['Quant','Verbal','DI'])await button(page,subject).waitFor();assert.equal(await button(page,'Full Course').count(),0);assert.equal(await page.getByText(/Retained combined template/).count(),0);
  state.drafts.push({...structuredClone(state.drafts[0]),id:id(997),title:'Recording library',events:[]});await page.goto(origin+'/admin/v2/batches');await page.getByRole('heading',{name:'Retained combined batch',exact:true}).waitFor();assert.equal(await page.getByText('Recording library',{exact:true}).count(),0);assert.equal(await page.getByText('Other batch tools',{exact:true}).count(),0);await page.getByRole('link',{name:'Open course content →',exact:true}).waitFor();assert.equal(state.templates.some(t=>t.id===id(999)),true);assert.equal(state.drafts.some(b=>b.id===id(998)),true);
 });
 await test('Batch overview keeps schedule readable and management actions discoverable',async page=>{
  await page.goto(origin+'/admin/v2/batches');await button(page,'Open batch').click();
  await page.getByRole('heading',{name:'Live classes',exact:true,level:2}).waitFor();await page.getByText('Synthetic live lesson',{exact:true}).waitFor();
  assert.equal(await page.getByLabel('Date',{exact:true}).count(),0);
  const management=page.getByRole('navigation',{name:'Manage this batch',exact:true});
  for(const [name,suffix] of [['Students','students'],['Meeting links','meeting'],['Live seats & completion','live']])assert.ok((await management.getByRole('link',{name,exact:true}).getAttribute('href')).endsWith('/'+suffix));
  await page.addScriptTag({path:path.join(repo,'node_modules/axe-core/axe.min.js')});
  const violations=await page.evaluate(async()=>{const r=await window.axe.run(document.querySelector('main'),{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}});return r.violations.map(v=>v.id);});assert.deepEqual(violations,[]);
  await page.screenshot({path:path.join(output,'batch-overview-desktop.png'),fullPage:true});
  await button(page,'Edit schedule').click();await page.getByLabel('Batch name',{exact:true}).fill('Unsaved batch name');
  page.once('dialog',dialog=>dialog.dismiss());await button(page,'Overview').click();assert.equal(await page.getByLabel('Batch name',{exact:true}).inputValue(),'Unsaved batch name');
  page.once('dialog',dialog=>dialog.accept());await button(page,'Overview').click();await page.getByRole('heading',{name:'Live classes',exact:true,level:2}).waitFor();
  assert.equal(state.calls.filter(call=>/saveV2/.test(call.method)).length,0);
 });
 await test('Mobile navigation closes with Escape',async page=>{await page.goto(origin+'/admin');await button(page,'Open admin navigation').click();await button(page,'Batches').waitFor();await page.keyboard.press('Escape');assert.equal(await button(page,'Open admin navigation').getAttribute('aria-expanded'),'false');},390);
 await test('Tablet navigation remains hidden until opened',async page=>{await page.goto(origin+'/admin');assert.equal(await button(page,'Batches').isVisible(),false);await button(page,'Open admin navigation').click();await button(page,'Batches').waitFor();await page.keyboard.press('Escape');assert.equal(await button(page,'Batches').isVisible(),false);},820);
 await test('Batch calendar cancel preserves date and explicit save is required',async page=>{await page.goto(origin+'/admin/v2/batches');await button(page,'Open batch').click();await button(page,'Edit schedule').click();await page.getByRole('button',{name:'Open calendar for Date',exact:true}).click();let modal=page.getByRole('dialog');await modal.getByRole('button',{name:/Tuesday, 3 November 2026/}).click();await button(modal,'Cancel').click();assert.equal(await page.getByLabel('Date',{exact:true}).inputValue(),'2026-11-02');await page.getByRole('button',{name:'Open calendar for Date',exact:true}).click();modal=page.getByRole('dialog');await modal.getByRole('button',{name:/Tuesday, 3 November 2026/}).click();await button(modal,'Use this date').click();await pickTime(page,'Start time (IST)','8:30 pm');assert.equal(state.drafts[0].events[0].localDate,'2026-11-02');await button(page,'Save changes').click();await page.getByRole('status').filter({hasText:'Draft saved.'}).waitFor();assert.equal(state.drafts[0].events[0].localDate,'2026-11-03');assert.equal(state.drafts[0].events[0].localStartTime,'20:30');assert.equal(state.publications.length,0);},390);
 await test('Calendar keyboard navigation and Escape preserve the draft and return focus',async page=>{
  await page.goto(origin+'/admin/v2/batches');await button(page,'Open batch').click();await button(page,'Edit schedule').click();const trigger=page.getByRole('button',{name:'Open calendar for Date',exact:true});await trigger.click();const modal=page.getByRole('dialog',{name:'Choose a class date',exact:true});await modal.waitFor();const selected=modal.getByRole('button',{name:/Monday, 2 November 2026/});await selected.focus();await page.keyboard.press('ArrowRight');assert.match(await page.evaluate(()=>document.activeElement.getAttribute('aria-label')),/Tuesday, 3 November 2026/);await page.keyboard.press('Enter');assert.equal(state.drafts[0].events[0].localDate,'2026-11-02');await page.keyboard.press('Escape');await until(async()=>assert.equal(await trigger.evaluate(el=>el===document.activeElement),true));assert.equal(await page.getByLabel('Date',{exact:true}).inputValue(),'2026-11-02');assert.equal(state.calls.filter(call=>/saveV2/.test(call.method)).length,0);await trigger.click();await modal.getByRole('button',{name:/Monday, 2 November 2026/}).waitFor();await button(modal,'Cancel').click();
 });
 await test('Calendar shows scheduled classes and selected times without background submission',async page=>{
  await page.goto(origin+'/admin/v2/batches');await button(page,'Open batch').click();await button(page,'Edit schedule').click();await page.getByRole('button',{name:'Open calendar for Date',exact:true}).click();const modal=page.getByRole('dialog',{name:'Choose a class date',exact:true});await modal.getByRole('region',{name:'Classes on selected date'}).getByText('Synthetic live lesson',{exact:true}).waitFor();assert.equal(await modal.getByLabel('Start time (IST)',{exact:true}).count(),0);assert.equal(state.calls.filter(call=>/saveV2/.test(call.method)).length,0);await modal.screenshot({path:path.join(output,'calendar-desktop.png')});await button(modal,'Cancel').click();assert.match(await timeText(page,'Start time (IST)'),/6:00 pm/);
 });
 await test('Mobile calendar is accessible and month year navigation preserves unconfirmed dates',async page=>{
  await page.goto(origin+'/admin/v2/batches');await button(page,'Open batch').click();await button(page,'Edit schedule').click();await page.getByRole('button',{name:'Open calendar for Date',exact:true}).click();const modal=page.getByRole('dialog',{name:'Choose a class date',exact:true});await modal.waitFor();await page.addScriptTag({path:path.join(repo,'node_modules/axe-core/axe.min.js')});const violations=await page.evaluate(async()=>{const r=await window.axe.run(document.querySelector('dialog[open]'),{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}});return r.violations.map(v=>v.id);});assert.deepEqual(violations,[]);assert.equal(await modal.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);await modal.screenshot({path:path.join(output,'calendar-mobile.png')});await modal.getByRole('combobox',{name:/month/i}).selectOption('1');await modal.getByRole('combobox',{name:/year/i}).selectOption('2028');await modal.getByRole('button',{name:/Tuesday, 29 February 2028/}).click();await button(modal,'Use this date').click();assert.equal(await page.getByLabel('Date',{exact:true}).inputValue(),'2028-02-29');assert.equal(state.drafts[0].events[0].localDate,'2026-11-02');
 },390);
 await test('Calendar today and tomorrow follow IST from another browser time zone',async page=>{
  await page.clock.setFixedTime(new Date('2026-11-11T20:00:00Z'));await page.goto(origin+'/admin/v2/batches');await button(page,'Open batch').click();await button(page,'Edit schedule').click();await page.getByRole('button',{name:'Open calendar for Date',exact:true}).click();let modal=page.getByRole('dialog',{name:'Choose a class date',exact:true});await button(modal,'Today').click();await button(modal,'Use this date').click();assert.equal(await page.getByLabel('Date',{exact:true}).inputValue(),'2026-11-12');await page.getByRole('button',{name:'Open calendar for Date',exact:true}).click();modal=page.getByRole('dialog',{name:'Choose a class date',exact:true});await button(modal,'Tomorrow').click();await button(modal,'Use this date').click();assert.equal(await page.getByLabel('Date',{exact:true}).inputValue(),'2026-11-13');assert.equal(state.drafts[0].events[0].localDate,'2026-11-02');
 },1440,'America/Los_Angeles');
 await test('Batch publication requires explicit review then confirmation',async page=>{await page.goto(origin+'/admin/v2/batches');await button(page,'Open batch').click();await button(page,'Edit schedule').click();await button(page,'Review & publish').click();assert.equal(state.publications.length,0);await button(page,'Publish batch').waitFor();await button(page,'Publish batch').waitFor();assert.equal(state.publications.length,0);await button(page,'Cancel review').click();assert.equal(state.publications.length,0);await button(page,'Review & publish').click();await button(page,'Publish batch').waitFor();await button(page,'Publish batch').click();await until(()=>assert.equal(state.publications.length,1));});
 await test('Simple publication review recovers interrupted saves and confirms hiding separately',async page=>{
  await page.goto(origin+'/admin/v2/batches');await button(page,'Open batch').click();await button(page,'Review & publish').click();await button(page,'Publish batch').waitFor();
  assert.equal(await button(page,'Review batch').count(),0);await page.getByRole('heading',{name:'Ready to publish?',exact:true}).waitFor();
  await page.addScriptTag({path:path.join(repo,'node_modules/axe-core/axe.min.js')});
  const violations=await page.evaluate(async()=>{const r=await window.axe.run(document.querySelector('[aria-labelledby="publication-heading"]'),{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}});return r.violations.map(v=>v.id);});assert.deepEqual(violations,[]);
  await page.screenshot({path:path.join(output,'simple-publication-review.png'),fullPage:true});
  state.faults.saveV2BatchPublication={interruptAfterSave:true};await button(page,'Publish batch').click();await page.getByRole('alert').filter({hasText:'Confirmation was interrupted'}).waitFor();
  await button(page,'Publish batch').click();await button(page,'View schedule').waitFor();const saves=state.calls.filter(call=>call.method==='saveV2BatchPublication');assert.deepEqual(saves[0].args,saves[1].args);assert.equal(state.publications[0].revision,1);
  await button(page,'View schedule').click();await button(page,'Review & publish').click();await page.getByRole('heading',{name:'This batch is published',exact:true}).waitFor();assert.equal(await button(page,'Review batch').count(),0);
  await page.getByText('Unpublish batch',{exact:true}).click();await button(page,'Review unpublish').click();await button(page,'Unpublish batch').waitFor();assert.equal(state.publications[0].state,'published');
  await button(page,'Cancel review').click();assert.equal(state.publications[0].state,'published');await button(page,'Review & publish').click();await page.getByText('Unpublish batch',{exact:true}).click();await button(page,'Review unpublish').click();await button(page,'Unpublish batch').click();await button(page,'View schedule').waitFor();assert.equal(state.publications[0].state,'unpublished');
 });
 await test('Curriculum prefills classes and preserves originals through batch publication',async page=>{
  const libraries=seedCurriculum(),originals=structuredClone(libraries);
  await page.goto(origin+'/admin/v2/batches');await button(page,'Create batch').click();
  await page.getByRole('heading',{name:'quant foundations',exact:true}).waitFor();
  assert.equal(await page.getByLabel('Class name',{exact:true}).count(),0);
  assert.equal(await page.getByLabel('Date',{exact:true}).count(),1);
  await page.getByLabel('Batch name',{exact:true}).fill('Weekend Quant');await page.getByLabel('Date',{exact:true}).fill('2026-12-10');
  await page.getByRole('checkbox',{name:'Live class',exact:true}).uncheck();await page.getByText('No date needed · content stays available in this batch',{exact:true}).waitFor();
  assert.equal(await page.getByLabel('Date',{exact:true}).count(),0);
  await page.getByRole('checkbox',{name:'Live class',exact:true}).check();
  assert.equal(await page.getByLabel('Date',{exact:true}).inputValue(),'2026-12-10');
  await page.screenshot({path:path.join(output,'curriculum-create.png'),fullPage:true});
  await button(page,'Save batch draft').click();await page.getByRole('heading',{name:'Live classes',exact:true,level:2}).waitFor();
  const linkedCall=state.calls.find(call=>call.method==='saveV2BatchDraft');assert(linkedCall);assert.equal(linkedCall.args[2][0].batchId,libraries[0].id);
  const created=state.drafts.find(item=>item.title==='Weekend Quant');assert.equal(created.events.length,1);assert.equal(created.events[0].title,'quant foundations');assert.equal(created.events[0].durationMinutes,120);assert.equal(created.sessions.length,1);assert.equal(created.sessions[0].key,id(900));assert.equal(state.publications.length,0);
  for(const original of originals)assert.deepEqual(state.drafts.find(item=>item.id===original.id),original);
  await button(page,'Review & publish').click();await button(page,'Publish batch').click();await button(page,'View schedule').waitFor();assert.equal(state.publications[0].state,'published');
 });
 await test('Full Course pattern dates each subject on its own weekdays',async page=>{
  seedCurriculum();await page.goto(origin+'/admin/v2/batches');await button(page,'Create batch').click();await page.getByLabel('Subject',{exact:true}).selectOption('full_course');
  await page.getByText('For whole-programme classes such as orientation or group mocks, any subject works',{exact:false}).waitFor();
  for(const label of ['DI days','Verbal days','Quant days'])await page.getByRole('group',{name:label,exact:true}).waitFor();
  assert.equal(await page.getByRole('checkbox',{name:'DI days: Fri',exact:true}).isChecked(),true);
  await page.getByLabel('First class on',{exact:true}).fill('2026-12-04');await button(page,'Fill 3 dates').click();
  assert.deepEqual(await page.getByLabel('Date',{exact:true}).evaluateAll(items=>items.map(item=>item.value)),['2026-12-06','2026-12-05','2026-12-04']);
  await page.getByText('More tools',{exact:true}).click();await page.screenshot({path:path.join(output,'full-course-pattern.png'),fullPage:true});
  assert.equal(state.calls.filter(call=>/saveV2/.test(call.method)).length,0);
 });
 await test('Curriculum supports all subjects without scheduling fixed reading pages',async page=>{
  seedCurriculum();await page.goto(origin+'/admin/v2/batches');await button(page,'Create batch').click();await page.getByLabel('Subject',{exact:true}).selectOption('full_course');
  assert.equal(await page.getByLabel('Class name',{exact:true}).count(),0);assert.equal(await page.getByLabel('Date',{exact:true}).count(),3);
  await page.getByLabel('Batch name',{exact:true}).fill('Mixed batch');for(let i=0;i<3;i++)await page.getByLabel('Date',{exact:true}).nth(i).fill('2026-12-'+(10+i));
  await page.addScriptTag({path:path.join(repo,'node_modules/axe-core/axe.min.js')});assert.deepEqual(await page.evaluate(async()=>{const r=await window.axe.run(document.querySelector('[aria-label="New live batch setup"]'),{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}});return r.violations.map(v=>v.id);}),[]);
  await button(page,'Save batch draft').click();await page.getByRole('heading',{name:'Live classes',exact:true,level:2}).waitFor();const created=state.drafts.find(item=>item.title==='Mixed batch');assert.deepEqual(created.events.map(e=>e.section),['quant','verbal','di']);assert.equal(created.sessions.length,3);
 });
 await test('Curriculum missing state directs administrators to course content',async page=>{
  state.drafts=[];state.templates=[];await page.goto(origin+'/admin/v2/batches');await button(page,'Create batch').click();await page.getByText('No course sessions are available for this subject.',{exact:false}).waitFor();assert.equal(await button(page,'Save batch draft').isDisabled(),true);assert.equal(await page.getByLabel('Class name',{exact:true}).count(),0);
 });
 for(const method of ['saveV2TemplateDraft','saveV2BatchDraft'])await test('Curriculum retry preserves the same '+method,async page=>{
  seedCurriculum();const before=state.drafts.length,templatesBefore=state.templates.length;await page.goto(origin+'/admin/v2/batches');await button(page,'Create batch').click();await page.getByLabel('Batch name',{exact:true}).fill('Retry batch');await page.getByLabel('Date',{exact:true}).fill('2026-12-10');state.faults[method]={interruptAfterSave:true};await button(page,'Save batch draft').click();await page.getByRole('alert').filter({hasText:'The save was interrupted'}).waitFor();
  page.on('dialog',d=>d.accept());await page.reload();await button(page,'Create batch').click();await button(page,'Restore edits').click();await button(page,'Retry saving batch').click();await page.getByRole('heading',{name:'Live classes',exact:true,level:2}).waitFor();assert.equal(state.templates.length,templatesBefore+1);assert.equal(state.drafts.length,before+1);const calls=state.calls.filter(item=>item.method===method);assert.deepEqual(calls[0].args,calls[1].args);
 });
 await test('Course review stays in content and publishes without schedule controls',async page=>{
  const [library]=seedCurriculum();await page.goto(origin+'/admin/v2/batches?batch='+library.id+'&review=1');
  await page.waitForURL('**/admin/v2/content/course/'+library.id);
  await button(page,'Publish course changes').waitFor();assert.equal(await button(page,'Publish batch').count(),0);assert.equal(await page.getByRole('button',{name:'Overview',exact:true}).count(),0);
  await page.screenshot({path:path.join(output,'course-review.png'),fullPage:true});
  await button(page,'Publish course changes').click();await button(page,'Back to course content').waitFor();assert.equal(state.publications[0].batchId,library.id);
  await page.goto(origin+'/admin/v2/content/course/'+library.id+'?edit=1&session='+library.sessions[0].key);
  assert.equal(await page.getByLabel('Date',{exact:true}).count(),0);await page.getByRole('heading',{name:'Edit course draft',exact:true}).waitFor();
  assert.equal(await page.getByLabel('Session title',{exact:true}).inputValue(),'Read before the course');assert.equal(await page.getByLabel('Session title',{exact:true}).getAttribute('readonly'),'');
  await page.screenshot({path:path.join(output,'course-readme-edit.png'),fullPage:true});
 });
 await test('Saved classes support rename add remove and undo before a private save',async page=>{
  const original=structuredClone(state.drafts[0]);await page.goto(origin+'/admin/v2/batches');await button(page,'Open batch').click();await button(page,'Edit schedule').click();await page.getByLabel('Class name',{exact:true}).fill('Renamed lesson');await button(page,'+ Add class').click();await page.getByLabel('Class name',{exact:true}).nth(1).fill('Second lesson');await page.getByLabel('Date',{exact:true}).nth(1).fill('2026-12-10');
  await page.getByRole('button',{name:'Remove class 1',exact:true}).click();assert.equal(await page.getByLabel('Class name',{exact:true}).count(),1);await button(page,'Undo').click();assert.equal(await page.getByLabel('Class name',{exact:true}).count(),2);assert.deepEqual(state.drafts[0],original);
  assert.equal(await page.getByLabel('Class name',{exact:true}).nth(0).inputValue(),'Renamed lesson');await button(page,'Save changes').click();await page.getByRole('heading',{name:'Live classes',exact:true,level:2}).waitFor();assert.equal(state.drafts[0].events.filter(e=>e.kind==='live').length,2);assert.ok(state.drafts[0].events.some(e=>e.title==='Renamed lesson'));assert.deepEqual(state.drafts[0].events.find(e=>e.kind==='outline'),original.events.find(e=>e.kind==='outline'));assert.equal(state.publications.length,0);
  await button(page,'Edit schedule').click();await page.getByRole('button',{name:'Remove class 1',exact:true}).click();await button(page,'Save changes').click();await page.getByRole('heading',{name:'Live classes',exact:true,level:2}).waitFor();assert.equal(state.drafts[0].events.filter(e=>e.kind==='live').length,1);
 });
 await test('New session deep link opens the saved draft and keeps four resources editable',async page=>{
  const key=id(970);state.drafts[0].sessions=[{key:id(969),title:'Earlier session',section:'quant',content:{preSessionReads:[],recordings:[],postSessionReads:[],materials:[]}},{key,title:'Ratios workshop',section:'quant',content:Object.fromEntries(['preSessionReads','recordings','postSessionReads','materials'].map((kind,index)=>[kind,[{key:id(980+index),title:'Workshop '+kind,url:'https://example.test/'+kind}]]))}];
  await page.goto(origin+'/admin/v2/batches?batch='+state.drafts[0].id+'&outline=1&session='+key);await page.getByLabel('Session title',{exact:true}).waitFor();assert.equal(await page.getByLabel('Session title',{exact:true}).inputValue(),'Ratios workshop');assert.equal(await page.getByLabel('Choose a session',{exact:false}).inputValue(),key);
  const editor=page.getByRole('region',{name:'Course sessions and content',exact:true});for(const group of await editor.locator('details[role=group]').all()){await group.locator('summary').click();assert.equal(await group.getByLabel('HTTPS link or stored PDF',{exact:true}).isEditable(),true);}assert.equal(await editor.getByLabel('Title',{exact:true}).count(),4);await editor.getByLabel('Title',{exact:true}).first().fill('Updated workshop reading');assert.equal(state.drafts[0].sessions[1].content.preSessionReads[0].title,'Workshop preSessionReads');await button(page,'Save changes').click();await page.getByText('Batch draft saved.',{exact:true}).waitFor();assert.equal(state.drafts[0].sessions[1].content.preSessionReads[0].title,'Updated workshop reading');assert.equal(state.publications.length,0);
 });
 for(const sameHref of [false,true]) await test(`Publication recovery link ${sameHref?'same URL':'changed query'} supports cancel and opens course editing`,async page=>{
  state.drafts[0].sessions=[];await page.goto(origin+'/admin/v2/batches?batch='+state.drafts[0].id+(sameHref?'&outline=1':'&review=1'));if(sameHref)await button(page,'Review & publish').click();await button(page,'Publish batch').waitFor();const link=page.getByRole('link',{name:'Add a course session',exact:true});let confirmations=0;page.once('dialog',async dialog=>{assert.equal(dialog.type(),'beforeunload');confirmations++;await dialog.dismiss()});await link.click();assert.equal(await page.getByRole('heading',{name:'Ready to publish?',exact:true}).isVisible(),true);assert.equal(state.publications.length,0);
  page.once('dialog',async dialog=>{assert.equal(dialog.type(),'beforeunload');confirmations++;await dialog.accept()});await link.click();await page.getByRole('heading',{name:'Edit schedule',exact:true}).waitFor();assert.equal(confirmations,2);await button(page,'Add course session').click();await page.getByLabel('Session title',{exact:true}).fill('Feedback preparation');await button(page,'Save changes').click();await page.getByText('Batch draft saved.',{exact:true}).waitFor();assert.equal(await button(page,'Edit schedule').getAttribute('aria-current'),'page');assert.equal(await page.getByLabel('Session title',{exact:true}).inputValue(),'Feedback preparation');assert.equal(state.publications.length,0);
 });
 await test('Batch filters clear cleanly and creation remains available',async page=>{await page.goto(origin+'/admin/v2/batches');await page.getByLabel('Find a batch',{exact:true}).fill('missing-batch');await page.getByRole('heading',{name:'No matching batches',exact:true}).waitFor();await button(page,'Clear filters').click();await button(page,'Open batch').waitFor();await button(page,'Create batch').waitFor();});
 await test('Every saved live class has independent date and time controls',async page=>{const extra=structuredClone(state.drafts[0].events[0]);extra.key=id(998);extra.title='Second synthetic class';extra.localDate='2026-11-04';state.drafts[0].events.push(extra);await page.goto(origin+'/admin/v2/batches');await button(page,'Open batch').click();await button(page,'Edit schedule').click();assert.equal(await page.getByLabel('Date',{exact:true}).count(),2);assert.equal(await page.getByRole('button',{name:/Start time \(IST\)/}).count(),2);});
 await test('Subject libraries replace the combined library while live batches retain separate controls',async page=>{
  await page.goto(origin+'/admin/v2/students/'+id(601));await page.getByText('Active access',{exact:true}).waitFor();
  const panel=page.getByRole('region',{name:'Batches',exact:true});
  assert.equal(await panel.getByText('Full Course · Learning library',{exact:true}).count(),0);
  assert.equal(await panel.getByRole('link',{name:'Manage enrollment: Synthetic live batch',exact:true}).getAttribute('href'),'/admin/v2/batches/'+id(10)+'/students');
  assert.equal(await panel.getByRole('link',{name:'Manage live registration: Synthetic live batch',exact:true}).getAttribute('href'),'/admin/v2/batches/'+id(10)+'/live');
  await panel.getByText(/^Other batches/).click();
  assert.deepEqual(await panel.locator('details li strong').allTextContents(),['Quant live batch','Quant · Learning library','Verbal · Learning library','DI · Learning library']);
  assert.equal(await panel.locator('details').getByRole('link',{name:/live registration/i}).count(),0);
  await page.screenshot({path:path.join(output,'student-libraries-desktop.png'),fullPage:true});
 });
 await test('Student page shows course access and enrolled batches first',async page=>{
  await page.goto(origin+'/admin/v2/students/'+id(601));
  await page.getByRole('heading',{name:'Synthetic Student',exact:true}).waitFor();await page.getByText('student@example.test',{exact:true}).waitFor();
  await page.getByText('Confirmed 1 Jan 2026 · Expires 1 Jan 2027',{exact:true}).waitFor();await page.getByText('Active access',{exact:true}).waitFor();
  const batches=page.getByRole('region',{name:'Batches',exact:true});
  await batches.getByText('Synthetic live batch',{exact:true}).waitFor();await batches.getByText('Live batch · Sees the schedule · No live seat',{exact:true}).waitFor();
  assert.equal(await page.getByRole('tab').count(),0);
  assert.equal(await batches.getByText('DI · Learning library',{exact:true}).isVisible(),false);
  await batches.getByText(/^Other batches/).click();await batches.getByText('DI · Learning library',{exact:true}).waitFor();
  await page.addScriptTag({path:path.join(repo,'node_modules/axe-core/axe.min.js')});
  assert.deepEqual(await page.evaluate(async()=>{const r=await window.axe.run(document.querySelector('main'),{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}});return r.violations.map(v=>v.id);}),[]);
  await page.screenshot({path:path.join(output,'student-access-desktop.png'),fullPage:true});
 });
 await test('Mobile batch access has accessible actions and no horizontal overflow',async page=>{
  await page.goto(origin+'/admin/v2/students/'+id(601));const panel=page.getByRole('region',{name:'Batches',exact:true});
  await panel.waitFor();await page.addScriptTag({path:path.join(repo,'node_modules/axe-core/axe.min.js')});
  const violations=await page.evaluate(async()=>{const result=await window.axe.run(document.querySelector('[aria-labelledby="batch-access-heading"]'),{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}});return result.violations.map(v=>v.id);});assert.deepEqual(violations,[]);
  for(const link of await panel.getByRole('link').all()){const size=await link.boundingBox();assert.ok(size.height>=44);}
  const first=panel.getByRole('link').first();await first.focus();await page.keyboard.press('Tab');assert.equal(await panel.getByRole('link').nth(1).evaluate(el=>el===document.activeElement),true);
 },390);
 await test('Empty batches show honest group empty states',async page=>{await page.goto(origin+'/admin/v2/students/'+id(604));await page.getByText('Not enrolled in any batch yet.',{exact:true}).waitFor();assert.equal(await page.getByRole('region',{name:'Batches',exact:true}).getByRole('link').count(),0);});
 await test('Unavailable enrollment records never display missing-access statuses',async page=>{await page.goto(origin+'/admin/v2/students/'+id(605));await page.getByText('Batch access could not be loaded. Reload before making changes.',{exact:true}).waitFor();const panel=page.getByRole('region',{name:'Batches',exact:true});assert.equal(await panel.getByText('Not enrolled',{exact:true}).count(),0);assert.equal(await panel.getByRole('link').count(),0);});
 await test('Expired purchases do not imply renewed course access',async page=>{await page.goto(origin+'/admin/v2/students/'+id(602));await page.getByText('Expired',{exact:true}).waitFor();assert.equal(await page.getByText('Active access',{exact:true}).count(),0);await page.getByText('Enrolling in a batch doesn’t renew it.',{exact:false}).waitFor();},390);
 await test('Access load failure is shown instead of an empty entitlement state',async page=>{await page.goto(origin+'/admin/v2/students/'+id(603));await page.getByRole('alert').filter({hasText:'Some access records'}).waitFor();assert.equal(await page.getByText('No V2 purchase is recorded.',{exact:false}).count(),0);});
 assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);
}catch(error){results.push({name:'Harness',status:'failed',error:error.message});console.error(error.message);}finally{await writeFile(path.join(output,'results.json'),JSON.stringify({baseCommit:execFileSync('git',['rev-parse','HEAD'],{cwd:repo,encoding:'utf8'}).trim(),scope:'Actual UI components with synthetic server adapters; not hosted authorization acceptance.',sourceHashes:testedSourceHashes,results,browserErrors:errors,blockedOrigins:blocked},null,2)+'\n');await browser?.close();if(server){const closed=new Promise(r=>server.once('exit',r));server.kill('SIGTERM');await closed;}backend.closeAllConnections();await new Promise(r=>backend.close(r));log.end();await rm(root,{recursive:true,force:true});}
console.info(`${results.filter(item=>item.status==='passed').length} passed; ${results.filter(item=>item.status==='failed').length} failed.`);process.exitCode=results.some(item=>item.status==='failed')?1:0;
