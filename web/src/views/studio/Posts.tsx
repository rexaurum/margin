import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { describeRecurrence, formatDay, formatTime, instantToLocal, socialName, todayIn, type SocialPost } from '@margin/shared';
import { settings, toast } from '../../data/store';
import { studio, type StudioData } from '../../data/social';
import { I } from '../../ui/icons';
import { Menu } from '../../ui/Menu';
import { asks, Badge, Gate, platformsOf, plural, say, Sheet, stand, Tabs, Thumb, when, zone } from './common';

export function StudioPage() { return <Gate>{(d) => <Posts d={d} />}</Gate>; }

const time = (p: SocialPost) => Date.parse(p.scheduledAt || p.updatedAt);
function Posts({ d }: { d: StudioData }) {
  const nav = useNavigate(), today = todayIn(settings.tz);
  const [q, setQ] = useState(''), [only, setOnly] = useState(''), [picked, setPicked] = useState<Set<string> | null>(null), [templates, setTemplates] = useState(false), [more, setMore] = useState(false);
  const match = (p: SocialPost) => {
    if (only) { const [k, v] = only.split(':'); if (!p.accounts.some((id) => { const a = d.accounts.find((x) => x.id === id); return k === 'b' ? a?.brandId === v : id === v; })) return false; }
    const w = q.trim().toLowerCase();
    return !w || [p.text, p.title, p.tags, ...Object.values(p.per).map((x) => x.text || ''), ...p.accounts.map((id) => d.accounts.find((a) => a.id === id)?.name || '')].join(' ').toLowerCase().includes(w);
  };
  const posts = d.posts.filter(match), up = (a: SocialPost, b: SocialPost) => time(a) - time(b), down = (a: SocialPost, b: SocialPost) => time(b) - time(a);
  const trouble = posts.filter((p) => ['failed', 'partial', 'missed'].includes(p.status) && Date.now() - time(p) < 14 * 86400_000).sort(down), ahead = posts.filter((p) => p.status === 'scheduled' || p.status === 'publishing').sort(up), waiting = d.posts.filter(asks), drafts = posts.filter((p) => p.status === 'draft' && !asks(p)).sort(down);
  const past = posts.filter((p) => p.status === 'posted' || (['failed', 'partial', 'missed'].includes(p.status) && !trouble.includes(p))).sort(down), byDay = new Map<string, SocialPost[]>();
  for (const p of ahead) { const k = instantToLocal(time(p), settings.tz).date; byDay.set(k, [...(byDay.get(k) || []), p]); }
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const list = (ps: SocialPost[], pick = false) => <ul className="pub-list">{ps.map((p) => <Row key={p.id} p={p} d={d} picked={pick && picked ? picked.has(p.id) : undefined} onPick={() => toggle(p.id)} />)}</ul>;
  const many = async (go: () => Promise<unknown>, done: string) => { try { await go(); toast(done); setPicked(null); } catch (e) { say(e); } };
  const access = d.accounts.filter((a) => a.status !== 'ok');
  return (
    <div className="page">
      <header className="page-head"><h1>Social Studio</h1><span className="spacer" /><Link className="btn primary" style={{ textDecoration: 'none' }} to="/studio/new"><I.plus width={17} height={17} /> New post</Link>
        <Menu label="More ways to post"><button onClick={() => nav('/studio/bulk')}>Schedule several</button><button onClick={() => nav('/studio/repeat/new')}>Repeating post</button><button onClick={() => setTemplates(true)}>Templates</button>{(ahead.length > 0 || drafts.length > 0) && <button onClick={() => setPicked(new Set())}>Select posts</button>}</Menu></header>
      <Tabs />
      {access.length > 0 && <div className="notice" role="alert">{access.map((a) => a.name).join(', ')} {access.length === 1 ? 'needs' : 'need'} connecting again. <Link to="/studio/accounts">Fix it</Link></div>}
      {!d.accounts.length && <div className="empty"><p>Connect your pages, channels and profiles once.<br />Then write a post here and Margin sends it for you.</p><Link className="btn primary" style={{ textDecoration: 'none' }} to="/studio/accounts">Connect an account</Link></div>}
      {waiting.length > 0 && <Link className="st-banner" to="/studio/approve"><span className="grow"><b>{plural(waiting.length, 'post')} waiting for your OK</b><span className="small">{waiting.length === 1 ? 'It won’t' : 'They won’t'} go out until you approve {waiting.length === 1 ? 'it' : 'them'}.</span></span><span className="st-go">Review</span></Link>}
      {d.posts.length > 5 && <div className="row st-find"><input className="search-input" type="search" placeholder="Search posts" aria-label="Search posts" value={q} onChange={(e) => setQ(e.target.value)} />{d.accounts.length > 1 && <select className="st-in" aria-label="Show posts for" value={only} onChange={(e) => setOnly(e.target.value)}><option value="">All accounts</option>{d.brands.map((b) => <option key={b.id} value={`b:${b.id}`}>{b.name}</option>)}{d.accounts.map((a) => <option key={a.id} value={`a:${a.id}`}>{a.name} ({a.platform})</option>)}</select>}</div>}
      {trouble.length > 0 && <section><h2 className="group-title overdue">Needs a look · {trouble.length}</h2>{list(trouble)}</section>}
      {[...byDay].map(([day, ps]) => <section key={day}><h2 className="group-title">{formatDay(day, today, { long: true })}</h2>{list(ps, true)}</section>)}
      {drafts.length > 0 && <section><h2 className="group-title">Drafts · {drafts.length}</h2>{list(drafts, true)}</section>}
      {d.series.length > 0 && <section><h2 className="group-title">Repeating</h2><ul className="pub-list">{d.series.map((s) => <li key={s.id}><Link to={`/studio/repeat/${s.id}`}><span className="st-thumb"><I.repeat width={18} height={18} /></span><span className="grow"><span className="title">{s.name}</span><span className="muted small">{s.active ? `${describeRecurrence(s.rule)} at ${formatTime(s.time)}${s.tz !== settings.tz ? `, ${zone(s.tz)}` : ''}` : 'Paused'}{s.variants.length > 1 ? ` · ${s.variants.length} captions in turn` : ''}</span></span></Link></li>)}</ul></section>}
      {d.accounts.length > 0 && !d.posts.length && <p className="empty">Nothing planned yet. Write your first post, or ask your assistant to draft one.</p>}
      {(q || only) && !posts.length && <p className="empty">No posts match.</p>}
      {past.length > 0 && <details open={!ahead.length && !drafts.length && !trouble.length && !waiting.length}><summary>History · {past.length}</summary>{list(more ? past : past.slice(0, 30))}{past.length > 30 && !more && <button className="btn" onClick={() => setMore(true)}>Show all</button>}</details>}
      {picked && <div className="select-bar" role="toolbar" aria-label="Selected posts"><span>{picked.size} selected</span><button className="btn" disabled={!picked.size} onClick={() => many(() => studio.shift([...picked], 1), 'Moved a day later')}>+1 day</button><button className="btn" disabled={!picked.size} onClick={() => many(() => studio.shift([...picked], 7), 'Moved a week later')}>+1 week</button><button className="btn danger" disabled={!picked.size} onClick={() => { if (confirm(`Delete ${plural(picked.size, 'post')}? They won’t go out.`)) many(async () => { for (const id of picked) await studio.remove(id); }, 'Deleted'); }}>Delete</button><button className="icon-btn" aria-label="Stop selecting" onClick={() => setPicked(null)}><I.x /></button></div>}
      {templates && <Sheet title="Templates" onClose={() => setTemplates(false)}>{d.templates.length ? <ul className="pub-list">{d.templates.map((t) => <li key={t.id} className="pub-acc"><span className="grow"><span className="title">{t.name}</span><span className="muted small">{t.content.text.slice(0, 80)}</span></span><Link className="btn" style={{ textDecoration: 'none' }} to={`/studio/new?template=${t.id}`}>Use</Link><button className="icon-btn" aria-label={`Delete ${t.name}`} onClick={() => { if (confirm(`Delete the template “${t.name}”?`)) studio.removeTemplate(t.id).catch(say); }}><I.trash /></button></li>)}</ul> : <p className="muted">None yet. While writing a post, choose “Save as a template” in its menu.</p>}</Sheet>}
    </div>
  );
}

