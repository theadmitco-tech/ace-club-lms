import { notFound } from 'next/navigation';
import { requirePortalRole } from '@/lib/server/portalAuthorization';
import { isV2ContentPublishingEnabled } from '@/lib/server/v2ContentPublishing';
import { readV2LibrarySessions, readV2StudyPlan } from '@/lib/server/v2StudyPlan';
import StudyPlanBoard from './StudyPlanBoard';

export const dynamic = 'force-dynamic';

export default async function StudyPlanAdminPage() {
  if (!isV2ContentPublishingEnabled()) notFound();
  await requirePortalRole('admin');
  const [record, sessions] = await Promise.all([readV2StudyPlan(), readV2LibrarySessions()]);
  if (!record) return <section><h1 className="admin-page-title">Study Plan</h1><p role="alert">The Study Plan could not be loaded. Reload to try again.</p></section>;
  return <StudyPlanBoard initial={record} sessions={sessions ?? []} sessionsUnavailable={!sessions} />;
}
