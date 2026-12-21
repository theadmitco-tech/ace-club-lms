import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { withDisposablePostgres } from './helpers/disposable-postgres.mjs';
import { preparePhase3Database, as, literal, json } from './helpers/v2-phase3-fixture.mjs';
import { applyLatestMigrations } from './helpers/v2-latest-migrations.mjs';

// Synthetic accounts and courses in a disposable database; no hosted connection is used.
test('live class session links and recording watch progress survive publishing the course again', { timeout: 240000 }, () => withDisposablePostgres(async db => {
  const f = preparePhase3Database(db);
  applyLatestMigrations(db);
  const rpc = (actor, name, args = '') => JSON.parse(db.query(as(actor, `select to_jsonb(public.${name}(${args}))`)) || 'null');
  const student = () => { const id = randomUUID(); db.query(`insert into auth.users(id,email,email_confirmed_at) values('${id}','${id}@example.invalid',now())`); return id; };
  const latest = b => Number(db.query(`select max(revision) from public.v2_batch_publication_revisions where batch_id='${b.id}'`));
  // Add a session the way the Admin course page does: a new draft revision, then another publication.
  const republish = (b, pick = (sessions, added) => [...sessions, added]) => {
    const draftRevision = Number(db.query(`select max(revision) from public.v2_course_batch_revisions where batch_id='${b.id}'`));
    const draft = JSON.parse(db.query(`select document from public.v2_course_batch_revisions where batch_id='${b.id}' and revision=${draftRevision}`));
    const added = { key: randomUUID(), title: 'Added session', section: draft.sessions[0].section, content: { materials: [], recordings: [], preSessionReads: [], postSessionReads: [] } };
    const request = { id: b.id, templateId: b.templateId, templateRevision: 1, expectedRevision: draftRevision, requestId: randomUUID(), title: draft.title, startDate: draft.startDate ?? '', timeZone: 'Asia/Kolkata', events: (draft.events ?? []).map(e => Object.fromEntries(['key', 'localDate', 'localStartTime', 'durationMinutes', 'instructor', 'capacity', 'kind', 'title', 'section'].filter(k => k in e).map(k => [k, e[k]]))), sessions: pick(draft.sessions, added) };
    const preview = rpc(f.admin, 'preview_v2_batch_draft', json(request));
    db.query(as(f.admin, `select public.save_v2_batch_draft(${json(request)},${literal(preview.fingerprint)})`));
    const input = { batchId: b.id, batchRevision: draftRevision + 1, expectedRevision: latest(b), requestId: randomUUID(), action: 'publish' };
    const publication = rpc(f.admin, 'preview_v2_batch_publication', json(input));
    db.query(as(f.admin, `select public.save_v2_batch_publication(${json(input)},${literal(publication.fingerprint)})`));
    return added;
  };

  for (const section of ['quant', 'verbal', 'di']) { const l = f.batch(section); f.publish(l); db.query(as(f.admin, `select public.set_v2_library_source('${section}','${l.id}')`)); }

  // Live class: linked to its session once, then the course is published again.
  const live = f.batch('full_course', true); f.publish(live);
  const seated = student();
  db.query(as(f.admin, `select public.grant_v2_manual_enrollment('${randomUUID()}','${seated}','full_batch','${live.id}',true,'Republish check')`));
  db.query(as(f.admin, `select public.set_v2_live_session_mapping('${live.id}','${live.eventKey}','${live.sessionKey}',1)`));
  republish(live);
  assert.equal(latest(live), 2);
  const mappings = rpc(f.admin, 'list_v2_live_session_mappings', literal(live.id));
  assert.ok(mappings.some(m => m.eventKey === live.eventKey && m.sessionKey === live.sessionKey && m.publicationRevision === 2), 'the live class keeps its session after publishing again');
  const ends = db.query(`select e->>'endsAt' from public.v2_batch_publication_revisions p,jsonb_array_elements(p.document->'events') e where p.batch_id='${live.id}' and p.revision=2 and e->>'kind'='live'`);
  assert.equal(Number(db.query(`select public.v2_complete_ended_live_classes('${live.id}',timestamptz '${ends}'+interval '20 minutes')`)), 1, 'the class completes after it ends');
  assert.equal(db.query(`select count(*) from public.v2_feedback_obligations where student_id='${seated}' and batch_id='${live.id}' and source='live'`), '1', 'and its students are asked for feedback');

  // A link to a session that is no longer published is not carried forward.
  const other = f.batch('full_course', true); f.publish(other);
  db.query(as(f.admin, `select public.set_v2_live_session_mapping('${other.id}','${other.eventKey}','${other.sessionKey}',1)`));
  republish(other, (sessions, added) => [added]);
  assert.equal(latest(other), 2);
  assert.ok(!rpc(f.admin, 'list_v2_live_session_mappings', literal(other.id)).some(m => m.publicationRevision === 2), 'no link to a removed session');

  // Recording progress: a student partway through a recording keeps that progress.
  const library = f.batch('quant'), cohort = f.batch('quant', true);
  [library, cohort].forEach(b => f.publish(b));
  db.query(as(f.admin, `select public.set_v2_library_source('quant',${literal(library.id)})`));
  const viewer = student();
  rpc(f.admin, 'grant_v2_manual_enrollment', `${literal(randomUUID())},${literal(viewer)},'quant_crash',${literal(cohort.id)},true,'Republish check'`);
  const itemId = randomUUID();
  const recording = { title: 'Session recording', kind: 'recordings', url: 'https://www.youtube.com/watch?v=abcdefghijk', targets: [{ batchId: library.id, sessionKey: library.sessionKey, publicationRevision: 1, placement: 'session', anchorKey: null, replaceKey: null, order: 10 }] };
  rpc(f.admin, 'save_v2_content_item', `${literal(itemId)},0,${literal(randomUUID())},${json(recording)}`);
  const scope = rpc(f.admin, 'v2_content_scope', `${literal(itemId)},1,'publish'`);
  rpc(f.admin, 'publish_v2_content_item', `${literal(itemId)},1,'publish',${literal(randomUUID())},${literal(scope.fingerprint)}`);
  const course = () => rpc(viewer, 'get_my_v2_published_course', literal(cohort.id));
  const watch = () => {
    const c = course();
    const key = c.sessions.find(s => s.key === library.sessionKey).content.recordings.find(r => r.title === 'Session recording').key;
    return rpc(viewer, 'begin_v2_recording_watch', `${literal(cohort.id)},${literal(library.sessionKey)},${literal(key)},${c.publicationRevision}`);
  };
  const first = watch();
  db.query(`update public.v2_recording_watch_sessions set duration_seconds=100,covered='{[0,50000)}' where id='${first.watchId}'`);
  assert.equal(Number(watch().watchedSeconds), 50);
  const before = course().publicationRevision;
  republish(cohort);
  assert.notEqual(course().publicationRevision, before, 'the course was published again');
  const second = watch();
  assert.notEqual(second.watchId, first.watchId);
  assert.equal(Number(second.watchedSeconds), 50, 'watch progress carries over');
  assert.equal(Number(second.durationSeconds), 100);
}));