function Row({ p, d, picked, onPick }: { p: SocialPost; d: StudioData; picked?: boolean; onPick: () => void }) {
  const m = d.media.find((x) => x.id === p.media[0]), bad = ['failed', 'partial', 'missed'].includes(p.status), done = p.deliveries.filter((x) => x.status === 'posted').length, wait = p.deliveries.find((x) => x.note && x.status !== 'posted')?.note;
  const body = <><Thumb m={m} /><span className="grow"><span className="title">{socialName(p, m)}</span>
    <span className="muted small">{p.scheduledAt ? `${p.status === 'draft' ? 'Planned for ' : ''}${when(p.scheduledAt)} · ` : ''}<span className={bad ? 'late' : ''}>{stand(p)}</span>{p.by === 'assistant' && p.status === 'draft' ? ' by your assistant' : ''}{p.accounts.length ? ` · ${p.status === 'partial' || p.status === 'publishing' ? `${done} of ` : ''}${plural(p.accounts.length, 'account')}` : ''}{p.seriesId ? ' · repeats' : ''}</span>
    {wait && <span className="small muted">{wait}</span>}</span><span className="pfs">{platformsOf(p, d.accounts).map((x) => <Badge key={x} p={x} />)}</span></>;
  return <li>{picked === undefined ? <Link to={`/studio/${p.id}`}>{body}</Link> : <label className="st-pick"><input type="checkbox" checked={picked} onChange={onPick} />{body}</label>}</li>;
}
