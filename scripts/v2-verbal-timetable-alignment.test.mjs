import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { withDisposablePostgres } from './helpers/disposable-postgres.mjs';
import { applyLatestMigrations } from './helpers/v2-latest-migrations.mjs';
import { preparePhase3Database, as, json, literal } from './helpers/v2-phase3-fixture.mjs';

const script = readFileSync(new URL('./v2-verbal-timetable-alignment.sql', import.meta.url), 'utf8').replaceAll('ADMIN_EMAIL_HERE', 'phase3-admin@example.invalid');
// Synthetic Verbal library shaped like the migrated one; no hosted data is used.
const read = (title, url) => ({ key: randomUUID(), title, url });
const empty = { materials: [], recordings: [], preSessionReads: [], postSessionReads: [] };
const pov = read('RC: POV Qs', 'https://nebula-darkness-356.notion.site/RC-POV-Questions-3694e51784b880ea84f4c754af6d5482?source=copy_link');
const inference = read('RC: Inference Qs', 'https://app.notion.com/p/RC-Inference-Questions-3694e51784b8801ca367c2dbe014048f?source=copy_link');
const evaluate = read('CR: Evaluate', 'https://app.notion.com/p/CR-Evaluate-the-Argument-8d34e51784b88226b6888163491c9c43?source=copy_link');
const complete = read('CR: Complete the Argument', 'https://app.notion.com/p/CR-Complete-the-Argument-af14e51784b88348890d819669cd34e3?source=copy_link');
const role = read('RC: Function & Role Qs', 'https://app.notion.com/p/RC-Function-Role-Qs-3844e51784b880288a35fc33ab3f39c8?source=copy_link');
const boldface = read('CR: Boldface', 'https://app.notion.com/p/CR-Boldface-d9d4e51784b882a7bbcc010064287ea9?source=copy_link');
const paradoxes = read('CR: Paradoxes', 'https://app.notion.com/p/CR-Paradoxes-0b04e51784b883e5bbc08110eeea9ab2?source=copy_link');
const worksheet = { key: randomUUID(), title: 'RC: Point of View Qs', url: '/api/materials/file?path=worksheets%2F1d000000-0000-4000-8000-000000000001%2F2d000000-0000-4000-8000-000000000001.pdf' };
const keep = read('RC: Intro', 'https://nebula-darkness-356.notion.site/ebd//3504e51784b881bd829ff826f7295789');
const sessions = [
  { key: randomUUID(), title: 'VA 1: RC Intro + CR Inferences', section: 'verbal', content: { ...empty, preSessionReads: [keep] } },
  { key: randomUUID(), title: 'VA 4: RC: Inference Qs + RC: Point of View Qs', section: 'verbal', content: { ...empty, materials: [worksheet], preSessionReads: [pov, inference] } },
  { key: randomUUID(), title: 'VA 5: CR: Evaluate + CR: Complete the Argument', section: 'verbal', content: { ...empty, preSessionReads: [evaluate, complete] } },
  { key: randomUUID(), title: 'VA 6: RC Function & Role Qs + CR: Paradoxes + CR: Boldface', section: 'verbal', content: { ...empty, preSessionReads: [role, paradoxes, boldface] } },
];

test('Verbal 4-6 follow the timetable after one republish, keeping keys, worksheets and other sessions', { timeout: 240000 }, () => withDisposablePostgres(async db => {
  const f = preparePhase3Database(db);
  applyLatestMigrations(db);
  const templateId = randomUUID(), batchId = randomUUID();
  db.query(as(f.admin, `select public.save_v2_template_draft('${templateId}','verbal',0,'${randomUUID()}',${json({ title: 'Verbal', summary: '', durationDays: 30, sessions, events: [] })})`));
  const request = { id: batchId, templateId, templateRevision: 1, expectedRevision: 0, requestId: randomUUID(), title: 'Verbal', startDate: '', timeZone: 'Asia/Kolkata', events: null };
  db.query(as(f.admin, `select public.save_v2_batch_draft(${json(request)}, public.preview_v2_batch_draft(${json(request)})->>'fingerprint')`));
  const publication = { batchId, batchRevision: 1, expectedRevision: 0, requestId: randomUUID(), action: 'publish' };
  db.query(as(f.admin, `select public.save_v2_batch_publication(${json(publication)}, public.preview_v2_batch_publication(${json(publication)})->>'fingerprint')`));
  db.query(as(f.admin, `select public.set_v2_library_source('verbal',${literal(batchId)})`));

  const run = () => db.query(script).split('\n').filter(line => line.startsWith('VA ')).join('\n');
  const summary = run();
  assert.equal(summary, [
    'VA 4: RC Point of View + CR Evaluate the Conclusion|RC: POV Qs · CR: Evaluate · CR: Complete the Argument|t',
    'VA 5: RC Inferences + CR Paradoxes|RC: Inference Qs · CR: Paradoxes|t',
    'VA 6: RC Function & Role + CR Boldface|RC: Function & Role Qs · CR: Boldface|t'].join('\n'));
  const revisions = () => db.query(`select max(revision) from public.v2_batch_publication_revisions where batch_id='${batchId}'`);
  assert.equal(revisions(), '2');
  assert.equal(run(), summary); // re-running changes nothing
  assert.equal(revisions(), '2');

  // A Verbal student sees the new order; item keys, the worksheet and VA 1 are unchanged.
  const student = randomUUID();
  db.query(`insert into auth.users(id,email) values('${student}','${student}@example.invalid');update public.profiles set role='student',is_active=true where id='${student}'`);
  db.query(`select public.grant_v2_purchase('${student}',array['verbal_crash'],'va-${student}',now()-interval '1 day',(public.quote_v2_products(array['verbal_crash'])->>'price_version_id')::uuid,1000000,'INR')`);
  db.query(as(f.admin, `select public.set_v2_batch_enrollment('${batchId}','${student}',true,0)`));
  const course = JSON.parse(db.query(as(student, `select public.get_my_v2_published_course('${batchId}')`)));
  const byTitle = Object.fromEntries(course.sessions.map(s => [s.title.slice(0, 4), s]));
  assert.deepEqual(course.sessions.map(s => s.key), sessions.map(s => s.key));
  assert.deepEqual(byTitle['VA 1'].content.preSessionReads, [keep]);
  assert.deepEqual(byTitle['VA 4'].content.materials, [worksheet]);
  assert.deepEqual(byTitle['VA 4'].content.preSessionReads.map(r => r.key), [pov.key, evaluate.key, complete.key]);
  assert.deepEqual(byTitle['VA 5'].content.preSessionReads.map(r => r.key), [inference.key, paradoxes.key]);
  assert.equal(byTitle['VA 5'].content.preSessionReads[0].url, 'https://nebula-darkness-356.notion.site/ebd//3694e51784b8801ca367c2dbe014048f');
  assert.equal(byTitle['VA 4'].content.preSessionReads[0].url, 'https://nebula-darkness-356.notion.site/ebd//3694e51784b880ea84f4c754af6d5482');

  // A missing item stops the script before anything changes.
  db.rejects(script.replace('"CR: Boldface"]', '"CR: Missing"]'), /Verbal pre-read "CR: Missing" was not found/);
  assert.equal(revisions(), '2');
}));
