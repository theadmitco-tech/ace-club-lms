import assert from 'node:assert/strict';
import test from 'node:test';
import {
  V2_DEFAULT_STUDY_PLAN as plan, parseV2StudyPlan, v2StudyPlanHref, v2StudyPlanSessionParts,
} from '../src/lib/v2StudyPlan.ts';

const quant = { batchId: 'b-quant', sessions: [
  { key: 'q1', title: 'QA 1: Fractions + Percentages', section: 'quant' },
  { key: 'q10', title: 'QA 10: Later topic', section: 'quant' },
] };
const verbal = { batchId: 'b-verbal', sessions: [{ key: 'v4', title: 'VA 4: RC Point of View + CR Evaluate the Conclusion', section: 'verbal' }] };
const di = { batchId: 'b-di', sessions: [{ key: 'd4', title: 'DI 4: TPA + MSR (Non-Math)', section: 'di' }] };
const classOf = (week, day) => plan.weeks[week].days[day];

test('timetable classes open the student session with the same subject and number', () => {
  assert.equal(v2StudyPlanHref(classOf(1, 2), [quant]), '/schedule/v2/b-quant?subject=quant&session=q1');
  assert.equal(v2StudyPlanHref(classOf(5, 1), [quant, verbal]), '/schedule/v2/b-verbal?subject=verbal&session=v4');
  assert.equal(v2StudyPlanHref(classOf(6, 0), [di]), '/schedule/v2/b-di?subject=di&session=d4');
  assert.equal(v2StudyPlanHref(classOf(7, 0), [di]), null); // DI 5 has no session yet
  assert.equal(v2StudyPlanHref(classOf(2, 2), [quant]), null); // QA 2 is not QA 1 or QA 10
  assert.equal(v2StudyPlanHref(classOf(1, 1), [quant]), null); // no Verbal access
  assert.equal(v2StudyPlanHref(classOf(1, 0), [quant]), null); // Orientation
  assert.equal(v2StudyPlanHref(plan.weeks[0].whole, []), '/mocks');
});

test('the built-in plan has week 0 and eight weeks of classes', () => {
  assert.equal(plan.weeks.length, 9);
  assert.equal(plan.weeks[0].layout, 'whole');
  assert.ok(plan.weeks.slice(1, 8).every(week => week.layout === 'days' && week.days.length === 3));
});

test('session titles give the class number and topic', () => {
  assert.deepEqual(v2StudyPlanSessionParts('quant', 'QA 1: Fractions + Percentages'), { number: 1, topic: 'Fractions + Percentages' });
  assert.deepEqual(v2StudyPlanSessionParts('verbal', 'VA 12 - Boldface'), { number: 12, topic: 'Boldface' });
  assert.deepEqual(v2StudyPlanSessionParts('di', 'DI:3 Multi Source Reasoning'), { number: 3, topic: 'Multi Source Reasoning' });
  assert.deepEqual(v2StudyPlanSessionParts('di', 'DI-4: Two-Part Analysis'), { number: 4, topic: 'Two-Part Analysis' });
  assert.equal(v2StudyPlanSessionParts('di', 'Data Sufficiency'), null);
  assert.equal(v2StudyPlanSessionParts('di', 'DI: Data Sufficiency'), null);
  assert.equal(v2StudyPlanSessionParts('quant', 'VA 1: Tone'), null);
});

test('only well-formed plans are accepted, as the database requires', () => {
  assert.equal(parseV2StudyPlan(plan), plan);
  assert.equal(parseV2StudyPlan(JSON.parse(JSON.stringify(plan))) !== null, true);
  const clone = () => JSON.parse(JSON.stringify(plan));
  const bad = [
    p => { p.firstFriday = '2027-01-02'; }, // a Saturday
    p => { p.firstFriday = '2027-02-30'; },
    p => { p.weeks = [p.weeks[0]]; },
    p => { p.weeks[2].days[0] = { ...p.weeks[1].days[2] }; }, // QA 1 twice
    p => { p.weeks[1].days.pop(); },
    p => { p.weeks[1].days[0] = { kind: 'event', title: '   ' }; },
    p => { p.weeks[1].days[1].number = 0; },
    p => { p.weeks[1].days[1].extra = true; },
    p => { p.weeks[0] = { layout: 'whole' }; },
    p => { p.extra = 1; },
  ];
  for (const mutate of bad) { const p = clone(); mutate(p); assert.equal(parseV2StudyPlan(p), null, mutate.toString()); }
  const empty = clone(); empty.weeks[3] = { layout: 'days', days: [null, null, null] }; empty.weeks[0] = { layout: 'whole', whole: null };
  assert.ok(parseV2StudyPlan(empty));
});
