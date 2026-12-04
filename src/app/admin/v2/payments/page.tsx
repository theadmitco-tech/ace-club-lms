import { notFound } from 'next/navigation';
import { AdminDraftLink as Link } from '@/components/AdminDraftNavigation';
import { requirePortalRole } from '@/lib/server/portalAuthorization';
import { v2CheckoutMode } from '@/lib/server/v2Checkout';
import { isV2Phase1PreviewEnabled } from '@/lib/server/v2Phase1Feature';
import { createClient } from '@/utils/supabase/server';
import PaymentRecovery from './PaymentRecovery';
import PaymentsHeader from './PaymentsHeader';
import styles from './payments.module.css';
export const dynamic = 'force-dynamic';
export default async function PaymentsPage() {
  await requirePortalRole('admin');
  if (!isV2Phase1PreviewEnabled()) notFound();
  const mode = v2CheckoutMode();
  const enabled = mode !== null;
  const result = enabled ? await (await createClient()).rpc('list_v2_checkout_exceptions') : null;
  return <div className={styles.workspace}>
    <PaymentsHeader mode={mode} />
    <section className={styles.panel} aria-labelledby="payment-review-heading">
      <h2 id="payment-review-heading">Payments needing attention</h2>
      <p className={styles.description}>Access is granted automatically after payment is verified. Check an interrupted payment here before asking a student to pay again.</p>
      {!enabled ? <div className={styles.empty}><h3>Payment checks are not enabled yet</h3><p>Confirmed purchase records are still available in Purchase history.</p><Link href="/admin/v2/payments/history">View purchase history</Link></div>
        : result?.error || !Array.isArray(result?.data) ? <div role="alert" className={styles.empty}><p>Payments could not be loaded. No records have been changed.</p><Link href="/admin/v2/payments" prefetch={false}>Try again</Link></div>
        : <PaymentRecovery mode={mode!} exceptions={result.data} />}
    </section>
    <p className={styles.note}>Refunds are handled in Razorpay. Checking a payment here does not charge the student again.</p>
  </div>;
}
