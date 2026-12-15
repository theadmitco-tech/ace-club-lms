/**
 * The Study Plan: a weekly timetable that Admin arranges and students read. Week 0 is the time
 * before the course; week n (n ≥ 1) runs Friday to Sunday from the plan's first Friday plus n−1
 * weeks. Each subject class opens the student's session with the same number (QA n, VA n, DI n)
 * in the matching course. Until Admin first saves a plan, the published timetable below is shown.
 */
export type V2StudyPlanSection = 'quant' | 'verbal' | 'di';
export type V2StudyPlanClass =
  | { kind: 'session'; section: V2StudyPlanSection; number: number; title: string }
  | { kind: 'mock'; title: string }
  | { kind: 'event'; title: string };
export type V2StudyPlanWeek =
  | { layout: 'days'; days: [V2StudyPlanClass | null, V2StudyPlanClass | null, V2StudyPlanClass | null] }
  | { layout: 'whole'; whole: V2StudyPlanClass | null };
export type V2StudyPlan = { firstFriday: string; weeks: V2StudyPlanWeek[] };
/** A session of a shared library, offered to Admin for placing in a week. */
export type V2LibrarySession = { section: V2StudyPlanSection; key: string; title: string };
export type V2StudyPlanRecord = { revision: number; plan: V2StudyPlan; updatedAt: string | null };

export const V2_STUDY_PLAN_DAYS = [
  { day: 'Friday', short: 'Fri', time: '8–10 PM' },
  { day: 'Saturday', short: 'Sat', time: '10 AM–12 PM' },
  { day: 'Sunday', short: 'Sun', time: '10 AM–12 PM' },
] as const;
export const V2_STUDY_PLAN_SECTIONS: { section: V2StudyPlanSection; name: string; prefix: string; label: string }[] = [
  { section: 'quant', name: 'Quant', prefix: 'QA', label: 'QA' },
  { section: 'verbal', name: 'Verbal', prefix: 'VA', label: 'VR' },
  { section: 'di', name: 'DI', prefix: 'DI', label: 'DI' },
];
export const V2_STUDY_PLAN_MAX_WEEKS = 30;
const section = (key: V2StudyPlanSection) => V2_STUDY_PLAN_SECTIONS.find(s => s.section === key)!;

const qa = (number: number, title: string): V2StudyPlanClass => ({ kind: 'session', section: 'quant', number, title });
const vr = (number: number, title: string): V2StudyPlanClass => ({ kind: 'session', section: 'verbal', number, title });
const di = (number: number, title: string): V2StudyPlanClass => ({ kind: 'session', section: 'di', number, title });
const days = (a: V2StudyPlanClass, b: V2StudyPlanClass, c: V2StudyPlanClass): V2StudyPlanWeek => ({ layout: 'days', days: [a, b, c] });

/** The published eight-week timetable, in its own wording. */
export const V2_DEFAULT_STUDY_PLAN: V2StudyPlan = {
  firstFriday: '2027-01-01',
  weeks: [
    { layout: 'whole', whole: { kind: 'mock', title: 'Diagnostic Mock' } },
    days({ kind: 'event', title: 'Orientation' }, vr(1, 'RC Intro to Tone + CR Inferences'), qa(1, 'Fractions + Percentages + Ratios & Mixtures + SI/CI')),
    days(di(1, 'Data Sufficiency'), vr(2, 'RC Mind-Mapping + CR Finding the Assumptions'), qa(2, 'Pipes & Cisterns + Work & Time + Speed, Time, Distance')),
    days(di(2, 'Graphical Interpretation'), vr(3, 'RC Primary Purpose + CR Strengthen/Weaken the Conclusion'), qa(3, 'Probability + Permutation & Combination')),
    days({ kind: 'event', title: 'Break Day' }, { kind: 'mock', title: 'Mid-Course Mock' }, { kind: 'event', title: 'Session on “How to Analyse Mocks”' }),
    days(di(3, 'Table Analysis'), vr(4, 'RC Point of View + CR Evaluate the Conclusion'), qa(4, 'Polynomials + Functions + Equations + Inequalities')),
    days(di(4, 'Multi-Source Reasoning'), vr(5, 'RC Inferences + CR Paradoxes'), qa(5, 'Number Properties + Multiples & Factors + Powers & Roots + Exponents')),
    days(di(5, 'Two-Part Analysis'), vr(6, 'RC Function & Role + CR Boldface'), qa(6, 'Averages + Descriptive Stats + Set Theory + Progressions')),
    { layout: 'whole', whole: { kind: 'mock', title: 'End-of-Course Mock' } },
  ],
};

