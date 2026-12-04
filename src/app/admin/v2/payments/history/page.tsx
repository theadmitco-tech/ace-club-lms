import { notFound } from 'next/navigation';
import { requirePortalRole } from '@/lib/server/portalAuthorization';
import { isV2Phase1PreviewEnabled } from '@/lib/server/v2Phase1Feature';
import { v2CheckoutMode } from '@/lib/server/v2Checkout';
import { historyPage, loadPurchaseHistory } from '@/lib/server/v2CourseWorkspace';
import { PurchaseHistory } from '@/components/courses/PurchaseHistory';
import PaymentsHeader from '../PaymentsHeader';
import styles from '../payments.module.css';
export const dynamic = 'force-dynamic';
export default async function PaymentsHistoryPage({ searchParams }: { searchParams: Promise<{ page?: string | string[] }> }) {
  await requirePortalRole('admin');
  if (!isV2Phase1PreviewEnabled()) notFound();
  const page = historyPage((await searchParams).page);
  const history = await loadPurchaseHistory('admin', page);
  return <div className={styles.workspace}><PaymentsHeader history mode={v2CheckoutMode()} />
    <PurchaseHistory history={history} page={page} href="/admin/v2/payments/history" admin />
  </div>;
}
