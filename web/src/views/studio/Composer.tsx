import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  addDays, bestTags, bestTimes, blocking, captionFor, describeSlot, dow, emptySocial, formatFor, instantToLocal, isShort, isValidDate, localToInstant, mediaFor, noteText, parseTags, perOf, plainText, PLATFORM, platformName, socialEditable, socialProblems, textLength, todayIn,
  type PerAccount, type Platform, type SocialAccount, type SocialContent, type SocialFormat, type SocialItem, type SocialMedia, type SocialPost,
} from '@margin/shared';
import { settings, toast, useData } from '../../data/store';
import { studio, unsaved, type LibraryItem, type SaveWhen, type StudioData } from '../../data/social';
import { I } from '../../ui/icons';
import { Menu } from '../../ui/Menu';
import { Badge, byBrand, DrivePick, FilePick, Gate, mbs, newId, plural, say, Sheet, Thumb, useDrive, useUploads, when, zone, zones } from './common';
import { Preview } from './Preview';
import { Sent } from './Sent';
import { WritingHelp } from './Writing';

export function StudioPostPage() {
  const { id = 'new' } = useParams();
  return <Gate>{(d) => {
    const post = d.posts.find((p) => p.id === id);
    if (id !== 'new' && !post) return <div className="page"><p className="empty">This post isn’t here any more. <Link to="/studio">All posts</Link></p></div>;
    if (post && !socialEditable(post.status)) return <Sent key={post.id} p={post} d={d} />;
    return <Composer key={id} post={post} d={d} />;
  }}</Gate>;
}

export interface Form { content: SocialContent; date: string; time: string; tz: string }
interface Kept { form: Form; id: string; seen: string | null; timed: boolean }
const FORMAT: Record<SocialFormat, string> = { post: 'Post', reel: 'Reel', story: 'Story' };
export const contentOf = (p: SocialPost): SocialContent => { const e = emptySocial(); return Object.fromEntries(Object.keys(e).map((k) => [k, (p as unknown as Record<string, unknown>)[k]])) as unknown as SocialContent; };
export const lastZone = { get: () => localStorage.getItem('margin.studioZone') || settings.tz, set: (z: string) => localStorage.setItem('margin.studioZone', z) };

/** which accounts, grouped by brand */
export function AccountPicker({ d, chosen, onChange }: { d: StudioData; chosen: string[]; onChange: (ids: string[]) => void }) {
  if (!d.accounts.length) return <p className="muted">No accounts yet. <Link to="/studio/accounts">Connect one</Link>. You can write and save a draft meanwhile.</p>;
  const groups = byBrand(d.accounts, d.brands), gone = chosen.filter((x) => !d.accounts.some((a) => a.id === x));
  return <>{gone.length > 0 && <div className="notice row">{gone.length === 1 ? 'An account on this was disconnected.' : `${gone.length} accounts on this were disconnected.`} <button type="button" className="btn" onClick={() => onChange(chosen.filter((x) => !gone.includes(x)))}>Take {gone.length === 1 ? 'it' : 'them'} off</button></div>}{groups.map(({ brand, accounts }) => {
    const ids = accounts.filter((a) => a.status === 'ok' && !a.paused).map((a) => a.id), every = ids.length > 0 && ids.every((x) => chosen.includes(x));
    return (
      <fieldset key={brand?.id || '-'} className="pub-brand"><legend>{brand?.name || (groups.length > 1 ? 'Other accounts' : 'Your accounts')}</legend>
        {ids.length > 1 && <button type="button" className="btn ghost" onClick={() => onChange(every ? chosen.filter((x) => !ids.includes(x)) : [...new Set([...chosen, ...ids])])}>{every ? 'Clear' : 'Choose all'}</button>}
        <div className="pub-picks">{accounts.map((a) => { const on = chosen.includes(a.id), off = a.status !== 'ok' || a.paused; return <label key={a.id} className={on ? 'on' : ''}><input type="checkbox" checked={on} disabled={off && !on} onChange={() => onChange(on ? chosen.filter((x) => x !== a.id) : [...chosen, a.id])} /><Badge p={a.platform} /><span className="grow">{a.name}{off && <span className="late small"> · {a.paused ? 'paused' : 'connect again'}</span>}</span></label>; })}</div>
      </fieldset>
    );
  })}</>;
}

