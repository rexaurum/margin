import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { STARTER_TEMPLATES, uid, type Template, type TemplateTask } from '@margin/shared';
import { actions, useData } from '../data/store';
import { I } from '../ui/icons';
import { Menu } from '../ui/Menu';

const count = (n: number) => `${n} task${n === 1 ? '' : 's'}`;

export function TemplatesPage() {
  const { templates } = useData();
  const nav = useNavigate();
  const live = templates.filter((t) => !t.deletedAt).sort((a, b) => a.order - b.order);
  const add = (t: Partial<Template>) => nav(`/templates/${actions.save('template', null, t)}`);
  const unused = STARTER_TEMPLATES.filter((s) => !live.some((t) => t.name === s.name));
  return (
    <div className="page">
      <header className="page-head"><h1>Templates</h1><span className="spacer" /><button className="btn" onClick={() => add({ name: 'New template' })}><I.plus width={16} height={16} /> New template</button></header>
      <p className="muted small">Reuse a set of tasks with the dates worked out for you. To turn a project into a template, open it and choose … → Save as template.</p>
      <div className="browse">
        {live.map((t) => <Link key={t.id} to={`/templates/${t.id}`}><I.template /> {t.name}<span className="muted small" style={{ marginLeft: 'auto' }}>{count(t.tasks.length)}</span></Link>)}
      </div>
      {unused.length > 0 && (
        <>
          <h2 className="group-title">Quick starts</h2>
          <div className="row">{unused.map((s) => <button key={s.name} className="btn" onClick={() => add(structuredClone(s))}>{s.name}</button>)}</div>
        </>
      )}
    </div>
  );
}

export function TemplatePage() {
  const { id = '' } = useParams();
  const { templates, projects, today } = useData();
  const nav = useNavigate();
  const t = templates.find((x) => x.id === id && !x.deletedAt);
  const [target, setTarget] = useState('new');
  const [name, setName] = useState<string | null>(null);
  const [start, setStart] = useState(today);
  if (!t) return <div className="page"><p className="empty">This template isn’t here any more. <Link to="/templates">See all templates</Link></p></div>;
  const save = (f: Partial<Template>) => actions.save('template', id, f);
  const setTask = (key: string, f: Partial<TemplateTask>) => save({ tasks: t.tasks.map((x) => (x.key === key ? { ...x, ...f } : x)) });
  const addTask = (title: string, sectionId: string | null) => save({ tasks: [...t.tasks, { key: uid('k_'), title, day: null, priority: 4, labels: [], sectionId }] });
  const inSection = (s: string | null) => t.tasks.filter((x) => (t.sections.some((y) => y.id === x.sectionId) ? x.sectionId : null) === s);
  const use = () => {
    const pid = actions.useTemplate(t, target === 'new' ? { newProject: (name ?? t.name).trim() || t.name } : { projectId: target }, start || today);
    nav(`/projects/${pid}`);
  };
  const ready = t.tasks.some((x) => x.title.trim());
  return (
    <div className="page tpl-page">
      <header className="page-head">
        <h1>{t.name}</h1><span className="spacer" />
        <Menu label="Template options">
          <button onClick={() => { const n = prompt('Rename template', t.name); if (n?.trim()) save({ name: n.trim() }); }}>Rename</button>
          <button onClick={() => save({ layout: t.layout === 'board' ? 'list' : 'board' })}>New projects start as a {t.layout === 'board' ? 'list' : 'board'}</button>
          <button className="danger" onClick={() => { actions.remove('template', id, t.name); nav('/templates'); }}>Move to Trash</button>
        </Menu>
      </header>

      <div className="card">
        <h2>Use this template</h2>
        <label htmlFor="tp-to">Put the tasks in</label>
        <select id="tp-to" value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="new">A new project</option>
          {projects.filter((p) => !p.deletedAt && !p.archived).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        {target === 'new' && <><label htmlFor="tp-name">Project name</label><input id="tp-name" type="text" value={name ?? t.name} onChange={(e) => setName(e.target.value)} /></>}
        <label htmlFor="tp-start">Start date (day 0)</label>
        <input id="tp-start" type="date" value={start} onChange={(e) => setStart(e.target.value)} />
        <div className="row" style={{ marginTop: 12 }}><button className="btn primary" disabled={!ready} onClick={use}>{target === 'new' ? 'Create project' : 'Add tasks'}</button></div>
      </div>

      <h2 className="group-title">What’s in it</h2>
      <p className="muted small" style={{ marginTop: 0 }}>“Day” is how many days after the start. Leave it empty for no date.</p>
      {[null, ...t.sections.map((s) => s.id)].map((sid) => {
        const s = t.sections.find((x) => x.id === sid);
        return (
          <section key={sid ?? 'none'} aria-label={s?.name || 'No section'}>
            {s && (
              <div className="section-head">
                <h2>{s.name}</h2>
                <Menu label={`Options for ${s.name}`}>
                  <button onClick={() => { const n = prompt('Rename section', s.name); if (n?.trim()) save({ sections: t.sections.map((x) => (x.id === s.id ? { ...x, name: n.trim() } : x)) }); }}>Rename</button>
                  <button className="danger" onClick={() => save({ sections: t.sections.filter((x) => x.id !== s.id) })}>Remove section, keep tasks</button>
                </Menu>
              </div>
            )}
            <ul className="tasks">
              {inSection(sid).map((x) => (
                <li key={x.key} className="tpl-row" style={x.parentKey ? { paddingLeft: 24 } : undefined}>
                  <Lazy type="text" label="Task" value={x.title} onSave={(v) => v.trim() && setTask(x.key, { title: v.trim() })} />
                  <label className="small muted">Day <Lazy type="number" label={`Day for ${x.title}`} value={x.day == null ? '' : String(x.day)} onSave={(v) => setTask(x.key, { day: v === '' ? null : Math.max(0, Math.min(3650, Math.round(Number(v)) || 0)) })} /></label>
                  <button className="icon-btn" aria-label={`Remove ${x.title}`} onClick={() => save({ tasks: t.tasks.filter((y) => y.key !== x.key && y.parentKey !== x.key) })}><I.x /></button>
                </li>
              ))}
            </ul>
            <AddLine placeholder={s ? `Add to ${s.name}` : 'Add a task'} onAdd={(v) => addTask(v, sid)} />
          </section>
        );
      })}
      <AddLine placeholder="Add a section" onAdd={(v) => save({ sections: [...t.sections, { id: uid('s_'), name: v }] })} />
    </div>
  );
}

/** saves when you leave the field, so each keystroke isn't synced */
function Lazy({ value, onSave, type, label }: { value: string; onSave: (v: string) => void; type: 'text' | 'number'; label: string }) {
  const [v, setV] = useState<string | null>(null);
  const done = () => { if (v !== null && v !== value) onSave(v); setV(null); };
  return <input type={type} min={type === 'number' ? 0 : undefined} inputMode={type === 'number' ? 'numeric' : undefined} aria-label={label} value={v ?? value} onChange={(e) => setV(e.target.value)} onBlur={done} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />;
}

function AddLine({ placeholder, onAdd }: { placeholder: string; onAdd: (v: string) => void }) {
  const [v, setV] = useState('');
  const go = () => { if (v.trim()) { onAdd(v.trim()); setV(''); } };
  return (
    <div className="add-inline"><I.plus />
      <input value={v} placeholder={placeholder} aria-label={placeholder} enterKeyHint="done" onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go()} />
      {v.trim() && <button className="btn primary" onClick={go}>Add</button>}
    </div>
  );
}
