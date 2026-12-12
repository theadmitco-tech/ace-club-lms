import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { withDisposablePostgres } from './helpers/disposable-postgres.mjs';
import { applyLatestMigrations } from './helpers/v2-latest-migrations.mjs';
import { preparePhase3Database, as } from './helpers/v2-phase3-fixture.mjs';
import { buildImport, importSql, parseCsv, sourceUrl } from './v2-legacy-content-import.mjs';

// Synthetic rows shaped like the earlier site's export; no hosted data is used.
const file = (folder, n) => `/api/materials/file?path=${folder}%2F${'1d000000-0000-4000-8000-00000000000' + n}%2F${'2d000000-0000-4000-8000-00000000000' + n}.pdf`;
const header = 'course,session_number,session,material_id,type,title,video_url,file_url,notion_url,questions,master_material_id,created_at';
const row = (course, n, session, id, type, title, video, fileUrl, notion, questions, at) =>
  [course, n, session, id, type, title, video ?? 'null', fileUrl ?? 'null', notion ?? 'null', questions ?? 'null', 'null', at].map(v => /[",\n]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : v).join(',');
const csv = [header,
  row('Aug 7th Batch', 5, 'QA 1: Fractions', randomUUID(), 'worksheet', 'QA: Fractions worksheet', null, file('worksheets', 1), null, 50, '2026-08-05 12:00:00+00'),
  row('Aug 7th Batch', 5, 'QA 1: Fractions', randomUUID(), 'pre_read', 'QA: Fractions read', null, null, '<iframe src="https://example-space.notion.site/ebd//3504e51784b881e7b9f8fa919898012e" width="100%" height="600" frameborder="0" allowfullscreen />', null, '2026-08-05 12:00:01+00'),
  row('Aug 7th Batch', 5, 'QA 1: Fractions', randomUUID(), 'video', 'QA: Fractions recording', 'https://youtu.be/AAAAAAAAAAA', null, null, null, '2026-08-05 12:00:02+00'),
  row('Aug 7th Batch', 8, 'QA 2: Rates', randomUUID(), 'session_material', 'QA: Rates notes', null, file('session-materials', 2), null, null, '2026-08-06 12:00:00+00'),
  row('Aug 7th Batch', 8, 'QA 2: Rates', randomUUID(), 'worksheet', 'QA: Rates worksheet 2', null, null, null, null, '2026-08-06 12:00:01+00'),
  row('Aug 7th Batch', 4, 'VA 1: RC Intro', randomUUID(), 'pre_read', 'CR: Evaluate', null, null, 'https://app.notion.com/p/CR-Evaluate-8d34e51784b88226b6888163491c9c43?source=copy_link', null, '2026-08-05 12:00:00+00'),
  row('Aug 7th Batch', 4, 'VA 1: RC Intro', randomUUID(), 'pre_read', 'Empty read', null, null, '', null, '2026-08-05 12:00:01+00'),
  row('Data Interpretation - CC', 1, 'DS + GI', randomUUID(), 'worksheet', 'Worksheet 1', null, file('worksheets', 3), null, 20, '2026-09-06 11:00:00+00'),
  row('Data Interpretation - CC', 5, 'End-of-course Mock', randomUUID(), 'pre_read', 'Not imported', null, null, 'https://example-space.notion.site/x-3504e51784b881e7b9f8fa919898012f', null, '2026-09-06 11:00:00+00'),
].join('\n');

test('earlier material maps to V2 kinds with extracted Notion links and reported gaps', () => {
  const plan = buildImport(parseCsv(csv));
  assert.deepEqual(plan.libraries.map(l => [l.product, l.document.sessions.map(s => s.title)]), [
    ['quant', ['QA 1: Fractions', 'QA 2: Rates']], ['verbal', ['VA 1: RC Intro']], ['di', ['DI 1: DS + GI']]]);
  const qa1 = plan.libraries[0].document.sessions[0].content;
  assert.equal(qa1.preSessionReads[0].url, 'https://example-space.notion.site/ebd//3504e51784b881e7b9f8fa919898012e');
  assert.equal(qa1.recordings[0].url, 'https://youtu.be/AAAAAAAAAAA');
  assert.equal(qa1.materials[0].url, file('worksheets', 1));
  assert.equal(plan.libraries[0].document.sessions[1].content.postSessionReads.length, 1);
  assert.deepEqual(plan.skipped.map(s => s.row.title).sort(), ['Empty read', 'QA: Rates worksheet 2']);
  assert.ok(plan.warnings.some(w => /private Notion/.test(w.note)));
  assert.deepEqual(plan.worksheetCounts.map(w => w.count), [50, 20]);
  assert.equal(sourceUrl({ type: 'pre_read', notion_url: ' https://example.test/x ', file_url: '' }), 'https://example.test/x');
  // Keys are stable, so the generated script is reproducible from the same export.
  assert.deepEqual(buildImport(parseCsv(csv)).libraries[0].document, plan.libraries[0].document);
});

test('the generated script publishes three courses as an Admin, in one transaction', { timeout: 240000 }, () => withDisposablePostgres(async db => {
  const f = preparePhase3Database(db);
  applyLatestMigrations(db);
  const plan = buildImport(parseCsv(csv));
  db.query(importSql(plan, 'phase3-admin@example.invalid'));
  const published = JSON.parse(db.query(`select jsonb_agg(document->>'title' order by document->>'title') from public.v2_batch_publication_revisions where document->>'state' = 'published'`));
  assert.deepEqual(published, ['DI', 'Quant', 'Verbal']);

  // A student with Quant access sees the imported session and its items.
  const student = randomUUID();
  db.query(`insert into auth.users(id,email) values('${student}','${student}@example.invalid');update public.profiles set role='student',is_active=true where id='${student}'`);
  db.query(`select public.grant_v2_purchase('${student}',array['quant_crash'],'qa-${student}',now()-interval '1 day',(public.quote_v2_products(array['quant_crash'])->>'price_version_id')::uuid,1000000,'INR')`);
  const quant = plan.libraries[0];
  db.query(as(f.admin, `select public.set_v2_batch_enrollment('${quant.batchId}','${student}',true,0)`));
  const course = JSON.parse(db.query(as(student, `select public.get_my_v2_published_course('${quant.batchId}')`)));
  assert.equal(course.sessions.length, 2);
  assert.equal(course.sessions[0].content.preSessionReads[0].url, 'https://example-space.notion.site/ebd//3504e51784b881e7b9f8fa919898012e');

  // The DI worksheet had a count but no master copy; the import gives it 20 practice-log questions.
  const counts = JSON.parse(db.query(as(f.admin, `select public.get_v2_worksheet_question_counts(array['${file('worksheets', 3)}'])`)));
  assert.equal(counts[file('worksheets', 3)], 20);

  // Running it again changes nothing: the whole transaction is refused.
  db.rejects(importSql(plan, 'phase3-admin@example.invalid'), /./);
  assert.equal(db.query(`select count(*) from public.v2_course_batches`), '3');
  // A non-Admin email is refused before anything is written.
  db.rejects(importSql(buildImport(parseCsv(csv.replaceAll('Aug 7th', 'Aug 7th'))), 'nobody@example.invalid'), /not an active Admin/);
}));
