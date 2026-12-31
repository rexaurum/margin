import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, useNavigate, useParams } from 'react-router-dom';
import { addDays, CAPTION_LIMITS, captionFor, emptyPublish, formatDay, formatTime, instantToLocal, localToInstant, PLATFORM_NAMES, PLATFORMS, publishFinal, publishLocked, publishName, publishProblems, TITLE_LIMIT, todayIn, type Platform, type PublishAccount, type PublishContent, type PublishPost, type PublishWhen } from '@margin/shared';
import { settings, toast } from '../data/store';
import { account } from '../data/sync';
import { publishing, usePublish, type PublishData } from '../data/publish';
import { I } from '../ui/icons';
import { Menu } from '../ui/Menu';

const SHORT: Record<Platform, string> = { youtube: 'YT', facebook: 'FB', instagram: 'IG', tiktok: 'TT', threads: 'TH' };
const Badge = ({ p }: { p: Platform }) => <span className="pf" title={PLATFORM_NAMES[p]} aria-label={PLATFORM_NAMES[p]}>{SHORT[p]}</span>;
const when = (iso: string) => { const l = instantToLocal(Date.parse(iso), settings.tz); return `${formatDay(l.date, todayIn(settings.tz))}, ${formatTime(l.time)}`; };
const say = (e: unknown) => toast((e as Error).message);

/** loads the data and handles everything that isn't "ready" */
function Gate({ title, children }: { title: string; children: (d: PublishData) => ReactNode }) {
  const { data, error } = usePublish();
  if (data?.configured) return <>{error && <div className="notice" role="alert">{error}</div>}{children(data)}</>;
  return (
    <div className="page">
      <header className="page-head"><h1>{title}</h1></header>
      {!account.token ? <p className="empty">Publishing runs on your Margin server. <Link to="/settings">Sign in</Link> to use it.</p>
        : !data ? <p className="empty" role="status">{error || 'Loading…'}</p>
        : !data.owner ? <p className="empty">Only the owner of this Margin server can publish.</p>
        : (
          <section className="card">
            <h2>Set up publishing</h2>
            <p>Margin plans your videos. Post for Me, a separate paid service (from US$10 a month), delivers them to YouTube, Facebook, Instagram, TikTok and Threads.</p>
            <ol className="steps">
              <li>Sign up at <a href="https://www.postforme.dev" target="_blank" rel="noreferrer">postforme.dev</a> and create a <b>Quick Start</b> project.</li>
              <li>Create an API key in that project.</li>
              <li>In your Fly.io app, open <b>Secrets</b> and add the key as <code>MARGIN_POSTFORME_KEY</code>.</li>
              <li>When the app has restarted, reload this page.</li>
            </ol>
            <p className="muted small">Treat the key like a password. It stays on your server and is never sent to this device.</p>
          </section>
        )}
    </div>
  );
}

const Tabs = () => <nav className="seg pub-tabs" aria-label="Publish"><NavLink to="/publish" end>Posts</NavLink><NavLink to="/publish/pages">Pages</NavLink></nav>;

// --- the list ---------------------------------------------------------------
export function PublishPage() {
  return <Gate title="Publish">{(d) => <Posts d={d} />}</Gate>;
}

