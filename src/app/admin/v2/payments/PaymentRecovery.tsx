'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { courseMoney, courseNames } from '@/lib/v2CoursePresentation';
import type { V2ProductCode } from '@/lib/v2Products';
import type { V2PaymentMode } from '@/lib/v2PaymentMode';
import styles from './payments.module.css';
type Exception = { id: string; state: string; amountPaise: number; products: V2ProductCode[]; issue: string | null; renewal?: boolean };
export default function PaymentRecovery({ exceptions, mode }: { exceptions: Exception[]; mode: V2PaymentMode }) {
  const [orderIds, setOrderIds] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const router = useRouter();
  const providerLabel = mode === 'live' ? 'Razorpay Live Mode' : 'Razorpay Test Mode';
  async function recover(item: Exception) {
    setBusy(true); setMessage('');
    try {
      const response = await fetch('/api/v2/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: item.id, action: item.state === 'creating' ? 'admin-recover' : 'admin-reconcile', orderId: orderIds[item.id] }) });
      const result = await response.json();
      setMessage(response.ok ? result.state === 'fulfilled' ? 'Verified payment fulfilled successfully.' : result.state === 'review' ? 'Fulfillment remains blocked. Review eligibility, publication and capacity before retrying. Any refund requires a separate provider action.' : 'No captured payment is confirmed.' : result.error || 'Recovery unavailable.');
      router.refresh();
    } catch { setMessage('Recovery could not complete. The current record remains available for review.'); }
    finally { setBusy(false); }
  }
  return <>
    <div role="status" className={styles.status}>{message}</div>
    {!exceptions.length && <div className={styles.empty}><h3>All caught up</h3><p>No payment exceptions require review.</p></div>}
    <ul className={styles.list}>{exceptions.map(item => <li key={item.id} className={styles.item}>
      <div className={styles.row}><h3>{item.renewal ? 'Portal renewal' : courseNames(item.products)}</h3><span className={styles.amount}>{courseMoney(item.amountPaise)}</span></div>
      <p className={styles.detail}>{item.state === 'creating' ? `Order setup was interrupted. Find the existing order in ${providerLabel} using the checkout reference below as its receipt.` : item.state === 'review' ? 'Payment needs an access check. Confirm course availability and live seats, then check the payment again.' : 'Payment confirmation is still pending. Check Razorpay for the latest status.'}</p>
      <p className={styles.reference}>Checkout reference: {item.id}</p>
      {item.state === 'creating' && <label className={styles.order}>Existing {providerLabel} order ID<input value={orderIds[item.id] ?? ''} onChange={e => setOrderIds(current => ({ ...current, [item.id]: e.target.value }))} placeholder="order_…" disabled={busy} autoComplete="off" spellCheck={false} /></label>}
      <button className="btn btn-secondary" type="button" disabled={busy || item.state === 'creating' && !/^order_[A-Za-z0-9]+$/.test(orderIds[item.id] ?? '')} onClick={() => recover(item)}>{busy ? 'Verifying…' : 'Verify and reconcile'}</button>
    </li>)}</ul>
  </>;
}