/** "QA 1", "VR 1" or "DI 1" for a subject class. */
export const v2StudyPlanLabel = (item: Extract<V2StudyPlanClass, { kind: 'session' }>) => `${section(item.section).label} ${item.number}`;

/** The class number and topic of a course session titled "QA 1: Topic", or null when the title has no number. */
export function v2StudyPlanSessionParts(sectionKey: V2StudyPlanSection, title: string): { number: number; topic: string } | null {
  const match = new RegExp(`^${section(sectionKey).prefix}\\s*([1-9][0-9]?)(?![0-9])\\s*[:\\-–—.]?\\s*(.*)$`, 'i').exec(title.trim());
  return match ? { number: Number(match[1]), topic: match[2].trim() || title.trim() } : null;
}

const isItem = (value: unknown): value is V2StudyPlanClass | null => {
  if (value === null) return true;
  const item = value as Record<string, unknown>;
  if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.title !== 'string') return false;
  const title = item.title.trim();
  if (title.length < 1 || title.length > 160) return false;
  const keys = Object.keys(item).length;
  if (item.kind === 'session') return keys === 4 && ['quant', 'verbal', 'di'].includes(item.section as string) && Number.isInteger(item.number) && (item.number as number) >= 1 && (item.number as number) <= 99;
  return (item.kind === 'mock' || item.kind === 'event') && keys === 2;
};

/** The plan when the value is a valid one, matching the database's own check; otherwise null. */
export function parseV2StudyPlan(value: unknown): V2StudyPlan | null {
  const plan = value as Record<string, unknown> | null;
  if (!plan || typeof plan !== 'object' || Object.keys(plan).length !== 2 || typeof plan.firstFriday !== 'string' || !Array.isArray(plan.weeks)) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(plan.firstFriday)) return null;
  const friday = new Date(`${plan.firstFriday}T00:00:00Z`);
  if (Number.isNaN(friday.getTime()) || friday.toISOString().slice(0, 10) !== plan.firstFriday || friday.getUTCDay() !== 5) return null;
  if (plan.weeks.length < 2 || plan.weeks.length > V2_STUDY_PLAN_MAX_WEEKS) return null;
  const seen = new Set<string>();
  for (const value of plan.weeks) {
    const week = value as Record<string, unknown>;
    if (!week || typeof week !== 'object' || Object.keys(week).length !== 2) return null;
    const items = week.layout === 'whole' && 'whole' in week ? [week.whole]
      : week.layout === 'days' && Array.isArray(week.days) && week.days.length === 3 ? week.days : null;
    if (!items || !items.every(isItem)) return null;
    for (const item of items as (V2StudyPlanClass | null)[]) if (item?.kind === 'session') {
      const key = `${item.section}:${item.number}`;
      if (seen.has(key)) return null;
      seen.add(key);
    }
  }
  return plan as V2StudyPlan;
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

/** Date helpers in Indian time, where every class runs. */
export const v2AddDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
export const v2IndiaDate = (now: number) => new Date(now + 330 * 60000).toISOString().slice(0, 10);

/** The Friday of a week, or null for week 0. */
export const v2StudyPlanFriday = (plan: V2StudyPlan, week: number) => week < 1 ? null : v2AddDays(plan.firstFriday, (week - 1) * 7);

/** The week whose Monday-to-Sunday span contains the date; week 0 until the first week starts. */
export function v2StudyPlanCurrentWeek(plan: V2StudyPlan, today: string): number | null {
  if (today < v2AddDays(plan.firstFriday, -4)) return 0;
  for (let week = 1; week < plan.weeks.length; week++) {
    const friday = v2StudyPlanFriday(plan, week)!;
    if (today >= v2AddDays(friday, -4) && today <= v2AddDays(friday, 2)) return week;
  }
  return null;
}

const format = (date: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', ...options }).format(new Date(`${date}T00:00:00Z`));

/** "1–3 Jan" for the Friday-to-Sunday class days of a week. */
export function v2StudyPlanDates(friday: string): string {
  const sunday = v2AddDays(friday, 2), sameMonth = friday.slice(5, 7) === sunday.slice(5, 7);
  return `${format(friday, { day: 'numeric', ...(sameMonth ? {} : { month: 'short' }) })}–${format(sunday, { day: 'numeric', month: 'short' })}`;
}

/** "1 January" style date for headings. */
export const v2StudyPlanLongDate = (date: string) => format(date, { day: 'numeric', month: 'long' });
