import assert from 'node:assert/strict';
import test from 'node:test';
import { accuracyOf, aggregateAccuracy, filterMockLogs, mockAnalytics, mockBatchOverview, mockLogsCsv, mockStudentSummary, parseMockLogs, validateMockLog } from '../src/lib/mockLogs.ts';

const section = (name, total, correct, extra = {}) => ({ section: name, totalQuestions: total, correctAnswers: correct, unansweredQuestions: null, accuracy: accuracyOf(correct, total), sectionScore: null, percentile: null, ...extra });
let n = 0;
const log = (extra) => ({ id: `log-${++n}`, userId: 'student', testType: 'full', provider: 'GMAT Official', testName: null, testDate: '2026-12-01', overallScore: null, overallPercentile: null, notes: null, createdAt: `2026-12-01T00:00:0${n % 10}Z`,
  sections: [section('quant', 21, 14), section('verbal', 23, 16), section('di', 20, 10)], ...extra });
const input = (extra) => { const { id, userId, createdAt, ...rest } = log(extra); void id; void userId; void createdAt; return { ...rest, sections: rest.sections.map(({ accuracy, ...s }) => (void accuracy, s)) }; };

test('validation follows the brief and the database rules', () => {
  const today = '2026-12-16';
  assert.deepEqual(validateMockLog(input({ overallScore: 655, overallPercentile: 85 }), today), {});
  const errors = validateMockLog(input({ provider: ' ', testDate: '2026-12-20', overallScore: 900, overallPercentile: 101,
    sections: [section('quant', 0, 0), section('verbal', 23, 24), section('di', 20, 15, { unansweredQuestions: 6, sectionScore: 95, percentile: -1 })] }), today);
  assert.deepEqual(Object.keys(errors).toSorted(), ['di.percentile', 'di.sectionScore', 'di.unansweredQuestions', 'overallPercentile', 'overallScore', 'provider', 'quant.totalQuestions', 'testDate', 'verbal.correctAnswers']);
  assert.ok(validateMockLog(input({ sections: [section('quant', 21, 10)] }), today).section, 'A full mock needs three sections');
  assert.deepEqual(validateMockLog(input({ testType: 'sectional', sections: [section('di', 14, 9)] }), today), {});
  assert.ok(validateMockLog(input({ testType: 'sectional', sections: [] }), today).section);
  assert.ok(validateMockLog(input({ sections: [section('quant', 21, NaN), section('verbal', 23, 1), section('di', 20, 1)] }), today)['quant.correctAnswers']);
});

test('accuracy is total correct over total questions, never an average of percentages', () => {
  assert.equal(accuracyOf(15, 21), 71.43);
  assert.equal(aggregateAccuracy([section('quant', 10, 10), section('quant', 30, 15)]), 62.5);
  assert.equal(aggregateAccuracy([]), null);
});

test('analytics keep full mocks and sectionals apart and skip missing scores', () => {
  const logs = [
    log({ testDate: '2026-11-01', overallScore: 605, sections: [section('quant', 21, 12, { sectionScore: 78 }), section('verbal', 23, 15), section('di', 20, 9)] }),
    log({ testDate: '2026-11-15', overallScore: null }),
    log({ testDate: '2026-12-01', overallScore: 655 }),
    log({ testType: 'sectional', testDate: '2026-11-20', sections: [section('quant', 20, 16, { percentile: 80 })] }),
    log({ testType: 'sectional', testDate: '2026-11-22', sections: [section('quant', 10, 5)] }),
  ];
  const a = mockAnalytics(logs);
  assert.equal(a.full.count, 3); assert.equal(a.full.latestScore, 655); assert.equal(a.full.highestScore, 655);
  assert.deepEqual(a.full.scores.map(p => p.value), [605, 655]);
  assert.deepEqual(a.full.sectionScores.quant.map(p => p.value), [78]);
  assert.equal(a.full.sectionAccuracy.quant.length, 3);
  assert.equal(a.full.averageAccuracy.quant, accuracyOf(12 + 14 + 14, 63));
  assert.deepEqual(a.sectional.counts, { quant: 2, verbal: 0, di: 0 });
  assert.equal(a.sectional.averageAccuracy.quant, 70);
  assert.equal(a.sectional.averageAccuracy.verbal, null);
  assert.deepEqual(a.sectional.percentiles.quant.map(p => p.value), [80]);
  const summary = mockStudentSummary(logs);
  assert.equal(summary.testCount, 5); assert.equal(summary.lastTestDate, '2026-12-01');
  assert.deepEqual(summary.sectionalCounts, { quant: 2, verbal: 0, di: 0 });
});

test('batch accuracy averages each student’s own accuracy so frequent loggers do not dominate', () => {
  const busy = Array.from({ length: 9 }, () => log({ testType: 'sectional', sections: [section('quant', 10, 9)] }));
  const once = [log({ testType: 'sectional', sections: [section('quant', 10, 5)] })];
  const overview = mockBatchOverview([{ logs: busy }, { logs: once }, { logs: [] }]);
  assert.equal(overview.averageAccuracy.quant, 70);
  assert.equal(overview.sectionals, 10); assert.equal(overview.notLogged, 1); assert.equal(overview.averageLatestScore, null);
  assert.equal(mockBatchOverview([{ logs: [log({ overallScore: 600 })] }, { logs: [log({ overallScore: 700 })] }]).averageLatestScore, 650);
});

test('filters narrow by type, provider, section and dates', () => {
  const logs = [log({ provider: 'GMAT Club', testDate: '2026-10-01' }), log({ testType: 'sectional', testDate: '2026-11-01', sections: [section('di', 14, 7)] })];
  assert.equal(filterMockLogs(logs, { testType: 'sectional' }).length, 1);
  assert.equal(filterMockLogs(logs, { provider: 'GMAT Club' }).length, 1);
  assert.deepEqual(filterMockLogs(logs, { section: 'di' }).map(l => l.sections.map(s => s.section)), [['di'], ['di']]);
  assert.equal(filterMockLogs(logs, { from: '2026-10-15', to: '2026-12-31' }).length, 1);
});

test('database rows are parsed defensively and the CSV is safe to open', () => {
  const parsed = parseMockLogs([{ id: 'a', testType: 'full', testDate: '2026-12-01T00:00:00', provider: 'GMAT Club', overallScore: '645', sections: [{ section: 'di', totalQuestions: 20, correctAnswers: 10, accuracy: '50.00' }, { section: 'quant', totalQuestions: 21, correctAnswers: 7 }] }, { id: 'b' }, null]);
  assert.equal(parsed.length, 1); assert.equal(parsed[0].overallScore, 645); assert.deepEqual(parsed[0].sections.map(s => [s.section, s.accuracy]), [['quant', 33.33], ['di', 50]]);
  const csv = mockLogsCsv([{ student: 'Asha, R', email: 'asha@example.com', batch: 'Batch 1', log: log({ notes: '=SUM(A1)', testName: 'Mock "3"' }) }]);
  const lines = csv.split('\r\n');
  assert.equal(lines.length, 4);
  assert.match(lines[1], /^"Asha, R",asha@example.com,Batch 1,/);
  assert.match(lines[1], /"Mock ""3"""/); assert.match(lines[1], /"'=SUM\(A1\)"$/);
});
