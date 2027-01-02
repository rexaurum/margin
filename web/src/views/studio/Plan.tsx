// Many posts at once, and posts that repeat.

import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { addDays, blocking, describeRecurrence, dow, emptySocial, formatDay, formatTime, isValidDate, localToInstant, occurrences, seriesText, socialName, socialProblems, todayIn, WEEKDAYS, type Recurrence, type SocialContent, type SocialSeries } from '@margin/shared';
import { settings, toast } from '../../data/store';
import { studio, type StudioData } from '../../data/social';
import { I } from '../../ui/icons';
import { AccountPicker, contentOf, lastZone, MediaStrip } from './Composer';
import { dropKept, DrivePick, FilePick, Gate, newId, plural, say, Thumb, useDrive, useKept, useUploads, zone, zones } from './common';

const Days = ({ days, onChange }: { days: number[]; onChange: (d: number[]) => void }) => <div className="row st-days" role="group" aria-label="Days">{[1, 2, 3, 4, 5, 6, 0].map((n) => <button type="button" key={n} aria-pressed={days.includes(n)} aria-label={WEEKDAYS[n]} onClick={() => onChange(days.includes(n) ? days.filter((x) => x !== n) : [...days, n])}>{WEEKDAYS[n].slice(0, 2)}</button>)}</div>;
const Zone = ({ tz, onChange }: { tz: string; onChange: (z: string) => void }) => <select aria-label="Time zone" className="st-in st-zone" value={tz} onChange={(e) => onChange(e.target.value)}>{[...new Set([settings.tz, tz, 'Asia/Manila', ...zones()])].map((z) => <option key={z} value={z}>{zone(z)}</option>)}</select>;
/** YouTube and Pinterest need a few answers that apply to every post here */
function Extras({ c, d, edit }: { c: SocialContent; d: StudioData; edit: (f: Partial<SocialContent>) => void }) {
  const on = d.accounts.filter((a) => c.accounts.includes(a.id)), yt = on.some((a) => a.platform === 'youtube');
  return <>{yt && <section className="card"><h2>YouTube</h2><label htmlFor="x-kids">Made for kids?</label><select id="x-kids" value={c.youtube.kids == null ? '' : String(c.youtube.kids)} onChange={(e) => edit({ youtube: { ...c.youtube, kids: e.target.value ? e.target.value === 'true' : null } })}><option value="">Choose…</option><option value="false">No</option><option value="true">Yes</option></select><label htmlFor="x-who">Who can see it</label><select id="x-who" value={c.youtube.privacy} onChange={(e) => edit({ youtube: { ...c.youtube, privacy: e.target.value as 'public' } })}><option value="public">Everyone</option><option value="unlisted">Anyone with the link</option><option value="private">Only me</option></select></section>}
    {on.filter((a) => a.platform === 'pinterest').map((a) => <section key={a.id}><label className="lbl" htmlFor={`xb-${a.id}`}>Pinterest board for {a.name}</label><select id={`xb-${a.id}`} className="st-in" value={c.per[a.id]?.board || ''} onChange={(e) => edit({ per: { ...c.per, [a.id]: { ...c.per[a.id], board: e.target.value || undefined } } })}><option value="">Choose…</option>{a.extra.boards?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></section>)}</>;
}

export function StudioBulkPage() { return <Gate>{(d) => <Bulk d={d} />}</Gate>; }
interface Line { id: string; media: string | null; text: string }
function Bulk({ d }: { d: StudioData }) {
  const nav = useNavigate(), [c, setC] = useKept<SocialContent>('bulk:c', emptySocial), [lines, setLines] = useKept<Line[]>('bulk:lines', () => []), [paste, setPaste] = useKept('bulk:paste', () => ''), [tz, setTz] = useKept('bulk:tz', lastZone.get), [start, setStart] = useKept('bulk:start', () => addDays(todayIn(lastZone.get()), 1)), [days, setDays] = useKept('bulk:days', () => [0, 1, 2, 3, 4, 5, 6]), [times, setTimes] = useKept('bulk:times', () => '18:00'), [busy, setBusy] = useState(false), [fault, setFault] = useState('');
  const edit = (f: Partial<SocialContent>) => { setC((x) => ({ ...x, ...f })); setFault(''); }, put = (m: { id: string; name: string }) => setLines((l) => { const i = l.findIndex((x) => !x.media && x.text); return i >= 0 ? l.map((x, k) => (k === i ? { ...x, media: m.id } : x)) : [...l, { id: newId(), media: m.id, text: m.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ') }]; }), uploads = useUploads(put);
  const drive = useDrive(d, (ids) => ids.forEach((id) => { const m = d.media.find((x) => x.id === id); if (m) put(m); }));
  const clocks = times.split(/[\s,]+/).filter((t) => /^([01]?\d|2[0-3]):[0-5]\d$/.test(t)).map((t) => t.padStart(5, '0')).sort();
  const slots = useMemo(() => { const out: number[] = []; if (!isValidDate(start) || !days.length || !clocks.length) return out; for (let day = start, i = 0; out.length < lines.length && i < 370; day = addDays(day, 1), i++) if (days.includes(dow(day))) for (const t of clocks) { const at = localToInstant(day, t, tz); if (at > Date.now() + 60_000 && out.length < lines.length) out.push(at); } return out; }, [start, days, times, tz, lines.length]);
  const content = (l: Line): SocialContent => ({ ...c, text: l.text, title: l.text.split('\n')[0].slice(0, 100), media: l.media ? [l.media] : [] });
  const add = () => { const parts = paste.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean); setLines((l) => { const out = [...l]; for (const text of parts) { const i = out.findIndex((x) => x.media && !x.text.trim()); if (i >= 0) out[i] = { ...out[i], text }; else out.push({ id: newId(), media: null, text }); } return out; }); setPaste(''); };
  const save = async (draft: boolean) => {
    if (!draft) { const bad = lines.map((l, i) => blocking(socialProblems(content(l), d.accounts, d.media)).map((p) => `${i + 1}. ${p.text}`)).flat(); if (bad.length) return setFault([...new Set(bad)].slice(0, 6).join('\n')); if (slots.length < lines.length) return setFault('Choose at least one day and one time, such as 09:00 or 18:30.'); }
    setBusy(true);
    try { await studio.bulk(lines.map((l, i) => ({ id: l.id, content: content(l), at: draft ? null : new Date(slots[i]).toISOString() })), tz); lastZone.set(tz); dropKept('bulk:'); toast(`${plural(lines.length, 'post')} ${draft ? 'saved as drafts' : 'scheduled'}`); nav('/studio'); } catch (e) { setFault((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="page pub-form"><header className="page-head"><Link className="icon-btn" to="/studio" aria-label="All posts"><I.back /></Link><h1>Schedule several</h1></header>
      <section><h2 className="lbl">What to post</h2><p className="muted small">Add a batch of videos or pictures, one post each. Or paste captions with an empty line between them.</p>
        <div className="row"><FilePick label="Add files" primary={!lines.length} onFiles={uploads.add} /><DrivePick drive={drive} /></div>{uploads.view}{drive.view}
        <textarea aria-label="Paste captions" rows={3} value={paste} placeholder={'First caption\n\nSecond caption'} onChange={(e) => setPaste(e.target.value)} style={{ marginTop: 10 }} />{paste.trim() && <button className="btn" onClick={add}>Add these captions</button>}</section>
      {lines.length > 0 && <ol className="st-lines">{lines.map((l, i) => <li key={l.id}><Thumb m={d.media.find((m) => m.id === l.media)} /><span className="grow"><b className="small">{slots[i] ? `${formatDay(todayIn(tz, slots[i]), todayIn(tz), { long: true })}, ${formatTime(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(slots[i]))}` : 'No time yet'}</b><textarea aria-label={`Caption ${i + 1}`} rows={2} value={l.text} onChange={(e) => { setFault(''); setLines(lines.map((x) => (x.id === l.id ? { ...x, text: e.target.value } : x))); }} /></span><button className="icon-btn" aria-label={`Remove post ${i + 1}`} onClick={() => setLines(lines.filter((x) => x.id !== l.id))}><I.x /></button></li>)}</ol>}
      <section><h2 className="lbl">Accounts</h2><AccountPicker d={d} chosen={c.accounts} onChange={(accounts) => edit({ accounts })} /></section>
      <section><label className="lbl" htmlFor="b-tags">Hashtags for all of them</label><input id="b-tags" className="st-in" value={c.tags} onChange={(e) => edit({ tags: e.target.value })} /></section>
      <Extras c={c} d={d} edit={edit} />
      <section><h2 className="lbl">When</h2><Days days={days} onChange={setDays} /><div className="row pub-when" style={{ marginTop: 10 }}><label className="st-inline">From <input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></label><label className="st-inline">At <input value={times} aria-label="Times" onChange={(e) => setTimes(e.target.value)} placeholder="09:00, 18:00" /></label><Zone tz={tz} onChange={setTz} /></div><p className="muted small">Use several times a day if you like, such as 09:00, 18:00.</p></section>
      {fault && <div className="notice" role="alert" style={{ whiteSpace: 'pre-line' }}>{fault}</div>}
      <div className="pub-foot"><button className="btn primary" disabled={busy || uploads.busy || !lines.length} onClick={() => save(false)}>{busy ? 'Saving…' : `Schedule ${plural(lines.length, 'post')}`}</button><button className="btn" disabled={busy || uploads.busy || !lines.length} onClick={() => save(true)}>Save as drafts</button></div>
    </div>
  );
}

export function StudioRepeatPage() {
  const { id = 'new' } = useParams();
  return <Gate>{(d) => { const s = d.series.find((x) => x.id === id); return id !== 'new' && !s ? <div className="page"><p className="empty">This isn’t here any more. <Link to="/studio">All posts</Link></p></div> : <Repeat key={id} s={s} d={d} />; }}</Gate>;
}
function Repeat({ s, d }: { s?: SocialSeries; d: StudioData }) {
  const nav = useNavigate(), [params] = useSearchParams(), from = d.posts.find((p) => p.id === params.get('from'));
  const k = `repeat:${s?.id || `new${from?.id || ''}`}:`, [id] = useState(() => s?.id || newId()), [name, setName] = useKept(`${k}name`, () => s?.name || (from ? socialName(from).slice(0, 60) : '')), [c, setC] = useKept<SocialContent>(`${k}c`, () => s?.content || (from ? contentOf(from) : emptySocial())), [variants, setVariants] = useKept<string[]>(`${k}v`, () => (s?.variants.length ? s.variants : [s?.content.text || from?.text || '']));
  const [freq, setFreq] = useKept<Recurrence['freq']>(`${k}freq`, () => s?.rule.freq || 'week'), [every, setEvery] = useKept(`${k}every`, () => s?.rule.interval || 1), [days, setDays] = useKept<number[]>(`${k}days`, () => s?.rule.byDay || [1]), [time, setTime] = useKept(`${k}time`, () => s?.time || '18:00'), [tz, setTz] = useKept(`${k}tz`, () => s?.tz || lastZone.get()), [start, setStart] = useKept(`${k}start`, () => s?.start || todayIn(tz)), [until, setUntil] = useKept(`${k}until`, () => s?.until || ''), [fault, setFault] = useState(''), [busy, setBusy] = useState(false);
  const edit = (f: Partial<SocialContent>) => { setC((x) => ({ ...x, ...f })); setFault(''); }, uploads = useUploads((m) => setC((x) => ({ ...x, media: [...x.media, m.id] })));
  const rule: Recurrence = { freq, interval: Math.max(1, Math.min(60, every || 1)), mode: 'fixed', anchor: start, text: '', ...(freq === 'week' ? { byDay: days } : {}) }, texts = variants.filter((v) => v.trim());
  const next = isValidDate(start) && (freq !== 'week' || days.length) ? occurrences(rule, start, start > todayIn(tz) ? start : todayIn(tz), until || addDays(todayIn(tz), 400), 4) : [];
  const save = async (active: boolean) => {
    const content = { ...c, text: texts[0] || '', source: null };
    if (active) { const bad = [...new Set((texts.length ? texts : ['']).flatMap((_, i) => blocking(socialProblems(seriesText({ content, variants: texts }, i), d.accounts, d.media)).map((p) => p.text)))]; if (!name.trim()) bad.unshift('Give it a name.'); if (!next.length) bad.push('Choose when it repeats.'); if (bad.length) return setFault(bad.join('\n')); }
    setBusy(true);
    try { await studio.saveSeries(id, { name: name.trim() || 'Repeating post', content, variants: texts, rule: { ...rule, text: describeRecurrence(rule) }, time, tz, start, until: until || null, active }); lastZone.set(tz); dropKept(k); toast(active ? 'Saved. The next two weeks are on your calendar.' : 'Paused. Nothing more goes out from this.'); nav('/studio'); } catch (e) { setFault((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="page pub-form"><header className="page-head"><Link className="icon-btn" to="/studio" aria-label="All posts"><I.back /></Link><h1>Repeating post</h1><span className="spacer" />{s && <button className="btn danger" onClick={() => { if (confirm(`Delete “${s.name}”? Posts it already scheduled are removed too, except ones you changed.`)) studio.removeSeries(id).then(() => { dropKept(k); nav('/studio'); }, say); }}>Delete</button>}</header>
      <section><label className="lbl" htmlFor="r-name">Name</label><input id="r-name" className="st-in" value={name} placeholder="Friday tip" onChange={(e) => { setName(e.target.value); setFault(''); }} /></section>
      <section><h2 className="lbl">Accounts</h2><AccountPicker d={d} chosen={c.accounts} onChange={(accounts) => edit({ accounts })} /></section>
      <section><h2 className="lbl">Captions</h2><p className="muted small">Add several and they take turns. X and LinkedIn refuse the same words twice, so vary them there.</p>{variants.map((v, i) => <div key={i} className="st-var"><textarea aria-label={`Caption ${i + 1}`} rows={3} value={v} onChange={(e) => { setVariants(variants.map((x, k) => (k === i ? e.target.value : x))); setFault(''); }} />{variants.length > 1 && <button className="icon-btn" aria-label={`Remove caption ${i + 1}`} onClick={() => setVariants(variants.filter((_, k) => k !== i))}><I.x /></button>}</div>)}<button className="btn" onClick={() => setVariants([...variants, ''])}><I.plus width={16} height={16} /> Another caption</button>
        <label className="lbl" htmlFor="r-tags" style={{ marginTop: 12 }}>Hashtags</label><input id="r-tags" className="st-in" value={c.tags} onChange={(e) => edit({ tags: e.target.value })} /></section>
      <section><h2 className="lbl">Pictures and video</h2><MediaStrip d={d} ids={c.media} onChange={(media) => edit({ media })} uploads={uploads} /></section>
      {d.accounts.some((a) => c.accounts.includes(a.id) && (a.platform === 'youtube' || a.platform === 'pinterest')) && <section><label className="lbl" htmlFor="r-title">Title</label><input id="r-title" className="st-in" value={c.title} onChange={(e) => edit({ title: e.target.value })} /></section>}
      <Extras c={c} d={d} edit={edit} />
      <section><h2 className="lbl">When</h2><div className="row pub-when"><label className="st-inline">Every <input type="number" min={1} max={60} value={every} onChange={(e) => setEvery(Number(e.target.value))} style={{ width: 74 }} /></label><select className="st-in" aria-label="Unit" value={freq} onChange={(e) => setFreq(e.target.value as Recurrence['freq'])}><option value="day">{every > 1 ? 'days' : 'day'}</option><option value="week">{every > 1 ? 'weeks' : 'week'}</option><option value="month">{every > 1 ? 'months' : 'month'}</option></select><label className="st-inline">at <input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></label><Zone tz={tz} onChange={setTz} /></div>
        {freq === 'week' && <Days days={days} onChange={setDays} />}<div className="row pub-when" style={{ marginTop: 10 }}><label className="st-inline">Starting <input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></label><label className="st-inline">until <input type="date" value={until} min={start} onChange={(e) => setUntil(e.target.value)} /></label></div>
        {next.length > 0 && <p className="muted small">Next: {next.map((x) => formatDay(x, todayIn(tz))).join(', ')}.</p>}</section>
      {fault && <div className="notice" role="alert" style={{ whiteSpace: 'pre-line' }}>{fault}</div>}
      <div className="pub-foot"><button className="btn primary" disabled={busy || uploads.busy} onClick={() => save(true)}>{busy ? 'Saving…' : s?.active === false ? 'Start again' : s ? 'Save changes' : 'Start'}</button>{s?.active && <button className="btn" disabled={busy} onClick={() => save(false)}>Pause</button>}</div>
    </div>
  );
}
