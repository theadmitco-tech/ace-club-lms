'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  DndContext, DragOverlay, MouseSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors,
  type DragEndEvent, type DragStartEvent,
} from '@dnd-kit/core';
import { useAdminDraftGuard } from '@/components/AdminDraftNavigation';
import {
  parseV2StudyPlan, V2_STUDY_PLAN_MAX_WEEKS, V2_STUDY_PLAN_SECTIONS,
  v2StudyPlanLabel, v2StudyPlanSessionParts,
  type V2LibrarySession, type V2StudyPlan, type V2StudyPlanClass, type V2StudyPlanRecord, type V2StudyPlanSection, type V2StudyPlanWeek,
} from '@/lib/v2StudyPlan';
import { saveStudyPlanAction } from './actions';
import styles from './studyPlan.module.css';

type Item = V2StudyPlanClass;
/** A placed class: its week and its position in that week. */
type Pos = { week: number; index: number };
type TraySession = V2LibrarySession & { number: number | null; topic: string };

const itemId = (pos: Pos) => `item:${pos.week}:${pos.index}`;
const onId = (pos: Pos) => `on:${pos.week}:${pos.index}`;
const endId = (week: number) => `end:${week}`;
const parsePos = (id: string, prefix: 'item' | 'on'): Pos | null => {
  const match = new RegExp(`^${prefix}:(\\d+):(\\d+)$`).exec(id);
  return match ? { week: Number(match[1]), index: Number(match[2]) } : null;
};
const parseEnd = (id: string) => { const match = /^end:(\d+)$/.exec(id); return match ? Number(match[1]) : null; };
const samePos = (a: Pos | null, b: Pos | null) => !!a && !!b && a.week === b.week && a.index === b.index;
const posName = (pos: Pos) => `Week ${pos.week} · class ${pos.index + 1}`;
const subjectOf = (item: Item) => item.kind === 'session' ? item.section : item.kind;
const itemLabel = (item: Item) => item.kind === 'session' ? v2StudyPlanLabel(item) : item.kind === 'mock' ? 'Mock' : 'Programme';

const itemAt = (plan: V2StudyPlan, pos: Pos): Item | null => plan.weeks[pos.week]?.items[pos.index] ?? null;
const editWeek = (plan: V2StudyPlan, week: number, edit: (items: Item[]) => Item[]): V2StudyPlan =>
  ({ ...plan, weeks: plan.weeks.map((w, i): V2StudyPlanWeek => i === week ? { items: edit([...w.items]) } : w) });
function findSession(plan: V2StudyPlan, section: V2StudyPlanSection, number: number): Pos | null {
  for (const [week, w] of plan.weeks.entries()) {
    const index = w.items.findIndex(item => item.kind === 'session' && item.section === section && item.number === number);
    if (index >= 0) return { week, index };
  }
  return null;
}

