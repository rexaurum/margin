import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  backlinksTo, blocksToMarkdown, diffNote, EMPTY_TABLE, formatDay, hasInline, instantToLocal, isList, linkTitle, listNumbers, markdownToBlocks, newOp, parseQuickAdd, plainText, renamedLinks, resolveNote,
  safeHref, suggestNotes, toggleMark, uid,
  type Block, type BlockType, type Note, type Parsed, type Project, type Task,
} from '@margin/shared';
import { act, actions, dispatch, getNote, mem, settings, toast, useVersion } from '../data/store';
import { account, api, useSync } from '../data/sync';
import { I } from '../ui/icons';
import { Chips } from '../ui/Chips';
import { FormatBar, type FormatAction } from '../ui/FormatBar';
import { caretFromPoint, Inline } from '../ui/Inline';
import { ProjectOptions } from '../ui/projects';
import { NoteTable } from '../ui/NoteTable';
import { todayLocal, useSelection } from '../ui/tasks';

type Draft = Pick<Note, 'title' | 'blocks'>;
const isText = (b?: Block) => !!b && b.type !== 'divider' && b.type !== 'table';
const level = (b: Block) => ({ h1: 1, h2: 2, h3: 3 } as Record<string, number>)[b.type] ?? 9;
const line = (f: Partial<Block> = {}): Block => ({ id: uid('b_'), type: 'p', text: '', ...f });

