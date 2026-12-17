import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {withDisposablePostgres} from './helpers/disposable-postgres.mjs';
import {applyLatestMigrations} from './helpers/v2-latest-migrations.mjs';
import {preparePhase3Database,as,literal,json} from './helpers/v2-phase3-fixture.mjs';

// Synthetic accounts, batches and payments in a disposable database; no hosted connection is used.
function setup(db){
 const f=preparePhase3Database(db);applyLatestMigrations(db);
 const libraries=Object.fromEntries(['quant','verbal','di'].map(section=>{const b=f.batch(section);f.publish(b);db.query(as(f.admin,`select public.set_v2_library_source('${section}','${b.id}')`));return [section,b];}));
 const live=f.batch('full_course',true);f.publish(live);
 const student=()=>{const id=randomUUID();db.query(`insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data) values('${id}','${id}@example.invalid',now(),${json({provider:'google'})})`);return id;};
 const prepareSQL=(s,products,batches=[],liveIds=batches,upgrade=false,id=randomUUID())=>as(s,`select public.prepare_v2_checkout('${id}',array[${products.map(literal).join(',')}]::text[],array[${batches.map(b=>literal(b.id)).join(',')}]::uuid[],array[${liveIds.map(b=>literal(b.id)).join(',')}]::uuid[],'QA Student','+919000000000',${upgrade})`);
 const prepare=(...args)=>JSON.parse(db.query(prepareSQL(...args)));
 const renewalSQL=(s,id=randomUUID())=>as(s,`select public.prepare_v2_renewal('${id}','QA Student','+919000000000')`);
 const attach=c=>{assert.equal(db.query(as(null,`select public.claim_v2_checkout_order('${c.id}')`,'service_role')),'t');db.query(as(null,`select public.attach_v2_checkout_order('${c.id}','order_${c.id.replaceAll('-','')}')`,'service_role'));};
 const captureSQL=(c,amount=c.amountPaise)=>as(null,`select public.fulfill_v2_checkout('${c.id}','order_${c.id.replaceAll('-','')}','pay_${c.id.replaceAll('-','')}',${amount},'INR')`,'service_role');
 // Pays a prepared checkout; paidAt backdates the payment to test dated scenarios.
 const pay=(c,paidAt=null)=>{attach(c);if(paidAt)db.query(`update public.v2_checkout_intents set verified_at='${paidAt}' where id='${c.id}'`);return JSON.parse(db.query(captureSQL(c)));};
 const buy=(s,products,paidAt=null,batches=[])=>{const c=prepare(s,products,batches);assert.equal(pay(c,paidAt).state,'fulfilled');return c;};
 const access=s=>JSON.parse(db.query(as(s,'select public.get_my_v2_access()')));
 const portal=s=>JSON.parse(db.query(as(s,'select public.get_my_v2_portal()')));
 const expiry=s=>db.query(`select to_char(public.v2_portal_expires_at('${s}') at time zone 'UTC','YYYY-MM-DD HH24:MI')`);
 const fromNow=months=>db.query(`select to_char((statement_timestamp()+interval '${months} months') at time zone 'UTC','YYYY-MM-DD')`);
 return {...f,libraries,live,student,prepare,prepareSQL,renewalSQL,attach,captureSQL,pay,buy,access,portal,expiry,fromNow};
}

