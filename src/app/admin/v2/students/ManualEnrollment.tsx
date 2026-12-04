'use client';
import { useState } from 'react';

type Batch = { id: string; title: string; productCode: string; live: boolean };
export function ManualEnrollment({ batches, studentId }: { batches: Batch[]; studentId?: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [product, setProduct] = useState('full_batch');
  const [requestId, setRequestId] = useState<string | null>(null);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const token = requestId ?? crypto.randomUUID(); setRequestId(token);
    setBusy(true); setMessage('');
    try {
      const response = await fetch('/api/admin/v2/manual-enrollment', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        requestId: token, studentId, name: form.get('name'), email: form.get('email'), product,
        batchId: form.get('batchId') || null, live: form.get('live') === 'on', reason: form.get('reason'),
      }) });
      const result = await response.json();
      if (!response.ok) { setMessage(result.error || 'Enrollment could not be confirmed.'); return; }
      window.location.assign(`/admin/v2/students/${result.studentId}`);
    } catch { setMessage('Confirmation was interrupted. Retry with the same details to check the saved request.'); }
    finally { setBusy(false); }
  }
  return <details className="admin-card"><summary>{studentId ? 'Grant manual course access' : 'Add student and enroll'}</summary>
    <form onSubmit={submit} onChange={() => { if (!busy) setRequestId(null); }} style={{ display: 'grid', gap: 12, padding: 16, maxWidth: 600 }}>
      {!studentId && <><label>Student name<input className="form-input" name="name" required maxLength={120} /></label><label>Email<input className="form-input" name="email" type="email" required maxLength={254} /></label></>}
      <label>Course access<select className="form-input" value={product} onChange={event => setProduct(event.target.value)}>
        <option value="full_batch">Full Course · Quant + Verbal + DI</option><option value="quant_crash">Quant</option><option value="verbal_crash">Verbal</option><option value="di_crash">DI</option>
      </select></label>
      <label>Live batch (optional)<select className="form-input" name="batchId"><option value="">Recordings library only</option>
        {batches.filter(batch => batch.live && (product === 'full_batch' || `${batch.productCode}_crash` === product)).map(batch => <option value={batch.id} key={batch.id}>{batch.title}</option>)}
      </select></label>
      <label><input type="checkbox" name="live" /> Include a live seat in the selected batch</label>
      <label>Reason / offline payment reference<textarea className="form-input" name="reason" required maxLength={500} /></label>
      <p>Access starts on confirmation and ends six months later. The student uses Google sign-in with the same email. A second active live batch is blocked; transfer requires ending the previous enrollment and live seat first.</p>
      <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Confirm six-month access and enrollment'}</button>
      {message && <p role="alert">{message}</p>}
    </form>
  </details>;
}
