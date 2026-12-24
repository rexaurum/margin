// The same cards seen other ways: a table, a month, a timeline and a dashboard.

import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from 'react';
import { addDays, addMonths, boardStats, diffDays, formatDay, MONTHS, projectColor, sectionOf, spanOf, toDate, type Card, type Column, type Priority, type Project, type Task } from '@margin/shared';
import { actions, settings } from '../data/store';
import { usePickup, zoneAt } from '../ui/drag';
import { FieldInput, LabelChips } from '../ui/cards';
import { I } from '../ui/icons';
import { Check, InlineAdd, TaskList, useSelection } from '../ui/tasks';

const toggle = (t: Task) => (t.completedAt ? actions.reopen(t.id) : actions.complete(t.id));
const due = (t: Task) => t.deadline || t.date;

// ---- table -----------------------------------------------------------------------
export function CardTable({ cards, p, projects }: { cards: Task[]; /** one board; none = every project */ p?: Project; projects: Map<string, Project> }) {
  const sel = useSelection();
  const [sort, setSort] = useState<{ by: string; up: boolean }>({ by: '', up: true });
  const listName = (t: Task) => { const x = projects.get(t.projectId || ''); return x?.sections?.find((s) => s.id === sectionOf(t, x))?.name || ''; };
  const key = (t: Task): string | number => {
    switch (sort.by) {
      case 'Card': return t.title.toLowerCase();
      case 'Project': return (projects.get(t.projectId || '')?.name || '').toLowerCase();
      case 'List': { const x = projects.get(t.projectId || ''); return p ? (x?.sections || []).findIndex((s) => s.id === sectionOf(t, x)) : listName(t).toLowerCase(); }
      case 'Labels': return t.labels.join().toLowerCase() || '~';
      case 'Priority': return t.priority;
      case 'Date': return t.date || '9999';
      case 'Deadline': return t.deadline || '9999';
      default: { const v = t.custom?.[sort.by]; return v == null ? '' : typeof v === 'boolean' ? Number(v) : typeof v === 'number' ? v : v.toLowerCase(); }
    }
  };
  const rows = sort.by ? [...cards].sort((a, b) => { const x = key(a), y = key(b); if ((x === '') !== (y === '')) return x === '' ? 1 : -1; return (x < y ? -1 : x > y ? 1 : 0) * (sort.up ? 1 : -1); }) : cards;
  const head = (by: string, name = by) => <th key={by} aria-sort={sort.by === by ? (sort.up ? 'ascending' : 'descending') : undefined}><button onClick={() => setSort({ by, up: sort.by === by ? !sort.up : true })}>{name}{sort.by === by ? (sort.up ? ' ↑' : ' ↓') : ''}</button></th>;
  return (
    <div className="table-scroll">
      <table className="card-table">
        <thead><tr>{head('Card')}{!p && head('Project')}{head('List')}{head('Priority')}{head('Date')}{head('Deadline')}{head('Labels')}{p?.fields?.map((f) => head(f.id, f.name))}</tr></thead>
        <tbody>
          {rows.map((t) => {
            const x = projects.get(t.projectId || '');
            return (
              <tr key={t.id} className={`${t.completedAt ? 'done' : ''}${sel.id === t.id ? ' selected' : ''}`}>
                <th scope="row"><div><Check task={t} onToggle={() => toggle(t)} /><button onClick={() => sel.open(t.id)}>{t.title || 'Untitled'}</button></div></th>
                {!p && <td>{x?.name}</td>}
                <td>{p && x?.id !== p.id ? <span className="muted">{x?.name || 'Inbox'}</span> : x?.sections?.length ? <select aria-label={`List for ${t.title}`} value={sectionOf(t, x) || ''} onChange={(e) => actions.updateTask(t.id, { sectionId: e.target.value || null }, 'Moved')}><option value="">No list</option>{x.sections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select> : null}</td>
                <td><select aria-label={`Priority for ${t.title}`} value={t.priority} onChange={(e) => actions.updateTask(t.id, { priority: Number(e.target.value) as Priority })}><option value={1}>P1</option><option value={2}>P2</option><option value={3}>P3</option><option value={4}>None</option></select></td>
                <td><input type="date" aria-label={`Date for ${t.title}`} value={t.date || ''} onChange={(e) => actions.updateTask(t.id, { date: e.target.value || null })} /></td>
                <td><input type="date" aria-label={`Deadline for ${t.title}`} value={t.deadline || ''} onChange={(e) => actions.updateTask(t.id, { deadline: e.target.value || null })} /></td>
                <td><LabelChips labels={t.labels} /></td>
                {p?.fields?.map((f) => <td key={f.id}><FieldInput f={f} task={t} /></td>)}
              </tr>
            );
          })}
        </tbody>
      </table>
      {!rows.length && <p className="empty">No cards here.</p>}
    </div>
  );
}

// ---- month -----------------------------------------------------------------------
export function BoardMonth({ cards, p, today, projects, pm }: { cards: Card[]; p: Project; today: string; projects: Project[]; pm: Map<string, Project> }) {
  const [month, setMonth] = useState(today.slice(0, 7) + '-01');
  const [day, setDay] = useState(today);
  const [drag, setDrag] = useState<{ id: string; title: string; x: number; y: number; over: string | null } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const { pickup, swallowClick } = usePickup(root);
  const sel = useSelection();
  const first = addDays(month, -((toDate(month).getUTCDay() + 6) % 7));
  const weeks = Math.ceil((diffDays(first, addMonths(month, 1))) / 7);
  const on = useMemo(() => { const m = new Map<string, Task[]>(); for (const { task: t } of cards) { const d = t.date || t.deadline; if (d) m.set(d, [...(m.get(d) || []), t]); } return m; }, [cards]);
  const zone = (x: number, y: number) => zoneAt(root.current, x, y, '[data-date]')?.dataset.date || null;
  const start = (e: RPointerEvent, t: Task) => { e.stopPropagation(); pickup(e, {
    move: (x, y) => setDrag({ id: t.id, title: t.title, x, y, over: zone(x, y) }),
    drop: (x, y) => { const d = zone(x, y); if (d && d !== (t.date || t.deadline)) actions.updateTask(t.id, t.date ? { date: d } : { deadline: d }, `Moved to ${formatDay(d, today)}`); },
    end: () => setDrag(null),
  }); };
  const dt = toDate(month), undated = cards.filter((c) => !due(c.task) && !c.task.completedAt);
  return (
    <>
      <div className="month-nav"><button className="icon-btn" aria-label="Earlier month" onClick={() => setMonth(addMonths(month, -1))}><I.back /></button><b>{MONTHS[dt.getUTCMonth()]} {dt.getUTCFullYear()}</b><button className="icon-btn" aria-label="Later month" onClick={() => setMonth(addMonths(month, 1))}><I.back style={{ transform: 'scaleX(-1)' }} /></button><span className="spacer" /><button className="btn" onClick={() => { setMonth(today.slice(0, 7) + '-01'); setDay(today); }}>Today</button></div>
      <div className={`month${drag ? ' dragging' : ''}`} ref={root}>
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="cal-wd">{d}</div>)}
        {Array.from({ length: weeks * 7 }, (_, i) => addDays(first, i)).map((d) => {
          const list = on.get(d) || [];
          return (
            <div key={d} data-date={d} className={`cell${d.slice(0, 7) !== month.slice(0, 7) ? ' out' : ''}${drag?.over === d ? ' over' : ''}${d === day ? ' picked' : ''}`} onClick={() => { if (!swallowClick()) setDay(d); }}>
              <button className={`cal-num${d === today ? ' now' : ''}`} aria-label={`${formatDay(d, today, { long: true })}, ${list.length} card${list.length === 1 ? '' : 's'}`} aria-pressed={d === day}>{Number(d.slice(8))}</button>
              {list.slice(0, 3).map((t) => <button key={t.id} className={`chip-t${t.completedAt ? ' done' : ''}${drag?.id === t.id ? ' lifted' : ''}`} data-c={t.cover || projectColor(p)} onPointerDown={(e) => start(e, t)} onClick={(e) => { e.stopPropagation(); if (!swallowClick()) sel.open(t.id); }}>{t.title}</button>)}
              {list.length > 3 && <span className="cal-more">+{list.length - 3}</span>}
            </div>
          );
        })}
        {drag && <div className="board-ghost" style={{ left: drag.x, top: drag.y }}>{drag.title}</div>}
      </div>
      <section aria-label="Chosen day">
        <h2 className="group-title">{formatDay(day, today)}</h2>
        <TaskList tasks={on.get(day) || []} today={today} projects={pm} showProject={false} />
        <InlineAdd key={day} defaults={{ projectId: p.id, sectionId: p.sections?.[0]?.id ?? null, date: day }} placeholder="Add a card on this day" projects={projects} />
      </section>
      <Undated cards={undated} />
    </>
  );
}

