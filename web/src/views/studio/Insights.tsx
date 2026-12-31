import { useEffect, useMemo, useState, type PointerEvent } from 'react';
import { Link } from 'react-router-dom';
import { addDays, audience, bestTags, bestTimes, contentIdeas, describeSlot, engagement, formatDay, growth, inRange, instantToLocal, METRICS, MIN_FOR_TIMES, platformName, todayIn, topItems, totals, type FollowerDay, type Metric, type SocialItem } from '@margin/shared';
import { settings, toast } from '../../data/store';
import { studio, type StudioData } from '../../data/social';
import { Badge, byBrand, Gate, plural, say, Tabs } from './common';

export function StudioInsightsPage() { return <Gate>{(d) => <Insights d={d} />}</Gate>; }

const NAMES: Record<Metric, string> = { views: 'Views', reach: 'Reach', impressions: 'Impressions', likes: 'Likes', comments: 'Comments', shares: 'Shares', saves: 'Saves' };
const num = (n: number | null | undefined) => (n == null ? '–' : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 10_000 ? `${(n / 1000).toFixed(n >= 1e5 ? 0 : 1)}K` : n.toLocaleString());
const pct = (n: number | null) => (n == null ? '–' : `${(n * 100).toFixed(1)}%`);

function Insights({ d }: { d: StudioData }) {
  const tz = settings.tz, today = todayIn(tz), [raw, setRaw] = useState<{ items: SocialItem[]; followers: FollowerDay[] } | null>(null), [err, setErr] = useState(''), [days, setDays] = useState(30), [who, setWho] = useState(''), [busy, setBusy] = useState(false), [by, setBy] = useState<Metric | 'engagement'>('views');
  useEffect(() => { studio.insights().then(setRaw, (e) => setErr((e as Error).message)); }, []);
  const mine = who ? d.accounts.filter((a) => (who.startsWith('b:') ? a.brandId === who.slice(2) : a.id === who)) : d.accounts, ids = new Set(mine.map((a) => a.id)), from = addDays(today, -days);
  const all = useMemo(() => (raw?.items || []).filter((i) => ids.has(i.accountId)), [raw, who, d]), now = useMemo(() => inRange(all, from, today, tz), [all, days]), before = useMemo(() => inRange(all, addDays(from, -days), addDays(from, -1), tz), [all, days]);
  const refresh = async () => { setBusy(true); try { setRaw(await studio.refreshInsights()); await studio.load(); toast('Up to date'); } catch (e) { say(e); } finally { setBusy(false); } };
  const t = totals(now), p = totals(before), times = bestTimes(all, tz), tags = bestTags(all), top = topItems(now, 8), ideas = contentIdeas(all, mine, today, tz), read = d.accounts.filter((a) => a.canStats && (a.platform !== 'x' || d.prefs.xStats)), silent = d.accounts.filter((a) => !read.includes(a)), faults = mine.filter((a) => a.status === 'ok' && a.error);
  const change = (a: number | null, b: number | null) => (a == null || !b || before.length < 2 ? null : (a - b) / b);
  const Tile = ({ label, v, was, text }: { label: string; v: number | null; was?: number | null; text?: string }) => { const c = was === undefined ? null : change(v, was); return <div><b>{text ?? num(v)}</b><span>{label}</span>{c != null && <small className={c < 0 ? 'late' : 'st-up'}>{c >= 0 ? 'Up' : 'Down'} {Math.abs(Math.round(c * 100))}%</small>}</div>; };
  const compare = mine.map((a) => { const l = now.filter((i) => i.accountId === a.id), x = totals(l); return { a, x, value: by === 'engagement' ? x.engagement : by === 'views' ? x.views ?? x.impressions : x[by] }; }).sort((x, y) => (y.value ?? -1) - (x.value ?? -1)), peak = Math.max(1, ...compare.map((x) => x.value ?? 0));
  const gained = mine.map((a) => growth(raw?.followers || [], a.id, from, today)).filter((g) => g?.change != null).reduce<number | null>((n, g) => (n ?? 0) + g!.change!, null), followers = mine.some((a) => a.followers != null) ? mine.reduce((n, a) => n + (a.followers ?? 0), 0) : null;
  return (
    <div className="page st-page dash">
      <header className="page-head"><h1>Social Studio</h1><span className="spacer" /><button className="btn" disabled={busy || !d.accounts.length} onClick={refresh}>{busy ? 'Reading…' : 'Update'}</button></header><Tabs />
      <div className="row" style={{ margin: '14px 0' }}><div className="seg" role="group" aria-label="Period">{[7, 30, 90].map((n) => <button key={n} aria-pressed={days === n} onClick={() => setDays(n)}>{n} days</button>)}</div>{d.accounts.length > 1 && <select className="st-in" aria-label="Accounts" value={who} onChange={(e) => setWho(e.target.value)}><option value="">All accounts</option>{byBrand(d.accounts, d.brands).filter((g) => g.brand).map((g) => <option key={g.brand!.id} value={`b:${g.brand!.id}`}>{g.brand!.name}</option>)}{d.accounts.map((a) => <option key={a.id} value={a.id}>{a.name} · {platformName(a.platform)}</option>)}</select>}{now.length > 0 && <><button className="btn ghost" onClick={() => studio.csv().catch(say)}>Export CSV</button><button className="btn ghost" onClick={() => print()}>Print report</button></>}</div>
      {err && <div className="notice" role="alert">{err}</div>}
      {faults.length > 0 && <div className="notice">{faults.map((a) => <div key={a.id}>{a.name} on {platformName(a.platform)}. {a.error}</div>)}</div>}
      {!raw ? !err && <p className="empty" role="status">Loading…</p> : !now.length ? <p className="empty">{!d.accounts.length ? <>Connect an account to see how your posts do. <Link to="/studio/accounts">Accounts</Link></> : all.length ? 'Nothing was posted in this period.' : 'No numbers yet. Margin reads them every few hours after an account is connected, including posts you made elsewhere.'}</p> : <>
        <div className="stats st-tiles"><Tile label="Views" v={t.views ?? t.impressions} was={p.views ?? p.impressions} />{t.reach != null && <Tile label="Reach" v={t.reach} was={p.reach} />}<Tile label="Engagement" v={t.engagement} was={p.engagement} /><Tile label="Engagement rate" v={t.rate} text={pct(t.rate)} />{followers != null && <div><b>{num(followers)}</b><span>Followers</span>{gained != null && gained !== 0 && <small className={gained < 0 ? 'late' : 'st-up'}>{gained > 0 ? '+' : ''}{gained.toLocaleString()}</small>}</div>}<Tile label="Posts" v={t.posts} was={p.posts} /></div>
        <p className="small muted">{days} days, against the {days} before. Likes {num(t.likes)}, comments {num(t.comments)}, shares {num(t.shares)}, saves {num(t.saves)}. A dash means the platform doesn’t report it.</p>
        <div className="dash-grid">
          <section><div className="lbl"><h2>Compare accounts</h2><select className="st-in small" aria-label="Compare by" value={by} onChange={(e) => setBy(e.target.value as Metric)}>{(['views', 'engagement', ...METRICS.filter((m) => m !== 'views')] as const).map((m) => <option key={m} value={m}>{m === 'engagement' ? 'Engagement' : NAMES[m]}</option>)}</select></div>
            <ul className="hbars st-bars">{compare.map(({ a, x, value }) => <li key={a.id} title={`${a.name} on ${platformName(a.platform)}: ${x.posts} posts, ${num(x.engagement)} engagement, rate ${pct(x.rate)}`}><span className="n"><Badge p={a.platform} /> {a.name}</span><span className="b"><i style={{ width: `${((value ?? 0) / peak) * 100}%` }} /></span><b>{num(value)}</b></li>)}</ul></section>
          <Followers days={raw.followers} d={d} ids={mine.map((a) => a.id)} from={from} today={today} />
          <section><h2>When your posts do better</h2>{times.ideas.length ? <><ul className="hbars st-bars">{times.ideas.map((x) => <li key={`${x.dow}${x.hour}`} title={`${x.posts} posts`}><span className="n">{describeSlot(x)}</span><span className="b"><i style={{ width: `${Math.min(100, ((x.lift - 1) / Math.max(0.01, times.ideas[0].lift - 1)) * 100)}%` }} /></span><b>+{Math.round((x.lift - 1) * 100)}%</b></li>)}</ul><p className="small muted">Views against your usual, from {times.from} posts, in {tz.split('/').pop()!.replace(/_/g, ' ')} time. The bigger the sample, the more you can trust it.</p></> : <p className="muted">Not enough to go on yet. This needs {MIN_FOR_TIMES} posts with view counts; you have {times.from}.</p>}</section>
          <section><h2>What to do next</h2>{ideas.length ? <ul className="st-ideas">{ideas.map((x) => <li key={x.text}>{x.text}<br /><span className="small muted">{x.why}</span></li>)}</ul> : <p className="muted">Ideas show up here once some posts stand out.</p>}{tags.length > 0 && <><h2 style={{ marginTop: 18 }}>Hashtags on your better posts</h2><div className="chips">{tags.map((x) => <span key={x.tag} className="chip neutral" title={`${x.posts} posts`}>{x.tag} · {x.lift.toFixed(1)}×</span>)}</div></>}</section>
        </div>
        <h2 style={{ marginTop: 26 }}>Best posts</h2>
        <div className="table-scroll"><table className="card-table st-table"><thead><tr><th>Post</th><th>Account</th><th>Date</th>{METRICS.filter((m) => t[m] != null).map((m) => <th key={m} className="r">{NAMES[m]}</th>)}</tr></thead><tbody>{top.map(({ item: i, lift }) => { const a = d.accounts.find((x) => x.id === i.accountId)!; return <tr key={i.accountId + i.remoteId}><th scope="row"><div>{i.url ? <a href={i.url} target="_blank" rel="noreferrer">{i.text.split('\n')[0].slice(0, 90) || 'Open post'}</a> : i.text.split('\n')[0].slice(0, 90) || 'No caption'}{lift && lift >= 1.5 && <span className="chip neutral">{lift.toFixed(1)}× usual</span>}</div></th><td><Badge p={i.platform} /> {a.name}</td><td>{formatDay(instantToLocal(Date.parse(i.at), tz).date, today)}</td>{METRICS.filter((m) => t[m] != null).map((m) => <td key={m} className="r">{num(i.metrics[m])}</td>)}</tr>; })}</tbody></table></div>
      </>}
      {silent.length > 0 && raw && <p className="small muted">{[...new Set(silent.map((a) => (a.platform === 'x' ? 'X charges to read numbers, so it’s off. Turn it on in Accounts.' : a.platform === 'linkedin' ? 'LinkedIn only shares numbers with approved business apps.' : `${platformName(a.platform)} wasn’t given permission to share numbers.`)))].join(' ')}</p>}
      {now.some((i) => audience(i.metrics) == null && engagement(i.metrics) != null) && <p className="small muted">Bluesky doesn’t count views, so those posts only show reactions.</p>}
    </div>
  );
}

