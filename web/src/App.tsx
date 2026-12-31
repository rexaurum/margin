import { lazy, Suspense, useEffect, useState } from 'react';
import { NavLink, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { awayIds, doneDates, dueHabitReminder, dueReminders, inboxView, reminderBody, todayView, type Project } from '@margin/shared';
import { dismissToast, runDueRules, settings, toast, useData, useRejected, useSaveError, useToasts } from './data/store';
import { syncNow, useSync } from './data/sync';
import { pushActive } from './data/push';
import { I } from './ui/icons';
import { Capture } from './ui/Capture';
import { TaskDetail } from './ui/TaskDetail';
import { useSelection } from './ui/tasks';
import { Browse, Completed, Inbox, NotesIndex, Search, Today, Trash, Upcoming } from './views/Lists';
import { NoteEditor } from './views/NoteEditor';
import { Settings } from './views/Settings';
import { ArchivePage, Projects } from './views/Projects';
import { ProjectNav } from './ui/projects';
import { AllCards, ProjectPage } from './views/Project';
import { FilterPage, FiltersPage, NewFilter, useFilterData } from './views/Filters';
import { TemplatePage, TemplatesPage } from './views/Templates';
import { FocusBar, FocusPage } from './views/Focus';
import { HabitPage, HabitsPage } from './views/Habits';
import { ReviewPage } from './views/Review';
import { useFocusClock } from './data/focus';
import { CalendarPage } from './views/Calendar';

// Social Studio is a big part of the app that many visits never open, so it loads when it's first needed
const Studio = lazy(() => import('./views/studio'));

export function App() {
  const data = useData();
  const sel = useSelection();
  const [params, setParams] = useSearchParams();
  const loc = useLocation();
  const nav = useNavigate();
  const [capture, setCapture] = useState<{ mode?: 'task' | 'note'; text?: string } | null>(null);
  const sync = useSync();
  const saveError = useSaveError();
  const rejected = useRejected();
  const open = data.tasks.filter((t) => !t.deletedAt);
  const todayCount = (() => { const v = todayView(open, data.today, awayIds(data.projects)); return v.overdue.length + v.missed.length + v.due.length; })();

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
  usePushMessages();
  useFocusClock();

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
        <NavLink className="nav-item" to="/calendar"><I.calendar /> Calendar</NavLink>
        <NavLink className="nav-item" to="/notes"><I.notes /> Notes</NavLink>
        <NavLink className="nav-item" to="/studio"><I.publish /> Social Studio</NavLink>
        <NavLink className="nav-item" to="/habits"><I.habit /> Habits</NavLink>
        <NavLink className="nav-item" to="/focus"><I.focus /> Focus</NavLink>
        <NavLink className="nav-item" to="/review"><I.review /> Weekly review</NavLink>
        <ProjectNav />
        <FilterNav />
        <div className="nav-section">More</div>
        <NavLink className="nav-item" to="/templates"><I.template /> Templates</NavLink>
        <NavLink className="nav-item" to="/completed"><I.done /> Completed</NavLink>
        <NavLink className="nav-item" to="/trash"><I.trash /> Trash</NavLink>
        <NavLink className="nav-item" to="/settings"><I.settings /> Settings</NavLink>
        <div style={{ flex: 1 }} />
        <NavLink to="/settings" className="nav-item small muted" aria-label={`Sync status: ${syncText(sync.state)}`}><span className={`sync-dot ${sync.state}`} /> {syncText(sync.state)}</NavLink>
      </nav>

      <main className={`main${loc.pathname === '/calendar' ? ' full' : ''}`} id="main">
        {sync.state === 'signed-out' && <div className="notice" style={{ marginTop: 12 }}>{sync.message} <NavLink to="/settings">Sign in</NavLink></div>}
        {saveError && <div className="notice" role="alert" style={{ marginTop: 12 }}>{saveError}</div>}
        {rejected.length > 0 && loc.pathname !== '/settings' && <div className="notice" style={{ marginTop: 12 }}>{rejected.length} change{rejected.length === 1 ? ' needs' : 's need'} attention. <NavLink to="/settings">Have a look</NavLink></div>}
        <FocusBar />
        <Routes>
          <Route path="/" element={<Today />} />
          <Route path="/share" element={<Today />} />
          <Route path="/inbox" element={<Inbox />} />
          <Route path="/upcoming" element={<Upcoming />} />
          <Route path="/calendar" element={<CalendarPage />} />
          <Route path="/notes" element={<NotesIndex />} />
          <Route path="/notes/:id" element={<NoteRoute projects={data.projects} />} />
          <Route path="/projects" element={<Projects />} />
          <Route path="/projects/archive" element={<ArchivePage />} />
          <Route path="/projects/table" element={<AllCards />} />
          <Route path="/projects/:id" element={<ProjectPage />} />
          <Route path="/filters" element={<FiltersPage />} />
          <Route path="/filters/new" element={<NewFilter />} />
          <Route path="/filters/:id" element={<FilterPage />} />
          <Route path="/templates" element={<TemplatesPage />} />
          <Route path="/templates/:id" element={<TemplatePage />} />
          <Route path="/habits" element={<HabitsPage />} />
          <Route path="/habits/:id" element={<HabitPage />} />
          <Route path="/studio/*" element={<Suspense fallback={<div className="page"><p className="empty" role="status">Loading…</p></div>}><Studio /></Suspense>} />
          <Route path="/focus" element={<FocusPage />} />
          <Route path="/review" element={<ReviewPage />} />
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

      {!loc.pathname.startsWith('/notes/') && loc.pathname !== '/calendar' && !loc.pathname.startsWith('/studio') && (
        <button className="fab" onClick={() => setCapture({ mode: 'task' })} aria-label="Capture a task or note"><I.plus width={26} height={26} /></button>
      )}
      <nav className="bottom-nav" aria-label="Main">
        <NavLink to="/" end><I.today />Today</NavLink>
        <NavLink to="/upcoming"><I.upcoming />Upcoming</NavLink>
        <NavLink to="/calendar"><I.calendar />Calendar</NavLink>
        <NavLink to="/notes"><I.notes />Notes</NavLink>
        <NavLink to="/browse"><I.browse />Browse</NavLink>
      </nav>

      {capture && <Capture onClose={() => setCapture(null)} projects={data.projects} initial={capture} />}
      <Toasts />
    </div>
  );
}

