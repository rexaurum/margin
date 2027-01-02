import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { formatDay, formatTime, instantToLocal, PLATFORM, platformName, PLATFORMS, todayIn, type Platform, type SocialAccount, type SocialBrand, type SocialPost } from '@margin/shared';
import { settings, toast } from '../../data/store';
import { account } from '../../data/sync';
import { mediaUrl, studio, unsaved, upload, useStudio, type LibraryItem, type StudioData } from '../../data/social';
import { I } from '../../ui/icons';

export const Badge = ({ p }: { p: Platform }) => <span className="pf" title={platformName(p)} aria-label={platformName(p)}>{PLATFORM[p].short}</span>;
export const say = (e: unknown) => toast((e as Error).message);
export const when = (iso: string, tz = settings.tz) => { const l = instantToLocal(Date.parse(iso), tz); return `${formatDay(l.date, todayIn(tz))}, ${formatTime(l.time)}`; };
export const zone = (tz: string) => (tz.split('/').pop() || tz).replace(/_/g, ' ');
/** an assistant prepared it for a certain time; it stays put until someone approves it */
export const asks = (p: SocialPost) => p.status === 'draft' && p.by === 'assistant' && !!p.scheduledAt && Date.parse(p.scheduledAt) > Date.now();
export const plural = (n: number, w: string) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;
export const mbs = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(n < 1e7 ? 1 : 0)} MB`);
export const newId = () => crypto.randomUUID();
/** like useState, but what was typed is still there after leaving the page and coming back */
export function useKept<T>(key: string, first: () => T): [T, (v: T | ((o: T) => T)) => void] {
  const [v, set] = useState<T>(() => (unsaved.has(key) ? (unsaved.get(key) as T) : first()));
  return [v, (n) => set((o) => { const x = typeof n === 'function' ? (n as (o: T) => T)(o) : n; unsaved.set(key, x); return x; })];
}
export const dropKept = (start: string) => { for (const k of [...unsaved.keys()]) if (k.startsWith(start)) unsaved.delete(k); };
/** a TikTok inbox delivery is only half done, whatever the platform calls it */
export const inTikTok = (p: Pick<SocialPost, 'deliveries'>) => p.deliveries.some((x) => x.status === 'posted' && x.note?.includes('inbox'));
export const stand = (p: Pick<SocialPost, 'status' | 'deliveries'>) => (p.status === 'posted' && inTikTok(p) ? 'Finish it in TikTok' : STATUS[p.status]);

/** loads the studio and covers every case that isn't "ready" */
export function Gate({ title = 'Social Studio', children }: { title?: string; children: (d: StudioData) => ReactNode }) {
  const { data, error } = useStudio();
  if (data) return <>{error && <div className="notice" role="alert">{error}</div>}{children(data)}</>;
  return (
    <div className="page"><header className="page-head"><h1>{title}</h1></header>
      {!account.token ? <p className="empty">Social Studio posts from your Margin server, even when this device is off. <Link to="/settings">Sign in</Link> to use it.</p> : <p className="empty" role="status">{error || 'Loading…'}</p>}
    </div>
  );
}
export const Tabs = () => (
  <nav className="seg st-tabs" aria-label="Social Studio">
    <NavLink to="/studio" end>Posts</NavLink><NavLink to="/studio/research">Research</NavLink><NavLink to="/studio/calendar">Calendar</NavLink><NavLink to="/studio/library">Library</NavLink><NavLink to="/studio/insights">Insights</NavLink><NavLink to="/studio/accounts">Accounts</NavLink>
  </nav>
);

export function byBrand(accounts: SocialAccount[], brands: SocialBrand[]): { brand: SocialBrand | null; accounts: SocialAccount[] }[] {
  const out = brands.map((b) => ({ brand: b as SocialBrand | null, accounts: accounts.filter((a) => a.brandId === b.id) }));
  const rest = accounts.filter((a) => !brands.some((b) => b.id === a.brandId));
  return [...out.filter((g) => g.accounts.length), ...(rest.length ? [{ brand: null, accounts: rest }] : [])];
}
export const STATUS: Record<SocialPost['status'], string> = { draft: 'Draft', scheduled: 'Scheduled', publishing: 'Posting now', posted: 'Posted', partial: 'Needs a look', failed: 'Not posted', missed: 'Missed its time' };
export const platformsOf = (p: Pick<SocialPost, 'accounts' | 'deliveries'>, accounts: SocialAccount[]) => PLATFORMS.filter((x) => p.accounts.some((id) => (accounts.find((a) => a.id === id)?.platform ?? p.deliveries.find((d) => d.accountId === id)?.platform) === x));

export function Thumb({ m, className = '' }: { m?: LibraryItem; className?: string }) {
  const src = m && mediaUrl(m.poster || (m.kind === 'image' ? m.url : null));
  return <span className={`st-thumb ${className}`}>{src ? <img src={src} alt="" loading="lazy" /> : m?.kind === 'video' ? <I.play /> : <I.notes />}{m?.kind === 'video' && src && <i className="st-play"><I.play width={12} height={12} /></i>}</span>;
}

export function Sheet({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null, k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    ref.current?.focus(); window.addEventListener('keydown', k);
    return () => { window.removeEventListener('keydown', k); before?.focus?.(); };
  }, []);
  return <div className="scrim" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}><div className={`sheet board-sheet${wide ? ' st-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}><div className="sheet-top"><h2>{title}</h2><button className="icon-btn" aria-label="Close" onClick={onClose}><I.x width={18} height={18} /></button></div>{children}</div></div>;
}

