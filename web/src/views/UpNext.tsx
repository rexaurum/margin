import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatDuration, sortTasks, type Project, type Task } from '@margin/shared';
import { actions } from '../data/store';
import { focus, useFocus } from '../data/focus';
import { I } from '../ui/icons';
import { Menu } from '../ui/Menu';
import { Check, TaskMeta, useSelection } from '../ui/tasks';

/** the one task chosen to do next, or a quiet way to choose one */
export function UpNext({ next, open, today, projects }: { next?: Task; open: Task[]; today: string; projects: Map<string, Project> }) {
  const [picking, setPicking] = useState(false);
  const running = useFocus();
  const nav = useNavigate();
  const sel = useSelection();
  const list = open.filter((t) => t.id !== next?.id);
  if (picking && list.length) {
    // what's late or important comes first
    const late = (t: Task) => Number(!((t.deadline && t.deadline <= today) || (t.date && t.date < today)));
    return (
      <section className="up-next" aria-label="Choose what’s next">
        <div className="k">What will you do next?</div>
        {[...list].sort((a, b) => late(a) - late(b) || a.priority - b.priority || sortTasks(a, b)).slice(0, 8).map((t) => <button key={t.id} className="pick" onClick={() => { actions.setNext(t.id); setPicking(false); }}>{t.title || 'Untitled'}{t.priority < 4 && <span className={`prio p${t.priority}`}>P{t.priority}</span>}</button>)}
        <div className="row"><button className="btn" onClick={() => setPicking(false)}>Cancel</button></div>
      </section>
    );
  }
  if (!next) return list.length > 1 ? <button className="btn ghost choose-next" onClick={() => setPicking(true)}><I.star width={17} height={17} /> Choose what’s next</button> : null;
  const mine = running?.phase === 'work' && running.taskId === next.id;
  return (
    <section className="up-next" aria-label="Up next">
      <div className="k">Up next<Menu label="Up next options"><button onClick={() => actions.setNext(null)}>Take off Up next</button></Menu></div>
      <div className="what">
        <Check task={next} onToggle={() => actions.complete(next.id)} />
        <button className="body" onClick={() => sel.open(next.id)}><span className="title">{next.title || 'Untitled'}</span><TaskMeta task={next} today={today} projects={projects} />{!next.time && next.estimateMin ? <span className="muted small">About {formatDuration(next.estimateMin)}</span> : null}</button>
      </div>
      <div className="row">
        <button className="btn primary" onClick={() => { if (!mine) focus.start(next.id); nav('/focus'); }}>{mine ? 'Open the timer' : 'Start focus'}</button>
        {list.length > 0 && <button className="btn ghost" onClick={() => setPicking(true)}>Choose another</button>}
      </div>
    </section>
  );
}