// a fresh editor per note, so following a link never mixes two drafts
function NoteRoute({ projects }: { projects: Project[] }) {
  const { id } = useParams();
  return <NoteEditor key={id} projects={projects} />;
}

function FilterNav() {
  const { live, run } = useFilterData();
  return (
    <>
      <div className="nav-section">Filters</div>
      {live.map((f) => <NavLink key={f.id} className="nav-item" to={`/filters/${f.id}`}><I.filter /> {f.name} <span className="count">{run(f.query).length || ''}</span></NavLink>)}
      <NavLink className="nav-item muted" to="/filters" end>{live.length ? 'All filters' : 'Create a filter'}</NavLink>
    </>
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

// Reminders while Margin is open, for devices without background push (or
// offline). Fired keys are remembered so a reload never repeats an alert.
function useReminders() {
  const { tasks, projects, habits, habitDays } = useData();
  useEffect(() => {
    const check = () => {
      runDueRules();
      if (pushActive() && navigator.onLine) return; // the server sends these
      const fired = new Set<string>(JSON.parse(localStorage.getItem('margin.fired') || '[]'));
      const archived = awayIds(projects);
      const now = Date.now();
      for (const t of tasks) {
        if (t.projectId && archived.has(t.projectId)) continue;
        for (const { key } of dueReminders(t, now, settings.tz)) {
          if (fired.has(key)) continue;
          fired.add(key);
          notify(t.title, reminderBody(t, now, settings.tz), key, `/?task=${encodeURIComponent(t.id)}`);
        }
      }
      const done = doneDates(habitDays);
      for (const h of habits) {
        const due = dueHabitReminder(h, done.get(h.id), now, settings.tz);
        if (!due || fired.has(due.key)) continue;
        fired.add(due.key);
        notify(h.name, 'Habit for today', due.key, '/habits');
      }
      localStorage.setItem('margin.fired', JSON.stringify([...fired].slice(-500)));
    };
    check();
    const i = setInterval(check, 30000);
    return () => clearInterval(i);
  }, [tasks, projects, habits, habitDays]);
}

async function notify(title: string, body: string, tag: string, url: string) {
  try {
    // Android only allows notifications through the service worker
    const reg = 'Notification' in window && Notification.permission === 'granted' ? await navigator.serviceWorker?.getRegistration() : undefined;
    if (reg) return await reg.showNotification(title, { body, tag, icon: '/icon-192.png', data: { url } });
  } catch { /* fall through to the in-app message */ }
  toast(`⏰ ${title} · ${body}`);
}

/** messages from the service worker after a notification is tapped */
function usePushMessages() {
  const nav = useNavigate();
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.data?.margin === 'open') nav(e.data.url);
      if (e.data?.margin) syncNow();
    };
    navigator.serviceWorker?.addEventListener('message', on);
    return () => navigator.serviceWorker?.removeEventListener('message', on);
  }, [nav]);
}
