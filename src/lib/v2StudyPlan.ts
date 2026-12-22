/**
 * The Study Plan: a week-by-week plan that Admin arranges and students read, without dates or days.
 * Week 0 is the time before the course; each week holds any number of classes, in order.
 * Each subject class opens the student's session with the same number (QA n, VA n, DI n) in the
 * matching course. Until Admin first saves a plan, the published plan below is shown. The stored
 * firstFriday is kept for the saved format but is not shown.
 * Plans saved in the earlier format (three days or one whole-week item per week) read as lists.
 */
export type V2StudyPlanSection = 'quant' | 'verbal' | 'di';
export type V2StudyPlanClass =
  | { kind: 'session'; section: V2StudyPlanSection; number: number; title: string }
  | { kind: 'mock'; title: string }
  | { kind: 'event'; title: string };
export type V2StudyPlanWeek = { items: V2StudyPlanClass[] };
export type V2StudyPlan = { firstFriday: string; weeks: V2StudyPlanWeek[] };
/** A session of a shared library, offered to Admin for placing in a week. */
export type V2LibrarySession = { section: V2StudyPlanSection; key: string; title: string };
export type V2StudyPlanRecord = { revision: number; plan: V2StudyPlan; updatedAt: string | null };

export const V2_STUDY_PLAN_SECTIONS: { section: V2StudyPlanSection; name: string; prefix: string; label: string }[] = [
  { section: 'quant', name: 'Quant', prefix: 'QA', label: 'QA' },
  { section: 'verbal', name: 'Verbal', prefix: 'VA', label: 'VR' },
  { section: 'di', name: 'DI', prefix: 'DI', label: 'DI' },
];
export const V2_STUDY_PLAN_MAX_WEEKS = 52;
/** The most classes one week holds; far above any real week, so it only stops runaway input. */
export const V2_STUDY_PLAN_MAX_ITEMS = 40;
const TITLE_MAX = 160;
const section = (key: V2StudyPlanSection) => V2_STUDY_PLAN_SECTIONS.find(s => s.section === key)!;

const qa = (number: number, title: string): V2StudyPlanClass => ({ kind: 'session', section: 'quant', number, title });
const vr = (number: number, title: string): V2StudyPlanClass => ({ kind: 'session', section: 'verbal', number, title });
const di = (number: number, title: string): V2StudyPlanClass => ({ kind: 'session', section: 'di', number, title });
const week = (...items: V2StudyPlanClass[]): V2StudyPlanWeek => ({ items });

/** The published eight-week timetable, in its own wording. */
export const V2_DEFAULT_STUDY_PLAN: V2StudyPlan = {
  firstFriday: '2027-01-01',
  weeks: [
    week({ kind: 'mock', title: 'Diagnostic Mock' }),
    week({ kind: 'event', title: 'Orientation' }, vr(1, 'RC Intro to Tone + CR Inferences'), qa(1, 'Fractions + Percentages + Ratios & Mixtures + SI/CI')),
    week(di(1, 'Data Sufficiency'), vr(2, 'RC Mind-Mapping + CR Finding the Assumptions'), qa(2, 'Pipes & Cisterns + Work & Time + Speed, Time, Distance')),
    week(di(2, 'Graphical Interpretation'), vr(3, 'RC Primary Purpose + CR Strengthen/Weaken the Conclusion'), qa(3, 'Probability + Permutation & Combination')),
    week({ kind: 'event', title: 'Break Day' }, { kind: 'mock', title: 'Mid-Course Mock' }, { kind: 'event', title: 'Session on “How to Analyse Mocks”' }),
    week(di(3, 'Table Analysis'), vr(4, 'RC Point of View + CR Evaluate the Conclusion'), qa(4, 'Polynomials + Functions + Equations + Inequalities')),
    week(di(4, 'Multi-Source Reasoning'), vr(5, 'RC Inferences + CR Paradoxes'), qa(5, 'Number Properties + Multiples & Factors + Powers & Roots + Exponents')),
    week(di(5, 'Two-Part Analysis'), vr(6, 'RC Function & Role + CR Boldface'), qa(6, 'Averages + Descriptive Stats + Set Theory + Progressions')),
    week({ kind: 'mock', title: 'End-of-Course Mock' }),
  ],
};