/** the files on a post, in order */
export function MediaStrip({ d, ids, onChange, uploads, label = 'Add pictures or video' }: { d: StudioData; ids: string[]; onChange: (ids: string[]) => void; uploads: ReturnType<typeof useUploads>; label?: string }) {
  const [picking, setPicking] = useState(false), [editing, setEditing] = useState<string | null>(null), [alt, setAlt] = useState('');
  const latest = useRef(ids); latest.current = ids;
  const drive = useDrive(d, (more) => onChange([...latest.current, ...more.filter((x) => !latest.current.includes(x))]));
  const item = d.media.find((m) => m.id === editing), at = editing ? ids.indexOf(editing) : -1;
  const shift = (n: number) => { const l = [...ids]; [l[at], l[at + n]] = [l[at + n], l[at]]; onChange(l); };
  return (
    <div onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }} onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); uploads.add(e.dataTransfer.files); } }}>
      {ids.length > 0 && <ul className="st-strip">{ids.map((id, i) => { const m = d.media.find((x) => x.id === id); return <li key={id}><button type="button" onClick={() => { setEditing(id); setAlt(m?.alt || ''); }} aria-label={`${m?.name || 'Missing file'}, item ${i + 1}. Options`}><Thumb m={m} />{ids.length > 1 && <b>{i + 1}</b>}{!m?.ready && <em>Gone</em>}</button></li>; })}</ul>}
      {uploads.view}{drive.view}
      <div className="row"><FilePick label={label} primary={!ids.length} onFiles={uploads.add} /><button type="button" className="btn" onClick={() => setPicking(true)}><I.image width={17} height={17} /> From the library</button><DrivePick drive={drive} /></div>
      {picking && <Sheet title="Your library" wide onClose={() => setPicking(false)}><LibraryPick d={d} ids={ids} onChange={onChange} /><button className="btn primary" onClick={() => setPicking(false)}>Done</button></Sheet>}
      {editing && <Sheet title={item?.name || 'Missing file'} onClose={() => setEditing(null)}>
        {item && <><Thumb m={item} className="big" /><p className="muted small">{[item.width && `${item.width} × ${item.height}`, item.duration && `${Math.round(item.duration)} seconds`, mbs(item.size)].filter(Boolean).join(' · ')}</p>
          <div className="builder"><label>Description for people who can’t see it<textarea rows={2} value={alt} maxLength={1000} onChange={(e) => setAlt(e.target.value)} onBlur={() => { if (alt !== item.alt) studio.setMedia(item.id, { alt }).catch(say); }} placeholder="What’s shown, in a sentence" /></label></div></>}
        <div className="row" style={{ marginTop: 14 }}><button className="btn" disabled={at < 1} onClick={() => shift(-1)}>Move earlier</button><button className="btn" disabled={at >= ids.length - 1} onClick={() => shift(1)}>Move later</button><button className="btn danger" onClick={() => { onChange(ids.filter((x) => x !== editing)); setEditing(null); }}>Take off this post</button></div>
      </Sheet>}
    </div>
  );
}
export function LibraryPick({ d, ids, onChange, only }: { d: StudioData; ids: string[]; onChange: (ids: string[]) => void; only?: SocialMedia['kind'] }) {
  const list = d.media.filter((m) => m.ready && (!only || m.kind === only));
  if (!list.length) return <p className="empty">Nothing in your library yet.</p>;
  return <ul className="st-grid">{list.map((m) => { const at = ids.indexOf(m.id); return <li key={m.id}><button type="button" aria-pressed={at >= 0} onClick={() => onChange(at >= 0 ? ids.filter((x) => x !== m.id) : [...ids, m.id])}><Thumb m={m} />{at >= 0 && <b>{at + 1}</b>}<span>{m.name}</span></button></li>; })}</ul>;
}

