import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { addDays, describeHabit, doneDates, formatDay, habitDue, habitStreak, habitWeek, isActive, MONTHS, onDay, toDate, WEEKDAYS, weekLabel, weekStart, type Habit } from '@margin/shared';
import { actions, useData } from '../data/store';
import { pushActive } from '../data/push';
import { I } from '../ui/icons';
import { Menu } from '../ui/Menu';

export function useHabits() {
  const { habits, habitDays, today } = useData();
  const done = useMemo(() => doneDates(habitDays), [habitDays]);
  return { live: habits.filter(isActive).sort((a, b) => a.order - b.order), all: habits, done, today };
}
const streakText = (h: Habit, done: Set<string> | undefined, today: string) => { const s = habitStreak(h, done, today); return s.count > 1 ? `${s.count} ${s.unit}s in a row` : ''; };

/** today's habits: above the tasks while some are left, one line below them once all are done */
export function TodayHabits({ when }: { when: 'open' | 'done' }) {
  const { live, done, today } = useHabits();
  const due = live.filter((h) => habitDue(h, done.get(h.id), today));
  const ticked = due.filter((h) => done.get(h.id)?.has(today)), left = due.filter((h) => !ticked.includes(h));
  if (!due.length || (when === 'open') !== left.length > 0) return null;
  const chip = (h: Habit) => { const on = ticked.includes(h); return <button key={h.id} className="habit-chip" aria-pressed={on} onClick={() => actions.markHabit(h.id, today, !on)}><span className="dot">{on && <I.check />}</span>{h.name}</button>; };
  if (when === 'done') return <details className="habits-done"><summary><I.habit width={17} height={17} /> Habits done · {due.length}</summary><div className="habit-row">{ticked.map(chip)}</div></details>;
  return (
    <section aria-label="Habits">
      <h2 className="group-title">Habits · {ticked.length} of {due.length}<Link to="/habits" className="act small">See all</Link></h2>
      <div className="habit-row">{due.map(chip)}</div>
    </section>
  );
}

export function HabitsPage() {
  const { live, all, done, today } = useHabits();
  const nav = useNavigate();
  const [name, setName] = useState('');
  const [from, setFrom] = useState(weekStart(today));
  const week = Array.from({ length: 7 }, (_, i) => addDays(from, i));
  const current = from === weekStart(today);
  const archived = all.filter((h) => h.archived && !h.deletedAt);
  const add = (n: string) => { if (n.trim()) { nav(`/habits/${actions.save('habit', null, { name: n.trim() })}`); setName(''); } };
  return (
    <div className="page">
      <header className="page-head"><h1>Habits</h1></header>
      <div className="week-nav">
        <button className="icon-btn" aria-label="Earlier week" onClick={() => setFrom(addDays(from, -7))}><I.back /></button>
        <span>{current ? 'This week' : weekLabel(from)}</span>
        <button className="icon-btn" aria-label="Later week" disabled={current} onClick={() => setFrom(addDays(from, 7))}><I.back style={{ transform: 'scaleX(-1)' }} /></button>
      </div>
      {live.map((h) => {
        const d = done.get(h.id), w = habitWeek(h, d, from);
        return (
          <div key={h.id} className="habit">
            <Link to={`/habits/${h.id}`} className="habit-name"><span className="title">{h.name}</span><span className="muted small">{w.done} of {w.target}{current && streakText(h, d, today) ? ` · ${streakText(h, d, today)}` : ''}</span></Link>
            <div className="habit-week">
              {week.map((x) => {
                const on = !!d?.has(x);
                return <button key={x} className={`day${onDay(h, x) ? '' : ' off'}${x === today ? ' now' : ''}`} aria-pressed={on} disabled={x > today} aria-label={`${h.name}, ${formatDay(x, today, { long: true })}`} onClick={() => actions.markHabit(h.id, x, !on)}><span>{WEEKDAYS[toDate(x).getUTCDay()][0]}</span><i>{on && <I.check />}</i></button>;
              })}
            </div>
          </div>
        );
      })}
      {!live.length && <p className="empty">Small things you want to do regularly, such as a run, stretching or reading.</p>}
      <div className="add-inline"><I.plus />
        <input value={name} placeholder="Add a habit" aria-label="Add a habit" enterKeyHint="done" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add(name)} />
        {name.trim() && <button className="btn primary" onClick={() => add(name)}>Add</button>}
      </div>
      {archived.length > 0 && <details><summary>Paused · {archived.length}</summary><div className="browse">{archived.map((h) => <Link key={h.id} to={`/habits/${h.id}`}>{h.name}</Link>)}</div></details>}
    </div>
  );
}