export default function StudyPlanBoard({ initial, sessions, sessionsUnavailable }: { initial: V2StudyPlanRecord; sessions: V2LibrarySession[]; sessionsUnavailable: boolean }) {
  const [saved, setSaved] = useState(initial);
  const [plan, setPlan] = useState(initial.plan);
  const [subject, setSubject] = useState<V2StudyPlanSection>('quant');
  const [picked, setPicked] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 160, tolerance: 6 } }));

  const tray = useMemo<TraySession[]>(() => sessions.map(session => {
    const parts = v2StudyPlanSessionParts(session.section, session.title);
    return { ...session, number: parts?.number ?? null, topic: parts?.topic ?? session.title };
  }), [sessions]);
  const topicOf = (item: Item) => item.kind === 'session' ? tray.find(s => s.section === item.section && s.number === item.number)?.topic ?? null : null;
  // Session titles follow Course content; the saved copy is what students see if a session is missing.
  const current = useMemo(() => ({ ...plan, weeks: plan.weeks.map((week): V2StudyPlanWeek => ({ items: week.items.map(item => {
    if (item.kind !== 'session') return item;
    const topic = tray.find(s => s.section === item.section && s.number === item.number)?.topic;
    return topic && topic.length <= 160 ? { ...item, title: topic } : item;
  }) })) }), [plan, tray]);
  const dirty = JSON.stringify(plan) !== JSON.stringify(saved.plan);
  const valid = !!parseV2StudyPlan(current);
  useAdminDraftGuard(dirty);

  useEffect(() => {
    if (!picked) return;
    const cancel = (event: KeyboardEvent) => { if (event.key === 'Escape') { setPicked(null); setMessage('Move cancelled.'); } };
    window.addEventListener('keydown', cancel);
    return () => window.removeEventListener('keydown', cancel);
  }, [picked]);

  const change = (next: V2StudyPlan, note: string) => { setPlan(next); setMessage(note); setError(''); };

  /** The class a drag or pick carries: a tray session, a new mock or event, or a class already placed. */
  function itemFrom(source: string): Item | null {
    const pos = parsePos(source, 'item');
    if (pos) return itemAt(plan, pos);
    if (source === 'new:mock') return { kind: 'mock', title: 'Mock' };
    if (source === 'new:event') return { kind: 'event', title: 'Programme event' };
    const match = /^tray:(quant|verbal|di):(\d+)$/.exec(source);
    const session = match && tray.find(s => s.section === match[1] && s.number === Number(match[2]));
    return session && session.number ? { kind: 'session', section: session.section, number: session.number, title: session.topic.slice(0, 160) } : null;
  }
  const nameOf = (item: Item) => `${itemLabel(item)}${item.kind === 'session' ? '' : ` “${item.title}”`}`;

  /** Places a class on another class (the two swap, or a new class goes in before it) or at the end of a week. */
  function place(source: string, target: Pos | number) {
    const incoming = itemFrom(source);
    if (!incoming) return;
    const from = parsePos(source, 'item') ?? (incoming.kind === 'session' && source.startsWith('tray:') ? findSession(plan, incoming.section, incoming.number) : null);
    let next = plan, landed: Pos, note: string;
    if (typeof target === 'number') {
      if (from) next = editWeek(next, from.week, items => items.filter((_, i) => i !== from.index));
      landed = { week: target, index: next.weeks[target].items.length };
      next = editWeek(next, target, items => [...items, incoming]);
      note = `${nameOf(incoming)} placed in ${posName(landed)}.`;
    } else {
      if (samePos(from, target)) return;
      const displaced = itemAt(plan, target);
      if (from && displaced) { // the two classes swap places
        next = editWeek(next, from.week, items => { items[from.index] = displaced; return items; });
        next = editWeek(next, target.week, items => { items[target.index] = incoming; return items; });
        landed = target; note = `${nameOf(incoming)} swapped with ${itemLabel(displaced)}.`;
      } else {
        if (from) next = editWeek(next, from.week, items => items.filter((_, i) => i !== from.index));
        const index = from && from.week === target.week && from.index < target.index ? target.index - 1 : target.index;
        next = editWeek(next, target.week, items => { items.splice(index, 0, incoming); return items; });
        landed = { week: target.week, index }; note = `${nameOf(incoming)} placed in ${posName(landed)}.`;
      }
    }
    change(next, note);
    if (source.startsWith('new:')) setEditing(itemId(landed));
    setPicked(null);
  }

  function remove(pos: Pos) {
    const item = itemAt(plan, pos);
    if (!item) return;
    change(editWeek(plan, pos.week, items => items.filter((_, i) => i !== pos.index)), `${itemLabel(item)} taken off Week ${pos.week}.`);
    setPicked(null); setEditing(null);
  }

  function rename(pos: Pos, title: string) {
    const item = itemAt(plan, pos);
    setEditing(null);
    const clean = title.replace(/\s+/g, ' ').trim().slice(0, 160);
    if (!item || item.kind === 'session' || !clean || clean === item.title) return;
    change(editWeek(plan, pos.week, items => { items[pos.index] = { ...item, title: clean }; return items; }), `Renamed to “${clean}”.`);
  }

  function addWeek() {
    if (plan.weeks.length >= V2_STUDY_PLAN_MAX_WEEKS) return;
    change({ ...plan, weeks: [...plan.weeks, { items: [] }] }, `Week ${plan.weeks.length} added.`);
  }

  function removeWeek(index: number) {
    const count = plan.weeks[index].items.length;
    if (count && !window.confirm(`Remove week ${index} and its ${count === 1 ? 'class' : `${count} classes`}? Later weeks move up one week.`)) return;
    setPicked(null); setEditing(null);
    change({ ...plan, weeks: plan.weeks.filter((_, i) => i !== index) }, `Week ${index} removed; later weeks moved up.`);
  }

  function discard() {
    setPlan(saved.plan); setPicked(null); setEditing(null); setError('');
    setMessage('Changes discarded.');
  }

  async function save() {
    if (!valid || saving) return;
    setSaving(true); setError(''); setMessage('');
    const result = await saveStudyPlanAction(current, saved.revision).catch(() => ({ status: 'error' as const, message: 'The Study Plan could not be saved. Check your connection and try again.' }));
    setSaving(false);
    if (result.status !== 'saved') { setError(result.message); return; }
    setSaved(result.record); setPlan(result.record.plan);
    setMessage('Saved. Students now see this plan.');
  }

  function onDragStart(event: DragStartEvent) { setDragging(String(event.active.id)); setPicked(null); }
  function onDragEnd(event: DragEndEvent) {
    setDragging(null);
    const source = String(event.active.id), over = event.over ? String(event.over.id) : null;
    if (!over) return;
    if (over === 'tray') { const pos = parsePos(source, 'item'); if (pos) remove(pos); return; }
    const target = parsePos(over, 'on') ?? parseEnd(over);
    if (target !== null) place(source, target);
  }

  const visible = tray.filter(session => session.section === subject);
  const placedCount = (section: V2StudyPlanSection) => tray.filter(s => s.section === section && s.number && findSession(plan, section, s.number)).length;
  const activeItem = dragging ? itemFrom(dragging) : null;
  const pickedItem = picked ? itemFrom(picked) : null;

  return <div className={styles.workspace}>
    <header className={styles.header}>
      <div>
        <h1 className="admin-page-title">Study Plan</h1>
        <p className="admin-page-subtitle">Drag classes into weeks. Students see the plan once you save it.</p>
      </div>
      <div className={styles.saveBar}>
        <span className={styles.saveState} data-dirty={dirty || undefined}>{saving ? 'Saving…' : dirty ? 'Unsaved changes' : saved.revision ? `Saved${saved.updatedAt ? ` · ${new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(saved.updatedAt))}` : ''}` : 'Built-in timetable'}</span>
        <button type="button" className={styles.secondary} onClick={discard} disabled={!dirty || saving}>Discard</button>
        <button type="button" className={styles.primary} onClick={save} disabled={!dirty || !valid || saving}>{saving ? 'Saving…' : 'Save plan'}</button>
      </div>
    </header>

    {!saved.revision && <p className={styles.notice}>Students currently see the built-in eight-week timetable shown below. Your first save replaces it.</p>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    <p className={styles.srOnly} role="status" aria-live="polite">{message}</p>

    <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setDragging(null)}
      accessibility={{ screenReaderInstructions: { draggable: 'Drag with a mouse or finger, or select the class and choose Place here.' } }}>
      <div className={styles.layout}>
        <Tray dragging={!!dragging && !!parsePos(dragging, 'item')}>
          <div className={styles.trayHead}><h2>Classes</h2><span>Drag into a week</span></div>
          <div className={styles.trayOther}>
            <h3>Mocks and events</h3>
            <ul className={styles.trayRow}>
              {(['mock', 'event'] as const).map(kind => { const id = `new:${kind}`; return <li key={kind}><TrayChip id={id} subject={kind} picked={picked === id}
                onPick={() => { setPicked(picked === id ? null : id); setMessage(picked === id ? 'Move cancelled.' : `New ${kind === 'mock' ? 'mock' : 'programme event'} selected. Choose Place here in a week.`); }}
                label={kind === 'mock' ? 'Mock' : 'Programme'} title={kind === 'mock' ? 'New mock' : 'New event'} meta={kind === 'mock' ? 'Links students to Mocks' : 'Orientation, break day, review…'} placed={false} compact /></li>; })}
            </ul>
          </div>
          <h3 className={styles.trayLabel}>Course sessions</h3>
          <div className={styles.subjects} role="group" aria-label="Subject">
            {V2_STUDY_PLAN_SECTIONS.map(s => <button key={s.section} type="button" aria-pressed={subject === s.section} onClick={() => setSubject(s.section)}
              aria-label={`${s.name}, ${placedCount(s.section)} of ${tray.filter(t => t.section === s.section && t.number).length} in the plan`}>
              {s.name}<span aria-hidden="true">{placedCount(s.section)}/{tray.filter(t => t.section === s.section && t.number).length}</span>
            </button>)}
          </div>
          {sessionsUnavailable ? <p className={styles.trayEmpty} role="alert">Sessions could not be loaded. Classes already in the plan stay as they are; reload to place others.</p>
            : !visible.length ? <p className={styles.trayEmpty}>No {V2_STUDY_PLAN_SECTIONS.find(s => s.section === subject)!.name} sessions yet. Add them in Course content.</p>
            : <ul className={styles.trayList}>{visible.map(session => {
              if (!session.number) return <li key={session.key}><div className={styles.chip} data-subject={session.section} data-disabled>
                <span className={styles.chipTitle}>{session.title}</span><span className={styles.chipMeta}>Add a number to its name (for example “{V2_STUDY_PLAN_SECTIONS.find(s => s.section === session.section)!.prefix} 7: …”) to plan it</span></div></li>;
              const at = findSession(plan, session.section, session.number);
              const id = `tray:${session.section}:${session.number}`;
              return <li key={session.key}><TrayChip id={id} subject={session.section} picked={picked === id} onPick={() => { setPicked(picked === id ? null : id); setMessage(picked === id ? 'Move cancelled.' : `${v2StudyPlanLabel({ kind: 'session', section: session.section, number: session.number!, title: '' })} selected. Choose Place here in a week.`); }}
                label={v2StudyPlanLabel({ kind: 'session', section: session.section, number: session.number, title: '' })} title={session.topic} meta={at ? posName(at) : 'Not in the plan'} placed={!!at} />
              </li>;
            })}</ul>}
          <p className={styles.trayHint}>Drop a class here to take it off the plan.</p>
        </Tray>

        <section className={styles.board} aria-label="Weeks">
          {pickedItem && <div className={styles.pickBar} role="note"><span>Placing <strong>{itemLabel(pickedItem)}{pickedItem.kind === 'session' ? ` · ${topicOf(pickedItem) ?? pickedItem.title}` : ''}</strong>: choose Place here in any week.</span>
            <button type="button" onClick={() => { setPicked(null); setMessage('Move cancelled.'); }}>Cancel</button></div>}
          <ol className={styles.weeks}>
            {plan.weeks.map((week, index) => <li key={index} className={styles.week}>
              <div className={styles.weekHead}>
                <div><h3>Week {index}</h3><span>{index === 0 ? 'Before the course' : week.items.length === 1 ? '1 class' : `${week.items.length} classes`}</span></div>
                {index > 0 && plan.weeks.length > 2 && <button type="button" className={styles.removeWeek} onClick={() => removeWeek(index)} aria-label={`Remove week ${index}`} title="Remove week">
                  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M4 7h16M10 11v6m4-6v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>
                </button>}
              </div>
              <div className={styles.days} data-week={index}>
                {week.items.map((item, i) => {
                  const pos = { week: index, index: i }, id = itemId(pos);
                  return <DropCell key={i} id={onId(pos)} label={posName(pos)} picked={!!picked && picked !== id} onPlace={() => picked && place(picked, pos)}
                    placeLabel={pickedItem ? `Place ${itemLabel(pickedItem)} at ${posName(pos)}` : ''}>
                    <PlacedCard id={id} item={item} title={item.kind === 'session' ? topicOf(item) ?? item.title : item.title}
                      missing={item.kind === 'session' && !sessionsUnavailable && !topicOf(item)} picked={picked === id} editing={editing === id}
                      onMove={() => { setPicked(picked === id ? null : id); setMessage(picked === id ? 'Move cancelled.' : `${itemLabel(item)} selected. Choose Place here in a week.`); }}
                      onRemove={() => remove(pos)} onEdit={() => setEditing(id)} onRename={title => rename(pos, title)} onCancelEdit={() => setEditing(null)} />
                  </DropCell>;
                })}
                <DropCell id={endId(index)} label={`Week ${index} · add a class`} picked={!!picked} onPlace={() => picked && place(picked, index)}
                  placeLabel={pickedItem ? `Place ${itemLabel(pickedItem)} in Week ${index}` : ''} />
              </div>
            </li>)}
          </ol>
          <button type="button" className={styles.addWeek} onClick={addWeek} disabled={plan.weeks.length >= V2_STUDY_PLAN_MAX_WEEKS}>+ Add week {plan.weeks.length}</button>
        </section>
      </div>
      <DragOverlay dropAnimation={null}>
        {activeItem && <div className={styles.card} data-subject={subjectOf(activeItem)} data-overlay>
          <span className={styles.tag}>{itemLabel(activeItem)}</span>
          <span className={styles.cardTitle}>{activeItem.kind === 'session' ? topicOf(activeItem) ?? activeItem.title : activeItem.kind === 'mock' && dragging === 'new:mock' ? 'New mock' : activeItem.kind === 'event' && dragging === 'new:event' ? 'New event' : activeItem.title}</span>
        </div>}
      </DragOverlay>
    </DndContext>
  </div>;
}

