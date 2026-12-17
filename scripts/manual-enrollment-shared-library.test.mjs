import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { withDisposablePostgres } from './helpers/disposable-postgres.mjs';
import { preparePhase3Database, as, literal, json } from './helpers/v2-phase3-fixture.mjs';
import { applyLatestMigrations } from './helpers/v2-latest-migrations.mjs';

test('manual access, shared content and one live cohort preserve payment and access boundaries', { timeout: 120000 }, () => withDisposablePostgres(async db => {
  const f = preparePhase3Database(db);
  // Every later migration in name order, which is the order Production receives them.
  applyLatestMigrations(db);
  const rpc = (actor, name, args = '') => JSON.parse(db.query(as(actor, `select to_jsonb(public.${name}(${args}))`)) || 'null');
  const student = () => { const id = randomUUID(); db.query(`insert into auth.users(id,email) values('${id}','${id}@example.invalid')`); return id; };
  const library = f.batch('quant'), old = f.batch('quant', true), next = f.batch('quant', true);
  [library, old, next].forEach(b => f.publish(b));
  db.query(as(f.admin, `select public.set_v2_library_source('quant',${literal(library.id)})`));
  const s = student(), t = student(), token = randomUUID();
  const grant = (id, batch, live = false, request = randomUUID()) => rpc(f.admin, 'grant_v2_manual_enrollment', `${literal(request)},${literal(id)},'quant_crash',${literal(batch.id)},${live},'Offline enrollment'`);
  assert.equal(grant(s, old, true, token).replayed, false);
  assert.equal(grant(s, old, true, token).replayed, true);
  assert.equal(db.query(`select count(*) from public.v2_manual_access where student_id='${s}'`), '1');
  assert.equal(db.query(`select count(*) from public.v2_purchases`), '0');
  assert.equal(db.query(`select expires_at=starts_at+interval '6 months' from public.v2_manual_access where student_id='${s}'`), 't');
  assert.equal(rpc(s, 'can_access_v2_product', "'quant_crash','quant'"), true);
  assert.equal(rpc(s, 'can_access_v2_product', "'verbal_crash','verbal'"), false);
  db.rejects(as(s, `select public.grant_v2_manual_enrollment('${randomUUID()}','${s}','full_batch',null,false,'Forged')`), /Active Admin access required/);
  db.rejects(as(f.admin, `select public.set_v2_batch_enrollment('${next.id}','${s}',true,0)`), /active live batch/);
  const before = db.query(`select count(*) from public.v2_manual_access`);
  db.rejects(as(f.admin, `select public.grant_v2_manual_enrollment('${randomUUID()}','${s}','quant_crash','${next.id}',true,'Second cohort')`), /active live batch/);
  assert.equal(db.query(`select count(*) from public.v2_manual_access`), before);
  grant(t, next, true);
  const course = (id, batch) => rpc(id, 'get_my_v2_published_course', literal(batch.id));
  assert.deepEqual(course(s, old).sessions, course(t, next).sessions);
  assert.equal(course(s, old).sessions[0].key, library.sessionKey);
  assert.equal(rpc(s, 'get_my_v2_learning_state', literal(old.id)).liveRegistered, true);
  const item = randomUUID();
  const doc = { title: 'Updated shared reading', kind: 'preSessionReads', url: 'https://example.test/shared', targets: [{ batchId: library.id, sessionKey: library.sessionKey, publicationRevision: 1, placement: 'session', anchorKey: null, replaceKey: null, order: 10 }] };
  rpc(f.admin, 'save_v2_content_item', `${literal(item)},0,${literal(randomUUID())},${json(doc)}`);
  assert.ok(!course(s, old).sessions[0].content.preSessionReads.some(x => x.title === doc.title));
  const scope = rpc(f.admin, 'v2_content_scope', `${literal(item)},1,'publish'`);
  assert.ok(scope.targets.some(target => target.batchId === old.id));
  assert.ok(scope.targets.some(target => target.batchId === next.id));
  rpc(f.admin, 'publish_v2_content_item', `${literal(item)},1,'publish',${literal(randomUUID())},${literal(scope.fingerprint)}`);
  assert.deepEqual(course(s, old).sessions, course(t, next).sessions);
  assert.ok(course(s, old).sessions[0].content.preSessionReads.some(x => x.title === doc.title));
  assert.ok(rpc(s, 'get_my_v2_content_placements', literal(old.id)).some(x => x.sessionKey === library.sessionKey));
  const newcomer = f.batch('quant', true); f.publish(newcomer); const u = student(); grant(u, newcomer, true);
  assert.deepEqual(course(s, old).sessions, course(u, newcomer).sessions);
  // A source draft stays private; publishing its next revision updates every cohort.
  db.query(`insert into public.v2_course_batch_revisions(batch_id,revision,document,request,fingerprint,request_id,actor_id)
    select batch_id,2,jsonb_set(document,'{sessions,0,title}','"Revised source session"'),request,fingerprint,'${randomUUID()}',actor_id from public.v2_course_batch_revisions where batch_id='${library.id}' and revision=1`);
  assert.notEqual(course(s, old).sessions[0].title, 'Revised source session');
  db.query(`insert into public.v2_batch_publication_revisions(batch_id,batch_revision,revision,document,request,fingerprint,request_id,actor_id)
    select batch_id,2,2,document,request,fingerprint,'${randomUUID()}',actor_id from public.v2_batch_publication_revisions where batch_id='${library.id}' and revision=1`);
  assert.equal(course(s, old).sessions[0].title, 'Revised source session');
  assert.deepEqual(course(s, old).sessions, course(t, next).sessions);
  assert.deepEqual(course(s, old).sessions, course(u, newcomer).sessions);
  const contenders = [f.batch('quant', true), f.batch('quant', true)]; contenders.forEach(b => f.publish(b));
  const parallel = student();
  grant(parallel, library);
  const results = await Promise.allSettled(contenders.map(b => db.concurrentQuery(as(f.admin, `select public.set_v2_batch_enrollment('${b.id}','${parallel}',true,0)`))));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  db.rejects(as(f.admin, `select public.end_v2_live_batch('${s}','${old.id}',0,0)`), /Enrollment changed/);
  db.query(as(f.admin, `select public.end_v2_live_batch('${s}','${old.id}',1,1)`));
  assert.equal(db.query(`select active from public.v2_live_registrations where student_id='${s}' and batch_id='${old.id}'`), 'f');
  assert.equal(rpc(s, 'can_access_v2_product', "'quant_crash','quant'"), true);
  grant(s, next, true);
  assert.equal(db.query(`select count(*) from public.v2_live_registrations where student_id='${s}' and active`), '1');
  const full = f.batch('quant', true); f.publish(full);
  for (let i = 0; i < 8; i++) grant(student(), full, true);
  const ninth = student();
  db.rejects(as(f.admin, `select public.grant_v2_manual_enrollment('${randomUUID()}','${ninth}','quant_crash','${full.id}',true,'Offline enrollment')`), /Live batch is full/);
  assert.equal(db.query(`select count(*) from public.v2_manual_access where student_id='${ninth}'`), '0');
  assert.equal(db.query(`select is_active from public.profiles where id='${ninth}'`), 'f');
  db.query(`update public.v2_manual_access set revoked_at=now() where student_id='${s}'`);
  assert.equal(course(s, old), null);
  assert.deepEqual(rpc(s, 'get_my_v2_access'), []);
  db.query(`update public.v2_manual_access set expires_at=now()-interval '1 minute', starts_at=now()-interval '7 months' where student_id='${t}'`);
  assert.equal(course(t, next), null);
  const verbal = f.batch('verbal'), di = f.batch('di'), combined = f.batch('full_course', true);
  [verbal, di, combined].forEach(batch => f.publish(batch));
  db.query(as(f.admin, `select public.set_v2_library_source('verbal','${verbal.id}');select public.set_v2_library_source('di','${di.id}')`));
  const fullStudent = student();
  rpc(f.admin, 'grant_v2_manual_enrollment', `'${randomUUID()}','${fullStudent}','full_batch','${combined.id}',true,'Complimentary full course'`);
  assert.deepEqual(course(fullStudent, combined).sessions.map(session => session.section), ['quant', 'verbal', 'di']);
  assert.equal(rpc(fullStudent, 'can_access_v2_product', "'verbal_crash','verbal'"), true);
  assert.equal(rpc(fullStudent, 'get_my_v2_access').length, 4);
}));