/** changes links elsewhere after this note gets a new name */
function followRename(from: string, id: string) {
  const to = getNote(id)?.title ?? '';
  const changed = renamedLinks(from, to, mem.notes.values());
  for (const c of changed) dispatch(newOp('patchNote', { noteId: c.note.id, upsert: c.blocks }));
  const n = changed.reduce((a, c) => a + c.blocks.length, 0);
  if (n) toast(`Updated ${n} link${n === 1 ? '' : 's'} to “${linkTitle(to)}”`);
}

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
  /** the version the draft was typed on top of; saving sends only what changed since then */
  const base = useRef(draft);
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const [saving, setSaving] = useState(false);
  const refs = useRef(new Map<string, HTMLTextAreaElement>());
  const pendingFocus = useRef<{ id: string; pos: number; end?: number } | null>(null);
  const [active, setActive] = useState<string | null>(null); // the line being edited shows its Markdown
  const [caret, setCaret] = useState(0);
  const [pick, setPick] = useState(0);
  const [noPicker, setNoPicker] = useState(false);
  const named = useRef<string | null>(null);
  const [folded, setFolded] = useState<Set<string>>(() => new Set(JSON.parse(localStorage.getItem(`margin.fold.${id}`) || '[]')));
  const fold = (f: Set<string>) => { setFolded(f); if (f.size) localStorage.setItem(`margin.fold.${id}`, JSON.stringify([...f])); else localStorage.removeItem(`margin.fold.${id}`); };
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
      const patch = diffNote(base.current ?? cur, d);
      base.current = d;
      dirty.current = false;
      if (patch) dispatch(newOp('patchNote', { noteId: id, ...patch }));
    }
    setSaving(false);
  }, [id]);

  // adopt remote/store changes whenever we have nothing unsaved
  useEffect(() => {
    if (note && !dirty.current) {
      const d = { title: note.title, blocks: note.blocks };
      base.current = d;
      draftRef.current = d;
      setDraftState(d);
    }
  }, [note]);
  // save on leave / tab hide
  useEffect(() => {
    const flush = () => commit();
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', flush);
    return () => { flush(); if (named.current !== null) { followRename(named.current, id); named.current = null; } window.removeEventListener('pagehide', flush); document.removeEventListener('visibilitychange', flush); };
  }, [commit]);

  // jump to a source line, or restore the reader's place
  useEffect(() => {
    const scroller = document.querySelector('.main');
    const target = params.get('block');
    if (target && folded.size) fold(new Set()); // the line may be inside a folded heading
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
      el.setSelectionRange(f.pos, f.end ?? f.pos);
      pendingFocus.current = null;
    }
  });

  if (!note || !draft) return <div className="page"><p className="muted" style={{ paddingTop: 40 }}>This note isn’t on this device. <Link to="/notes">Back to notes</Link></p></div>;
  if (note.deletedAt) return <div className="page"><p style={{ paddingTop: 40 }}>This note is in Trash. <button className="btn" onClick={() => actions.restore('note', note.id)}>Restore</button></p></div>;

  const stored = new Map(note.blocks.map((b) => [b.id, b]));
  const blocks = draft.blocks;
  const update = (i: number, patch: Partial<Block>) => setDraft({ ...draft, blocks: blocks.map((b, j) => (j === i ? { ...b, ...patch } : b)) });

  /** hidden under a folded heading */
  const hidden = new Set<string>();
  let under = 0;
  for (const b of blocks) {
    if (under && level(b) <= under) under = 0;
    if (under) hidden.add(b.id);
    else if (folded.has(b.id) && level(b) < 9) under = level(b);
  }
  const nums = listNumbers(blocks);
  const focusAt = (bid: string, pos: number, end?: number) => { pendingFocus.current = { id: bid, pos, end }; setDraftState({ ...draftRef.current! }); };
  /** next line that can hold the caret */
  const near = (i: number, step: 1 | -1) => { for (let j = i + step; blocks[j]; j += step) if (isText(blocks[j]) && !hidden.has(blocks[j].id)) return blocks[j]; };
  /** put a table or divider after a line, with a line below to keep writing */
  const insert = (i: number, b: Block, replace = !blocks[i].text) => {
    const next = blocks.slice();
    const after = isText(next[i + 1]) && !replace ? next[i + 1] : line();
    next.splice(replace ? i : i + 1, replace ? 1 : 0, b, ...(next.includes(after) ? [] : [after]));
    if (b.type === 'table') requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-block="${b.id}"] input`)?.focus());
    else pendingFocus.current = { id: after.id, pos: 0 };
    setDraft({ ...draft, blocks: next });
  };
  const nest = (i: number, by: 1 | -1) => {
    const b = blocks[i];
    const prev = blocks[i - 1];
    const max = prev && isList(prev.type) ? Math.min(3, (prev.indent || 0) + 1) : 0;
    const indent = Math.max(0, Math.min(max, (b.indent || 0) + by));
    if (isList(b.type) && indent !== (b.indent || 0)) update(i, { indent });
  };

  const ai = blocks.findIndex((b) => b.id === active);
  const cur = ai >= 0 ? blocks[ai] : undefined;
  const format = (a: FormatAction) => {
    if (a === 'tasks') { commit(); setActive(null); setSelecting(true); return; }
    const el = cur && refs.current.get(cur.id);
    if (!cur || !el) return;
    const put = (text: string, pos: number, end?: number) => { pendingFocus.current = { id: cur.id, pos, end }; setCaret(pos); update(ai, { text }); };
    const from = el.selectionStart, to = el.selectionEnd, picked = cur.text.slice(from, to);
    if (a === 'in' || a === 'out') return nest(ai, a === 'in' ? 1 : -1);
    if (a === 'table' || a === 'divider') return insert(ai, line(a === 'table' ? { type: 'table', text: EMPTY_TABLE } : { type: 'divider' }));
    if (a === 'note') {
      setNoPicker(false); setPick(0);
      const t = picked && linkTitle(picked);
      return t ? put(`${cur.text.slice(0, from)}[[${t}]]${cur.text.slice(to)}`, from + t.length + 4) : put(`${cur.text.slice(0, from)}[[${cur.text.slice(to)}`, from + 2);
    }
    if (a === 'link') {
      const given = prompt('Web address', safeHref(picked) ? picked : 'https://')?.trim();
      if (!given || given === 'https://') return focusAt(cur.id, from, to);
      const url = safeHref(given) || (/^[^\s:]+\.[^\s]+$/.test(given) ? `https://${given}` : null);
      if (!url) { toast('That doesn’t look like a web address'); return focusAt(cur.id, from, to); }
      const label = picked && !safeHref(picked) ? picked : '';
      const md = label ? `[${label}](${encodeParens(url)})` : url;
      return put(cur.text.slice(0, from) + md + cur.text.slice(to), from + md.length);
    }
    const r = toggleMark(cur.text, from, to, a);
    put(r.text, r.start, r.end);
  };
  const setType = (type: BlockType) => {
    if (!cur) return;
    pendingFocus.current = { id: cur.id, pos: caret };
    update(ai, { type, indent: isList(type) ? cur.indent : 0 });
  };

  // --- [[ picker ---
  const typed = cur && cur.type !== 'code' && !noPicker && !selecting ? /\[\[([^[\]\n|]*)$/.exec(cur.text.slice(0, caret))?.[1] : undefined;
  const options: { title: string; create?: boolean }[] = typed === undefined ? [] : suggestNotes(typed, mem.notes.values(), id).map((n) => ({ title: linkTitle(n.title) }));
  if (typed?.trim() && !resolveNote(typed, mem.notes.values())) options.push({ title: linkTitle(typed), create: true });
  const choose = (o: { title: string; create?: boolean }) => {
    if (!cur) return;
    if (o.create) actions.createNote({ title: o.title });
    const from = caret - typed!.length;
    const rest = cur.text.slice(caret).replace(/^\]\]/, '');
    const text = `${cur.text.slice(0, from)}${o.title}]]${rest}`;
    const pos = from + o.title.length + 2;
    pendingFocus.current = { id: cur.id, pos };
    setCaret(pos);
    update(ai, { text });
  };
  const openNote = (title: string) => {
    commit();
    const n = resolveNote(title, mem.notes.values());
    nav(`/notes/${n ? n.id : actions.createNote({ title })}`);
  };

  const onChange = (i: number, text: string) => {
    const b = blocks[i];
    if (b.type === 'p') {
      const shortcuts: [RegExp, BlockType][] = [[/^### /, 'h3'], [/^## /, 'h2'], [/^# /, 'h1'], [/^(- )?\[ ?\] /, 'check'], [/^[-*] /, 'bullet'], [/^1[.)] /, 'number'], [/^> /, 'quote'], [/^```$/, 'code']];
      for (const [rx, type] of shortcuts) if (rx.test(text)) return update(i, { type, text: text.replace(rx, '') });
      if (text === '---') return insert(i, line({ type: 'divider' }), true);
    }
    setNoPicker(false);
    setPick(0);
    update(i, { text });
  };

  const onKey = (i: number, e: KeyboardEvent<HTMLTextAreaElement>) => {
    const b = blocks[i];
    const el = e.currentTarget;
    const pos = el.selectionStart;
    const collapsed = el.selectionStart === el.selectionEnd;
    if (options.length && b.id === active) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); return setPick((pick + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length); }
      if ((e.key === 'Enter' || e.key === 'Tab') && !e.nativeEvent.isComposing) { e.preventDefault(); return choose(options[Math.min(pick, options.length - 1)]); }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return setNoPicker(true); }
    }
    if ((e.metaKey || e.ctrlKey) && !e.altKey && b.type !== 'code') {
      const a = ({ b: 'b', i: 'i', e: 'code', k: 'link' } as Record<string, FormatAction>)[e.key.toLowerCase()] || (e.shiftKey && e.key.toLowerCase() === 'x' ? 's' : undefined);
      if (a) { e.preventDefault(); return format(a); }
    }
    if (e.key === 'Tab' && isList(b.type)) { e.preventDefault(); return nest(i, e.shiftKey ? -1 : 1); }
    if (e.key === 'Enter' && !e.shiftKey && !(e.nativeEvent as any).isComposing) {
      if (b.type === 'code' && !(e.metaKey || e.ctrlKey)) return; // newline inside code
      e.preventDefault();
      if (isList(b.type) && !b.text) return b.indent ? nest(i, -1) : update(i, { type: 'p' });
      if (folded.has(b.id)) { const f = new Set(folded); f.delete(b.id); fold(f); }
      const nb = line({ type: isList(b.type) ? b.type : 'p', text: b.text.slice(el.selectionEnd), ...(isList(b.type) && b.indent ? { indent: b.indent } : {}) });
      const next = blocks.slice();
      next.splice(i, 1, { ...b, text: b.text.slice(0, pos) }, nb);
      pendingFocus.current = { id: nb.id, pos: 0 };
      setDraft({ ...draft, blocks: next });
      return;
    }
    if (e.key === 'Backspace' && pos === 0 && collapsed) {
      if (b.indent) { e.preventDefault(); return nest(i, -1); }
      if (b.type !== 'p') { e.preventDefault(); return update(i, { type: 'p' }); }
      if (i > 0) {
        e.preventDefault();
        const prev = blocks[i - 1];
        const next = blocks.slice();
        if (prev.type === 'divider') { next.splice(i - 1, 1); pendingFocus.current = { id: b.id, pos: 0 }; return setDraft({ ...draft, blocks: next }); }
        if (prev.type === 'table' || hidden.has(prev.id)) return; // never run text into a table or a folded part
        next.splice(i - 1, 2, { ...prev, text: prev.text + b.text });
        pendingFocus.current = { id: prev.id, pos: prev.text.length };
        setDraft({ ...draft, blocks: next });
      }
      return;
    }
    if (e.key === 'ArrowUp' && pos === 0) { const p = near(i, -1); if (p) { e.preventDefault(); focusAt(p.id, p.text.length); } }
    if (e.key === 'ArrowDown' && pos === b.text.length) { const n = near(i, 1); if (n) { e.preventDefault(); focusAt(n.id, 0); } }
  };

  const onPaste = (i: number, e: ClipboardEvent<HTMLTextAreaElement>) => {
    const text = e.clipboardData.getData('text/plain');
    const el = e.currentTarget;
    const b = blocks[i];
    // a link pasted over words becomes a link on those words
    if (safeHref(text.trim()) && el.selectionStart !== el.selectionEnd && b.type !== 'code') {
      const md = `[${b.text.slice(el.selectionStart, el.selectionEnd)}](${encodeParens(text.trim())})`;
      e.preventDefault();
      pendingFocus.current = { id: b.id, pos: el.selectionStart + md.length };
      return update(i, { text: b.text.slice(0, el.selectionStart) + md + b.text.slice(el.selectionEnd) });
    }
    if (!text.includes('\n') || b.type === 'code') return;
    e.preventDefault();
    const before = b.text.slice(0, el.selectionStart), after = b.text.slice(el.selectionEnd);
    const parsed = markdownToBlocks(text).blocks;
    // join on to the text around the caret, but keep tables and dividers whole
    if (isText(parsed[0])) parsed[0] = { ...parsed[0], text: before + parsed[0].text, type: before ? b.type : parsed[0].type, id: b.id };
    else if (before) parsed.unshift({ ...b, text: before });
    const last = parsed[parsed.length - 1];
    if (isText(last)) { pendingFocus.current = { id: last.id, pos: last.text.length }; parsed[parsed.length - 1] = { ...last, text: last.text + after }; }
    else { const tail = line({ text: after }); parsed.push(tail); pendingFocus.current = { id: tail.id, pos: 0 }; }
    const next = blocks.slice();
    next.splice(i, 1, ...parsed);
    setDraft({ ...draft, blocks: next });
  };

  const toggleSelect = (bid: string) => {
    const s = new Set(selected);
    s.has(bid) ? s.delete(bid) : s.add(bid);
    setSelected(s);
  };
  const isNote = (title: string) => !!resolveNote(title, mem.notes.values());
  const back = backlinksTo(note, mem.notes.values());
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
          onFocus={() => { named.current = draft.title; setActive(null); }}
          onBlur={() => { commit(); if (named.current !== null) followRename(named.current, id); named.current = null; }}
          onChange={(e) => setDraft({ ...draft, title: e.target.value })}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); const f = near(-1, 1); if (f) focusAt(f.id, 0); } }} />
        <div className="editor-meta">
          <span>Edited {formatDay(instantToLocal(Date.parse(note.updatedAt), settings.tz).date, today)}</span>
          <select aria-label="Notebook" value={note.projectId ?? ''} onChange={(e) => dispatch(newOp('put', { kind: 'note', id, fields: { projectId: e.target.value || null } }))} style={{ border: 0, background: 'none', color: 'inherit' }}>
            <option value="">No notebook</option>
            <ProjectOptions projects={projects} keep={note.projectId} />
          </select>
          <TagsInput note={note} />
        </div>
        <div role="list" aria-label="Note content">
          {blocks.map((b, i) => {
            if (hidden.has(b.id)) return null;
            const s = stored.get(b.id);
            const taskId = s?.taskId ?? b.taskId;
            const checked = s ? !!s.checked : !!b.checked;
            const task = taskId ? tasksById.get(taskId) : undefined;
            const linkable = isText(b) && !!b.text.trim() && !(task && !task.deletedAt);
            const isSel = selected.has(b.id);
            return (
              <div key={b.id} role="listitem" data-block={b.id} style={b.indent && isList(b.type) ? { paddingLeft: b.indent * 24 } : undefined}>
                {b.type === 'divider' ? (
                  <div className="blk divider"><hr />{!selecting && <button className="icon-btn" aria-label="Remove divider" onClick={() => setDraft({ ...draft, blocks: blocks.length > 1 ? blocks.filter((x) => x.id !== b.id) : [line()] })}><I.x /></button>}</div>
                ) : b.type === 'table' ? (
                  <NoteTable text={b.text} readOnly={selecting} onBlur={commit} onChange={(text) => setDraft({ ...draftRef.current!, blocks: draftRef.current!.blocks.map((x) => (x.id === b.id ? { ...x, text } : x)) })}
                    onRemove={() => setDraft({ ...draft, blocks: blocks.length > 1 ? blocks.filter((x) => x.id !== b.id) : [line()] })} />
                ) : (
                <div className={`blk t-${b.type}${checked ? ' checked' : ''}${selecting ? ' selecting' : ''}${isSel ? ' selected' : ''}`}
                  onClick={selecting && linkable ? () => toggleSelect(b.id) : undefined}>
                  <div className="gutter">
                    {selecting ? (
                      linkable ? <span className="sel-dot" aria-hidden>{isSel && <I.check />}</span> : task ? <I.link /> : null
                    ) : b.type === 'check' ? (
                      <button className={`box${checked ? ' on' : ''}${task ? ' linked' : ''}`} aria-label={`${checked ? 'Untick' : 'Tick'} “${b.text}”${task ? ' (linked task)' : ''}`}
                        onClick={() => { commit(); act([newOp('checkBlock', { noteId: id, blockId: b.id, checked: !checked })]); }}>
                        {checked && <I.check />}
                      </button>
                    ) : b.type === 'bullet' ? <span className="bullet" /> : b.type === 'number' ? <span className="num">{nums[i]}.</span>
                      : level(b) < 9 && (folded.has(b.id) || (blocks[i + 1] && level(blocks[i + 1]) > level(b))) ? (
                        <button className={`fold${folded.has(b.id) ? ' shut' : ''}`} aria-expanded={!folded.has(b.id)} aria-label={`${folded.has(b.id) ? 'Show' : 'Hide'} what’s under “${plainText(b.text)}”`}
                          onClick={() => { const f = new Set(folded); f.has(b.id) ? f.delete(b.id) : f.add(b.id); fold(f); }}><I.back width={14} height={14} /></button>
                      ) : null}
                  </div>
                  <div className={`txt${b.type !== 'code' && active !== b.id && hasInline(b.text) ? ' shown' : ''}`}>
                  {b.type !== 'code' && active !== b.id && hasInline(b.text) && (
                    <div className="view" onClick={(e) => {
                      if (selecting || (e.target as HTMLElement).closest('a')) return;
                      const pos = caretFromPoint(e.clientX, e.clientY) ?? b.text.length;
                      setActive(b.id); setCaret(pos); focusAt(b.id, pos);
                    }}><Inline text={b.text} plain={selecting} isNote={isNote} onNote={openNote} /></div>
                  )}
                  <textarea
                    ref={(el) => { if (el) { refs.current.set(b.id, el); autoSize(el); } else refs.current.delete(b.id); }}
                    rows={1} value={b.text} readOnly={selecting}
                    aria-label={selecting ? `${isSel ? 'Selected' : 'Not selected'}: ${b.text}` : `${b.type === 'p' ? 'Paragraph' : b.type} ${i + 1}`}
                    aria-selected={selecting ? isSel : undefined}
                    placeholder={i === 0 && blocks.length === 1 ? 'Start writing…' : undefined}
                    onChange={(e) => onChange(i, e.target.value)} onKeyDown={(e) => onKey(i, e)} onPaste={(e) => onPaste(i, e)}
                    onFocus={() => { if (!selecting) setActive(b.id); }} onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
                    onBlur={(e) => { commit(); if (!(e.relatedTarget as HTMLElement | null)?.closest('.format-bar')) setActive((a) => (a === b.id ? null : a)); }}
                  />
                  </div>
                  {task && !task.deletedAt && !selecting && (
                    <button className="link-chip" onClick={() => { commit(); sel.open(task.id); }} aria-label={`Open linked task “${task.title}”`}>
                      <I.link />{task.completedAt ? 'Done' : taskHint(task, today)}
                    </button>
                  )}
                </div>
                )}
                {options.length > 0 && b.id === active && (
                  <div className="note-pick" role="listbox" aria-label="Link to a note">
                    {options.map((o, k) => (
                      <button key={o.title + k} role="option" aria-selected={k === pick} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(o)}>{o.create ? <><I.plus width={15} height={15} /> Create “{o.title}”</> : <><I.notes width={15} height={15} /> {o.title}</>}</button>
                    ))}
                  </div>
                )}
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
        {back.length > 0 && (
          <section className="backlinks" aria-label="Linked from">
            <h2 className="group-title">Linked from · {back.length}</h2>
            {back.map((l) => <Link key={l.note.id + l.block.id} className="hit" to={`/notes/${l.note.id}?block=${l.block.id}`}><div>{l.note.title || 'Untitled'}</div><div className="muted small">{l.snippet}</div></Link>)}
          </section>
        )}
      </div>

 {cur && !selecting && isText(cur) ? <FormatBar block={cur} onType={setType} onAction={format} onLeave={() => setActive(null)} /> : (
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
      )}

      {reviewing && (
        <ConvertSheet note={getNote(id)!} blockIds={blocks.filter((b) => selected.has(b.id)).map((b) => b.id)} projects={projects}
          onClose={(done) => { setReviewing(false); if (done) { setSelecting(false); setSelected(new Set()); } }} />
      )}
      {showHistory && <History note={note} onClose={() => setShowHistory(false)} onRestore={(n) => { setDraft({ title: n.title, blocks: n.blocks }); setShowHistory(false); toast('Restored an earlier version'); }} />}
    </div>
  );
}

/** brackets would end a Markdown link early */
const encodeParens = (u: string) => u.replace(/\(/g, '%28').replace(/\)/g, '%29');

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
  const nav = useNavigate();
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
          <button role="menuitem" className="nav-item" onClick={() => nav(`/studio/new?note=${encodeURIComponent(note.id)}`)}>Make a social post</button>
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
  const ctx = { today: todayLocal(), locale: settings.locale, projects: projects.filter((p) => !p.deletedAt && !p.archived) };
  const [items, setItems] = useState<Proposal[]>(() =>
    note.blocks.filter((b) => blockIds.includes(b.id) && b.text.trim()).map((b) => {
      const source = plainText(b.text);
      const parsed = parseQuickAdd(source, ctx);
      return { blockId: b.id, source, title: parsed.title || source, parsed, literal: [], accept: true };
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
