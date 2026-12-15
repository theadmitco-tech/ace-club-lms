import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { withDisposablePostgres } from './helpers/disposable-postgres.mjs';
import { preparePhase3Database, as, literal } from './helpers/v2-phase3-fixture.mjs';
import { applyLatestMigrations } from './helpers/v2-latest-migrations.mjs';
import { V2_DEFAULT_HELP_QUESTIONS } from '../src/lib/v2Help.ts';

const json = value => `${literal(JSON.stringify(value))}::jsonb`;

// Admin saves Help questions and contact details against the revision it opened; every signed-in user reads them.
test('Admin edits Help content with a revision check and students read it', { timeout: 120000 }, () => withDisposablePostgres(async db => {
  const f = preparePhase3Database(db);
  applyLatestMigrations(db);
  const student = randomUUID();
  db.query(`insert into auth.users(id,email) values('${student}','help-student@example.invalid')`);
  const read = id => db.query(as(id, `select coalesce(public.get_v2_help_content()::text, 'none')`));
  const save = (id, content, revision) => db.query(as(id, `select public.save_v2_help_content(${json(content)}, ${revision})->>'revision'`));
  const content = { questions: V2_DEFAULT_HELP_QUESTIONS, email: 'team@example.com', phone: '+91 98765 43210' };

  assert.equal(read(student), 'none');
  assert.throws(() => save(student, content, 0), /Active Admin access required/);
  assert.equal(save(f.admin, content, 0), '1');
  assert.deepEqual(JSON.parse(read(student)).content, content);

  const edited = { questions: [{ question: 'Where are the slides?', answer: 'Under each session.\n\nAsk the team if one is missing.' }], email: '', phone: '+91 90000 00000' };
  assert.throws(() => save(f.admin, edited, 0), /changed by another save/);
  assert.equal(save(f.admin, edited, 1), '2');
  assert.deepEqual(JSON.parse(read(student)).content, edited);

  for (const bad of [{ ...edited, email: 'not-an-email' }, { ...edited, phone: 'abc' }, { ...edited, questions: [{ question: '', answer: 'A' }] }, { questions: [] }])
    assert.throws(() => save(f.admin, bad, 2), /The Help content is invalid/);
  assert.throws(() => db.query(as(student, 'select count(*) from public.v2_help_content')), /permission denied/);
}));
