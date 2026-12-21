'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { parseV2BulkStudents, type V2BulkStudent } from '@/lib/v2BulkEnrollment';
import styles from './enrollment.module.css';

type BulkRow = V2BulkStudent & { state: 'waiting' | 'saving' | 'done' | 'failed'; note?: string };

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
  const [many, setMany] = useState(false);
  const [rows, setRows] = useState<BulkRow[]>([]);
  const [skipped, setSkipped] = useState(0);
  // One request id per student and choice, so retrying after an interruption replays instead of granting twice.
  const bulkRequests = useRef(new Map<string, string>());
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId(), helpId = useId();
  const available = batches.filter(batch => batch.live && (product === 'full_batch' || `${batch.productCode}_crash` === product));
  // A batch that no longer fits the chosen course is treated as unselected.
  const selectedBatch = available.some(batch => batch.id === batchId) ? batchId : '';
  const title = studentId ? 'Grant course access' : many ? 'Add several students' : 'Add a student';
  const finished = rows.length > 0 && rows.every(row => row.state === 'done');

  useEffect(() => { if (open && !dialog.current?.open) dialog.current?.showModal(); if (!open && dialog.current?.open) dialog.current.close(); }, [open]);

  function close() {
    if (busy) return;
    setOpen(false); setMessage('');
    if (rows.some(row => row.state === 'done')) window.location.reload();
    setRows([]); setSkipped(0);
  }

  async function submitMany(form: FormData) {
    const parsed = parseV2BulkStudents(String(form.get('list') ?? ''));
    if (!parsed.students.length) { setMessage('Paste at least one line with a name and an email.'); return; }
    const live = !!selectedBatch && form.get('live') === 'on', reason = String(form.get('reason') ?? '');
    const previous = new Map(rows.map(row => [row.email, row]));
    const list: BulkRow[] = parsed.students.map(student => previous.get(student.email)?.state === 'done' ? previous.get(student.email)! : { ...student, state: 'waiting' });
    setRows(list); setSkipped(parsed.skipped); setBusy(true); setMessage('');
    for (const [index, row] of list.entries()) {
      if (row.state === 'done') continue;
      const key = [row.email, product, selectedBatch, live, reason.trim()].join('|');
      const token = bulkRequests.current.get(key) ?? crypto.randomUUID(); bulkRequests.current.set(key, token);
      const update = (next: Partial<BulkRow>) => { list[index] = { ...list[index], ...next }; setRows([...list]); };
      update({ state: 'saving', note: undefined });
      try {
        const response = await fetch('/api/admin/v2/manual-enrollment', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
          requestId: token, name: row.name, email: row.email, product, batchId: selectedBatch || null, live, reason,
        }) });
        const result = await response.json().catch(() => ({}));
        update(response.ok ? { state: 'done' } : { state: 'failed', note: result.error || 'Enrollment could not be confirmed.' });
      } catch { update({ state: 'failed', note: 'Connection interrupted. Enroll again to retry this student.' }); }
    }
    setBusy(false);
    const failed = list.filter(row => row.state === 'failed').length;
    setMessage(failed ? `${failed} of ${list.length} could not be enrolled. Fix them and press Enroll again; students already enrolled are skipped.` : '');
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (many) { if (!busy) await submitMany(form); return; }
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
      {open && <form className={styles.form} onSubmit={submit} onChange={() => { if (!busy) setRequestId(null); }} aria-busy={busy || undefined}>
        <header className={styles.head}>
          <div><h2 id={titleId}>{title}</h2><p id={helpId}>Six months of access, starting now. The student signs in with Google using this email.</p></div>
          <button type="button" className={styles.close} onClick={close} aria-label="Close">
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </header>

        <div className={styles.body}>
          {!studentId && <div className={styles.modes} role="group" aria-label="How many students">
            <button type="button" aria-pressed={!many} onClick={() => { if (!busy) { setMany(false); setMessage(''); } }}>One student</button>
            <button type="button" aria-pressed={many} onClick={() => { if (!busy) { setMany(true); setMessage(''); } }}>Several students</button>
          </div>}

          {!studentId && many && <label className={styles.field}><span>Students <em>One per line: name, email</em></span>
            <textarea name="list" required rows={7} autoComplete="off" spellCheck={false} placeholder={'Asha Rao, asha@example.com\nRavi Kumar, ravi@example.com'} disabled={busy} />
            <small className={styles.hint}>Paste straight from a spreadsheet. Header rows, blank rows and rows without an email are skipped.</small>
          </label>}

          {!studentId && !many && <div className={styles.pair}>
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
              <input type="checkbox" name="live" defaultChecked />
              <span><strong>Give a live seat</strong><small>Lets the student join this batch’s live classes.</small></span>
            </label>}
          </div>

          <label className={styles.field}><span>Note or payment reference</span>
            <input name="reason" required maxLength={500} autoComplete="off" placeholder="e.g. Paid by bank transfer, ref 4821" />
          </label>

          {many && rows.length > 0 && <div className={styles.results}>
            <p role="status">{busy ? `Enrolling ${rows.filter(row => row.state === 'done').length + 1} of ${rows.length}…` : `${rows.filter(row => row.state === 'done').length} of ${rows.length} enrolled${skipped ? ` · ${skipped} line${skipped === 1 ? '' : 's'} without an email skipped` : ''}.`}</p>
            <ol>{rows.map(row => <li key={row.email} data-state={row.state}>
              <span aria-hidden="true">{row.state === 'done' ? '✓' : row.state === 'failed' ? '✕' : row.state === 'saving' ? '…' : '·'}</span>
              <span><strong>{row.name}</strong> {row.email}{row.note && <small>{row.note}</small>}</span>
            </li>)}</ol>
          </div>}

          {message && <p className={styles.error} role="alert">{message}</p>}
        </div>

        <footer className={styles.foot}>
          <p>One active live batch per student. To move them, end the current one first.</p>
          <div>
            <button type="button" className={styles.secondary} onClick={close} disabled={busy}>Cancel</button>
            {many && finished
              ? <button type="button" className={styles.primary} onClick={close}>Done</button>
              : <button className={styles.primary} disabled={busy}>{busy ? 'Saving…' : studentId ? 'Grant access' : many ? 'Enroll students' : 'Enroll student'}</button>}
          </div>
        </footer>
      </form>}
    </dialog>
  </>;
}
