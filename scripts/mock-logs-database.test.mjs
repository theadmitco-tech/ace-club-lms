import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { withDisposablePostgres } from './helpers/disposable-postgres.mjs';
import { preparePhase3Database, as, literal } from './helpers/v2-phase3-fixture.mjs';
import { applyLatestMigrations } from './helpers/v2-latest-migrations.mjs';

const json = value => `${literal(JSON.stringify(value))}::jsonb`;
const section = (name, total, correct, extra = {}) => ({ section: name, totalQuestions: total, correctAnswers: correct, unansweredQuestions: null, sectionScore: null, percentile: null, ...extra });
const full = (extra = {}) => ({ testType: 'full', provider: 'GMAT Official', testName: 'Mock 1', testDate: '2026-12-10', overallScore: 645, overallPercentile: 82.5, notes: null,
  sections: [section('quant', 21, 15, { sectionScore: 82 }), section('verbal', 23, 18, { unansweredQuestions: 2 }), section('di', 20, 11)], ...extra });

// Students keep their own external mock logs; Admins read every log; the database enforces the section rules.
test('Students log external mocks with section rules and Admins read them', { timeout: 120000 }, () => withDisposablePostgres(async db => {
  const f = preparePhase3Database(db);
  applyLatestMigrations(db);
  const [student, other] = [randomUUID(), randomUUID()];
  for (const [id, email] of [[student, 'mock-student@example.invalid'], [other, 'mock-other@example.invalid']])
    db.query(`insert into auth.users(id,email) values('${id}','${email}');update public.profiles set role='student',is_active=true,full_name='${email.split('@')[0]}' where id='${id}'`);
  const save = (id, log, logId = null) => db.query(as(id, `select public.save_my_mock_log(${logId ? `'${logId}'` : 'null'}, ${json(log)})`));
  const mine = id => JSON.parse(db.query(as(id, 'select public.list_my_mock_logs()::text')));

  const fullId = save(student, full());
  const sectionalId = save(student, { testType: 'sectional', provider: 'GMAT Club', testName: null, testDate: '2026-12-12', overallScore: null, overallPercentile: null, notes: 'Timing slipped on DS.',
    sections: [section('di', 14, 9, { percentile: 71 })] });
  const logs = mine(student);
  assert.deepEqual(logs.map(log => log.id), [fullId, sectionalId]);
  assert.deepEqual(logs[0].sections.map(s => [s.section, s.accuracy]), [['quant', 71.43], ['verbal', 78.26], ['di', 55]]);
  assert.equal(logs[1].overallScore, null); assert.equal(logs[1].sections[0].sectionScore, null);
  assert.deepEqual(mine(other), []);

  // Every rule from the brief is enforced, whatever the client sends.
  const invalid = [
    full({ sections: full().sections.slice(0, 2) }),
    full({ sections: [...full().sections.slice(0, 2), section('quant', 21, 10)] }),
    { ...full(), testType: 'sectional' },
    full({ sections: [section('quant', 0, 0), ...full().sections.slice(1)] }),
    full({ sections: [section('quant', 21, 22), ...full().sections.slice(1)] }),
    full({ sections: [section('quant', 21, 15, { unansweredQuestions: 7 }), ...full().sections.slice(1)] }),
    full({ sections: [section('quant', 21, 15, { percentile: 101 }), ...full().sections.slice(1)] }),
    full({ sections: [section('quant', 21, 15, { sectionScore: 95 }), ...full().sections.slice(1)] }),
    full({ overallScore: 900 }), full({ overallPercentile: -1 }), full({ provider: ' ' }), full({ testDate: '2099-01-01' }),
    full({ sections: [section('quant', 21, 15.5), ...full().sections.slice(1)] }),
  ];
  for (const log of invalid) assert.throws(() => save(student, log), /violates|needs|must|Choose|invalid|required/, JSON.stringify(log).slice(0, 120));
  assert.equal(mine(student).length, 2);

  // Editing replaces the sections; only the owner can edit or delete.
  save(student, full({ overallScore: 675, sections: [section('quant', 21, 18), section('verbal', 23, 20), section('di', 20, 14)] }), fullId);
  assert.equal(mine(student)[0].overallScore, 675); assert.equal(mine(student)[0].sections[0].correctAnswers, 18);
  assert.throws(() => save(other, full(), fullId), /not found/);
  assert.throws(() => db.query(as(other, `select public.delete_my_mock_log('${fullId}')`)), /not found/);
  assert.throws(() => save(f.admin, full()), /Active student access required/);

  // Students read only their own rows; direct writes are refused.
  assert.equal(db.query(as(other, 'select count(*) from public.mock_logs')), '0');
  assert.equal(db.query(as(student, 'select count(*) from public.mock_log_sections')), '4');
  assert.throws(() => db.query(as(student, `update public.mock_logs set overall_score = 805 where id = '${fullId}'`)), /permission denied/);
  assert.throws(() => db.query(as(student, `delete from public.mock_log_sections where mock_log_id = '${fullId}'`)), /permission denied/);

  // Admins read every student and log, read-only.
  const admin = JSON.parse(db.query(as(f.admin, 'select public.list_admin_mock_logs()::text')));
  assert.equal(admin.logs.length, 2); assert.ok(admin.students.some(s => s.id === student && Array.isArray(s.batchIds)));
  assert.throws(() => db.query(as(student, 'select public.list_admin_mock_logs()')), /Active Admin access required/);
  assert.equal(db.query(as(f.admin, 'select count(*) from public.mock_log_sections')), '4');

  // Deleting a log removes its sections.
  db.query(as(student, `select public.delete_my_mock_log('${fullId}')`));
  assert.equal(db.query(`select count(*) from public.mock_log_sections where mock_log_id = '${fullId}'`), '0');
  assert.deepEqual(mine(student).map(log => log.id), [sectionalId]);
}));
