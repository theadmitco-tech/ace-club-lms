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
const classOf = (week, index) => plan.weeks[week].items[index];

test('timetable classes open the student session with the same subject and number', () => {
  assert.equal(v2StudyPlanHref(classOf(1, 2), [quant]), '/schedule/v2/b-quant?subject=quant&session=q1');
  assert.equal(v2StudyPlanHref(classOf(5, 1), [quant, verbal]), '/schedule/v2/b-verbal?subject=verbal&session=v4');
  assert.equal(v2StudyPlanHref(classOf(6, 0), [di]), '/schedule/v2/b-di?subject=di&session=d4');
  assert.equal(v2StudyPlanHref(classOf(7, 0), [di]), null); // DI 5 has no session yet
  assert.equal(v2StudyPlanHref(classOf(2, 2), [quant]), null); // QA 2 is not QA 1 or QA 10
  assert.equal(v2StudyPlanHref(classOf(1, 1), [quant]), null); // no Verbal access
  assert.equal(v2StudyPlanHref(classOf(1, 0), [quant]), null); // Orientation
  assert.equal(v2StudyPlanHref(plan.weeks[0].items[0], []), '/mocks');
});

test('the built-in plan has week 0 and eight weeks of classes', () => {
  assert.equal(plan.weeks.length, 9);
  assert.equal(plan.weeks[0].items.length, 1);
  assert.ok(plan.weeks.slice(1, 8).every(week => week.items.length === 3));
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

test('any arrangement Admin makes is kept as a valid plan', () => {
  const clone = () => JSON.parse(JSON.stringify(plan));
  assert.deepEqual(parseV2StudyPlan(plan), plan);
  const busy = clone();
  busy.weeks[2].items.push({ kind: 'event', title: 'Doubt clearing' }, { kind: 'mock', title: 'Sectional Mock' }, { ...busy.weeks[1].items[2] }); // five classes, QA 1 twice
  busy.weeks[3].items = []; // an empty week
  busy.weeks.push({ items: [] });
  assert.deepEqual(parseV2StudyPlan(busy), busy);
  // Stray fields are dropped and blank names filled in, rather than refusing the save.
  const messy = clone();
  messy.weeks[1].items[0] = { kind: 'event', title: '   ', extra: true };
  messy.weeks[1].items[1].extra = true;
  messy.firstFriday = 'not a date';
  const cleaned = parseV2StudyPlan(messy);
  assert.deepEqual(cleaned.weeks[1].items[0], { kind: 'event', title: 'Programme event' });
  assert.deepEqual(cleaned.weeks[1].items[1], plan.weeks[1].items[1]);
  assert.equal(cleaned.firstFriday, plan.firstFriday);
  for (const bad of [null, [], {}, { weeks: [] }, { weeks: 'x' }]) assert.equal(parseV2StudyPlan(bad), null);
});

test('plans saved in the earlier three-day format read as lists', () => {
  const legacy = { firstFriday: '2027-01-01', weeks: [
    { layout: 'whole', whole: { kind: 'mock', title: 'Diagnostic Mock' } },
    { layout: 'days', days: [{ kind: 'event', title: 'Orientation' }, null, { kind: 'session', section: 'quant', number: 1, title: 'Fractions' }] },
    { layout: 'whole', whole: null },
  ] };
  assert.deepEqual(parseV2StudyPlan(legacy).weeks, [
    { items: [{ kind: 'mock', title: 'Diagnostic Mock' }] },
    { items: [{ kind: 'event', title: 'Orientation' }, { kind: 'session', section: 'quant', number: 1, title: 'Fractions' }] },
    { items: [] },
  ]);
});
