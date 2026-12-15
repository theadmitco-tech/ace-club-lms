/**
 * External mock and sectional test logs: shapes, validation and analytics shared by the student
 * Mocks page and the Admin Mock Performance pages. The database enforces the same rules.
 */
export type MockTestType = 'full' | 'sectional';
export type MockSection = 'quant' | 'verbal' | 'di';
export type MockLogSection = {
  section: MockSection; totalQuestions: number; correctAnswers: number; unansweredQuestions: number | null;
  accuracy: number; sectionScore: number | null; percentile: number | null;
};
export type MockLog = {
  id: string; userId: string; testType: MockTestType; provider: string; testName: string | null; testDate: string;
  overallScore: number | null; overallPercentile: number | null; notes: string | null; createdAt: string; sections: MockLogSection[];
};
/** What the form sends; accuracy is derived and never sent. */
export type MockLogInput = Omit<MockLog, 'id' | 'userId' | 'createdAt' | 'sections'> & { sections: Omit<MockLogSection, 'accuracy'>[] };

export const MOCK_SECTIONS: readonly MockSection[] = ['quant', 'verbal', 'di'];
export const MOCK_SECTION_LABELS: Record<MockSection, string> = { quant: 'Quant', verbal: 'Verbal', di: 'DI' };
/** Standard GMAT Focus question counts, prefilled for full mocks and editable. */
export const MOCK_STANDARD_QUESTIONS: Record<MockSection, number> = { quant: 21, verbal: 23, di: 20 };
export const MOCK_PROVIDERS = ['GMAT Official', 'GMAT Club', 'Experts’ Global', 'Manhattan Prep', 'Target Test Prep'] as const;
export const MOCK_SCORE_RANGE = { overall: [205, 805], section: [60, 90] } as const;
export const MOCK_LIMITS = { provider: 80, testName: 120, notes: 2000, questions: 200 } as const;

export const accuracyOf = (correct: number, total: number) => total > 0 ? Math.round(correct * 10000 / total) / 100 : 0;
export const formatPercent = (value: number | null) => value === null ? '—' : `${Number.isInteger(value) ? value : value.toFixed(1)}%`;

/** Mandatory fields and ranges, matching the database. Returns field → message for anything wrong. */
export function validateMockLog(input: MockLogInput, today: string): Record<string, string> {
  const errors: Record<string, string> = {};
  const whole = (value: number | null) => value === null || Number.isInteger(value);
  if (!input.provider.trim()) errors.provider = 'Choose the test provider.';
  else if (input.provider.trim().length > MOCK_LIMITS.provider) errors.provider = 'Keep the provider name shorter.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.testDate)) errors.testDate = 'Choose the date you took the test.';
  else if (input.testDate > today) errors.testDate = 'The date can’t be in the future.';
  if (input.testType === 'full') {
    const [low, high] = MOCK_SCORE_RANGE.overall;
    if (input.overallScore !== null && (!whole(input.overallScore) || input.overallScore < low || input.overallScore > high)) errors.overallScore = `GMAT scores run from ${low} to ${high}.`;
    if (input.overallPercentile !== null && (input.overallPercentile < 0 || input.overallPercentile > 100)) errors.overallPercentile = 'Use a percentile from 0 to 100.';
  }
  const wanted = input.testType === 'full' ? MOCK_SECTIONS.length : 1;
  if (input.sections.length !== wanted || new Set(input.sections.map(s => s.section)).size !== wanted) errors.section = input.testType === 'full' ? 'A full mock needs Quant, Verbal and DI.' : 'Choose the section.';
  for (const s of input.sections) {
    const key = (field: string) => `${s.section}.${field}`;
    if (!Number.isInteger(s.totalQuestions) || s.totalQuestions < 1 || s.totalQuestions > MOCK_LIMITS.questions) errors[key('totalQuestions')] = 'Enter the number of questions.';
    if (!Number.isInteger(s.correctAnswers) || s.correctAnswers < 0) errors[key('correctAnswers')] = 'Enter how many you got right.';
    else if (s.correctAnswers > s.totalQuestions) errors[key('correctAnswers')] = 'Can’t be more than the questions.';
    if (s.unansweredQuestions !== null && (!whole(s.unansweredQuestions) || s.unansweredQuestions < 0)) errors[key('unansweredQuestions')] = 'Use a whole number.';
    else if (s.unansweredQuestions !== null && s.correctAnswers + s.unansweredQuestions > s.totalQuestions) errors[key('unansweredQuestions')] = 'Correct plus unanswered can’t exceed the questions.';
    const [low, high] = MOCK_SCORE_RANGE.section;
    if (s.sectionScore !== null && (!whole(s.sectionScore) || s.sectionScore < low || s.sectionScore > high)) errors[key('sectionScore')] = `Section scores run from ${low} to ${high}.`;
    if (s.percentile !== null && (s.percentile < 0 || s.percentile > 100)) errors[key('percentile')] = 'Use 0 to 100.';
  }
  if ((input.notes ?? '').length > MOCK_LIMITS.notes) errors.notes = 'Keep notes under 2,000 characters.';
  return errors;
}

