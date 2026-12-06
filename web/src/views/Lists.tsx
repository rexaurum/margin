import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  addDays, formatDay, inboxView, newOp, MONTHS, projectView, search, todayView, toDate, upcomingView, WEEKDAYS,
  type Note, type Project, type Task,
} from '@margin/shared';
import { actions, dispatch, useData } from '../data/store';
import { I } from '../ui/icons';
import { InlineAdd, TaskList } from '../ui/tasks';

const pmapOf = (ps: Project[]) => new Map(ps.map((p) => [p.id, p]));

export function Today() {
  const { tasks, projects, today, tz } = useData();
  const v = useMemo(() => todayView(tasks, today, new Set(projects.filter((p) => p.archived).map((p) => p.id)), tz), [tasks, projects, today, tz]);
  const pm = pmapOf(projects);
  const dt = toDate(today);
  const clear = !v.overdue.length && !v.due.length;
  return (
    <div className="page">
      <header className="page-head">
        <h1>{WEEKDAYS[dt.getUTCDay()]}</h1>
        <div className="sub">{dt.getUTCDate()} {MONTHS[dt.getUTCMonth()]}{!clear ? ` · ${v.overdue.length + v.due.length} open` : ''}</div>
        <span className="spacer" />
        <Link to="/search" className="icon-btn" aria-label="Search"><I.search /></Link>
      </header>
      <InlineAdd defaults={{ date: today }} placeholder="Add a task for today" projects={projects} />
      {v.overdue.length > 0 && (
        <section aria-labelledby="h-overdue">
          <h2 className="group-title overdue" id="h-overdue">Overdue · {v.overdue.length}</h2>
          <RescheduleBar ids={v.overdue.map((t) => t.id)} today={today} />
          <TaskList tasks={v.overdue} today={today} projects={pm} action={(t) => (
            <button className="btn row-act" aria-label={`Move “${t.title}” to today`} onClick={() => actions.reschedule([t.id], today, 'today')}>Today</button>
          )} />
        </section>
      )}
      {v.due.length > 0 && (
        <section aria-labelledby="h-today">
          {v.overdue.length > 0 && <h2 className="group-title" id="h-today">Today · {v.due.length}</h2>}
          <TaskList tasks={v.due} today={today} projects={pm} />
        </section>
      )}
      {clear && (
        <div className="empty">
          <I.paperclip />
          <div className="clear">Clear for today.</div>
        </div>
      )}
      {v.doneToday.length > 0 && (
        <details>
          <summary>Done today · {v.doneToday.length}</summary>
          <TaskList tasks={v.doneToday} today={today} projects={pm} />
        </details>
      )}
    </div>
  );
}

/** move every overdue task in one tap */
function RescheduleBar({ ids, today }: { ids: string[]; today: string }) {
  const [picking, setPicking] = useState(false);
  const monday = addDays(today, (8 - toDate(today).getUTCDay()) % 7 || 7);
  const go = (date: string, label: string) => actions.reschedule(ids, date, label);
  return (
    <div className="quick-dates compact" role="group" aria-label={ids.length > 1 ? 'Move all overdue tasks' : 'Move the overdue task'}>
      <span className="muted small">{ids.length > 1 ? 'Move all to' : 'Move to'}</span>
      <button className="btn" onClick={() => go(today, 'today')}>Today</button>
      <button className="btn" onClick={() => go(addDays(today, 1), 'tomorrow')}>Tomorrow</button>
      <button className="btn" onClick={() => go(monday, 'next Monday')}>Next week</button>
      {picking
        ? <input type="date" autoFocus min={today} aria-label="Move to date" style={{ width: 'auto' }} onChange={(e) => { if (e.target.value >= today) { go(e.target.value, formatDay(e.target.value, today)); setPicking(false); } }} />
        : <button className="btn" onClick={() => setPicking(true)}>Pick date</button>}
    </div>
  );
}

export function Inbox() {
  const { tasks, projects, today } = useData();
  const list = inboxView(tasks);
  return (
    <div className="page">
      <header className="page-head"><h1>Inbox</h1><div className="sub">{list.length} to sort</div></header>
      <InlineAdd placeholder="Add to Inbox" projects={projects} />
      <TaskList tasks={list} today={today} projects={pmapOf(projects)} showProject={false} />
      {!list.length && <p className="empty">Nothing waiting to be sorted.</p>}
    </div>
  );
}

