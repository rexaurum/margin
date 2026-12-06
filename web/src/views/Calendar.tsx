import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as RPointerEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  addDays, addMonths, DEFAULT_BLOCK_MIN, eventItems, formatDay, formatTime, fromMin, instantToLocal, isOpen, layoutDay, localToInstant, MONTHS, taskItems, toDate, WEEKDAYS,
  type CalItem, type EventItem, type Task, type TaskItem,
} from '@margin/shared';
import { actions, getTask, settings, useData } from '../data/store';
import { useEvents } from '../data/calendar';
import { account } from '../data/sync';
import { I } from '../ui/icons';
import { InlineAdd, useSelection } from '../ui/tasks';

type Mode = 'day' | '3day' | 'week' | 'month';
const HOUR = 48; // px
const SNAP = 15;
const HOLD_MS = 300; // touch: hold to pick up, so a swipe still scrolls

const monday = (d: string) => addDays(d, -((toDate(d).getUTCDay() + 6) % 7));
const snap = (m: number) => Math.round(m / SNAP) * SNAP;
const clock = (m: number) => formatTime(fromMin(m % 1440));
export const calColor = (n: number) => ({ '--cal': `var(--cal-${n % 6})` }) as CSSProperties;

interface Drop { zone: 'grid' | 'allday' | 'month' | 'tray'; date: string | null; startMin: number | null; dur: number }
interface Drag { id: string; title: string; resize: boolean; x: number; y: number; drop: Drop | null }

