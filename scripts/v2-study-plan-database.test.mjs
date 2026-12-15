import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { withDisposablePostgres } from './helpers/disposable-postgres.mjs';
import { preparePhase3Database, as, literal } from './helpers/v2-phase3-fixture.mjs';
import { applyLatestMigrations } from './helpers/v2-latest-migrations.mjs';
import { V2_DEFAULT_STUDY_PLAN } from '../src/lib/v2StudyPlan.ts';

const json = value => `${literal(JSON.stringify(value))}::jsonb`;

// Admin saves the whole plan against the revision it opened; every signed-in user reads it.
test('Admin saves the Study Plan with a revision check and students read it', { timeout: 120000 }, () => withDisposablePostgres(async db => {
  const f = preparePhase3Database(db);
  applyLatestMigrations(db);
  const student = randomUUID();
  db.query(`insert into auth.users(id,email) values('${student}','plan-student@example.invalid')`);
  const read = id => db.query(as(id, 'select coalesce(public.get_v2_study_plan()::text, \'none\')'));
  const save = (id, plan, revision) => db.query(as(id, `select public.save_v2_study_plan(${json(plan)}, ${revision})->>'revision'`));

  assert.equal(read(student), 'none');
  assert.throws(() => save(student, V2_DEFAULT_STUDY_PLAN, 0), /Active Admin access required/);
  assert.equal(save(f.admin, V2_DEFAULT_STUDY_PLAN, 0), '1');
  assert.deepEqual(JSON.parse(read(student)).plan, V2_DEFAULT_STUDY_PLAN);

  const moved = JSON.parse(JSON.stringify(V2_DEFAULT_STUDY_PLAN));
  [moved.weeks[1].days[2], moved.weeks[2].days[2]] = [moved.weeks[2].days[2], moved.weeks[1].days[2]];
  assert.throws(() => save(f.admin, moved, 0), /changed by another save/); // a stale tab
  assert.equal(save(f.admin, moved, 1), '2');
  assert.equal(JSON.parse(read(student)).plan.weeks[1].days[2].number, 2);

  const twice = JSON.parse(JSON.stringify(moved)); twice.weeks[3].days[2] = twice.weeks[1].days[2];
  const saturday = { ...moved, firstFriday: '2027-01-02' };
  for (const bad of [twice, saturday, { firstFriday: '2027-01-01', weeks: [] }]) assert.throws(() => save(f.admin, bad, 2), /The Study Plan is invalid/);
  assert.throws(() => db.query(as(student, 'select count(*) from public.v2_study_plan')), /permission denied/);
  assert.equal(db.query(`select revision from public.v2_study_plan`), '2');
}));
