import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { boardCards, newLists, orderAt, overLimit, sortCards, STARTER_LISTS, uid, type Card, type Column, type ListSort, type Project, type Section } from '@margin/shared';
import { actions, mem } from '../data/store';
import { usePickup, zoneAt } from '../ui/drag';
import { I } from '../ui/icons';
import { Menu } from '../ui/Menu';
import { Swatches } from '../ui/projects';
import { CardFront } from '../ui/cards';
import { Check, InlineAdd, useSelection } from '../ui/tasks';

interface Drag { id: string; title: string; x: number; y: number; w: number; over: { col: string | null; before: string | null } | null }

/** put a card in a list, before another card or last */
function placeCard(card: Card, p: Project, col: Column, before: string | null) {
  const rest = col.cards.filter((c) => c.task.id !== card.task.id);
  const i = before ? rest.findIndex((c) => c.task.id === before) : rest.length;
  const was = col.cards.findIndex((c) => c.task.id === card.task.id);
  if (was >= 0 && was === i) return; // same place
  actions.place(card.task.id, p, col.id, orderAt(rest, i, Date.now()), was >= 0 ? undefined : `Moved to ${col.name}`);
}

/** phones show one full list at a time */
export function useNarrow() {
  const [on, set] = useState(() => matchMedia('(max-width: 699px)').matches);
  useEffect(() => { const m = matchMedia('(max-width: 699px)'); const f = () => set(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []);
  return on;
}

/** which lists are folded away; remembered on this device */
const FOLD = 'margin.foldedLists';
function useFolded() {
  const [folded, set] = useState<Set<string>>(() => { try { return new Set(JSON.parse(localStorage.getItem(FOLD) || '[]')); } catch { return new Set(); } });
  return { folded, toggle: (id: string) => { const s = new Set(folded); s.has(id) ? s.delete(id) : s.add(id); try { localStorage.setItem(FOLD, JSON.stringify([...s])); } catch { /* only a convenience */ } set(s); } };
}

const SORTS: [ListSort, string][] = [['due', 'due date'], ['priority', 'priority'], ['name', 'name'], ['newest', 'newest first']];

/** a list's name, count and everything you can do with it */
export function ListHead({ p, c, fold }: { p: Project; c: Column; fold?: () => void }) {
  const lists = p.sections || [];
  const i = lists.findIndex((s) => s.id === c.id), s = c.section;
  const set = (sections: Section[], label?: string) => actions.updateProject(p.id, { sections }, label);
  const patch = (f: Partial<Section>, label?: string) => set(lists.map((x) => (x.id === c.id ? { ...x, ...f } : x)), label);
  const shift = (n: number) => { const l = [...lists]; const [x] = l.splice(i, 1); l.splice(i + n, 0, x); set(l); };
  // act on every card in the list, even ones a filter is hiding
  const cards = () => boardCards([...mem.tasks.values()], p, Date.now()).filter((x) => x.sectionId === c.id);
  const sort = (by: ListSort, name: string) => { const l = cards(), orders = l.map((x) => x.order); actions.placeAll(sortCards(l, by).map((x, k) => ({ task: x.task, sectionId: c.id, order: orders[k] === orders[k - 1] ? orders[k] + k / 1000 : orders[k] })), p, `Sorted by ${name}`); };
  const moveAll = (to: Section) => { const l = cards(), last = boardCards([...mem.tasks.values()], p, Date.now()).filter((x) => x.sectionId === to.id); const from = orderAt(last, last.length, Date.now()); actions.placeAll(l.map((x, k) => ({ task: x.task, sectionId: to.id, order: from + k * 1000 })), p, `Moved ${l.length} to ${to.name}`); };
  const open = c.cards.filter((x) => !x.task.completedAt).length, over = overLimit(c);
  const mine = c.cards.filter((x) => !x.mirrored), done = mine.filter((x) => x.task.completedAt);
  return (
    <div className={`section-head${over ? ' over-limit' : ''}`} data-list={c.id ?? undefined}>
      <h2>{c.name} <span className="muted small">{s?.limit ? `${open} of ${s.limit}${over ? ' · over the limit' : ''}` : c.cards.length || ''}</span></h2>
      {fold && c.id && <button className="icon-btn" aria-label={`Fold ${c.name}`} title="Fold this list" onClick={fold}><I.fold /></button>}
      <Menu label={`Options for ${c.name}`}>
        {i >= 0 && <button onClick={() => { const n = prompt('Rename list', c.name); if (n?.trim()) patch({ name: n.trim() }); }}>Rename</button>}
        {i >= 0 && <Swatches label={`Colour of ${c.name}`} value={s?.color} onPick={(color) => patch({ color })} />}
        {i >= 0 && <button onClick={() => { const n = prompt('Most open cards this list should hold. Leave empty for no limit.', String(s?.limit ?? '')); if (n !== null) patch({ limit: Math.max(0, Math.round(Number(n))) || null }); }}>{s?.limit ? `Limit: ${s.limit}` : 'Set a card limit'}</button>}
        {i > 0 && <button onClick={() => shift(-1)}>Move earlier</button>}
        {i >= 0 && i < lists.length - 1 && <button onClick={() => shift(1)}>Move later</button>}
        {c.cards.length > 1 && <div className="menu-k">Sort by</div>}
        {c.cards.length > 1 && <div className="menu-row">{SORTS.map(([by, name]) => <button key={by} onClick={() => sort(by, name)}>{name}</button>)}</div>}
        {c.cards.length > 0 && lists.length > (i >= 0 ? 1 : 0) && <div className="menu-k">Move all cards to</div>}
        {c.cards.length > 0 && <div className="menu-row">{lists.filter((x) => x.id !== c.id).map((x) => <button key={x.id} onClick={() => moveAll(x)}>{x.name}</button>)}</div>}
        {done.length > 0 && <button onClick={() => actions.archiveCards(done.map((x) => x.task.id), true, `Archived ${done.length} finished card${done.length === 1 ? '' : 's'}`)}>Archive finished cards</button>}
        {mine.length > done.length && <button onClick={() => actions.archiveCards(mine.map((x) => x.task.id), true, `Archived ${mine.length} card${mine.length === 1 ? '' : 's'}`)}>Archive all cards</button>}
        {i >= 0 && <button className="danger" onClick={() => set(lists.filter((x) => x.id !== c.id), c.cards.length ? `List removed. Its ${c.cards.length} card${c.cards.length === 1 ? ' is' : 's are'} under “No list”.` : 'List removed')}>Remove list, keep cards</button>}
      </Menu>
    </div>
  );
}

export function AddList({ p }: { p: Project }) {
  const [name, setName] = useState('');
  const save = () => {
    if (!name.trim()) return;
    actions.updateProject(p.id, { sections: [...(p.sections || []), { id: uid('s_'), name: name.trim() }] });
    setName('');
  };
  return (
    <div className="add-inline add-section">
      <I.plus />
      <input value={name} placeholder="Add a list" aria-label="New list name" enterKeyHint="done" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
      {name.trim() && <button className="btn primary" onClick={save}>Add</button>}
    </div>
  );
}

/** a project from before boards: three lists in one tap, with its cards in the first */
export function StartBoard({ p, loose }: { p: Project; loose: Card[] }) {
  const go = () => {
    const l = newLists(STARTER_LISTS, uid);
    actions.updateProject(p.id, { ...l, rules: [...(p.rules || []), ...l.rules] });
    if (loose.length) actions.placeAll(loose.map((c) => ({ task: c.task, sectionId: l.sections[c.task.completedAt ? 2 : 0].id, order: c.order })), mem.projects.get(p.id)!, 'Your board is ready');
  };
  return <div className="start-board"><p>{loose.length ? 'Turn these into a board you can move cards across.' : 'Start this board with three lists.'}</p><button className="btn primary" onClick={go}>Add To do, Doing and Done</button></div>;
}

export function Board({ p, columns, today, projects, pm, filtered }: { p: Project; columns: Column[]; today: string; projects: Project[]; pm: Map<string, Project>; filtered: boolean }) {
  const sel = useSelection();
  const root = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [moving, setMoving] = useState<{ id: string; x: number; y: number; at: number } | null>(null); // a whole list
  const { pickup, swallowClick } = usePickup(root);
  const narrow = useNarrow();
  const { folded, toggle } = useFolded();
  const [at, setAt] = useState(0); // the list in view
  const show = (i: number) => root.current?.children[i]?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', inline: 'center', block: 'nearest' });
  // cards outside any list only get a column when there are some
  const shown = columns.filter((c) => c.id || c.cards.length || columns.length === 1);
  const latest = useRef(columns);
  latest.current = columns;
  const buttons = (p.rules || []).filter((r) => r.on === 'button' && !r.off);

  const locate = (id: string, x: number, y: number): Drag['over'] => {
    // on a phone the list in view is the target, even from the gap at the screen's edge
    const z = zoneAt(root.current, narrow ? innerWidth / 2 : x, y, '[data-col]');
    if (!z) return null;
    const before = [...z.querySelectorAll<HTMLElement>('[data-card]')].find((c) => { const r = c.getBoundingClientRect(); return c.dataset.card !== id && y < r.top + r.height / 2; });
    return { col: z.dataset.col || null, before: before?.dataset.card ?? null };
  };
  const start = (e: React.PointerEvent<HTMLElement>, card: Card) => {
    if ((e.target as HTMLElement).closest('.check, .menu')) return;
    const t = card.task, w = e.currentTarget.offsetWidth;
    let edgeSince = 0;
    const move = (x: number, y: number) => setDrag({ id: t.id, title: t.title, x, y, w, over: locate(t.id, x, y) });
    pickup(e, {
      move,
      drop: (x, y) => { const o = locate(t.id, x, y); const c = o && latest.current.find((k) => k.id === o.col); if (o && c) placeCard(card, p, c, o.before); },
      end: () => setDrag(null),
      frame: (x, y) => {
        const b = root.current, m = b?.closest('main');
        if (!b || !m) return;
        const r = b.getBoundingClientRect(), v = m.getBoundingClientRect();
        const dx = x > r.right - 40 ? 9 : x < r.left + 40 ? -9 : 0;
        const dy = y > Math.min(v.bottom, innerHeight - 60) - 30 ? 7 : y < v.top + 80 ? -7 : 0;
        if (narrow) {
          // full-width lists: rest at the edge to turn to the next one, like a page
          if (!dx) edgeSince = 0;
          else if (!edgeSince) edgeSince = Date.now();
          else if (Date.now() - edgeSince > 350) {
            const cols = [...b.querySelectorAll<HTMLElement>('[data-col]')], step = b.children[0].clientWidth + 12;
            const i = Math.round(b.scrollLeft / step) + Math.sign(dx);
            if (cols[i]) show(i);
            edgeSince = Date.now() + 500;
          }
          if (dy) m.scrollTop += dy;
          if (dx || dy) move(x, y);
          return;
        }
        if (dx || dy) { b.scrollLeft += dx; m.scrollTop += dy; move(x, y); }
      },
    });
  };
  /** drag a list by its heading (with a mouse; the menu moves it on a phone) */
  const startList = (e: React.PointerEvent<HTMLElement>, c: Column) => {
    if (!c.id || narrow || !(e.target as HTMLElement).closest('.section-head, .folded') || (e.target as HTMLElement).closest('.menu, .icon-btn')) return;
    const spot = (x: number) => [...root.current!.querySelectorAll<HTMLElement>('[data-col]:not([data-col=""])')].filter((k) => k.dataset.col !== c.id).filter((k) => { const r = k.getBoundingClientRect(); return x > r.left + r.width / 2; }).length;
    pickup(e, {
      move: (x, y) => setMoving({ id: c.id!, x, y, at: spot(x) }),
      drop: (x) => { const rest = (p.sections || []).filter((s) => s.id !== c.id), me = p.sections!.find((s) => s.id === c.id)!; rest.splice(spot(x), 0, me); if (rest.some((s, i) => s.id !== p.sections![i].id)) actions.updateProject(p.id, { sections: rest }); },
      end: () => setMoving(null),
    });
  };
  const onKey = (c: Column, card: Card) => (e: KeyboardEvent) => {
    const k = c.cards.indexOf(card);
    if (e.key === 'c' && !e.ctrlKey && !e.metaKey && !e.altKey && !card.mirrored) { e.preventDefault(); return actions.archiveCards([card.task.id], true, 'Card archived'); }
    if (!e.altKey) return;
    const i = columns.indexOf(c), side = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (side && columns[i + side]) { e.preventDefault(); placeCard(card, p, columns[i + side], null); }
    if (e.key === 'ArrowUp' && k > 0) { e.preventDefault(); placeCard(card, p, c, c.cards[k - 1].task.id); }
    if (e.key === 'ArrowDown' && k < c.cards.length - 1) { e.preventDefault(); placeCard(card, p, c, c.cards[k + 2]?.task.id ?? null); }
  };
  const lists = shown.filter((c) => c.id && c.id !== moving?.id);
  const mark = (c: Column) => moving && lists[moving.at] === c;

  return (
    <>
    {!p.sections?.length && !filtered && <StartBoard p={p} loose={columns[0].cards} />}
    {narrow && shown.length > 0 && (
      <div className="board-tabs" role="group" aria-label="Lists">
        {shown.map((c, i) => <button key={c.id ?? 'none'} className="toggle" aria-pressed={i === at} onClick={() => show(i)}>{c.name} <span className="small">{c.cards.length}</span></button>)}
        <button className="toggle" aria-label="Add a list" aria-pressed={at === shown.length} onClick={() => show(shown.length)}>+</button>
      </div>
    )}
    <div className={`board${drag || moving ? ' dragging' : ''}`} ref={root} onScroll={narrow ? (e) => { const b = e.currentTarget, w = (b.children[0] as HTMLElement).offsetWidth + 12; setAt(Math.max(0, Math.min(shown.length, Math.round(b.scrollLeft / w)))); } : undefined}>
      {shown.map((c) => {
        const over = drag?.over && drag.over.col === c.id ? drag.over : null;
        const cls = `board-col${over ? ' over' : ''}${moving?.id === c.id ? ' lifted' : ''}${mark(c) ? ' drop-before' : ''}`;
        if (c.id && folded.has(c.id) && !narrow) return (
          <section key={c.id} className={`${cls} folded`} data-col={c.id} data-c={c.section?.color || undefined} aria-label={c.name} onPointerDown={(e) => startList(e, c)}>
            <button onClick={() => { if (!swallowClick()) toggle(c.id!); }} aria-label={`Unfold ${c.name}, ${c.cards.length} cards`}><I.fold /><b>{c.name}</b><span className="small">{c.cards.length}</span></button>
          </section>
        );
        return (
          <section key={c.id ?? 'none'} className={cls} data-col={c.id ?? ''} data-c={c.section?.color || undefined} aria-label={c.name} onPointerDown={(e) => startList(e, c)}>
            <ListHead p={p} c={c} fold={narrow ? undefined : () => toggle(c.id!)} />
            <ul>
              {c.cards.map((card) => {
                const t = card.task;
                return (
                  <li key={t.id}>
                    {over?.before === t.id && <div className="drop-line" />}
                    <div className={`card-t${drag?.id === t.id ? ' lifted' : ''}${sel.id === t.id ? ' selected' : ''}${t.completedAt ? ' done' : ''}${t.cover ? ' covered' : ''}`} data-c={t.cover || undefined} data-card={t.id} onPointerDown={(e) => start(e, card)}>
                      <Check task={t} onToggle={() => (t.completedAt ? actions.reopen(t.id) : actions.complete(t.id))} />
                      <button className="body" onKeyDown={onKey(c, card)} onClick={() => { if (!swallowClick()) sel.open(t.id); }}>
                        <CardFront task={t} p={p} today={today} projects={pm} mirrored={card.mirrored} />
                      </button>
                      <Menu label={`Move “${t.title}”`}>
                        {columns.filter((k) => k !== c && k.id).map((k) => <button key={k.id} onClick={() => placeCard(card, p, k, null)}>Move to {k.name}</button>)}
                        {!card.mirrored && buttons.map((r) => <button key={r.id} onClick={() => actions.press(t.id, r, p)}>{r.name || 'Button'}</button>)}
                        <Swatches label="Card colour" value={t.cover} onPick={(cover) => actions.updateTask(t.id, { cover })} />
                        {card.mirrored ? <button onClick={() => actions.updateTask(t.id, { mirrors: t.mirrors!.filter((m) => m.projectId !== p.id) }, 'Off this board')}>Take off this board</button> : <button onClick={() => actions.archiveCards([t.id], true, 'Card archived')}>Archive card</button>}
                      </Menu>
                    </div>
                  </li>
                );
              })}
            </ul>
            {over && !over.before && <div className="drop-line" />}
            <InlineAdd defaults={{ projectId: p.id, sectionId: c.id }} placeholder="Add a card" projects={projects} />
          </section>
        );
      })}
      <div className={`board-col new${moving && moving.at >= lists.length ? ' drop-before' : ''}`}><AddList p={p} /></div>
      {drag && <div className="board-ghost" style={{ left: drag.x, top: drag.y, width: Math.min(drag.w, 240) }}>{drag.title}</div>}
      {moving && <div className="board-ghost" style={{ left: moving.x, top: moving.y }}>{p.sections?.find((s) => s.id === moving.id)?.name}</div>}
    </div>
    </>
  );
}