export function CalendarPage() {
  const { tasks, projects, today, tz } = useData();
  const [mode, setModeState] = useState<Mode>(() => (localStorage.getItem('margin.calMode') as Mode) || (innerWidth < 700 ? '3day' : 'week'));
  const [cursor, setCursor] = useState(today);
  const [event, setEvent] = useState<EventItem | null>(null);
  const [adding, setAdding] = useState<{ date: string; startMin: number } | null>(null);
  const [tip, setTip] = useState(() => !localStorage.getItem('margin.calTip'));
  const sel = useSelection();
  const setMode = (m: Mode) => { localStorage.setItem('margin.calMode', m); setModeState(m); };

  const first = mode === 'week' ? monday(cursor) : mode === 'month' ? monday(cursor.slice(0, 8) + '01') : cursor;
  const count = { day: 1, '3day': 3, week: 7, month: 42 }[mode];
  const days = useMemo(() => Array.from({ length: count }, (_, i) => addDays(first, i)), [first, count]);
  const last = days[days.length - 1];
  const { events, calendars } = useEvents(first, last);
  const colors = new Map(calendars.map((c) => [c.id, c]));
  const archived = useMemo(() => new Set(projects.filter((p) => p.archived).map((p) => p.id)), [projects]);
  const items = useMemo(() => {
    const m = new Map<string, CalItem[]>(days.map((d) => [d, []]));
    for (const i of eventItems(events, first, last, tz)) m.get(i.date)!.push(i);
    for (const i of taskItems(tasks, first, last, tz, archived)) m.get(i.date)!.push(i);
    for (const l of m.values()) l.sort((a, b) => (a.startMin ?? -1) - (b.startMin ?? -1));
    return m;
  }, [tasks, events, first, last, tz, archived, days]);
  const tray = useMemo(() => tasks.filter((t) => isOpen(t) && !t.parentId && !(t.projectId && archived.has(t.projectId)) && (t.date ? t.date < today : !t.deadline))
    .sort((a, b) => Number(!a.date) - Number(!b.date) || a.priority - b.priority || a.order - b.order), [tasks, archived, today]);

  const move = (n: number) => setCursor(mode === 'month' ? addMonths(cursor.slice(0, 8) + '01', n) : addDays(cursor, n * count));
  const { drag, startDrag, rootRef, scrollRef, swallowClick } = useDrag();

  const open = (i: CalItem) => {
    if (swallowClick()) return;
    if (i.kind === 'task') sel.open(i.task.id);
    else setEvent(i);
  };
  // keyboard alternative to dragging
  const onKey = (i: TaskItem) => (e: KeyboardEvent) => {
    if (!e.altKey || i.future || i.task.completedAt) return;
    const day = { ArrowLeft: -1, ArrowRight: 1 }[e.key] ?? 0;
    const min = i.startMin == null ? 0 : { ArrowUp: -SNAP, ArrowDown: SNAP }[e.key] ?? 0;
    if (!day && !min) return;
    e.preventDefault();
    place(i.task.id, { zone: 'grid', date: addDays(i.date, day), startMin: i.startMin == null ? null : Math.max(0, Math.min(1440 - SNAP, i.startMin + min)), dur: 0 }, false);
  };

  const t = toDate(mode === 'month' ? cursor : first);
  const title = `${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}`;
  const shared = { items, today, colors, drag, startDrag, open, onKey };

  return (
    <div className={`cal${drag ? ' dragging' : ''}`} ref={rootRef}>
      <header className="cal-head">
        <h1>{title}</h1>
        <div className="cal-nav">
          <button className="icon-btn" aria-label="Earlier" onClick={() => move(-1)}><I.back /></button>
          <button className="btn" onClick={() => setCursor(today)}>Today</button>
          <button className="icon-btn" aria-label="Later" onClick={() => move(1)}><I.back style={{ transform: 'scaleX(-1)' }} /></button>
        </div>
        <div className="seg" role="group" aria-label="Calendar view">
          {([['day', 'Day'], ['3day', '3 days'], ['week', 'Week'], ['month', 'Month']] as [Mode, string][]).map(([m, l]) => <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)}>{l}</button>)}
        </div>
      </header>

      {!calendars.length && tip && (
        <div className="cal-tip small">
          <Link to="/settings#calendars">{account.token ? 'Show your Google, Outlook or iCloud calendar here' : 'Sign in to add your other calendars'}</Link>
          <button className="icon-btn" aria-label="Hide this tip" onClick={() => { localStorage.setItem('margin.calTip', '1'); setTip(false); }}><I.x /></button>
        </div>
      )}
      {mode === 'month'
        ? <MonthGrid {...shared} days={days} month={cursor.slice(0, 7)} onDay={(d) => { if (!swallowClick()) { setCursor(d); setMode('day'); } }} />
        : <TimeGrid {...shared} days={days} tz={tz} scrollRef={scrollRef} onSlot={(date, startMin) => { if (!swallowClick()) setAdding({ date, startMin }); }} />}

      <section className={`cal-tray${drag?.drop?.zone === 'tray' ? ' over' : ''}`} data-zone="tray" aria-label="Tasks to schedule">
        <div className="small muted">{tray.length ? `To schedule · ${tray.length}` : 'Nothing waiting to be scheduled.'}{tray.length > 0 && <span className="hint"> · hold, then drag onto the calendar</span>}</div>
        {tray.length > 0 && (
          <div className="cal-chips">
            {tray.map((x) => (
              <button key={x.id} className={`cal-chip p${x.priority}`} onPointerDown={(e) => startDrag(e, x, 0)} onClick={() => { if (!swallowClick()) sel.open(x.id); }}>
                {x.title || 'Untitled'}{x.date && <span className="late"> {formatDay(x.date, today)}</span>}
              </button>
            ))}
          </div>
        )}
      </section>

      {drag && <div className="cal-ghost" style={{ left: drag.x, top: drag.y }}>{drag.title}<b>{describe(drag, today)}</b></div>}

      {adding && (
        <Sheet label="New task" onClose={() => setAdding(null)}>
          <div className="muted small">{formatDay(adding.date, today, { long: true })}, {clock(adding.startMin)}</div>
          <InlineAdd autoFocus projects={projects} placeholder="What needs doing?" defaults={{ date: adding.date, time: fromMin(adding.startMin) }} onDone={() => setAdding(null)} />
        </Sheet>
      )}
      {event && (
        <Sheet label="Event" onClose={() => setEvent(null)}>
          <h2 style={{ margin: 0 }}>{event.event.title}</h2>
          <div>{event.event.allDay || event.startMin == null ? `${formatDay(event.date, today, { long: true })}, all day` : span(event, tz, today)}</div>
          {event.event.location && <div className="muted">{event.event.location}</div>}
          <div className="muted small">From {colors.get(event.event.calendarId)?.name || 'your calendar'}. Change it there; Margin only shows it.</div>
        </Sheet>
      )}
    </div>
  );
}

function span(i: EventItem, tz: string, today: string) {
  const a = instantToLocal(i.event.start!, tz), b = instantToLocal(i.event.end!, tz);
  return `${formatDay(a.date, today, { long: true })}, ${formatTime(a.time)} to ${a.date === b.date ? '' : `${formatDay(b.date, today)} `}${formatTime(b.time)}`;
}
function describe(d: Drag, today: string) {
  const p = d.drop;
  if (!p) return 'Let go to cancel';
  if (p.zone === 'tray') return 'Take off the calendar';
  const day = formatDay(p.date!, today);
  if (p.startMin == null) return day;
  return d.resize ? `${clock(p.startMin)} to ${clock(p.startMin + p.dur)}` : `${day} ${clock(p.startMin)}`;
}

