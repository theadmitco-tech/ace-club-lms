import { notFound } from 'next/navigation';
import { AdminDraftLink as Link } from '@/components/AdminDraftNavigation';
import { requirePortalRole } from '@/lib/server/portalAuthorization';
import { isV2ContentPublishingEnabled } from '@/lib/server/v2ContentPublishing';
import { listAdminMockLogs } from '@/lib/server/mockLogs';
import { listV2BatchDrafts } from '@/lib/server/v2Batches';
import { aggregateAccuracy, formatPercent, mockAnalytics, MOCK_SECTION_LABELS, MOCK_SECTIONS } from '@/lib/mockLogs';
import { MockAnalyticsView } from '@/components/mocks/MockAnalyticsView';
import { MockHistory } from '@/components/mocks/MockHistory';
import styles from '../mockPerformance.module.css';

export const dynamic = 'force-dynamic';

/** One student's mock dashboard, as the student sees it, plus accuracy split by full mocks and sectionals. Read-only. */
export default async function StudentMockPerformancePage({ params }: { params: Promise<{ studentId: string }> }) {
  if (!isV2ContentPublishingEnabled()) notFound();
  await requirePortalRole('admin');
  const [{ studentId }, data, batches] = await Promise.all([params, listAdminMockLogs(), listV2BatchDrafts()]);
  if (!data) return <section><h1 className="admin-page-title">Mock Performance</h1><p role="alert">Mock logs could not be loaded. Reload to try again.</p></section>;
  const student = data.students.find(s => s.id === studentId);
  if (!student) notFound();
  const logs = data.logs.filter(log => log.userId === studentId);
  const names = batches.status === 'ready' ? Object.fromEntries(batches.drafts.map(b => [b.id, b.title])) : {};
  const providers = [...new Set(logs.map(log => log.provider))].toSorted();
  const split = (type: 'full' | 'sectional') => MOCK_SECTIONS.map(s => [s, aggregateAccuracy(logs.filter(l => l.testType === type).flatMap(l => l.sections.filter(x => x.section === s)))] as const);

  return <div className={styles.workspace}>
    <Link className={styles.back} href="/admin/v2/mocks">← Mock Performance</Link>
    <header className={styles.header}>
      <div><h1 className="admin-page-title">{student.name}</h1>
        <p className={styles.subtitle}>{[student.email, student.batchIds.map(id => names[id] ?? 'Batch').join(', ') || 'No live batch'].filter(Boolean).join(' · ')}</p></div>
    </header>
    {!logs.length ? <p className={styles.empty}>{student.name} hasn’t logged any tests yet.</p> : <>
      <section className={styles.splitCard} aria-label="Average accuracy">
        {(['full', 'sectional'] as const).map(type => <div key={type}><h2>{type === 'full' ? 'Full mocks' : 'Sectionals'} · average accuracy</h2>
          <dl>{split(type).map(([s, v]) => <div key={s}><dt>{MOCK_SECTION_LABELS[s]}</dt><dd>{formatPercent(v)}</dd></div>)}</dl></div>)}
        <div><h2>Providers used</h2><p>{providers.join(', ')}</p></div>
      </section>
      <MockAnalyticsView analytics={mockAnalytics(logs)} />
      <MockHistory logs={logs} title="Test history" />
    </>}
  </div>;
}
