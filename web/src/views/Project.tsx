import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { archivedCards, awayIds, boardCards, boardColumns, filtering, matchCard, NO_FILTER, projectColor, type CardFilter, type Layout, type Priority } from '@margin/shared';
import { actions, useData } from '../data/store';
import { I } from '../ui/icons';
import { Menu } from '../ui/Menu';
import { ProjectActions } from '../ui/projects';
import { InlineAdd, TaskList } from '../ui/tasks';
import { AddList, Board, ListHead, StartBoard } from './Board';
import { ArchivedSheet, FieldsSheet, RulesSheet } from './BoardSheets';
import { BoardMonth, CardTable, Dashboard, Timeline } from './BoardViews';
import { NoteItem } from './Lists';

const VIEWS: [Layout, string][] = [['board', 'Board'], ['list', 'Outline'], ['table', 'Table'], ['calendar', 'Calendar'], ['timeline', 'Timeline'], ['dashboard', 'Dashboard']];

export function ProjectPage() {
  const { id = '' } = useParams();
  return <OneProject key={id} id={id} />;
}

function OneProject({ id }: { id: string }) {
  const { projects, tasks, notes, today } = useData();
  const nav = useNavigate();
  const p = projects.find((x) => x.id === id && !x.deletedAt);
  const [onNotes, setOnNotes] = useState(false);
  const [f, setF] = useState<CardFilter>(NO_FILTER);
  const [finding, setFinding] = useState(false);
  const [sheet, setSheet] = useState<'rules' | 'fields' | 'archived' | null>(null);
  if (!p) return <div className="page"><p className="empty">Project not found. <Link to="/projects">See all projects</Link></p></div>;
  const pnotes = notes.filter((n) => n.projectId === id && !n.deletedAt);
  const all = boardCards(tasks, p, Date.now());
  const cards = filtering(f) ? all.filter((c) => matchCard(c.task, f, today)) : all;
  const columns = boardColumns(cards, p);
  const pm = new Map(projects.map((x) => [x.id, x]));
  const view = VIEWS.some(([v]) => v === p.layout) ? p.layout! : 'board';
  const away = archivedCards(tasks, p, Date.now()).length;
  const finished = !p.archived && all.length + away > 0 && !all.some((c) => !c.task.completedAt) && tasks.some((t) => t.projectId === id && t.completedAt && !t.deletedAt);

  return (
    <div className={`page project${onNotes || view === 'list' || view === 'dashboard' ? '' : ' wide'}`} data-c={projectColor(p)}>
      <header className="page-head">
        <h1>{p.name}</h1><span className="spacer" />
        {!onNotes && view !== 'dashboard' && <button className="icon-btn" aria-label="Find cards" title="Find cards" aria-pressed={finding || filtering(f)} onClick={() => { if (finding) setF(NO_FILTER); setFinding(!finding); }}><I.filter /></button>}
        <Menu label="Project options">
          <button onClick={() => setSheet('rules')}>Automations</button>
          <button onClick={() => setSheet('fields')}>Custom fields</button>
          <button onClick={() => setSheet('archived')}>Archived cards{away ? ` · ${away}` : ''}</button>
          <ProjectActions p={p} onGone={() => nav('/projects')} />
        </Menu>
      </header>
      {p.archived && <div className="notice row"><span style={{ flex: 1 }}>This project is in the archive.</span><button className="btn" onClick={() => actions.archiveProject(p, false)}>Restore</button></div>}
      {finished && <div className="notice info row"><span style={{ flex: 1 }}>Every card here is done.</span><button className="btn" onClick={() => { actions.archiveProject(p, true); nav('/projects'); }}><I.archive width={17} height={17} /> Add to archive</button></div>}
      <div className="views" role="group" aria-label="View">
        {VIEWS.map(([v, name]) => <button key={v} aria-pressed={!onNotes && view === v} onClick={() => { setOnNotes(false); if (v !== view) actions.updateProject(id, { layout: v }); }}>{name}</button>)}
        <button aria-pressed={onNotes} onClick={() => setOnNotes(true)}>Notes{pnotes.length ? ` ${pnotes.length}` : ''}</button>
      </div>
      {finding && !onNotes && view !== 'dashboard' && <Finder focus f={f} set={setF} labels={all.flatMap((c) => c.task.labels)} shown={cards.length} of={all.length} />}
      {onNotes ? (
        <>
          <button className="btn" onClick={() => nav(`/notes/${actions.createNote({ projectId: id })}`)}><I.plus width={16} height={16} /> New note in {p.name}</button>
          <ul className="note-list">{pnotes.map((n) => <NoteItem key={n.id} n={n} />)}</ul>
        </>
      ) : view === 'board' ? <Board p={p} columns={columns} today={today} projects={projects} pm={pm} filtered={filtering(f)} />
        : view === 'table' ? <><CardTable cards={columns.flatMap((c) => c.cards.map((x) => x.task))} p={p} projects={pm} /><InlineAdd defaults={{ projectId: id, sectionId: p.sections?.[0]?.id ?? null }} placeholder="Add a card" projects={projects} /></>
        : view === 'calendar' ? <BoardMonth cards={cards} p={p} today={today} projects={projects} pm={pm} />
        : view === 'timeline' ? <Timeline columns={columns} p={p} today={today} />
        : view === 'dashboard' ? <Dashboard tasks={tasks} p={p} today={today} /> : (
        <>
          {!p.sections?.length && <StartBoard p={p} loose={columns[0].cards} />}
          <InlineAdd defaults={{ projectId: id }} placeholder={`Add to ${p.name}`} projects={projects} />
          <TaskList tasks={columns[0].cards.map((c) => c.task)} today={today} projects={pm} showProject={false} />
          {columns.slice(1).map((c) => (
            <section key={c.id} aria-label={c.name}>
              <ListHead p={p} c={c} />
              <TaskList tasks={c.cards.map((x) => x.task)} today={today} projects={pm} showProject={false} />
              <InlineAdd defaults={{ projectId: id, sectionId: c.id }} placeholder={`Add to ${c.name}`} projects={projects} />
            </section>
          ))}
          <AddList p={p} />
        </>
      )}
      {sheet === 'rules' && <RulesSheet p={p} onClose={() => setSheet(null)} />}
      {sheet === 'fields' && <FieldsSheet p={p} onClose={() => setSheet(null)} />}
      {sheet === 'archived' && <ArchivedSheet p={p} tasks={tasks} onClose={() => setSheet(null)} />}
    </div>
  );
}

