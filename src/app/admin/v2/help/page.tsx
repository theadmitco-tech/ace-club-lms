import { notFound } from 'next/navigation';
import { requirePortalRole } from '@/lib/server/portalAuthorization';
import { isV2ContentPublishingEnabled } from '@/lib/server/v2ContentPublishing';
import { readV2HelpContent } from '@/lib/server/v2Help';
import HelpEditor from './HelpEditor';

export const dynamic = 'force-dynamic';

export default async function HelpAdminPage() {
  if (!isV2ContentPublishingEnabled()) notFound();
  await requirePortalRole('admin');
  const record = await readV2HelpContent();
  if (!record) return <section><h1 className="admin-page-title">Help</h1><p role="alert">The Help page could not be loaded. Reload to try again.</p></section>;
  return <HelpEditor initial={record} />;
}