function Posts({ d }: { d: PublishData }) {
  const nav = useNavigate();
  const today = todayIn(settings.tz);
  const time = (p: PublishPost) => Date.parse(p.scheduledAt || p.updatedAt);
  const trouble = d.posts.filter((p) => p.status === 'failed' || p.status === 'partial').sort((a, b) => time(b) - time(a));
  const ahead = d.posts.filter((p) => ['sending', 'scheduled', 'processing'].includes(p.status)).sort((a, b) => time(a) - time(b));
  const drafts = d.posts.filter((p) => p.status === 'draft').sort((a, b) => time(b) - time(a));
  const posted = d.posts.filter((p) => p.status === 'posted').sort((a, b) => time(b) - time(a));
  const byDay = new Map<string, PublishPost[]>();
  for (const p of ahead) { const k = instantToLocal(time(p), settings.tz).date; byDay.set(k, [...(byDay.get(k) || []), p]); }
  const list = (ps: PublishPost[]) => <ul className="pub-list">{ps.map((p) => <Row key={p.id} p={p} accounts={d.accounts} />)}</ul>;
  return (
    <div className="page">
      <header className="page-head"><h1>Publish</h1><span className="spacer" />{d.accounts.length > 0 && <button className="btn primary" onClick={() => nav('/publish/new')}><I.plus width={17} height={17} /> New post</button>}</header>
      <Tabs />
      {!d.accounts.length && <p className="empty">Connect your pages first.<br /><Link className="btn primary" style={{ marginTop: 14, textDecoration: 'none' }} to="/publish/pages">Connect a page</Link></p>}
      {trouble.length > 0 && <section><h2 className="group-title overdue">Needs a look · {trouble.length}</h2>{list(trouble)}</section>}
      {[...byDay].map(([day, ps]) => <section key={day}><h2 className="group-title">{formatDay(day, today, { long: true })}</h2>{list(ps)}</section>)}
      {drafts.length > 0 && <section><h2 className="group-title">Drafts · {drafts.length}</h2>{list(drafts)}</section>}
      {d.accounts.length > 0 && !d.posts.length && <p className="empty">Nothing scheduled yet. Add a video, choose your pages and pick a time.</p>}
      {posted.length > 0 && <details open={!ahead.length && !drafts.length}><summary>Posted · {posted.length}</summary>{list(posted)}</details>}
    </div>
  );
}

const STATUS: Record<PublishPost['status'], string> = { draft: 'Draft', sending: 'Confirming with Post for Me', scheduled: 'Scheduled', processing: 'Posting now', posted: 'Posted', partial: 'Some pages failed', failed: 'Not posted' };
function Row({ p, accounts }: { p: PublishPost; accounts: PublishAccount[] }) {
  const on = PLATFORMS.filter((x) => p.accounts.some((id) => accounts.find((a) => a.id === id)?.platform === x));
  const bad = p.status === 'failed' || p.status === 'partial';
  return (
    <li><Link to={`/publish/${p.id}`}>
      <span className="grow"><span className="title">{publishName(p)}</span>
        <span className="muted small">{p.scheduledAt && p.status !== 'draft' ? `${when(p.scheduledAt)} · ` : ''}<span className={bad ? 'late' : ''}>{STATUS[p.status]}</span>{p.accounts.length ? ` · ${p.accounts.length} page${p.accounts.length === 1 ? '' : 's'}` : ''}</span>
        {p.error && !bad && <span className="small late">{p.error}</span>}
      </span>
      <span className="pfs">{on.map((x) => <Badge key={x} p={x} />)}</span>
    </Link></li>
  );
}

// --- pages (connected accounts) -----------------------------------------------
export function PublishAccountsPage() {
  return <Gate title="Publish">{(d) => <Accounts d={d} />}</Gate>;
}

const groupByBrand = (accounts: PublishAccount[]) => {
  const m = new Map<string, PublishAccount[]>();
  for (const a of accounts) m.set(a.brand, [...(m.get(a.brand) || []), a]);
  return [...m].sort(([a], [b]) => Number(!a) - Number(!b) || a.localeCompare(b));
};