/** narrow a board to the cards you're after */
function Finder({ f, set, labels, shown, of, focus }: { focus?: boolean; f: CardFilter; set: (f: CardFilter) => void; labels: string[]; shown: number; of: number }) {
  const names = [...new Map(labels.map((l) => [l.toLowerCase(), l])).values()].sort((a, b) => a.localeCompare(b));
  const flip = <T,>(list: T[], x: T) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);
  return (
    <div className="finder" role="search" aria-label="Find cards">
      <input className="search-input" type="search" autoFocus={focus} placeholder="Words on the card" aria-label="Words on the card" value={f.text} onChange={(e) => set({ ...f, text: e.target.value })} />
      <div className="toggles">
        {([['late', 'Late'], ['week', 'Next 7 days'], ['none', 'No date']] as const).map(([v, l]) => <button key={v} className="toggle" aria-pressed={f.due === v} onClick={() => set({ ...f, due: f.due === v ? 'any' : v })}>{l}</button>)}
        {([1, 2, 3] as Priority[]).map((n) => <button key={n} className="toggle" aria-pressed={f.priorities.includes(n)} onClick={() => set({ ...f, priorities: flip(f.priorities, n) })}>P{n}</button>)}
        {names.map((l) => <button key={l} className="toggle" aria-pressed={f.labels.includes(l)} onClick={() => set({ ...f, labels: flip(f.labels, l) })}>@{l}</button>)}
      </div>
      <p className="muted small" aria-live="polite">{filtering(f) ? `${shown} of ${of} cards` : `${of} card${of === 1 ? '' : 's'}`}{filtering(f) && <button className="btn ghost" onClick={() => set(NO_FILTER)}>Clear</button>}</p>
    </div>
  );
}

/** every open card across projects, in one table */
export function AllCards() {
  const { projects, tasks, today } = useData();
  const [f, setF] = useState<CardFilter>(NO_FILTER);
  const pm = new Map(projects.filter((p) => !p.deletedAt).map((p) => [p.id, p]));
  const away = awayIds(projects);
  const all = tasks.filter((t) => t.projectId && pm.has(t.projectId) && !away.has(t.projectId) && !t.parentId && !t.deletedAt && !t.completedAt && !t.archivedAt)
    .sort((a, b) => pm.get(a.projectId!)!.order - pm.get(b.projectId!)!.order || a.order - b.order);
  const list = all.filter((t) => matchCard(t, f, today));
  return (
    <div className="page wide">
      <header className="page-head"><h1>All cards</h1><div className="sub">{all.length} open</div></header>
      <Finder f={f} set={setF} labels={all.flatMap((t) => t.labels)} shown={list.length} of={all.length} />
      <CardTable cards={list} projects={pm} />
    </div>
  );
}