function Sheet({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const k = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="cal-scrim" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="cal-sheet" role="dialog" aria-modal="true" aria-label={label}>
        <button className="icon-btn close" aria-label="Close" onClick={onClose}><I.x /></button>
        {children}
      </div>
    </div>
  );
}

// --- views --------------------------------------------------------------------
interface ViewProps {
  days: string[]; items: Map<string, CalItem[]>; today: string; colors: Map<string, { color: number; name: string }>; drag: Drag | null;
  startDrag: StartDrag; open: (i: CalItem) => void; onKey: (i: TaskItem) => (e: KeyboardEvent) => void;
}
const movable = (i: CalItem): i is TaskItem => i.kind === 'task' && !i.future && !i.task.completedAt;
const titleOf = (i: CalItem) => (i.kind === 'task' ? i.task.title : i.event.title) || 'Untitled';
function look(i: CalItem, colors: ViewProps['colors'], drag: Drag | null) {
  if (i.kind === 'event') return { className: 'event', style: calColor(colors.get(i.event.calendarId)?.color ?? 0) };
  return { className: `task-b p${i.task.priority}${i.future ? ' future' : ''}${i.task.completedAt ? ' done' : ''}${drag?.id === i.task.id && !i.future ? ' lifted' : ''}`, style: {} as CSSProperties };
}

function Chip({ i, colors, drag, startDrag, open, onKey }: Pick<ViewProps, 'colors' | 'drag' | 'startDrag' | 'open' | 'onKey'> & { i: CalItem }) {
  const l = look(i, colors, drag);
  return (
    <button className={`cal-mini ${l.className}`} style={l.style} title={titleOf(i)} onClick={(e) => { e.stopPropagation(); open(i); }}
      onPointerDown={movable(i) ? (e) => startDrag(e, i.task, 0) : undefined} onKeyDown={i.kind === 'task' ? onKey(i) : undefined}>
      {titleOf(i)}
    </button>
  );
}

