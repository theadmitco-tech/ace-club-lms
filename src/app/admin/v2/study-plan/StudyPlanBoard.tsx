'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  DndContext, DragOverlay, MouseSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors,
  type DragEndEvent, type DragStartEvent,
} from '@dnd-kit/core';
import { useAdminDraftGuard } from '@/components/AdminDraftNavigation';
import {
  parseV2StudyPlan, V2_STUDY_PLAN_DAYS, V2_STUDY_PLAN_MAX_WEEKS, V2_STUDY_PLAN_SECTIONS, v2StudyPlanDates, v2StudyPlanFriday,
  v2StudyPlanLabel, v2StudyPlanSessionParts,
  type V2LibrarySession, type V2StudyPlan, type V2StudyPlanClass, type V2StudyPlanRecord, type V2StudyPlanSection, type V2StudyPlanWeek,
} from '@/lib/v2StudyPlan';
import { saveStudyPlanAction } from './actions';
import styles from './studyPlan.module.css';

type Item = V2StudyPlanClass;
/** A place in the plan: a day (0–2) of a week, or the week as a whole (-1). */
type Slot = { week: number; day: number };
type TraySession = V2LibrarySession & { number: number | null; topic: string };

const slotId = (slot: Slot) => `slot:${slot.week}:${slot.day}`;
const parseSlot = (id: string): Slot | null => {
  const match = /^slot:(\d+):(-1|[0-2])$/.exec(id);
  return match ? { week: Number(match[1]), day: Number(match[2]) } : null;
};
const sameSlot = (a: Slot | null, b: Slot | null) => !!a && !!b && a.week === b.week && a.day === b.day;
const slotName = (slot: Slot) => `Week ${slot.week}${slot.day === -1 ? '' : ` · ${V2_STUDY_PLAN_DAYS[slot.day].short}`}`;
const subjectOf = (item: Item) => item.kind === 'session' ? item.section : item.kind;
const itemLabel = (item: Item) => item.kind === 'session' ? v2StudyPlanLabel(item) : item.kind === 'mock' ? 'Mock' : 'Programme';

