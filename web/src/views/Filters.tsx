import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { describeQuery, EMPTY_QUERY, expandGroups, filterTasks, groupTasks, liveGroups, normalizeQuery, WHEN_LABELS, type FilterQuery, type Priority, type Task } from '@margin/shared';
import { actions, useData } from '../data/store';
import { I } from '../ui/icons';
import { Menu } from '../ui/Menu';
import { InlineAdd, TaskList } from '../ui/tasks';

const STARTERS: { name: string; query: Partial<FilterQuery> }[] = [
  { name: 'Important soon', query: { when: 'week', priorities: [1, 2], group: 'date' } },
  { name: 'Next 7 days', query: { when: 'week', group: 'date' } },
  { name: 'Needs a date', query: { when: 'none', sort: 'newest', group: 'project' } },
  { name: 'Deadlines coming up', query: { deadline: 'week', sort: 'date' } },
];

export function useFilterData() {
  const data = useData();
  const archived = useMemo(() => new Set(data.projects.filter((p) => p.archived).map((p) => p.id)), [data.projects]);
  const run = (q: Partial<FilterQuery>) => filterTasks(data.tasks, expandGroups(q, data.projects, data.groups), data.today, archived);
  const live = data.filters.filter((f) => !f.deletedAt).sort((a, b) => a.order - b.order);
  return { ...data, live, run };
}

export function FiltersPage() {
  const { live, run, projects, groups } = useFilterData();
  const nav = useNavigate();
  const unused = STARTERS.filter((s) => !live.some((f) => f.name === s.name));
  return (
    <div className="page">
      <header className="page-head"><h1>Filters</h1><span className="spacer" /><Link className="btn" to="/filters/new"><I.plus width={16} height={16} /> New filter</Link></header>
      <p className="muted small">A filter is a list that fills itself, such as “important tasks this week”.</p>
      <div className="browse">
        {live.map((f) => (
          <Link key={f.id} to={`/filters/${f.id}`}><I.filter /><span>{f.name}<span className="muted small" style={{ display: 'block' }}>{describeQuery(f.query, projects, groups)}</span></span><span className="muted small" style={{ marginLeft: 'auto' }}>{run(f.query).length}</span></Link>
        ))}
      </div>
      {unused.length > 0 && (
        <>
          <h2 className="group-title">Quick starts</h2>
          <div className="row">{unused.map((s) => <button key={s.name} className="btn" onClick={() => nav(`/filters/${actions.save('filter', null, { name: s.name, query: normalizeQuery(s.query) })}`)}>{s.name} · {run(s.query).length}</button>)}</div>
        </>
      )}
    </div>
  );
}

export function FilterPage() {
  const { id = '' } = useParams();
  const { live, run, projects, today, groups: allGroups } = useFilterData();
  const nav = useNavigate();
  const [editing, setEditing] = useState(false);
  const f = live.find((x) => x.id === id);
  if (!f) return <div className="page"><p className="empty">This filter isn’t here any more. <Link to="/filters">See all filters</Link></p></div>;
  if (editing) return <FilterEditor key={id} name={f.name} query={f.query} onCancel={() => setEditing(false)} onSave={(name, query) => { actions.save('filter', id, { name, query }); setEditing(false); }} />;
  const q = normalizeQuery(f.query);
  const list = run(q);
  const groups = groupTasks(list, q.group, today, projects);
  const pm = new Map(projects.map((p) => [p.id, p]));
  // new tasks pick up what the filter fixes, so they stay in view
  const defaults: Partial<Task> = {
    ...(q.projects.length === 1 && projects.some((p) => p.id === q.projects[0]) ? { projectId: q.projects[0] } : {}), ...(q.labels.length ? { labels: [q.labels[0]] } : {}),
    ...(['today', 'week', 'month', 'dated'].includes(q.when) ? { date: today } : {}), ...(q.priorities.length && !q.priorities.includes(4) ? { priority: Math.min(...q.priorities) as Priority } : {}),
  };
  return (
    <div className="page">
      <header className="page-head">
        <h1>{f.name}</h1><div className="sub">{list.length}</div><span className="spacer" />
        <button className="btn" onClick={() => setEditing(true)}>Edit</button>
        <Menu label="Filter options">
          <button onClick={() => nav(`/filters/${actions.save('filter', null, { name: `${f.name} (copy)`, query: q })}`)}>Duplicate</button>
          <button className="danger" onClick={() => { actions.remove('filter', id, f.name); nav('/filters'); }}>Move to Trash</button>
        </Menu>
      </header>
      <p className="muted small" style={{ marginTop: 0 }}>{describeQuery(q, projects, allGroups)}</p>
      <InlineAdd defaults={defaults} projects={projects} />
      {groups.map((g) => (
        <section key={g.key} aria-label={g.title || f.name}>
          {g.title && <h2 className={`group-title${g.title === 'Overdue' ? ' overdue' : ''}`}>{g.title} · {g.tasks.length}</h2>}
          <TaskList tasks={g.tasks} today={today} projects={pm} showProject={q.group !== 'project'} />
        </section>
      ))}
      {!list.length && <p className="empty">Nothing matches right now.</p>}
    </div>
  );
}

