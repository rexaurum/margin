import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { projectView, sectionOf, templateFromProject, uid, type Project, type Section, type Task } from '@margin/shared';
import { actions, useData } from '../data/store';
import { usePickup, zoneAt } from '../ui/drag';
import { I } from '../ui/icons';
import { Menu } from '../ui/Menu';
import { ProjectPlace } from '../ui/projects';
import { Check, InlineAdd, TaskList, TaskMeta, useSelection } from '../ui/tasks';
import { NoteItem } from './Lists';

interface Column { id: string | null; name: string; tasks: Task[] }

export function ProjectPage() {
  const { id = '' } = useParams();
  const { projects, tasks, notes, today } = useData();
  const nav = useNavigate();
  const p = projects.find((x) => x.id === id);
  const [tab, setTab] = useState<'tasks' | 'notes'>('tasks');
  if (!p) return <div className="page"><p className="empty">Project not found.</p></div>;
  const list = projectView(tasks, id);
  const pnotes = notes.filter((n) => n.projectId === id && !n.deletedAt);
  const sections = p.sections || [];
  const board = p.layout === 'board';
  const columns: Column[] = [{ id: null, name: 'No section', tasks: [] }, ...sections.map((s) => ({ id: s.id, name: s.name, tasks: [] as Task[] }))];
  for (const t of list) columns.find((c) => c.id === sectionOf(t, p))!.tasks.push(t);
  const pm = new Map(projects.map((x) => [x.id, x]));

  return (
    <div className={`page${board && tab === 'tasks' ? ' wide' : ''}`}>
      <header className="page-head">
        <h1>{p.name}</h1><span className="spacer" />
        <Menu label="Project options">
          <ProjectPlace p={p} />
          <button onClick={() => { const n = prompt('Rename project', p.name); if (n?.trim()) actions.updateProject(id, { name: n.trim() }); }}>Rename</button>
          <button onClick={() => { const t = templateFromProject(p, tasks); nav(`/templates/${actions.save('template', null, t)}`); }}>Save as template</button>
          <button onClick={() => actions.updateProject(id, { archived: !p.archived }, p.archived ? 'Project is active again' : 'Project archived')}>{p.archived ? 'Unarchive' : 'Archive'}</button>
          <button className="danger" onClick={() => { actions.remove('project', id, p.name); nav('/projects'); }}>Move to Trash</button>
        </Menu>
      </header>
      <div className="proj-bar">
        <div className="seg" role="group" aria-label="Show">
          <button aria-pressed={tab === 'tasks'} onClick={() => setTab('tasks')}>Tasks {list.length}</button>
          <button aria-pressed={tab === 'notes'} onClick={() => setTab('notes')}>Notes {pnotes.length}</button>
        </div>
        {tab === 'tasks' && (
          <div className="seg" role="group" aria-label="Layout">
            <button aria-pressed={!board} onClick={() => actions.updateProject(id, { layout: 'list' })}>List</button>
            <button aria-pressed={board} onClick={() => actions.updateProject(id, { layout: 'board' })}>Board</button>
          </div>
        )}
      </div>
      {tab === 'notes' ? (
        <>
          <button className="btn" onClick={() => nav(`/notes/${actions.createNote({ projectId: id })}`)}><I.plus width={16} height={16} /> New note in {p.name}</button>
          <ul className="note-list">{pnotes.map((n) => <NoteItem key={n.id} n={n} />)}</ul>
        </>
      ) : board ? <Board key={id} p={p} columns={columns} today={today} projects={projects} pm={pm} /> : (
        <>
          <InlineAdd defaults={{ projectId: id }} placeholder={`Add to ${p.name}`} projects={projects} />
          <TaskList tasks={columns[0].tasks} today={today} projects={pm} showProject={false} />
          {columns.slice(1).map((c) => (
            <section key={c.id} aria-label={c.name}>
              <SectionHead p={p} c={c} />
              <TaskList tasks={c.tasks} today={today} projects={pm} showProject={false} />
              <InlineAdd defaults={{ projectId: id, sectionId: c.id }} placeholder={`Add to ${c.name}`} projects={projects} />
            </section>
          ))}
          <AddSection p={p} />
        </>
      )}
    </div>
  );
}