/** uploads in progress, shared by the composer, the library and bulk */
export function useUploads(onDone: (m: LibraryItem) => void) {
  const [list, setList] = useState<{ id: string; name: string; part: number }[]>([]), stops = useRef(new Map<string, AbortController>()), done = useRef(onDone); done.current = onDone;
  useEffect(() => () => stops.current.forEach((s) => s.abort()), []);
  useEffect(() => { if (!list.length) return; const w = (e: BeforeUnloadEvent) => e.preventDefault(); window.addEventListener('beforeunload', w); return () => window.removeEventListener('beforeunload', w); }, [list.length > 0]);
  const add = async (files: Iterable<File>) => {
    const jobs = [...files].map((f) => ({ f, id: newId(), ac: new AbortController() }));
    jobs.forEach((j) => stops.current.set(j.id, j.ac)); setList((l) => [...l, ...jobs.map((j) => ({ id: j.id, name: j.f.name, part: 0 }))]);
    for (const { f, id, ac } of jobs) { // one at a time keeps their order and a phone's connection usable
      try { if (!ac.signal.aborted) done.current(await upload(f, (part) => setList((l) => l.map((x) => (x.id === id ? { ...x, part } : x))), ac.signal)); }
      catch (e) { if (!ac.signal.aborted) say(e); }
      stops.current.delete(id); setList((l) => l.filter((x) => x.id !== id));
    }
  };
  const view = list.length > 0 && <div className="st-ups" role="status">{list.map((u) => <div key={u.id}><span className="grow">{u.name}</span><span className="muted small">{u.part ? `${Math.round(u.part * 100)}%` : 'Preparing'}</span><button className="icon-btn" aria-label={`Cancel ${u.name}`} onClick={() => { stops.current.get(u.id)?.abort(); setList((l) => l.filter((x) => x.id !== u.id)); }}><I.x /></button><progress max={1} value={u.part} aria-label={`Uploading ${u.name}`} /></div>)}<p className="muted small">Keep Margin open until this finishes.</p></div>;
  return { add, busy: list.length > 0, view };
}
/** choosing videos in Google's own picker, in another tab; they turn up here when it closes */
export function useDrive(d: StudioData, onDone: (ids: string[]) => void) {
  const [batch, setBatch] = useState<string | null>(null), done = useRef(onDone); done.current = onDone;
  const here = batch ? d.media.filter((m) => m.ready && m.drive?.batch === batch) : [];
  useEffect(() => { if (here.length) done.current([...here].reverse().map((m) => m.id)); if (here.length || (batch && d.drive.done === batch)) setBatch(null); }, [here.length, d.drive.done]);
  useEffect(() => {
    if (!batch) return;
    const look = () => { if (document.visibilityState === 'visible') studio.load(); }, i = setInterval(look, 4000);
    window.addEventListener('focus', look); return () => { clearInterval(i); window.removeEventListener('focus', look); };
  }, [batch]);
  const add = async (other = false) => {
    if (!d.drive.ready) return toast(d.owner ? 'Set up YouTube in Accounts first. Google Drive uses the same Google app.' : 'Ask the owner of this Margin server to set up YouTube first.');
    const w = window.open('', '_blank'); // opened by the tap itself, or the browser blocks it
    try { const r = await studio.drive(other); setBatch(r.batch); if (w) { w.opener = null; w.location.href = r.url; } else location.href = r.url; } catch (e) { w?.close(); say(e); }
  };
  const view = batch && <div className="st-wait" role="status"><span className="grow">Choose your videos in the Google tab, then come back here.</span><button type="button" className="btn ghost" onClick={() => setBatch(null)}>Cancel</button></div>;
  return { add, view, busy: !!batch };
}
export const DrivePick = ({ drive, label = 'Google Drive' }: { drive: ReturnType<typeof useDrive>; label?: string }) => <button type="button" className="btn" disabled={drive.busy} onClick={() => drive.add()}><I.cloud width={17} height={17} /> {label}</button>;
export const FilePick = ({ label, primary, onFiles, multiple = true, accept = 'image/*,video/mp4,video/quicktime' }: { label: string; primary?: boolean; onFiles: (f: File[]) => void; multiple?: boolean; accept?: string }) => (
  <label className={`btn file${primary ? ' primary' : ''}`}><input type="file" multiple={multiple} accept={accept} aria-label={label} onChange={(e) => { onFiles([...(e.target.files || [])]); e.target.value = ''; }} /><I.plus width={16} height={16} /> {label}</label>
);
const FALLBACK = ['Australia/Sydney', 'Asia/Manila', 'America/New_York', 'Europe/London', 'UTC'];
export const zones = (): string[] => { try { return (Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf('timeZone'); } catch { return FALLBACK; } };
