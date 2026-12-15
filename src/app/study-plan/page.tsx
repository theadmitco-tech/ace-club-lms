import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePortalRole } from '@/lib/server/portalAuthorization';
import { isV2LearningEnabled } from '@/lib/server/v2LearningFeature';
import { getMyDisplayName, requestTime } from '@/lib/server/studentProfile';
import { getMyV2BatchSchedules } from '@/lib/server/v2StudentSchedules';
import { getMyV2LearningState } from '@/lib/server/v2Learning';
import { StudentHeader } from '@/components/student/StudentHeader';
import {
  V2_STUDY_PLAN, V2_STUDY_PLAN_DAYS, v2IndiaDate, v2StudyPlanCurrentWeek, v2StudyPlanDates, v2StudyPlanHref,
  type V2StudyPlanClass, type V2StudyPlanCourse,
} from '@/lib/v2StudyPlan';
import styles from './studyPlan.module.css';
import '../dashboard/dashboard.css';

export const dynamic = 'force-dynamic';

const SUBJECT = { quant: 'Quant', verbal: 'Verbal', di: 'DI' } as const;

function Entry({ item, href }: { item: V2StudyPlanClass; href: string | null }) {
  const subject = item.kind === 'session' ? item.section : item.kind;
  const body = <>
    <span className={styles.tag}>{item.kind === 'session' ? (item.section === 'di' ? item.label : `${SUBJECT[item.section]} · ${item.label}`) : item.kind === 'mock' ? 'Mock' : 'Programme'}</span>
    <span className={styles.title}>{item.title}</span>
    {item.kind === 'session' && !href && <span className={styles.note}>Session coming soon</span>}
  </>;
  return href
    ? <Link className={styles.entry} data-subject={subject} href={href} prefetch={false}>{body}<span className={styles.go} aria-hidden="true">→</span></Link>
    : <div className={styles.entry} data-subject={subject} data-static>{body}</div>;
}

/** The eight-week timetable, with each class opening its session in the student's course. */
export default async function StudyPlanPage() {
  if (!isV2LearningEnabled()) notFound();
  await requirePortalRole('student');
  const [studentName, enrolled] = await Promise.all([getMyDisplayName(), getMyV2BatchSchedules()]);
  const states = await Promise.all(enrolled.schedules.map(item => getMyV2LearningState(item.batchId)));
  const courses: V2StudyPlanCourse[] = states.flatMap(state => state ? [{ batchId: state.batchId, sessions: state.sessions }] : []);
  const current = v2StudyPlanCurrentWeek(v2IndiaDate(requestTime()));

  return <div className="student-page"><StudentHeader studentName={studentName} /><main className="student-main"><div className={`student-container ${styles.page}`}>
    <header className={styles.intro}>
      <h1>Study Plan</h1>
      <p>Eight weeks, three classes a week, from 1 January to 21 February. Open any class to go straight to its session. All times IST; the order may be reshuffled.</p>
    </header>

    <ol className={styles.weeks}>
      {V2_STUDY_PLAN.map(week => <li key={week.week} className={styles.week} data-current={week.week === current || undefined} aria-current={week.week === current ? 'date' : undefined}>
        <div className={styles.weekHead}>
          <h2>Week {week.week}</h2>
          <span>{week.friday ? v2StudyPlanDates(week.friday) : 'Before the course'}</span>
          {week.week === current && <strong className={styles.now}>This week</strong>}
        </div>
        {week.whole
          ? <div className={styles.whole}><Entry item={week.whole} href={v2StudyPlanHref(week.whole, courses)} /></div>
          : <div className={styles.days}>{week.days!.map((item, index) => <div key={index} className={styles.day}>
            <p className={styles.dayName}>{V2_STUDY_PLAN_DAYS[index].day} <span>{V2_STUDY_PLAN_DAYS[index].time}</span></p>
            <Entry item={item} href={v2StudyPlanHref(item, courses)} />
          </div>)}</div>}
      </li>)}
    </ol>
  </div></main></div>;
}
