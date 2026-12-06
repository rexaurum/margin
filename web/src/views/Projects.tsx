import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { groupOf, projectTree, type Group, type Project } from '@margin/shared';
import { actions, useData } from '../data/store';
import { I } from '../ui/icons';
import { Menu } from '../ui/Menu';
import { ProjectPlace, useClosedGroups } from '../ui/projects';

const IDEAS = ['Hospital', 'Apps', 'Personal', 'Games'];

export function Projects() {
  const { projects, groups, tasks } = useData();
  const nav = useNavigate();
  const t = projectTree(projects, groups);
  const { closed, toggle } = useClosedGroups();
  const [q, setQ] = useState('');
  const [choosing, setChoosing] = useState<string | null>(null);
  const find = q.trim().toLowerCase();
  const open = new Map<string, number>();
  for (const x of tasks) if (x.projectId && !x.completedAt && !x.deletedAt && !x.parentId) open.set(x.projectId, (open.get(x.projectId) || 0) + 1);
  const archived = projects.filter((p) => p.archived && !p.deletedAt);
  const hits = find ? projects.filter((p) => !p.deletedAt && `${p.name} ${groupOf(p, groups)?.name || ''}`.toLowerCase().includes(find)).sort((a, b) => Number(!!a.archived) - Number(!!b.archived) || a.order - b.order) : [];

  const row = (p: Project, where = false) => (
    <div key={p.id} className="proj-row">
      <Link to={`/projects/${p.id}`}>{p.pinned ? <I.pin width={18} height={18} /> : <I.projects />}<span className="name">{p.name}{p.archived && ' (archived)'}{where && groupOf(p, groups) && <span className="muted small"> · {groupOf(p, groups)!.name}</span>}</span><span className="muted small">{open.get(p.id) ? `${open.get(p.id)} open` : ''}</span></Link>
      <Menu label={`Options for ${p.name}`}>{!p.archived && <ProjectPlace p={p} />}<button onClick={() => actions.updateProject(p.id, { archived: !p.archived }, p.archived ? 'Project is active again' : 'Project archived')}>{p.archived ? 'Unarchive' : 'Archive'}</button></Menu>
    </div>
  );
  const shift = (g: Group, n: -1 | 1) => {
    const list = t.groups.map((x) => x.group), i = list.indexOf(g), other = list[i + n], past = list[i + 2 * n];
    if (other) actions.save('group', g.id, { order: past ? (other.order + past.order) / 2 : other.order + n * 1000 });
  };

  return (
    <div className="page">
      <header className="page-head"><h1>Projects</h1><span className="spacer" /><Link className="btn" to="/templates">Use a template</Link></header>
      {projects.length > 5 && <input className="search-input" type="search" placeholder="Find a project" aria-label="Find a project" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && hits[0]) nav(`/projects/${hits[0].id}`); }} />}
      {find ? (
        <div className="browse">{hits.map((p) => row(p, true))}{!hits.length && <p className="muted">No project matches.</p>}</div>
      ) : (
        <>
          {t.pinned.length > 0 && <section aria-label="Pinned"><h2 className="group-title">Pinned</h2><div className="browse">{t.pinned.map((p) => row(p, true))}</div></section>}
          {t.groups.map(({ group: g, projects: list }, i) => (
            <section key={g.id} className="proj-group" aria-label={g.name}>
              <div className="proj-head">
                <button aria-expanded={!closed.has(g.id)} onClick={() => toggle(g.id)}><I.back width={14} height={14} /><b>{g.name}</b><span className="muted small">{list.length} project{list.length === 1 ? '' : 's'}</span></button>
                <Menu label={`Options for the ${g.name} group`}>
                  <button onClick={() => { if (closed.has(g.id)) toggle(g.id); setChoosing(g.id); }}>Choose its projects</button>
                  <button onClick={() => { const n = prompt('Rename group', g.name)?.trim(); if (n) actions.save('group', g.id, { name: n }); }}>Rename</button>
                  {i > 0 && <button onClick={() => shift(g, -1)}>Move up</button>}
                  {i < t.groups.length - 1 && <button onClick={() => shift(g, 1)}>Move down</button>}
                  <button className="danger" onClick={() => actions.remove('group', g.id, g.name)}>Remove group, keep projects</button>
                </Menu>
              </div>
              {choosing === g.id ? (
                <div className="choose">
                  <p className="muted small">Tap the projects that belong in {g.name}.</p>
                  <div className="toggles" role="group" aria-label={`Projects in ${g.name}`}>
                    {[...t.loose, ...t.groups.flatMap((x) => x.projects)].sort((a, b) => a.order - b.order).map((p) => { const on = p.parentId === g.id, other = !on && groupOf(p, groups); return <button key={p.id} className="toggle" aria-pressed={on} onClick={() => actions.updateProject(p.id, { parentId: on ? null : g.id })}>{p.name}{other ? ` (${other.name})` : ''}</button>; })}
                  </div>
                  <button className="btn primary" onClick={() => setChoosing(null)}>Done</button>
                </div>
              ) : !closed.has(g.id) && (
                <div className="browse inside">
                  {list.map((p) => row(p))}
                  {!list.length && <button className="btn" style={{ margin: '8px 0' }} onClick={() => setChoosing(g.id)}>Choose its projects</button>}
                  <Add label={`New project in ${g.name}`} onAdd={(n) => actions.createProject(n, g.id)} />
                </div>
              )}
            </section>
          ))}
          <section aria-label="Not in a group">
            {t.groups.length > 0 && t.loose.length > 0 && <h2 className="group-title">Not in a group</h2>}
            <div className="browse">{t.loose.map((p) => row(p))}</div>
            <Add label="New project name" placeholder="New project" onAdd={(n) => actions.createProject(n)} />
          </section>
          <Add label="New group name" placeholder="New group" onAdd={(n) => setChoosing(actions.save('group', null, { name: n }))} />
          {!t.groups.length && (
            <div className="choose"><p className="muted small">Groups keep a long list tidy. Start with one of these, or type your own.</p>
              <div className="row">{IDEAS.map((n) => <button key={n} className="btn" onClick={() => actions.save('group', null, { name: n })}>{n}</button>)}<button className="btn primary" onClick={() => { const at = Date.now(); IDEAS.forEach((name, i) => actions.save('group', null, { name, order: at + i })); }}>Add all four</button></div></div>
          )}
          {archived.length > 0 && <details><summary>Archived · {archived.length}</summary><div className="browse">{archived.map((p) => row(p, true))}</div></details>}
        </>
      )}
    </div>
  );
}

function Add({ label, placeholder = label, onAdd }: { label: string; placeholder?: string; onAdd: (name: string) => void }) {
  const [v, setV] = useState('');
  const go = () => { if (v.trim()) { onAdd(v.trim()); setV(''); } };
  return (
    <div className="add-inline"><I.plus />
      <input value={v} placeholder={placeholder} aria-label={label} enterKeyHint="done" onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go()} />
      {v.trim() && <button className="btn primary" onClick={go}>Add</button>}
    </div>
  );
}