test('verified checkout retains paid access and rejects a second live batch before payment', { timeout: 120000 }, () => withDisposablePostgres(async db => {
  const f = preparePhase3Database(db);
  // Every later migration in name order, which is the order Production receives them.
  applyLatestMigrations(db);
  const library = f.batch('quant'), verbal = f.batch('verbal'), di = f.batch('di'), a = f.batch('quant', true), b = f.batch('full_course', true);
  [library, verbal, di, a, b].forEach(batch => f.publish(batch));
  for (const [section, batch] of [['quant', library], ['verbal', verbal], ['di', di]]) db.query(as(f.admin, `select public.set_v2_library_source('${section}','${batch.id}')`));
  const s = randomUUID(); db.query(`insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data) values('${s}','paid@example.invalid',now(),'{"provider":"google"}')`);
  const id = randomUUID(), order = 'order_' + id.replaceAll('-', ''), pay = 'pay_' + id.replaceAll('-', '');
  // Recorded subjects take no batch or live seat; they open through the shared library.
  db.query(as(s, `select public.prepare_v2_checkout('${id}',array['quant_crash'],'{}'::uuid[],'{}'::uuid[],'Paid Student','+919000000000',false)`));
  db.query(as(null, `select public.claim_v2_checkout_order('${id}');select public.attach_v2_checkout_order('${id}','${order}')`, 'service_role'));
  const receipt = JSON.parse(db.query(as(null, `select public.fulfill_v2_checkout('${id}','${order}','${pay}',1000000,'INR')`, 'service_role')));
  assert.equal(receipt.state, 'fulfilled');
  assert.equal(db.query(as(s, "select public.can_access_v2_product('quant_crash','quant')")), 't');
  assert.equal(JSON.parse(db.query(as(s, `select public.get_my_v2_published_course('${library.id}')`))).sessions[0].key, library.sessionKey);
  db.query(as(f.admin, `select public.set_v2_batch_enrollment('${a.id}','${s}',true,0)`));
  db.rejects(as(s, `select public.prepare_v2_checkout('${randomUUID()}',array['full_batch'],array['${b.id}']::uuid[],array['${b.id}']::uuid[],'Paid Student','+919000000000',false)`), /active live batch/);
  assert.equal(db.query('select count(*) from public.v2_manual_access'), '0');
}));
