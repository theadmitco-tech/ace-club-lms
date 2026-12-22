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
  [moved.weeks[1].items[2], moved.weeks[2].items[2]] = [moved.weeks[2].items[2], moved.weeks[1].items[2]];
  assert.throws(() => save(f.admin, moved, 0), /changed by another save/); // a stale tab
  assert.equal(save(f.admin, moved, 1), '2');
  assert.equal(JSON.parse(read(student)).plan.weeks[1].items[2].number, 2);

  // Any arrangement saves: many classes in a week, empty weeks, a session twice, extra weeks.
  const busy = JSON.parse(JSON.stringify(moved));
  busy.weeks[2].items.push({ kind: 'event', title: 'Doubt clearing' }, { kind: 'mock', title: 'Sectional Mock' }, { ...busy.weeks[1].items[2] }, { kind: 'session', section: 'di', number: 6, title: 'DI 6' });
  busy.weeks[3].items = [];
  for (let n = 0; n < 12; n += 1) busy.weeks.push({ items: [{ kind: 'session', section: 'verbal', number: 7 + n, title: `Extra ${n}` }] });
  assert.equal(save(f.admin, busy, 2), '3');
  assert.equal(JSON.parse(read(student)).plan.weeks[2].items.length, 7);
  // A plan saved in the earlier format still saves.
  const legacy = { firstFriday: '2027-01-01', weeks: [{ layout: 'whole', whole: null }, { layout: 'days', days: [null, { kind: 'mock', title: 'Mock' }, null] }] };
  assert.equal(save(f.admin, legacy, 3), '4');

  const notPlans = [{ firstFriday: '2027-01-01', weeks: [] }, { weeks: [{ items: [{ kind: 'video', title: 'x' }] }] }, { weeks: [{ items: [{ kind: 'session', section: 'quant', number: 0, title: 'x' }] }] }, { weeks: [7] }];
  for (const bad of notPlans) assert.throws(() => save(f.admin, bad, 4), /The Study Plan is invalid/);
  assert.throws(() => db.query(as(student, 'select count(*) from public.v2_study_plan')), /permission denied/);
  assert.equal(db.query(`select revision from public.v2_study_plan`), '4');
}));
