import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { addDays, eventItems, findSlots, formatDay, formatDuration, formatTime, fromMin, taskItems, type Slot, type Task } from '@margin/shared';
import { actions, useData } from '../data/store';
import { useEvents } from '../data/calendar';
import { I } from './icons';

const KEY = 'margin.hours';
const LOOK = 14;
const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** offers free slots for a task; one tap books it, with undo */
export function FindTime({ task, onClose }: { task: Task; onClose: () => void }) {
  const { tasks, projects, today, tz } = useData();
  const [dur, setDur] = useState(task.durationMin || task.estimateMin || 0);
  const [from, setFrom] = useState(task.date && task.date > today ? task.date : today);
  const [more, setMore] = useState(3);
  const [hours, setHoursState] = useState<{ from: string; to: string }>(() => { try { return { from: '08:00', to: '21:00', ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { from: '08:00', to: '21:00' }; } });
  const setHours = (h: Partial<typeof hours>) => { const n = { ...hours, ...h }; if (n.from && n.to) { setHoursState(n); localStorage.setItem(KEY, JSON.stringify(n)); } };
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(i); }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [onClose]);
  const to = addDays(from, LOOK - 1);
  const { events, calendars, state } = useEvents(from, to);
  const archived = new Set(projects.filter((p) => p.archived).map((p) => p.id));
  const busy = [...eventItems(events, from, to, tz), ...taskItems(tasks.filter((t) => !t.completedAt), from, to, tz, archived).filter((i) => i.task.id !== task.id || i.future)];
  const wrong = min(hours.to) <= min(hours.from);
  const slots = dur && !wrong && state !== 'loading' ? findSlots(busy, { duration: dur, from, days: LOOK, start: min(hours.from), end: min(hours.to), tz, now, count: more }) : [];
  const book = (s: Slot) => {
    actions.schedule(task.id, { date: s.date, time: fromMin(s.startMin), ...(task.durationMin === dur ? {} : { durationMin: dur }) }, `Booked for ${formatDay(s.date, today)} ${formatTime(fromMin(s.startMin))}`);
    onClose();
  };
  const stale = state === 'old' || calendars.some((c) => c.error);
  const when = (iso: string) => { const d = new Date(iso); return d.toLocaleString([], { ...(d.toDateString() === new Date(now).toDateString() ? {} : { day: 'numeric', month: 'short' }), hour: 'numeric', minute: '2-digit' }); };
  const checked = calendars.map((c) => c.fetchedAt).filter((x): x is string => !!x).sort()[0];
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet find-time" role="dialog" aria-modal="true" aria-label="Find time">
        <h2>Find time</h2>
        <p className="muted" style={{ margin: '-6px 0 12px' }}>{task.title}</p>
        <div className="toggles" role="group" aria-label="How long">
          {[...new Set([15, 30, 45, 60, 90, 120, ...(dur ? [dur] : [])])].sort((a, b) => a - b).map((m) => <button key={m} className="toggle" aria-pressed={dur === m} onClick={() => setDur(m)}>{formatDuration(m)}</button>)}
        </div>
        {!dur && <p className="muted">How long will it take?</p>}
        {dur > 0 && (
          <>
            <div className="row find-when">
              <label>From <input type="date" aria-label="Look from" min={today} value={from} onChange={(e) => { if (e.target.value >= today) { setFrom(e.target.value); setMore(3); } }} /></label>
              <label className="between">Between <input type="time" aria-label="Not before" value={hours.from} onChange={(e) => setHours({ from: e.target.value })} /> and <input type="time" aria-label="Not after" value={hours.to} onChange={(e) => setHours({ to: e.target.value })} /></label>
            </div>
            {wrong && <p className="notice">The second time needs to be later than the first.</p>}
            <div className="slots">
              {slots.map((s) => (
                <button key={s.date + s.startMin} className="slot" onClick={() => book(s)}>
                  <I.clock width={18} height={18} /><span><b>{formatDay(s.date, today)}</b> {formatTime(fromMin(s.startMin))} to {formatTime(fromMin(s.endMin % 1440))}</span>
                  {task.deadline && s.date > task.deadline && <span className="late small">After the deadline</span>}
                </button>
              ))}
            </div>
            {!slots.length && !wrong && state !== 'loading' && <p className="muted">Nothing that long is free in the next two weeks. Try a shorter time or wider hours.</p>}
            {slots.length >= more && <button className="btn ghost" onClick={() => setMore(more + 3)}>More times</button>}
            <p className="muted small">
              {state === 'none' || (state === 'ok' && !calendars.length) ? <>Only your Margin tasks are checked. <Link to="/settings#calendars" onClick={onClose}>Connect a calendar</Link></>
                : state === 'loading' ? 'Checking your calendar…'
                : stale ? <span className="late">Your calendar couldn’t be reached, so some events may be missing.</span>
                : `Around your tasks and calendar${checked ? `, last checked ${when(checked)}` : ''}. All-day events don’t block time.`}
              {task.deadline && ' Your deadline stays the same.'}
            </p>
          </>
        )}
        <div className="sheet-foot"><span className="spacer" /><button className="btn" onClick={onClose}>Close</button></div>
      </div>
    </div>
  );
}
