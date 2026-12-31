import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  addDays, describeRecurrence, effectiveReminders, formatDay, formatTime, snoozeInstant, instantToLocal, localToInstant, newOp, parseQuickAdd, reminderInstant, sectionOf, uid, upNext,
  type Priority, type Project, type Reminder, type SnoozeChoice, type Task,
} from '@margin/shared';
import { actions, dispatch, getTask, mem, settings, useVersion } from '../data/store';
import { FindTime } from './FindTime';
import { pushActive } from '../data/push';
import { I } from './icons';
import { ProjectOptions } from './projects';
import { CardExtras } from './cards';
import { Check, TaskList, todayLocal } from './tasks';

export function TaskDetail({ id, onClose, projects }: { id: string; onClose: () => void; projects: Project[] }) {
  useVersion();
  const task = getTask(id);
  const nav = useNavigate();
  const [finding, setFinding] = useState(false);
  const [title, setTitle] = useState(task?.title ?? '');
  const [desc, setDesc] = useState(task?.description ?? '');
  useEffect(() => { setTitle(task?.title ?? ''); setDesc(task?.description ?? ''); }, [id, task?.title, task?.description]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && !(e.target as HTMLElement).closest('input,textarea,select') && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  if (!task) return <div className="detail-inner"><p className="muted">This task isn’t available on this device.</p><button className="btn" onClick={onClose}>Close</button></div>;
  const today = todayLocal();
  const set = (fields: Partial<Task>, label?: string) => actions.updateTask(task.id, fields, label);
  const subtasks = [...mem.tasks.values()].filter((t) => t.parentId === task.id && !t.deletedAt);
  const pmap = new Map(projects.map((p) => [p.id, p]));
  const tz = task.tz || settings.tz;
  const isNext = upNext([...mem.tasks.values()], today, settings.tz)?.id === task.id;

  return (
    <div className="detail-inner">
      {finding && <FindTime task={task} onClose={() => setFinding(false)} />}
      <div className="detail-head">
        <button className="icon-btn" onClick={onClose} aria-label="Close task"><I.back /></button>
        <span className="muted small">{task.projectId ? pmap.get(task.projectId)?.name : 'Inbox'}</span>
        <span style={{ flex: 1 }} />
        <button className="icon-btn" onClick={() => nav(`/studio/new?task=${encodeURIComponent(task.id)}`)} aria-label="Make a social post" title="Make a social post"><I.publish /></button>
        <button className="icon-btn" onClick={() => { const nid = actions.createTask({ ...strip(task), title: task.title + ' (copy)', source: null, completedAt: null, nextAt: null }); nav(`?task=${nid}`, { replace: true }); }} aria-label="Duplicate" title="Duplicate">⧉</button>
        <button className="icon-btn" onClick={() => actions.archiveCards([task.id], !task.archivedAt, task.archivedAt ? 'Out of the archive' : 'Archived')} aria-label={task.archivedAt ? 'Take out of the archive' : 'Archive this task'} title={task.archivedAt ? 'Take out of the archive' : 'Archive'} aria-pressed={!!task.archivedAt}><I.archive /></button>
        <button className="icon-btn" onClick={() => { actions.remove('task', task.id, task.title); onClose(); }} aria-label="Move to Trash" title="Move to Trash"><I.trash /></button>
      </div>

      {task.archivedAt && <div className="notice info">This is in the archive, so it’s out of your lists.</div>}
      <div className="row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap', gap: 10 }}>
        <div style={{ paddingTop: 9 }}><Check task={task} onToggle={() => (task.completedAt ? actions.reopen(task.id) : actions.complete(task.id))} /></div>
        <textarea className="detail-title" rows={1} value={title} aria-label="Task title" ref={(el) => { if (el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; } }}
          onChange={(e) => setTitle(e.target.value)} onBlur={() => title !== task.title && title.trim() && set({ title: title.trim() })}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLTextAreaElement).blur(); } }} />
      </div>
      <textarea className="detail-desc" placeholder="Description" value={desc} aria-label="Description" rows={2}
        onChange={(e) => setDesc(e.target.value)} onBlur={() => desc !== (task.description ?? '') && set({ description: desc })} />

      {task.source && <SourceCard task={task} />}

      <div className="quick-dates" role="group" aria-label="Reschedule">
        {[['Today', today], ['Tomorrow', addDays(today, 1)], ['Next week', addDays(today, ((8 - new Date(today).getUTCDay()) % 7) || 7)], ['No date', null]].map(([l, d]) => (
          <button key={l as string} className="btn" onClick={() => set({ date: d as string | null, ...(d ? {} : { time: null }) }, `Moved to ${l}`)}>{l}</button>
        ))}
        {!task.completedAt && <button className="btn" onClick={() => setFinding(true)}><I.clock width={15} height={15} /> Find time</button>}
        {!task.completedAt && <button className="btn" aria-pressed={isNext} onClick={() => actions.setNext(isNext ? null : task.id)}>{isNext ? 'Not next' : 'Do next'}</button>}
      </div>

      <div className="field">
        <label htmlFor="f-date">Scheduled</label>
        <div className="inline">
          <input id="f-date" type="date" value={task.date ?? ''} onChange={(e) => set({ date: e.target.value || null })} />
          <input type="time" aria-label="Start time" value={task.time ?? ''} onChange={(e) => set({ time: e.target.value || null, tz: task.tz || settings.tz })} />
        </div>
      </div>
      <div className="field">
        <label htmlFor="f-dur">Duration</label>
        <select id="f-dur" value={task.durationMin ?? ''} onChange={(e) => set({ durationMin: e.target.value ? Number(e.target.value) : null })}>
          <option value="">None</option>
          {[15, 30, 45, 60, 75, 90, 120, 180, 240].map((m) => <option key={m} value={m}>{m < 60 ? `${m} min` : `${m / 60} h`}</option>)}
          {task.durationMin && ![15, 30, 45, 60, 75, 90, 120, 180, 240].includes(task.durationMin) && <option value={task.durationMin}>{task.durationMin} min</option>}
        </select>
      </div>
      <div className="field">
        <label htmlFor="f-dl">Deadline</label>
        <input id="f-dl" type="date" value={task.deadline ?? ''} onChange={(e) => set({ deadline: e.target.value || null })} />
      </div>
      <div className="field">
        <span className="label" id="f-prio">Priority</span>
        <div className="prio-seg" role="group" aria-labelledby="f-prio">
          {([1, 2, 3, 4] as Priority[]).map((p) => (
            <button key={p} className={`prio p${p}`} aria-pressed={task.priority === p} onClick={() => set({ priority: p })}>P{p}{p === 4 ? ' · none' : ''}</button>
          ))}
        </div>
      </div>
      <div className="field">
        <label htmlFor="f-proj">Project</label>
        <select id="f-proj" value={task.projectId ?? ''} onChange={(e) => set({ projectId: e.target.value || null }, 'Moved')}>
          <option value="">Inbox</option>
          <ProjectOptions projects={projects} keep={task.projectId} />
        </select>
      </div>
      {!!(task.projectId && pmap.get(task.projectId)?.sections?.length) && (
        <div className="field">
          <label htmlFor="f-sec">List</label>
          <select id="f-sec" value={sectionOf(task, pmap.get(task.projectId)) ?? ''} onChange={(e) => set({ sectionId: e.target.value || null }, 'Moved')}>
            <option value="">No list</option>
            {pmap.get(task.projectId)!.sections!.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
      )}
      <CardExtras task={task} projects={projects} />
      <LabelsField task={task} onSet={set} />
      <RepeatField task={task} onSet={set} />
      <RemindersField task={task} tz={tz} onSet={set} />
      <TimeField task={task} onSet={set} />

      <h3 className="group-title">Subtasks</h3>
      <TaskList tasks={subtasks.filter((s) => !s.completedAt)} today={today} projects={pmap} showProject={false} />
      <AddSubtask parent={task} />
      {subtasks.some((s) => s.completedAt) && <div className="muted small">{subtasks.filter((s) => s.completedAt).length} completed</div>}

      <p className="muted small" style={{ marginTop: 24 }}>Created {new Date(task.createdAt).toLocaleString()}{task.completedAt ? ` · Completed ${new Date(task.completedAt).toLocaleString()}` : ''}</p>
    </div>
  );
}
const strip = (t: Task) => {
  const { id: _i, rev: _r, createdAt: _c, updatedAt: _u, ...rest } = t;
  return rest;
};