const num = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
const str = (value: unknown) => typeof value === 'string' ? value : null;

/** Reads the database JSON defensively; malformed rows are dropped rather than breaking the page. */
export function parseMockLogs(value: unknown): MockLog[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((raw): MockLog[] => {
    const r = raw as Record<string, unknown>;
    if (!r || typeof r.id !== 'string' || (r.testType !== 'full' && r.testType !== 'sectional') || typeof r.testDate !== 'string' || !Array.isArray(r.sections)) return [];
    const sections = (r.sections as Record<string, unknown>[]).flatMap(s => {
      const total = num(s?.totalQuestions), correct = num(s?.correctAnswers);
      if (!s || !MOCK_SECTIONS.includes(s.section as MockSection) || total === null || correct === null || total < 1) return [];
      return [{ section: s.section as MockSection, totalQuestions: total, correctAnswers: correct, unansweredQuestions: num(s.unansweredQuestions),
        accuracy: num(s.accuracy) ?? accuracyOf(correct, total), sectionScore: num(s.sectionScore), percentile: num(s.percentile) }];
    }).toSorted((a, b) => MOCK_SECTIONS.indexOf(a.section) - MOCK_SECTIONS.indexOf(b.section));
    if (!sections.length) return [];
    return [{ id: r.id, userId: str(r.userId) ?? '', testType: r.testType as MockTestType, provider: str(r.provider) ?? 'Other', testName: str(r.testName), testDate: r.testDate.slice(0, 10),
      overallScore: num(r.overallScore), overallPercentile: num(r.overallPercentile), notes: str(r.notes), createdAt: str(r.createdAt) ?? '', sections }];
  }).toSorted(byDate);
}

export const byDate = (a: MockLog, b: MockLog) => a.testDate.localeCompare(b.testDate) || a.createdAt.localeCompare(b.createdAt);

/** Total correct over total questions across the given section records: tests with more questions weigh more. */
export function aggregateAccuracy(sections: MockLogSection[]): number | null {
  const total = sections.reduce((sum, s) => sum + s.totalQuestions, 0);
  return total ? accuracyOf(sections.reduce((sum, s) => sum + s.correctAnswers, 0), total) : null;
}
const sectionsOf = (logs: MockLog[], section: MockSection) => logs.flatMap(log => log.sections.filter(s => s.section === section));
const mean = (values: number[]) => values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length * 100) / 100 : null;

export type MockPoint = { id: string; date: string; value: number; label: string };
/** One point per test that has the value; missing values are skipped, never treated as zero. */
function series(logs: MockLog[], pick: (log: MockLog) => number | null): MockPoint[] {
  return logs.flatMap(log => { const value = pick(log); return value === null ? [] : [{ id: log.id, date: log.testDate, value, label: log.testName || log.provider }]; });
}
const sectionValue = (section: MockSection, field: 'accuracy' | 'sectionScore' | 'percentile') => (log: MockLog) => log.sections.find(s => s.section === section)?.[field] ?? null;

export type MockAnalytics = ReturnType<typeof mockAnalytics>;
/** Everything the student dashboard and the Admin student view chart, kept separate for full mocks and sectionals. */
export function mockAnalytics(all: MockLog[]) {
  const logs = all.toSorted(byDate);
  const full = logs.filter(log => log.testType === 'full'), sectional = logs.filter(log => log.testType === 'sectional');
  const scored = full.filter(log => log.overallScore !== null);
  const perSection = <T,>(make: (section: MockSection) => T) => Object.fromEntries(MOCK_SECTIONS.map(section => [section, make(section)])) as Record<MockSection, T>;
  return {
    full: {
      count: full.length,
      latestScore: scored.at(-1)?.overallScore ?? null,
      highestScore: scored.length ? Math.max(...scored.map(log => log.overallScore!)) : null,
      scores: series(full, log => log.overallScore),
      sectionScores: perSection(section => series(full, sectionValue(section, 'sectionScore'))),
      sectionAccuracy: perSection(section => series(full, sectionValue(section, 'accuracy'))),
      averageAccuracy: perSection(section => aggregateAccuracy(sectionsOf(full, section))),
    },
    sectional: {
      counts: perSection(section => sectional.filter(log => log.sections[0]?.section === section).length),
      accuracy: perSection(section => series(sectional.filter(log => log.sections[0]?.section === section), sectionValue(section, 'accuracy'))),
      averageAccuracy: perSection(section => aggregateAccuracy(sectionsOf(sectional, section))),
      scores: perSection(section => series(sectional.filter(log => log.sections[0]?.section === section), sectionValue(section, 'sectionScore'))),
      percentiles: perSection(section => series(sectional.filter(log => log.sections[0]?.section === section), sectionValue(section, 'percentile'))),
    },
  };
}