export function NewFilter() {
  const nav = useNavigate();
  return <FilterEditor name="" query={EMPTY_QUERY} onCancel={() => nav('/filters')} onSave={(name, query) => nav(`/filters/${actions.save('filter', null, { name, query })}`, { replace: true })} />;
}

function Toggles<T extends string | number>({ label, options, value, onChange }: { label: string; options: [T, string][]; value: T[]; onChange: (v: T[]) => void }) {
  return (
    <div className="toggles" role="group" aria-label={label}>
      {options.map(([v, l]) => <button key={v} type="button" className="toggle" aria-pressed={value.includes(v)} onClick={() => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v])}>{l}</button>)}
    </div>
  );
}

function FilterEditor({ name: n0, query: q0, onSave, onCancel }: { name: string; query: FilterQuery; onSave: (name: string, q: FilterQuery) => void; onCancel: () => void }) {
  const { tasks, projects, run, today, groups: allGroups } = useFilterData();
  const [name, setName] = useState(n0);
  const [q, setQ] = useState(normalizeQuery(q0));
  const set = (f: Partial<FilterQuery>) => setQ({ ...q, ...f });
  const labels = useMemo(() => [...new Map([...tasks.filter((t) => !t.deletedAt).flatMap((t) => t.labels), ...q0.labels, ...q0.notLabels].map((l) => [l.toLowerCase(), l])).values()].sort((a, b) => a.localeCompare(b)), [tasks]);
  const list = run(q);
  const pm = new Map(projects.map((p) => [p.id, p]));
  const summary = describeQuery(q, projects, allGroups);
  return (
    <div className="page filter-edit">
      <header className="page-head"><h1>{n0 ? 'Edit filter' : 'New filter'}</h1></header>
      <div className="field"><label htmlFor="fl-name">Name</label><input id="fl-name" value={name} placeholder={summary} autoFocus={!n0} onChange={(e) => setName(e.target.value)} /></div>
      <div className="field"><label htmlFor="fl-when">When</label>
        <select id="fl-when" value={q.when} onChange={(e) => set({ when: e.target.value as FilterQuery['when'] })}>{Object.entries(WHEN_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      </div>
      <div className="field"><label htmlFor="fl-dl">Deadline</label>
        <select id="fl-dl" value={q.deadline} onChange={(e) => set({ deadline: e.target.value as FilterQuery['deadline'] })}><option value="any">Any or none</option><option value="week">Within 7 days, or missed</option><option value="set">Has a deadline</option></select>
      </div>
      <div className="field"><span className="label">Priority</span><Toggles label="Priority" options={[[1, 'P1'], [2, 'P2'], [3, 'P3'], [4, 'None']]} value={q.priorities} onChange={(priorities) => set({ priorities })} /></div>
      <div className="field"><span className="label">Project</span><Toggles label="Project" options={[['inbox', 'Inbox'], ...liveGroups(allGroups).map((g): [string, string] => [`group:${g.id}`, `All of ${g.name}`]), ...projects.filter((p) => !p.deletedAt && (!p.archived || q.projects.includes(p.id))).sort((a, b) => a.order - b.order).map((p): [string, string] => [p.id, p.name])]} value={q.projects} onChange={(v) => set({ projects: v })} /></div>
      {labels.length > 0 && (
        <>
          <div className="field"><span className="label">Any of these labels</span><Toggles label="Any of these labels" options={labels.map((l): [string, string] => [l, `@${l}`])} value={q.labels} onChange={(v) => set({ labels: v, notLabels: q.notLabels.filter((x) => !v.includes(x)) })} /></div>
          <div className="field"><span className="label">Without labels</span><Toggles label="Without labels" options={labels.map((l): [string, string] => [l, `@${l}`])} value={q.notLabels} onChange={(v) => set({ notLabels: v, labels: q.labels.filter((x) => !v.includes(x)) })} /></div>
        </>
      )}
      <div className="field"><label htmlFor="fl-text">Contains</label><input id="fl-text" value={q.text} placeholder="Any words" onChange={(e) => set({ text: e.target.value })} /></div>
      <div className="field"><label htmlFor="fl-sort">Sort by</label>
        <select id="fl-sort" value={q.sort} onChange={(e) => set({ sort: e.target.value as FilterQuery['sort'] })}><option value="date">Date</option><option value="priority">Priority</option><option value="title">Name</option><option value="newest">Newest first</option></select>
      </div>
      <div className="field"><label htmlFor="fl-group">Group by</label>
        <select id="fl-group" value={q.group} onChange={(e) => set({ group: e.target.value as FilterQuery['group'] })}><option value="none">Nothing</option><option value="date">Date</option><option value="project">Project</option><option value="priority">Priority</option><option value="label">Label</option></select>
      </div>
      <div className="row save-bar">
        <button className="btn primary" onClick={() => onSave(name.trim() || summary.slice(0, 60), q)}>Save filter</button>
        <button className="btn" onClick={onCancel}>Cancel</button>
        <span className="muted small" aria-live="polite">{list.length} task{list.length === 1 ? '' : 's'} match{list.length === 1 ? 'es' : ''} now</span>
      </div>
      <TaskList tasks={list.slice(0, 5)} today={today} projects={pm} />
    </div>
  );
}
