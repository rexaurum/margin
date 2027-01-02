import { useEffect, useState, type PointerEvent, type ReactNode } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { compactNum, formatDay, formatTime, IDEA_STAGE, instantToLocal, regionName, todayIn, TREND_STAGE, type Channel, type DayValue, type Forecast, type Idea, type Score, type TrendStage } from '@margin/shared';
import { settings, toast } from '../../../data/store';
import { account } from '../../../data/sync';
import { intel, useIntel, type IntelData } from '../../../data/intel';
import { I } from '../../../ui/icons';
import { say, Tabs } from '../common';

const PICK = 'margin.researchChannel';
/** which channel the research is for; remembered on this device */
export function useChannel(d: IntelData): [Channel | null, (id: string) => void] {
  const [id, set] = useState(() => localStorage.getItem(PICK) || ''), c = d.channels.find((x) => x.id === id) || d.channels[0] || null;
  return [c, (v) => { localStorage.setItem(PICK, v); set(v); }];
}
export interface Ctx { d: IntelData; c: Channel; offline: boolean }
/** the frame every research page shares */
export function Research({ children, wide = true, bare }: { children: (x: Ctx) => ReactNode; wide?: boolean; /** works before there's a channel */ bare?: (d: IntelData) => ReactNode }) {
  const { data: d, error, offline } = useIntel();
  return (
    <div className={`page ri${wide ? ' st-page' : ''}`}>
      <header className="page-head"><h1>Social Studio</h1></header><Tabs />
      {!account.token ? <p className="empty">Research runs on your Margin server. <Link to="/settings">Sign in</Link> to use it.</p>
        : !d ? <p className="empty" role="status">{error || (offline ? 'You’re offline, and no research has been kept on this device yet.' : 'Loading…')}</p>
          : <Inner d={d} error={error} offline={offline} bare={bare}>{children}</Inner>}
    </div>
  );
}
function Inner({ d, error, offline, children, bare }: { d: IntelData; error: string | null; offline: boolean; children: (x: Ctx) => ReactNode; bare?: (d: IntelData) => ReactNode }) {
  const [c, pick] = useChannel(d), fresh = d.alerts.filter((a) => !a.seen).length;
  return <>
    <nav className="views ri-nav" aria-label="Research">{([['', 'Today'], ['discover', 'Discover'], ['creators', 'Creators'], ['ideas', 'Ideas'], ['tools', 'Tools'], ['setup', 'Setup']] as const).map(([to, name]) => <NavLink key={to} to={`/studio/research${to && `/${to}`}`} end={!to}>{name}{!to && fresh > 0 && <span className="ri-dot" aria-label={`${fresh} new alerts`}>{fresh}</span>}</NavLink>)}
      {d.channels.length > 0 && <select className="st-in small ri-pick" aria-label="Channel" value={c?.id} onChange={(e) => pick(e.target.value)}>{d.channels.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}</nav>
    {error && <div className="notice" role="alert">{error}</div>}
    {offline && <div className="notice info" role="status">You’re offline. This is the research kept on this device; changes need a connection.</div>}
    {c ? children({ d, c, offline }) : bare ? bare(d) : <p className="empty">Add a channel first, so Margin knows what to look for. <Link to="/studio/research">Start</Link></p>}
  </>;
}

/** runs one action at a time, and says what went wrong */
export function useBusy(): [string, (key: string, go: () => Promise<unknown>) => Promise<boolean>] {
  const [busy, set] = useState('');
  return [busy, async (key, go) => { if (busy) return false; set(key); try { await go(); return true; } catch (e) { say(e); return false; } finally { set(''); } }];
}
export const ago = (ms: number | string | null) => { if (ms == null) return 'never'; const m = (Date.now() - (typeof ms === 'string' ? Date.parse(ms) : ms)) / 60_000; return m < 2 ? 'just now' : m < 90 ? `${Math.round(m)} minutes ago` : m < 36 * 60 ? `${Math.round(m / 60)} hours ago` : `${Math.round(m / 1440)} days ago`; };
export const clock = (iso: string) => { const l = instantToLocal(Date.parse(iso), settings.tz); return `${formatDay(l.date, todayIn(settings.tz))}, ${formatTime(l.time)}`; };
/** “3 March” with its weekday, or “today” in the middle of a sentence */
export const onDay = (d: string) => { const s = formatDay(d, todayIn(settings.tz)); return /^(Today|Tomorrow|Yesterday)$/.test(s) ? s.toLowerCase() : s; };
export const num = (n: number | null | undefined) => (n == null ? '–' : compactNum(n));
export const pct = (n: number | null | undefined) => (n == null ? '–' : `${(n * 100).toFixed(1)}%`);
export const length = (s: number | null) => (s == null ? '' : s < 3600 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:00`);

const TONE: Record<TrendStage, string> = { new: '', emerging: 'up', accelerating: 'up', breakout: 'up', trending: '', peaking: 'warn', saturated: 'low', declining: 'low', evergreen: '', resurfacing: 'up' };
export const Stage = ({ s }: { s: TrendStage }) => <span className={`ri-stage ${TONE[s]}`} title={TREND_STAGE[s].means}>{TREND_STAGE[s].name}</span>;
/** an estimate out of 100; the number is always there, so colour is never the only sign */
export const Mark = ({ v, label }: { v: number | null; label: string }) => <span className="ri-mark" title={`${label}: ${v ?? 'not enough to say'}${v != null ? ' out of 100, an estimate' : ''}`}><b>{v ?? '–'}</b><small>{label}</small></span>;

export function Spark({ values, label }: { values: number[]; label: string }) {
  if (values.length < 3) return <span className="ri-spark none" aria-hidden />;
  const lo = Math.min(...values), hi = Math.max(...values), y = (v: number) => 22 - ((v - lo) / Math.max(1e-9, hi - lo)) * 18, x = (i: number) => 2 + (i / (values.length - 1)) * 60;
  return <svg className="ri-spark" viewBox="0 0 68 26" role="img" aria-label={label}><path d={values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('')} /><circle cx={x(values.length - 1)} cy={y(values[values.length - 1])} r="3" /></svg>;
}

/** how a score was reached, part by part, and what nobody could tell us */
export function Working({ name, s, about }: { name: string; s: Score; about: string }) {
  return (
    <details className="ri-work"><summary><span className="grow">{name}</span><span className="ri-bar" aria-hidden><i style={{ width: `${s.value ?? 0}%` }} /></span><b>{s.value ?? '–'}</b></summary>
      <p className="small muted">{about}</p>
      <ul>{s.parts.map((p) => <li key={p.label}><span><b>{p.label}</b> {p.why}</span><span className="muted">{p.points} of {p.of}</span></li>)}</ul>
      {s.missing.length > 0 && <p className="small muted">Not counted, because it isn’t known: {s.missing.map((m) => m.replace(/\.$/, '')).join('; ')}.</p>}
    </details>
  );
}

/** daily readers, then where they're likely to go, with the range it could fall in */
export function Outlook({ days, f }: { days: DayValue[]; f: Forecast | null }) {
  const [at, setAt] = useState<number | null>(null), past = days.slice(-60), ahead = f?.points || [], n = past.length + ahead.length, all = [...past.map((d) => d.value), ...ahead.map((p) => p.high)];
  if (past.length < 2) return null;
  const W = 640, H = 190, top = Math.max(1, ...all) * 1.05, x = (i: number) => (i / Math.max(1, n - 1)) * W, y = (v: number) => H - 18 - (v / top) * (H - 30), today = todayIn(settings.tz), i = at ?? past.length - 1, p = i < past.length ? past[i] : ahead[i - past.length], range = i >= past.length ? ahead[i - past.length] : null;
  const move = (e: PointerEvent<SVGSVGElement>) => { const r = e.currentTarget.getBoundingClientRect(); setAt(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left) / r.width) * (n - 1))))); };
  const line = (l: { value: number }[], from: number) => l.map((d, k) => `${k ? 'L' : 'M'}${x(from + k).toFixed(1)} ${y(d.value).toFixed(1)}`).join('');
  return (
    <div className="ri-chart">
      <p className="st-now"><b>{num(Math.round(p.value))}</b> <span className="muted small">{range ? `expected ${onDay(p.date)}, likely ${num(Math.round(range.low))} to ${num(Math.round(range.high))}` : `readers ${onDay(p.date)}`}</span></p>
      <svg className="st-line" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Wikipedia readers a day for ${past.length} days${f ? `, and an estimate for the next ${ahead.length}` : ''}. Now ${num(past[past.length - 1].value)}.`} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)}>
        {[0.5, 1].map((k) => <g key={k}><path className="base" d={`M0 ${y((top / 1.05) * k)}H${W}`} /><text x="0" y={y((top / 1.05) * k) - 4}>{num(Math.round((top / 1.05) * k))}</text></g>)}<path className="base" d={`M0 ${y(0)}H${W}`} />
        {ahead.length > 0 && <path className="band" d={`${ahead.map((d, k) => `${k ? 'L' : 'M'}${x(past.length + k)} ${y(d.high)}`).join('')}${[...ahead].reverse().map((d, k) => `L${x(n - 1 - k)} ${y(d.low)}`).join('')}Z`} />}
        <path className="line" d={line(past, 0)} />{ahead.length > 0 && <path className="line ahead" d={line([past[past.length - 1], ...ahead], past.length - 1)} />}
        {at != null && <path className="cross" d={`M${x(i)} 0V${H}`} />}<circle cx={Math.max(4, Math.min(W - 4, x(i)))} cy={y(p.value)} r="4" />
      </svg>
      <div className="st-axis small muted"><span>{formatDay(past[0].date, today)}</span>{f && <span>Shaded: where it’s likely to fall</span>}<span>{formatDay((ahead[ahead.length - 1] || past[past.length - 1]).date, today)}</span></div>
    </div>
  );
}