/** One Admin overview row: counts, scores and each section's accuracy across every logged test. */
export function mockStudentSummary(logs: MockLog[]) {
  const a = mockAnalytics(logs);
  return {
    fullCount: a.full.count, sectionalCounts: a.sectional.counts, latestScore: a.full.latestScore, highestScore: a.full.highestScore,
    accuracy: Object.fromEntries(MOCK_SECTIONS.map(section => [section, aggregateAccuracy(sectionsOf(logs, section))])) as Record<MockSection, number | null>,
    overallAccuracy: aggregateAccuracy(logs.flatMap(log => log.sections)),
    lastTestDate: logs.length ? logs.toSorted(byDate).at(-1)!.testDate : null,
    testCount: logs.length,
  };
}

/** Batch figures: each student's own aggregate first, then averaged, so heavy loggers don't dominate. */
export function mockBatchOverview(students: { logs: MockLog[] }[]) {
  const summaries = students.map(student => mockStudentSummary(student.logs));
  const sectionalTotal = summaries.reduce((sum, s) => sum + MOCK_SECTIONS.reduce((n, section) => n + s.sectionalCounts[section], 0), 0);
  return {
    students: students.length,
    fullMocks: summaries.reduce((sum, s) => sum + s.fullCount, 0),
    sectionals: sectionalTotal,
    averageLatestScore: mean(summaries.flatMap(s => s.latestScore === null ? [] : [s.latestScore])),
    averageAccuracy: Object.fromEntries(MOCK_SECTIONS.map(section => [section, mean(summaries.flatMap(s => s.accuracy[section] === null ? [] : [s.accuracy[section]!]))])) as Record<MockSection, number | null>,
    notLogged: summaries.filter(s => s.testCount === 0).length,
  };
}

export type MockLogFilter = { testType?: MockTestType | ''; provider?: string; section?: MockSection | ''; from?: string; to?: string };
/** Narrows logs by type, provider, date and section; a section filter keeps only that section's record. */
export function filterMockLogs(logs: MockLog[], filter: MockLogFilter): MockLog[] {
  return logs.flatMap(log => {
    if (filter.testType && log.testType !== filter.testType) return [];
    if (filter.provider && log.provider !== filter.provider) return [];
    if (filter.from && log.testDate < filter.from) return [];
    if (filter.to && log.testDate > filter.to) return [];
    if (!filter.section) return [log];
    const sections = log.sections.filter(s => s.section === filter.section);
    return sections.length ? [{ ...log, sections }] : [];
  });
}

/** CSV with one row per section record, so each test's questions and correct answers stay visible. */
export function mockLogsCsv(rows: { student: string; email: string; batch: string; log: MockLog }[]): string {
  const cell = (value: unknown) => { const text = value === null || value === undefined ? '' : String(value); return /[",\n\r]/.test(text) || /^[=+\-@]/.test(text) ? `"${(/^[=+\-@]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"` : text; };
  const head = ['Student', 'Email', 'Batch', 'Date', 'Provider', 'Test name', 'Type', 'Section', 'Total questions', 'Correct', 'Unanswered', 'Accuracy %', 'Section score', 'Section percentile', 'Overall score', 'Overall percentile', 'Notes'];
  const body = rows.flatMap(({ student, email, batch, log }) => log.sections.map(s => [student, email, batch, log.testDate, log.provider, log.testName, log.testType === 'full' ? 'Full mock' : 'Sectional',
    MOCK_SECTION_LABELS[s.section], s.totalQuestions, s.correctAnswers, s.unansweredQuestions, s.accuracy, s.sectionScore, s.percentile, log.overallScore, log.overallPercentile, log.notes]));
  return [head, ...body].map(row => row.map(cell).join(',')).join('\r\n');
}