function Undated({ cards }: { cards: Card[] }) {
  const sel = useSelection();
  return cards.length ? <details><summary>No date yet · {cards.length}</summary><div className="undated">{cards.map((c) => <button key={c.task.id} className="btn" onClick={() => sel.open(c.task.id)}>{c.task.title}</button>)}</div></details> : null;
}

// ---- timeline -------------------------------------------------------------------------
export function Timeline({ columns, p, today }: { columns: Column[]; p: Project; today: string }) {
  const [wide, setWide] = useState(true);
  const W = wide ? 42 : 16;
  const box = useRef<HTMLDivElement>(null);
  const { pickup, swallowClick } = usePickup(box);
  const sel = useSelection();
  const [drag, setDrag] = useState<{ id: string; days: number; end: boolean } | null>(null);
  const rows = columns.map((c) => ({ c, bars: c.cards.flatMap((x) => { const s = spanOf(x.task); return s ? [{ t: x.task, ...s }] : []; }).sort((a, b) => (a.from < b.from ? -1 : 1)) })).filter((r) => r.bars.length);
  const all = rows.flatMap((r) => r.bars);
  // far-off dates don't stretch the chart: a year ahead and two months back are plenty
  const lo = all.reduce((m, b) => (b.from < m ? b.from : m), addDays(today, -7)), hi = all.reduce((m, b) => (b.to > m ? b.to : m), addDays(today, 28));
  const from = lo < addDays(today, -60) ? addDays(today, -60) : lo, to = hi > addDays(today, 365) ? addDays(today, 365) : addDays(hi, 7);
  const days = Array.from({ length: diffDays(from, to) + 1 }, (_, i) => addDays(from, i));
  useLayoutEffect(() => { if (box.current) box.current.scrollLeft = Math.max(0, (diffDays(from, today) - 2) * W); }, [wide, p.id]);

  const save = (t: Task, s: { from: string; to: string }, n: number, end: boolean) => {
    if (!n) return;
    if (end) { const d = addDays(s.to, n); actions.updateTask(t.id, { date: s.from, deadline: d < s.from ? s.from : d }, `Now ends ${formatDay(d < s.from ? s.from : d, today)}`); } else actions.updateTask(t.id, { ...(t.date ? { date: addDays(t.date, n) } : {}), ...(t.deadline ? { deadline: addDays(t.deadline, n) } : {}) }, `Moved ${Math.abs(n)} day${Math.abs(n) === 1 ? '' : 's'} ${n > 0 ? 'later' : 'earlier'}`);
  };
  const start = (e: RPointerEvent, b: { t: Task; from: string; to: string }, end: boolean) => {
    if (b.t.completedAt) return;
    e.stopPropagation();
    const x0 = e.clientX, s0 = box.current!.scrollLeft;
    const n = (x: number) => Math.round((x - x0 + box.current!.scrollLeft - s0) / W);
    pickup(e, {
      immediate: end, move: (x) => setDrag({ id: b.t.id, days: n(x), end }), drop: (x) => save(b.t, b, n(x), end), end: () => setDrag(null),
      frame: (x) => { const r = box.current!.getBoundingClientRect(), dx = x > r.right - 36 ? 8 : x < r.left + 36 ? -8 : 0; if (dx) { box.current!.scrollLeft += dx; setDrag({ id: b.t.id, days: n(x), end }); } },
    });
  };
  const onKey = (b: { t: Task; from: string; to: string }) => (e: KeyboardEvent) => { const n = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (e.altKey && n && !b.t.completedAt) { e.preventDefault(); save(b.t, b, n, e.shiftKey); } };
  return (
    <>
      <div className="month-nav"><div className="seg" role="group" aria-label="Zoom"><button aria-pressed={wide} onClick={() => setWide(true)}>Days</button><button aria-pressed={!wide} onClick={() => setWide(false)}>Weeks</button></div><span className="spacer" /><button className="btn" onClick={() => box.current?.scrollTo({ left: Math.max(0, (diffDays(from, today) - 2) * W) })}>Today</button></div>
      {!all.length && <p className="empty">Cards with a date or a deadline show here as bars.</p>}
      {all.length > 0 && (
        <div className={`timeline${drag ? ' dragging' : ''}`} ref={box}>
          <div className="tl-in" style={{ width: days.length * W, backgroundSize: `${W * (wide ? 1 : 7)}px 100%`, backgroundPositionX: wide ? 0 : -((toDate(from).getUTCDay() + 6) % 7) * W }}>
            <div className="tl-head">{days.map((d, i) => { const x = toDate(d), mon = x.getUTCDate() === 1 || i === 0, show = wide || x.getUTCDay() === 1; return <span key={d} style={{ left: i * W }} className={d === today ? 'now' : ''}>{mon && <b>{MONTHS[x.getUTCMonth()].slice(0, 3)}</b>}{show && <i>{x.getUTCDate()}</i>}</span>; })}</div>
            <div className="tl-now" style={{ left: (diffDays(from, today) + 0.5) * W }} />
            {rows.map(({ c, bars }) => (
              <section key={c.id ?? 'none'} aria-label={c.name}>
                <h2>{c.name}</h2>
                {bars.map((b) => {
                  const d = drag?.id === b.t.id ? drag : null;
                  const a = diffDays(from, b.from) + (d && !d.end ? d.days : 0), len = Math.max(1, diffDays(b.from, b.to) + 1 + (d?.end ? d.days : 0));
                  const left = Math.max(0, a), w = Math.max(1, len - (left - a)) * W - 3, inside = w > 110;
                  return (
                    <div key={b.t.id} className="tl-row">
                      <button className={`tl-bar${b.t.completedAt ? ' done' : ''}${d ? ' lifted' : ''}`} data-c={b.t.cover || c.section?.color || projectColor(p)} style={{ left: left * W, width: w }} title={`${b.t.title}: ${formatDay(b.from, today)}${b.to !== b.from ? ` to ${formatDay(b.to, today)}` : ''}`}
                        aria-label={`${b.t.title}, ${formatDay(b.from, today)}${b.to !== b.from ? ` to ${formatDay(b.to, today)}` : ''}`} onPointerDown={(e) => start(e, b, false)} onKeyDown={onKey(b)} onClick={() => { if (!swallowClick()) sel.open(b.t.id); }}>
                        {inside && <span>{b.t.title}</span>}
                        {!b.t.completedAt && <i className="tl-end" onPointerDown={(e) => start(e, b, true)} />}
                      </button>
                      {!inside && <span className="tl-name" style={{ left: left * W + w + 6 }}>{b.t.title}</span>}
                    </div>
                  );
                })}
              </section>
            ))}
          </div>
        </div>
      )}
      <Undated cards={columns.flatMap((c) => c.cards).filter((c) => !due(c.task) && !c.task.completedAt)} />
    </>
  );
}

