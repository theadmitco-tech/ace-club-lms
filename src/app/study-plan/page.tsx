import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePortalRole } from '@/lib/server/portalAuthorization';
import { isV2LearningEnabled } from '@/lib/server/v2LearningFeature';
import { getMyDisplayName, requestTime } from '@/lib/server/studentProfile';
import { getMyV2BatchSchedules } from '@/lib/server/v2StudentSchedules';
import { getMyV2LearningState } from '@/lib/server/v2Learning';
import { readV2StudyPlan } from '@/lib/server/v2StudyPlan';
import { StudentHeader } from '@/components/student/StudentHeader';
import {
  V2_DEFAULT_STUDY_PLAN, V2_STUDY_PLAN_DAYS, v2AddDays, v2IndiaDate, v2StudyPlanCurrentWeek, v2StudyPlanDates, v2StudyPlanFriday,
  v2StudyPlanHref, v2StudyPlanLabel, v2StudyPlanLongDate, v2StudyPlanSession, v2StudyPlanSessionParts,
  type V2StudyPlanClass, type V2StudyPlanCourse,
} from '@/lib/v2StudyPlan';
import styles from './studyPlan.module.css';
import '../dashboard/dashboard.css';

export const dynamic = 'force-dynamic';

const SUBJECT = { quant: 'Quant', verbal: 'Verbal', di: 'DI' } as const;

function Entry({ item, courses }: { item: V2StudyPlanClass | null; courses: V2StudyPlanCourse[] }) {
  if (!item) return <div className={styles.free}>No class</div>;
  const href = v2StudyPlanHref(item, courses);
  const subject = item.kind === 'session' ? item.section : item.kind;
  // A linked class shows its session's current topic, so renamed sessions read the same everywhere.
  const session = v2StudyPlanSession(item, courses);
  const title = item.kind === 'session' && session ? v2StudyPlanSessionParts(item.section, session.session.title)?.topic ?? item.title : item.title;
  const body = <>
    <span className={styles.tag}>{item.kind === 'session' ? (item.section === 'di' ? v2StudyPlanLabel(item) : `${SUBJECT[item.section]} · ${v2StudyPlanLabel(item)}`) : item.kind === 'mock' ? 'Mock' : 'Programme'}</span>
    <span className={styles.title}>{title}</span>
    {item.kind === 'session' && !href && <span className={styles.note}>Session coming soon</span>}
  </>;
  return href
    ? <Link className={styles.entry} data-subject={subject} href={href} prefetch={false}>{body}<span className={styles.go} aria-hidden="true">→</span></Link>
    : <div className={styles.entry} data-subject={subject} data-static>{body}</div>;
}

/** The weekly timetable Admin arranges, with each class opening its session in the student's course. */
export default async function StudyPlanPage() {
  if (!isV2LearningEnabled()) notFound();
  await requirePortalRole('student');
  const [studentName, enrolled, record] = await Promise.all([getMyDisplayName(), getMyV2BatchSchedules(), readV2StudyPlan()]);
  const plan = record?.plan ?? V2_DEFAULT_STUDY_PLAN;
  const states = await Promise.all(enrolled.schedules.map(item => getMyV2LearningState(item.batchId)));
  const courses: V2StudyPlanCourse[] = states.flatMap(state => state ? [{ batchId: state.batchId, sessions: state.sessions }] : []);
  const current = v2StudyPlanCurrentWeek(plan, v2IndiaDate(requestTime()));
  const weeks = plan.weeks.map((week, number) => ({ week, number }))
    .filter(({ week, number }) => number > 0 || (week.layout === 'whole' ? week.whole : week.days.some(Boolean)));
  const last = v2AddDays(v2StudyPlanFriday(plan, plan.weeks.length - 1)!, 2);

  return <div className="student-page"><StudentHeader studentName={studentName} /><main className="student-main"><div className={`student-container ${styles.page}`}>
    <header className={styles.intro}>
      <h1>Study Plan</h1>
      <p>{plan.weeks.length - 1} weeks of classes, from {v2StudyPlanLongDate(plan.firstFriday)} to {v2StudyPlanLongDate(last)}. Open any class to go straight to its session. All times IST; the order may be reshuffled.</p>
    </header>

    <ol className={styles.weeks}>
      {weeks.map(({ week, number }) => {
        const friday = v2StudyPlanFriday(plan, number);
        return <li key={number} className={styles.week} data-current={number === current || undefined} aria-current={number === current ? 'date' : undefined}>
          <div className={styles.weekHead}>
            <h2>Week {number}</h2>
            <span>{friday ? v2StudyPlanDates(friday) : 'Before the course'}</span>
            {number === current && <strong className={styles.now}>This week</strong>}
          </div>
          {week.layout === 'whole'
            ? <div className={styles.whole}><Entry item={week.whole} courses={courses} /></div>
            : <div className={styles.days}>{week.days.map((item, index) => <div key={index} className={styles.day}>
              <p className={styles.dayName}>{V2_STUDY_PLAN_DAYS[index].day} <span>{V2_STUDY_PLAN_DAYS[index].time}</span></p>
              <Entry item={item} courses={courses} />
            </div>)}</div>}
        </li>;
      })}
    </ol>
  </div></main></div>;
}