const ORDER = [1, 2, 3, 4, 5, 6, 0];
const WEEKS = 12;

export function HabitPage() {
  const { id = '' } = useParams();
  const { all, done, today } = useHabits();
  const nav = useNavigate();
  const [name, setName] = useState<string | null>(null);
  const h = all.find((x) => x.id === id && !x.deletedAt);
  if (!h) return <div className="page"><p className="empty">This habit isn’t here any more. <Link to="/habits">See all habits</Link></p></div>;
  const d = done.get(id);
  const set = (f: Partial<Habit>) => actions.save('habit', id, f);
  const s = habitStreak(h, d, today);
  const first = addDays(weekStart(today), -7 * (WEEKS - 1));
  const days = h.days.length ? h.days : ORDER;
  return (
    <div className="page tpl-page">
      <header className="page-head">
        <Link className="icon-btn" to="/habits" aria-label="All habits"><I.back /></Link><h1>{h.name}</h1><span className="spacer" />
        <Menu label="Habit options">
          <button onClick={() => set({ archived: !h.archived })}>{h.archived ? 'Start again' : 'Pause this habit'}</button>
          <button className="danger" onClick={() => { actions.remove('habit', id, h.name); nav('/habits'); }}>Move to Trash</button>
        </Menu>
      </header>
      {h.archived && <div className="notice info">Paused. Its history is kept, and it won’t show on Today.</div>}
      <p className="stat-line"><b>{s.count}</b> {s.unit}{s.count === 1 ? '' : 's'} in a row <span className="muted">· {d?.size || 0} in total</span></p>
      <div className="heat" role="group" aria-label={`Last ${WEEKS} weeks`}>
        {Array.from({ length: WEEKS }, (_, w) => {
          const start = addDays(first, w * 7), m = toDate(start);
          return (
            <div key={w}>
              <span className="muted">{w === 0 || m.getUTCDate() <= 7 ? MONTHS[m.getUTCMonth()].slice(0, 3) : ''}</span>
              {Array.from({ length: 7 }, (_, i) => {
                const x = addDays(start, i), on = !!d?.has(x);
                return <button key={x} className={onDay(h, x) ? '' : 'off'} aria-pressed={on} disabled={x > today} title={formatDay(x, today, { long: true })} aria-label={formatDay(x, today, { long: true })} onClick={() => actions.markHabit(id, x, !on)} />;
              })}
            </div>
          );
        })}
      </div>
      <div className="field"><label htmlFor="h-name">Name</label><input id="h-name" value={name ?? h.name} onChange={(e) => setName(e.target.value)} onBlur={() => { if (name?.trim() && name.trim() !== h.name) set({ name: name.trim() }); setName(null); }} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} /></div>
      <div className="field"><label htmlFor="h-kind">How often</label>
        <select id="h-kind" value={h.timesPerWeek ? 'times' : 'days'} onChange={(e) => set({ timesPerWeek: e.target.value === 'times' ? 3 : null })}><option value="days">On certain days</option><option value="times">A number of times a week</option></select>
      </div>
      {h.timesPerWeek ? (
        <div className="field"><label htmlFor="h-times">Times a week</label><select id="h-times" value={h.timesPerWeek} onChange={(e) => set({ timesPerWeek: Number(e.target.value) })}>{[1, 2, 3, 4, 5, 6, 7].map((n) => <option key={n}>{n}</option>)}</select></div>
      ) : (
        <div className="field"><span className="label">Days</span>
          <div className="toggles" role="group" aria-label="Days">{ORDER.map((x) => <button key={x} className="toggle" aria-pressed={days.includes(x)} onClick={() => { const next = days.includes(x) ? days.filter((y) => y !== x) : [...days, x]; if (next.length) set({ days: next }); }}>{WEEKDAYS[x].slice(0, 3)}</button>)}</div>
        </div>
      )}
      <div className="field"><label htmlFor="h-time">Remind me at</label>
        <div className="inline"><input id="h-time" type="time" value={h.time ?? ''} onChange={(e) => set({ time: e.target.value || null })} />{h.time && <button className="btn" onClick={() => set({ time: null })}>No reminder</button>}</div>
      </div>
      <p className="muted small">{describeHabit(h)}. {h.time ? `You’re only reminded if it isn’t ticked yet.${pushActive() ? '' : ' Turn on reminders in Settings to get them when Margin is closed.'}` : ''}</p>
    </div>
  );
}
