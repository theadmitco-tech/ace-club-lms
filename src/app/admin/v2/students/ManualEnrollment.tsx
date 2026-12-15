'use client';
import { useEffect, useId, useRef, useState } from 'react';
import styles from './enrollment.module.css';

type Batch = { id: string; title: string; productCode: string; live: boolean };
const PRODUCTS = [
  { value: 'full_batch', label: 'Full Course', detail: 'Quant + Verbal + DI' },
  { value: 'quant_crash', label: 'Quant', detail: 'Single subject' },
  { value: 'verbal_crash', label: 'Verbal', detail: 'Single subject' },
  { value: 'di_crash', label: 'DI', detail: 'Single subject' },
] as const;

/* Opens a focused dialog for manual enrollment, so the Students pages stay uncluttered until an admin needs it. */
export function ManualEnrollment({ batches, studentId }: { batches: Batch[]; studentId?: string }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [product, setProduct] = useState('full_batch');
  const [batchId, setBatchId] = useState('');
  const [requestId, setRequestId] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId(), helpId = useId();
  const available = batches.filter(batch => batch.live && (product === 'full_batch' || `${batch.productCode}_crash` === product));
  // A batch that no longer fits the chosen course is treated as unselected.
  const selectedBatch = available.some(batch => batch.id === batchId) ? batchId : '';
  const title = studentId ? 'Grant course access' : 'Add a student';

  useEffect(() => { if (open && !dialog.current?.open) dialog.current?.showModal(); if (!open && dialog.current?.open) dialog.current.close(); }, [open]);

  function close() { if (busy) return; setOpen(false); setMessage(''); }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const token = requestId ?? crypto.randomUUID(); setRequestId(token);
    setBusy(true); setMessage('');
    try {
      const response = await fetch('/api/admin/v2/manual-enrollment', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        requestId: token, studentId, name: form.get('name'), email: form.get('email'), product,
        batchId: selectedBatch || null, live: !!selectedBatch && form.get('live') === 'on', reason: form.get('reason'),
      }) });
      const result = await response.json();
      if (!response.ok) { setMessage(result.error || 'Enrollment could not be confirmed.'); return; }
      window.location.assign(`/admin/v2/students/${result.studentId}`);
    } catch { setMessage('Confirmation was interrupted. Try again with the same details to check the saved request.'); }
    finally { setBusy(false); }
  }

  return <>
    <button type="button" className={styles.trigger} onClick={() => setOpen(true)}>
      <span aria-hidden="true">+</span>{studentId ? 'Grant course access' : 'Add student'}
    </button>
    <dialog ref={dialog} className={styles.dialog} aria-labelledby={titleId} aria-describedby={helpId}
      onCancel={event => { event.preventDefault(); close(); }} onClick={event => { if (event.target === event.currentTarget) close(); }}>
      {open && <form className={styles.form} onSubmit={submit} onChange={() => { if (!busy) setRequestId(null); }}>
        <header className={styles.head}>
          <div><h2 id={titleId}>{title}</h2><p id={helpId}>Six months of access, starting now. The student signs in with Google using this email.</p></div>
          <button type="button" className={styles.close} onClick={close} aria-label="Close">
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </header>

        <div className={styles.body}>
          {!studentId && <div className={styles.pair}>
            <label className={styles.field}><span>Full name</span><input name="name" required maxLength={120} autoComplete="off" placeholder="Student’s name" autoFocus /></label>
            <label className={styles.field}><span>Email</span><input name="email" type="email" required maxLength={254} autoComplete="off" placeholder="name@example.com" /></label>
          </div>}

          <fieldset className={styles.group}>
            <legend>Course</legend>
            <div className={styles.products}>
              {PRODUCTS.map(option => <label key={option.value} className={styles.product} data-selected={product === option.value || undefined}>
                <input type="radio" name="product" value={option.value} checked={product === option.value} onChange={() => setProduct(option.value)} />
                <strong>{option.label}</strong><small>{option.detail}</small>
              </label>)}
            </div>
          </fieldset>

          <div className={styles.group}>
            <label className={styles.field}><span>Live batch <em>Optional</em></span>
              <select value={selectedBatch} onChange={event => setBatchId(event.target.value)}>
                <option value="">None · recordings only</option>
                {available.map(batch => <option value={batch.id} key={batch.id}>{batch.title}</option>)}
              </select>
            </label>
            {selectedBatch && <label className={styles.toggle}>
              <input type="checkbox" name="live" />
              <span><strong>Give a live seat</strong><small>Lets the student join this batch’s live classes.</small></span>
            </label>}
          </div>

          <label className={styles.field}><span>Note or payment reference</span>
            <input name="reason" required maxLength={500} autoComplete="off" placeholder="e.g. Paid by bank transfer, ref 4821" />
          </label>

          {message && <p className={styles.error} role="alert">{message}</p>}
        </div>

        <footer className={styles.foot}>
          <p>One active live batch per student. To move them, end the current one first.</p>
          <div>
            <button type="button" className={styles.secondary} onClick={close} disabled={busy}>Cancel</button>
            <button className={styles.primary} disabled={busy}>{busy ? 'Saving…' : studentId ? 'Grant access' : 'Enroll student'}</button>
          </div>
        </footer>
      </form>}
    </dialog>
  </>;
}
