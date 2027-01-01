import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { platformName, PLATFORMS, type Platform, type SocialAccount, type SocialBrand, type SocialEvent } from '@margin/shared';
import { toast } from '../../data/store';
import { studio, type AppSetup, type StudioData } from '../../data/social';
import { I } from '../../ui/icons';
import { Menu } from '../../ui/Menu';
import { Badge, byBrand, Gate, newId, plural, say, Sheet, Tabs, when } from './common';

export function StudioAccountsPage() { return <Gate>{(d) => <Accounts d={d} />}</Gate>; }

interface Guide { site: string; url: string; id: string; secret: string; steps: string[]; expect: string; option?: { key: string; label: string } }
const GUIDE: Partial<Record<Platform, Guide>> = {
  facebook: { site: 'Meta for Developers', url: 'https://developers.facebook.com/apps', id: 'App ID', secret: 'App secret', steps: ['Create an app of type Business and add Facebook Login for Business (or Facebook Login).', 'In its settings, add the return address above under “Valid OAuth redirect URIs”.', 'Copy the App ID and App secret from App settings → Basic.', 'Switch the app to Live, or only you may be able to see what it posts.'], expect: 'Free. No review is needed for Pages you manage yourself. Personal profiles can’t be posted to.' },
  instagram: { site: 'Meta for Developers', url: 'https://developers.facebook.com/apps', id: 'App ID', secret: 'App secret', steps: ['Instagram uses the same app as Facebook. If Facebook is set up, the ID and secret below are already saved.', 'In the app, add the use case “Manage messaging & content on Instagram”. Under “Permissions and features”, add instagram_basic, instagram_content_publish, instagram_manage_insights and ads_read.', 'Under Facebook Login for Business → Settings, add the return address above to “Valid OAuth redirect URIs”.', 'Make your Instagram account a Business or Creator account (free, in the Instagram app) and link it to your Facebook Page.', 'When you connect, tick the Instagram accounts and their Pages. Keep your other Pages ticked too, or Facebook may take back Margin’s access to them.'], expect: 'Free. No review is needed for accounts you own.' },
  threads: { site: 'Meta for Developers', url: 'https://developers.facebook.com/apps', id: 'Threads app ID', secret: 'Threads app secret', steps: ['In your Meta app, add the “Access the Threads API” use case, with publishing and insights.', 'Add the return address above in its settings.', 'Under App roles, add yourself as a Threads Tester, then accept in Threads → Settings → Account → Website permissions.', 'Copy the Threads app ID and secret.'], expect: 'Free. No review is needed for your own account.' },
  youtube: { site: 'Google Cloud', url: 'https://console.cloud.google.com/apis/credentials', id: 'Client ID', secret: 'Client secret', steps: ['Create a project and turn on “YouTube Data API v3”.', 'Set up the consent screen as External and press “Publish app”. Left in Testing, Google signs Margin out every 7 days.', 'Create an OAuth client of type Web application, with the return address above.', 'Copy the client ID and secret. When you connect, Google warns the app isn’t verified; it’s your own, so choose Advanced and continue.'], expect: 'Free, up to 100 uploads a day. Connect once for each channel. Shorts are upright videos up to 3 minutes; YouTube sorts them itself.' },
  tiktok: { site: 'TikTok for Developers', url: 'https://developers.tiktok.com/apps', id: 'Client key', secret: 'Client secret', steps: ['Create an app and add Login Kit and Content Posting API.', 'Add the return address above to Login Kit for Web.', 'Ask for the scopes user.info.basic, user.info.profile, user.info.stats, video.list and video.upload.', 'Copy the client key and secret.'], expect: 'Free. Margin sends the video to your TikTok inbox and you finish it in the app. Posting straight to everyone needs TikTok’s audit, and TikTok says it doesn’t approve tools made only for your own accounts.', option: { key: 'direct', label: 'My app passed TikTok’s audit (allow direct posting)' } },
  linkedin: { site: 'LinkedIn Developers', url: 'https://www.linkedin.com/developers/apps', id: 'Client ID', secret: 'Client secret', steps: ['Create an app. LinkedIn asks for a company page to attach it to.', 'Under Products, add “Share on LinkedIn” and “Sign In with LinkedIn using OpenID Connect”.', 'Under Auth, add the return address above.', 'Copy the client ID and secret.'], expect: 'Free for your own profile. LinkedIn ends access every 60 days; Margin reminds you a week before. Company pages and numbers need the Community Management API, which is only for registered businesses.', option: { key: 'pages', label: 'My app has the Community Management API (post to company pages)' } },
  x: { site: 'X developer console', url: 'https://console.x.com', id: 'OAuth 2.0 Client ID', secret: 'OAuth 2.0 Client secret', steps: ['Create an app and add credit. Set a spending limit while you’re there.', 'Turn on OAuth 2.0 as a Web App with read and write access, and the return address above.', 'Copy the OAuth 2.0 client ID and secret, not the API key.'], expect: 'Paid per use: about US$0.015 a post, or US$0.20 if it contains a link. There’s no free tier.' },
  pinterest: { site: 'Pinterest Developers', url: 'https://developers.pinterest.com/apps/', id: 'App ID', secret: 'App secret key', steps: ['Use a free Pinterest business account, and create an app.', 'Add the return address above.', 'Ask for Standard access with a short screen recording. Until then Pinterest won’t publish Pins from it.', 'Copy the App ID and secret key.'], expect: 'Free. Standard access is reviewed by Pinterest; apps for your own account can apply.' },
};

