import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { addDays, addMonths, formatDay, formatTime, instantToLocal, localToInstant, MONTHS, PLATFORM, socialName, toDate, todayIn, WEEKDAYS, type SocialPost } from '@margin/shared';
import { settings, toast } from '../../data/store';
import { studio, type StudioData } from '../../data/social';
import { I } from '../../ui/icons';
import { usePickup, zoneAt } from '../../ui/drag';
import { PlanAhead } from './Writing';
import { Gate, platformsOf, say, Sheet, stand, Tabs, Thumb } from './common';

export function StudioCalendarPage() { return <Gate>{(d) => <Month d={d} />}</Gate>; }

const monday = (d: string) => addDays(d, -((toDate(d).getUTCDay() + 6) % 7));
const movable = (p: SocialPost) => p.status === 'scheduled' || p.status === 'draft';
function Month({ d }: { d: StudioData }) {
  const nav = useNavigate(), tz = settings.tz, today = todayIn(tz), [cursor, setCursor] = useState(today.slice(0, 8) + '01'), [brand, setBrand] = useState(''), [day, setDay] = useState<string | null>(null), [plan, setPlan] = useState(false);
  const [drag, setDrag] = useState<{ p: SocialPost; x: number; y: number; to: string | null } | null>(null), root = useRef<HTMLDivElement>(null), { pickup, swallowClick } = usePickup(root);
  const first = monday(cursor), days = Array.from({ length: 42 }, (_, i) => addDays(first, i));
  const map = useMemo(() => { const m = new Map<string, SocialPost[]>(); for (const p of d.posts) { if (!p.scheduledAt || (brand && !p.accounts.some((id) => d.accounts.find((a) => a.id === id)?.brandId === brand))) continue; const k = instantToLocal(Date.parse(p.scheduledAt), tz).date; m.set(k, [...(m.get(k) || []), p]); } for (const l of m.values()) l.sort((a, b) => Date.parse(a.scheduledAt!) - Date.parse(b.scheduledAt!)); return m; }, [d, brand, tz]);
  const clock = (p: SocialPost) => formatTime(instantToLocal(Date.parse(p.scheduledAt!), tz).time);
  /** another day, the same time on the clock */
  const move = async (p: SocialPost, to: string) => {
    const l = instantToLocal(Date.parse(p.scheduledAt!), tz), at = localToInstant(to, l.time, tz);
    if (l.date === to) return;
    if (at < Date.now()) return toast('That time has already passed.');
    try { await studio.move(p, at); toast(`Moved to ${formatDay(to, today)}, ${formatTime(l.time)}`, () => { const now = studio.now()?.posts.find((x) => x.id === p.id); if (now) studio.move(now, Date.parse(p.scheduledAt!)).catch(say); }); } catch (e) { say(e); }
  };
  const start = (e: RPointerEvent, p: SocialPost) => {
    if (!movable(p)) return;
    const at = (x: number, y: number) => zoneAt(root.current, x, y, '[data-day]')?.dataset.day ?? null;
    pickup(e, { move: (x, y) => setDrag({ p, x, y, to: at(x, y) }), drop: (x, y) => { const to = at(x, y); if (to) move(p, to); }, end: () => setDrag(null) });
  };
  const key = (p: SocialPost, on: string) => (e: KeyboardEvent) => { const n = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key]; if (!e.altKey || !n || !movable(p)) return; e.preventDefault(); move(p, addDays(on, n)); };
  const open = (p: SocialPost) => { if (!swallowClick()) nav(`/studio/${p.id}`); }, t = toDate(cursor), picked = day ? map.get(day) || [] : [];
  return (
    <div className="page st-page" ref={root}>
      <header className="page-head"><h1>Social Studio</h1><span className="spacer" /><button className="btn" onClick={() => setPlan(true)}><I.spark width={17} height={17} /> Plan ahead</button></header><Tabs />
      <div className="month-nav" style={{ marginTop: 10 }}><b>{MONTHS[t.getUTCMonth()]} {t.getUTCFullYear()}</b><span className="spacer" />{d.brands.length > 0 && <select className="st-in" aria-label="Show brand" value={brand} onChange={(e) => setBrand(e.target.value)}><option value="">All brands</option>{d.brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>}<button className="icon-btn" aria-label="Previous month" onClick={() => setCursor(addMonths(cursor, -1))}><I.back /></button><button className="btn" onClick={() => setCursor(today.slice(0, 8) + '01')}>Today</button><button className="icon-btn" aria-label="Next month" onClick={() => setCursor(addMonths(cursor, 1))}><I.back style={{ transform: 'scaleX(-1)' }} /></button></div>
      <div className={`month st-month${drag ? ' dragging' : ''}`}>
        {days.slice(0, 7).map((x) => <div key={x} className="cal-wd">{WEEKDAYS[toDate(x).getUTCDay()].slice(0, 3)}</div>)}
        {days.map((x) => { const l = map.get(x) || []; return (
          <div key={x} className={`cell${x.slice(0, 7) === cursor.slice(0, 7) ? '' : ' out'}${drag?.to === x ? ' over' : ''}`} data-day={x} onClick={() => { if (!swallowClick()) setDay(x); }}>
            <button className={`cal-num${x === today ? ' now' : ''}`} aria-label={`${formatDay(x, today, { long: true })}, ${l.length} post${l.length === 1 ? '' : 's'}`}>{toDate(x).getUTCDate()}</button>
            {l.slice(0, 4).map((p) => <button key={p.id} className={`chip-t st-chip s-${p.status}${drag?.p.id === p.id ? ' lifted' : ''}`} title={`${clock(p)} · ${stand(p)} · ${socialName(p)}`} onPointerDown={(e) => start(e, p)} onKeyDown={key(p, x)} onClick={(e) => { e.stopPropagation(); open(p); }}><b>{clock(p)}</b> {socialName(p)}</button>)}
            {l.length > 4 && <span className="cal-more">+{l.length - 4}</span>}
          </div>); })}
      </div>
      <p className="small muted">Drag a post to another day; on a phone, hold it first. With a keyboard, use Alt and the arrow keys. Drafts with a planned day are dashed and never go out by themselves. Times are {tz.replace(/_/g, ' ')}.</p>
      {drag && <div className="cal-ghost" style={{ left: drag.x, top: drag.y }}>{socialName(drag.p).slice(0, 60)}<b>{drag.to ? `${formatDay(drag.to, today)}, ${clock(drag.p)}` : 'Let go to cancel'}</b></div>}
      {plan && <PlanAhead d={d} onClose={() => setPlan(false)} />}
      {day && <Sheet title={formatDay(day, today, { long: true })} onClose={() => setDay(null)}>{picked.length ? <ul className="pub-list">{picked.map((p) => <li key={p.id} className="pub-acc" onClick={() => open(p)}><Thumb m={d.media.find((m) => m.id === p.media[0])} /><button className="st-plain grow" onClick={() => open(p)}><span className="title">{socialName(p)}</span><span className="muted small">{clock(p)} · {stand(p)} · {platformsOf(p, d.accounts).map((x) => PLATFORM[x].name).join(', ')}</span></button></li>)}</ul> : <p className="muted">Nothing planned.</p>}{day >= today && <button className="btn primary" style={{ marginTop: 14 }} onClick={() => nav(`/studio/new?date=${day}`)}><I.plus width={16} height={16} /> New post on this day</button>}</Sheet>}
    </div>
  );
}
