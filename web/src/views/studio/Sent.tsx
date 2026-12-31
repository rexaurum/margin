import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { captionFor, deliveryFinal, socialName, type SocialDelivery, type SocialEvent, type SocialPost } from '@margin/shared';
import { toast } from '../../data/store';
import { studio, type StudioData } from '../../data/social';
import { I } from '../../ui/icons';
import { Menu } from '../../ui/Menu';
import { Badge, say, stand, Thumb, when } from './common';

const STATE: Record<SocialDelivery['status'], string> = { queued: 'Waiting to send', working: 'Sending', waiting: 'The platform is processing it', unsure: 'May have gone out', posted: 'Posted', failed: 'Not posted' };

/** on its way, or done: one receipt per account */
export function Sent({ p, d }: { p: SocialPost; d: StudioData }) {
  const nav = useNavigate(), [busy, setBusy] = useState(false), [log, setLog] = useState<SocialEvent[] | null>(null);
  const run = async (go: () => Promise<unknown>, done?: string) => { setBusy(true); try { await go(); if (done) toast(done); } catch (e) { say(e); } finally { setBusy(false); } };
  const failed = p.deliveries.filter((x) => x.status === 'failed'), going = p.status === 'publishing', needsLogin = failed.some((x) => /connect/i.test(x.error || ''));
  useEffect(() => { setLog(null); }, [p.updatedAt]);
  return (
    <div className="page">
      <header className="page-head"><Link className="icon-btn" to="/studio" aria-label="All posts"><I.back /></Link><h1>{stand(p)}</h1><span className="spacer" />
        <Menu label="Post options"><button onClick={() => studio.duplicate(p.id).then((n) => { toast('Copied to a new draft'); nav(`/studio/${n.id}`); }, say)}>Duplicate</button>{going ? <button className="danger" onClick={() => run(async () => { const late = await studio.stop(p.id); toast(late ? `Too late for ${late === 1 ? 'one account' : `${late} accounts`}: it had already gone out. The rest is stopped.` : 'Stopped'); })}>Stop what hasn’t been sent</button> : <button className="danger" onClick={() => { if (confirm('Remove this from Margin? Anything already posted stays on your accounts.')) studio.remove(p.id).then(() => nav('/studio'), say); }}>Remove from Margin</button>}</Menu></header>
      <div className="st-sum"><Thumb m={d.media.find((m) => m.id === p.media[0])} /><p><b>{socialName(p, d.media.find((m) => m.id === p.media[0]))}</b>{p.scheduledAt && <><br /><span className="muted small">{when(p.scheduledAt)}</span></>}</p></div>
      {going && <p className="muted" role="status">You can close Margin. Your server finishes this and tells you how it went.</p>}
      <ul className="pub-list">{p.deliveries.map((x) => {
        const a = d.accounts.find((y) => y.id === x.accountId), text = a ? captionFor(p, a) : p.text;
        return (
          <li key={x.id} className="st-rcpt"><div className="pub-acc"><Badge p={x.platform} /><span className="grow"><span className="title">{x.name}</span><span className={`small ${x.status === 'failed' || x.status === 'unsure' ? 'late' : 'muted'}`}>{x.error || (x.note?.includes('inbox') ? 'Waiting for you in TikTok' : STATE[x.status])}{x.finishedAt && x.status === 'posted' && ` · ${when(x.finishedAt)}`}</span>{x.note && <span className="small muted">{x.note}</span>}</span>
            {x.status === 'posted' && x.url && <a className="btn" href={x.url} target="_blank" rel="noreferrer">View</a>}
            {x.status === 'posted' && !x.url && x.note?.includes('inbox') && <button className="btn" onClick={() => navigator.clipboard.writeText(text).then(() => toast('Caption copied'), () => toast('Copying was blocked by the browser.'))}>Copy caption</button>}</div>
            {x.status === 'unsure' && <div className="row st-ask"><button className="btn" disabled={busy} onClick={() => run(() => studio.retry(p.id, [x.id], 'check'), 'Looking again')}>Check again</button><button className="btn" disabled={busy} onClick={() => run(() => studio.there(x.id, null), 'Marked as posted')}>It’s there</button><button className="btn" disabled={busy} onClick={() => { if (confirm(`Only do this if you’ve looked at ${x.name} and the post isn’t there. Send it again?`)) run(() => studio.retry(p.id, [x.id], 'send again')); }}>It isn’t there, send again</button></div>}
          </li>
        );
      })}</ul>
      {failed.length > 0 && p.deliveries.every((x) => deliveryFinal(x.status)) && <p className="row">{needsLogin && <Link className="btn" style={{ textDecoration: 'none' }} to="/studio/accounts">Open Accounts</Link>}<button className="btn primary" disabled={busy} onClick={() => run(() => studio.retry(p.id, failed.map((x) => x.id), 'failed'), 'Trying again')}>Try {failed.length === 1 ? 'that one' : `those ${failed.length}`} again</button></p>}
      <details onToggle={(e) => { if (e.currentTarget.open && !log) studio.events().then((l) => setLog(l.filter((x) => x.postId === p.id)), say); }}><summary>What happened</summary>{log ? (log.length ? <ul className="st-log">{log.map((x) => <li key={x.id}><time className="muted small">{when(x.at)}</time> {x.text}</li>)}</ul> : <p className="muted">Nothing recorded yet.</p>) : <p className="muted">Loading…</p>}</details>
    </div>
  );
}
