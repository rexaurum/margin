import { useEffect, useState } from 'react';
import { activeProjects, fieldValue, formatDay, labelColor, sectionOf, type CustomField, type FieldValue, type Project, type Task } from '@margin/shared';
import { actions } from '../data/store';
import { I } from './icons';
import { Swatches } from './projects';
import { TaskMeta } from './tasks';

export function LabelChips({ labels }: { labels: string[] }) {
  return labels.length ? <span className="labels">{labels.map((l) => <span key={l} className="label" data-c={labelColor(l)}>{l}</span>)}</span> : null;
}

export const showValue = (f: CustomField, v: FieldValue | undefined, today: string) => (v == null || v === '' ? '' : f.type === 'check' ? f.name : `${f.name}: ${f.type === 'date' ? formatDay(String(v), today) : v}`);

/** what a card shows on the board */
export function CardFront({ task, p, today, projects, mirrored }: { task: Task; p: Project; today: string; projects: Map<string, Project>; mirrored: boolean }) {
  const front = (p.fields || []).filter((f) => f.front).map((f) => showValue(f, task.custom?.[f.id], today)).filter(Boolean);
  return (
    <>
      <LabelChips labels={task.labels} />
      <span className="title">{task.title || 'Untitled'}</span>
      <TaskMeta task={task} today={today} showProject={false} labels={false} projects={projects} />
      {(front.length > 0 || task.description || mirrored) && (
        <span className="meta">
          {task.description && <span title="Has a description"><I.text /><span className="sr-only">Has a description</span></span>}
          {front.map((x) => <span key={x}>{x}</span>)}
          {mirrored && <span><I.mirror />From {task.projectId ? projects.get(task.projectId)?.name || 'another project' : 'Inbox'}</span>}
        </span>
      )}
    </>
  );
}

/** one custom field's value; text saves when you leave it */
export function FieldInput({ f, task, id }: { f: CustomField; task: Task; id?: string }) {
  const now = task.custom?.[f.id];
  const [v, setV] = useState(String(now ?? ''));
  useEffect(() => setV(String(now ?? '')), [now]);
  const save = (raw: FieldValue) => {
    const x = fieldValue(f, raw);
    if (x === undefined) return setV(String(now ?? ''));
    if (x !== (now ?? null)) actions.updateTask(task.id, { custom: { ...task.custom, [f.id]: x } });
  };
  const common = { id, 'aria-label': id ? undefined : `${f.name} for ${task.title}` };
  if (f.type === 'check') return <input type="checkbox" {...common} checked={!!now} onChange={(e) => save(e.target.checked)} />;
  if (f.type === 'choice') return <select {...common} value={String(now ?? '')} onChange={(e) => save(e.target.value)}><option value="">None</option>{f.options?.map((o) => <option key={o}>{o}</option>)}{now != null && !f.options?.includes(String(now)) && <option>{String(now)}</option>}</select>;
  if (f.type === 'date') return <input type="date" {...common} value={v} onChange={(e) => save(e.target.value)} />;
  return <input type={f.type === 'number' ? 'number' : 'text'} step="any" {...common} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => save(v)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />;
}

/** the board parts of a task's page: buttons, fields, colour and other boards */
export function CardExtras({ task, projects }: { task: Task; projects: Project[] }) {
  const p = projects.find((x) => x.id === task.projectId);
  if (task.parentId) return null;
  const buttons = (p?.rules || []).filter((r) => r.on === 'button' && !r.off);
  const mirrors = (task.mirrors || []).flatMap((m) => { const x = projects.find((y) => y.id === m.projectId && !y.deletedAt); return x ? [{ ...m, p: x }] : []; });
  const others = activeProjects(projects).filter((x) => x.id !== task.projectId && !mirrors.some((m) => m.projectId === x.id));
  return (
    <>
      {p && buttons.length > 0 && <div className="quick-dates" role="group" aria-label="Card buttons">{buttons.map((r) => <button key={r.id} className="btn" onClick={() => actions.press(task.id, r, p)}>{r.name || 'Button'}</button>)}</div>}
      {p?.fields?.map((f) => <div key={f.id} className="field"><label htmlFor={`cf-${f.id}`}>{f.name}</label><div className={f.type === 'check' ? 'tick-field' : undefined}><FieldInput f={f} task={task} id={`cf-${f.id}`} /></div></div>)}
      {(p || mirrors.length > 0) && (
        <>
          <div className="field"><span className="label">Colour</span><Swatches label="Card colour" value={task.cover} onPick={(cover) => actions.updateTask(task.id, { cover })} /></div>
          <div className="field" style={{ alignItems: 'start' }}><label htmlFor="f-mirror">Also show on</label>
            <div>
              {mirrors.map((m) => <div key={m.projectId} className="row small" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}><span>{m.p.name}{sectionOf({ sectionId: m.sectionId } as Task, m.p) ? ` · ${m.p.sections!.find((s) => s.id === m.sectionId)!.name}` : ''}</span><button className="icon-btn" aria-label={`Stop showing on ${m.p.name}`} onClick={() => actions.updateTask(task.id, { mirrors: task.mirrors!.filter((x) => x.projectId !== m.projectId) }, `Off the ${m.p.name} board`)}><I.x /></button></div>)}
              <select id="f-mirror" value="" onChange={(e) => { const x = projects.find((y) => y.id === e.target.value); if (x) actions.updateTask(task.id, { mirrors: [...(task.mirrors || []), { projectId: x.id, sectionId: x.sections?.[0]?.id ?? null, order: Date.now() }] }, `Also on the ${x.name} board`); }}>
                <option value="">{mirrors.length ? 'Another board…' : 'Choose a board…'}</option>
                {others.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </div>
          </div>
        </>
      )}
    </>
  );
}