function SectionHead({ p, c }: { p: Project; c: Column }) {
  const list = p.sections || [];
  const i = list.findIndex((s) => s.id === c.id);
  const set = (sections: Section[], label?: string) => actions.updateProject(p.id, { sections }, label);
  const shift = (n: number) => { const l = [...list]; const [s] = l.splice(i, 1); l.splice(i + n, 0, s); set(l); };
  return (
    <div className="section-head">
      <h2>{c.name} <span className="muted small">{c.tasks.length || ''}</span></h2>
      {i >= 0 && (
        <Menu label={`Options for ${c.name}`}>
          <button onClick={() => { const n = prompt('Rename section', c.name); if (n?.trim()) set(list.map((s) => (s.id === c.id ? { ...s, name: n.trim() } : s))); }}>Rename</button>
          {i > 0 && <button onClick={() => shift(-1)}>Move earlier</button>}
          {i < list.length - 1 && <button onClick={() => shift(1)}>Move later</button>}
          <button className="danger" onClick={() => set(list.filter((s) => s.id !== c.id), c.tasks.length ? `Section removed. Its ${c.tasks.length} task${c.tasks.length === 1 ? ' is' : 's are'} under “No section”.` : 'Section removed')}>Remove section</button>
        </Menu>
      )}
    </div>
  );
}

function AddSection({ p }: { p: Project }) {
  const [name, setName] = useState('');
  const save = () => {
    if (!name.trim()) return;
    actions.updateProject(p.id, { sections: [...(p.sections || []), { id: uid('s_'), name: name.trim() }] });
    setName('');
  };
  return (
    <div className="add-inline add-section">
      <I.plus />
      <input value={name} placeholder="Add a section" aria-label="New section name" enterKeyHint="done" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
      {name.trim() && <button className="btn primary" onClick={save}>Add</button>}
    </div>
  );
}

interface Drag { id: string; title: string; x: number; y: number; w: number; over: { col: string | null; before: string | null } | null }

/** put a task in a column, before another task or last */
function placeCard(id: string, col: Column, before: string | null) {
  const rest = col.tasks.filter((t) => t.id !== id);
  const i = before ? rest.findIndex((t) => t.id === before) : rest.length;
  const a = rest[i - 1]?.order, b = rest[i]?.order;
  const order = a != null && b != null ? (a + b) / 2 : a != null ? a + 1000 : b != null ? b - 1000 : Date.now();
  const was = col.tasks.findIndex((t) => t.id === id);
  if (was >= 0 && was === i) return; // same place
  actions.updateTask(id, { sectionId: col.id, order }, was >= 0 ? undefined : `Moved to ${col.name}`);
}

