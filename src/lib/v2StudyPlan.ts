/**
 * The published eight-week timetable, shown to students as the Study Plan. Class titles are the
 * timetable's own wording; each subject class opens the student's session with the same number
 * (QA n, VA n, DI n) in the matching course.
 */
export type V2StudyPlanSection = 'quant' | 'verbal' | 'di';
export type V2StudyPlanClass =
  | { kind: 'session'; section: V2StudyPlanSection; number: number; label: string; title: string }
  | { kind: 'mock'; title: string }
  | { kind: 'event'; title: string };
export type V2StudyPlanWeek = { week: number; friday: string | null; whole?: V2StudyPlanClass; days?: [V2StudyPlanClass, V2StudyPlanClass, V2StudyPlanClass] };

export const V2_STUDY_PLAN_DAYS = [
  { day: 'Friday', time: '8–10 PM' },
  { day: 'Saturday', time: '10 AM–12 PM' },
  { day: 'Sunday', time: '10 AM–12 PM' },
] as const;

const qa = (number: number, title: string): V2StudyPlanClass => ({ kind: 'session', section: 'quant', number, label: `QA ${number}`, title });
const vr = (number: number, title: string): V2StudyPlanClass => ({ kind: 'session', section: 'verbal', number, label: `VR ${number}`, title });
const di = (number: number, title: string): V2StudyPlanClass => ({ kind: 'session', section: 'di', number, label: `DI ${number}`, title });

export const V2_STUDY_PLAN: V2StudyPlanWeek[] = [
  { week: 0, friday: null, whole: { kind: 'mock', title: 'Diagnostic Mock' } },
  { week: 1, friday: '2027-01-01', days: [{ kind: 'event', title: 'Orientation' }, vr(1, 'RC Intro to Tone + CR Inferences'), qa(1, 'Fractions + Percentages + Ratios & Mixtures + SI/CI')] },
  { week: 2, friday: '2027-01-08', days: [di(1, 'Data Sufficiency'), vr(2, 'RC Mind-Mapping + CR Finding the Assumptions'), qa(2, 'Pipes & Cisterns + Work & Time + Speed, Time, Distance')] },
  { week: 3, friday: '2027-01-15', days: [di(2, 'Graphical Interpretation'), vr(3, 'RC Primary Purpose + CR Strengthen/Weaken the Conclusion'), qa(3, 'Probability + Permutation & Combination')] },
  { week: 4, friday: '2027-01-22', days: [{ kind: 'event', title: 'Break Day' }, { kind: 'mock', title: 'Mid-Course Mock' }, { kind: 'event', title: 'Session on “How to Analyse Mocks”' }] },
  { week: 5, friday: '2027-01-29', days: [di(3, 'Table Analysis'), vr(4, 'RC Point of View + CR Evaluate the Conclusion'), qa(4, 'Polynomials + Functions + Equations + Inequalities')] },
  { week: 6, friday: '2027-02-05', days: [di(4, 'Multi-Source Reasoning'), vr(5, 'RC Inferences + CR Paradoxes'), qa(5, 'Number Properties + Multiples & Factors + Powers & Roots + Exponents')] },
  { week: 7, friday: '2027-02-12', days: [di(5, 'Two-Part Analysis'), vr(6, 'RC Function & Role + CR Boldface'), qa(6, 'Averages + Descriptive Stats + Set Theory + Progressions')] },
  { week: 8, friday: '2027-02-19', whole: { kind: 'mock', title: 'End-of-Course Mock' } },
];

const PREFIX: Record<V2StudyPlanSection, string> = { quant: 'QA', verbal: 'VA', di: 'DI' };

/** Course sessions the student can open, by subject. */
export type V2StudyPlanCourse = { batchId: string; sessions: { key: string; title: string; section: string }[] };

/** The address of the student's session for a timetable class, or null when they have no such session. */
export function v2StudyPlanHref(item: V2StudyPlanClass, courses: V2StudyPlanCourse[]): string | null {
  if (item.kind === 'mock') return '/mocks';
  if (item.kind !== 'session') return null;
  const title = new RegExp(`^${PREFIX[item.section]}\\s*${item.number}(?![0-9])`, 'i');
  for (const course of courses) {
    const session = course.sessions.find(s => s.section === item.section && title.test(s.title.trim()));
    if (session) return `/schedule/v2/${encodeURIComponent(course.batchId)}?subject=${item.section}&session=${encodeURIComponent(session.key)}`;
  }
  return null;
}

/** Date helpers in Indian time, where every class runs. */
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
export const v2IndiaDate = (now: number) => new Date(now + 330 * 60000).toISOString().slice(0, 10);

/** The week whose Monday-to-Sunday span contains the date; week 0 until the first week starts. */
export function v2StudyPlanCurrentWeek(today: string): number | null {
  for (const week of V2_STUDY_PLAN) if (week.friday && today >= addDays(week.friday, -4) && today <= addDays(week.friday, 2)) return week.week;
  const first = V2_STUDY_PLAN.find(week => week.friday)?.friday;
  return first && today < addDays(first, -4) ? 0 : null;
}

/** "1–3 Jan" for the Friday-to-Sunday class days of a week. */
export function v2StudyPlanDates(friday: string): string {
  const format = (date: string, month: boolean) => new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: 'numeric', ...(month ? { month: 'short' } : {}) }).format(new Date(`${date}T00:00:00Z`));
  const sunday = addDays(friday, 2), sameMonth = friday.slice(5, 7) === sunday.slice(5, 7);
  return `${format(friday, !sameMonth)}–${format(sunday, true)}`;
}