function Accounts({ d }: { d: StudioData }) {
  const waiting = useRef(false), [setup, setSetup] = useState<Platform | 'ai' | null>(null), [sky, setSky] = useState(false), [brand, setBrand] = useState<SocialBrand | null>(null), [log, setLog] = useState<SocialEvent[] | null>(null);
  useEffect(() => { // signing in happens in another tab: look again on the way back
    const back = () => { if (document.visibilityState === 'visible' && waiting.current) studio.load(); };
    window.addEventListener('focus', back); return () => window.removeEventListener('focus', back);
  }, []);
  const connect = async (p: Platform) => {
    if (p === 'bluesky') return setSky(true);
    if (!d.ready[p]) return d.owner ? setSetup(p) : toast(`Ask the owner of this Margin server to set up ${platformName(p)}.`);
    const w = window.open('', '_blank'); // opened by the tap itself, or the browser blocks it
    try { const url = await studio.connect(p); waiting.current = true; if (w) { w.opener = null; w.location.href = url; } else location.href = url; } catch (e) { w?.close(); say(e); }
  };
  const drop = (a: SocialAccount) => { const n = d.posts.filter((p) => p.status === 'scheduled' && p.accounts.includes(a.id)).length; if (confirm(`Disconnect ${a.name} (${platformName(a.platform)})? Its numbers are removed from Margin too.${n ? ` ${plural(n, 'scheduled post')} won’t go out there.` : ''}`)) studio.disconnect(a.id).catch(say); };
  const left = (a: SocialAccount) => (a.expiresAt ? Math.ceil((Date.parse(a.expiresAt) - Date.now()) / 86400_000) : null);
  return (
    <div className="page"><header className="page-head"><h1>Social Studio</h1></header><Tabs />
      {!d.reachable && <div className="notice">This Margin server has no public https address set (MARGIN_PUBLIC_URL). Facebook, Instagram, Threads and Pinterest fetch your media from it, so they can’t post until it does.</div>}
      {byBrand(d.accounts, d.brands).map(({ brand: b, accounts }) => <section key={b?.id || '-'}><h2 className="group-title">{b?.name || (d.brands.length ? 'No brand' : 'Your accounts')}{b && <button className="btn ghost act small" onClick={() => setBrand(b)}>Edit</button>}</h2>
        <ul className="pub-list">{accounts.map((a) => { const n = left(a); return <li key={a.id} className="pub-acc"><Badge p={a.platform} /><span className="grow"><span className="title">{a.name}</span><span className="small">{a.status !== 'ok' ? <span className="late">{a.error || 'Access ended.'} Connect it again below.</span> : <span className={n != null && n < 8 ? 'late' : 'muted'}>{platformName(a.platform)}{a.followers != null && ` · ${a.followers.toLocaleString()} followers`}{a.paused && ' · paused'}{a.platform === 'tiktok' && ` · ${a.scopes.includes('video.publish') ? 'can post directly' : 'sends to your inbox'}`}{n != null && ` · access ends in ${plural(Math.max(0, n), 'day')}`}</span>}</span></span>
          {a.status !== 'ok' && <button className="btn" onClick={() => connect(a.platform)}>Connect again</button>}
          <Menu label={`Options for ${a.name} on ${platformName(a.platform)}`}>{d.brands.filter((x) => x.id !== a.brandId).map((x) => <button key={x.id} onClick={() => studio.setAccount(a.id, { brandId: x.id }).catch(say)}>Move to {x.name}</button>)}{a.brandId && <button onClick={() => studio.setAccount(a.id, { brandId: null }).catch(say)}>Take out of its brand</button>}<button onClick={() => studio.setAccount(a.id, { paused: !a.paused }).catch(say)}>{a.paused ? 'Allow posting' : 'Pause posting'}</button><button className="danger" onClick={() => drop(a)}>Disconnect</button></Menu></li>; })}</ul></section>)}
      {d.brands.filter((b) => !d.accounts.some((a) => a.brandId === b.id)).map((b) => <h2 key={b.id} className="group-title">{b.name} · empty<button className="btn ghost act small" onClick={() => setBrand(b)}>Edit</button></h2>)}
      <button className="btn" style={{ marginTop: 12 }} onClick={() => setBrand({ id: newId(), name: '', color: 0, tags: '' })}><I.plus width={16} height={16} /> New brand</button>

      <h2 className="group-title" style={{ marginTop: 28 }}>Connect an account</h2>
      <ul className="pub-list">{PLATFORMS.map((p) => <li key={p} className="pub-acc"><Badge p={p} /><span className="grow"><span className="title">{platformName(p)}</span><span className="small muted">{p === 'bluesky' ? 'Uses an app password. Nothing to set up.' : d.ready[p] ? 'Ready to connect' : 'Needs a one-time setup'}</span></span>{d.owner && p !== 'bluesky' && d.ready[p] && <button className="btn ghost" onClick={() => setSetup(p)}>Setup</button>}<button className={`btn${d.ready[p] ? ' primary' : ''}`} aria-label={`${d.ready[p] ? 'Connect' : 'Set up'} ${platformName(p)}`} onClick={() => connect(p)}>{d.ready[p] ? 'Connect' : 'Set up'}</button></li>)}</ul>
      <p className="muted small">You sign in on the platform’s own page; Margin never sees that password. Repeat for every page or channel. Access is encrypted on your server and never sent to this device.</p>

      <h2 className="group-title" style={{ marginTop: 28 }}>Preferences</h2>
      {([['onPosted', 'Tell me when a post goes out'], ['onFailed', 'Tell me when something needs a look'], ['xStats', 'Read numbers from X (it charges about US$0.001 a post, once a day)']] as const).map(([k, l]) => <label key={k} className="tick-row"><input type="checkbox" checked={d.prefs[k]} onChange={(e) => studio.setPrefs({ ...d.prefs, [k]: e.target.checked }).catch(say)} /> {l}</label>)}
      <p className="muted small">Messages arrive on devices with reminders turned on in <Link to="/settings">Settings</Link>.</p>
      {d.owner && <div className="pub-acc st-row"><I.spark /><span className="grow"><span className="title">Writing help</span><span className="small muted">{d.ai ? 'On, with your Anthropic key' : 'Optional. Works through your connected assistant without a key.'}</span></span><button className="btn" onClick={() => setSetup('ai')}>{d.ai ? 'Change' : 'Add a key'}</button></div>}
      <details onToggle={(e) => { if (e.currentTarget.open) studio.events().then(setLog, say); }}><summary>Activity</summary>{!log ? <p className="muted">Loading…</p> : log.length ? <ul className="st-log">{log.slice(0, 100).map((x) => <li key={x.id} className={x.level === 'error' ? 'late' : ''}><time className="muted small">{when(x.at)}</time> {x.postId ? <Link to={`/studio/${x.postId}`}>{x.text}</Link> : x.text}</li>)}</ul> : <p className="muted">Nothing yet.</p>}</details>

      {sky && <Bluesky onClose={() => setSky(false)} />}
      {brand && <Brand b={brand} old={d.brands.some((x) => x.id === brand.id)} onClose={() => setBrand(null)} />}
      {setup && <Setup key={setup} p={setup} onClose={() => setSetup(null)} />}
    </div>
  );
}

