import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { activeProjects, archivedProjects, isOpen, projectColor, type Project, type Task } from '@margin/shared';
import { actions, useData } from '../data/store';
import { I } from '../ui/icons';
import { Menu } from '../ui/Menu';
import { ProjectActions } from '../ui/projects';

/** cards per project: open, late and finished */
function tally(tasks: Task[], today: string) {
  const m = new Map<string, { open: number; late: number; done: number }>();
  for (const t of tasks) {
    if (!t.projectId || t.deletedAt || t.parentId || t.seriesId) continue;
    const c = m.get(t.projectId) || { open: 0, late: 0, done: 0 }, due = t.deadline || t.date;
    if (t.completedAt) c.done++;
    else if (isOpen(t)) { c.open++; if (due && due < today) c.late++; }
    m.set(t.projectId, c);
  }
  return (id: string) => m.get(id) || { open: 0, late: 0, done: 0 };
}

export function Projects() {
  const { projects, tasks, today } = useData();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const count = tally(tasks, today);
  const active = activeProjects(projects), away = archivedProjects(projects);
  const find = q.trim().toLowerCase();
  const has = (p: Project) => p.name.toLowerCase().includes(find);
  const hits = find ? [...active, ...away].filter(has) : active;

  const tile = (p: Project) => {
    const c = count(p.id), total = c.open + c.done;
    return (
      <div key={p.id} className="tile" data-c={projectColor(p)}>
        <Link to={`/projects/${p.id}`}>
          <span className="name">{p.pinned && !p.archived && <I.pin />}{p.name}</span>
          <span className="small">{p.archived ? 'In the archive' : c.open ? `${c.open} open${c.late ? ` · ${c.late} late` : ''}` : c.done ? 'All done' : 'No cards yet'}</span>
          <span className="bar" aria-hidden="true"><i style={{ width: `${total ? (c.done / total) * 100 : 0}%` }} /></span>
        </Link>
        <Menu label={`Options for ${p.name}`}><ProjectActions p={p} /></Menu>
      </div>
    );
  };

  return (
    <div className="page boards-page">
      <header className="page-head"><h1>Projects</h1><span className="spacer" />{active.length > 0 && <Link className="btn" to="/projects/table">All cards</Link>}<Link className="btn" to="/templates">Templates</Link></header>
      {projects.length > 5 && <input className="search-input" type="search" placeholder="Find a project" aria-label="Find a project" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && hits[0]) nav(`/projects/${hits[0].id}`); }} />}
      <div className="tiles">
        {hits.map(tile)}
        {!find && <NewBoard />}
      </div>
      {find && !hits.length && <p className="muted">No project matches.</p>}
      {!find && <Link className="archive-link" to="/projects/archive"><I.archive /> Archive<span className="muted small">{away.length ? `${away.length} finished project${away.length === 1 ? '' : 's'}` : 'Finished projects go here'}</span></Link>}
    </div>
  );
}

function NewBoard() {
  const nav = useNavigate();
  const [v, setV] = useState('');
  const go = () => { if (v.trim()) { nav(`/projects/${actions.createProject(v.trim())}`); setV(''); } };
  return (
    <div className="tile new">
      <input value={v} placeholder="New project" aria-label="New project name" enterKeyHint="done" onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go()} />
      <button className="btn primary" disabled={!v.trim()} onClick={go}>Create board</button>
    </div>
  );
}

export function ArchivePage() {
  const { projects, tasks, today } = useData();
  const count = tally(tasks, today);
  const list = archivedProjects(projects);
  return (
    <div className="page">
      <header className="page-head"><h1>Archive</h1><div className="sub">{list.length || ''}</div></header>
      <p className="muted small" style={{ marginTop: 0 }}>Finished projects. Their cards and notes are all kept, and stay out of Today, Upcoming and reminders until you restore the project.</p>
      <ul className="tasks">
        {list.map((p) => {
          const c = count(p.id);
          return (
            <li key={p.id} className="proj-row">
              <Link to={`/projects/${p.id}`}><i className="dot" data-c={projectColor(p)} /><span className="name">{p.name}<span className="muted small">{p.archivedAt ? `Archived ${new Date(p.archivedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })} · ` : ''}{c.done} done{c.open ? `, ${c.open} left open` : ''}</span></span></Link>
              <button className="btn" onClick={() => actions.archiveProject(p, false)}>Restore</button>
              <Menu label={`Options for ${p.name}`}><ProjectActions p={p} /></Menu>
            </li>
          );
        })}
      </ul>
      {!list.length && <p className="empty">Nothing here yet. When a project is finished, choose “Add to archive” in its menu.</p>}
    </div>
  );
}
