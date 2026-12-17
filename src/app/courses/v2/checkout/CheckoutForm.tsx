'use client';
import { useState, useRef } from 'react';
import Link from 'next/link';
import Script from 'next/script';
import { useRouter } from 'next/navigation';
import { createClient } from '@/utils/supabase/client';
import type { SalesBatch, CheckoutSummary } from '@/lib/v2Checkout';
import type { V2ProductCode } from '@/lib/v2Products';
import type { RazorpayCheckoutConstructor } from '@/lib/razorpayCheckout';
import { courseMoney } from '@/lib/v2CoursePresentation';
import { RECORDED_SUBJECTS } from '@/lib/v2Portal';
import styles from '@/components/courses/courses.module.css';
import form from './checkout.module.css';

/** What is being bought: a course selection from the course page, or the monthly portal renewal. */
export type CheckoutOffer =
  | { kind: 'course'; products: V2ProductCode[]; amountPaise: number | null; owned: boolean }
  | { kind: 'renewal'; amountPaise: number; months: number };

const date = (value: string) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
const subjectNames = (codes: V2ProductCode[]) => codes.map(code => RECORDED_SUBJECTS.find(subject => subject.code === code)?.name ?? code).join(' + ');
export const checkoutTitle = (products: V2ProductCode[], renewal = false) => renewal ? 'Portal renewal'
  : products.includes('full_batch') ? 'Live Course' : `${subjectNames(products)} · Recorded`;
