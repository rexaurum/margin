import { useEffect, useState } from 'react';
import { NavLink, Route, Routes, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { inboxView, reminderInstant, todayView } from '@margin/shared';
import { dismissToast, settings, useData, useToasts } from './data/store';
import { useSync } from './data/sync';
import { I } from './ui/icons';
import { Capture } from './ui/Capture';
import { TaskDetail } from './ui/TaskDetail';
import { useSelection } from './ui/tasks';
import { Browse, Completed, Inbox, NotesIndex, ProjectPage, Projects, Search, Today, Trash, Upcoming } from './views/Lists';
import { NoteEditor } from './views/NoteEditor';
import { Settings } from './views/Settings';

export function App() {
  const data = useData();
  const sel = useSelection();
  const [params, setParams] = useSearchParams();
  const loc = useLocation();
  const nav = useNavigate();
  const [capture, setCapture] = useState<{ mode?: 'task' | 'note'; text?: string } | null>(null);
  const sync = useSync();
  const open = data.tasks.filter((t) => !t.deletedAt);
  const todayCount = (() => { const v = todayView(open, data.today); return v.overdue.length + v.due.length; })();

  // global shortcuts: q = quick add, n = new note, / = search
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,textarea,select,[contenteditable]') || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'q') { e.preventDefault(); setCapture({ mode: 'task' }); }
      if (e.key === 'n') { e.preventDefault(); setCapture({ mode: 'note' }); }
      if (e.key === '/') { e.preventDefault(); nav('/search'); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [nav]);

  // home-screen shortcut (?capture=1) and the share sheet (/share?text=…)
  useEffect(() => {
    if (params.get('capture')) { setCapture({ mode: 'task' }); params.delete('capture'); setParams(params, { replace: true }); }
    if (loc.pathname === '/share') {
      const text = [params.get('title'), params.get('text'), params.get('url')].filter(Boolean).join('\n');
      setCapture({ mode: text.length > 120 ? 'note' : 'task', text });
      nav('/', { replace: true });
    }
  }, [loc.pathname]);

  useReminders();

  return (
    <div className={`app${sel.id ? ' with-detail' : ''}`}>
      <a href="#main" className="sr-only">Skip to content</a>
      <nav className="sidebar" aria-label="Main">
        <div className="brand"><img src="/favicon.png" width={22} height={22} alt="" /> Margin</div>
        <button className="nav-item" onClick={() => setCapture({ mode: 'task' })} style={{ color: 'var(--accent)', fontWeight: 600 }}><I.plus /> Capture <span className="count">Q</span></button>
        <NavLink className="nav-item" to="/search"><I.search /> Search <span className="count">/</span></NavLink>
        <NavLink className="nav-item" to="/inbox"><I.inbox /> Inbox <span className="count">{inboxView(open).length || ''}</span></NavLink>
        <NavLink className="nav-item" to="/" end><I.today /> Today <span className="count">{todayCount || ''}</span></NavLink>
        <NavLink className="nav-item" to="/upcoming"><I.upcoming /> Upcoming</NavLink>
        <NavLink className="nav-item" to="/notes"><I.notes /> Notes</NavLink>
        <div className="nav-section">Projects</div>
        {data.projects.filter((p) => !p.deletedAt && !p.archived).sort((a, b) => a.order - b.order).map((p) => (
          <NavLink key={p.id} className="nav-item" to={`/projects/${p.id}`}># {p.name}</NavLink>
        ))}
        <NavLink className="nav-item muted" to="/projects">All projects</NavLink>
        <div className="nav-section">More</div>
        <NavLink className="nav-item" to="/completed"><I.done /> Completed</NavLink>
        <NavLink className="nav-item" to="/trash"><I.trash /> Trash</NavLink>
        <NavLink className="nav-item" to="/settings"><I.settings /> Settings</NavLink>
        <div style={{ flex: 1 }} />
        <NavLink to="/settings" className="nav-item small muted" aria-label={`Sync status: ${syncText(sync.state)}`}><span className={`sync-dot ${sync.state}`} /> {syncText(sync.state)}</NavLink>
      </nav>

      <main className="main" id="main">
        {sync.state === 'signed-out' && <div className="notice" style={{ marginTop: 12 }}>{sync.message} <NavLink to="/settings">Sign in</NavLink></div>}
        <Routes>
          <Route path="/" element={<Today />} />
          <Route path="/share" element={<Today />} />
          <Route path="/inbox" element={<Inbox />} />
          <Route path="/upcoming" element={<Upcoming />} />
          <Route path="/notes" element={<NotesIndex />} />
          <Route path="/notes/:id" element={<NoteEditor projects={data.projects} />} />
          <Route path="/projects" element={<Projects />} />
          <Route path="/projects/:id" element={<ProjectPage />} />
          <Route path="/search" element={<Search />} />
          <Route path="/browse" element={<Browse />} />
          <Route path="/completed" element={<Completed />} />
          <Route path="/trash" element={<Trash />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="*" element={<Today />} />
        </Routes>
      </main>

      <aside className={`detail${sel.id ? ' open' : ''}`} aria-label="Task details">
        {sel.id && <TaskDetail key={sel.id} id={sel.id} onClose={sel.close} projects={data.projects} />}
      </aside>

      {!loc.pathname.startsWith('/notes/') && (
        <button className="fab" onClick={() => setCapture({ mode: 'task' })} aria-label="Capture a task or note"><I.plus width={26} height={26} /></button>
      )}
      <nav className="bottom-nav" aria-label="Main">
        <NavLink to="/" end><I.today />Today</NavLink>
        <NavLink to="/upcoming"><I.upcoming />Upcoming</NavLink>
        <NavLink to="/notes"><I.notes />Notes</NavLink>
        <NavLink to="/browse"><I.browse />Browse</NavLink>
      </nav>

      {capture && <Capture onClose={() => setCapture(null)} projects={data.projects} initial={capture} />}
      <Toasts />
    </div>
  );
}

const syncText = (s: string) => ({ local: 'On this device only', syncing: 'Syncing…', synced: 'Synced', offline: 'Offline · saved here', error: 'Sync retrying', 'signed-out': 'Signed out' } as Record<string, string>)[s] || s;

function Toasts() {
  const ts = useToasts();
  return (
    <div className="toasts" role="status" aria-live="polite">
      {ts.map((t) => (
        <div key={t.id} className="toast">
          <span>{t.text}</span>
          {t.undo && <button onClick={() => { t.undo!(); dismissToast(t.id); }}>Undo</button>}
          <button onClick={() => dismissToast(t.id)} aria-label="Dismiss"><I.x /></button>
        </div>
      ))}
    </div>
  );
}

// In-app reminder delivery while Margin is open. Fired IDs are remembered per
// device so a reload or reconnect never repeats an alert.
function useReminders() {
  const { tasks } = useData();
  useEffect(() => {
    const check = () => {
      const fired = new Set<string>(JSON.parse(localStorage.getItem('margin.fired') || '[]'));
      const now = Date.now();
      for (const t of tasks) {
        if (t.deletedAt || t.completedAt || !t.reminders?.length) continue;
        for (const r of t.reminders) {
          const at = reminderInstant(t, r, settings.tz);
          const key = `${t.id}:${r.id}:${at}`;
          if (at == null || fired.has(key) || at > now || now - at > 6 * 3600_000) continue;
          fired.add(key);
          const body = t.title;
          if ('Notification' in window && Notification.permission === 'granted') new Notification('Margin reminder', { body, tag: key, icon: '/icon-192.png' });
          else import('./data/store').then(({ toast }) => toast(`⏰ ${body}`));
        }
      }
      localStorage.setItem('margin.fired', JSON.stringify([...fired].slice(-500)));
    };
    check();
    const i = setInterval(check, 30000);
    return () => clearInterval(i);
  }, [tasks]);
}