function Tray({ children, dragging }: { children: ReactNode; dragging: boolean }) {
  const { setNodeRef, isOver } = useDroppable({ id: 'tray' });
  return <aside ref={setNodeRef} className={styles.tray} data-receiving={dragging || undefined} data-over={(dragging && isOver) || undefined} aria-label="Classes to place">{children}</aside>;
}

function TrayChip({ id, subject, label, title, meta, placed, picked, onPick, compact = false }: { id: string; subject: string; label: string; title: string; meta: string; placed: boolean; picked: boolean; onPick: () => void; compact?: boolean }) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id });
  return <button ref={setNodeRef} type="button" {...listeners} className={styles.chip} data-subject={subject} data-placed={placed || undefined} data-dragging={isDragging || undefined}
    aria-pressed={picked} onClick={onPick} aria-label={`${label}: ${title}. ${meta}.`}>
    <span className={styles.grip} aria-hidden="true">⠿</span>
    <span className={styles.chipBody}><span className={styles.tag}>{label}</span><span className={styles.chipTitle}>{title}</span>{!compact && <span className={styles.chipMeta}>{meta}</span>}</span>
  </button>;
}

/** A place a class can be dropped: on a placed class, or the open space at the end of a week. */
function DropCell({ id, label, picked, onPlace, placeLabel, children }: { id: string; label: string; picked: boolean; onPlace: () => void; placeLabel: string; children?: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return <div ref={setNodeRef} className={styles.slot} data-slot={label} data-over={isOver || undefined} data-empty={!children || undefined}>
    {children || <div className={styles.drop}>{picked ? '' : 'Drop a class here'}</div>}
    {picked && <button type="button" className={styles.placeHere} onClick={onPlace} aria-label={placeLabel}>Place here</button>}
  </div>;
}

function PlacedCard({ id, item, title, missing, picked, editing, onMove, onRemove, onEdit, onRename, onCancelEdit }: {
  id: string; item: Item; title: string; missing: boolean; picked: boolean; editing: boolean;
  onMove: () => void; onRemove: () => void; onEdit: () => void; onRename: (title: string) => void; onCancelEdit: () => void;
}) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id, disabled: editing });
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (editing) { input.current?.focus(); input.current?.select(); } }, [editing]);
  return <div ref={setNodeRef} {...listeners} className={styles.card} data-subject={subjectOf(item)} data-dragging={isDragging || undefined} data-picked={picked || undefined}>
    <span className={styles.tag}>{itemLabel(item)}</span>
    {editing
      ? <input ref={input} className={styles.titleInput} defaultValue={item.title} maxLength={160} aria-label={`${itemLabel(item)} name`}
        onKeyDown={event => { if (event.key === 'Enter') onRename(event.currentTarget.value); if (event.key === 'Escape') { event.stopPropagation(); onCancelEdit(); } }}
        onBlur={event => onRename(event.currentTarget.value)} />
      : <span className={styles.cardTitle} onDoubleClick={item.kind === 'session' ? undefined : onEdit}>{title}</span>}
    {missing && <span className={styles.warning}>Not in Course content; students see it without a link</span>}
    <div className={styles.cardActions}>
      <button type="button" onClick={onMove} aria-pressed={picked} aria-label={`Move ${itemLabel(item)}`}>{picked ? 'Cancel' : 'Move'}</button>
      {item.kind !== 'session' && !editing && <button type="button" onClick={onEdit} aria-label={`Rename ${itemLabel(item)} “${item.title}”`}>Rename</button>}
      <button type="button" onClick={onRemove} aria-label={`Take ${itemLabel(item)} off the plan`}>Remove</button>
    </div>
  </div>;
}
