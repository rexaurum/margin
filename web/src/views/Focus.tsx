import { useEffect, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { addDays, filterTasks, formatDay, formatDuration, newOp, toDate, WEEKDAYS, type FocusSession } from '@margin/shared';
import { actions, dispatch, getTask, toast, useData } from '../data/store';
import { focus, leftOf, setPrefs, useFocus, usePrefs } from '../data/focus';
import { pushActive } from '../data/push';
import { I } from '../ui/icons';

const clock = (ms: number) => { const s = Math.ceil(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
function useSecond(on: boolean) {
  const [, tick] = useState(0);
  useEffect(() => { if (!on) return; const i = setInterval(() => tick((n) => n + 1), 500); return () => clearInterval(i); }, [on]);
}

/** shown at the top of every other page while a session runs */
export function FocusBar() {
  const s = useFocus();
  const loc = useLocation();
  useSecond(!!s?.endsAt);
  if (!s || loc.pathname === '/focus') return null;
  return (
    <Link to="/focus" className={`focus-bar ${s.phase}`} aria-label="Open the focus timer">
      <b>{clock(leftOf(s))}</b> <span>{s.phase === 'break' ? 'Break' : (s.taskId && getTask(s.taskId)?.title) || 'Focus'}{s.endsAt ? '' : ' (paused)'}</span>
    </Link>
  );
}

export function FocusPage() {
  const { tasks, projects, today, focus: sessions } = useData();
  const [params] = useSearchParams();
  const s = useFocus();
  const prefs = usePrefs();
  useSecond(!!s?.endsAt);
  const [pick, setPick] = useState(params.get('for') || '');
  const [custom, setCustom] = useState(false);
  const archived = new Set(projects.filter((p) => p.archived).map((p) => p.id));
  const open = filterTasks(tasks, { sort: 'date' }, today, archived);
  const now = open.filter((t) => (t.date && t.date <= today) || t.deadline === today);
  const rest = open.filter((t) => !now.includes(t)).slice(0, 200);
  const live = sessions.filter((f) => !f.deletedAt);
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
  const mins = days.map((d) => live.filter((f) => f.date === d).reduce((a, f) => a + f.minutes, 0));
  const max = Math.max(60, ...mins);
  const todays = live.filter((f) => f.date === today).sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));
  const left = s ? leftOf(s) : prefs.work * 60_000;
  const part = s ? 1 - left / s.total : 0;
  const task = s?.taskId ? getTask(s.taskId) : undefined;
  const R = 92, C = 2 * Math.PI * R;
  const presets: [number, number][] = [[25, 5], [50, 10], [15, 3]];
  const preset = presets.some(([w, r]) => w === prefs.work && r === prefs.rest);
  return (
    <div className="page focus-page">
      <header className="page-head"><h1>Focus</h1><div className="sub">{mins[6] ? `${formatDuration(mins[6])} today` : 'Nothing yet today'}</div></header>
      <div className={`focus-dial ${s?.phase ?? ''}`}>
        <svg viewBox="0 0 200 200" aria-hidden><circle cx="100" cy="100" r={R} /><circle cx="100" cy="100" r={R} className="on" strokeDasharray={C} strokeDashoffset={C * (1 - part)} transform="rotate(-90 100 100)" /></svg>
        <div className="mid"><div className="time" role="timer" aria-label="Time left">{clock(left)}</div><div className="muted small">{!s ? 'Ready' : s.endsAt ? (s.phase === 'work' ? 'Focusing' : 'Break') : 'Paused'}</div></div>
      </div>
      {s ? (
        <>
          <p className="focus-task">{s.phase === 'break' ? 'Rest your eyes and stretch.' : task?.title || 'No task chosen'}</p>
          <div className="row" style={{ justifyContent: 'center' }}>
            {s.endsAt ? <button className="btn" onClick={focus.pause}>Pause</button> : <button className="btn primary" onClick={focus.resume}>Resume</button>}
            {s.phase === 'work'
              ? <button className="btn" onClick={focus.stop}>Stop and save time</button>
              : <button className="btn primary" onClick={() => focus.start(s.taskId && !task?.completedAt ? s.taskId : null, s.round)}>Skip the break</button>}
            {s.phase === 'work' && task && !task.completedAt && <button className="btn" onClick={() => { const id = task.id; focus.stop(); actions.complete(id); }}>Finish the task</button>}
            {s.phase === 'break' && <button className="btn" onClick={focus.stop}>End</button>}
          </div>
        </>
      ) : (
        <div className="focus-setup">
          <label htmlFor="fo-task" className="small muted">Working on</label>
          <select id="fo-task" value={open.some((t) => t.id === pick) ? pick : ''} onChange={(e) => setPick(e.target.value)}>
            <option value="">No particular task</option>
            {now.length > 0 && <optgroup label="Today">{now.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</optgroup>}
            {rest.length > 0 && <optgroup label="Later">{rest.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</optgroup>}
          </select>
          <div className="toggles" role="group" aria-label="Session length">
            {presets.map(([w, r]) => <button key={w} className="toggle" aria-pressed={!custom && prefs.work === w && prefs.rest === r} onClick={() => { setCustom(false); setPrefs({ work: w, rest: r }); }}>{w} min, {r} break</button>)}
            <button className="toggle" aria-pressed={custom || !preset} onClick={() => setCustom(true)}>Custom</button>
          </div>
          {(custom || !preset) && (
            <div className="row small">
              <label>Focus <input type="number" min={1} max={180} value={prefs.work} aria-label="Focus minutes" onChange={(e) => setPrefs({ work: Math.max(1, Math.min(180, Math.round(Number(e.target.value)) || 1)) })} /> min</label>
              <label>Break <input type="number" min={0} max={60} value={prefs.rest} aria-label="Break minutes" onChange={(e) => setPrefs({ rest: Math.max(0, Math.min(60, Math.round(Number(e.target.value)) || 0)) })} /> min</label>
            </div>
          )}
          <button className="btn primary big" onClick={() => focus.start(open.some((t) => t.id === pick) ? pick : null)}>Start</button>
          {!pushActive() && <p className="muted small">Turn on reminders in <Link to="/settings">Settings</Link> to hear when a session ends with your phone locked.</p>}
        </div>
      )}
      <h2 className="group-title">Last 7 days</h2>
      <div className="bars" role="img" aria-label={days.map((d, i) => `${WEEKDAYS[toDate(d).getUTCDay()]} ${mins[i]} minutes`).join(', ')}>
        {days.map((d, i) => <div key={d}><span>{mins[i] ? formatDuration(mins[i]) : ''}</span><i style={{ height: `${(mins[i] / max) * 72}px`, background: mins[i] ? undefined : 'var(--divider)' }} /><b>{d === today ? 'Today' : WEEKDAYS[toDate(d).getUTCDay()].slice(0, 3)}</b></div>)}
      </div>
      {todays.length > 0 && (
        <>
          <h2 className="group-title">{formatDay(today, today)}</h2>
          <ul className="tasks">{todays.map((f) => <Session key={f.id} f={f} />)}</ul>
        </>
      )}
    </div>
  );
}

function Session({ f }: { f: FocusSession }) {
  const name = (f.taskId && getTask(f.taskId)?.title) || f.title || 'No particular task';
  return (
    <li className="task">
      <div className="body"><div className="title">{name}</div><div className="meta">{new Date(f.startedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · {formatDuration(f.minutes)}</div></div>
      <button className="icon-btn" aria-label={`Remove ${f.minutes} minutes on ${name}`} onClick={() => { dispatch(newOp('delete', { kind: 'focus', id: f.id })); toast(`Removed ${formatDuration(f.minutes)}`, () => dispatch(newOp('restore', { kind: 'focus', id: f.id }))); }}><I.x /></button>
    </li>
  );
}