function Bluesky({ onClose }: { onClose: () => void }) {
  const [handle, setHandle] = useState(''), [pw, setPw] = useState(''), [busy, setBusy] = useState(false), [fault, setFault] = useState('');
  return <Sheet title="Connect Bluesky" onClose={onClose}><form className="builder" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setFault(''); try { await studio.password('bluesky', handle, pw); toast('Connected'); onClose(); } catch (x) { setFault((x as Error).message); } finally { setBusy(false); } }}>
    <p className="small">In Bluesky, open Settings → Privacy and security → App passwords and create one for Margin. Don’t use your main password.</p>
    <label>Handle<input value={handle} autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="name.bsky.social" onChange={(e) => setHandle(e.target.value)} /></label><label>App password<input type="password" value={pw} autoComplete="off" placeholder="xxxx-xxxx-xxxx-xxxx" onChange={(e) => setPw(e.target.value)} /></label>
    {fault && <div className="notice" role="alert">{fault}</div>}<button className="btn primary" disabled={busy || !handle.trim() || !pw.trim()}>{busy ? 'Connecting…' : 'Connect'}</button></form></Sheet>;
}
function Brand({ b, old, onClose }: { b: SocialBrand; old: boolean; onClose: () => void }) {
  const [name, setName] = useState(b.name), [tags, setTags] = useState(b.tags);
  return <Sheet title={old ? 'Edit brand' : 'New brand'} onClose={onClose}><form className="builder" onSubmit={(e) => { e.preventDefault(); studio.saveBrand({ ...b, name: name.trim(), tags }).then(onClose, say); }}><label>Name<input autoFocus value={name} maxLength={60} placeholder="Noynoy Films" onChange={(e) => setName(e.target.value)} /></label><label>Usual hashtags<input value={tags} maxLength={500} onChange={(e) => setTags(e.target.value)} /></label><p className="muted small">Accounts in one brand are chosen together, and its hashtags are filled in for you.</p><div className="row"><button className="btn primary" disabled={!name.trim()}>Save</button>{old && <button type="button" className="btn danger" onClick={() => { if (confirm(`Delete the brand “${b.name}”? Its accounts stay connected.`)) studio.removeBrand(b.id).then(onClose, say); }}>Delete</button>}</div></form></Sheet>;
}
const Copy = ({ label, value }: { label: string; value: string }) => <div className="st-copy"><span className="small muted">{label}</span><code className="code">{value}</code><button type="button" className="btn" onClick={() => navigator.clipboard.writeText(value).then(() => toast('Copied'), () => toast('Copying was blocked. Select the text instead.'))}>Copy</button></div>;
function Setup({ p, onClose }: { p: Platform | 'ai'; onClose: () => void }) {
  const [x, setX] = useState<AppSetup | null>(null), [ai, setAi] = useState<{ set: boolean; model: string; models: string[] } | null>(null), [id, setId] = useState(''), [secret, setSecret] = useState(''), [options, setOptions] = useState<Record<string, boolean>>({}), [busy, setBusy] = useState(false), [fault, setFault] = useState('');
  useEffect(() => { studio.apps().then((r) => { const a = r.apps.find((y) => y.platform === p); if (a) { setX(a); setId(a.id); setOptions(a.options); } setAi(r.ai); if (p === 'ai') setId(r.ai.model); }, (e) => setFault((e as Error).message)); }, [p]);
  const g = p === 'ai' ? null : GUIDE[p]!, set = p === 'ai' ? ai?.set : x?.set;
  const save = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); setFault(''); try { await studio.saveApp(p, id.trim(), secret.trim() || null, options); toast(p === 'ai' ? 'Writing help is on' : `${platformName(p)} is ready to connect`); onClose(); } catch (y) { setFault((y as Error).message); } finally { setBusy(false); } };
  return (
    <Sheet title={p === 'ai' ? 'Writing help' : `Set up ${platformName(p)}`} onClose={onClose}>
      {g && x ? <><p>{platformName(p as Platform)} only accepts posts from a registered app, so you make a small one of your own. You do this once.</p><Copy label="Return address" value={x.redirect} /><ol className="st-steps"><li>Open <a href={g.url} target="_blank" rel="noreferrer">{g.site}</a>.</li>{g.steps.map((s) => <li key={s}>{s}</li>)}</ol><div className="notice info">{g.expect}</div></>
        : p === 'ai' && <p>Suggestions inside the composer, through your own Anthropic key from <a href="https://console.anthropic.com" target="_blank" rel="noreferrer">console.anthropic.com</a>. Anthropic charges you for what you use, usually well under a cent each time. Your draft, best posts and hashtags are sent with a request; tokens and files never are.</p>}
      <form className="builder" onSubmit={save}>
        {p === 'ai' ? <label>Model<select value={id} onChange={(e) => setId(e.target.value)}>{ai?.models.map((m) => <option key={m}>{m}</option>)}</select></label> : <label>{g!.id}<input value={id} autoComplete="off" spellCheck={false} onChange={(e) => setId(e.target.value)} /></label>}
        <label>{p === 'ai' ? 'Anthropic API key' : g!.secret}<input type="password" value={secret} autoComplete="off" placeholder={set ? 'Saved. Leave empty to keep it.' : ''} onChange={(e) => setSecret(e.target.value)} /></label>
        {g?.option && <label className="tick-row" style={{ display: 'flex', fontWeight: 400 }}><input type="checkbox" style={{ width: 20 }} checked={!!options[g.option.key]} onChange={(e) => setOptions({ ...options, [g.option!.key]: e.target.checked })} /> {g.option.label}</label>}
        {fault && <div className="notice" role="alert">{fault}</div>}
        <div className="row"><button className="btn primary" disabled={busy || !id.trim() || (!secret.trim() && !set)}>{busy ? 'Saving…' : 'Save'}</button>{set && <button type="button" className="btn danger" onClick={() => { if (confirm(p === 'ai' ? 'Remove the key?' : `Remove this app? ${p === 'facebook' || p === 'instagram' ? 'Facebook and Instagram share it. Their' : platformName(p as Platform)} accounts stay listed, but their access can’t be renewed.`)) studio.removeApp(p).then(onClose, say); }}>Remove</button>}</div>
      </form>
      {x?.hook && <details><summary>Optional: quicker updates</summary><p className="small muted">Margin checks on its own. If the platform offers webhooks, this address lets it say so straight away.</p><Copy label="Webhook address" value={x.hook} />{x.word && <Copy label="Verify token" value={x.word} />}</details>}
    </Sheet>
  );
}