test('course page pricing, one portal end date, renewal and payment safety',{timeout:300000},()=>withDisposablePostgres(async db=>{
 const f=setup(db);
 const quote=codes=>JSON.parse(db.query(as(f.student(),`select public.quote_v2_products(array[${codes.map(literal).join(',')}]::text[])`))).amount_paise;
 assert.deepEqual([quote(['quant_crash']),quote(['quant_crash','verbal_crash']),quote(['quant_crash','verbal_crash','di_crash']),quote(['full_batch'])],[1000000,1800000,2500000,3000000]);

 // New student: one, then two more subjects; the bundle counts only the new subjects.
 const a=f.student();
 assert.equal(f.buy(a,['quant_crash']).amountPaise,1000000);
 assert.deepEqual(f.access(a).map(x=>x.product_code),['quant_crash']);
 assert.equal(f.expiry(a).slice(0,10),f.fromNow(3));
 assert.equal(db.query(`select count(*) from public.v2_batch_enrollments where student_id='${a}' and active and batch_id='${f.libraries.quant.id}'`),'1','recorded subjects open through the shared library');
 assert.equal(db.query(`select count(*) from public.v2_live_registrations where student_id='${a}'`),'0','recorded subjects include no live seat');
 db.rejects(f.prepareSQL(a,['quant_crash']),/already have one of these courses/);
 db.rejects(f.prepareSQL(a,['quant_crash','verbal_crash']),/already have one of these courses/);
 assert.equal(f.buy(a,['verbal_crash','di_crash']).amountPaise,1800000);
 assert.deepEqual(f.access(a).map(x=>x.product_code),['di_crash','quant_crash','verbal_crash']);
 assert.equal(f.portal(a).renewal,null,'no renewal while the portal is open');
 db.rejects(f.renewalSQL(a),/still active/);

 // Owns Quant and Verbal; DI alone is the single-subject price.
 const b=f.student();f.buy(b,['quant_crash','verbal_crash']);
 assert.equal(f.prepare(b,['di_crash']).amountPaise,1000000);

 // Shape rules: no live seat with recordings, Live needs exactly its batch, upgrades are gone.
 const c=f.student();
 db.rejects(f.prepareSQL(c,['quant_crash'],[f.live]),/do not include a live batch/);
 db.rejects(f.prepareSQL(c,['full_batch'],[]),/Choose one live batch/);
 db.rejects(f.prepareSQL(c,['full_batch'],[f.live],[]),/Choose one live batch/);
 db.rejects(f.prepareSQL(c,['quant_crash'],[],[],true),/new purchase/);
 db.rejects(f.prepareSQL(c,['full_batch'],[f.libraries.quant]),/Published live batch unavailable/);
 const live=f.buy(c,['full_batch'],null,[f.live]);
 assert.equal(live.amountPaise,3000000);
 assert.equal(db.query(`select count(*) from public.v2_live_registrations where student_id='${c}' and active and batch_id='${f.live.id}'`),'1');
 assert.deepEqual(f.portal(c).owned,['di_crash','full_batch','quant_crash','verbal_crash'],'Live includes every subject');
 db.rejects(f.prepareSQL(c,['di_crash']),/already have one of these courses/);

 // Quant on 1 Jan, DI on 15 Feb: both until 15 May. Then the portal has ended.
 const d=f.student();
 f.buy(d,['quant_crash'],'2026-01-01T00:00:00Z');
 assert.equal(f.expiry(d),'2026-04-01 00:00');
 f.buy(d,['di_crash'],'2026-02-15T00:00:00Z');
 assert.equal(f.expiry(d),'2026-05-15 00:00');
 assert.deepEqual(f.access(d),[],'nothing opens after the end date');
 assert.deepEqual(f.portal(d).renewal,{amountPaise:25000,currency:'INR',months:1});
 // Renewal: Rs 250 reopens everything bought before for one month.
 const renewal=JSON.parse(db.query(f.renewalSQL(d)));
 assert.equal(renewal.amountPaise,25000);
 db.rejects(f.renewalSQL(d),/active checkout already exists/);
 assert.equal(f.pay(renewal).state,'fulfilled');
 assert.deepEqual(f.access(d).map(x=>x.product_code),['di_crash','quant_crash']);
 assert.equal(f.expiry(d).slice(0,10),f.fromNow(1));
 assert.equal(JSON.parse(db.query(f.captureSQL(renewal))).replayed,true,'a repeated confirmation does not extend twice');
 assert.equal(f.expiry(d).slice(0,10),f.fromNow(1));
 assert.equal(JSON.parse(db.query(as(d,'select public.get_my_v2_checkouts()')))[0].renewal,true);

 // Expired portal, new subject: the course price only, and three months for everything.
 const e=f.student();f.buy(e,['quant_crash'],'2026-01-01T00:00:00Z');
 assert.deepEqual(f.access(e),[]);
 assert.equal(f.buy(e,['verbal_crash']).amountPaise,1000000);
 assert.deepEqual(f.access(e).map(x=>x.product_code),['quant_crash','verbal_crash']);
 assert.equal(f.expiry(e).slice(0,10),f.fromNow(3));

 // A purchase under the earlier six-month rule keeps its later end date after a new purchase.
 const g=f.student();
 db.query(`update public.profiles set is_active=true where id='${g}';select public.grant_v2_purchase('${g}',array['quant_crash'],'legacy:${g}',statement_timestamp()-interval '1 month','a1000000-0000-4000-8000-000000000002',1000000,'INR')`);
 const legacyEnd=f.expiry(g);
 f.buy(g,['verbal_crash']);
 assert.equal(f.expiry(g),legacyEnd);
 assert.deepEqual(f.access(g).map(x=>[x.product_code,new Date(x.expires_at).toISOString().slice(0,16).replace('T',' ')]),[['quant_crash',legacyEnd],['verbal_crash',legacyEnd]]);

 // Failed or mismatched payments change nothing; renewal needs an earlier purchase.
 const h=f.student();const pending=f.prepare(h,['quant_crash']);f.attach(pending);
 db.rejects(f.captureSQL(pending,1),/does not match/);
 assert.deepEqual(f.access(h),[]);assert.equal(f.expiry(h),'');
 db.rejects(f.renewalSQL(f.student()),/no purchased course to renew/);
 db.rejects(as(f.student(),'select public.v2_portal_expires_at(auth.uid())'),/permission denied/);
}));