function SourceCard({ task }: { task: Task }) {
  const s = task.source!;
  const note = mem.notes.get(s.noteId);
  const block = note?.blocks.find((b) => b.id === s.blockId);
  const gone = !note || note.deletedAt || !block;
  return (
    <div className="source-card">
      <div className="small muted">From the note <strong>{note?.title || s.noteTitle || 'Untitled'}</strong>{gone ? ' · the original line was removed' : ''}</div>
      <blockquote>“{block?.text ?? s.excerpt}”</blockquote>
      <div className="row">
        {!gone && <Link className="btn primary" to={`/notes/${s.noteId}?block=${s.blockId}`}><I.link /> Open source line</Link>}
        <button className="btn ghost" onClick={() => dispatch(newOp('unlink', { taskId: task.id }))}>Unlink</button>
      </div>
    </div>
  );
}

function LabelsField({ task, onSet }: { task: Task; onSet: (f: Partial<Task>) => void }) {
  const [v, setV] = useState(task.labels.join(', '));
  useEffect(() => setV(task.labels.join(', ')), [task.labels]);
  return (
    <div className="field">
      <label htmlFor="f-labels">Labels</label>
      <input id="f-labels" value={v} placeholder="finance, calls" onChange={(e) => setV(e.target.value)}
        onBlur={() => onSet({ labels: v.split(',').map((x) => x.trim().replace(/^@/, '')).filter(Boolean) })} />
    </div>
  );
}

