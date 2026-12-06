import { useState } from 'react';
import { NavLink } from 'react-router-dom';
import { groupOf, projectTree, type Group, type Project } from '@margin/shared';
import { actions, useData } from '../data/store';
import { I } from './icons';

/** which groups are closed; remembered on this device */
const KEY = 'margin.closedGroups';
export function useClosedGroups() {
  const [closed, setClosed] = useState<Set<string>>(() => { try { return new Set(JSON.parse(localStorage.getItem(KEY) || '[]')); } catch { return new Set(); } });
  return {
    closed,
    toggle: (id: string) => {
      const s = new Set(closed);
      s.has(id) ? s.delete(id) : s.add(id);
      localStorage.setItem(KEY, JSON.stringify([...s]));
      setClosed(s);
    },
  };
}

/** <option>s for choosing a project, under their groups */
export function ProjectOptions({ projects, keep }: { projects: Project[]; /** include this one even if archived */ keep?: string | null }) {
  const { groups } = useData();
  const t = projectTree(projects, groups);
  const kept = keep ? projects.find((p) => p.id === keep && p.archived && !p.deletedAt) : undefined;
  const opt = (p: Project) => <option key={p.id} value={p.id}>{p.name}</option>;
  return (
    <>
      {kept && <option value={kept.id}>{kept.name} (archived)</option>}
      {t.loose.map(opt)}
      {t.groups.filter((g) => g.projects.length).map((g) => <optgroup key={g.group.id} label={g.group.name}>{g.projects.map(opt)}</optgroup>)}
    </>
  );
}

/** pin and move, for a project's "…" menu */
export function ProjectPlace({ p }: { p: Project }) {
  const { projects, groups } = useData();
  const now = groupOf(p, groups);
  const list = projectTree(projects, groups).groups.map((g) => g.group);
  const move = (g: Group | null) => actions.updateProject(p.id, { parentId: g?.id ?? null }, g ? `“${p.name}” is now in ${g.name}` : `“${p.name}” is out of its group`);
  return (
    <>
      <button onClick={() => actions.updateProject(p.id, { pinned: !p.pinned })}>{p.pinned ? 'Unpin' : 'Pin to the top'}</button>
      {list.filter((g) => g.id !== now?.id).map((g) => <button key={g.id} onClick={() => move(g)}>Move to {g.name}</button>)}
      {now && <button onClick={() => move(null)}>Take out of {now.name}</button>}
      <button onClick={() => { const n = prompt('Name of the new group')?.trim(); if (n) actions.updateProject(p.id, { parentId: actions.save('group', null, { name: n }) }, `“${p.name}” is now in ${n}`); }}>Move to a new group…</button>
    </>
  );
}

/** pinned projects and groups in the desktop sidebar */
export function ProjectNav() {
  const { projects, groups } = useData();
  const t = projectTree(projects, groups);
  const { closed, toggle } = useClosedGroups();
  const link = (p: Project, inside = false) => <NavLink key={p.id} className={`nav-item${inside ? ' inside' : ''}`} to={`/projects/${p.id}`}># {p.name}</NavLink>;
  return (
    <>
      {t.pinned.length > 0 && <><div className="nav-section">Pinned</div>{t.pinned.map((p) => link(p))}</>}
      <div className="nav-section">Projects</div>
      {t.groups.filter((g) => g.projects.length).map(({ group: g, projects: list }) => (
        <div key={g.id}>
          <button className="nav-item group" aria-expanded={!closed.has(g.id)} onClick={() => toggle(g.id)}><I.back width={13} height={13} /> {g.name} <span className="count">{list.length}</span></button>
          {!closed.has(g.id) && list.map((p) => link(p, true))}
        </div>
      ))}
      {t.loose.map((p) => link(p))}
      <NavLink className="nav-item muted" to="/projects" end>All projects and groups</NavLink>
    </>
  );
}
