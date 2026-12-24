import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { markdownToBlocks, parseQuickAdd, splitUtterance, type Parsed, type Project } from '@margin/shared';
import { actions, settings } from '../data/store';
import { Chips } from './Chips';
import { I } from './icons';
import { todayLocal } from './tasks';

type Mode = 'task' | 'note';
const DRAFT_KEY = 'margin.captureDraft';

function createFromParsed(p: Parsed) {
  let projectId = p.projectId ?? null;
  if (p.projectName) projectId = actions.createProject(p.projectName);
  return actions.createTask({
    title: p.title, projectId, date: p.date ?? null, time: p.time ?? null, durationMin: p.durationMin ?? null,
    deadline: p.deadline ?? null, recurrence: p.recurrence ?? null, labels: p.labels, priority: p.priority,
  });
}

export function Capture({ onClose, projects, initial }: { onClose: () => void; projects: Project[]; initial?: { mode?: Mode; text?: string } }) {
  const saved = (() => { try { return JSON.parse(sessionStorage.getItem(DRAFT_KEY) || 'null'); } catch { return null; } })();
  const [mode, setMode] = useState<Mode>(initial?.mode ?? saved?.mode ?? 'task');
  const [text, setText] = useState<string>(initial?.text ?? saved?.text ?? '');
  const [title, setTitle] = useState<string>(saved?.title ?? '');
  const [literal, setLiteral] = useState<[number, number][]>([]);
  const [rejected, setRejected] = useState<Set<number>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  const nav = useNavigate();
  const ctx = { today: todayLocal(), locale: settings.locale, projects: projects.filter((p) => !p.deletedAt && !p.archived) };

  useEffect(() => { ref.current?.focus(); }, [mode]);
  useEffect(() => { sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ mode, text, title })); }, [mode, text, title]);

  const lines = mode === 'task' ? splitUtterance(text) : [];
  const multi = mode === 'task' && (text.includes('\n') || lines.length > 1);
  const single = mode === 'task' && !multi && text.trim() ? parseQuickAdd(text, { ...ctx, literal }) : null;
  const proposals = multi ? lines.map((l) => ({ line: l, p: parseQuickAdd(l, ctx) })) : [];

  const finish = () => {
    sessionStorage.removeItem(DRAFT_KEY);
    onClose();
  };
  const save = () => {
    if (mode === 'note') {
      if (!title.trim() && !text.trim()) return;
      const { blocks } = markdownToBlocks(text);
      const id = actions.createNote({ title: title.trim(), blocks });
      finish();
      nav(`/notes/${id}`);
      return;
    }
    if (single?.title) createFromParsed(single);
    else if (multi) proposals.forEach((x, i) => !rejected.has(i) && x.p.title && createFromParsed(x.p));
    else return;
    finish();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') onClose();
    // Enter saves a task; Shift+Enter adds another line for multi-capture
    if (mode === 'task' && e.key === 'Enter' && !e.shiftKey && !(e.nativeEvent as any).isComposing) {
      e.preventDefault();
      save();
    }
    if (mode === 'note' && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save();
  };

  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Capture" onKeyDown={onKey}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div className="seg" role="group" aria-label="Capture as">
            <button aria-pressed={mode === 'task'} onClick={() => setMode('task')}>Task</button>
            <button aria-pressed={mode === 'note'} onClick={() => setMode('note')}>Note</button>
          </div>
          <span className="workspace-tag" title="Where this will be saved">Saving to <strong>Personal</strong></span>
        </div>

        {mode === 'note' && <input className="capture-title serif" placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Note title" />}
        <textarea
          ref={ref}
          className="capture-input"
          rows={mode === 'note' ? 6 : Math.min(6, Math.max(1, text.split('\n').length))}
          placeholder={mode === 'task' ? 'e.g. Send invoice every Friday at 9am #Clients p1' : 'Write freely. Enter starts a new line.'}
          aria-label={mode === 'task' ? 'Task' : 'Note body'}
          value={text}
          onChange={(e) => { setText(e.target.value); setLiteral([]); }}
          enterKeyHint={mode === 'task' ? 'done' : 'enter'}
        />
        {single && single.tokens.length > 0 && <Chips parsed={single} onLiteral={(s) => setLiteral([...literal, s])} showInbox />}
        {multi && (
          <div aria-label="Proposed tasks">
            <div className="muted small" style={{ margin: '6px 0' }}>{proposals.length} tasks. Untick any you don’t want.</div>
            {proposals.map((x, i) => (
              <label key={i} className={`proposal${rejected.has(i) ? ' off' : ''}`}>
                <input type="checkbox" checked={!rejected.has(i)} onChange={() => { const r = new Set(rejected); r.has(i) ? r.delete(i) : r.add(i); setRejected(r); }} />
                <div style={{ flex: 1 }}>
                  <div>{x.p.title}</div>
                  <div className="chips" style={{ marginTop: 4 }}>{x.p.tokens.map((t) => <span key={t.start} className={`chip neutral${t.kind === 'deadline' ? ' deadline' : ''}`}>{t.display}</span>)}</div>
                </div>
              </label>
            ))}
          </div>
        )}
        {notice && <div className="notice" role="status">{notice}</div>}

        <div className="sheet-foot">
          <Dictate onText={(t) => setText((cur) => (cur ? cur.replace(/\s*$/, ' ') : '') + t)} onNotice={setNotice} />
          <FilePick onText={(t, name) => { setText((cur) => (cur ? cur + '\n' : '') + t); if (mode === 'note' && !title) setTitle(name.replace(/\.[^.]+$/, '')); }} onNotice={setNotice} />
          <span className="spacer" />
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={save} disabled={mode === 'task' ? !(single?.title || (multi && proposals.length > rejected.size)) : !(title.trim() || text.trim())}>
            {multi ? `Add ${proposals.length - rejected.size}` : mode === 'task' ? 'Add task' : 'Save note'}
          </button>
        </div>
      </div>
    </div>
  );
}

