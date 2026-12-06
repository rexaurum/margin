import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  addDays, eventItems, filterTasks, formatDay, formatDuration, formatTime, fromMin, groupTasks, inboxView, markdownToBlocks, parseQuickAdd, reviewMarkdown, reviewWeek, todayView, weekLabel, weekStart, weekSummary, type Task,
} from '@margin/shared';
import { actions, settings, toast, useData } from '../data/store';
import { useEvents } from '../data/calendar';
import { I } from '../ui/icons';
import { InlineAdd, TaskList } from '../ui/tasks';
import { RescheduleBar } from './Lists';

const STEPS = ['Look back', 'Inbox', 'Overdue', 'Week ahead', 'Finish'];
const KEY = 'margin.review';
interface Draft { from: string; step: number; well: string; change: string }

export function ReviewPage() {
  const data = useData();
  const { tasks, projects, notes, today, tz } = data;
  const nav = useNavigate();
  const usual = reviewWeek(today);
  // a half-finished review is still there later
  const [d, setD] = useState<Draft>(() => {
    const blank = { from: usual, step: 0, well: '', change: '' };
    try { const s = JSON.parse(localStorage.getItem(KEY) || 'null') as Draft | null; return s && (s.from === usual || s.well || s.change) ? { ...blank, ...s } : blank; } catch { return blank; }
  });
  useEffect(() => { localStorage.setItem(KEY, JSON.stringify(d)); }, [d]);
  const set = (f: Partial<Draft>) => { setD({ ...d, ...f }); if ('step' in f) document.querySelector('.main')?.scrollTo(0, 0); };

  const archived = useMemo(() => new Set(projects.filter((p) => p.archived).map((p) => p.id)), [projects]);
  const pm = new Map(projects.map((p) => [p.id, p]));
  const s = useMemo(() => weekSummary(data, d.from, tz), [data.tasks, data.habits, data.habitDays, data.focus, d.from, tz]);
  const inbox = inboxView(tasks);
  const tv = todayView(tasks, today, archived, tz);
  const overdue = [...tv.overdue, ...tv.missed];
  const start = addDays(d.from, 7) < today ? today : addDays(d.from, 7);
  const end = addDays(weekStart(start), 6);
  const ahead = filterTasks(tasks, {}, today, archived).filter((t) => { const x = t.date || t.deadline; return !!x && x >= start && x <= end; });
  const { events } = useEvents(start, end);
  const ev = eventItems(events, start, end, tz).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.startMin ?? -1) - (b.startMin ?? -1)));
  const loose = filterTasks(tasks, { when: 'none', sort: 'priority' }, today, archived).slice(0, 15);
  const matters = [...ahead, ...loose].filter((t) => t.priority === 1);
  const last = notes.filter((n) => !n.deletedAt && n.tags.includes('weekly-review')).sort((a, b) => (b.createdAt > a.createdAt ? 1 : -1))[0];
  const planned = tasks.some((t) => !t.deletedAt && !t.completedAt && t.recurrence && /weekly review/i.test(t.title));

  const star = (t: Task) => (
    <button className="icon-btn star" aria-pressed={t.priority === 1} aria-label={`${t.priority === 1 ? 'Remove P1 from' : 'Make P1:'} “${t.title}”`} onClick={() => actions.updateTask(t.id, { priority: t.priority === 1 ? 4 : 1 })}><I.star /></button>
  );
  const finish = () => {
    const base = `Weekly review ${weekLabel(d.from)}`;
    const used = new Set(notes.filter((n) => !n.deletedAt).map((n) => n.title));
    let title = base;
    for (let i = 2; used.has(title); i++) title = `${base} (${i})`;
    const id = actions.createNote({ title, tags: ['weekly-review'], blocks: markdownToBlocks(reviewMarkdown(s, projects, { well: d.well, change: d.change, focusOn: matters.map((t) => t.title) })).blocks });
    localStorage.removeItem(KEY);
    setD({ from: usual, step: 0, well: '', change: '' });
    toast('Review saved as a note');
    nav(`/notes/${id}`);
  };

  const pages: ReactNode[] = [
    <>
      <div className="week-nav">
        <button className="icon-btn" aria-label="Earlier week" onClick={() => set({ from: addDays(d.from, -7) })}><I.back /></button>
        <span>{weekLabel(d.from)}</span>
        <button className="icon-btn" aria-label="Later week" disabled={d.from >= weekStart(today)} onClick={() => set({ from: addDays(d.from, 7) })}><I.back style={{ transform: 'scaleX(-1)' }} /></button>
      </div>
      <div className="stats">
        <div><b>{s.completed.length}</b><span>finished</span></div>
        <div><b>{s.focusTotal ? formatDuration(s.focusTotal) : '0'}</b><span>focused</span></div>
        {s.habits.length > 0 && <div><b>{s.habits.filter((h) => h.done >= h.target).length} of {s.habits.length}</b><span>habits kept</span></div>}
      </div>
      {s.habits.length > 0 && <ul className="plain">{s.habits.map((h) => <li key={h.habit.id}><span>{h.habit.name}</span><span className="muted">{h.done} of {h.target}</span></li>)}</ul>}
      {groupTasks(s.completed, 'project', today, projects).map((g) => <section key={g.key}><h2 className="group-title">{g.title} · {g.tasks.length}</h2><TaskList tasks={g.tasks} today={today} projects={pm} showProject={false} /></section>)}
      {!s.completed.length && <p className="muted">No tasks were ticked off that week.</p>}
      {last && <p className="muted small">Last review: <Link to={`/notes/${last.id}`}>{last.title}</Link></p>}
    </>,
    <>
      <p className="muted">{inbox.length ? 'Open each one to give it a date or a project, or tick it if it’s done.' : 'Your Inbox is empty.'}</p>
      <TaskList tasks={inbox} today={today} projects={pm} showProject={false} />
    </>,
    <>
      <p className="muted">{overdue.length ? 'Move these to a day you’ll really do them, or open one to change or delete it.' : 'Nothing is overdue.'}</p>
      {overdue.length > 0 && <RescheduleBar ids={overdue.map((t) => t.id)} today={today} />}
      <TaskList tasks={overdue} today={today} projects={pm} action={(t) => <button className="btn row-act" aria-label={`Move “${t.title}” to today`} onClick={() => actions.reschedule([t.id], today, 'today')}>Today</button>} />
    </>,
    <>
      <p className="muted">{formatDay(start, today)} to {formatDay(end, today)}. Star up to three things that matter most. That makes them P1.</p>
      <InlineAdd defaults={{ date: start }} placeholder={`Add a task for ${formatDay(start, today).toLowerCase() === 'today' ? 'today' : formatDay(start, today)}`} projects={projects} />
      {groupTasks(ahead, 'date', today, projects).map((g) => <section key={g.key}><h2 className="group-title">{g.title}</h2><TaskList tasks={g.tasks} today={today} projects={pm} action={star} /></section>)}
      {ev.length > 0 && <><h2 className="group-title">In your calendar</h2><ul className="plain">{ev.map((e) => <li key={e.key}><span>{e.event.title}</span><span className="muted">{formatDay(e.date, today)}{e.startMin == null ? '' : ` ${formatTime(fromMin(e.startMin))}`}</span></li>)}</ul></>}
      {loose.length > 0 && <><h2 className="group-title">No date yet</h2><TaskList tasks={loose} today={today} projects={pm} action={star} /></>}
    </>,
    <>
      {matters.length > 0 && <><h2 className="group-title">What matters next</h2><ul className="plain">{matters.map((t) => <li key={t.id}><span>{t.title}</span><span className="muted">{t.date ? formatDay(t.date, today) : ''}</span></li>)}</ul></>}
      <label className="review-q" htmlFor="rv-well">What went well?</label>
      <textarea id="rv-well" rows={3} value={d.well} onChange={(e) => set({ well: e.target.value })} />
      <label className="review-q" htmlFor="rv-change">What would you change?</label>
      <textarea id="rv-change" rows={3} value={d.change} onChange={(e) => set({ change: e.target.value })} />
      <p className="muted small">Saving creates a note with these answers and the week’s numbers.</p>
      {!planned && <button className="btn" onClick={() => { const p = parseQuickAdd('x every Sunday at 5pm', { today, locale: settings.locale, projects: [] }); actions.createTask({ title: 'Weekly review', date: p.date, time: p.time, recurrence: p.recurrence }); toast('Added a task for Sundays at 5pm'); }}>Remind me on Sundays at 5pm</button>}
    </>,
  ];
  const step = Math.min(d.step, STEPS.length - 1);
  return (
    <div className="page filter-edit">
      <header className="page-head"><h1>{STEPS[step]}</h1><div className="sub">Weekly review · {step + 1} of {STEPS.length}</div></header>
      <div className="steps" role="group" aria-label="Steps">{STEPS.map((n, i) => <button key={n} aria-label={n} aria-current={i === step ? 'step' : undefined} className={i <= step ? 'on' : ''} onClick={() => set({ step: i })} />)}</div>
      {pages[step]}
      <div className="row save-bar">
        {step > 0 && <button className="btn" onClick={() => set({ step: step - 1 })}>Back</button>}
        <span style={{ flex: 1 }} />
        {step < STEPS.length - 1 ? <button className="btn primary" onClick={() => set({ step: step + 1 })}>Next: {STEPS[step + 1]}</button> : <button className="btn primary" onClick={finish}>Save review</button>}
      </div>
    </div>
  );
}
