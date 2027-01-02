// What an assistant prepared, shown the way it will go out. Nothing here has been
// scheduled yet: the tap is what does it.

import { useState } from 'react';
import { Link } from 'react-router-dom';
import { blocking, platformName, socialName, socialProblems, type SocialPost } from '@margin/shared';
import { settings, toast } from '../../data/store';
import { studio, type StudioData } from '../../data/social';
import { asks, Badge, Gate, plural, say, Tabs, when, zone } from './common';
import { Preview } from './Preview';

export function StudioApprovePage() { return <Gate>{(d) => <Approve d={d} />}</Gate>; }

const AUDIENCE = { public: 'Everyone can see it on YouTube', unlisted: 'Only people with the link can see it on YouTube', private: 'Only you can see it on YouTube' };

function Approve({ d }: { d: StudioData }) {
  const [busy, setBusy] = useState(false), [held, setHeld] = useState<Record<string, string>>({});
  const posts = d.posts.filter(asks).sort((a, b) => Date.parse(a.scheduledAt!) - Date.parse(b.scheduledAt!)), stuck = (p: SocialPost) => blocking(socialProblems(p, d.accounts, d.media)).map((x) => x.text), good = posts.filter((p) => !stuck(p).length);
  const ok = async (ps: SocialPost[]) => {
    setBusy(true);
    try { const r = await studio.approve(ps); setHeld(Object.fromEntries(r.held.map((h) => [h.id, h.error]))); if (r.approved.length) toast(r.approved.length === 1 && ps.length === 1 ? `Scheduled for ${when(ps[0].scheduledAt!)}` : `${plural(r.approved.length, 'post')} scheduled`); } catch (e) { say(e); }
    setBusy(false);
  };
  const no = async (p: SocialPost) => { if (!confirm(`Turn down “${socialName(p)}”? The draft is deleted. Its video clears from your library within about a week.`)) return; setBusy(true); try { await studio.remove(p.id); toast('Turned down'); } catch (e) { say(e); } setBusy(false); };
  return (
    <div className="page st-wide">
      <header className="page-head"><h1>Waiting for your OK</h1></header>
      <Tabs />
      {!posts.length ? <div className="empty"><p>Nothing is waiting.<br />When your assistant prepares a post with a time, it shows up here.</p><Link className="btn" style={{ textDecoration: 'none' }} to="/studio">See all posts</Link></div>
        : <><p className="muted">Your assistant prepared {posts.length === 1 ? 'this' : 'these'}. Nothing goes out until you approve it, and each goes out at its own time.</p>
          <ul className="st-ok">{posts.map((p) => <Card key={p.id} p={p} d={d} busy={busy} problems={[...new Set([...stuck(p), ...(held[p.id] ? [held[p.id]] : [])])]} onOk={() => ok([p])} onNo={() => no(p)} />)}</ul>
          {posts.length > 1 && <div className="pub-foot" style={{ alignItems: 'center', marginTop: 16 }}><button className="btn primary" disabled={busy || !good.length} onClick={() => ok(good)}>{good.length === posts.length ? `Approve all ${posts.length}` : `${good.length === 1 ? 'Approve the one that’s ready' : `Approve ${good.length} of ${posts.length}`}`}</button></div>}</>}
    </div>
  );
}

function Card({ p, d, busy, problems, onOk, onNo }: { p: SocialPost; d: StudioData; busy: boolean; problems: string[]; onOk: () => void; onNo: () => void }) {
  const mine = p.accounts.map((id) => d.accounts.find((a) => a.id === id)).filter((a) => !!a), [id, setId] = useState(mine[0]?.id), a = mine.find((x) => x.id === id) || mine[0], tube = mine.some((x) => x.platform === 'youtube');
  const facts = [tube ? AUDIENCE[p.youtube.privacy] : '', tube && p.youtube.kids !== null ? (p.youtube.kids ? 'marked as made for kids' : 'marked as not made for kids') : '', p.ai ? 'labelled as made with AI' : ''].filter(Boolean);
  return (
    <li aria-label={socialName(p)}>
      <h2>{when(p.scheduledAt!)}</h2>
      <p className="muted small" style={{ margin: 0 }}>{plural(mine.length, 'account')}{p.tz !== settings.tz ? ` · planned in ${zone(p.tz)} time` : ''}</p>
      {mine.length > 1 && <div className="st-which" role="group" aria-label="See how it looks on">{mine.map((x) => <button key={x.id} type="button" aria-pressed={x.id === a?.id} aria-label={`${x.name} on ${platformName(x.platform)}`} onClick={() => setId(x.id)}><Badge p={x.platform} /> {x.name}</button>)}</div>}
      {a && <Preview key={a.id} c={p} a={a} library={d.media} />}
      {facts.length > 0 && <p className="small facts">{facts.join(', ')}.</p>}
      {problems.length > 0 && <div className="notice" role="alert">{problems.map((t) => <div key={t}>{t}</div>)}</div>}
      <div className="row"><button className="btn primary" disabled={busy || problems.length > 0} onClick={onOk}>Approve</button><Link className="btn" style={{ textDecoration: 'none' }} to={`/studio/${p.id}`}>Change</Link><button className="btn ghost" disabled={busy} onClick={onNo}>Turn down</button></div>
    </li>
  );
}