// Speech uses the browser's built-in recogniser. We are explicit about where
// audio goes: Chrome/Edge send it to their vendor's service unless on-device
// recognition is available; Safari uses Apple's on-device/Siri service.
function Dictate({ onText, onNotice }: { onText: (t: string) => void; onNotice: (n: string | null) => void }) {
  const [state, setState] = useState<'idle' | 'listening' | 'paused'>('idle');
  const rec = useRef<any>(null);
  const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  const start = () => {
    if (!SR) {
      onNotice('This browser has no built-in speech recognition. Use your keyboard’s microphone key instead — your draft is kept.');
      return;
    }
    if (!localStorage.getItem('margin.speechOk')) {
      const ok = confirm('Dictation uses your browser’s speech service. In Chrome and Edge, audio may be sent to Google or Microsoft for recognition; Safari uses Apple’s service. Margin never stores the audio. Continue?');
      if (!ok) return;
      localStorage.setItem('margin.speechOk', '1');
    }
    const r = new SR();
    r.lang = settings.locale;
    r.interimResults = false;
    r.continuous = true;
    r.onresult = (e: any) => {
      for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) onText(e.results[i][0].transcript.trim());
    };
    r.onerror = (e: any) => {
      setState('idle');
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') onNotice('Microphone access was denied. You can keep typing — nothing was lost. Allow the microphone in your browser’s site settings to dictate.');
      else if (e.error === 'network') onNotice('The speech service could not be reached. Your text draft is safe; try again when online.');
      else if (e.error !== 'aborted' && e.error !== 'no-speech') onNotice(`Dictation stopped (${e.error}). Your draft is safe.`);
    };
    r.onend = () => setState((s) => (s === 'listening' ? 'idle' : s));
    rec.current = r;
    onNotice(null);
    r.start();
    setState('listening');
  };
  if (state === 'idle') return <button className="icon-btn" onClick={start} aria-label="Dictate" title="Dictate"><I.mic /></button>;
  return (
    <span className="row" role="group" aria-label="Dictation controls">
      <span className="small" style={{ color: 'var(--p1)' }} aria-live="polite">{state === 'listening' ? '● Listening' : 'Paused'}</span>
      {state === 'listening'
        ? <button className="btn" onClick={() => { rec.current?.stop(); setState('paused'); }}>Pause</button>
        : <button className="btn" onClick={() => { rec.current?.start(); setState('listening'); }}>Resume</button>}
      <button className="btn" onClick={() => { rec.current?.abort(); setState('idle'); }}>Done</button>
    </span>
  );
}

const TEXT_TYPES = /\.(txt|md|markdown|csv|tsv|eml|json|ics|html?)$/i;
function FilePick({ onText, onNotice }: { onText: (t: string, name: string) => void; onNotice: (n: string | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <button className="icon-btn" onClick={() => ref.current?.click()} aria-label="Capture from a text file" title="From a text file"><I.file /></button>
      <input ref={ref} type="file" hidden accept=".txt,.md,.markdown,.csv,.tsv,.eml,.json,.ics,.html,text/*" onChange={async (e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (!f) return;
        if (!TEXT_TYPES.test(f.name) && !f.type.startsWith('text/')) {
          onNotice(`“${f.name}” isn’t a text file. Photo and PDF text extraction isn’t available in this version yet — nothing was uploaded.`);
          return;
        }
        if (f.size > 2_000_000) { onNotice('That file is over 2 MB; paste the part you need instead.'); return; }
        let t = await f.text();
        if (/\.eml$/i.test(f.name)) t = t.split(/\r?\n\r?\n/).slice(1).join('\n\n'); // body only
        if (/\.html?$/i.test(f.name)) t = new DOMParser().parseFromString(t, 'text/html').body.innerText;
        onNotice(`Read “${f.name}” on this device. Review before saving.`);
        onText(t.trim(), f.name);
      }} />
    </>
  );
}
