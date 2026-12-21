import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { withDisposablePostgres } from './helpers/disposable-postgres.mjs';
import { preparePhase3Database, as, literal, json } from './helpers/v2-phase3-fixture.mjs';
import { applyLatestMigrations } from './helpers/v2-latest-migrations.mjs';
import { v2LiveClassKey } from '../src/lib/v2LiveClassKeys.ts';

// Synthetic accounts and courses in a disposable database; no hosted connection is used.
test('live classes link to their sessions by identifier, and saved Meet links reach students at once', { timeout: 240000 }, () => withDisposablePostgres(async db => {
  const f = preparePhase3Database(db);
  applyLatestMigrations(db);
  const rpc = (actor, name, args = '') => JSON.parse(db.query(as(actor, `select to_jsonb(public.${name}(${args}))`)) || 'null');
  const latest = b => Number(db.query(`select max(revision) from public.v2_batch_publication_revisions where batch_id='${b.id}'`));
  const draftOf = b => {
    const revision = Number(db.query(`select max(revision) from public.v2_course_batch_revisions where batch_id='${b.id}'`));
    return { revision, document: JSON.parse(db.query(`select document from public.v2_course_batch_revisions where batch_id='${b.id}' and revision=${revision}`)) };
  };
  const fields = e => Object.fromEntries(['key', 'localDate', 'localStartTime', 'durationMinutes', 'instructor', 'capacity', 'kind', 'title', 'section'].filter(k => k in e).map(k => [k, e[k]]));
  // Save a schedule edit the way the Admin batch page does, then publish it.
  const edit = (b, change) => {
    const { revision, document } = draftOf(b);
    const request = { id: b.id, templateId: b.templateId, templateRevision: 1, expectedRevision: revision, requestId: randomUUID(), title: document.title, startDate: document.startDate, timeZone: 'Asia/Kolkata', events: document.events.map(fields), sessions: document.sessions };
    change(request);
    const preview = rpc(f.admin, 'preview_v2_batch_draft', json(request));
    db.query(as(f.admin, `select public.save_v2_batch_draft(${json(request)},${literal(preview.fingerprint)})`));
    return revision + 1;
  };
  const publish = (b, batchRevision) => {
    const input = { batchId: b.id, batchRevision, expectedRevision: latest(b), requestId: randomUUID(), action: 'publish' };
    const preview = rpc(f.admin, 'preview_v2_batch_publication', json(input));
    db.query(as(f.admin, `select public.save_v2_batch_publication(${json(input)},${literal(preview.fingerprint)})`));
  };
  const linkOf = (b, eventKey) => rpc(f.admin, 'list_v2_live_session_mappings', literal(b.id)).filter(m => m.eventKey === eventKey && m.publicationRevision === latest(b)).map(m => m.sessionKey)[0];

  for (const section of ['quant', 'verbal', 'di']) { const l = f.batch(section); f.publish(l); db.query(as(f.admin, `select public.set_v2_library_source('${section}','${l.id}')`)); }

  // The browser and the database derive the same class identifier from a session identifier.
  const sessionKey = randomUUID();
  const eventKey = await v2LiveClassKey(sessionKey);
  assert.equal(db.query(`select public.v2_live_class_key(${literal(sessionKey)})::text`), eventKey);

  // A batch created from its sessions: the class is linked on publication, even after both are renamed.
  const live = f.batch('full_course', true, { sessionKey, eventKey });
  const renamed = edit(live, request => {
    request.events[0].title = 'Renamed class';
    request.sessions[0] = { ...request.sessions[0], title: 'Renamed session' };
  });
  publish(live, renamed);
  assert.equal(linkOf(live, eventKey), sessionKey, 'the class is linked to its session without an Admin step');

  // A class added later with its own session is linked the same way.
  const addedSession = randomUUID();
  const addedEvent = await v2LiveClassKey(addedSession);
  const withAdded = edit(live, request => {
    request.sessions.push({ key: addedSession, title: 'Extra practice', section: 'quant', content: { materials: [], recordings: [], preSessionReads: [], postSessionReads: [] } });
    request.events.push({ key: addedEvent, kind: 'live', title: 'Extra practice class', section: 'quant', localDate: '2027-01-12', localStartTime: '19:00', durationMinutes: 60, instructor: '', capacity: 8 });
  });
  publish(live, withAdded);
  assert.equal(linkOf(live, addedEvent), addedSession, 'an added class is linked to its own session');
  assert.equal(linkOf(live, eventKey), sessionKey, 'the first class keeps its link');

  // A class whose identifier is not derived from a session is not linked by its title.
  const legacy = f.batch('full_course', true);
  f.publish(legacy);
  assert.equal(linkOf(legacy, legacy.eventKey), undefined);
  // An Admin's own link is kept when the course is published again.
  db.query(as(f.admin, `select public.set_v2_live_session_mapping('${legacy.id}','${legacy.eventKey}','${legacy.sessionKey}',1)`));
  publish(legacy, edit(legacy, request => { request.events[0].title = 'Renamed legacy class'; }));
  assert.equal(linkOf(legacy, legacy.eventKey), legacy.sessionKey);

  // The linked class completes on its own after it ends, and its students are asked for feedback.
  const seated = randomUUID();
  db.query(`insert into auth.users(id,email,email_confirmed_at) values('${seated}','${seated}@example.invalid',now())`);
  db.query(as(f.admin, `select public.grant_v2_manual_enrollment('${randomUUID()}','${seated}','full_batch','${live.id}',true,'Link check')`));

  // A Meet link saved after publishing reaches the student without publishing again.
  const meeting = () => rpc(seated, 'get_my_v2_meeting', `${literal(live.id)},${literal(eventKey)}`);
  assert.equal(meeting(), null);
  const draft = rpc(f.admin, 'read_v2_meeting_draft', literal(live.id));
  const url = 'https://meet.google.com/abc-defg-hij';
  const save = (current, links) => rpc(f.admin, 'save_v2_meeting_draft', json({ batchId: live.id, batchRevision: current.batch.revision, expectedRevision: current.revision, requestId: randomUUID(), links }));
  save(draft, draft.links.map(l => ({ key: l.key, url: l.key === eventKey ? url : null })));
  assert.equal(meeting()?.url, url, 'the student gets the saved link straight away');

  // Changing the schedule keeps the Meet links page working and the saved link in place.
  const extraSession = randomUUID();
  const extraEvent = await v2LiveClassKey(extraSession);
  edit(live, request => {
    request.sessions.push({ key: extraSession, title: 'Review', section: 'quant', content: { materials: [], recordings: [], preSessionReads: [], postSessionReads: [] } });
    request.events.push({ key: extraEvent, kind: 'live', title: 'Review class', section: 'quant', localDate: '2027-01-14', localStartTime: '19:00', durationMinutes: 60, instructor: '', capacity: 8 });
  });
  const reread = rpc(f.admin, 'read_v2_meeting_draft', literal(live.id));
  assert.deepEqual(reread.links.map(l => [l.key, l.url]), [[eventKey, url], [addedEvent, null], [extraEvent, null]]);
  save(reread, reread.links);
  assert.equal(meeting()?.url, url);

  const ends = db.query(`select e->>'endsAt' from public.v2_batch_publication_revisions p,jsonb_array_elements(p.document->'events') e where p.batch_id='${live.id}' and p.revision=${latest(live)} and e->>'key'='${eventKey}'`);
  assert.equal(Number(db.query(`select public.v2_complete_ended_live_classes('${live.id}',timestamptz '${ends}'+interval '20 minutes')`)), 1, 'the class completes after it ends');
  assert.equal(db.query(`select count(*) from public.v2_feedback_obligations where student_id='${seated}' and batch_id='${live.id}' and source='live'`), '1', 'and its students are asked for feedback');
  assert.equal(meeting(), null, 'a completed class no longer offers its link');
}));
