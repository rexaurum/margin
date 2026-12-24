import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { describeRecurrence, todayIn, formatDay, formatDuration, formatTime, parseQuickAdd, type Project, type Task } from '@margin/shared';
import { actions, mem, settings } from '../data/store';
import { I } from './icons';
import { Chips } from './Chips';

export function useSelection() {
  const [params, setParams] = useSearchParams();
  const id = params.get('task');
  return {
    id,
    open: (tid: string) => {
      const p = new URLSearchParams(params);
      p.set('task', tid);
      setParams(p, { replace: !!id });
    },
    close: () => {
      const p = new URLSearchParams(params);
      p.delete('task');
      setParams(p, { replace: true });
    },
  };
}

export function Check({ task, onToggle }: { task: Task; onToggle: () => void }) {
  const on = !!task.completedAt;
  return (
    <button
      className={`check p${task.priority}${on ? ' on' : ''}`}
      onClick={(e) => { e.stopPropagation(); onToggle(); }}
      aria-label={`${on ? 'Reopen' : 'Complete'} “${task.title}”${task.priority < 4 ? `, priority ${task.priority}` : ''}`}
    >
      <I.check />
    </button>
  );
}

export function TaskMeta({ task, today, showProject = true, labels = true, projects }: { labels?: boolean; task: Task; today: string; showProject?: boolean; projects: Map<string, Project> }) {
  const bits: JSX.Element[] = [];
  const late = task.date && task.date < today && !task.completedAt;
  if (task.date && task.date !== today) bits.push(<span key="d" className={late ? 'late' : ''}>{formatDay(task.date, today)}</span>);
  if (task.time) bits.push(<span key="t"><I.clock />{formatTime(task.time)}{task.durationMin ? `–${endTime(task.time, task.durationMin)}` : ''}</span>);
  else if (task.durationMin) bits.push(<span key="du"><I.clock />{formatDuration(task.durationMin)}</span>);
  if (task.deadline && task.deadline !== task.date) bits.push(<span key="dl" className={task.deadline < today ? 'late' : 'deadline'}><I.flag />Deadline {formatDay(task.deadline, today)}</span>);
  if (task.recurrence) bits.push(<span key="r" title={describeRecurrence(task.recurrence)}><I.repeat /><span className="sr-only">Repeats {describeRecurrence(task.recurrence)}</span></span>);
  if (task.priority < 4) bits.push(<span key="p" className={`prio p${task.priority}`}>P{task.priority}</span>);
  if (showProject) bits.push(<span key="pr">{task.projectId ? `# ${projects.get(task.projectId)?.name ?? 'Project'}` : 'Inbox'}</span>);
  if (labels) for (const l of task.labels) bits.push(<span key={'l' + l}>@{l}</span>);
  if (task.source) bits.push(<span key="s"><I.link />{task.source.noteTitle || 'Note'}</span>);
  const subs = [...mem.tasks.values()].filter((t) => t.parentId === task.id && !t.deletedAt);
  if (subs.length) bits.push(<span key="sub">{subs.filter((s) => s.completedAt).length}/{subs.length}</span>);
  return bits.length ? <div className="meta">{bits}</div> : null;
}
function endTime(t: string, d: number) {
  const [h, m] = t.split(':').map(Number);
  const total = h * 60 + m + d;
  return formatTime(`${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`);
}

export function TaskRow({ task, today, showProject = true, projects, selectedId, onOpen, action }: {
  action?: ReactNode; task: Task; today: string; showProject?: boolean; projects: Map<string, Project>; selectedId: string | null; onOpen: (id: string) => void;
}) {
  const selected = selectedId === task.id;
  return (
    <li className={`task${selected ? ' selected' : ''}${task.completedAt ? ' done' : ''}`}>
      {selected && <I.tick className="tick" />}
      <Check task={task} onToggle={() => (task.completedAt ? actions.reopen(task.id) : actions.complete(task.id))} />
      <button className="body" onClick={() => onOpen(task.id)} aria-current={selected || undefined}>
        <div className="title">{task.title || <span className="muted">Untitled</span>}</div>
        <TaskMeta task={task} today={today} showProject={showProject} projects={projects} />
      </button>
      {action}
    </li>
  );
}

export function TaskList({ tasks, today, projects, showProject = true, action }: { action?: (t: Task) => ReactNode; tasks: Task[]; today: string; projects: Map<string, Project>; showProject?: boolean }) {
  const sel = useSelection();
  return (
    <ul className="tasks">
      {tasks.map((t) => (
        <TaskRow key={t.id} task={t} today={today} projects={projects} showProject={showProject} selectedId={sel.id} onOpen={sel.open} action={action?.(t)} />
      ))}
    </ul>
  );
}

/** inline add field with live chips; defaults let views pre-fill date/project */
export function InlineAdd({ defaults = {}, placeholder = 'Add a task', projects, autoFocus, onDone }: { autoFocus?: boolean; onDone?: () => void; defaults?: Partial<Task>; placeholder?: string; projects: Project[] }) {
  const [text, setText] = useState('');
  const [literal, setLiteral] = useState<[number, number][]>([]);
  const parsed = text.trim() ? parseQuickAdd(text, { today: todayLocal(), locale: settings.locale, projects: projects.filter((p) => !p.deletedAt && !p.archived), literal }) : null;
  const save = () => {
    if (!parsed || !parsed.title) return;
    let projectId = parsed.projectId ?? defaults.projectId ?? null;
    if (parsed.projectName) projectId = actions.createProject(parsed.projectName);
    actions.createTask({
      ...defaults, title: parsed.title, projectId,
      date: parsed.date ?? defaults.date ?? null, time: parsed.time ?? (parsed.date && parsed.date !== defaults.date ? null : defaults.time ?? null), durationMin: parsed.durationMin ?? defaults.durationMin ?? null,
      deadline: parsed.deadline ?? null, recurrence: parsed.recurrence ?? null, labels: [...(defaults.labels || []), ...parsed.labels],
      priority: parsed.priority === 4 ? defaults.priority ?? 4 : parsed.priority,
      sectionId: projectId === (defaults.projectId ?? null) ? defaults.sectionId ?? null : null,
    });
    setText('');
    setLiteral([]);
    onDone?.();
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); save(); }
    if (e.key === 'Escape') { setText(''); setLiteral([]); onDone?.(); }
  };
  return (
    <div>
      <div className="add-inline">
        <I.plus />
        <input autoFocus={autoFocus} value={text} onChange={(e) => { setText(e.target.value); if (!e.target.value) setLiteral([]); }} onKeyDown={onKey} placeholder={placeholder} aria-label={placeholder} enterKeyHint="done" />
        {text && <button className="btn primary" onClick={save} disabled={!parsed?.title}>Add</button>}
      </div>
      {parsed && parsed.tokens.length > 0 && <div style={{ padding: '6px 0 4px 30px' }}><Chips parsed={parsed} onLiteral={(s) => setLiteral([...literal, s])} /></div>}
    </div>
  );
}

export const todayLocal = () => todayIn(settings.tz);