// ---- dashboard -----------------------------------------------------------------------------
export function Dashboard({ tasks, p, today }: { tasks: Task[]; p: Project; today: string }) {
  const s = useMemo(() => boardStats(tasks, p, today, settings.tz), [tasks, p, today]);
  const total = s.open + s.done, top = Math.max(1, ...s.weeks.map((w) => w.count));
  const rows = (list: { name: string; count: number }[], what: string) => { const max = Math.max(1, ...list.map((x) => x.count)); return <ul className="hbars">{list.map((x) => <li key={x.name} title={`${x.name}: ${x.count} ${what}`}><span className="n">{x.name}</span><span className="b"><i style={{ width: `${(x.count / max) * 100}%` }} /></span><b>{x.count}</b></li>)}</ul>; };
  return (
    <div className="dash">
      <div className="stats">
        <div><b>{s.open}</b><span>open</span></div><div><b>{s.done}</b><span>finished</span></div>
        <div className={s.late ? 'late' : ''}><b>{s.late}</b><span>late</span></div><div><b>{s.soon}</b><span>due in 7 days</span></div>
      </div>
      {total > 0 && <div className="progress"><span className="b"><i style={{ width: `${(s.done / total) * 100}%` }} /></span><span className="small muted">{Math.round((s.done / total) * 100)}% of {total} cards finished</span></div>}
      <div className="dash-grid">
        <section aria-label="Open cards in each list"><h2>Open cards in each list</h2>{s.lists.length ? rows(s.lists, 'open') : <p className="muted small">No lists yet.</p>}</section>
        <section aria-label="Finished each week"><h2>Finished each week</h2>
          <div className="wbars">{s.weeks.map((w, i) => <div key={w.from} title={`Week of ${formatDay(w.from, today)}: ${w.count} finished`}><b>{w.count || ''}</b><i className={w.count ? '' : 'none'} style={{ height: `${(w.count / top) * 90}px` }} /><span>{i === 7 ? 'This week' : `${Number(w.from.slice(8))} ${MONTHS[Number(w.from.slice(5, 7)) - 1].slice(0, 3)}`}</span></div>)}</div>
        </section>
        {s.labels.length > 0 && <section aria-label="Open cards by label"><h2>Open cards by label</h2>{rows(s.labels, 'open')}</section>}
      </div>
    </div>
  );
}