function useInsightItems(on: boolean) { const [items, set] = useState<SocialItem[]>([]); useEffect(() => { if (on) studio.insights().then((x) => set(x.items)).catch(() => {}); }, [on]); return items; }

function Composer({ post, d }: { post?: SocialPost; d: StudioData }) {
  const nav = useNavigate(), [params] = useSearchParams(), { notes, tasks } = useData();
  const from = `${params.get('note') || ''}|${params.get('task') || ''}|${params.get('template') || ''}`, slot = post?.id || `new${from}`, kept = unsaved.get(slot) as Kept | undefined;
  const [id] = useState(() => kept?.id || post?.id || newId());
  const fresh = (): Form => {
    const tz = post?.tz || lastZone.get(), asked = params.get('date'), day = asked && isValidDate(asked) ? asked : addDays(todayIn(tz), 1);
    if (post) return { content: contentOf(post), tz, ...(post.scheduledAt ? instantToLocal(Date.parse(post.scheduledAt), tz) : { date: day, time: '18:00' }) };
    let content = d.templates.find((t) => t.id === params.get('template'))?.content || emptySocial();
    const n = notes.find((x) => x.id === params.get('note')), t = tasks.find((x) => x.id === params.get('task'));
    if (n) content = { ...content, text: noteText(n).trim(), title: n.title.slice(0, 100), tags: n.tags.map((x) => '#' + x).join(' '), source: { kind: 'note', id: n.id, title: n.title || 'Untitled note' } };
    if (t) content = { ...content, text: [plainText(t.title), t.description].filter(Boolean).join('\n\n'), source: { kind: 'task', id: t.id, title: t.title } };
    return { content, date: day, time: '18:00', tz };
  };
  const [form, setForm] = useState<Form>(() => kept?.form || fresh());
  /** the person chose this time, so a draft keeps it as a plan */
  const [timed, setTimed] = useState(() => kept?.timed ?? (!!post?.scheduledAt || !!params.get('date')));
  const seen = useRef<string | null>(kept ? kept.seen : post?.updatedAt ?? null);
  const [dirty, setDirty] = useState(!!kept || (!post && from !== '||')), [busy, setBusy] = useState(false), [tried, setTried] = useState(false), [fault, setFault] = useState(''), [help, setHelp] = useState(false), [naming, setNaming] = useState<string | null>(null), [thumbs, setThumbs] = useState(false), [showing, setShowing] = useState<string | null>(null);
  const c = form.content;
  const change = (f: Partial<Form>) => { setForm((x) => ({ ...x, ...f })); setTimed(true); setDirty(true); setFault(''); };
  // changed elsewhere (another device, the calendar, an assistant) while this was open
  const stale = !!post && !busy && seen.current !== post.updatedAt;
  const latest = () => { seen.current = post!.updatedAt; setForm(fresh()); setTimed(!!post!.scheduledAt); setDirty(false); setFault(''); };
  useEffect(() => { if (stale && !dirty) latest(); }, [post?.updatedAt, dirty]);
  const edit = (f: Partial<SocialContent> | ((c: SocialContent) => Partial<SocialContent>)) => { setForm((x) => ({ ...x, content: { ...x.content, ...(typeof f === 'function' ? f(x.content) : f) } })); setDirty(true); setFault(''); };
  const per = (a: string, f: PerAccount) => edit((x) => { const next = { ...x.per[a], ...f }; for (const k of Object.keys(next) as (keyof PerAccount)[]) if (next[k] === undefined) delete next[k]; return { per: { ...x.per, [a]: next } }; });
  const uploads = useUploads((m) => edit((x) => ({ media: [...x.media, m.id] })));

  useEffect(() => { if (dirty) unsaved.set(slot, { form, id, seen: seen.current, timed } satisfies Kept); else unsaved.delete(slot); }, [form, dirty, timed]);
  useEffect(() => { if (!dirty) return; const w = (e: BeforeUnloadEvent) => e.preventDefault(); window.addEventListener('beforeunload', w); return () => window.removeEventListener('beforeunload', w); }, [dirty]);

  const chosen = c.accounts.map((x) => d.accounts.find((a) => a.id === x)).filter((a): a is SocialAccount => !!a), on = (p: Platform) => chosen.some((a) => a.platform === p);
  const problems = useMemo(() => socialProblems(c, d.accounts, d.media), [c, d]), bad = blocking(problems), soft = problems.filter((p) => p.soft), show = chosen.find((a) => a.id === showing) || chosen[0];
  const items = useInsightItems(d.accounts.length > 0), times = useMemo(() => bestTimes(items.filter((i) => !c.accounts.length || c.accounts.includes(i.accountId)), form.tz, 3).ideas, [items, c.accounts, form.tz]), tags = useMemo(() => bestTags(items, 8).filter((t) => !parseTags(c.tags).some((x) => x.toLowerCase() === t.tag.toLowerCase())), [items, c.tags]);
  const direct = chosen.filter((a) => a.platform === 'tiktok' && a.scopes.includes('video.publish'));
  // TikTok wants its current choices read each time the form opens
  useEffect(() => { if (c.tiktok.mode === 'direct') direct.forEach((a) => studio.check(a.id).catch(() => {})); }, [c.tiktok.mode, direct.map((a) => a.id).join()]);

  const instant = () => localToInstant(form.date, form.time, form.tz), valid = isValidDate(form.date) && /^\d\d:\d\d$/.test(form.time);
  const save = async (kind: 'draft' | 'at' | 'now') => {
    if (kind !== 'draft') { setTried(true); if (bad.length) return; if (kind === 'at' && !valid) return setFault('Choose a day and time.'); }
    if (kind === 'now' && !confirm(`Post to ${plural(c.accounts.length, 'account')} right now? This can’t be undone from Margin.`)) return;
    setBusy(true); setFault('');
    try {
      const w: SaveWhen = kind === 'at' ? { kind, at: new Date(instant()).toISOString() } : kind === 'now' ? { kind } : { kind, at: timed && valid && instant() > Date.now() && post?.status !== 'scheduled' ? new Date(instant()).toISOString() : null };
      const p = await studio.save(id, c, w, form.tz, seen.current);
      lastZone.set(form.tz); unsaved.delete(slot); setDirty(false);
      toast(p.status === 'scheduled' && kind === 'at' ? `Scheduled for ${when(p.scheduledAt!)}` : kind === 'draft' ? (p.scheduledAt ? `Draft saved, planned for ${when(p.scheduledAt)}` : 'Draft saved') : 'Posting now');
      nav(kind === 'now' ? `/studio/${p.id}` : '/studio');
    } catch (e) { setFault((e as Error).message); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!confirm(post?.status === 'scheduled' ? 'Delete this post? It won’t go out.' : 'Delete this draft?')) return;
    try { if (post) await studio.remove(id); unsaved.delete(slot); setDirty(false); nav('/studio'); } catch (e) { setFault((e as Error).message); }
  };
  const slotDay = (x: { dow: number; hour: number }) => { const t = todayIn(form.tz); for (let i = 0; i < 8; i++) { const day = addDays(t, i); if (dow(day) === x.dow && localToInstant(day, `${String(x.hour).padStart(2, '0')}:00`, form.tz) > Date.now() + 600_000) return day; } return addDays(t, 7); };
  const scheduled = post?.status === 'scheduled', elsewhere = form.tz !== settings.tz && valid ? when(new Date(instant()).toISOString()) : null;

  return (
    <div className="page st-page">
      <header className="page-head"><Link className="icon-btn" to="/studio" aria-label="All posts"><I.back /></Link><h1>{scheduled ? 'Scheduled post' : post ? 'Draft' : 'New post'}</h1><span className="spacer" />
        <Menu label="Post options"><button onClick={() => setNaming('')}>Save as a template</button>{post && <button onClick={() => studio.duplicate(id).then((p) => { toast('Copied to a new draft'); nav(`/studio/${p.id}`); }, say)}>Duplicate</button>}{post && !dirty && <button onClick={() => nav(`/studio/repeat/new?from=${id}`)}>Make it repeat</button>}{post && dirty && <button onClick={latest}>Discard changes</button>}{(post || dirty) && <button className="danger" onClick={remove}>{post ? 'Delete' : 'Discard'}</button>}</Menu></header>
      {stale && dirty && <div className="notice row" role="alert"><span>This post was changed somewhere else since you started editing.</span> <button className="btn" onClick={latest}>Use the latest</button> <button className="btn" onClick={() => { seen.current = post!.updatedAt; setFault(''); setForm({ ...form }); }}>Keep mine</button></div>}
      {post?.status === 'missed' && <div className="notice" role="alert">The server was off at {post.scheduledAt && when(post.scheduledAt)}, so this didn’t go out. Choose a new time, or post it now.</div>}
      {post?.by === 'assistant' && <div className="notice info">Your assistant prepared this. Nothing goes out until you approve it: tap Schedule to keep the time below.</div>}
      {c.source && <p className="small muted">From your {c.source.kind} <Link to={c.source.kind === 'note' ? `/notes/${c.source.id}` : `/?task=${c.source.id}`}>{c.source.title || 'Untitled'}</Link></p>}
      <div className="st-cols">
        <div className="pub-form">
          <section><h2 className="lbl">Accounts</h2><AccountPicker d={d} chosen={c.accounts} onChange={(accounts) => { const b = d.brands.find((x) => accounts.length && accounts.every((a) => d.accounts.find((y) => y.id === a)?.brandId === x.id)); edit({ accounts, ...(b?.tags && !c.tags.trim() ? { tags: b.tags } : {}) }); }} /></section>
          <section><div className="lbl"><label htmlFor="st-text">Caption</label><button type="button" className="btn ghost small" onClick={() => setHelp(true)}><I.spark width={17} height={17} /> Writing help</button></div>
            <textarea id="st-text" rows={6} value={c.text} placeholder="What do you want to say?" onChange={(e) => edit({ text: e.target.value })} />
            <label className="lbl" htmlFor="st-tags" style={{ marginTop: 12 }}>Hashtags</label><input id="st-tags" className="st-in" value={c.tags} placeholder="#stickman #pinoy" autoCapitalize="none" onChange={(e) => edit({ tags: e.target.value })} />
            {tags.length > 0 && <div className="st-sugs"><span className="muted small">Did well for you</span>{tags.map((t) => <button type="button" key={t.tag} className="chip" style={{ paddingRight: 10 }} title={`${t.posts} posts, ${t.lift.toFixed(1)} times the usual views`} onClick={() => edit({ tags: `${c.tags.trim()} ${t.tag}`.trim() })}>{t.tag}</button>)}</div>}
            <label className="lbl" htmlFor="st-link" style={{ marginTop: 12 }}>Link</label><input id="st-link" className="st-in" type="url" inputMode="url" value={c.link} placeholder="https://" onChange={(e) => edit({ link: e.target.value })} />
          </section>
          <section><h2 className="lbl">Pictures and video</h2><MediaStrip d={d} ids={c.media} onChange={(media) => edit({ media })} uploads={uploads} /></section>
          {(on('youtube') || on('pinterest')) && <section><label className="lbl" htmlFor="st-title">Title<span className={`st-end ${[...c.title.trim()].length > 100 ? 'late' : 'muted'}`}>{[...c.title.trim()].length} of 100</span></label><input id="st-title" className="st-in" value={c.title} onChange={(e) => edit({ title: e.target.value })} /></section>}

          {chosen.length > 0 && <details className="pub-each"><summary>Change it for one account{chosen.some((a) => Object.keys(perOf(c, a.id)).some((k) => k !== 'board')) ? ' · in use' : ''}</summary>{chosen.map((a) => <Each key={a.id} a={a} c={c} d={d} set={(f) => per(a.id, f)} />)}</details>}
          {chosen.filter((a) => a.platform === 'pinterest').map((a) => <section key={a.id}><label className="lbl" htmlFor={`b-${a.id}`}>Pinterest board for {a.name}</label><div className="row"><select id={`b-${a.id}`} className="st-in" value={perOf(c, a.id).board || ''} onChange={(e) => per(a.id, { board: e.target.value || undefined })}><option value="">Choose…</option>{a.extra.boards?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select><button type="button" className="btn" onClick={() => studio.check(a.id).then(() => toast('Boards updated'), say)}>Refresh boards</button></div></section>)}

          {on('youtube') && <section className="card"><h2>YouTube</h2>
            <label htmlFor="yt-who">Who can see it</label><select id="yt-who" value={c.youtube.privacy} onChange={(e) => edit({ youtube: { ...c.youtube, privacy: e.target.value as 'public' } })}><option value="public">Everyone</option><option value="unlisted">Anyone with the link</option><option value="private">Only me</option></select>
            <label htmlFor="yt-kids">Is it made for kids?</label><select id="yt-kids" value={c.youtube.kids == null ? '' : String(c.youtube.kids)} onChange={(e) => edit({ youtube: { ...c.youtube, kids: e.target.value ? e.target.value === 'true' : null } })}><option value="">Choose…</option><option value="false">No</option><option value="true">Yes</option></select>
            <div className="row" style={{ marginTop: 12 }}><button type="button" className="btn" onClick={() => setThumbs(true)}>{c.youtube.thumbnail ? 'Change thumbnail' : 'Add a thumbnail'}</button>{c.youtube.thumbnail && <><Thumb m={d.media.find((m) => m.id === c.youtube.thumbnail)} /><button type="button" className="btn ghost" onClick={() => edit({ youtube: { ...c.youtube, thumbnail: null } })}>Remove</button></>}</div>
          </section>}
          {on('tiktok') && <TikTok c={c} edit={edit} direct={direct} names={chosen.filter((a) => a.platform === 'tiktok').map((a) => a.name).join(', ')} />}
          {(on('youtube') || on('tiktok')) && <label className="tick-row"><input type="checkbox" checked={c.ai} onChange={(e) => edit({ ai: e.target.checked })} /> Label it as realistic AI-made or altered content</label>}
          {on('x') && <p className="small muted">X charges your developer account for each post: about US$0.015, or US$0.20 when it contains a link{c.link.trim() || /https?:\/\//.test(chosen.filter((a) => a.platform === 'x').map((a) => captionFor(c, a)).join()) ? '. This one does.' : '.'}</p>}

          <section><h2 className="lbl">When</h2>
            <div className="row pub-when"><input type="date" aria-label="Day" value={form.date} onChange={(e) => change({ date: e.target.value })} /><input type="time" aria-label="Time" value={form.time} onChange={(e) => change({ time: e.target.value })} />
              <select aria-label="Time zone" className="st-in st-zone" value={form.tz} onChange={(e) => change({ tz: e.target.value })}>{[...new Set([settings.tz, form.tz, 'Asia/Manila', ...zones()])].map((z) => <option key={z} value={z}>{zone(z)}</option>)}</select></div>
            {elsewhere && <p className="small muted">That’s {elsewhere} for you.</p>}
            {times.length > 0 && <div className="st-sugs"><span className="muted small">Your posts did better</span>{times.map((t) => <button type="button" key={`${t.dow}-${t.hour}`} className="chip" style={{ paddingRight: 10 }} title={`From ${t.posts} posts`} onClick={() => change({ date: slotDay(t), time: `${String(t.hour).padStart(2, '0')}:00` })}>{describeSlot(t)}</button>)}</div>}
          </section>
          {(fault || (tried && bad.length > 0)) && <div className="notice" role="alert">{fault || (bad.length === 1 ? bad[0].text : <ul>{bad.map((x) => <li key={x.text}>{x.text}</li>)}</ul>)}</div>}
          {soft.length > 0 && <div className="notice info">{soft.length === 1 ? soft[0].text : <ul>{[...new Set(soft.map((x) => x.text))].map((x) => <li key={x}>{x}</li>)}</ul>}</div>}
        </div>
        <aside className="st-side" aria-label="Preview">
          <h2 className="lbl">Preview</h2>
          {show ? <>{chosen.length > 1 && <div className="st-sugs" role="group" aria-label="Which account">{chosen.map((a) => <button type="button" key={a.id} className={`chip${a.id === show.id ? '' : ' neutral'}`} style={{ paddingRight: 10 }} aria-pressed={a.id === show.id} onClick={() => setShowing(a.id)}>{PLATFORM[a.platform].short} · {a.name}</button>)}</div>}<Preview c={c} a={show} library={d.media} /><p className="small muted">A close guide. Each app draws posts a little differently.</p></> : <p className="muted small">Choose an account to see how it will look.</p>}
        </aside>
      </div>
      <div className="pub-foot">
        <button className="btn primary" disabled={busy || uploads.busy} onClick={() => save('at')}>{busy ? 'Saving…' : scheduled ? 'Save changes' : 'Schedule'}</button>
        <button className="btn" disabled={busy || uploads.busy} onClick={() => save('draft')}>{scheduled ? 'Unschedule' : 'Save draft'}</button>
        <button className="btn ghost" disabled={busy || uploads.busy} onClick={() => save('now')}>Post now</button>
      </div>
      {help && <WritingHelp c={c} d={d} items={items} onClose={() => setHelp(false)} onUse={edit} />}
      {thumbs && <Sheet title="YouTube thumbnail" wide onClose={() => setThumbs(false)}><LibraryPick d={d} only="image" ids={c.youtube.thumbnail ? [c.youtube.thumbnail] : []} onChange={(x) => { edit({ youtube: { ...c.youtube, thumbnail: x[x.length - 1] || null } }); setThumbs(false); }} /><p className="muted small">Wide pictures work best (1280 × 720). Add one in your library first.</p></Sheet>}
      {naming !== null && <Sheet title="Save as a template" onClose={() => setNaming(null)}><form className="builder" onSubmit={(e) => { e.preventDefault(); studio.saveTemplate(newId(), naming.trim(), { ...c, source: null }).then(() => { toast('Template saved'); setNaming(null); }, say); }}><label>Name<input autoFocus value={naming} maxLength={100} onChange={(e) => setNaming(e.target.value)} /></label><p className="muted small">It keeps the words, accounts, settings and media.</p><button className="btn primary" disabled={!naming.trim()}>Save</button></form></Sheet>}
    </div>
  );
}

function Each({ a, c, d, set }: { a: SocialAccount; c: SocialContent; d: StudioData; set: (f: PerAccount) => void }) {
  const p = perOf(c, a.id), spec = PLATFORM[a.platform], n = textLength(a.platform, captionFor(c, a)), media = mediaFor(c, a.id).map((x) => d.media.find((m) => m.id === x)).filter((m): m is LibraryItem => !!m), uploads = useUploads((m) => set({ media: [...(p.media ?? c.media), m.id] }));
  return (
    <div><div className="lbl"><Badge p={a.platform} /> {a.name}<span className={n > spec.text ? 'late' : 'muted'}>{n.toLocaleString()} of {spec.text.toLocaleString()}</span></div>
      <textarea aria-label={`Caption for ${a.name} on ${spec.name}`} rows={3} value={p.text ?? ''} placeholder="Same as the main caption" onChange={(e) => set({ text: e.target.value || undefined })} />
      <input className="st-in" aria-label={`Hashtags for ${a.name} on ${spec.name}`} value={p.tags ?? ''} placeholder={p.tags === '' ? 'No hashtags here' : 'Same hashtags'} onChange={(e) => set({ tags: e.target.value || undefined })} />
      <div className="row" style={{ marginTop: 8 }}>
        {spec.formats.length > 1 && <label className="st-inline">Show it as <select className="st-in" value={p.format || ''} onChange={(e) => set({ format: (e.target.value || undefined) as SocialFormat | undefined })}><option value="">{`${FORMAT[formatFor({ ...c, per: {} }, a, media)]} (automatic)`}</option>{spec.formats.map((f) => <option key={f} value={f}>{FORMAT[f]}</option>)}</select></label>}
        {p.tags === undefined ? <button type="button" className="btn ghost" onClick={() => set({ tags: '' })}>No hashtags</button> : p.tags === '' && <button type="button" className="btn ghost" onClick={() => set({ tags: undefined })}>Use the shared hashtags</button>}
        {p.media ? <button type="button" className="btn ghost" onClick={() => set({ media: undefined })}>Use the shared media</button> : <button type="button" className="btn ghost" onClick={() => set({ media: [...c.media] })}>Different media</button>}
      </div>
      {p.media && <MediaStrip d={d} ids={p.media} onChange={(x) => set({ media: x })} uploads={uploads} label="Add for this account" />}
      {a.platform === 'youtube' && media[0] && <p className="small muted">{isShort(media[0]) ? 'YouTube will show this as a Short: it’s upright and up to 3 minutes.' : 'YouTube will show this as a normal video. Shorts are upright or square, up to 3 minutes.'}</p>}
    </div>
  );
}

const WHO: Record<string, string> = { PUBLIC_TO_EVERYONE: 'Everyone', MUTUAL_FOLLOW_FRIENDS: 'Friends', FOLLOWER_OF_CREATOR: 'Followers', SELF_ONLY: 'Only me' };
function TikTok({ c, edit, direct, names }: { c: SocialContent; edit: (f: Partial<SocialContent>) => void; direct: SocialAccount[]; names: string }) {
  const t = c.tiktok, set = (f: Partial<typeof t>) => edit({ tiktok: { ...t, ...f } }), x = direct[0]?.extra || {}, [paid, setPaid] = useState(t.ownBrand || t.paidBrand);
  return (
    <section className="card"><h2>TikTok</h2>
      <label className="tick-row"><input type="radio" name="tt" checked={t.mode === 'inbox'} onChange={() => set({ mode: 'inbox' })} /> Send it to my TikTok inbox</label>
      <p className="muted small">At the set time the video lands in {names}’s inbox. You open TikTok, paste the caption, choose who can see it and post.</p>
      <label className="tick-row"><input type="radio" name="tt" checked={t.mode === 'direct'} disabled={!direct.length} onChange={() => set({ mode: 'direct' })} /> Post straight to {names}</label>
      {!direct.length ? <p className="muted small">Needs TikTok’s approval of your developer app. See Accounts → TikTok setup.</p> : t.mode === 'direct' && <>
        <label htmlFor="tt-who">Who can see it</label><select id="tt-who" value={t.privacy || ''} onChange={(e) => set({ privacy: e.target.value || null })}><option value="">Choose…</option>{(x.privacy || Object.keys(WHO)).map((p) => <option key={p} value={p} disabled={p === 'SELF_ONLY' && t.paidBrand}>{WHO[p] || p}</option>)}</select>
        <label className="tick-row"><input type="checkbox" checked={t.comment} disabled={x.noComment} onChange={(e) => set({ comment: e.target.checked })} /> Allow comments</label>
        <label className="tick-row"><input type="checkbox" checked={t.duet} disabled={x.noDuet} onChange={(e) => set({ duet: e.target.checked })} /> Allow duets</label>
        <label className="tick-row"><input type="checkbox" checked={t.stitch} disabled={x.noStitch} onChange={(e) => set({ stitch: e.target.checked })} /> Allow stitches</label>
        <label className="tick-row"><input type="checkbox" checked={paid} onChange={(e) => { setPaid(e.target.checked); if (!e.target.checked) set({ ownBrand: false, paidBrand: false }); }} /> It promotes a brand, product or service</label>
        {paid && <div style={{ paddingLeft: 30 }}><label className="tick-row"><input type="checkbox" checked={t.ownBrand} onChange={(e) => set({ ownBrand: e.target.checked })} /> My own brand (labelled “Promotional content”)</label><label className="tick-row"><input type="checkbox" checked={t.paidBrand} onChange={(e) => set({ paidBrand: e.target.checked, ...(e.target.checked && t.privacy === 'SELF_ONLY' ? { privacy: null } : {}) })} /> Someone else’s (labelled “Paid partnership”)</label></div>}
        <p className="muted small">By posting, you agree to TikTok’s {t.paidBrand && <><a href="https://www.tiktok.com/legal/page/global/bc-policy/en" target="_blank" rel="noreferrer">Branded Content Policy</a> and </>}<a href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" target="_blank" rel="noreferrer">Music Usage Confirmation</a>.</p>
      </>}
    </section>
  );
}
