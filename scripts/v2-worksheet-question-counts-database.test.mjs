import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { withDisposablePostgres } from './helpers/disposable-postgres.mjs';
import { applyLatestMigrations } from './helpers/v2-latest-migrations.mjs';
import { preparePhase3Database, as, literal } from './helpers/v2-phase3-fixture.mjs';

// Synthetic accounts, batches and worksheets in a disposable database; no hosted connection is used.
test('Admins set worksheet question counts and students log against them', { timeout: 240000 }, () => withDisposablePostgres(async db => {
  const { query, rejects } = db;
  const f = preparePhase3Database(db);
  applyLatestMigrations(db);
  const b = f.batch('quant'); f.publish(b);
  const worksheet = b.document.sessions[0].content.materials[0];
  const id = randomUUID();
  query(`insert into auth.users(id,email) values('${id}','${id}@example.invalid');update public.profiles set role='student',is_active=true where id='${id}'`);
  query(`select public.grant_v2_purchase('${id}',array['quant_crash'],'qa-${id}',now()-interval '1 day',(public.quote_v2_products(array['quant_crash'])->>'price_version_id')::uuid,1000000,'INR')`);
  query(as(f.admin, `select public.set_v2_batch_enrollment('${b.id}','${id}',true,0)`));
  const log = () => JSON.parse(query(as(id, `select public.get_my_v2_worksheet_log('${b.id}','${b.sessionKey}','${worksheet.key}')`)));
  const setCount = (who, count, url = worksheet.url) => as(who, `select public.set_v2_worksheet_question_count(${literal(url)},'Worksheet 1',${count})`);
  const counts = urls => JSON.parse(query(as(f.admin, `select public.get_v2_worksheet_question_counts(array[${urls.map(literal).join(',')}]::text[])`)));

  // A worksheet that exists only in V2 has no practice log until a count is set.
  assert.equal(log().questions.length, 0);
  assert.deepEqual(counts([worksheet.url]), { [worksheet.url]: null });
  rejects(setCount(id, 30), /Active Admin access required/);
  for (const bad of [0, 301]) rejects(setCount(f.admin, bad), /between 1 and 300/);

  assert.deepEqual(JSON.parse(query(setCount(f.admin, 30))), { url: worksheet.url, count: 30 });
  assert.equal(log().questions.length, 30);
  assert.deepEqual(counts([worksheet.url]), { [worksheet.url]: 30 });
  assert.equal(query(`select count(*) from public.master_sessions where is_archived = false and title = 'V2 worksheet question lists'`), '0', 'hidden from the earlier curriculum tools');

  // A student logs question 12; the count may grow, or shrink to 12, but not below it.
  const q12 = log().questions.find(q => q.question_number === 12).id;
  query(as(id, `select public.update_my_v2_worksheet_log('${b.id}','${b.sessionKey}','${worksheet.key}','${q12}','review',60,'Check units')`));
  query(setCount(f.admin, 50)); assert.equal(log().questions.length, 50);
  rejects(setCount(f.admin, 11), /logged question 12/);
  query(setCount(f.admin, 12)); assert.equal(log().questions.length, 12);
  assert.equal(log().questions.find(q => q.question_number === 12).status, 'review', 'the logged answer survives');

  // A worksheet with an existing master copy has that copy's count updated, not a second list.
  const legacyUrl = 'https://files.example.test/legacy-worksheet.pdf';
  const session = query(`insert into public.master_sessions(title,session_number,curriculum_version) values('Legacy 1',1,'legacy-test') returning id`);
  const master = query(`insert into public.master_materials(master_session_id,type,title,file_url,question_count) values('${session}','worksheet','Legacy','${legacyUrl}',10) returning id`);
  query(setCount(f.admin, 25, legacyUrl));
  assert.equal(query(`select question_count from public.master_materials where id='${master}'`), '25');
  assert.equal(query(`select count(*) from public.master_materials where file_url='${legacyUrl}'`), '1');
  rejects(`begin;set local role anon;select public.set_v2_worksheet_question_count('x','x',5);commit;`, /permission denied/);
}));
