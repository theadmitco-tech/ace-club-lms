import { AdminDraftLink as Link } from '@/components/AdminDraftNavigation';
import type { V2PaymentMode } from '@/lib/v2PaymentMode';
import styles from './payments.module.css';

export default function PaymentsHeader({ history = false, mode }: { history?: boolean; mode: V2PaymentMode | null }) {
  return <>
    <header className={styles.header}>
      <div><h1 className="admin-page-title">Payments</h1><p className="admin-page-subtitle">Review purchases and help students whose payment needs a check.</p></div>
      {mode && <span className={styles.badge}>Razorpay · {mode === 'live' ? 'Live payments' : 'Test Mode'}</span>}
    </header>
    <nav className={styles.tabs} aria-label="Payment views">
      <Link href="/admin/v2/payments" prefetch={false} aria-current={!history ? 'page' : undefined}>Needs attention</Link>
      <Link href="/admin/v2/payments/history" prefetch={false} aria-current={history ? 'page' : undefined}>Purchase history</Link>
    </nav>
  </>;
}