function TimeGrid({ days, items, today, tz, colors, drag, startDrag, open, onKey, scrollRef, onSlot }: ViewProps & { tz: string; scrollRef: React.RefObject<HTMLDivElement>; onSlot: (d: string, m: number) => void }) {
  const [now, setNow] = useState(() => instantToLocal(Date.now(), tz));
  useEffect(() => { const i = setInterval(() => setNow(instantToLocal(Date.now(), tz)), 30_000); return () => clearInterval(i); }, [tz]);
  const nowMin = Number(now.time.slice(0, 2)) * 60 + Number(now.time.slice(3));
  useLayoutEffect(() => { // start at the current time today, otherwise the morning
    if (scrollRef.current) scrollRef.current.scrollTop = Math.max(0, (Math.min(days.includes(today) ? nowMin - 90 : 450, 1000) / 60) * HOUR);
  }, [days.length]);
  const pressed = useRef<EventTarget | null>(null); // a tap must start on empty space too
  const grid = { gridTemplateColumns: `44px repeat(${days.length}, minmax(0, 1fr))` };
  const p = drag?.drop;
  return (
    <div className="cal-scroll" ref={scrollRef}>
      <div className="cal-top" style={grid}>
        <span />
        {days.map((d) => (
          <div key={d} className={`cal-dayhead${d === today ? ' now' : ''}`}><span>{WEEKDAYS[toDate(d).getUTCDay()].slice(0, 3)}</span><b>{toDate(d).getUTCDate()}</b></div>
        ))}
        <span className="cal-hour" style={{ position: 'static' }}>all day</span>
        {days.map((d) => (
          <div key={d} className={`cal-allday${p?.zone === 'allday' && p.date === d ? ' over' : ''}`} data-zone="allday" data-date={d}>
            {items.get(d)!.filter((i) => i.startMin == null).map((i) => <Chip key={i.key} i={i} {...{ colors, drag, startDrag, open, onKey }} />)}
          </div>
        ))}
      </div>
      <div className="cal-body" style={{ ...grid, height: 24 * HOUR }}>
        <div className="cal-hours" aria-hidden>{Array.from({ length: 23 }, (_, h) => <span key={h} className="cal-hour" style={{ top: (h + 1) * HOUR }}>{formatTime(fromMin((h + 1) * 60))}</span>)}</div>
        {days.map((d) => {
          const timed = items.get(d)!.filter((i) => i.startMin != null);
          const cols = layoutDay(timed);
          return (
            <div key={d} className="cal-col" data-zone="grid" data-date={d} role="group" aria-label={formatDay(d, today, { long: true })}
              onPointerDown={(e) => { pressed.current = e.target; }}
              onClick={(e) => { if (e.target === e.currentTarget && pressed.current === e.target) onSlot(d, Math.min(1410, Math.floor((e.clientY - e.currentTarget.getBoundingClientRect().top) / HOUR * 2) * 30)); }}>
              {d === now.date && <div className="cal-now" style={{ top: (nowMin / 60) * HOUR }} />}
              {timed.map((i) => {
                const c = cols.get(i.key)!;
                const l = look(i, colors, drag);
                const h = ((i.endMin - i.startMin!) / 60) * HOUR;
                return (
                  <button key={i.key} className={`cal-block ${l.className}${h < 34 ? ' short' : ''}`}
                    style={{ ...l.style, top: (i.startMin! / 60) * HOUR, height: Math.max(16, h - 2), left: `${(c.col / c.cols) * 100}%`, width: `calc(${100 / c.cols}% - 2px)` }}
                    aria-label={`${titleOf(i)}, ${clock(i.startMin!)} to ${clock(i.endMin)}${i.kind === 'event' ? ', calendar event' : i.future ? ', repeats' : ''}`}
                    onClick={() => open(i)} onPointerDown={movable(i) ? (e) => startDrag(e, i.task, e.clientY - e.currentTarget.getBoundingClientRect().top) : undefined}
                    onKeyDown={i.kind === 'task' ? onKey(i) : undefined}>
                    <span className="t">{titleOf(i)}</span> <span className="h">{clock(i.startMin!)}</span>
                    {movable(i) && h >= 22 && <span className="cal-resize" aria-hidden onPointerDown={(e) => { e.stopPropagation(); startDrag(e, i.task, 0, { date: d, startMin: i.startMin! }); }} />}
                  </button>
                );
              })}
              {p?.zone === 'grid' && p.date === d && p.startMin != null && <div className="cal-drop" style={{ top: (p.startMin / 60) * HOUR, height: (Math.min(p.dur, 1440 - p.startMin) / 60) * HOUR }} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function MonthGrid({ days, month, items, today, colors, drag, startDrag, open, onKey, onDay }: ViewProps & { month: string; onDay: (d: string) => void }) {
  return (
    <div className="cal-month">
      {days.slice(0, 7).map((d) => <div key={d} className="cal-wd">{WEEKDAYS[toDate(d).getUTCDay()].slice(0, 3)}</div>)}
      {days.map((d) => {
        const l = items.get(d)!;
        const show = l.length > 3 ? 2 : 3;
        return (
          <div key={d} className={`cal-cell${d.slice(0, 7) === month ? '' : ' out'}${drag?.drop?.zone === 'month' && drag.drop.date === d ? ' over' : ''}`} data-zone="month" data-date={d} onClick={() => onDay(d)}>
            <button className={`cal-num${d === today ? ' now' : ''}`} aria-label={`${formatDay(d, today, { long: true })}, ${l.length} item${l.length === 1 ? '' : 's'}`}>{toDate(d).getUTCDate()}</button>
            {l.slice(0, show).map((i) => <Chip key={i.key} i={i} {...{ colors, drag, startDrag, open, onKey }} />)}
            {l.length > show && <span className="cal-more">+{l.length - show}</span>}
          </div>
        );
      })}
    </div>
  );
}

// --- dragging -----------------------------------------------------------------
type StartDrag = (e: RPointerEvent, task: Task, grabY: number, resize?: { date: string; startMin: number }) => void;

function place(id: string, d: Drop, resize: boolean) {
  const t = getTask(id);
  if (!t) return;
  const name = t.title.length > 30 ? t.title.slice(0, 28) + '…' : t.title;
  if (d.zone === 'tray') {
    if (t.date) actions.schedule(id, { date: null, time: null }, `“${name}” is off the calendar`);
    return;
  }
  // a month or keyboard move keeps the time; the all-day row clears it
  // (compare in the zone on screen, since a task can be set in another one)
  const cur = t.date && t.time ? instantToLocal(localToInstant(t.date, t.time, t.tz || settings.tz), settings.tz) : { date: t.date ?? null, time: null };
  const time = d.zone === 'month' ? cur.time : d.startMin == null ? null : fromMin(d.startMin);
  const today = instantToLocal(Date.now(), settings.tz).date;
  if (resize) return actions.schedule(id, { date: d.date, time, durationMin: d.dur }, `“${name}” now ends ${clock(d.startMin! + d.dur)}`);
  if (cur.date === d.date && cur.time === time) return;
  actions.schedule(id, { date: d.date, time }, `“${name}” moved to ${formatDay(d.date!, today)}${time ? ` ${formatTime(time)}` : ''}`);
}

function useDrag() {
  const [drag, setDrag] = useState<Drag | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const active = useRef(false);
  const justDropped = useRef(0);
  const stop = useRef<() => void>(() => {});

  useEffect(() => {
    // once a task is picked up, the finger moves it instead of scrolling
    const block = (e: Event) => { if (active.current && e.cancelable) e.preventDefault(); };
    const el = rootRef.current!;
    el.addEventListener('touchmove', block, { passive: false });
    el.addEventListener('contextmenu', block);
    return () => { el.removeEventListener('touchmove', block); el.removeEventListener('contextmenu', block); stop.current(); };
  }, []);

  const startDrag: StartDrag = (e, task, grabY, resize) => {
    if (e.button !== 0 || active.current) return;
    stop.current();
    const id = e.pointerId;
    const touch = e.pointerType !== 'mouse';
    const x0 = e.clientX, y0 = e.clientY;
    let x = x0, y = y0, frame = 0, inside = false;
    const dur = Math.max(SNAP, task.durationMin || DEFAULT_BLOCK_MIN);

    const locate = (): Drop | null => {
      if (resize) {
        const col = rootRef.current?.querySelector(`.cal-col[data-date="${resize.date}"]`);
        if (!col) return null;
        const end = snap(((y - col.getBoundingClientRect().top) / HOUR) * 60);
        return { zone: 'grid', ...resize, dur: Math.max(SNAP, Math.min(1440 - resize.startMin, end - resize.startMin)) };
      }
      // look past an Undo message that happens to cover the spot
      const z = document.elementsFromPoint(x, y).find((el) => rootRef.current?.contains(el))?.closest<HTMLElement>('[data-zone]');
      if (!z) return null;
      const zone = z.dataset.zone as Drop['zone'];
      if (zone === 'tray') return task.recurrence ? null : { zone, date: null, startMin: null, dur };
      if (zone !== 'grid') return { zone, date: z.dataset.date!, startMin: null, dur };
      const m = snap(((y - grabY - z.getBoundingClientRect().top) / HOUR) * 60);
      return { zone, date: z.dataset.date!, startMin: Math.max(0, Math.min(1440 - SNAP, m)), dur };
    };
    const update = () => setDrag({ id: task.id, title: task.title, resize: !!resize, x, y, drop: locate() });
    const autoScroll = () => {
      const s = scrollRef.current;
      if (s) {
        const r = s.getBoundingClientRect();
        const top = r.top + (s.querySelector('.cal-top')?.clientHeight || 0);
        const step = y > r.bottom - 36 && y < r.bottom ? 7 : y < top + 28 && y > top ? -7 : 0;
        if (!step && y > top && y < r.bottom) inside = true; // not while passing the edge on the way in from the tray
        if (step && inside) { s.scrollTop += step; update(); }
      }
      frame = requestAnimationFrame(autoScroll);
    };
    const begin = () => {
      active.current = true;
      if (touch) navigator.vibrate?.(12);
      update();
      frame = requestAnimationFrame(autoScroll);
    };
    const timer = touch && !resize ? setTimeout(begin, HOLD_MS) : undefined;

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      x = ev.clientX; y = ev.clientY;
      if (active.current) return update();
      const far = Math.hypot(x - x0, y - y0);
      if (touch && !resize) { if (far > 8) end(); } // it's a scroll
      else if (far > 4) begin();
    };
    const end = () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('keydown', onEsc, true);
      if (active.current) justDropped.current = Date.now();
      active.current = false;
      setDrag(null);
      stop.current = () => {};
    };
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      const d = active.current ? locate() : null;
      end();
      if (d) place(task.id, d, !!resize);
    };
    const onEsc = (ev: globalThis.KeyboardEvent) => { if (ev.key === 'Escape' && active.current) { ev.stopPropagation(); end(); } };
    stop.current = end;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', end);
    window.addEventListener('keydown', onEsc, true);
  };

  /** the click that follows a drop isn't a tap */
  const swallowClick = () => Date.now() - justDropped.current < 350;
  return { drag, startDrag, rootRef, scrollRef, swallowClick };
}