function Accounts({ d }: { d: PublishData }) {
  const [busy, setBusy] = useState(false);
  const waiting = useRef(false);
  const refresh = async (quiet = false) => { setBusy(true); try { await publishing.refreshAccounts(); } catch (e) { if (!quiet) say(e); } finally { setBusy(false); } };
  // connecting happens in another tab: look again when they come back
  useEffect(() => {
    refresh(true);
    const back = () => { if (document.visibilityState === 'visible' && waiting.current) { waiting.current = false; refresh(); } };
    document.addEventListener('visibilitychange', back); window.addEventListener('focus', back);
    return () => { document.removeEventListener('visibilitychange', back); window.removeEventListener('focus', back); };
  }, []);
  const connect = async (p: Platform) => {
    const w = window.open('', '_blank'); // opened by the tap itself, or the browser blocks it
    try {
      const url = await publishing.connect(p);
      waiting.current = true;
      if (w) { w.opener = null; w.location.href = url; } else location.href = url;
    } catch (e) { w?.close(); say(e); }
  };
  const brand = (a: PublishAccount) => { const n = prompt(`Which brand is ${a.username} for? Pages with the same brand are grouped, so you can pick them together.`, a.brand); if (n !== null) publishing.setBrand(a.id, n).catch(say); };
  const drop = (a: PublishAccount) => {
    const n = d.posts.filter((p) => !publishFinal(p.status) && p.status !== 'draft' && p.accounts.includes(a.id)).length;
    if (confirm(`Disconnect ${a.username} (${PLATFORM_NAMES[a.platform]})?${n ? ` ${n} scheduled post${n === 1 ? '' : 's'} won’t go out there.` : ''}`)) publishing.disconnect(a.id).catch(say);
  };
  return (
    <div className="page">
      <header className="page-head"><h1>Publish</h1><span className="spacer" /><button className="btn" disabled={busy} onClick={() => refresh()}>{busy ? 'Checking…' : 'Check again'}</button></header>
      <Tabs />
      <h2 className="group-title">Connect a page</h2>
      <div className="row">{PLATFORMS.map((p) => <button key={p} className="btn" onClick={() => connect(p)}><I.plus width={16} height={16} /> {PLATFORM_NAMES[p]}</button>)}</div>
      <p className="muted small">Sign in on the platform’s own page, where Post for Me is named as the app. Repeat for each page or channel. Instagram accounts must be Business or Creator.</p>
      {groupByBrand(d.accounts).map(([b, as]) => (
        <section key={b}>
          <h2 className="group-title">{b || 'No brand yet'}</h2>
          <ul className="pub-list">{as.map((a) => (
            <li key={a.id} className="pub-acc"><Badge p={a.platform} /><span className="grow"><span className="title">{a.username}</span><span className="small">{a.connected ? <span className="muted">{PLATFORM_NAMES[a.platform]}</span> : <span className="late">Signed out. Connect {PLATFORM_NAMES[a.platform]} again.</span>}</span></span>
              <Menu label={`Options for ${a.username} on ${PLATFORM_NAMES[a.platform]}`}><button onClick={() => brand(a)}>{a.brand ? 'Change brand' : 'Set brand'}</button><button className="danger" onClick={() => drop(a)}>Disconnect</button></Menu></li>
          ))}</ul>
        </section>
      ))}
    </div>
  );
}

// --- writing a post -----------------------------------------------------------
export function PublishPostPage() {
  const { id = 'new' } = useParams();
  return <Gate title="Publish">{(d) => {
    const post = d.posts.find((p) => p.id === id);
    if (id !== 'new' && !post) return <div className="page"><p className="empty">This post isn’t here any more. <Link to="/publish">All posts</Link></p></div>;
    if (post && publishLocked(post)) return <Sent key={post.id + post.status} p={post} d={d} />;
    return <Composer key={id} post={post} d={d} />;
  }}</Gate>;
}

interface Form { content: PublishContent; date: string; time: string }
/** work in progress, so leaving the page and coming back loses nothing */
const unsaved = new Map<string, { form: Form; id: string; seen: string | null }>();

