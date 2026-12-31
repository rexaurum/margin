import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  activeProjects, addDays, archivedProjects, awayIds, formatDay, inboxView, plainText, MONTHS, search, todayView, toDate, upcomingView, upNext, WEEKDAYS,
  type Kind, type Note, type Project, type Task,
} from '@margin/shared';
import { actions, useData } from '../data/store';
import { I } from '../ui/icons';
import { InlineAdd, TaskList } from '../ui/tasks';
import { TodayHabits } from './Habits';
import { UpNext } from './UpNext';

const pmapOf = (ps: Project[]) => new Map(ps.map((p) => [p.id, p]));

export function Today() {
  const { tasks, projects, today, tz } = useData();
  const { v, next } = useMemo(() => {
    const archived = awayIds(projects);
    return { v: todayView(tasks, today, archived, tz), next: upNext(tasks, today, tz, archived) };
  }, [tasks, projects, today, tz]);
  const rest = (l: Task[]) => l.filter((t) => t.id !== next?.id); // it has its own place at the top
  const overdue = rest(v.overdue), missed = rest(v.missed), due = rest(v.due);
  const pm = pmapOf(projects);
  const dt = toDate(today);
  const clear = !v.overdue.length && !v.due.length && !v.missed.length;
  return (
    <div className="page">
      <header className="page-head">
        <h1>{WEEKDAYS[dt.getUTCDay()]}</h1>
        <div className="sub">{dt.getUTCDate()} {MONTHS[dt.getUTCMonth()]}{!clear ? ` · ${v.overdue.length + v.missed.length + v.due.length} open` : ''}</div>
        <span className="spacer" />
        <Link to="/search" className="icon-btn" aria-label="Search"><I.search /></Link>
      </header>
      <InlineAdd defaults={{ date: today }} placeholder="Add a task for today" projects={projects} />
      <UpNext next={next} open={[...v.overdue, ...v.missed, ...v.due]} today={today} projects={pm} />
      <TodayHabits when="open" />
      {overdue.length > 0 && (
        <section aria-labelledby="h-overdue">
          <h2 className="group-title overdue" id="h-overdue">Overdue · {overdue.length}</h2>
          <RescheduleBar ids={overdue.map((t) => t.id)} today={today} />
          <TaskList tasks={overdue} today={today} projects={pm} action={(t) => (
            <button className="btn row-act" aria-label={`Move “${t.title}” to today`} onClick={() => actions.reschedule([t.id], today, 'today')}>Today</button>
          )} />
        </section>
      )}
      {missed.length > 0 && (
        <section aria-labelledby="h-missed">
          <h2 className="group-title overdue" id="h-missed">Past the deadline · {missed.length}</h2>
          <TaskList tasks={missed} today={today} projects={pm} action={(t) => (
            <button className="btn row-act" aria-label={`Move “${t.title}” to today`} onClick={() => actions.reschedule([t.id], today, 'today')}>Today</button>
          )} />
        </section>
      )}
      {due.length > 0 && (
        <section aria-labelledby="h-today">
          {(overdue.length > 0 || missed.length > 0) && <h2 className="group-title" id="h-today">Today · {due.length}</h2>}
          <TaskList tasks={due} today={today} projects={pm} />
        </section>
      )}
      {clear && !next && (
        <div className="empty">
          <I.paperclip />
          <div className="clear">Clear for today.</div>
        </div>
      )}
      <TodayHabits when="done" />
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
export function RescheduleBar({ ids, today }: { ids: string[]; today: string }) {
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
  const v = useMemo(() => upcomingView(tasks, today, awayIds(projects)), [tasks, projects, today]);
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
export function NoteItem({ n }: { n: Note }) {
  const first = plainText(n.blocks.find((b) => b.text.trim() && b.type !== 'table')?.text ?? '');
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
  const { tasks, notes, projects, filters, templates, habits } = useData();
  const items: { kind: Kind; id: string; title: string; at: string }[] = [
    ...tasks.filter((t) => t.deletedAt && !t.seriesId).map((t) => ({ kind: 'task' as const, id: t.id, title: t.title, at: t.deletedAt! })),
    ...notes.filter((n) => n.deletedAt).map((n) => ({ kind: 'note' as const, id: n.id, title: n.title || 'Untitled note', at: n.deletedAt! })),
    ...projects.filter((p) => p.deletedAt).map((p) => ({ kind: 'project' as const, id: p.id, title: p.name, at: p.deletedAt! })),
    ...filters.filter((f) => f.deletedAt).map((f) => ({ kind: 'filter' as const, id: f.id, title: f.name, at: f.deletedAt! })),
    ...templates.filter((t) => t.deletedAt).map((t) => ({ kind: 'template' as const, id: t.id, title: t.name, at: t.deletedAt! })),
    ...habits.filter((h) => h.deletedAt).map((h) => ({ kind: 'habit' as const, id: h.id, title: h.name, at: h.deletedAt! })),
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
  const { projects, filters } = useData();
  return (
    <div className="page">
      <header className="page-head"><h1>Browse</h1></header>
      <nav className="browse" aria-label="Browse">
        <Link to="/inbox"><I.inbox /> Inbox</Link>
        <Link to="/search"><I.search /> Search</Link>
        <Link to="/studio"><I.publish /> Social Studio</Link>
        <Link to="/habits"><I.habit /> Habits</Link>
        <Link to="/focus"><I.focus /> Focus timer</Link>
        <Link to="/review"><I.review /> Weekly review</Link>
        <Link to="/projects"><I.projects /> Projects</Link>
        {activeProjects(projects).filter((p) => p.pinned).map((p) => <Link key={p.id} to={`/projects/${p.id}`} style={{ paddingLeft: 36 }}># {p.name}</Link>)}
        {archivedProjects(projects).length > 0 && <Link to="/projects/archive"><I.archive /> Archive</Link>}
        <Link to="/filters"><I.filter /> Filters</Link>
        {filters.filter((f) => !f.deletedAt).sort((a, b) => a.order - b.order).map((f) => <Link key={f.id} to={`/filters/${f.id}`} style={{ paddingLeft: 36 }}>{f.name}</Link>)}
        <Link to="/templates"><I.template /> Templates</Link>
        <Link to="/completed"><I.done /> Completed</Link>
        <Link to="/trash"><I.trash /> Trash</Link>
        <Link to="/settings"><I.settings /> Settings & sync</Link>
      </nav>
    </div>
  );
}

export type { Task };