function RepeatField({ task, onSet }: { task: Task; onSet: (f: Partial<Task>) => void }) {
  const [v, setV] = useState('');
  const [err, setErr] = useState('');
  const apply = () => {
    if (!v.trim()) return;
    const p = parseQuickAdd(v.startsWith('every') || /after/.test(v) ? v : `every ${v}`, { today: task.date || todayLocal(), locale: settings.locale });
    if (!p.recurrence) { setErr('Try “every Monday”, “every 2 weeks”, “every month on the 1st” or “3 days after I finish”.'); return; }
    setErr('');
    onSet({ recurrence: p.recurrence, date: task.date ?? p.date ?? null });
    setV('');
  };
  return (
    <div className="field" style={{ alignItems: 'start' }}>
      <label htmlFor="f-rep">Repeat</label>
      <div>
        {task.recurrence ? (
          <div className="row"><span>{describeRecurrence(task.recurrence)}{task.recurrence.mode === 'fixed' ? '' : ' (from completion)'}</span><button className="btn ghost" onClick={() => onSet({ recurrence: null })}>Stop repeating</button></div>
        ) : (
          <input id="f-rep" value={v} placeholder="e.g. every weekday" onChange={(e) => setV(e.target.value)} onBlur={apply} onKeyDown={(e) => e.key === 'Enter' && apply()} />
        )}
        {err && <div className="small" style={{ color: 'var(--danger)' }}>{err}</div>}
      </div>
    </div>
  );
}

