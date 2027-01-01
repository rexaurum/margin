import { useState } from 'react';
import { toast } from '../../data/store';
import { mediaUrl, studio, type StudioData } from '../../data/social';
import { DrivePick, FilePick, Gate, mbs, plural, say, Sheet, Tabs, Thumb, useDrive, useUploads } from './common';

export function StudioLibraryPage() { return <Gate>{(d) => <Library d={d} />}</Gate>; }
function Library({ d }: { d: StudioData }) {
  const uploads = useUploads(() => toast('Added to your library')), drive = useDrive(d, (ids) => toast(`${plural(ids.length, 'video')} added from Google Drive`)), [open, setOpen] = useState<string | null>(null), [kind, setKind] = useState(''), m = d.media.find((x) => x.id === open), list = d.media.filter((x) => x.ready && (!kind || x.kind === kind));
  const used = d.posts.filter((p) => m && (p.media.includes(m.id) || Object.values(p.per).some((x) => x.media?.includes(m.id)))).length;
  return (
    <div className="page st-page" onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }} onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); uploads.add(e.dataTransfer.files); } }}>
      <header className="page-head"><h1>Social Studio</h1><span className="spacer" /><FilePick label="Add files" primary onFiles={uploads.add} /></header><Tabs />
      <div className="row" style={{ margin: '14px 0 10px' }}><div className="seg" role="group" aria-label="Show">{[['', 'All'], ['image', 'Pictures'], ['video', 'Videos']].map(([k, l]) => <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{l}</button>)}</div><span className="muted small">{mbs(d.space.used)} used, {mbs(d.space.left)} left</span></div>
      {uploads.view}{drive.view}
      <div className="row" style={{ marginBottom: 14 }}><DrivePick drive={drive} label="Add from Google Drive" /></div>
      {list.length ? <ul className="st-grid">{list.map((x) => <li key={x.id}><button onClick={() => setOpen(x.id)}><Thumb m={x} />{(x.keep || x.drive) && <em>{x.drive ? 'Drive' : 'Kept'}</em>}<span>{x.name}</span></button></li>)}</ul> : <p className="empty">Pictures and videos for your posts live here.</p>}
      <p className="small muted">A file clears out a day after every account has confirmed its post, so there’s room for the next ones. If one failed, it stays two weeks. Choose “Always keep” for files you reuse, and hold on to your own originals. Videos from Google Drive take no room here: Margin borrows each one while it’s being sent.</p>
      {m && <Sheet title={m.name} onClose={() => setOpen(null)}>
        {m.drive ? <>{m.poster && <img className="st-full" src={mediaUrl(m.poster)!} alt="" />}{m.drive.link && <p><a href={m.drive.link} target="_blank" rel="noreferrer">Watch it in Google Drive</a></p>}</> : m.kind === 'video' ? <video className="st-full" src={mediaUrl(m.url) || undefined} poster={mediaUrl(m.poster) || undefined} controls playsInline /> : <img className="st-full" src={mediaUrl(m.url) || undefined} alt={m.alt} />}
        <p className="muted small">{[m.width && `${m.width} × ${m.height}`, m.duration && `${Math.round(m.duration)} seconds`, mbs(m.size), used && `in ${used} post${used === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}</p>
        <div className="builder"><label>Name<input key={m.id} defaultValue={m.name} maxLength={160} onBlur={(e) => { if (e.target.value.trim() && e.target.value !== m.name) studio.setMedia(m.id, { name: e.target.value }).catch(say); }} /></label><label>Description for people who can’t see it<input key={`a${m.id}`} defaultValue={m.alt} maxLength={1000} onBlur={(e) => { if (e.target.value !== m.alt) studio.setMedia(m.id, { alt: e.target.value }).catch(say); }} /></label></div>
        {!m.drive && <label className="tick-row"><input type="checkbox" checked={m.keep} onChange={(e) => studio.setMedia(m.id, { keep: e.target.checked }).catch(say)} /> Always keep this file</label>}
        <button className="btn danger" style={{ marginTop: 12 }} onClick={() => { if (confirm(m.drive ? `Take ${m.name} out of your library? It stays in your Google Drive.` : `Delete ${m.name} from your library?`)) studio.removeMedia(m.id).then(() => setOpen(null), say); }}>{m.drive ? 'Take out of the library' : 'Delete'}</button>
      </Sheet>}
    </div>
  );
}