function Composer({ post, d }: { post?: PublishPost; d: PublishData }) {
  const nav = useNavigate();
  const slot = post?.id || 'new', kept = unsaved.get(slot);
  const tz = settings.tz, today = todayIn(tz);
  const [id] = useState(() => kept?.id || post?.id || crypto.randomUUID());
  const [form, setForm] = useState<Form>(() => {
    if (kept) return kept.form;
    const at = post?.scheduledAt ? instantToLocal(Date.parse(post.scheduledAt), tz) : { date: addDays(today, 1), time: '18:00' };
    const { id: _i, status: _s, scheduledAt: _a, error: _e, results: _r, createdAt: _c, updatedAt: _u, ...content } = post || ({ ...emptyPublish() } as PublishPost);
    return { content, ...at };
  });
  const seen = useRef<string | null>(kept ? kept.seen : post?.updatedAt ?? null);
  const [dirty, setDirty] = useState(!!kept);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string[]>([]);
  const [up, setUp] = useState<{ part: number; name: string } | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const stop = useRef<AbortController | null>(null);
  const c = form.content;
  const change = (f: Partial<Form>) => { setForm((x) => ({ ...x, ...f })); setDirty(true); setProblem([]); };
  const edit = (f: Partial<PublishContent>) => { setForm((x) => ({ ...x, content: { ...x.content, ...f } })); setDirty(true); setProblem([]); };

  useEffect(() => { if (dirty) unsaved.set(slot, { form, id, seen: seen.current }); else unsaved.delete(slot); }, [form, dirty]);
  useEffect(() => {
    if (!dirty && !up) return;
    const w = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', w);
    return () => window.removeEventListener('beforeunload', w);
  }, [dirty, up]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  useEffect(() => () => stop.current?.abort(), []);

  const pick = async (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith('video/')) return setProblem(['Choose a video file, such as an MP4 or MOV.']);
    stop.current?.abort();
    const ac = (stop.current = new AbortController());
    setProblem([]); setUp({ part: 0, name: file.name }); setPreview(URL.createObjectURL(file)); // the old video stays until the new one is up
    try {
      const media = await publishing.upload(file, (part) => { if (stop.current === ac) setUp({ part, name: file.name }); }, ac.signal);
      if (stop.current === ac) edit({ media });
    } catch (e) { if (stop.current === ac) { setPreview(null); if (!ac.signal.aborted) setProblem([(e as Error).message]); } }
    finally { if (stop.current === ac) setUp(null); }
  };

  const chosen = c.accounts.map((x) => d.accounts.find((a) => a.id === x)).filter((a): a is PublishAccount => !!a);
  const on = (p: Platform) => chosen.some((a) => a.platform === p);
  const toggle = (ids: string[], add: boolean) => edit({ accounts: add ? [...new Set([...c.accounts, ...ids])] : c.accounts.filter((x) => !ids.includes(x)) });

  const save = async (kind: PublishWhen['kind']) => {
    if (kind !== 'draft') {
      const p = publishProblems(c, d.accounts);
      if (kind === 'at' && (!form.date || !form.time)) p.push('Choose a day and time.');
      if (p.length) return setProblem(p);
    }
    if (kind === 'now' && !confirm(`Post to ${c.accounts.length} page${c.accounts.length === 1 ? '' : 's'} right now? This can’t be undone from Margin.`)) return;
    setBusy(true); setProblem([]);
    try {
      const w: PublishWhen = kind === 'at' ? { kind, at: new Date(localToInstant(form.date, form.time, tz)).toISOString() } : { kind };
      const p = await publishing.save(id, c, w, seen.current);
      unsaved.delete(slot); setDirty(false);
      if (p.error) toast(p.error);
      else toast(p.status === 'scheduled' ? `Scheduled for ${when(p.scheduledAt!)}` : p.status === 'draft' ? 'Draft saved' : p.status === 'sending' ? 'Waiting for Post for Me to confirm' : 'Posting now');
      nav('/publish');
    } catch (e) {
      setProblem([(e as Error).message]);
      // the attempt itself may have been recorded; a real clash (409) must still be looked at
      if ((e as { status?: number }).status !== 409) try { const l = (await publishing.load())?.posts.find((p) => p.id === id); if (l) { seen.current = l.updatedAt; unsaved.set(slot, { form, id, seen: l.updatedAt }); } } catch { /* offline */ }
    } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!confirm(post?.status === 'scheduled' ? 'Delete this post? It won’t go out.' : 'Delete this draft?')) return;
    try { if (post) await publishing.remove(id); unsaved.delete(slot); setDirty(false); nav('/publish'); } catch (e) { setProblem([(e as Error).message]); }
  };

  const scheduled = post?.status === 'scheduled';
  return (
    <div className="page pub-form">
      <header className="page-head"><Link className="icon-btn" to="/publish" aria-label="All posts"><I.back /></Link><h1>{scheduled ? 'Scheduled post' : post ? 'Draft' : 'New post'}</h1><span className="spacer" />{(post || dirty) && <Menu label="Post options"><button className="danger" onClick={remove}>{post ? 'Delete' : 'Discard'}</button></Menu>}</header>
      {post?.error && <div className="notice" role="alert">{post.error}</div>}

      <section aria-label="Video">
        {preview && <video src={preview} controls playsInline muted />}
        {up ? <div className="pub-up"><div className="row"><span className="grow">Uploading {up.name}</span><span className="muted">{Math.round(up.part * 100)}%</span><button className="btn" onClick={() => { stop.current?.abort(); stop.current = null; setUp(null); setPreview(null); }}>Cancel</button></div><progress max={1} value={up.part} aria-label="Upload progress" /><p className="muted small">Keep Margin open until this finishes.</p></div>
          : <label className={`btn file${c.media ? '' : ' primary'}`}><input type="file" accept="video/*" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />{c.media ? 'Replace video' : 'Choose a video'}</label>}
        {c.media && !up && <p className="small muted">{c.media.name} is uploaded. Keep your own copy: it’s deleted there once posted.</p>}
      </section>

      <section>
        <label className="lbl" htmlFor="pub-caption">Caption</label>
        <textarea id="pub-caption" rows={5} value={c.caption} placeholder="What’s this about? Add hashtags here too." onChange={(e) => edit({ caption: e.target.value })} />
      </section>

      <section>
        <h2 className="lbl">Pages</h2>
        {groupByBrand(d.accounts).map(([b, as]) => {
          const ids = as.filter((a) => a.connected).map((a) => a.id), every = ids.length > 0 && ids.every((x) => c.accounts.includes(x));
          return (
            <fieldset key={b} className="pub-brand"><legend>{b || (d.accounts.some((a) => a.brand) ? 'Other pages' : 'Your pages')}</legend>
              {ids.length > 1 && <button className="btn ghost" onClick={() => toggle(ids, !every)}>{every ? 'Clear' : 'Choose all'}</button>}
              <div className="pub-picks">{as.map((a) => <label key={a.id} className={c.accounts.includes(a.id) ? 'on' : ''}><input type="checkbox" checked={c.accounts.includes(a.id)} disabled={!a.connected && !c.accounts.includes(a.id)} onChange={(e) => toggle([a.id], e.target.checked)} /><Badge p={a.platform} /><span className="grow">{a.username}{!a.connected && <span className="late small"> · signed out</span>}</span></label>)}</div>
            </fieldset>
          );
        })}
      </section>

      {chosen.length > 0 && <details className="pub-each"><summary>Different captions for some pages{Object.values(c.captions).some((v) => v.trim()) ? ' · in use' : ''}</summary>
        {chosen.map((a) => { const n = [...captionFor(c, a.id)].length, max = CAPTION_LIMITS[a.platform]; return (
          <div key={a.id}><label className="lbl" htmlFor={`cap-${a.id}`}><Badge p={a.platform} /> {a.username}<span className={n > max ? 'late' : 'muted'}>{n} of {max}</span></label>
            <textarea id={`cap-${a.id}`} rows={2} value={c.captions[a.id] || ''} placeholder="Same as the main caption" onChange={(e) => edit({ captions: { ...c.captions, [a.id]: e.target.value } })} /></div>); })}
      </details>}

      {on('youtube') && <section className="card"><h2>YouTube</h2>
        <label htmlFor="yt-title">Title · {[...c.title.trim()].length} of {TITLE_LIMIT}</label><input id="yt-title" type="text" value={c.title} onChange={(e) => edit({ title: e.target.value })} />
        <label htmlFor="yt-who">Who can see it</label><select id="yt-who" value={c.youtubePrivacy} onChange={(e) => edit({ youtubePrivacy: e.target.value as PublishContent['youtubePrivacy'] })}><option value="public">Everyone</option><option value="unlisted">Anyone with the link</option><option value="private">Only me</option></select>
        <label className="tick-row"><input type="checkbox" checked={c.madeForKids} onChange={(e) => edit({ madeForKids: e.target.checked })} /> Made for kids</label>
      </section>}

      {on('tiktok') && <section className="card"><h2>TikTok</h2>
        <label htmlFor="tt-who">Who can see it</label><select id="tt-who" value={c.tiktokPrivacy || ''} onChange={(e) => edit({ tiktokPrivacy: (e.target.value || null) as PublishContent['tiktokPrivacy'] })}><option value="">Choose…</option><option value="public">Everyone</option><option value="private">Only me</option></select>
        <label className="tick-row"><input type="checkbox" checked={c.tiktokComment} onChange={(e) => edit({ tiktokComment: e.target.checked })} /> Allow comments</label>
        <label className="tick-row"><input type="checkbox" checked={c.tiktokDuet} onChange={(e) => edit({ tiktokDuet: e.target.checked })} /> Allow duets</label>
        <label className="tick-row"><input type="checkbox" checked={c.tiktokStitch} onChange={(e) => edit({ tiktokStitch: e.target.checked })} /> Allow stitches</label>
        <p className="muted small">TikTok asks you to choose these for every post. By posting, you agree to TikTok’s <a href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" target="_blank" rel="noreferrer">Music Usage Confirmation</a>.</p>
      </section>}

      {(on('youtube') || on('tiktok')) && <label className="tick-row"><input type="checkbox" checked={c.aiMade} onChange={(e) => edit({ aiMade: e.target.checked })} /> Label as realistic AI-made or altered content (YouTube and TikTok)</label>}

      <section>
        <h2 className="lbl">When</h2>
        <div className="row pub-when"><input type="date" aria-label="Day" min={today} value={form.date} onChange={(e) => change({ date: e.target.value })} /><input type="time" aria-label="Time" value={form.time} onChange={(e) => change({ time: e.target.value })} /><span className="muted small">{tz.replace(/_/g, ' ')} time</span></div>
      </section>

      {problem.length > 0 && <div className="notice" role="alert">{problem.length === 1 ? problem[0] : <ul>{problem.map((x) => <li key={x}>{x}</li>)}</ul>}</div>}
      <div className="pub-foot">
        <button className="btn primary" disabled={busy || !!up} onClick={() => save('at')}>{busy ? 'Saving…' : scheduled ? 'Save changes' : 'Schedule'}</button>
        <button className="btn" disabled={busy || !!up} onClick={() => save('draft')}>{scheduled ? 'Unschedule' : 'Save draft'}</button>
        <button className="btn ghost" disabled={busy || !!up} onClick={() => save('now')}>Post now</button>
      </div>
    </div>
  );
}

