import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {withDisposablePostgres} from './helpers/disposable-postgres.mjs';
import {applyLatestMigrations} from './helpers/v2-latest-migrations.mjs';
import {preparePhase3Database,as,literal,json} from './helpers/v2-phase3-fixture.mjs';
// Same synthetic checkout helpers as v2-checkout-database.test.mjs, on the full migration chain.
function setup(db){
 const f=preparePhase3Database(db);applyLatestMigrations(db);
 for(const section of ['quant','verbal','di']){const library=f.batch(section);f.publish(library);db.query(as(f.admin,`select public.set_v2_library_source('${section}','${library.id}')`));}
 const student=(active=false,google=true)=>{const id=randomUUID();db.query(`insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data) values('${id}','${id}@example.invalid',now(),${json({provider:google?'google':'email'})})`);if(active)db.query(`update public.profiles set is_active=true where id='${id}'`);return id;};
 const prepareSQL=(s,batches,live=[],upgrade=false,id=randomUUID())=>as(s,`select public.prepare_v2_checkout('${id}',array[${batches.map(b=>literal(b.product==='full_course'?'full_batch':b.product+'_crash')).join(',')}],array[${batches.map(b=>literal(b.id)).join(',')}]::uuid[],array[${live.map(b=>literal(b.id)).join(',')}]::uuid[],'QA Student','+919000000000',${upgrade})`);
 const prepare=(...args)=>JSON.parse(db.query(prepareSQL(...args)));
 const attach=id=>{const order='order_'+id.replaceAll('-','');assert.equal(db.query(as(null,`select public.claim_v2_checkout_order('${id}')`,'service_role')),'t');db.query(as(null,`select public.attach_v2_checkout_order('${id}','${order}')`,'service_role'));return order;};
 const capture=(c,order='order_'+c.id.replaceAll('-',''),amount=c.amountPaise)=>JSON.parse(db.query(as(null,`select public.fulfill_v2_checkout('${c.id}','${order}','pay_${c.id.replaceAll('-','')}',${amount},'INR')`,'service_role')));
 const access=s=>JSON.parse(db.query(as(s,'select public.get_my_v2_access()')));
 return {...f,student,prepare,prepareSQL,attach,capture,access};
}

// Synthetic accounts, batches and payments in a disposable database; no hosted connection is used.
test('Admins set each batch\'s live seats; checkout, payment and Admin seats all respect it',{timeout:240000},()=>withDisposablePostgres(async db=>{
 const f=setup(db),b=f.batch('full_course',true),other=f.batch('quant',true);f.publish(b);f.publish(other);
 const limit=batch=>JSON.parse(db.query(as(f.admin,`select public.get_v2_batch_seat_limit('${batch.id}')`)));
 const setLimit=(batch,n,who=f.admin)=>as(who,`select public.set_v2_batch_seat_limit('${batch.id}',${n})`);
 const availability=()=>JSON.parse(db.query(as(f.student(),'select public.list_v2_live_availability()')));
 assert.deepEqual(limit(b),{limit:8,taken:0},'batches without a value keep eight');
 db.rejects(setLimit(b,3,f.student()),/Active Admin access required/);
 for(const bad of [0,501])db.rejects(setLimit(b,bad),/between 1 and 500/);

 assert.deepEqual(JSON.parse(db.query(setLimit(b,3))),{limit:3,taken:0});
 assert.equal(availability().find(a=>a.batchId===b.id).capacity,3);
 assert.equal(availability().find(a=>a.batchId===other.id).capacity,8);
 const students=Array.from({length:5},()=>f.student());
 const results=await Promise.allSettled(students.map(s=>db.concurrentQuery(f.prepareSQL(s,[b],[b]))));
 assert.equal(results.filter(r=>r.status==='fulfilled').length,3,'only three checkouts hold a seat');
 const held=results.filter(r=>r.status==='fulfilled').map(r=>JSON.parse(r.value));
 for(const c of held){f.attach(c.id);assert.equal(f.capture(c).state,'fulfilled');}
 assert.equal(db.query(`select count(*) from public.v2_live_registrations where batch_id='${b.id}' and active`),'3');
 assert.equal(availability().find(a=>a.batchId===b.id).placesRemaining,0);

 const waiting=students[results.findIndex(r=>r.status==='rejected')];
 // Course access without a seat (an Admin enrollment), then the Admin seat path respects the limit.
 db.query(as(f.admin,`select public.grant_v2_manual_enrollment('${randomUUID()}','${waiting}','full_batch','${b.id}',false,'Seat limit check')`));
 db.rejects(as(f.admin,`select public.set_v2_live_registration('${b.id}','${waiting}',true,0)`),/Live batch is full/);
 db.rejects(setLimit(b,2),/3 live seats are already taken/);
 assert.deepEqual(JSON.parse(db.query(setLimit(b,4))),{limit:4,taken:3});
 db.query(as(f.admin,`select public.set_v2_live_registration('${b.id}','${waiting}',true,0)`));
 assert.equal(db.query(`select count(*) from public.v2_live_registrations where batch_id='${b.id}' and active`),'4');
 db.rejects(as(f.student(),'select count(*) from public.v2_batch_seat_limits'),/permission denied/);
}));