function itemAt(plan: V2StudyPlan, slot: Slot): Item | null {
  const week = plan.weeks[slot.week];
  if (!week) return null;
  return slot.day === -1 ? (week.layout === 'whole' ? week.whole : null) : (week.layout === 'days' ? week.days[slot.day] : null);
}
function setAt(plan: V2StudyPlan, slot: Slot, item: Item | null): V2StudyPlan {
  return { ...plan, weeks: plan.weeks.map((week, index): V2StudyPlanWeek => {
    if (index !== slot.week) return week;
    if (slot.day === -1) return { layout: 'whole', whole: item };
    const days = week.layout === 'days' ? [...week.days] : [null, null, null];
    days[slot.day] = item;
    return { layout: 'days', days: days as [Item | null, Item | null, Item | null] };
  }) };
}
function slotsOf(plan: V2StudyPlan): Slot[] {
  return plan.weeks.flatMap((week, index) => week.layout === 'whole' ? [{ week: index, day: -1 }] : [0, 1, 2].map(day => ({ week: index, day })));
}
function findSession(plan: V2StudyPlan, section: V2StudyPlanSection, number: number): Slot | null {
  return slotsOf(plan).find(slot => { const item = itemAt(plan, slot); return item?.kind === 'session' && item.section === section && item.number === number; }) ?? null;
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
  const [fridayInput, setFridayInput] = useState(initial.plan.firstFriday);
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 160, tolerance: 6 } }));

  const tray = useMemo<TraySession[]>(() => sessions.map(session => {
    const parts = v2StudyPlanSessionParts(session.section, session.title);
    return { ...session, number: parts?.number ?? null, topic: parts?.topic ?? session.title };
  }), [sessions]);
  const topicOf = (item: Item) => item.kind === 'session' ? tray.find(s => s.section === item.section && s.number === item.number)?.topic ?? null : null;
  // Session titles follow Course content; the saved copy is what students see if a session is missing.
  const current = useMemo(() => ({ ...plan, weeks: plan.weeks.map((week): V2StudyPlanWeek => {
    const sync = (item: Item | null): Item | null => {
      if (item?.kind !== 'session') return item;
      const topic = tray.find(s => s.section === item.section && s.number === item.number)?.topic;
      return topic && topic.length <= 160 ? { ...item, title: topic } : item;
    };
    return week.layout === 'whole' ? { layout: 'whole', whole: sync(week.whole) } : { layout: 'days', days: week.days.map(sync) as [Item | null, Item | null, Item | null] };
  }) }), [plan, tray]);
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
    const slot = parseSlot(source);
    if (slot) return itemAt(plan, slot);
    if (source === 'new:mock') return { kind: 'mock', title: 'Mock' };
    if (source === 'new:event') return { kind: 'event', title: 'Programme event' };
    const match = /^tray:(quant|verbal|di):(\d+)$/.exec(source);
    const session = match && tray.find(s => s.section === match[1] && s.number === Number(match[2]));
    return session && session.number ? { kind: 'session', section: session.section, number: session.number, title: session.topic.slice(0, 160) } : null;
  }

  function place(source: string, target: Slot) {
    const incoming = itemFrom(source);
    if (!incoming) return;
    const from = parseSlot(source) ?? (incoming.kind === 'session' ? findSession(plan, incoming.section, incoming.number) : null);
    if (sameSlot(from, target)) return;
    const displaced = itemAt(plan, target);
    let next = plan;
    if (from) next = setAt(next, from, displaced); // the two classes swap places
    next = setAt(next, target, incoming);
    const name = `${itemLabel(incoming)}${incoming.kind === 'session' ? '' : ` “${incoming.title}”`}`;
    change(next, from && displaced ? `${name} swapped with ${itemLabel(displaced)}.` : displaced ? `${name} placed in ${slotName(target)}, replacing ${itemLabel(displaced)}.` : `${name} placed in ${slotName(target)}.`);
    if (source.startsWith('new:')) setEditing(slotId(target));
    setPicked(null);
  }

  function remove(slot: Slot) {
    const item = itemAt(plan, slot);
    if (!item) return;
    change(setAt(plan, slot, null), `${itemLabel(item)} taken off ${slotName(slot)}.`);
    if (picked === slotId(slot)) setPicked(null);
  }

  function rename(slot: Slot, title: string) {
    const item = itemAt(plan, slot);
    setEditing(null);
    const clean = title.replace(/\s+/g, ' ').trim().slice(0, 160);
    if (!item || item.kind === 'session' || !clean || clean === item.title) return;
    change(setAt(plan, slot, { ...item, title: clean }), `Renamed to “${clean}”.`);
  }

  function setLayout(index: number, layout: 'days' | 'whole') {
    const week = plan.weeks[index];
    if (week.layout === layout) return;
    const items = week.layout === 'days' ? week.days.filter(Boolean) : [week.whole];
    const next: V2StudyPlanWeek = layout === 'whole' ? { layout: 'whole', whole: items[0] ?? null } : { layout: 'days', days: [items[0] ?? null, null, null] };
    change({ ...plan, weeks: plan.weeks.map((w, i) => i === index ? next : w) }, layout === 'whole' ? `Week ${index} is now one whole-week class.` : `Week ${index} now has three class days.`);
  }

  function addWeek() {
    if (plan.weeks.length >= V2_STUDY_PLAN_MAX_WEEKS) return;
    change({ ...plan, weeks: [...plan.weeks, { layout: 'days', days: [null, null, null] }] }, `Week ${plan.weeks.length} added.`);
  }

  function removeWeek(index: number) {
    const week = plan.weeks[index];
    const count = week.layout === 'whole' ? (week.whole ? 1 : 0) : week.days.filter(Boolean).length;
    if (count && !window.confirm(`Remove week ${index} and its ${count === 1 ? 'class' : `${count} classes`}? Later weeks move up one week.`)) return;
    setPicked(null); setEditing(null);
    change({ ...plan, weeks: plan.weeks.filter((_, i) => i !== index) }, `Week ${index} removed; later weeks moved up.`);
  }

  function changeFriday(value: string) {
    setFridayInput(value);
    const date = new Date(`${value}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(date.getTime()) || date.getUTCDay() !== 5) { setError('Week 1 must start on a Friday.'); return; }
    change({ ...plan, firstFriday: value }, `Week 1 now starts ${v2StudyPlanDates(value)}.`);
  }

  function discard() {
    setPlan(saved.plan); setFridayInput(saved.plan.firstFriday); setPicked(null); setEditing(null); setError('');
    setMessage('Changes discarded.');
  }

  async function save() {
    if (!valid || saving) return;
    setSaving(true); setError(''); setMessage('');
    const result = await saveStudyPlanAction(current, saved.revision).catch(() => ({ status: 'error' as const, message: 'The Study Plan could not be saved. Check your connection and try again.' }));
    setSaving(false);
    if (result.status !== 'saved') { setError(result.message); return; }
    setSaved(result.record); setPlan(result.record.plan); setFridayInput(result.record.plan.firstFriday);
    setMessage('Saved. Students now see this plan.');
  }

  function onDragStart(event: DragStartEvent) { setDragging(String(event.active.id)); setPicked(null); }
  function onDragEnd(event: DragEndEvent) {
    setDragging(null);
    const source = String(event.active.id), over = event.over ? String(event.over.id) : null;
    if (!over) return;
    if (over === 'tray') { const slot = parseSlot(source); if (slot) remove(slot); return; }
    const target = parseSlot(over);
    if (target) place(source, target);
  }

  const visible = tray.filter(session => session.section === subject);
  const placedCount = (section: V2StudyPlanSection) => tray.filter(s => s.section === section && s.number && findSession(plan, section, s.number)).length;
  const activeItem = dragging ? itemFrom(dragging) : null;
  const pickedItem = picked ? itemFrom(picked) : null;
  const lastFriday = v2StudyPlanFriday(plan, plan.weeks.length - 1);

  return <div className={styles.workspace}>
    <header className={styles.header}>
      <div>
        <h1 className="admin-page-title">Study Plan</h1>
        <p className="admin-page-subtitle">Arrange which class runs in each week. Students see the saved plan, with each class opening its session.</p>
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
        <Tray dragging={!!dragging && !!parseSlot(dragging)}>
          <div className={styles.trayHead}><h2>Classes</h2><span>Drag onto a day</span></div>
          <div className={styles.trayOther}>
            <h3>Mocks and events</h3>
            <ul className={styles.trayRow}>
              {(['mock', 'event'] as const).map(kind => { const id = `new:${kind}`; return <li key={kind}><TrayChip id={id} subject={kind} picked={picked === id}
                onPick={() => { setPicked(picked === id ? null : id); setMessage(picked === id ? 'Move cancelled.' : `New ${kind === 'mock' ? 'mock' : 'programme event'} selected. Choose Place here on a day.`); }}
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
              return <li key={session.key}><TrayChip id={id} subject={session.section} picked={picked === id} onPick={() => { setPicked(picked === id ? null : id); setMessage(picked === id ? 'Move cancelled.' : `${v2StudyPlanLabel({ kind: 'session', section: session.section, number: session.number!, title: '' })} selected. Choose Place here on a day.`); }}
                label={v2StudyPlanLabel({ kind: 'session', section: session.section, number: session.number, title: '' })} title={session.topic} meta={at ? slotName(at) : 'Not in the plan'} placed={!!at} />
              </li>;
            })}</ul>}
          <p className={styles.trayHint}>Drop a class here to take it off the plan.</p>
        </Tray>

        <section className={styles.board} aria-label="Weeks">
          <div className={styles.settings}>
            <label>Week 1 starts<input type="date" value={fridayInput} onChange={event => changeFriday(event.target.value)} aria-describedby="study-plan-times" /></label>
            <p id="study-plan-times">{lastFriday && `Last week: ${v2StudyPlanDates(lastFriday)}. `}Fridays 8–10 PM · Saturdays and Sundays 10 AM–12 PM, IST.</p>
          </div>
          {pickedItem && <div className={styles.pickBar} role="note"><span>Placing <strong>{itemLabel(pickedItem)}{pickedItem.kind === 'session' ? ` · ${topicOf(pickedItem) ?? pickedItem.title}` : ''}</strong>: choose Place here on any day.</span>
            <button type="button" onClick={() => { setPicked(null); setMessage('Move cancelled.'); }}>Cancel</button></div>}
          <ol className={styles.weeks}>
            {plan.weeks.map((week, index) => {
              const friday = v2StudyPlanFriday(plan, index);
              const filled = week.layout === 'days' ? week.days.filter(Boolean).length : week.whole ? 1 : 0;
              return <li key={index} className={styles.week}>
                <div className={styles.weekHead}>
                  <div><h3>Week {index}</h3><span>{friday ? v2StudyPlanDates(friday) : 'Before the course'}</span></div>
                  <div className={styles.layoutToggle} role="group" aria-label={`Week ${index} layout`}>
                    <button type="button" aria-pressed={week.layout === 'days'} onClick={() => setLayout(index, 'days')}>3 days</button>
                    <button type="button" aria-pressed={week.layout === 'whole'} onClick={() => setLayout(index, 'whole')} disabled={week.layout === 'days' && filled > 1}
                      title={week.layout === 'days' && filled > 1 ? 'Leave at most one class in this week first' : undefined}>Whole week</button>
                  </div>
                  {index > 0 && plan.weeks.length > 2 && <button type="button" className={styles.removeWeek} onClick={() => removeWeek(index)} aria-label={`Remove week ${index}`} title="Remove week">
                    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M4 7h16M10 11v6m4-6v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>
                  </button>}
                </div>
                <div className={week.layout === 'whole' ? styles.whole : styles.days}>
                  {(week.layout === 'whole' ? [-1] : [0, 1, 2]).map(day => {
                    const slot = { week: index, day }, item = itemAt(plan, slot), id = slotId(slot);
                    return <DaySlot key={day} id={id} day={day} picked={!!picked && picked !== id} onPlace={() => picked && place(picked, slot)}
                      placeLabel={pickedItem ? `Place ${itemLabel(pickedItem)} in ${slotName(slot)}` : ''}>
                      {item && <PlacedCard id={id} item={item} title={item.kind === 'session' ? topicOf(item) ?? item.title : item.title}
                        missing={item.kind === 'session' && !sessionsUnavailable && !topicOf(item)} picked={picked === id} editing={editing === id}
                        onMove={() => { setPicked(picked === id ? null : id); setMessage(picked === id ? 'Move cancelled.' : `${itemLabel(item)} selected. Choose Place here on another day.`); }}
                        onRemove={() => remove(slot)} onEdit={() => setEditing(id)} onRename={title => rename(slot, title)} onCancelEdit={() => setEditing(null)} />}
                    </DaySlot>;
                  })}
                </div>
              </li>;
            })}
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

function DaySlot({ id, day, picked, onPlace, placeLabel, children }: { id: string; day: number; picked: boolean; onPlace: () => void; placeLabel: string; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return <div ref={setNodeRef} className={styles.slot} data-slot={id} data-over={isOver || undefined} data-empty={!children || undefined}>
    {day >= 0 && <p className={styles.dayName}>{V2_STUDY_PLAN_DAYS[day].day}<span>{V2_STUDY_PLAN_DAYS[day].time}</span></p>}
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