// --- on its way, or done --------------------------------------------------------
function Sent({ p, d }: { p: PublishPost; d: PublishData }) {
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  const done = publishFinal(p.status), bad = p.results.filter((r) => !r.ok).length;
  const again = async () => { setBusy(true); try { nav(`/publish/${(await publishing.again(p.id)).id}`); toast('New draft for the pages that failed. Upload the video again.'); } catch (e) { say(e); } finally { setBusy(false); } };
  const remove = () => { if (confirm('Remove this from Margin? Anything already posted stays on your pages.')) publishing.remove(p.id).then(() => nav('/publish'), say); };
  return (
    <div className="page">
      <header className="page-head"><Link className="icon-btn" to="/publish" aria-label="All posts"><I.back /></Link><h1>{STATUS[p.status]}</h1><span className="spacer" />{done && <Menu label="Post options"><button className="danger" onClick={remove}>Remove from this list</button></Menu>}</header>
      <p style={{ marginTop: 0 }}><b>{publishName(p)}</b>{p.scheduledAt && <span className="muted"> · {when(p.scheduledAt)}</span>}</p>
      {p.error && <div className="notice" role="alert">{p.error}</div>}
      {!done && <p className="muted" role="status">{p.status === 'sending' ? 'Margin is checking that Post for Me has this. It won’t be sent twice.' : p.status === 'scheduled' ? 'About to go out, so it can’t be changed now.' : 'This can take a few minutes. You can leave this page.'}</p>}
      <ul className="pub-list">{p.accounts.map((id) => {
        const a = d.accounts.find((x) => x.id === id), r = p.results.find((x) => x.accountId === id);
        return <li key={id} className="pub-acc">{a && <Badge p={a.platform} />}<span className="grow"><span className="title">{a?.username || 'A page you disconnected'}</span><span className={`small ${r && !r.ok ? 'late' : 'muted'}`}>{r ? (r.ok ? 'Posted' : r.error) : done ? 'No result' : 'Waiting'}</span></span>{r?.ok && r.url && <a className="btn" href={r.url} target="_blank" rel="noreferrer">View</a>}</li>;
      })}</ul>
      {done && (bad > 0 || p.status === 'failed') && <p><button className="btn primary" disabled={busy} onClick={again}>Try the failed pages again</button></p>}
    </div>
  );
}
