import assert from 'node:assert/strict';
import test from 'node:test';
import { withDisposablePostgres } from './helpers/disposable-postgres.mjs';
import { preparePhase3Database, as, literal } from './helpers/v2-phase3-fixture.mjs';
import { applyLatestMigrations } from './helpers/v2-latest-migrations.mjs';

// The Admin workspace composes courses without productCode; library sessions must still follow the subject.
test('each subject course lists only its own shared library sessions', { timeout: 120000 }, () => withDisposablePostgres(async db => {
  const f = preparePhase3Database(db);
  applyLatestMigrations(db);
  const libraries = {};
  for (const section of ['quant', 'verbal', 'di']) {
    const b = f.batch(section); f.publish(b); libraries[section] = b;
    db.query(as(f.admin, `select public.set_v2_library_source('${section}',${literal(b.id)})`));
  }
  const full = f.batch('full_course'); f.publish(full);

  const workspace = JSON.parse(db.query(as(f.admin, 'select public.list_v2_content_workspace()')));
  const sections = id => workspace.courses.find(c => c.batchId === id).anchors.map(s => s.section).sort();
  assert.deepEqual(sections(libraries.quant.id), ['quant']);
  assert.deepEqual(sections(libraries.verbal.id), ['verbal']);
  assert.deepEqual(sections(libraries.di.id), ['di']);
  assert.deepEqual(sections(full.id), ['di', 'quant', 'verbal']);

  // Callers that pass productCode get the same result as before.
  const composed = db.query(`select jsonb_array_length(public.v2_compose_content(jsonb_build_object('batchId','${libraries.quant.id}','productCode','quant','publicationRevision',1,'sessions','[]'::jsonb))->'sessions')`);
  assert.equal(composed, '1');
}));
