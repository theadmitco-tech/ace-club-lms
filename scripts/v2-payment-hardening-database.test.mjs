import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { withDisposablePostgres } from './helpers/disposable-postgres.mjs';
import { preparePhase3Database, as, json } from './helpers/v2-phase3-fixture.mjs';
const migration='20261128120000_harden_v2_payment_requests.sql';
function setup(db) {
 const f=preparePhase3Database(db);
 for(const name of ['20261113090000_add_v2_sales_catalogue.sql','20261113100000_add_v2_checkout_ledger.sql','20261113110000_add_v2_payment_fulfillment.sql'])db.apply(name);
 return f;
}
test('payment budgets are atomic across workers, private, bounded and resettable',{timeout:120000},()=>withDisposablePostgres(async db=>{
 const f=setup(db);const before=db.query('select jsonb_agg(to_jsonb(p) order by id) from public.profiles p');
 const acl=db.query("select proacl::text from pg_proc where oid='public.fulfill_v2_checkout(uuid,text,text,integer,text)'::regprocedure");
 db.apply(migration);
 assert.equal(db.query('select jsonb_agg(to_jsonb(p) order by id) from public.profiles p'),before);
 assert.equal(db.query("select proacl::text from pg_proc where oid='public.fulfill_v2_checkout(uuid,text,text,integer,text)'::regprocedure"),acl);
 const consume=as(null,`select public.consume_v2_payment_request('${f.admin}')`,'service_role');
 const answers=await Promise.all(Array.from({length:40},()=>db.concurrentQuery(consume)));
 assert.equal(answers.filter(a=>a==='t').length,30);assert.equal(answers.filter(a=>a==='f').length,10);
 assert.equal(db.query(consume),'f');
 assert.equal(db.query('select request_count from public.v2_payment_request_limits'),'30');
 for(const role of ['anon','authenticated'])db.rejects(as(f.admin,`select public.consume_v2_payment_request('${f.admin}')`,role),/permission denied/);
 for(const role of ['anon','authenticated','service_role'])db.rejects(as(f.admin,'select * from public.v2_payment_request_limits',role),/permission denied/);
 db.query("update public.v2_payment_request_limits set window_started_at=now()-interval '61 seconds'");
 assert.equal(db.query(consume),'t');assert.equal(db.query('select request_count from public.v2_payment_request_limits'),'1');
}));
test('hardened fulfillment preserves historical purchases and uses neutral provider references for new captures',{timeout:120000},()=>withDisposablePostgres(async db=>{
 const f=setup(db), b=f.batch('quant');f.publish(b);
 const student=randomUUID(), checkout=randomUUID();
 db.query(`insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data) values('${student}','payment-test@example.invalid',now(),${json({provider:'google'})})`);
 const prepared=JSON.parse(db.query(as(student,`select public.prepare_v2_checkout('${checkout}',array['quant_crash'],array['${b.id}']::uuid[],array[]::uuid[],'Test Student','+919000000000',false)`)));
 db.query(as(null,`select public.claim_v2_checkout_order('${checkout}'); select public.attach_v2_checkout_order('${checkout}','order_hardening')`,'service_role'));
 db.apply(migration);
 const fulfill=as(null,`select public.fulfill_v2_checkout('${checkout}','order_hardening','pay_hardening',${prepared.amountPaise},'INR')`,'service_role');
 assert.equal(JSON.parse(db.query(fulfill)).state,'fulfilled');
 assert.equal(db.query("select payment_reference from public.v2_purchases where student_id='"+student+"'"),'razorpay:pay_hardening');
 const saved=db.query('select to_jsonb(p) from public.v2_purchases p');
 assert.equal(JSON.parse(db.query(fulfill)).replayed,true);
 assert.equal(db.query('select to_jsonb(p) from public.v2_purchases p'),saved);
}));
