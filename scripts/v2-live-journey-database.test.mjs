import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { withDisposablePostgres } from './helpers/disposable-postgres.mjs';
import { preparePhase3Database, as, literal, json } from './helpers/v2-phase3-fixture.mjs';
import { applyLatestMigrations } from './helpers/v2-latest-migrations.mjs';
import { v2LiveClassKey } from '../src/lib/v2LiveClassKeys.ts';
// Synthetic accounts and courses in a disposable database; no hosted connection is used.
test('a live batch runs end to end: linked classes, Meet links, automatic completion and feedback', { timeout: 240000 }, () => withDisposablePostgres(async db => {
  const f = preparePhase3Database(db); applyLatestMigrations(db);
  const rpc = (actor, name, args = '') => JSON.parse(db.query(as(actor, `select to_jsonb(public.${name}(${args}))`)) || 'null');
  const content = { materials: [], recordings: [], preSessionReads: [], postSessionReads: [] };
  const s1 = randomUUID(), s2 = randomUUID(), e1 = await v2LiveClassKey(s1), e2 = await v2LiveClassKey(s2);
  const templateId = randomUUID(), id = randomUUID();
  const libTemplate = randomUUID(), lib = randomUUID();
  const libSessions = [{ key: s1, title: 'QA 1', section: 'quant', content }, { key: s2, title: 'QA 2', section: 'quant', content }];
  db.query(as(f.admin, `select public.save_v2_template_draft('${libTemplate}','quant',0,'${randomUUID()}',${json({ title: 'Quant library', summary: '', durationDays: 1, sessions: libSessions, events: [] })})`));
  const libReq = { id: lib, templateId: libTemplate, templateRevision: 1, expectedRevision: 0, requestId: randomUUID(), title: 'Quant library', startDate: '', timeZone: 'Asia/Kolkata', events: null };
  const libPreview = rpc(f.admin, 'preview_v2_batch_draft', json(libReq));
  db.query(as(f.admin, `select public.save_v2_batch_draft(${json(libReq)},${literal(libPreview.fingerprint)})`));
  f.publish({ id: lib });
  for (const section of ['verbal', 'di']) { const l = f.batch(section); f.publish(l); db.query(as(f.admin, `select public.set_v2_library_source('${section}','${l.id}')`)); }
  db.query(as(f.admin, `select public.set_v2_library_source('quant','${lib}')`));
  const sessions = [{ key: s1, title: 'QA 1', section: 'quant', content }, { key: s2, title: 'QA 2', section: 'quant', content }];
  const ev = (key, title, d) => ({ key, title, section: 'quant', kind: 'live', dayOffset: d, localStartTime: '10:00', durationMinutes: 60, capacity: 8, instructor: '' });
  db.query(as(f.admin, `select public.save_v2_template_draft('${templateId}','quant',0,'${randomUUID()}',${json({ title: 'Journey', summary: '', durationDays: 8, sessions, events: [ev(e1, 'QA 1', 0), ev(e2, 'QA 2', 7)] })})`));
  const request = { id, templateId, templateRevision: 1, expectedRevision: 0, requestId: randomUUID(), title: 'Journey', startDate: '2027-01-03', timeZone: 'Asia/Kolkata', events: null };
  const preview = rpc(f.admin, 'preview_v2_batch_draft', json(request));
  db.query(as(f.admin, `select public.save_v2_batch_draft(${json(request)},${literal(preview.fingerprint)})`));
  f.publish({ id });
  assert.equal(rpc(f.admin, 'list_v2_live_session_mappings', literal(id)).length, 2, 'both classes are linked to their sessions on publication');
  const student = () => { const u = randomUUID(); db.query(`insert into auth.users(id,email,email_confirmed_at) values('${u}','${u}@example.invalid',now())`); return u; };
  const seated = student(), unseated = student();
  rpc(f.admin, 'grant_v2_manual_enrollment', `${literal(randomUUID())},${literal(seated)},'quant_crash',${literal(id)},true,'Journey'`);
  rpc(f.admin, 'grant_v2_manual_enrollment', `${literal(randomUUID())},${literal(unseated)},'quant_crash',${literal(id)},false,'Journey'`);
  const draft = rpc(f.admin, 'read_v2_meeting_draft', literal(id));
  rpc(f.admin, 'save_v2_meeting_draft', json({ batchId: id, batchRevision: draft.batch.revision, expectedRevision: draft.revision, requestId: randomUUID(), links: draft.links.map(l => ({ key: l.key, url: 'https://meet.google.com/abc-defg-hij' })) }));
  const meet = (s, e) => rpc(s, 'get_my_v2_meeting', `${literal(id)},${literal(e)}`)?.url ?? null;
  for (const s of [seated, unseated]) assert.ok(rpc(s, 'get_my_v2_batch_schedules').some(item => item.batchId === id), 'every enrolled student sees the schedule');
  const url = 'https://meet.google.com/abc-defg-hij';
  assert.equal(meet(seated, e1), url); assert.equal(meet(seated, e2), url);
  assert.equal(meet(unseated, e1), null, 'joining needs a live seat');
  const end1 = db.query(`select e->>'endsAt' from public.v2_batch_publication_revisions p,jsonb_array_elements(p.document->'events') e where p.batch_id='${id}' and e->>'key'='${e1}'`);
  assert.equal(db.query(`select public.v2_complete_ended_live_classes('${id}',timestamptz '${end1}'+interval '20 minutes')`), '1', 'the first class completes after it ends');
  const owed = s => db.query(`select coalesce(json_agg(json_build_object('id',id,'session',session_key,'source',source)),'[]') from public.v2_feedback_obligations where student_id='${s}' and feedback_id is null`);
  assert.equal(JSON.parse(owed(seated)).length, 1, 'its live attendee is asked for feedback'); assert.equal(JSON.parse(owed(unseated)).length, 0);
  assert.equal(meet(seated, e1), null, 'a completed class no longer offers its link');
  // Owed feedback closes the subject's other sessions, including the next live class, and the student's
  // learning state names the session so the join page can ask for that feedback.
  assert.equal(meet(seated, e2), null);
  const state = rpc(seated, 'get_my_v2_learning_state', literal(id));
  assert.deepEqual(state.obligations.map(o => [o.section, o.sessionTitle]), [['quant', 'QA 1']]);
  const ob = JSON.parse(owed(seated))[0];
  rpc(seated, 'submit_v2_session_feedback', `${literal(ob.id)},${literal(randomUUID())},${json({ attendance: 'missed', usefulness: null, clarity: null, comment: '' })}`);
  assert.equal(meet(seated, e2), url, 'sending the feedback opens the next class');
}));
