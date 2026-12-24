import { useNavigate } from 'react-router-dom';
import { NavLink } from 'react-router-dom';
import { activeProjects, archivedProjects, COLORS, projectColor, templateFromProject, type Color, type Project } from '@margin/shared';
import { actions, useData } from '../data/store';
import { I } from './icons';

/** <option>s for choosing a project */
export function ProjectOptions({ projects, keep }: { projects: Project[]; /** include this one even if archived */ keep?: string | null }) {
  const kept = keep ? projects.find((p) => p.id === keep && p.archived && !p.deletedAt) : undefined;
  return (
    <>
      {kept && <option value={kept.id}>{kept.name} (archived)</option>}
      {activeProjects(projects).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
    </>
  );
}

/** a row of colours; tapping the current one clears it */
export function Swatches({ value, onPick, label }: { value?: Color | null; onPick: (c: Color | null) => void; label: string }) {
  return (
    <div className="swatches" role="group" aria-label={label}>
      {COLORS.map((c) => <button key={c} type="button" data-c={c} aria-label={c} title={c} aria-pressed={value === c} onClick={() => onPick(value === c ? null : c)}>{value === c && <I.check />}</button>)}
    </div>
  );
}

/** what you can do with a project, for its "…" menu */
export function ProjectActions({ p, onGone }: { p: Project; onGone?: () => void }) {
  const { tasks } = useData();
  const nav = useNavigate();
  return (
    <>
      <button onClick={() => { actions.archiveProject(p, !p.archived); if (!p.archived) onGone?.(); }}>{p.archived ? 'Restore from the archive' : 'Add to archive'}</button>
      {!p.archived && <button onClick={() => actions.updateProject(p.id, { pinned: !p.pinned })}>{p.pinned ? 'Unpin' : 'Pin to the top'}</button>}
      <button onClick={() => { const n = prompt('Rename project', p.name); if (n?.trim()) actions.updateProject(p.id, { name: n.trim() }); }}>Rename</button>
      <Swatches label="Board colour" value={projectColor(p)} onPick={(color) => actions.updateProject(p.id, { color })} />
      <button onClick={() => nav(`/templates/${actions.save('template', null, templateFromProject(p, tasks))}`)}>Save as template</button>
      <button className="danger" onClick={() => { actions.remove('project', p.id, p.name); onGone?.(); }}>Move to Trash</button>
    </>
  );
}

/** projects in the desktop sidebar */
export function ProjectNav() {
  const { projects } = useData();
  const away = archivedProjects(projects).length;
  return (
    <>
      <div className="nav-section">Projects</div>
      {activeProjects(projects).map((p) => <NavLink key={p.id} className="nav-item" to={`/projects/${p.id}`}><i className="dot" data-c={projectColor(p)} /> <span className="name">{p.name}</span>{p.pinned && <I.pin className="count" />}</NavLink>)}
      <NavLink className="nav-item muted" to="/projects" end>All projects</NavLink>
      {away > 0 && <NavLink className="nav-item muted" to="/projects/archive"><I.archive width={17} height={17} /> Archive <span className="count">{away}</span></NavLink>}
    </>
  );
}