export function Upcoming() {
  const { tasks, projects, today } = useData();
  const v = useMemo(() => upcomingView(tasks, today), [tasks, today]);
  const pm = pmapOf(projects);
  const [scheduling, setScheduling] = useState<string | null>(null);
  return (
    <div className="page">
      <header className="page-head"><h1>Upcoming</h1><div className="sub">Agenda</div></header>
      <InlineAdd defaults={{ date: addDays(today, 1) }} placeholder="Add a task for tomorrow" projects={projects} />
      {v.days.map((d) => (
        <section key={d.date} aria-label={formatDay(d.date, today, { long: true })}>
          <h2 className="day-head">{formatDay(d.date, today)}<span className="d">{formatDay(d.date, today, { long: true })}</span></h2>
          <TaskList tasks={d.tasks} today={today} projects={pm} />
        </section>
      ))}
      {!v.days.length && <p className="empty">Nothing scheduled yet.</p>}
      {v.unscheduled.length > 0 && (
        <details open>
          <summary>Unscheduled · {v.unscheduled.length}</summary>
          <ul className="tasks">
            {v.unscheduled.map((t) => (
              <li key={t.id} className="task">
                <div className="body"><div className="title">{t.title}</div><div className="meta">{t.projectId ? pm.get(t.projectId)?.name : 'Inbox'}</div></div>
                {scheduling === t.id ? (
                  <input type="date" autoFocus aria-label={`Schedule “${t.title}”`} onChange={(e) => { if (e.target.value) { actions.updateTask(t.id, { date: e.target.value }, 'Scheduled'); setScheduling(null); } }} onBlur={() => setScheduling(null)} />
                ) : (
                  <button className="btn" onClick={() => setScheduling(t.id)}>Schedule</button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

export function NotesIndex() {
  const { notes } = useData();
  const [q, setQ] = useState('');
  const nav = useNavigate();
  const list = notes
    .filter((n) => !n.deletedAt && (!q || (n.title + ' ' + n.blocks.map((b) => b.text).join(' ') + ' ' + n.tags.join(' ')).toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => (a.pinned === b.pinned ? (b.updatedAt > a.updatedAt ? 1 : -1) : a.pinned ? -1 : 1));
  return (
    <div className="page">
      <header className="page-head">
        <h1>Notes</h1><div className="sub">{list.length}</div><span className="spacer" />
        <button className="btn primary" onClick={() => nav(`/notes/${actions.createNote()}`)}><I.plus width={16} height={16} /> New note</button>
      </header>
      <input className="search-input" placeholder="Filter notes" aria-label="Filter notes" value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="note-list">
        {list.map((n) => <NoteItem key={n.id} n={n} />)}
      </ul>
      {!list.length && <p className="empty">{q ? 'No notes match.' : 'No notes yet. Write one down before it gets away.'}</p>}
    </div>
  );
}
function NoteItem({ n }: { n: Note }) {
  const first = n.blocks.find((b) => b.text.trim())?.text ?? '';
  const linked = n.blocks.filter((b) => b.taskId).length;
  return (
    <li>
      <Link className="note-item" to={`/notes/${n.id}`}>
        <div className="t">{n.pinned && <I.pin />} {n.title || 'Untitled'}</div>
        <div className="s">{first || 'Empty'}</div>
        <div className="muted small">{new Date(n.updatedAt).toLocaleDateString()}{linked ? ` · ${linked} linked task${linked > 1 ? 's' : ''}` : ''}{n.tags.length ? ' · ' + n.tags.map((t) => '#' + t).join(' ') : ''}</div>
      </Link>
    </li>
  );
}

export function Projects() {
  const { projects, tasks } = useData();
  const [name, setName] = useState('');
  const list = projects.filter((p) => !p.deletedAt).sort((a, b) => a.order - b.order);
  return (
    <div className="page">
      <header className="page-head"><h1>Projects</h1></header>
      <div className="add-inline"><I.plus /><input value={name} placeholder="New project" aria-label="New project name" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) { actions.createProject(name.trim()); setName(''); } }} /></div>
      <div className="browse">
        {list.map((p) => (
          <Link key={p.id} to={`/projects/${p.id}`}><I.projects /> {p.name}{p.archived ? ' (archived)' : ''}<span className="muted small" style={{ marginLeft: 'auto' }}>{tasks.filter((t) => t.projectId === p.id && !t.completedAt && !t.deletedAt).length}</span></Link>
        ))}
      </div>
    </div>
  );
}

export function ProjectPage() {
  const { id = '' } = useParams();
  const { projects, tasks, notes, today } = useData();
  const nav = useNavigate();
  const p = projects.find((x) => x.id === id);
  const [tab, setTab] = useState<'tasks' | 'notes'>('tasks');
  if (!p) return <div className="page"><p className="empty">Project not found.</p></div>;
  const list = projectView(tasks, id);
  const pnotes = notes.filter((n) => n.projectId === id && !n.deletedAt);
  return (
    <div className="page">
      <header className="page-head">
        <h1>{p.name}</h1><span className="spacer" />
        <div className="seg" role="group" aria-label="Show">
          <button aria-pressed={tab === 'tasks'} onClick={() => setTab('tasks')}>Tasks {list.length}</button>
          <button aria-pressed={tab === 'notes'} onClick={() => setTab('notes')}>Notes {pnotes.length}</button>
        </div>
      </header>
      {tab === 'tasks' ? (
        <>
          <InlineAdd defaults={{ projectId: id }} placeholder={`Add to ${p.name}`} projects={projects} />
          <TaskList tasks={list} today={today} projects={pmapOf(projects)} showProject={false} />
        </>
      ) : (
        <>
          <button className="btn" onClick={() => nav(`/notes/${actions.createNote({ projectId: id })}`)}><I.plus width={16} height={16} /> New note in {p.name}</button>
          <ul className="note-list">{pnotes.map((n) => <NoteItem key={n.id} n={n} />)}</ul>
        </>
      )}
      <div className="row" style={{ marginTop: 32 }}>
        <button className="btn" onClick={() => { const n = prompt('Rename project', p.name); if (n?.trim()) dispatch(newOp('put', { kind: 'project', id, fields: { name: n.trim() } })); }}>Rename</button>
        <button className="btn" onClick={() => dispatch(newOp('put', { kind: 'project', id, fields: { archived: !p.archived } }))}>{p.archived ? 'Unarchive' : 'Archive'}</button>
        <button className="btn danger" onClick={() => { actions.remove('project', id, p.name); nav('/projects'); }}>Move to Trash</button>
      </div>
    </div>
  );
}

export function Search() {
  const data = useData();
  const [q, setQ] = useState('');
  const nav = useNavigate();
  const hits = useMemo(() => search(q, data), [q, data.tasks, data.notes, data.projects]);
  return (
    <div className="page">
      <header className="page-head"><h1>Search</h1></header>
      <input className="search-input" autoFocus type="search" placeholder="Tasks, notes, projects…" aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} />
      <div role="list" aria-live="polite">
        {hits.map((h) => (
          <button key={h.kind + h.id} role="listitem" className="hit" onClick={() => nav(h.kind === 'task' ? `?task=${h.id}` : h.kind === 'note' ? `/notes/${h.id}${h.blockId ? `?block=${h.blockId}` : ''}` : `/projects/${h.id}`)}>
            <div className="k">{h.kind}</div>
            <div>{h.title}</div>
            {h.snippet && <div className="muted small">{h.snippet}</div>}
          </button>
        ))}
        {q && !hits.length && <p className="muted">No matches.</p>}
      </div>
    </div>
  );
}

export function Completed() {
  const { tasks, projects, today } = useData();
  const list = tasks.filter((t) => t.completedAt && !t.deletedAt).sort((a, b) => (b.completedAt! > a.completedAt! ? 1 : -1)).slice(0, 300);
  return (
    <div className="page">
      <header className="page-head"><h1>Completed</h1></header>
      <TaskList tasks={list} today={today} projects={pmapOf(projects)} />
      {!list.length && <p className="empty">Completed tasks will collect here.</p>}
    </div>
  );
}

export function Trash() {
  const { tasks, notes, projects } = useData();
  const items: { kind: 'task' | 'note' | 'project'; id: string; title: string; at: string }[] = [
    ...tasks.filter((t) => t.deletedAt && !t.seriesId).map((t) => ({ kind: 'task' as const, id: t.id, title: t.title, at: t.deletedAt! })),
    ...notes.filter((n) => n.deletedAt).map((n) => ({ kind: 'note' as const, id: n.id, title: n.title || 'Untitled note', at: n.deletedAt! })),
    ...projects.filter((p) => p.deletedAt).map((p) => ({ kind: 'project' as const, id: p.id, title: p.name, at: p.deletedAt! })),
  ].sort((a, b) => (b.at > a.at ? 1 : -1));
  return (
    <div className="page">
      <header className="page-head"><h1>Trash</h1></header>
      <ul className="tasks">
        {items.map((x) => (
          <li key={x.kind + x.id} className="task">
            <div className="body"><div className="title">{x.title}</div><div className="meta">{x.kind} · deleted {new Date(x.at).toLocaleDateString()}</div></div>
            <button className="btn" onClick={() => actions.restore(x.kind, x.id)}>Restore</button>
          </li>
        ))}
      </ul>
      {!items.length && <p className="empty">Trash is empty.</p>}
    </div>
  );
}

export function Browse() {
  const { projects } = useData();
  return (
    <div className="page">
      <header className="page-head"><h1>Browse</h1></header>
      <nav className="browse" aria-label="Browse">
        <Link to="/inbox"><I.inbox /> Inbox</Link>
        <Link to="/search"><I.search /> Search</Link>
        <Link to="/projects"><I.projects /> Projects</Link>
        {projects.filter((p) => !p.deletedAt && !p.archived).map((p) => <Link key={p.id} to={`/projects/${p.id}`} style={{ paddingLeft: 36 }}># {p.name}</Link>)}
        <Link to="/completed"><I.done /> Completed</Link>
        <Link to="/trash"><I.trash /> Trash</Link>
        <Link to="/settings"><I.settings /> Settings & sync</Link>
      </nav>
    </div>
  );
}

export type { Task };