/** "QA 1", "VR 1" or "DI 1" for a subject class. */
export const v2StudyPlanLabel = (item: Extract<V2StudyPlanClass, { kind: 'session' }>) => `${section(item.section).label} ${item.number}`;

/** The class number and topic of a course session titled "QA 1: Topic" (or "QA:1 Topic"), or null when the title has no number. */
export function v2StudyPlanSessionParts(sectionKey: V2StudyPlanSection, title: string): { number: number; topic: string } | null {
  const match = new RegExp(`^${section(sectionKey).prefix}\\s*[:\\-–—.]?\\s*([1-9][0-9]?)(?![0-9])\\s*[:\\-–—.]?\\s*(.*)$`, 'i').exec(title.trim());
  return match ? { number: Number(match[1]), topic: match[2].trim() || title.trim() } : null;
}

const cleanTitle = (value: unknown, fallback: string) => {
  const title = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX).trim() : '';
  return title || fallback;
};

/** A class in its saved shape, or null when it is not a class at all. Extra fields are dropped and blank names filled in. */
function cleanItem(value: unknown): V2StudyPlanClass | null {
  const item = value as Record<string, unknown> | null;
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  if (item.kind === 'session') {
    const number = Number(item.number);
    if (!['quant', 'verbal', 'di'].includes(item.section as string) || !Number.isInteger(number) || number < 1 || number > 99) return null;
    const sectionKey = item.section as V2StudyPlanSection;
    return { kind: 'session', section: sectionKey, number, title: cleanTitle(item.title, `${section(sectionKey).label} ${number}`) };
  }
  if (item.kind === 'mock') return { kind: 'mock', title: cleanTitle(item.title, 'Mock') };
  if (item.kind === 'event') return { kind: 'event', title: cleanTitle(item.title, 'Programme event') };
  return null;
}

/** The classes of a week in either saved format: a list, three days, or one whole-week item. */
function weekItems(value: unknown): unknown[] {
  const week = value as Record<string, unknown> | null;
  if (!week || typeof week !== 'object') return [];
  if (Array.isArray(week.items)) return week.items;
  if (Array.isArray(week.days)) return week.days;
  if ('whole' in week) return [week.whole];
  return [];
}

/**
 * The plan in its saved shape, or null when the value is not a plan. It is lenient on purpose: empty
 * weeks, any number of classes in a week, and a session placed twice are all kept as Admin arranged them.
 */
export function parseV2StudyPlan(value: unknown): V2StudyPlan | null {
  const plan = value as Record<string, unknown> | null;
  if (!plan || typeof plan !== 'object' || Array.isArray(plan) || !Array.isArray(plan.weeks)) return null;
  if (plan.weeks.length < 1 || plan.weeks.length > V2_STUDY_PLAN_MAX_WEEKS) return null;
  const friday = typeof plan.firstFriday === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(plan.firstFriday) ? plan.firstFriday : V2_DEFAULT_STUDY_PLAN.firstFriday;
  const weeks = plan.weeks.map(week => ({ items: weekItems(week).map(cleanItem).filter((item): item is V2StudyPlanClass => !!item).slice(0, V2_STUDY_PLAN_MAX_ITEMS) }));
  return { firstFriday: friday, weeks };
}

/** Course sessions the student can open, by subject. */
export type V2StudyPlanCourse = { batchId: string; sessions: { key: string; title: string; section: string }[] };

/** The student's session for a subject class, or null when they have no such session. */
export function v2StudyPlanSession(item: V2StudyPlanClass, courses: V2StudyPlanCourse[]) {
  if (item.kind !== 'session') return null;
  for (const course of courses) {
    const session = course.sessions.find(s => s.section === item.section && v2StudyPlanSessionParts(item.section, s.title)?.number === item.number);
    if (session) return { batchId: course.batchId, session };
  }
  return null;
}

/** The address of the student's session for a timetable class, or null when they have no such session. */
export function v2StudyPlanHref(item: V2StudyPlanClass, courses: V2StudyPlanCourse[]): string | null {
  if (item.kind === 'mock') return '/mocks';
  const found = v2StudyPlanSession(item, courses);
  return found && item.kind === 'session' ? `/schedule/v2/${encodeURIComponent(found.batchId)}?subject=${item.section}&session=${encodeURIComponent(found.session.key)}` : null;
}
