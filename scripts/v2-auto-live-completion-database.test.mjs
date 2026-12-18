import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {withDisposablePostgres} from './helpers/disposable-postgres.mjs';
import {applyLatestMigrations} from './helpers/v2-latest-migrations.mjs';
import {preparePhase3Database,as} from './helpers/v2-phase3-fixture.mjs';

// Synthetic accounts and batches in a disposable database; no hosted connection is used.
test('live classes complete on their own after they end and ask registered students for feedback',{timeout:240000},()=>withDisposablePostgres(async db=>{
 const f=preparePhase3Database(db);applyLatestMigrations(db);
 for(const section of ['quant','verbal','di']){const l=f.batch(section);f.publish(l);db.query(as(f.admin,`select public.set_v2_library_source('${section}','${l.id}')`));}
 const b=f.batch('full_course',true);f.publish(b);
 const student=()=>{const id=randomUUID();db.query(`insert into auth.users(id,email,email_confirmed_at) values('${id}','${id}@example.invalid',now())`);return id;};
 const seated=student(),unseated=student();
 db.query(as(f.admin,`select public.grant_v2_manual_enrollment('${randomUUID()}','${seated}','full_batch','${b.id}',true,'Automatic completion check')`));
 db.query(as(f.admin,`select public.grant_v2_manual_enrollment('${randomUUID()}','${unseated}','full_batch','${b.id}',false,'Automatic completion check')`));
 const ends=db.query(`select e->>'endsAt' from public.v2_batch_publication_revisions p,jsonb_array_elements(p.document->'events') e where p.batch_id='${b.id}' and e->>'kind'='live'`);
 const run=at=>Number(db.query(`select public.v2_complete_ended_live_classes('${b.id}',timestamptz '${ends}'+interval '${at}')`));
 const owed=s=>Number(db.query(`select count(*) from public.v2_feedback_obligations where student_id='${s}' and batch_id='${b.id}' and source='live'`));
 const completions=()=>db.query(`select count(*) from public.v2_live_class_completions where batch_id='${b.id}'`);

 // Without a session mapping there is nothing to ask feedback about, so the class stays open.
 assert.equal(run('1 hour'),0);assert.equal(completions(),'0');
 db.query(as(f.admin,`select public.set_v2_live_session_mapping('${b.id}','${b.eventKey}','${b.sessionKey}',1)`));

 assert.equal(run('-1 hour'),0,'not before the class ends');
 assert.equal(run('10 minutes'),0,'not during the 15 minutes allowed for overrunning');
 assert.equal(run('4 days'),0,'classes that ended long ago never complete automatically');
 assert.equal(completions(),'0');

 assert.equal(run('20 minutes'),1);
 assert.equal(db.query(`select automatic::text||'/'||coalesce(actor_id::text,'none') from public.v2_live_class_completions where batch_id='${b.id}'`),'true/none');
 assert.equal(owed(seated),1,'the student with a live seat is asked for feedback');
 assert.equal(owed(unseated),0,'students without a live seat are not');
 assert.equal(run('1 day'),0,'completing again changes nothing');assert.equal(owed(seated),1);

 // The class list shows it as complete, and an Admin completing it again is a harmless replay.
 const status=JSON.parse(db.query(as(f.admin,`select public.list_v2_live_class_status('${b.id}')`)));
 assert.ok(status[0].completedAt);
 assert.equal(JSON.parse(db.query(as(f.admin,`select public.complete_v2_learning_live_class('${b.id}','${b.eventKey}',1)`))).replayed,true);

 // The site-facing entry points: students only reach their own seated batches; the Admin one needs an Admin.
 assert.equal(db.query(as(seated,'select public.complete_my_ended_v2_live_classes()')),'0');
 assert.equal(db.query(as(unseated,'select public.complete_my_ended_v2_live_classes()')),'0');
 db.rejects(as(seated,`select public.complete_ended_v2_live_classes('${b.id}')`),/Active Admin access required/);
 assert.equal(db.query(as(f.admin,`select public.complete_ended_v2_live_classes('${b.id}')`)),'0');
 db.rejects(as(seated,`select public.v2_complete_ended_live_classes('${b.id}',now())`),/permission denied/);
 db.rejects(`insert into public.v2_live_class_completions(batch_id,event_key,publication_revision) values('${b.id}','${randomUUID()}',1)`,/v2_live_completion_actor/);
}));
