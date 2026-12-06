import { useEffect, useState } from 'react';
import { blocksToMarkdown, COLLECTIONS, KINDS, newOp, type AnyRecord, type Kind, type Op, type RecordOf } from '@margin/shared';
import { dispatchAll, dropRejected, mem, outbox, retryRejected, settings, toast, useData, useRejected } from '../data/store';
import { disablePush, enablePush, pushState, testPush } from '../data/push';
import type { Calendar } from '../data/calendar';
import { calColor } from './Calendar';
import { account, api, isOtherAccount, keptFor, signIn, signOut, syncNow, unsyncedLocalCount, useSync } from '../data/sync';

export function Settings() {
  const data = useData();
  return (
    <div className="page">
      <header className="page-head"><h1>Settings</h1></header>
      <RejectedCard />
      <SyncCard />
      <RemindersCard />
      <CalendarsCard />
      <AssistantCard />
      <PrefsCard tz={data.tz} />
      <BackupCard />
      <div className="card">
        <h2>Free, completely</h2>
        <p className="muted">Margin has no plans, trials, credits or ads. Every feature is available to everyone. If you host it yourself, the only costs are your own server and storage.</p>
      </div>
    </div>
  );
}

/** changes the server refused; they stay here until you decide */
function RejectedCard() {
  const list = useRejected();
  if (!list.length) return null;
  const name = (op: Op) => {
    const [kind, id] = op.t === 'patchNote' || op.t === 'convert' || op.t === 'checkBlock' ? ['note', op.noteId] as const : op.t === 'unlink' ? ['task', op.taskId] as const : 'kind' in op ? [op.kind, op.id] as const : ['task', op.id] as const;
    const r = mem.get(kind, id) as { title?: string; name?: string } | undefined;
    const verb = op.t === 'delete' ? 'Deleting' : op.t === 'complete' ? 'Completing' : op.t === 'reopen' ? 'Reopening' : 'Changes to';
    return `${verb} ${kind === 'habitDay' ? 'habit' : kind} “${r?.title || r?.name || 'Untitled'}”`;
  };
  return (
    <div className="card" id="attention">
      <h2>{list.length} change{list.length === 1 ? ' needs' : 's need'} attention</h2>
      <p className="muted small">Your server didn’t accept {list.length === 1 ? 'this' : 'these'}. Nothing is thrown away until you choose.</p>
      <ul className="tasks">
        {list.map((r) => (
          <li key={r.op.opId} className="task" style={{ flexWrap: 'wrap' }}>
            <div className="body" style={{ flexBasis: 200 }}><div className="title">{name(r.op)}</div><div className="meta">{new Date(r.at).toLocaleString()} · {r.error}</div></div>
            <div className="row">
              <button className="btn" onClick={() => retryRejected(r.op.opId).catch((e) => toast(e.message))}>Try again</button>
              <button className="btn" onClick={() => navigator.clipboard.writeText(JSON.stringify(r.op, null, 1)).then(() => toast('Copied'))}>Copy</button>
              <button className="btn danger" onClick={() => confirm('Stop trying to send this change? Other devices won’t get it.') && dropRejected(r.op.opId)}>Discard</button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SyncCard() {
  const s = useSync();
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [server, setServer] = useState(account.server || location.origin);
  const [email, setEmail] = useState(keptFor() || '');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [needsSetup, setNeedsSetup] = useState<boolean | null>(null);
  const local = unsyncedLocalCount();
  const [upload, setUpload] = useState(true);

  useEffect(() => {
    if (account.token && s.state !== 'signed-out') return;
    fetch(server.replace(/\/$/, '') + '/api/auth/status').then((r) => r.json()).then((j) => { setNeedsSetup(j.needsSetup); if (j.needsSetup) setMode('signup'); }).catch(() => setNeedsSetup(null));
  }, [server]);

  if (account.token && s.state !== 'signed-out') {
    return (
      <div className="card">
        <h2>Sync across devices</h2>
        <p>Signed in as <strong>{s.email || account.email}</strong> on <span className="code" style={{ padding: '2px 6px' }}>{account.server || location.origin}</span></p>
        <p className="muted small">Status: {labelFor(s.state)}{s.lastSyncAt ? ` · last synced ${new Date(s.lastSyncAt).toLocaleTimeString()}` : ''}</p>
        {s.message && <div className="notice">{s.message}</div>}
        <div className="row" style={{ marginTop: 10 }}>
          <button className="btn" onClick={() => syncNow()}>Sync now</button>
          <button className="btn" onClick={() => signOut(true)}>Sign out, keep data here</button>
          <button className="btn danger" onClick={() => confirm(`Sign out and remove Margin data from this device? Your synced data stays on the server.${outbox.count() ? ` ${outbox.count()} change${outbox.count() === 1 ? ' hasn’t' : 's haven’t'} synced yet and would be lost.` : ''}`) && signOut(false)}>Sign out and clear this device</button>
        </div>
      </div>
    );
  }
  const kept = keptFor();
  const submit = async () => {
    if (isOtherAccount(server, email) && !confirm(`This device still has ${kept}’s data. Signing in as ${email} removes it from this device${outbox.count() ? `, including ${outbox.count()} change${outbox.count() === 1 ? '' : 's'} that never synced` : ''}. To keep a copy, cancel and export it below first.`)) return;
    setBusy(true);
    setErr('');
    try {
      await signIn(mode, server, email, pw, upload);
      toast(mode === 'signup' ? 'Account created. This device is syncing.' : 'Signed in. Syncing…');
    } catch (e) {
      setErr((e as Error).message === 'Failed to fetch' ? `Couldn’t reach ${server}. Check the address and that the server is running.` : (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card">
      <h2>Sync across devices</h2>
      {s.state === 'signed-out' && <div className="notice">{s.message}</div>}
      {kept && <div className="notice info">This device has {kept}’s data{outbox.count() ? ` and ${outbox.count()} change${outbox.count() === 1 ? '' : 's'} waiting to sync` : ''}. Sign in with that account to carry on.</div>}
      <p className="muted small">Right now everything is saved only in this browser. Connect to your Margin server to use the same notes and tasks on your phone, tablet and computer, and to connect Claude or ChatGPT.</p>
      <div className="seg" role="group" aria-label="Account">
        <button aria-pressed={mode === 'login'} onClick={() => setMode('login')}>Sign in</button>
        <button aria-pressed={mode === 'signup'} onClick={() => setMode('signup')}>Create account</button>
      </div>
      {needsSetup && <div className="notice info">This server has no account yet. The first account becomes its owner.</div>}
      <label htmlFor="s-server">Server address</label>
      <input id="s-server" type="url" value={server} onChange={(e) => setServer(e.target.value)} />
      <label htmlFor="s-email">Email</label>
      <input id="s-email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
      <label htmlFor="s-pw">Password {mode === 'signup' && <span className="muted">(10+ characters)</span>}</label>
      <input id="s-pw" type="password" autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} value={pw} onChange={(e) => setPw(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} />
      {local > 0 && !kept && (
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', color: 'var(--ink)' }}>
          <input type="checkbox" checked={upload} onChange={(e) => setUpload(e.target.checked)} />
          Upload the {local} item{local > 1 ? 's' : ''} on this device to the account (links and IDs are kept)
        </label>
      )}
      {err && <div className="notice" role="alert">{err}</div>}
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn primary" onClick={submit} disabled={busy || !email || !pw}>{busy ? 'Connecting…' : mode === 'signup' ? 'Create account' : 'Sign in'}</button>
      </div>
      <p className="muted small">Traffic is encrypted when the server uses https. Passwords are stored hashed (scrypt).</p>
    </div>
  );
}
const labelFor = (s: string) => ({ local: 'this device only', syncing: 'syncing…', synced: 'up to date', offline: 'offline — changes are saved here and will sync', error: 'retrying', 'signed-out': 'signed out' } as Record<string, string>)[s] || s;

function RemindersCard() {
  useSync(); // re-check after signing in or out
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const state = pushState();
  const run = (fn: () => Promise<void>, ok: string) => async () => {
    setBusy(true);
    setErr('');
    try { await fn(); toast(ok); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="card">
      <h2>Reminders on this device</h2>
      {state === 'unsupported' && <p className="muted">This browser can’t receive reminders while Margin is closed. Chrome, Edge, Firefox and Safari can.</p>}
      {state === 'needs-install' && <p className="muted">On iPhone and iPad, add Margin to your Home Screen first (Share → Add to Home Screen), open it from there, then come back to this page.</p>}
      {state === 'needs-account' && <p className="muted">Sign in to sync above first. Your Margin server sends the reminders.</p>}
      {state === 'blocked' && <p className="muted">Notifications are blocked for Margin. Allow them in your browser’s site settings (or the app’s notification settings on your phone), then reload.</p>}
      {state === 'off' && (
        <>
          <p className="muted small">Get reminders even when Margin is closed, with Done and Snooze buttons where your device supports them. Turn this on for each device you want reminded. Messages are encrypted, so the push service can’t read your tasks.</p>
          <button className="btn primary" disabled={busy} onClick={run(enablePush, 'Reminders are on for this device')}>{busy ? 'Turning on…' : 'Turn on reminders'}</button>
        </>
      )}
      {state === 'on' && (
        <>
          <p>On. Reminders arrive here even when Margin is closed.</p>
          <div className="row">
            <button className="btn" disabled={busy} onClick={run(testPush, 'Test sent')}>Send a test</button>
            <button className="btn" disabled={busy} onClick={run(disablePush, 'Reminders are off for this device')}>Turn off</button>
          </div>
        </>
      )}
      {err && <div className="notice" role="alert">{err}</div>}
    </div>
  );
}

function CalendarsCard() {
  useSync();
  const token = account.token;
  const [cals, setCals] = useState<Calendar[]>([]);
  const [feed, setFeed] = useState(false);
  const [fresh, setFresh] = useState('');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { if (token) api('/api/calendars').then((r) => { setCals(r.calendars); setFeed(r.feed); }).catch(() => {}); }, [token]);
  useEffect(() => { if (location.hash === '#calendars') document.getElementById('calendars')?.scrollIntoView(); }, []);
  const call = async (path: string, method: string, body?: object) => {
    setBusy(true);
    setErr('');
    try {
      const r = await api(`/api/calendars${path}`, { method, body: body && JSON.stringify(body) });
      if (r.calendars) setCals(r.calendars);
      return r;
    } catch (e) { setErr((e as Error).message === 'Failed to fetch' ? 'You’re offline. Try again when you’re connected.' : (e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="card" id="calendars">
      <h2>Calendars</h2>
      {!token ? <p className="muted">Sign in to sync above first, then add your calendars here.</p> : (
        <>
          <p className="muted small">See your Google, Outlook or iCloud events next to your tasks. Margin can read them but not change them, and checks for updates every 15 minutes.</p>
          {cals.length > 0 && (
            <ul className="tasks">
              {cals.map((c) => (
                <li key={c.id} className="task" style={{ alignItems: 'center' }}>
                  <label className="body cal-toggle" style={calColor(c.color)}>
                    <input type="checkbox" checked={!c.hidden} onChange={async (e) => {
                      const hidden = !e.target.checked;
                      const set = (h: boolean) => setCals((l) => l.map((x) => (x.id === c.id ? { ...x, hidden: h } : x)));
                      set(hidden);
                      if (!(await call(`/${c.id}`, 'PUT', { hidden }))) set(!hidden);
                    }} aria-label={`Show ${c.name}`} />
                    <span><span className="title">{c.name}</span><span className="meta">{c.error ? <span className="late">{c.error} Showing the last copy.</span> : `${c.host}${c.fetchedAt ? ` · updated ${new Date(c.fetchedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}`}</span></span>
                  </label>
                  <button className="btn danger" disabled={busy} aria-label={`Remove ${c.name}`} onClick={() => confirm(`Remove “${c.name}” from Margin? The calendar itself isn’t changed.`) && call(`/${c.id}`, 'DELETE')}>Remove</button>
                </li>
              ))}
            </ul>
          )}
          <label htmlFor="c-url">Calendar link</label>
          <div className="row">
            <input id="c-url" type="url" inputMode="url" autoComplete="off" placeholder="https://…/basic.ics" value={url} onChange={(e) => setUrl(e.target.value)} style={{ flex: 1, minWidth: 160 }} />
            <button className="btn primary" disabled={busy || !url.trim()} onClick={async () => { if (await call('', 'POST', { url })) { setUrl(''); toast('Calendar added'); } }}>{busy ? 'Checking…' : 'Add'}</button>
          </div>
          {err && <div className="notice" role="alert">{err}</div>}
          <details className="small">
            <summary>Where do I find the link?</summary>
            <ul className="muted">
              <li><strong>Google</strong> (on a computer, at calendar.google.com): Settings → choose your calendar on the left → Integrate calendar → copy <em>Secret address in iCal format</em>.</li>
              <li><strong>Outlook</strong> (web): Settings → Calendar → Shared calendars → Publish a calendar → copy the ICS link.</li>
              <li><strong>iCloud</strong>: share the calendar as a Public Calendar and copy the link.</li>
            </ul>
            <p className="muted">Treat the link like a password: anyone who has it can read that calendar. Margin keeps it on your server only.</p>
          </details>
          {cals.length > 0 && <button className="btn" disabled={busy} onClick={async () => { if (await call('/refresh', 'POST')) toast('Calendars checked'); }}>Check for updates now</button>}

          <h3 className="group-title">Show Margin tasks in another calendar</h3>
          <p className="muted small">Creates a private link to your scheduled tasks. Google can take up to a day to pick up changes, so rely on Margin for anything soon.</p>
          {fresh && (
            <>
              <div className="notice info">Copy this now; it won’t be shown again. In Google Calendar on a computer: Other calendars → + → From URL.</div>
              <div className="code" data-testid="feed-url">{fresh}</div>
            </>
          )}
          <div className="row" style={{ marginTop: 6 }}>
            {fresh && <button className="btn" onClick={() => navigator.clipboard.writeText(fresh).then(() => toast('Copied'))}>Copy link</button>}
            {!fresh && <button className="btn" disabled={busy} onClick={async () => { if (feed && !confirm('Make a new link? The old one stops working.')) return; const r = await call('/feed', 'POST'); if (r) { setFresh(r.url); setFeed(true); } }}>{feed ? 'Replace link' : 'Create link'}</button>}
            {feed && <button className="btn danger" disabled={busy} onClick={async () => { if (await call('/feed/current', 'DELETE')) { setFeed(false); setFresh(''); toast('Link turned off'); } }}>Turn off</button>}
          </div>
        </>
      )}
    </div>
  );
}

function AssistantCard() {
  const [tokens, setTokens] = useState<{ id: string; name: string; createdAt: string; lastUsedAt?: string }[]>([]);
  const [fresh, setFresh] = useState<{ url: string; token: string } | null>(null);
  const [name, setName] = useState('Claude');
  const load = () => api('/api/tokens').then((r) => setTokens(r.tokens)).catch(() => {});
  useEffect(() => { if (account.token) load(); }, []);
  if (!account.token) {
    return (
      <div className="card">
        <h2>Connect Claude or ChatGPT</h2>
        <p className="muted">Assistants connect to your Margin server over MCP. Sign in to sync above first, then create a connection here.</p>
      </div>
    );
  }
  return (
    <div className="card">
      <h2>Connect Claude or ChatGPT</h2>
      <p className="muted small">Creates a private MCP address that lets an assistant search, read, add and update your tasks and notes with the same rules as this app. Anyone with the address has that access — revoke it here any time.</p>
      <div className="row">
        <input type="text" aria-label="Connection name" value={name} onChange={(e) => setName(e.target.value)} style={{ flex: 1, minWidth: 140 }} />
        <button className="btn primary" onClick={async () => { const r = await api('/api/tokens', { method: 'POST', body: JSON.stringify({ name, kind: 'mcp' }) }); setFresh({ url: r.mcpUrl, token: r.token }); load(); }}>Create connection</button>
      </div>
      {fresh && (
        <div style={{ marginTop: 12 }}>
          <div className="notice info">Copy this now; it won’t be shown again.</div>
          <div className="code" data-testid="mcp-url">{fresh.url}</div>
          <button className="btn" style={{ marginTop: 6 }} onClick={() => navigator.clipboard.writeText(fresh.url).then(() => toast('Copied'))}>Copy address</button>
          <ul className="small muted">
            <li><strong>Claude</strong> (web, desktop or mobile): Settings → Connectors → Add custom connector → paste the address.</li>
            <li><strong>ChatGPT</strong>: Settings → Apps &amp; Connectors → Advanced → enable Developer mode → Create → paste the address, authentication “No authentication”.</li>
            <li><strong>Claude Code</strong>: <span className="code" style={{ padding: '1px 4px' }}>claude mcp add --transport http margin {fresh.url}</span></li>
          </ul>
          <p className="muted small">The address must be reachable from the internet over https for Claude.ai and ChatGPT (see the README for hosting options).</p>
        </div>
      )}
      {tokens.length > 0 && <h3 className="group-title">Active connections</h3>}
      <ul className="tasks">
        {tokens.map((t) => (
          <li key={t.id} className="task">
            <div className="body"><div className="title">{t.name}</div><div className="meta">created {new Date(t.createdAt).toLocaleDateString()}{t.lastUsedAt ? ` · last used ${new Date(t.lastUsedAt).toLocaleString()}` : ' · never used'}</div></div>
            <button className="btn danger" onClick={async () => { await api(`/api/tokens/${t.id}`, { method: 'DELETE' }); load(); }}>Revoke</button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function PrefsCard({ tz }: { tz: string }) {
  const zones = (Intl as any).supportedValuesOf?.('timeZone') as string[] | undefined;
  return (
    <div className="card">
      <h2>Time, language & appearance</h2>
      <label htmlFor="p-tz">Time zone</label>
      <select id="p-tz" value={tz} onChange={(e) => { settings.tz = e.target.value; if (account.token) api('/api/me', { method: 'PUT', body: JSON.stringify({ tz: e.target.value }) }).catch(() => {}); }}>
        {(zones || [tz]).map((z) => <option key={z}>{z}</option>)}
      </select>
      <label htmlFor="p-loc">Date format</label>
      <select id="p-loc" value={settings.locale} onChange={(e) => { settings.locale = e.target.value; if (account.token) api('/api/me', { method: 'PUT', body: JSON.stringify({ locale: e.target.value }) }).catch(() => {}); }}>
        <option value="en-AU">Day first (5/1 = 5 January)</option>
        <option value="en-US">Month first (5/1 = May 1)</option>
        {!['en-AU', 'en-US'].includes(settings.locale) && <option value={settings.locale}>{settings.locale}</option>}
      </select>
      <label htmlFor="p-theme">Theme</label>
      <select id="p-theme" value={settings.theme} onChange={(e) => (settings.theme = e.target.value)}>
        <option value="system">Match system</option><option value="light">Light</option><option value="dark">Dark</option>
      </select>
    </div>
  );
}

function download(name: string, text: string, type: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
}
const csvCell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;

/** refuse the whole file if any record in it is damaged, before touching anything */
function readArchive(kind: Kind, list: unknown): unknown[] {
  if (list === undefined) return []; // made before this kind existed
  const text = (r: Record<string, unknown>, ...keys: string[]) => keys.every((k) => typeof r[k] === 'string');
  const good = (r: Record<string, unknown>) => !!r && typeof r === 'object' && text(r, 'id', 'createdAt', 'updatedAt') && {
    task: () => text(r, 'title') && Array.isArray(r.labels), note: () => text(r, 'title') && Array.isArray(r.blocks) && Array.isArray(r.tags) && r.blocks.every((b) => b && typeof b.id === 'string' && typeof b.text === 'string'),
    project: () => text(r, 'name'), filter: () => text(r, 'name') && !!r.query, template: () => text(r, 'name') && Array.isArray(r.tasks) && Array.isArray(r.sections),
    habit: () => text(r, 'name') && Array.isArray(r.days), habitDay: () => text(r, 'habitId', 'date'), focus: () => text(r, 'date') && typeof r.minutes === 'number', group: () => text(r, 'name'),
  }[kind]();
  if (!Array.isArray(list)) throw new Error(`its ${COLLECTIONS[kind]} are damaged`);
  const bad = list.filter((r) => !good(r)).length;
  if (bad) throw new Error(`${bad} of its ${COLLECTIONS[kind]} are damaged. Nothing was changed`);
  return list;
}

type Archive = { [K in Kind]: RecordOf<K>[] };

function ServerBackup() {
  const [b, setB] = useState<{ last: string | null; copies: number; bytes: number; freeBytes: number; error: string | null } | null>(null);
  useEffect(() => { if (account.token) api('/api/backup').then(setB).catch(() => {}); }, []);
  if (!b) return null;
  const mb = (n: number) => `${n < 10e6 ? (n / 1e6).toFixed(1) : Math.round(n / 1e6)} MB`;
  return b.error ? <div className="notice">The last server backup failed: {b.error}</div>
    : <p className="small">Server backup: {b.last ? `${new Date(b.last).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} · ${b.copies} cop${b.copies === 1 ? 'y' : 'ies'}, ${mb(b.bytes)}` : 'the first one runs a minute after the server starts'} · {mb(b.freeBytes)} free</p>;
}

function BackupCard() {
  const [preview, setPreview] = useState<Archive | null>(null);
  const [mode, setMode] = useState<'skip' | 'replace'>('skip');
  const stamp = new Date().toISOString().slice(0, 10);
  const all = () => Object.fromEntries(KINDS.map((k) => [COLLECTIONS[k], [...mem.map(k).values()]])) as Record<string, AnyRecord[]>;
  const exportJson = () => download(`margin-${stamp}.json`, JSON.stringify({ format: 'margin-archive', version: 1, exportedAt: new Date().toISOString(), ...all() }, null, 1), 'application/json');
  const exportCsv = () => {
    const tasks = [...mem.tasks.values()], projects = [...mem.projects.values()];
    const pm = new Map(projects.map((p) => [p.id, p.name]));
    const rows = [['id', 'title', 'project', 'date', 'time', 'duration_min', 'deadline', 'priority', 'labels', 'completed_at', 'repeats', 'source_note', 'source_line']];
    for (const t of tasks.filter((x) => !x.deletedAt)) rows.push([t.id, t.title, t.projectId ? pm.get(t.projectId) ?? '' : 'Inbox', t.date ?? '', t.time ?? '', String(t.durationMin ?? ''), t.deadline ?? '', `p${t.priority}`, t.labels.join(' '), t.completedAt ?? '', t.recurrence?.text ?? '', t.source?.noteTitle ?? '', t.source?.excerpt ?? '']);
    download(`margin-tasks-${stamp}.csv`, rows.map((r) => r.map(csvCell).join(',')).join('\n'), 'text/csv');
  };
  const exportMd = () => download(`margin-notes-${stamp}.md`, [...mem.notes.values()].filter((n) => !n.deletedAt).map((n) => blocksToMarkdown(n)).join('\n---\n\n'), 'text/markdown');
  const [restoring, setRestoring] = useState(false);
  const apply = async () => {
    if (!preview) return;
    const ops: Op[] = [];
    for (const k of KINDS) for (const r of preview[k] as AnyRecord[]) {
      if (mode === 'skip' && mem.get(k, r.id)) continue;
      const { rev: _r, ...fields } = r as any;
      ops.push(newOp('put', { kind: k, id: r.id, fields }));
    }
    setRestoring(true);
    const ok = await dispatchAll(ops); // stored as one change, so it can't stop half way
    setRestoring(false);
    if (ok) toast(`Restored ${ops.length} item${ops.length === 1 ? '' : 's'}`);
    setPreview(null);
  };
  const counts = (d: Archive) => {
    const clash = KINDS.reduce((n, k) => n + (d[k] as AnyRecord[]).filter((x) => mem.get(k, x.id)).length, 0);
    return { t: d.task.length, n: d.note.length, p: d.project.length, clash, done: d.task.filter((t) => t.completedAt).length, links: d.task.filter((t) => t.source).length, rec: d.task.filter((t) => t.recurrence).length };
  };
  return (
    <div className="card">
      <h2>Backup, export & restore</h2>
      <p className="muted small">Exports run on this device and include everything stored here. They don’t include connected calendars or assistant connections.</p>
      <ServerBackup />
      <div className="row">
        <button className="btn" onClick={exportJson}>Full archive (.json)</button>
        <button className="btn" onClick={exportCsv}>Tasks (.csv)</button>
        <button className="btn" onClick={exportMd}>Notes (.md)</button>
      </div>
      <label htmlFor="b-imp">Restore from a Margin archive</label>
      <input id="b-imp" type="file" accept=".json,application/json" onChange={async (e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (!f) return;
        try {
          const j = JSON.parse(await f.text());
          if (j.format !== 'margin-archive') throw new Error('not a Margin archive');
          const parts = KINDS.map((k) => [k, readArchive(k, j[COLLECTIONS[k]])] as const);
          setPreview(Object.fromEntries(parts) as unknown as Archive);
        } catch (err) { toast(`Couldn’t read that file: ${(err as Error).message}`); }
      }} />
      {preview && (() => { const c = counts(preview); return (
        <div className="notice info" style={{ marginTop: 10 }}>
          <div>Archive contains {c.t} tasks ({c.done} completed, {c.rec} repeating, {c.links} linked to notes), {c.n} notes, {c.p} projects, {preview.filter.length} filters, {preview.template.length} templates and {preview.habit.length} habits.</div>
          {c.clash > 0 && (
            <div style={{ marginTop: 6 }}>{c.clash} already exist here:
              <label style={{ display: 'inline', marginLeft: 8 }}><input type="radio" checked={mode === 'skip'} onChange={() => setMode('skip')} /> keep mine</label>
              <label style={{ display: 'inline', marginLeft: 8 }}><input type="radio" checked={mode === 'replace'} onChange={() => setMode('replace')} /> replace with archive</label>
            </div>
          )}
          <div className="row" style={{ marginTop: 8 }}><button className="btn primary" disabled={restoring} onClick={apply}>{restoring ? 'Restoring…' : 'Restore'}</button><button className="btn" onClick={() => setPreview(null)}>Cancel</button></div>
        </div>
      ); })()}
    </div>
  );
}
