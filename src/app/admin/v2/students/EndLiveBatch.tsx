'use client';
import { useState } from 'react';
import { endLiveBatchAction } from './actions';
export function EndLiveBatch({ studentId, batchId, title, enrollmentRevision, liveRevision }: { studentId: string; batchId: string; title: string; enrollmentRevision: number; liveRevision: number }) {
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  return <><button disabled={busy} onClick={async () => {
    if (!window.confirm(`End enrollment and the live seat in “${title}”? Course access and history are retained. The student can then join a different live batch.`)) return;
    setBusy(true);
    try {
      const result = await endLiveBatchAction({ studentId, batchId, enrollmentRevision, liveRevision });
      if (result) window.location.reload(); else setMessage('The batch could not be ended. Reload before retrying.');
    } catch { setMessage('Confirmation was interrupted. Reload to check the current batch.'); }
    finally { setBusy(false); }
  }}>{busy ? 'Ending…' : 'End this live batch'}</button>{message && <span role="alert">{message}</span>}</>;
}
