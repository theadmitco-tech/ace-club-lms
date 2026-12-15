'use client';

import { useEffect, useRef, useState } from 'react';
import { useAdminDraftGuard } from '@/components/AdminDraftNavigation';
import { parseV2HelpContent, V2_HELP_EMAIL, V2_HELP_LIMITS, V2_HELP_PHONE, type V2HelpContent, type V2HelpRecord } from '@/lib/v2Help';
import { saveHelpContentAction } from './actions';
import styles from './help.module.css';

/** Each question keeps a local id so editing and reordering follow the right row. */
type Row = { id: number; question: string; answer: string };
let nextId = 1;
const toRows = (content: V2HelpContent): Row[] => content.questions.map(q => ({ id: nextId++, ...q }));
const tidy = (text: string) => text.replace(/[ \t]+\n/g, '\n').trim();

export default function HelpEditor({ initial }: { initial: V2HelpRecord }) {
  const [saved, setSaved] = useState(initial);
  const [rows, setRows] = useState(() => toRows(initial.content));
  const [email, setEmail] = useState(initial.content.email);
  const [phone, setPhone] = useState(initial.content.phone);
  const [open, setOpen] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  // Fields are only marked once a save has been tried, so a new question does not start out red.
  const [attempted, setAttempted] = useState(false);
  const focusField = useRef<string | null>(null);

  // A question left completely blank is skipped rather than blocking the save.
  const filled = rows.filter(row => row.question.trim() || row.answer.trim());
  const content: V2HelpContent = { questions: filled.map(row => ({ question: row.question.replace(/\s+/g, ' ').trim(), answer: tidy(row.answer) })), email: email.trim(), phone: phone.trim().replace(/\s+/g, ' ') };
  const dirty = JSON.stringify(content) !== JSON.stringify(saved.content);
  const emailError = content.email && !V2_HELP_EMAIL.test(content.email) ? 'Enter a full email address, such as team@example.com.' : '';
  const phoneError = content.phone && !V2_HELP_PHONE.test(content.phone) ? 'Use digits, spaces, brackets or dashes, with an optional + at the start.' : '';
  const rowError = (row: Row) => !attempted || (!row.question.trim() && !row.answer.trim()) ? '' : !row.question.trim() ? 'Add the question.' : !row.answer.trim() ? 'Add an answer.' : '';
  const valid = !!parseV2HelpContent(content);
  useAdminDraftGuard(dirty);

  useEffect(() => {
    if (focusField.current === null) return;
    const field = document.getElementById(focusField.current);
    field?.focus({ preventScroll: true }); field?.scrollIntoView({ block: 'center' });
    focusField.current = null;
  });

  const update = (id: number, patch: Partial<Row>) => { setRows(list => list.map(row => row.id === id ? { ...row, ...patch } : row)); setError(''); };
  function add() {
    const id = nextId++;
    setRows(list => [...list, { id, question: '', answer: '' }]);
    setOpen(id); focusField.current = `help-question-${id}`; setMessage('New question added at the end.');
  }
  function remove(row: Row, index: number) {
    setRows(list => list.filter(item => item.id !== row.id));
    if (open === row.id) setOpen(null);
    setMessage(`Question ${index + 1} deleted. Discard brings it back until you save.`);
  }
  function move(index: number, by: -1 | 1) {
    setRows(list => { const next = [...list]; [next[index], next[index + by]] = [next[index + by], next[index]]; return next; });
    setMessage(`Question moved to position ${index + by + 1}.`);
  }
  function discard() {
    setRows(toRows(saved.content)); setEmail(saved.content.email); setPhone(saved.content.phone); setOpen(null); setError(''); setAttempted(false);
    setMessage('Changes discarded.');
  }
  async function save() {
    if (saving) return;
    if (!valid) {
      setAttempted(true);
      const bad = rows.find(row => (row.question.trim() || row.answer.trim()) && (!row.question.trim() || !row.answer.trim()));
      if (bad) { setOpen(bad.id); focusField.current = `help-${bad.question.trim() ? 'answer' : 'question'}-${bad.id}`; }
      setError(bad ? 'Some fields need attention: finish the highlighted question.' : 'Some fields need attention: check the contact details.');
      return;
    }
    setSaving(true); setError(''); setMessage('');
    const result = await saveHelpContentAction(content, saved.revision).catch(() => ({ status: 'error' as const, message: 'The Help page could not be saved. Check your connection and try again.' }));
    setSaving(false);
    if (result.status !== 'saved') { setError(result.message); return; }
    setSaved(result.record); setRows(toRows(result.record.content)); setEmail(result.record.content.email); setPhone(result.record.content.phone); setOpen(null); setAttempted(false);
    setMessage('Saved. Students now see these answers and contact details.');
  }

  const savedAt = saved.updatedAt ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(saved.updatedAt)) : '';

  const status = saving ? 'Saving…' : saved.revision ? `Saved${savedAt ? ` · ${savedAt}` : ''}` : 'Built-in content · students see these until your first save';
  const icon = (path: string) => <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={path} /></svg>;

  return <div className={styles.workspace}>
    <header className={styles.header}>
      <h1 className="admin-page-title">Help</h1>
      <p className={styles.subtitle}>What students see on their Help page: common questions and how to reach the team.</p>
      <p className={styles.status} data-saved={!!saved.revision || undefined}>{status}</p>
    </header>
    <p className={styles.srOnly} role="status" aria-live="polite">{message}</p>

    <section className={styles.card} aria-labelledby="help-contact-heading">
      <div className={styles.cardHead}>
        <div><h2 id="help-contact-heading">Contact details</h2><p>Leave a field empty to hide it.</p></div>
      </div>
      <div className={styles.contactFields}>
        <label className={styles.field}><span>Email</span>
          <input type="email" value={email} onChange={event => { setEmail(event.target.value); setError(''); }} maxLength={V2_HELP_LIMITS.email} placeholder="team@example.com" autoComplete="off"
            aria-invalid={!!emailError || undefined} aria-describedby={emailError ? 'help-email-error' : undefined} />
          {emailError && <small id="help-email-error" className={styles.fieldError}>{emailError}</small>}
        </label>
        <label className={styles.field}><span>Phone</span>
          <input type="tel" value={phone} onChange={event => { setPhone(event.target.value); setError(''); }} maxLength={30} placeholder="+91 98765 43210" autoComplete="off"
            aria-invalid={!!phoneError || undefined} aria-describedby={phoneError ? 'help-phone-error' : undefined} />
          {phoneError && <small id="help-phone-error" className={styles.fieldError}>{phoneError}</small>}
        </label>
      </div>
    </section>

    <section className={styles.card} aria-labelledby="help-questions-heading">
      <div className={styles.cardHead}>
        <div><h2 id="help-questions-heading">Common questions <span>{rows.length}</span></h2><p>Shown in this order. Plain text; a blank line starts a new paragraph.</p></div>
        <button type="button" className={styles.add} onClick={add} disabled={rows.length >= V2_HELP_LIMITS.questions}><span aria-hidden="true">+ </span>Add question</button>
      </div>
      {rows.length ? <ol className={styles.questions}>
        {rows.map((row, index) => {
          const editing = open === row.id, problem = rowError(row);
          return <li key={row.id} className={styles.question} data-open={editing || undefined} data-invalid={(!!problem && !editing) || undefined}>
            <div className={styles.questionHead}>
              <button type="button" className={styles.questionToggle} aria-expanded={editing} aria-controls={`help-row-${row.id}`} onClick={() => setOpen(editing ? null : row.id)}>
                <strong>{row.question.trim() || 'New question'}</strong>
                {!editing && <small>{problem || row.answer.trim().split('\n')[0]}</small>}
              </button>
              <div className={styles.rowActions}>
                <button type="button" onClick={() => move(index, -1)} disabled={index === 0} aria-label={`Move question ${index + 1} up`} title="Move up">{icon('M12 19V5m-6 6 6-6 6 6')}</button>
                <button type="button" onClick={() => move(index, 1)} disabled={index === rows.length - 1} aria-label={`Move question ${index + 1} down`} title="Move down">{icon('M12 5v14m6-6-6 6-6-6')}</button>
                <button type="button" className={styles.delete} onClick={() => remove(row, index)} aria-label={`Delete question ${index + 1}`} title="Delete">{icon('M4 7h16M10 11v6m4-6v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3')}</button>
              </div>
            </div>
            {editing && <div id={`help-row-${row.id}`} className={styles.questionBody}>
              <label className={styles.field}><span>Question</span>
                <input id={`help-question-${row.id}`} value={row.question} maxLength={V2_HELP_LIMITS.question} onChange={event => update(row.id, { question: event.target.value })}
                  aria-invalid={(attempted && !row.question.trim() && !!row.answer.trim()) || undefined} placeholder="What do students ask?" />
              </label>
              <label className={styles.field}><span>Answer <em>{row.answer.length}/{V2_HELP_LIMITS.answer}</em></span>
                <textarea id={`help-answer-${row.id}`} value={row.answer} maxLength={V2_HELP_LIMITS.answer} rows={Math.min(10, Math.max(4, Math.ceil(row.answer.length / 90) + row.answer.split('\n').length))}
                  onChange={event => update(row.id, { answer: event.target.value })} aria-invalid={(attempted && !row.answer.trim() && !!row.question.trim()) || undefined} placeholder="The answer students will read" />
              </label>
              <div className={styles.bodyActions}><button type="button" className={styles.secondary} onClick={() => setOpen(null)}>Done</button></div>
            </div>}
          </li>;
        })}
      </ol> : <p className={styles.empty}>No questions yet. Students see only the contact details until you add one.</p>}
    </section>

    {/* The save bar appears only while there is something to save, so the page stays calm otherwise. */}
    {(dirty || saving || error) && <div className={styles.saveBar} role="region" aria-label="Unsaved changes" data-error={error ? true : undefined}>
      {error ? <span className={styles.barError} role="alert">{error}</span> : <span>{saving ? 'Saving…' : 'Unsaved changes'}</span>}
      <button type="button" className={styles.ghost} onClick={discard} disabled={saving}>Discard</button>
      <button type="button" className={styles.primary} onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
    </div>}
  </div>;
}