/** phones show one full column at a time */
function useNarrow() {
  const [on, set] = useState(() => matchMedia('(max-width: 699px)').matches);
  useEffect(() => { const m = matchMedia('(max-width: 699px)'); const f = () => set(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []);
  return on;
}

function Board({ p, columns, today, projects, pm }: { p: Project; columns: Column[]; today: string; projects: Project[]; pm: Map<string, Project> }) {
  const sel = useSelection();
  const root = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const { pickup, swallowClick } = usePickup(root);
  const narrow = useNarrow();
  const [at, setAt] = useState(0); // the column in view
  const show = (i: number) => root.current?.children[i]?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', inline: 'center', block: 'nearest' });
  // the first column only matters when something is in it
  const shown = columns.filter((c) => c.id || c.tasks.length || columns.length === 1 || (drag && !narrow));
  const latest = useRef(columns);
  latest.current = columns;

  const locate = (id: string, x: number, y: number): Drag['over'] => {
    // on a phone the column in view is the target, even from the gap at the screen's edge
    const z = zoneAt(root.current, narrow ? innerWidth / 2 : x, y, '[data-col]');
    if (!z) return null;
    const before = [...z.querySelectorAll<HTMLElement>('[data-card]')].find((c) => { const r = c.getBoundingClientRect(); return c.dataset.card !== id && y < r.top + r.height / 2; });
    return { col: z.dataset.col || null, before: before?.dataset.card ?? null };
  };
  const start = (e: React.PointerEvent<HTMLElement>, t: Task) => {
    if ((e.target as HTMLElement).closest('.check, .menu')) return;
    const w = e.currentTarget.offsetWidth;
    let edgeSince = 0;
    const move = (x: number, y: number) => setDrag({ id: t.id, title: t.title, x, y, w, over: locate(t.id, x, y) });
    pickup(e, {
      move,
      drop: (x, y) => { const o = locate(t.id, x, y); const c = o && latest.current.find((k) => k.id === o.col); if (o && c) placeCard(t.id, c, o.before); },
      end: () => setDrag(null),
      frame: (x, y) => {
        const b = root.current, m = b?.closest('main');
        if (!b || !m) return;
        const r = b.getBoundingClientRect(), v = m.getBoundingClientRect();
        const dx = x > r.right - 40 ? 9 : x < r.left + 40 ? -9 : 0;
        const dy = y > Math.min(v.bottom, innerHeight - 60) - 30 ? 7 : y < v.top + 80 ? -7 : 0;
        if (narrow) {
          // full-width columns: rest at the edge to turn to the next one, like a page
          if (!dx) edgeSince = 0;
          else if (!edgeSince) edgeSince = Date.now();
          else if (Date.now() - edgeSince > 350) {
            const cols = [...b.querySelectorAll<HTMLElement>('[data-col]')], step = b.children[0].clientWidth + 12;
            const i = Math.round(b.scrollLeft / step) + Math.sign(dx);
            if (cols[i]) show(i);
            edgeSince = Date.now() + 500;
          }
          if (dy) m.scrollTop += dy;
          if (dx || dy) move(x, y);
          return;
        }
        if (dx || dy) { b.scrollLeft += dx; m.scrollTop += dy; move(x, y); }
      },
    });
  };
  const onKey = (c: Column, t: Task) => (e: KeyboardEvent) => {
    if (!e.altKey) return;
    const i = columns.indexOf(c), k = c.tasks.indexOf(t);
    const side = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (side && columns[i + side]) { e.preventDefault(); placeCard(t.id, columns[i + side], null); }
    if (e.key === 'ArrowUp' && k > 0) { e.preventDefault(); placeCard(t.id, c, c.tasks[k - 1].id); }
    if (e.key === 'ArrowDown' && k < c.tasks.length - 1) { e.preventDefault(); placeCard(t.id, c, c.tasks[k + 2]?.id ?? null); }
  };

  return (
    <>
    {narrow && (
      <div className="board-tabs" role="group" aria-label="Section">
        {shown.map((c, i) => <button key={c.id ?? 'none'} className="toggle" aria-pressed={i === at} onClick={() => show(i)}>{c.name} <span className="small">{c.tasks.length}</span></button>)}
        <button className="toggle" aria-label="Add a section" aria-pressed={at === shown.length} onClick={() => show(shown.length)}>+</button>
      </div>
    )}
    <div className={`board${drag ? ' dragging' : ''}`} ref={root} onScroll={narrow ? (e) => { const b = e.currentTarget, w = (b.children[0] as HTMLElement).offsetWidth + 12; setAt(Math.max(0, Math.min(shown.length, Math.round(b.scrollLeft / w)))); } : undefined}>
      {shown.map((c) => {
        const over = drag?.over && drag.over.col === c.id ? drag.over : null;
        return (
          <section key={c.id ?? 'none'} className={`board-col${over ? ' over' : ''}`} data-col={c.id ?? ''} aria-label={c.name}>
            <SectionHead p={p} c={c} />
            <ul>
              {c.tasks.map((t) => (
                <li key={t.id}>
                  {over?.before === t.id && <div className="drop-line" />}
                  <div className={`card-t${drag?.id === t.id ? ' lifted' : ''}${sel.id === t.id ? ' selected' : ''}`} data-card={t.id} onPointerDown={(e) => start(e, t)}>
                    <Check task={t} onToggle={() => actions.complete(t.id)} />
                    <button className="body" onKeyDown={onKey(c, t)} onClick={() => { if (!swallowClick()) sel.open(t.id); }}>
                      <span className="title">{t.title || 'Untitled'}</span>
                      <TaskMeta task={t} today={today} showProject={false} projects={pm} />
                    </button>
                    {columns.length > 1 && <Menu label={`Move “${t.title}”`}>{columns.filter((k) => k !== c).map((k) => <button key={k.id ?? 'none'} onClick={() => placeCard(t.id, k, null)}>Move to {k.name}</button>)}</Menu>}
                  </div>
                </li>
              ))}
            </ul>
            {over && !over.before && <div className="drop-line" />}
            <InlineAdd defaults={{ projectId: p.id, sectionId: c.id }} placeholder="Add a task" projects={projects} />
          </section>
        );
      })}
      <div className="board-col new"><AddSection p={p} /></div>
      {drag && <div className="board-ghost" style={{ left: drag.x, top: drag.y, width: Math.min(drag.w, 240) }}>{drag.title}</div>}
    </div>
    </>
  );
}
