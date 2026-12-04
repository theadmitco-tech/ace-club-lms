'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { setSeatLimitAction } from './actions';
import styles from '../batchPage.module.css';

/** How many students can take a live seat in this batch. */
export default function SeatLimitField({ batchId, limit, taken }: { batchId: string; limit: number; taken: number }) {
  const id = useId(), router = useRouter();
  const [value, setValue] = useState(String(limit));
  const [saved, setSaved] = useState(limit);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const count = Number(value);
  const valid = Number.isInteger(count) && count >= 1 && count <= 500;

  async function save() {
    if (!valid || busy || count === saved) return;
    setBusy(true); setNote(null);
    try {
      const result = await setSeatLimitAction({ batchId, limit: count });
      if (result.status === 'success') { setSaved(count); setNote({ kind: 'ok', text: `Saved. This batch now has ${count} live seats.` }); router.refresh(); }
      else setNote({ kind: 'error', text: result.message });
    } catch { setNote({ kind: 'error', text: 'The seat limit could not be saved. Try again.' }); }
    finally { setBusy(false); }
  }

  return <section className={styles.seatLimit} aria-labelledby={`${id}-title`}>
    <h2 id={`${id}-title`}>Live seats</h2>
    <div>
      <label htmlFor={id}>Seats in this batch</label>
      <input id={id} type="number" inputMode="numeric" min={Math.max(1, taken)} max={500} step={1} value={value} disabled={busy}
        aria-describedby={`${id}-help`} onChange={event => { setValue(event.target.value); setNote(null); }}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void save(); } }} />
      <button type="button" disabled={busy || !valid || count === saved} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button>
    </div>
    <small id={`${id}-help`}>{taken} taken. Checkout and the seat buttons stop at this number; it can’t go below the seats already taken.</small>
    {note && <p role={note.kind === 'error' ? 'alert' : 'status'} data-kind={note.kind}>{note.text}</p>}
  </section>;
}
