import Link from 'next/link';
import { requirePortalRole } from '@/lib/server/portalAuthorization';
import { getMyDisplayName } from '@/lib/server/studentProfile';
import { listMyMockLogs } from '@/lib/server/mockLogs';
import { StudentHeader } from '@/components/student/StudentHeader';
import { StudentMocks } from '@/components/mocks/StudentMocks';
import styles from './mocks.module.css';
import '../dashboard/dashboard.css';

export const dynamic = 'force-dynamic';

/** The student's log of external mocks and sectional tests, with their progress over time. */
export default async function MocksPage() {
  await requirePortalRole('student');
  const [logs, studentName] = await Promise.all([listMyMockLogs(), getMyDisplayName()]);
  return <div className="student-page"><StudentHeader studentName={studentName} /><main className="student-main"><div className={`student-container ${styles.page}`}>
    {logs === null ? <section className={styles.card} role="alert"><h1>Mocks</h1><h2>Your mock log couldn’t be loaded</h2><p>Please try again. If it keeps happening, contact the programme team.</p><Link className={styles.secondary} href="/mocks">Try again</Link></section>
      : <StudentMocks logs={logs} />}
  </div></main></div>;
}
