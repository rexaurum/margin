// How a post will roughly look on each platform: the crop, where the caption
// folds, and which parts show. Neutral drawings, not copies of the apps.

import { useState } from 'react';
import { captionFor, formatFor, graphemes, isShort, mediaFor, parseTags, PLATFORM, platformName, textLength, type SocialAccount, type SocialContent } from '@margin/shared';
import { mediaUrl, type LibraryItem } from '../../data/social';
import { I } from '../../ui/icons';
import { Badge } from './common';

function Media({ list, ratio, fit = 'cover' }: { list: LibraryItem[]; ratio: string; fit?: 'cover' | 'contain' }) {
  const [at, setAt] = useState(0), i = Math.min(at, list.length - 1), m = list[i];
  if (!m) return null;
  return (
    <div className="pv-media" style={{ aspectRatio: ratio }}>
      {m.kind === 'video' && m.url ? <video key={m.id} src={mediaUrl(m.url) || undefined} poster={mediaUrl(m.poster) || undefined} style={{ objectFit: fit }} controls playsInline muted preload="none" /> : <img src={mediaUrl(m.url || m.poster) || undefined} alt={m.alt || ''} style={{ objectFit: fit }} />}
      {list.length > 1 && <div className="pv-dots"><button aria-label="Previous" disabled={!i} onClick={() => setAt(i - 1)}><I.back width={16} height={16} /></button><span>{i + 1} of {list.length}</span><button aria-label="Next" disabled={i === list.length - 1} onClick={() => setAt(i + 1)}><I.back width={16} height={16} style={{ transform: 'scaleX(-1)' }} /></button></div>}
    </div>
  );
}
const Rich = ({ text }: { text: string }) => <>{text.split(/(#[\p{L}\p{N}\p{M}_]+|https?:\/\/\S+)/gu).map((p, i) => (i % 2 ? <span key={i} className="pv-tag">{p}</span> : p))}</>;
function Caption({ text, fold }: { text: string; fold: number }) {
  const [open, setOpen] = useState(false), g = graphemes(text), long = g.length > fold;
  if (!text) return null;
  return <p className="pv-text">{<Rich text={open || !long ? text : g.slice(0, fold).join('').trimEnd()} />}{long && <button onClick={() => setOpen(!open)}>{open ? ' Show less' : '… more'}</button>}</p>;
}

export function Preview({ c, a, library }: { c: SocialContent; a: SocialAccount; library: LibraryItem[] }) {
  const list = mediaFor(c, a.id).map((id) => library.find((m) => m.id === id)).filter((m): m is LibraryItem => !!m), first = list[0], format = formatFor(c, a, list), text = captionFor(c, a), spec = PLATFORM[a.platform], n = textLength(a.platform, text);
  const shape = first?.width && first.height ? first.width / first.height : 1, clamp = (lo: number, hi: number) => String(Math.max(lo, Math.min(hi, shape))), link = c.link.trim(), upright = format !== 'post' || a.platform === 'tiktok' || (a.platform === 'youtube' && isShort(first));
  const who = <div className="pv-who">{a.photo ? <img src={a.photo} alt="" referrerPolicy="no-referrer" /> : <i>{a.name.slice(0, 1).toUpperCase()}</i>}<span><b>{a.name}</b><small>{['x', 'bluesky', 'threads', 'instagram', 'tiktok'].includes(a.platform) ? `@${a.handle.replace(/^@/, '')}` : 'Just now'}</small></span></div>;
  const card = link && spec.link === 'card' && !list.length && <div className="pv-link"><b>{c.title.trim() || host(link)}</b><small>{host(link)}</small></div>;
  const what = format === 'story' ? 'Story' : format === 'reel' ? 'Reel' : a.platform === 'youtube' ? (isShort(first) ? 'Short' : 'Video') : a.platform === 'pinterest' ? 'Pin' : list.length > 1 ? `Post with ${list.length} items` : 'Post';
  return (
    <figure className="pv">
      <figcaption><Badge p={a.platform} /> <span className="grow">{platformName(a.platform)} · {what}</span><span className={n > spec.text ? 'late small' : 'muted small'}>{n.toLocaleString()} of {spec.text.toLocaleString()}</span></figcaption>
      <div className={`pv-frame${upright && first ? ' pv-tall' : ''}`}>
        {upright && first ? <><Media list={list.slice(0, 1)} ratio="9 / 16" fit={shape < 0.75 ? 'cover' : 'contain'} />{format !== 'story' && <div className="pv-over">{who}{a.platform === 'youtube' ? <p className="pv-text"><b>{c.title || 'Title'}</b></p> : a.platform === 'tiktok' && c.tiktok.mode === 'inbox' ? <p className="pv-text">You add the caption in TikTok</p> : <Caption text={text} fold={Math.min(spec.fold, 90)} />}</div>}</>
          : a.platform === 'youtube' ? <><Media list={list} ratio="16 / 9" fit="contain" /><div className="pv-body"><b className="pv-title">{c.title || 'Add a title'}</b>{who}<Caption text={text} fold={spec.fold} /></div></>
          : a.platform === 'pinterest' ? <><Media list={list} ratio={clamp(0.5, 1.5)} /><div className="pv-body"><b className="pv-title">{c.title}</b><Caption text={text} fold={100} />{link && <small className="muted">{host(link)}</small>}{who}</div></>
          : a.platform === 'instagram' ? <><div className="pv-body">{who}</div><Media list={list} ratio={clamp(0.8, 1.91)} /><div className="pv-body"><Caption text={`${a.handle} ${text}`} fold={spec.fold} /></div></>
          : <><div className="pv-body">{who}<Caption text={text} fold={spec.fold} />{!text && !first && <p className="muted small">Your words will show here.</p>}</div><Media list={list} ratio={clamp(0.8, 1.91)} />{card}</>}
      </div>
      {link && spec.link === 'none' && <p className="small muted">Links can’t be tapped here, so it’s left out.</p>}
      {c.youtube.thumbnail && a.platform === 'youtube' && <p className="small muted">Your thumbnail is added after the upload.</p>}
      {a.platform === 'threads' && parseTags(c.tags).length > 1 && <p className="small muted">Threads uses only the first hashtag as a topic.</p>}
    </figure>
  );
}
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