function Followers({ days, d, ids, from, today }: { days: FollowerDay[]; d: StudioData; ids: string[]; from: string; today: string }) {
  const have = ids.filter((id) => days.filter((x) => x.accountId === id && x.date >= from).length > 1), [pick, setPick] = useState(''), [at, setAt] = useState<number | null>(null), id = have.includes(pick) ? pick : have[0];
  if (!id) return <section><h2>Followers</h2><p className="muted">The line starts once there are two days of counts.</p></section>;
  const l = days.filter((x) => x.accountId === id && x.date >= from && x.date <= today), lo = Math.min(...l.map((x) => x.followers)), hi = Math.max(...l.map((x) => x.followers)), pad = Math.max(1, (hi - lo) * 0.15), W = 320, H = 120, x = (i: number) => (i / (l.length - 1)) * W, y = (v: number) => H - 8 - ((v - lo + pad) / (hi - lo + 2 * pad)) * (H - 16), i = at ?? l.length - 1, p = l[i];
  const move = (e: PointerEvent<SVGSVGElement>) => { const r = e.currentTarget.getBoundingClientRect(); setAt(Math.max(0, Math.min(l.length - 1, Math.round(((e.clientX - r.left) / r.width) * (l.length - 1))))); };
  return (
    <section><div className="lbl"><h2>Followers</h2>{have.length > 1 && <select className="st-in small" aria-label="Followers of" value={id} onChange={(e) => { setPick(e.target.value); setAt(null); }}>{have.map((k) => { const a = d.accounts.find((z) => z.id === k)!; return <option key={k} value={k}>{a.name} · {platformName(a.platform)}</option>; })}</select>}</div>
      <p className="st-now"><b>{p.followers.toLocaleString()}</b> <span className="muted small">{formatDay(p.date, today)}</span></p>
      <svg className="st-line" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Followers from ${l[0].followers.toLocaleString()} to ${l[l.length - 1].followers.toLocaleString()} over ${plural(l.length, 'day')}`} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)}><path className="base" d={`M0 ${H - 1}H${W}`} /><path className="line" d={l.map((v, k) => `${k ? 'L' : 'M'}${x(k).toFixed(1)} ${y(v.followers).toFixed(1)}`).join('')} />{at != null && <path className="cross" d={`M${x(i)} 0V${H}`} />}<circle cx={Math.max(4, Math.min(W - 4, x(i)))} cy={y(p.followers)} r="4" /></svg>
      <div className="st-axis small muted"><span>{formatDay(l[0].date, today)}</span><span>{formatDay(l[l.length - 1].date, today)}</span></div>
    </section>
  );
}
