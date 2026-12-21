import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { withDisposablePostgres } from './helpers/disposable-postgres.mjs';
import { preparePhase3Database, as, literal, json } from './helpers/v2-phase3-fixture.mjs';
import { applyLatestMigrations } from './helpers/v2-latest-migrations.mjs';

// Synthetic accounts and courses in a disposable database; no hosted connection is used.
test('session names and added readings survive publishing the course again after adding a session', { timeout: 180000 }, () => withDisposablePostgres(async db => {
  const f = preparePhase3Database(db);
  applyLatestMigrations(db);
  const rpc = (actor, name, args = '') => JSON.parse(db.query(as(actor, `select to_jsonb(public.${name}(${args}))`)) || 'null');
  const library = f.batch('quant'), cohort = f.batch('quant', true);
  [library, cohort].forEach(b => f.publish(b));
  db.query(as(f.admin, `select public.set_v2_library_source('quant',${literal(library.id)})`));
  const s = randomUUID(); db.query(`insert into auth.users(id,email) values('${s}','${s}@example.invalid')`);
  rpc(f.admin, 'grant_v2_manual_enrollment', `${literal(randomUUID())},${literal(s)},'quant_crash',${literal(cohort.id)},true,'Content check'`);
  const course = () => rpc(s, 'get_my_v2_published_course', literal(cohort.id));
  const target = { batchId: library.id, sessionKey: library.sessionKey, publicationRevision: 1, placement: 'session', anchorKey: null, replaceKey: null, order: 100 };
  const edit = doc => {
    const id = randomUUID();
    rpc(f.admin, 'save_v2_content_item', `${literal(id)},0,${literal(randomUUID())},${json(doc)}`);
    const scope = rpc(f.admin, 'v2_content_scope', `${literal(id)},1,'publish'`);
    rpc(f.admin, 'publish_v2_content_item', `${literal(id)},1,'publish',${literal(randomUUID())},${literal(scope.fingerprint)}`);
  };
  edit({ title: 'Renamed session', kind: 'heading', url: null, targets: [target] });
  edit({ title: 'Added reading', kind: 'preSessionReads', url: 'https://example.test/added-reading', targets: [{ ...target, order: 10 }] });
  const check = label => {
    const session = course().sessions.find(x => x.key === library.sessionKey);
    assert.equal(session.title, 'Renamed session', label);
    assert.ok(session.content.preSessionReads.some(x => x.title === 'Added reading'), label);
    assert.ok(rpc(s, 'get_my_v2_content_placements', literal(cohort.id)).some(x => x.sessionKey === library.sessionKey), label);
  };
  check('before publishing again');

  // Add a session the way the Admin course page does: a new draft revision, then a second publication.
  const draft = JSON.parse(db.query(`select document from public.v2_course_batch_revisions where batch_id='${library.id}' and revision=1`));
  const added = { key: randomUUID(), title: 'Added session', section: 'quant', content: { materials: [], recordings: [], preSessionReads: [], postSessionReads: [] } };
  const request = { id: library.id, templateId: library.templateId, templateRevision: 1, expectedRevision: 1, requestId: randomUUID(), title: 'Published quant', startDate: '', timeZone: 'Asia/Kolkata', events: [], sessions: [...draft.sessions, added] };
  const preview = rpc(f.admin, 'preview_v2_batch_draft', json(request));
  db.query(as(f.admin, `select public.save_v2_batch_draft(${json(request)},${literal(preview.fingerprint)})`));
  const input = { batchId: library.id, batchRevision: 2, expectedRevision: 1, requestId: randomUUID(), action: 'publish' };
  const publication = rpc(f.admin, 'preview_v2_batch_publication', json(input));
  db.query(as(f.admin, `select public.save_v2_batch_publication(${json(input)},${literal(publication.fingerprint)})`));
  assert.equal(db.query(`select max(revision) from public.v2_batch_publication_revisions where batch_id='${library.id}'`), '2');
  assert.ok(course().sessions.some(x => x.key === added.key), 'the added session is published');
  check('after publishing again');

  // A new edit still has to name the current publication.
  db.rejects(as(f.admin, `select public.save_v2_content_item(${literal(randomUUID())},0,${literal(randomUUID())},${json({ title: 'Stale', kind: 'heading', url: null, targets: [{ ...target, sessionKey: added.key }] })})`), /publication changed|reload/i);
}));