async function post(body: Record<string, unknown>) {
  const response = await fetch('/api/v2/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Checkout unavailable.');
  return result;
}
export default function CheckoutForm({ offer, liveBatches, availability, email, checkouts, renderedAt, signInFailed = false, mode = 'test', newCheckoutOpen = true }: {
  offer: CheckoutOffer | null; liveBatches: SalesBatch[]; availability: { batchId: string; placesRemaining: number; capacity?: number }[]; email: string | null;
  checkouts: CheckoutSummary[]; renderedAt: number; signInFailed?: boolean;
  /** Validated server payment mode: Live wording never claims that no money is charged. */ mode?: 'test' | 'live'; newCheckoutOpen?: boolean;
}) {
  const router = useRouter();
  const live = offer?.kind === 'course' && offer.products.includes('full_batch');
  const seats = (batchId: string) => availability.find(a => a.batchId === batchId);
  const openBatches = liveBatches.filter(batch => (seats(batch.batchId)?.placesRemaining ?? 0) > 0);
  const [batchId, setBatchId] = useState(openBatches[0]?.batchId ?? '');
  const [name, setName] = useState(''), [phone, setPhone] = useState(''), [terms, setTerms] = useState(false);
  const [busy, setBusy] = useState(false), [scriptReady, setScriptReady] = useState(false), [message, setMessage] = useState('');
  const requestId = useRef<string | null>(null);
  const reset = () => { requestId.current = null; setMessage(''); };
  const payable = !!offer && offer.amountPaise != null && (offer.kind === 'renewal' || (!offer.owned && (!live || !!batchId)));
  async function signIn() {
    setBusy(true); setMessage('');
    try {
      const { error } = await createClient().auth.signInWithOAuth({ provider: 'google', options: { redirectTo: `${location.origin}/auth/v2/callback` } });
      if (error) throw error;
    } catch { setMessage('Google sign-in could not start. Please retry.'); setBusy(false); }
  }
  async function openPayment(order: { id: string; key: string; orderId: string; amountPaise: number; currency: string; name: string; email: string; contact: string }) {
    const Razorpay = (window as unknown as { Razorpay?: RazorpayCheckoutConstructor }).Razorpay;
    if (!Razorpay) throw new Error('The payment form could not load. Resume this checkout from its history.');
    const checkout = new Razorpay({ key: order.key, amount: order.amountPaise, currency: order.currency, name: 'Ace Club', description: `${offer?.kind === 'renewal' ? 'Portal renewal' : 'Course registration'}${mode === 'test' ? ' · Test Mode' : ''}`, order_id: order.orderId,
      prefill: { name: order.name, email: order.email, contact: order.contact }, theme: { color: '#205848' },
      handler: async result => {
        try {
          const verified = await post({ action: 'verify', id: order.id, orderId: result.razorpay_order_id, paymentId: result.razorpay_payment_id, signature: result.razorpay_signature });
          if (verified.state === 'fulfilled') { location.assign('/courses/v2/checkout#history'); return; }
          setMessage(verified.state === 'review' ? 'Payment was received and needs programme-team review. Please do not pay again.' : 'Payment confirmation is pending. Use Check payment in the checkout history.');
        } catch (error) { setMessage(error instanceof Error ? error.message : 'Confirmation pending.'); }
        finally { setBusy(false); router.refresh(); }
      }, modal: { ondismiss: () => { setBusy(false); setMessage('Checkout closed. Its payment status can be checked in the history below.'); router.refresh(); } },
    });
    checkout.on('payment.failed', () => { setMessage('The payment attempt failed. Access is granted only after a captured payment is verified.'); setBusy(false); router.refresh(); });
    checkout.open();
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!offer) return;
    setBusy(true); setMessage('');
    try {
      requestId.current ??= crypto.randomUUID();
      const order = offer.kind === 'renewal'
        ? await post({ action: 'renew', id: requestId.current, name, whatsapp: phone, acceptTerms: terms })
        : await post({ action: 'prepare', id: requestId.current, products: offer.products, batchIds: live ? [batchId] : [], liveIds: live ? [batchId] : [],
          name, whatsapp: phone, upgrade: false, acceptTerms: terms });
      router.refresh(); await openPayment(order);
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Checkout unavailable.'); setBusy(false); router.refresh(); }
  }
  async function historyAction(id: string, action: 'resume' | 'reconcile') {
    setBusy(true); setMessage('');
    try {
      const result = await post({ id, action });
      if (action === 'resume') { await openPayment(result); return; }
      if (result.state === 'fulfilled') { location.assign('/courses/v2/checkout#history'); return; }
      setMessage(result.state === 'review' ? 'Payment requires programme-team review. Please do not pay again.' : 'No captured payment has been confirmed yet.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Status unavailable.'); }
    setBusy(false); router.refresh();
  }
  return <>
    <Script src="https://checkout.razorpay.com/v1/checkout.js" onReady={() => setScriptReady(true)} onError={() => setMessage('The payment form failed to load. Please retry this page.')} />
    {!email ? <section className={styles.panel}><h2>Continue with Google</h2>
      {signInFailed && <p role="alert">Google sign-in could not be completed. Please select Continue with Google to try again.</p>}
      <p>The verified Google email becomes the learning account. Course outlines and prices remain available before sign-in.</p><button type="button" className={styles.button} disabled={busy} onClick={signIn}>Continue with Google</button></section> : <p className={styles.notice}>Signed in as {email}</p>}
    {!offer ? <section className={styles.panel}><h2>Choose your programme first</h2><p>Pick the Live Course or your recorded subjects on the course page, then come back here to pay.</p><Link className={styles.button} href="/courses/v2">Choose your GMAT programme</Link></section>
      : <form onSubmit={submit} className={form.grid}>
        <section className={styles.panel} aria-labelledby="selection-heading"><h2 id="selection-heading">1. Your selection</h2>
          <p className={form.selection}><strong>{offer.kind === 'renewal' ? 'Portal renewal' : checkoutTitle(offer.products)}</strong><span>{offer.amountPaise == null ? 'Price unavailable' : courseMoney(offer.amountPaise)}</span></p>
          {offer.kind === 'renewal' ? <p>Reopens every subject you’ve bought for {offer.months === 1 ? 'one month' : `${offer.months} months`} from the day you pay.</p>
            : live ? <p>All three subjects (Quant, Verbal and Data Insights) with live classes over 8 weeks, plus access to class recordings.</p>
              : <p>Recordings, readings and worksheets for {subjectNames(offer.products)}. No live classes are included.</p>}
          {offer.kind === 'course' && offer.owned && <p role="alert">You already have one of these subjects. Choose again on the course page.</p>}
          {live && <div className={form.batch}>
            {liveBatches.length === 0 ? <p role="alert">No Live Course batch is open for registration right now.</p> : <>
              <label htmlFor="live-batch">Live batch</label>
              <select id="live-batch" value={batchId} disabled={busy} onChange={e => { reset(); setBatchId(e.target.value); }}>
                {!openBatches.length && <option value="">All batches are full</option>}
                {liveBatches.map(batch => { const left = seats(batch.batchId)?.placesRemaining ?? 0; return <option key={batch.batchId} value={batch.batchId} disabled={!left}>{batch.title} · {left ? `${left} ${left === 1 ? 'seat' : 'seats'} left` : 'Full'}</option>; })}
              </select>
              <small>Your seat is held for 15 minutes while you pay. There’s no waitlist.</small>
            </>}
          </div>}
          <Link href={offer.kind === 'renewal' ? '/account/access' : '/courses/v2'} prefetch={false}>{offer.kind === 'renewal' ? '← My access' : '← Change selection'}</Link>
        </section>
        <section className={styles.panel} aria-labelledby="details-heading"><h2 id="details-heading">2. Your details</h2>
          <label className={form.field}>Full name<input required autoComplete="name" maxLength={120} value={name} disabled={busy} onChange={e => { reset(); setName(e.target.value); }} /></label>
          <label className={form.field}>Phone number<input required type="tel" autoComplete="tel" placeholder="+91…" pattern="\+[1-9][0-9]{7,14}" value={phone} disabled={busy} onChange={e => { reset(); setPhone(e.target.value); }} /><small>Include the country code. Used only if the programme team needs to reach you about this registration.</small></label>
          <p className={form.total}>{offer.kind === 'renewal' ? 'Renewal fee' : 'Total course fee'}: <strong className={styles.price}>{offer.amountPaise == null ? '—' : courseMoney(offer.amountPaise)}</strong></p>
          <label className={form.check}><input type="checkbox" required checked={terms} disabled={busy} onChange={e => setTerms(e.target.checked)} />{offer.kind === 'renewal'
            ? 'The price is correct. Renewal adds one month of portal access from payment.'
            : `The selection and price are correct. Portal access lasts three months from payment, for everything I’ve bought.${live ? ' My live seat is confirmed once payment is verified.' : ''}`}</label>
          <button className={styles.button} disabled={busy || !newCheckoutOpen || !email || !scriptReady || !terms || !payable}>{busy ? 'Checking…' : mode === 'test' ? 'Continue to test payment' : 'Continue to payment'}</button>
        </section>
      </form>}
    <p role="status" aria-live="polite" className={styles.notice}>{message || 'Payment status is verified securely before course access is granted.'}</p>
    {email && <section id="history" className={styles.panel}><h2>Your registrations</h2>
      {!checkouts.length && <p>No registrations yet.</p>}
      <ul className={styles.history}>{checkouts.map(c => <li key={c.id}>
        <h3>{checkoutTitle(c.products, c.renewal)}{c.upgrade ? ' · Upgrade' : ''}</h3><p>{courseMoney(c.amountPaise)} · {c.state === 'fulfilled' ? 'Confirmed' : c.state === 'review' ? 'Programme-team review required' : 'Payment not yet confirmed'}</p>
        <small>Reference: {c.id}</small>
        {c.state === 'fulfilled' ? <><p>Portal access until {c.expiresAt ? `${date(c.expiresAt)} IST` : 'the date shown in My access'}. Sign in with the same Google account to continue learning. {c.liveBatches.length ? 'Your live seat is confirmed; the schedule is in My learning.' : ''}</p><div className={styles.row}><Link href="/account/access">My access</Link><Link href="/schedule/v2">Open learning schedule</Link></div></> : <><p>{c.state === 'review' ? 'A captured payment needs review before access can be granted. Contact the programme team with this reference; do not pay again.' : 'If a payment was attempted, check its status before starting another checkout.'}</p><div className={styles.row}>
          {['prepared', 'ready'].includes(c.state) && Date.parse(c.holdUntil) > renderedAt && <button type="button" className={styles.button} disabled={busy || !scriptReady || !newCheckoutOpen} onClick={() => historyAction(c.id, 'resume')}>Resume checkout</button>}
          {['ready', 'review'].includes(c.state) && <button type="button" className={styles.button} disabled={busy} onClick={() => historyAction(c.id, 'reconcile')}>Check payment</button>}
          {c.state === 'creating' && <p>Order creation needs programme-team recovery. Provide the reference above.</p>}
        </div></>}
      </li>)}</ul>
    </section>}
  </>;
}
