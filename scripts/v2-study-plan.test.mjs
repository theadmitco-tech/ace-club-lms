import assert from 'node:assert/strict';
import test from 'node:test';
import { V2_STUDY_PLAN, v2StudyPlanHref, v2StudyPlanCurrentWeek, v2StudyPlanDates, v2IndiaDate } from '../src/lib/v2StudyPlan.ts';

const quant = { batchId: 'b-quant', sessions: [
  { key: 'q1', title: 'QA 1: Fractions + Percentages', section: 'quant' },
  { key: 'q10', title: 'QA 10: Later topic', section: 'quant' },
] };
const verbal = { batchId: 'b-verbal', sessions: [{ key: 'v4', title: 'VA 4: RC Point of View + CR Evaluate the Conclusion', section: 'verbal' }] };
const di = { batchId: 'b-di', sessions: [{ key: 'd4', title: 'DI 4: TPA + MSR (Non-Math)', section: 'di' }] };
const classOf = (week, day) => V2_STUDY_PLAN.find(w => w.week === week).days[day];

test('timetable classes open the student session with the same subject and number', () => {
  assert.equal(v2StudyPlanHref(classOf(1, 2), [quant]), '/schedule/v2/b-quant?subject=quant&session=q1');
  assert.equal(v2StudyPlanHref(classOf(5, 1), [quant, verbal]), '/schedule/v2/b-verbal?subject=verbal&session=v4');
  assert.equal(v2StudyPlanHref(classOf(6, 0), [di]), '/schedule/v2/b-di?subject=di&session=d4');
  assert.equal(v2StudyPlanHref(classOf(7, 0), [di]), null); // DI 5 has no session yet
  assert.equal(v2StudyPlanHref(classOf(2, 2), [quant]), null); // QA 2 is not QA 1 or QA 10
  assert.equal(v2StudyPlanHref(classOf(1, 1), [quant]), null); // no Verbal access
  assert.equal(v2StudyPlanHref(classOf(1, 0), [quant]), null); // Orientation
  assert.equal(v2StudyPlanHref(V2_STUDY_PLAN[0].whole, []), '/mocks');
});

test('weeks run Friday to Sunday from 1 January, and the current week follows Indian time', () => {
  assert.deepEqual(V2_STUDY_PLAN.map(w => w.week), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.ok(V2_STUDY_PLAN.filter(w => w.friday).every(w => new Date(`${w.friday}T00:00:00Z`).getUTCDay() === 5));
  assert.equal(v2StudyPlanDates('2027-01-01'), '1–3 Jan');
  assert.equal(v2StudyPlanDates('2027-01-29'), '29–31 Jan');
  assert.equal(v2StudyPlanDates('2027-04-30'), '30 Apr–2 May');
  assert.equal(v2StudyPlanCurrentWeek('2026-12-15'), 0);
  assert.equal(v2StudyPlanCurrentWeek('2026-12-28'), 1);
  assert.equal(v2StudyPlanCurrentWeek('2027-01-03'), 1);
  assert.equal(v2StudyPlanCurrentWeek('2027-02-21'), 8);
  assert.equal(v2StudyPlanCurrentWeek('2027-03-01'), null);
  assert.equal(v2IndiaDate(Date.parse('2027-01-03T19:00:00Z')), '2027-01-04'); // 00:30 IST on Monday
});
