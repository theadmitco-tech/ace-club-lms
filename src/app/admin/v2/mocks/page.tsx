import { notFound } from 'next/navigation';
import { requirePortalRole } from '@/lib/server/portalAuthorization';
import { isV2ContentPublishingEnabled } from '@/lib/server/v2ContentPublishing';
import { listAdminMockLogs } from '@/lib/server/mockLogs';
import { listV2BatchDrafts } from '@/lib/server/v2Batches';
import { AdminMockOverview } from './AdminMockOverview';

export const dynamic = 'force-dynamic';

/** Read-only view of every student's external mock logs, by student and by batch. */
export default async function MockPerformancePage() {
  if (!isV2ContentPublishingEnabled()) notFound();
  await requirePortalRole('admin');
  const [data, batches] = await Promise.all([listAdminMockLogs(), listV2BatchDrafts()]);
  if (!data) return <section><h1 className="admin-page-title">Mock Performance</h1><p role="alert">Mock logs could not be loaded. Reload to try again.</p></section>;
  const batchNames = batches.status === 'ready' ? Object.fromEntries(batches.drafts.map(batch => [batch.id, batch.title])) : {};
  return <AdminMockOverview students={data.students} logs={data.logs} batchNames={batchNames} />;
}
