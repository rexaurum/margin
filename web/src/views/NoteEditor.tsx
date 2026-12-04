import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  blocksToMarkdown, diffNote, formatDay, markdownToBlocks, newOp, parseQuickAdd, uid,
  type Block, type BlockType, type Note, type Parsed, type Project, type Task,
} from '@margin/shared';
import { actions, dispatch, getNote, mem, settings, toast, useVersion } from '../data/store';
import { account, api, useSync } from '../data/sync';
import { I } from '../ui/icons';
import { Chips } from '../ui/Chips';
import { todayLocal, useSelection } from '../ui/tasks';

type Draft = Pick<Note, 'title' | 'blocks'>;

export function NoteEditor({ projects }: { projects: Project[] }) {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  useVersion();
  const note = getNote(id);
  const nav = useNavigate();
  const sel = useSelection();
  const sync = useSync();

  const [draft, setDraftState] = useState<Draft | null>(note ? { title: note.title, blocks: note.blocks } : null);
  const draftRef = useRef(draft);
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const [saving, setSaving] = useState(false);
  const refs = useRef(new Map<string, HTMLTextAreaElement>());
  const pendingFocus = useRef<{ id: string; pos: number } | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [reviewing, setReviewing] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  const setDraft = (d: Draft) => {
    draftRef.current = d;
    setDraftState(d);
    dirty.current = true;
    setSaving(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(commit, 500);
  };
  const commit = useCallback(() => {
    clearTimeout(timer.current);
    const cur = getNote(id);
    const d = draftRef.current;
    if (cur && d && dirty.current) {
      const patch = diffNote(cur, d);
      dirty.current = false;
      if (patch) dispatch(newOp('patchNote', { noteId: id, ...patch }));
    }
    setSaving(false);
  }, [id]);

  // adopt remote/store changes whenever we have nothing unsaved
  useEffect(() => {
    if (note && !dirty.current) {
      const d = { title: note.title, blocks: note.blocks };
      draftRef.current = d;
      setDraftState(d);
    }
  }, [note]);
  // save on leave / tab hide
  useEffect(() => {
    const flush = () => commit();
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', flush);
    return () => { flush(); window.removeEventListener('pagehide', flush); document.removeEventListener('visibilitychange', flush); };
  }, [commit]);

  // jump to a source line, or restore the reader's place
  useEffect(() => {
    const scroller = document.querySelector('.main');
    const target = params.get('block');
    const key = `margin.scroll.${id}`;
    if (target) {
      requestAnimationFrame(() => {
        const el = refs.current.get(target)?.closest('.blk') as HTMLElement | null;
        if (el) {
          el.scrollIntoView({ block: 'center' });
          el.classList.add('flash');
          refs.current.get(target)?.focus({ preventScroll: true });
        }
      });
    } else if (scroller) {
      const y = Number(sessionStorage.getItem(key) || 0);
      requestAnimationFrame(() => scroller.scrollTo(0, y));
    }
    const onScroll = () => sessionStorage.setItem(key, String(scroller?.scrollTop || 0));
    scroller?.addEventListener('scroll', onScroll, { passive: true });
    return () => scroller?.removeEventListener('scroll', onScroll);
  }, [id, params]);

  useLayoutEffect(() => {
    const f = pendingFocus.current;
    if (!f) return;
    const el = refs.current.get(f.id);
    if (el) {
      el.focus();
      el.setSelectionRange(f.pos, f.pos);
      pendingFocus.current = null;
    }
  });

  if (!note || !draft) return <div className="page"><p className="muted" style={{ paddingTop: 40 }}>This note isn’t on this device. <Link to="/notes">Back to notes</Link></p></div>;
  if (note.deletedAt) return <div className="page"><p style={{ paddingTop: 40 }}>This note is in Trash. <button className="btn" onClick={() => actions.restore('note', note.id)}>Restore</button></p></div>;

  const stored = new Map(note.blocks.map((b) => [b.id, b]));
  const blocks = draft.blocks;
  const update = (i: number, patch: Partial<Block>) => setDraft({ ...draft, blocks: blocks.map((b, j) => (j === i ? { ...b, ...patch } : b)) });

  const onChange = (i: number, text: string) => {
    const b = blocks[i];
    if (b.type === 'p') {
      const shortcuts: [RegExp, BlockType][] = [[/^### /, 'h3'], [/^## /, 'h2'], [/^# /, 'h1'], [/^(- )?\[ ?\] /, 'check'], [/^[-*] /, 'bullet'], [/^> /, 'quote'], [/^```$/, 'code']];
      for (const [rx, type] of shortcuts) if (rx.test(text)) return update(i, { type, text: text.replace(rx, '') });
    }
    update(i, { text });
  };

  const onKey = (i: number, e: KeyboardEvent<HTMLTextAreaElement>) => {
    const b = blocks[i];
    const el = e.currentTarget;
    const pos = el.selectionStart;
    const collapsed = el.selectionStart === el.selectionEnd;
    if (e.key === 'Enter' && !e.shiftKey && !(e.nativeEvent as any).isComposing) {
      if (b.type === 'code' && !(e.metaKey || e.ctrlKey)) return; // newline inside code
      e.preventDefault();
      if ((b.type === 'check' || b.type === 'bullet') && !b.text) return update(i, { type: 'p' });
      const nb: Block = { id: uid('b_'), type: b.type === 'check' || b.type === 'bullet' ? b.type : 'p', text: b.text.slice(el.selectionEnd) };
      const next = blocks.slice();
      next.splice(i, 1, { ...b, text: b.text.slice(0, pos) }, nb);
      pendingFocus.current = { id: nb.id, pos: 0 };
      setDraft({ ...draft, blocks: next });
      return;
    }
    if (e.key === 'Backspace' && pos === 0 && collapsed) {
      if (b.type !== 'p') { e.preventDefault(); return update(i, { type: 'p' }); }
      if (i > 0) {
        e.preventDefault();
        const prev = blocks[i - 1];
        const next = blocks.slice();
        next.splice(i - 1, 2, { ...prev, text: prev.text + b.text });
        pendingFocus.current = { id: prev.id, pos: prev.text.length };
        setDraft({ ...draft, blocks: next });
      }
      return;
    }
    if (e.key === 'ArrowUp' && pos === 0 && i > 0) { e.preventDefault(); const p = blocks[i - 1]; pendingFocus.current = { id: p.id, pos: p.text.length }; setDraftState({ ...draft }); }
    if (e.key === 'ArrowDown' && pos === b.text.length && i < blocks.length - 1) { e.preventDefault(); pendingFocus.current = { id: blocks[i + 1].id, pos: 0 }; setDraftState({ ...draft }); }
  };

  const onPaste = (i: number, e: ClipboardEvent<HTMLTextAreaElement>) => {
    const text = e.clipboardData.getData('text/plain');
    if (!text.includes('\n') || blocks[i].type === 'code') return;
    e.preventDefault();
    const el = e.currentTarget;
    const b = blocks[i];
    const before = b.text.slice(0, el.selectionStart), after = b.text.slice(el.selectionEnd);
    const parsed = markdownToBlocks(text).blocks;
    parsed[0] = { ...parsed[0], text: before + parsed[0].text, type: before ? b.type : parsed[0].type };
    const last = parsed[parsed.length - 1];
    pendingFocus.current = { id: last.id, pos: last.text.length };
    parsed[parsed.length - 1] = { ...last, text: last.text + after };
    const next = blocks.slice();
    next.splice(i, 1, { ...parsed[0], id: b.id }, ...parsed.slice(1));
    setDraft({ ...draft, blocks: next });
  };

  const toggleSelect = (bid: string) => {
    const s = new Set(selected);
    s.has(bid) ? s.delete(bid) : s.add(bid);
    setSelected(s);
  };
  const tasksById = mem.tasks;
  const today = todayLocal();
  const saveLabel = saving ? 'Saving…' : !account.token ? 'Saved on this device' : sync.state === 'synced' ? 'Saved · synced' : sync.state === 'offline' ? 'Saved offline · will sync' : 'Saved';

  return (
    <div className="page">
      <div className="page-head" style={{ paddingBottom: 0 }}>
        <Link className="icon-btn" to="/notes" aria-label="All notes"><I.back /></Link>
        <span className="save-state" aria-live="polite">{saveLabel}</span>
        <span className="spacer" />
        <button className="icon-btn" aria-pressed={!!note.pinned} title={note.pinned ? 'Unpin' : 'Pin'} aria-label={note.pinned ? 'Unpin note' : 'Pin note'} onClick={() => dispatch(newOp('patchNote', { noteId: id, pinned: !note.pinned }))} style={note.pinned ? { color: 'var(--accent)' } : undefined}><I.pin width={18} height={18} /></button>
        <NoteMenu note={note} onHistory={() => setShowHistory(true)} onDelete={() => { commit(); actions.remove('note', note.id, note.title || 'Untitled note'); nav('/notes'); }} />
      </div>
      <div className="editor">
        <textarea className="editor-title" rows={1} placeholder="Untitled" aria-label="Note title" value={draft.title}
          ref={autoSize}
          onChange={(e) => setDraft({ ...draft, title: e.target.value })}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); pendingFocus.current = { id: blocks[0].id, pos: 0 }; setDraftState({ ...draft }); } }} />
        <div className="editor-meta">
          <span>Edited {formatDay(note.updatedAt.slice(0, 10), today)}</span>
          <select aria-label="Notebook" value={note.projectId ?? ''} onChange={(e) => dispatch(newOp('put', { kind: 'note', id, fields: { projectId: e.target.value || null } }))} style={{ border: 0, background: 'none', color: 'inherit' }}>
            <option value="">No notebook</option>
            {projects.filter((p) => !p.deletedAt).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <TagsInput note={note} />
        </div>
        <div role="list" aria-label="Note content">
          {blocks.map((b, i) => {
            const s = stored.get(b.id);
            const taskId = s?.taskId ?? b.taskId;
            const checked = s ? !!s.checked : !!b.checked;
            const task = taskId ? tasksById.get(taskId) : undefined;
            const linkable = !!b.text.trim() && !(task && !task.deletedAt);
            const isSel = selected.has(b.id);
            return (
              <div key={b.id} role="listitem">
                <div className={`blk t-${b.type}${checked ? ' checked' : ''}${selecting ? ' selecting' : ''}${isSel ? ' selected' : ''}`}
                  onClick={selecting && linkable ? () => toggleSelect(b.id) : undefined}>
                  <div className="gutter">
                    {selecting ? (
                      linkable ? <span className="sel-dot" aria-hidden>{isSel && <I.check />}</span> : task ? <I.link /> : null
                    ) : b.type === 'check' ? (
                      <button className={`box${checked ? ' on' : ''}${task ? ' linked' : ''}`} aria-label={`${checked ? 'Untick' : 'Tick'} “${b.text}”${task ? ' (linked task)' : ''}`}
                        onClick={() => { commit(); dispatch(newOp('checkBlock', { noteId: id, blockId: b.id, checked: !checked })); }}>
                        {checked && <I.check />}
                      </button>
                    ) : b.type === 'bullet' ? <span className="bullet" /> : null}
                  </div>
                  <textarea
                    ref={(el) => { if (el) { refs.current.set(b.id, el); autoSize(el); } else refs.current.delete(b.id); }}
                    rows={1} value={b.text} readOnly={selecting}
                    aria-label={selecting ? `${isSel ? 'Selected' : 'Not selected'}: ${b.text}` : `${b.type === 'p' ? 'Paragraph' : b.type} ${i + 1}`}
                    aria-selected={selecting ? isSel : undefined}
                    placeholder={i === 0 && blocks.length === 1 ? 'Start writing…' : undefined}
                    onChange={(e) => onChange(i, e.target.value)} onKeyDown={(e) => onKey(i, e)} onPaste={(e) => onPaste(i, e)} onBlur={commit}
                  />
                  {task && !task.deletedAt && !selecting && (
                    <button className="link-chip" onClick={() => { commit(); sel.open(task.id); }} aria-label={`Open linked task “${task.title}”`}>
                      <I.link />{task.completedAt ? 'Done' : taskHint(task, today)}
                    </button>
                  )}
                </div>
                {b.conflictOf && (
                  <div className="conflict" role="note">
                    Edited on another device at the same time.
                    <button className="btn" onClick={() => setDraft({ ...draft, blocks: blocks.filter((x) => x.id !== b.conflictOf).map((x) => (x.id === b.id ? { ...x, id: b.conflictOf!, conflictOf: null } : x)) })}>Use this version</button>
                    <button className="btn" onClick={() => setDraft({ ...draft, blocks: blocks.filter((x) => x.id !== b.id) })}>Discard</button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <button className="btn ghost" style={{ marginLeft: 26, marginTop: 8 }} onClick={() => { const nb: Block = { id: uid('b_'), type: 'p', text: '' }; pendingFocus.current = { id: nb.id, pos: 0 }; setDraft({ ...draft, blocks: [...blocks, nb] }); }}>+ Line</button>
      </div>

      <div className="select-bar" role="toolbar" aria-label="Turn lines into tasks">
        {selecting ? (
          <>
            <span aria-live="polite">{selected.size} selected</span>
            <button className="btn" onClick={() => { setSelecting(false); setSelected(new Set()); }}>Cancel</button>
            <button className="btn primary" disabled={!selected.size} onClick={() => { commit(); setReviewing(true); }}>Review tasks</button>
          </>
        ) : (
          <button className="btn" style={{ background: 'transparent', color: 'inherit' }} onClick={() => { commit(); setSelecting(true); }}><I.select /> Make tasks from lines</button>
        )}
      </div>

      {reviewing && (
        <ConvertSheet note={getNote(id)!} blockIds={blocks.filter((b) => selected.has(b.id)).map((b) => b.id)} projects={projects}
          onClose={(done) => { setReviewing(false); if (done) { setSelecting(false); setSelected(new Set()); } }} />
      )}
      {showHistory && <History note={note} onClose={() => setShowHistory(false)} onRestore={(n) => { setDraft({ title: n.title, blocks: n.blocks }); setShowHistory(false); toast('Restored an earlier version'); }} />}
    </div>
  );
}

function autoSize(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = el.scrollHeight + 'px';
}

function taskHint(t: Task, today: string) {
  if (t.date) return formatDay(t.date, today);
  if (t.deadline) return `Due ${formatDay(t.deadline, today)}`;
  return 'Task';
}

function TagsInput({ note }: { note: Note }) {
  const [v, setV] = useState(note.tags.map((t) => '#' + t).join(' '));
  useEffect(() => setV(note.tags.map((t) => '#' + t).join(' ')), [note.tags]);
  return <input aria-label="Tags" placeholder="#tags" value={v} onChange={(e) => setV(e.target.value)}
    onBlur={() => dispatch(newOp('patchNote', { noteId: note.id, tags: v.split(/[\s,]+/).map((x) => x.replace(/^#/, '')).filter(Boolean) }))} />;
}

function NoteMenu({ note, onHistory, onDelete }: { note: Note; onHistory: () => void; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  const exportMd = () => {
    const blob = new Blob([blocksToMarkdown(note)], { type: 'text/markdown' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(note.title || 'note').replace(/[^\p{L}\p{N} _-]/gu, '')}.md`;
    a.click();
  };
  return (
    <div style={{ position: 'relative' }}>
      <button className="icon-btn" aria-haspopup="menu" aria-expanded={open} aria-label="Note actions" onClick={() => setOpen(!open)}><I.more /></button>
      {open && (
        <div role="menu" className="card" style={{ position: 'absolute', right: 0, top: 40, zIndex: 10, minWidth: 210, padding: 6 }} onClick={() => setOpen(false)}>
          <button role="menuitem" className="nav-item" onClick={exportMd}>Export as Markdown</button>
          <button role="menuitem" className="nav-item" onClick={onHistory} disabled={!account.token}>Version history{!account.token ? ' (needs sync)' : ''}</button>
          <button role="menuitem" className="nav-item" style={{ color: 'var(--danger)' }} onClick={onDelete}>Move to Trash</button>
        </div>
      )}
    </div>
  );
}

function History({ note, onClose, onRestore }: { note: Note; onClose: () => void; onRestore: (n: Note) => void }) {
  const [revs, setRevs] = useState<{ rev: number; createdAt: string; note: Note }[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { api(`/api/notes/${note.id}/revisions`).then((r) => setRevs(r.revisions)).catch((e) => setErr(e.message)); }, [note.id]);
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-label="Version history">
        <h2>Version history</h2>
        {err && <div className="notice">Couldn’t load history: {err}</div>}
        {!revs && !err && <p className="muted">Loading…</p>}
        {revs?.map((r) => (
          <details key={r.rev}>
            <summary>{new Date(r.createdAt).toLocaleString()} · {r.note.blocks.length} lines</summary>
            <pre className="code" style={{ whiteSpace: 'pre-wrap', maxHeight: 240, overflow: 'auto' }}>{blocksToMarkdown(r.note)}</pre>
            <button className="btn" onClick={() => onRestore(r.note)}>Restore this version</button>
          </details>
        ))}
        <div className="sheet-foot"><span className="spacer" /><button className="btn" onClick={onClose}>Close</button></div>
      </div>
    </div>
  );
}

// ---- review proposed tasks before creating them ----------------------------
interface Proposal { blockId: string; source: string; title: string; parsed: Parsed; literal: [number, number][]; accept: boolean }

export function ConvertSheet({ note, blockIds, projects, onClose }: { note: Note; blockIds: string[]; projects: Project[]; onClose: (done: boolean) => void }) {
  const ctx = { today: todayLocal(), locale: settings.locale, projects: projects.filter((p) => !p.deletedAt) };
  const [items, setItems] = useState<Proposal[]>(() =>
    note.blocks.filter((b) => blockIds.includes(b.id) && b.text.trim()).map((b) => {
      const parsed = parseQuickAdd(b.text, ctx);
      return { blockId: b.id, source: b.text, title: parsed.title || b.text, parsed, literal: [], accept: true };
    }));
  const set = (i: number, p: Partial<Proposal>) => setItems(items.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const accepted = items.filter((x) => x.accept);
  const create = () => {
    const out = accepted.map((x) => {
      const p = x.parsed;
      let projectId = p.projectId ?? note.projectId ?? null;
      if (p.projectName) projectId = actions.createProject(p.projectName);
      return {
        blockId: x.blockId,
        fields: {
          title: x.title.trim() || x.source, date: p.date ?? null, time: p.time ?? null, durationMin: p.durationMin ?? null, deadline: p.deadline ?? null,
          recurrence: p.recurrence ?? null, priority: p.priority, labels: p.labels, projectId, tz: settings.tz,
        } as Partial<Task>,
      };
    });
    if (out.length) dispatch(newOp('convert', { noteId: note.id, items: out }));
    toast(`${out.length} task${out.length === 1 ? '' : 's'} created and linked`);
    onClose(true);
  };
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose(false)}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Review proposed tasks">
        <h2>Review {items.length} proposed task{items.length === 1 ? '' : 's'}</h2>
        <p className="muted small" style={{ marginTop: -6 }}>Each task links back to its line. Ticking either one ticks both. Nothing is assigned or dated unless the line says so.</p>
        {items.map((x, i) => (
          <div key={x.blockId} className={`proposal${x.accept ? '' : ' off'}`}>
            <input type="checkbox" checked={x.accept} onChange={() => set(i, { accept: !x.accept })} aria-label={`Create task from “${x.source}”`} style={{ marginTop: 12, width: 20, height: 20 }} />
            <div style={{ flex: 1 }}>
              <input type="text" value={x.title} aria-label="Task title" onChange={(e) => set(i, { title: e.target.value })} disabled={!x.accept} />
              <div className="src">“{x.source}”</div>
              <Chips parsed={x.parsed} onLiteral={(span) => {
                const literal = [...x.literal, span];
                const parsed = parseQuickAdd(x.source, { ...ctx, literal });
                set(i, { literal, parsed, title: parsed.title });
              }} showInbox />
            </div>
          </div>
        ))}
        <div className="sheet-foot">
          <span className="spacer" />
          <button className="btn ghost" onClick={() => onClose(false)}>Back</button>
          <button className="btn primary" onClick={create} disabled={!accepted.length}>Create {accepted.length} task{accepted.length === 1 ? '' : 's'}</button>
        </div>
      </div>
    </div>
  );
}
