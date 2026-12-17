import { notFound, redirect } from 'next/navigation';
import { requirePortalRole } from '@/lib/server/portalAuthorization';
import { isV2Phase1PreviewEnabled } from '@/lib/server/v2Phase1Feature';

/** Upgrades are replaced by buying new subjects at the bundle price; older links open the course page. */
export default async function UpgradePage() {
  if (!isV2Phase1PreviewEnabled()) notFound();
  await requirePortalRole('student');
  redirect('/courses/v2');
}
