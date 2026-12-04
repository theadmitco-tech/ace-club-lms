'use client';

import { useEffect, useId, useState } from 'react';
import styles from './content.module.css';

async function call(action: string, input: Record<string, unknown>) {
  const response = await fetch('/api/admin/v2/content', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, input }) });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || 'The question count could not be saved.');
  return value;
}

/** How many questions a worksheet has; this sets the rows students log against in the practice log. */
export function WorksheetQuestionCount({ url, title, disabled = false }: { url: string; title: string; disabled?: boolean }) {
  const id = useId();
  const [saved, setSaved] = useState<{ url: string; count: number | null } | null>(null);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const current = saved?.url === url ? saved.count : undefined;

  useEffect(() => {
    let ignore = false;
    call('questionCounts', { urls: [url] })
      .then(result => { if (!ignore) { const count = typeof result?.[url] === 'number' ? result[url] : null; setSaved({ url, count }); setValue(count ? String(count) : ''); setNote(null); } })
      .catch(() => { if (!ignore) setNote({ kind: 'error', text: 'The current question count could not be loaded.' }); });
    return () => { ignore = true; };
  }, [url]);

  const count = Number(value);
  const valid = Number.isInteger(count) && count >= 1 && count <= 300;
  async function save() {
    if (!valid || busy) return;
    setBusy(true); setNote(null);
    try {
      await call('setQuestionCount', { url, title, count });
      setSaved({ url, count });
      setNote({ kind: 'ok', text: `Saved. Students log ${count} questions for this worksheet.` });
    } catch (error) { setNote({ kind: 'error', text: error instanceof Error ? error.message : 'The question count could not be saved.' }); }
    finally { setBusy(false); }
  }

  return <div className={styles.questionCount}>
    <label htmlFor={id}>Number of questions</label>
    <div>
      <input id={id} type="number" inputMode="numeric" min={1} max={300} step={1} value={value} disabled={disabled || busy || current === undefined}
        aria-describedby={`${id}-help`} onChange={event => { setValue(event.target.value); setNote(null); }}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void save(); } }} />
      <button type="button" disabled={disabled || busy || !valid || count === current} onClick={() => void save()}>{busy ? 'Saving…' : 'Save count'}</button>
    </div>
    <small id={`${id}-help`}>{current === undefined ? 'Loading…' : current === null ? 'Not set yet. Students see no practice log for this worksheet until it is.' : 'Applies wherever this worksheet file is used. Saved right away, separately from the draft.'}</small>
    {note && <p role={note.kind === 'error' ? 'alert' : 'status'} data-kind={note.kind}>{note.text}</p>}
  </div>;
}