function RemindersField({ task, tz, onSet }: { task: Task; tz: string; onSet: (f: Partial<Task>, label?: string) => void }) {
  const rs = effectiveReminders(task);
  const snoozed = task.snoozedUntil && Date.parse(task.snoozedUntil) > Date.now() ? task.snoozedUntil : null;
  const at = (ms: number) => { const l = instantToLocal(ms, tz); return `${formatDay(l.date, todayLocal())} ${formatTime(l.time)}`; };
  const [abs, setAbs] = useState('');
  const add = (r: Reminder) => onSet({ reminders: [...rs, r] });
  const show = (r: Reminder) => {
    const ms = reminderInstant(task, r, tz);
    if (ms == null) return 'needs a date';
    const l = instantToLocal(ms, tz);
    return `${formatDay(l.date, todayLocal())} ${formatTime(l.time)}${tz === settings.tz ? '' : ` (${tz})`}`;
  };
  return (
    <div className="field" style={{ alignItems: 'start' }}>
      <span className="label">Reminders</span>
      <div>
        {rs.map((r) => (
          <div key={r.id} className="row small" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
            <span>{r.type === 'relative' ? `${r.minutesBefore ? r.minutesBefore + ' min before' : 'At start'}` : 'At'} → <strong>{show(r)}</strong></span>
            <button className="icon-btn" aria-label="Remove reminder" onClick={() => onSet({ reminders: rs.filter((x) => x.id !== r.id) })}><I.x /></button>
          </div>
        ))}
        {snoozed && (
          <div className="row small" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
            <span>Snoozed until {at(Date.parse(snoozed))}</span>
            <button className="icon-btn" aria-label="Cancel snooze" onClick={() => onSet({ snoozedUntil: null })}><I.x /></button>
          </div>
        )}
        {!task.completedAt && (
          <div className="row" style={{ marginTop: 4 }}>
            <select aria-label="Remind me again" value="" style={{ width: 'auto' }} onChange={(e) => {
              if (!e.target.value) return;
              const until = snoozeInstant(e.target.value as SnoozeChoice, Date.now(), tz);
              onSet({ snoozedUntil: until }, `Reminding you ${at(Date.parse(until))}`);
            }}>
              <option value="">Remind me in…</option>
              <option value="10m">10 minutes</option><option value="1h">1 hour</option><option value="3h">3 hours</option><option value="tomorrow">Tomorrow 9am</option>
            </select>
          </div>
        )}
        <div className="row" style={{ marginTop: 4 }}>
          <select aria-label="Add relative reminder" value="" onChange={(e) => e.target.value && add({ id: uid('r_'), type: 'relative', minutesBefore: Number(e.target.value) })} style={{ width: 'auto' }}>
            <option value="">+ Before start…</option>
            {[0, 5, 15, 30, 60, 1440].map((m) => <option key={m} value={m}>{m === 0 ? 'At start' : m === 1440 ? '1 day before' : `${m} min before`}</option>)}
          </select>
          <input type="datetime-local" aria-label="Add reminder at a fixed time" value={abs} onChange={(e) => setAbs(e.target.value)} style={{ width: 'auto' }} />
          {abs && <button className="btn" onClick={() => { const [d, t] = abs.split('T'); add({ id: uid('r_'), type: 'absolute', at: new Date(localToInstant(d, t, tz)).toISOString() }); setAbs(''); }}>Add</button>}
        </div>
        <div className="muted small" style={{ marginTop: 4 }}>Tasks with a time remind you at the start unless you remove it. {pushActive() ? 'This device gets reminders even when Margin is closed.' : 'This device only reminds you while Margin is open. Turn on background reminders in Settings.'}</div>
      </div>
    </div>
  );
}

function TimeField({ task, onSet }: { task: Task; onSet: (f: Partial<Task>) => void }) {
  const key = `margin.timer.${task.id}`;
  const [startedAt, setStartedAt] = useState<number | null>(() => Number(localStorage.getItem(key)) || null);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!startedAt) return;
    const i = setInterval(() => tick((x) => x + 1), 15000);
    return () => clearInterval(i);
  }, [startedAt]);
  const running = startedAt ? Math.round((Date.now() - startedAt) / 60000) : 0;
  return (
    <div className="field">
      <span className="label">Time</span>
      <div className="inline" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <label className="small muted" htmlFor="f-est">Est.</label>
        <input id="f-est" type="number" min={0} style={{ width: 72 }} value={task.estimateMin ?? ''} onChange={(e) => onSet({ estimateMin: e.target.value ? Number(e.target.value) : null })} />
        <label className="small muted" htmlFor="f-act">Actual</label>
        <input id="f-act" type="number" min={0} style={{ width: 72 }} value={task.actualMin ?? ''} onChange={(e) => onSet({ actualMin: e.target.value ? Number(e.target.value) : null })} />
        {startedAt ? (
          <button className="btn" onClick={() => { actions.logTime(`tt_${task.id}_${startedAt}`, task.id, startedAt, Math.max(1, running)); localStorage.removeItem(key); setStartedAt(null); }}>Stop · {running}m</button>
        ) : (
          <button className="btn" onClick={() => { const n = Date.now(); localStorage.setItem(key, String(n)); setStartedAt(n); }}>Start timer</button>
        )}
        {!startedAt && !task.completedAt && <Link className="btn" to={`/focus?for=${encodeURIComponent(task.id)}`}>Focus</Link>}
      </div>
    </div>
  );
}

function AddSubtask({ parent }: { parent: Task }) {
  const [v, setV] = useState('');
  return (
    <div className="add-inline">
      <I.plus />
      <input value={v} placeholder="Add subtask, e.g. Book hall friday" aria-label="Add subtask" onChange={(e) => setV(e.target.value)} onKeyDown={(e) => {
        if (e.key === 'Enter' && v.trim()) { const p = parseQuickAdd(v, { today: todayLocal(), locale: settings.locale }); actions.createTask({ title: p.title || v.trim(), date: p.date ?? null, time: p.time ?? null, deadline: p.deadline ?? null, priority: p.priority, labels: p.labels, parentId: parent.id, projectId: parent.projectId }); setV(''); }
      }} />
    </div>
  );
}