export function IdeaRow({ i, d }: { i: Idea; d: IntelData }) {
  const nav = useNavigate(), [busy, run] = useBusy(), soon = i.score?.until && Date.parse(i.score.until) > Date.now() && ['discovered', 'shortlisted'].includes(i.stage) ? i.score.window : null;
  const drop = () => run('drop', async () => { await intel.dropIdea(i.id); toast('Put aside. It won’t be suggested again', () => { intel.restoreIdea(i.id).catch(say); }); });
  return (
    <li className="ri-idea"><Link to={`/studio/research/ideas/${i.id}`}>{i.score?.opportunity != null && <Mark v={i.score.opportunity} label="Opening" />}<span className="grow"><span className="title">{i.title}</span><span className="muted small">{i.brief.why || i.brief.concept}</span><span className="small">{soon && <b className="ri-soon">{soon}</b>} <span className="muted">{i.brief.script.trim() ? 'Script written' : 'No script yet'}{d.channels.length > 1 ? ` · ${d.channels.find((c) => c.id === i.channelId)?.name}` : ''}</span></span></span></Link>
      {i.stage === 'discovered' ? <span className="ri-acts"><button className="btn" disabled={!!busy} onClick={() => run('keep', () => intel.saveIdea(i.id, { stage: 'shortlisted' }).then(() => toast('Shortlisted', () => { intel.saveIdea(i.id, { stage: 'discovered' }).catch(say); })))}>Keep</button><button className="icon-btn" aria-label={`Not this: ${i.title}`} disabled={!!busy} onClick={drop}><I.x /></button></span>
        : <span className="ri-acts"><button className="btn" onClick={() => nav(`/studio/research/ideas/${i.id}`)}>{IDEA_STAGE[i.stage]}</button></span>}
    </li>
  );
}
export const place = (r: string) => regionName(r);
/** words as chips: type, then Enter or a comma */
export function WordsInput({ id, label, value, onChange, hint, max = 60 }: { id: string; label: string; value: string[]; onChange: (v: string[]) => void; hint?: string; max?: number }) {
  const [t, setT] = useState(''), add = (s: string) => { const l = s.split(/[,\n]/).map((x) => x.trim()).filter(Boolean); if (l.length) onChange([...new Set([...value, ...l])].slice(0, max)); setT(''); };
  return <div className="ri-words"><label htmlFor={id}>{label}</label>{value.length > 0 && <div className="chips">{value.map((w) => <span key={w} className="chip">{w}<button type="button" aria-label={`Remove ${w}`} onClick={() => onChange(value.filter((x) => x !== w))}><I.x width={12} height={12} /></button></span>)}</div>}<input id={id} value={t} placeholder="Type, then press Enter" enterKeyHint="done" autoCapitalize="none" onChange={(e) => (/[,\n]/.test(e.target.value) ? add(e.target.value) : setT(e.target.value))} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(t); } else if (e.key === 'Backspace' && !t && value.length) onChange(value.slice(0, -1)); }} onBlur={() => t && add(t)} />{hint && <span className="small muted">{hint}</span>}</div>;
}
export function useAsync<T>(go: () => Promise<T>, deps: unknown[]): { v: T | null; error: string; again: () => void } {
  const [v, set] = useState<T | null>(null), [error, fail] = useState(''), [n, bump] = useState(0);
  useEffect(() => { let on = true; fail(''); go().then((x) => { if (on) set(x); }, (e) => { if (on) fail((e as Error).message); }); return () => { on = false; }; }, [...deps, n]);
  return { v, error, again: () => bump((x) => x + 1) };
}
