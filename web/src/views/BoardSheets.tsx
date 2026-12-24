// Board settings: automations, custom fields and archived cards.

import { useState } from 'react';
import { archivedCards, describeRule, FIELD_TYPES, uid, type Color, type CustomField, type Priority, type Project, type Rule, type RuleAction, type Section, type Task } from '@margin/shared';
import { actions } from '../data/store';
import { I } from '../ui/icons';
import { Swatches } from '../ui/projects';
import { Sheet } from '../ui/Sheet';

export function ArchivedSheet({ p, tasks, onClose }: { p: Project; tasks: Task[]; onClose: () => void }) {
  const [q, setQ] = useState('');
  const all = archivedCards(tasks, p, Date.now()), list = all.filter((t) => t.title.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Sheet title="Archived cards" onClose={onClose}>
      <p className="muted small">Cards you archived, and cards finished more than a week ago.</p>
      {all.length > 8 && <input className="search-input" type="search" placeholder="Find a card" aria-label="Find an archived card" value={q} onChange={(e) => setQ(e.target.value)} />}
      <ul className="tasks">
        {list.slice(0, 200).map((t) => (
          <li key={t.id} className={`task${t.completedAt ? ' done' : ''}`}>
            <div className="body"><div className="title">{t.title}</div><div className="meta">{t.completedAt ? 'Finished' : 'Archived'} {new Date((t.archivedAt && !t.completedAt ? t.archivedAt : t.completedAt)!).toLocaleDateString()}</div></div>
            <button className="btn" onClick={() => actions.archiveCards([t.id], false, 'Back on the board')}>Put back</button>
            <button className="icon-btn" aria-label={`Move “${t.title}” to Trash`} onClick={() => actions.remove('task', t.id, t.title)}><I.trash /></button>
          </li>
        ))}
      </ul>
      {!all.length && <p className="empty">No archived cards.</p>}
    </Sheet>
  );
}

export function FieldsSheet({ p, onClose }: { p: Project; onClose: () => void }) {
  const fields = p.fields || [];
  const [name, setName] = useState('');
  const [type, setType] = useState<CustomField['type']>('text');
  const [options, setOptions] = useState('');
  const set = (list: CustomField[], label?: string) => actions.updateProject(p.id, { fields: list }, label);
  const patch = (id: string, f: Partial<CustomField>) => set(fields.map((x) => (x.id === id ? { ...x, ...f } : x)));
  const split = (s: string) => [...new Set(s.split(',').map((x) => x.trim()).filter(Boolean))];
  const ok = name.trim() && (type !== 'choice' || split(options).length);
  const add = () => { if (!ok) return; set([...fields, { id: uid('c_'), name: name.trim(), type, front: true, ...(type === 'choice' ? { options: split(options) } : {}) }]); setName(''); setOptions(''); };
  return (
    <Sheet title="Custom fields" onClose={onClose}>
      <p className="muted small">Extra details for every card in {p.name}, such as a cost, a version or a stage.</p>
      <ul className="plain settings-list">
        {fields.map((f) => (
          <li key={f.id}>
            <div className="grow"><b>{f.name}</b> <span className="muted small">{FIELD_TYPES[f.type]}</span>
              {f.type === 'choice' && <input type="text" aria-label={`Choices for ${f.name}`} defaultValue={f.options?.join(', ')} onBlur={(e) => { const o = split(e.target.value); if (o.length) patch(f.id, { options: o }); }} />}
              <label className="small"><input type="checkbox" checked={!!f.front} onChange={(e) => patch(f.id, { front: e.target.checked })} /> Show on the front of cards</label>
            </div>
            <button className="btn" onClick={() => { const n = prompt('Rename field', f.name); if (n?.trim()) patch(f.id, { name: n.trim() }); }}>Rename</button>
            <button className="icon-btn" aria-label={`Remove ${f.name}`} onClick={() => set(fields.filter((x) => x.id !== f.id), `Removed ${f.name}`)}><I.trash /></button>
          </li>
        ))}
      </ul>
      <div className="builder">
        <label>New field<input type="text" value={name} placeholder="e.g. Cost" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} /></label>
        <label>Type<select value={type} onChange={(e) => setType(e.target.value as CustomField['type'])}>{Object.entries(FIELD_TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        {type === 'choice' && <label>Choices, separated by commas<input type="text" value={options} placeholder="Idea, Building, Shipped" onChange={(e) => setOptions(e.target.value)} /></label>}
        <button className="btn primary" disabled={!ok} onClick={add}>Add field</button>
      </div>
    </Sheet>
  );
}

const ACTIONS: Record<RuleAction['t'], string> = { move: 'Move it to a list', done: 'Tick it', top: 'Put it at the top', archive: 'Archive it', label: 'Add a label', unlabel: 'Remove a label', priority: 'Set the priority', deadline: 'Set the deadline', date: 'Set the date', cover: 'Colour it' };
const blank = (t: RuleAction['t'], lists: Section[]): RuleAction => {
  switch (t) {
    case 'move': return { t, sectionId: lists[0]?.id || '' };
    case 'label': case 'unlabel': return { t, label: '' };
    case 'priority': return { t, priority: 1 };
    case 'cover': return { t, color: 'red' };
    case 'date': case 'deadline': return { t, days: 0 };
    default: return { t };
  }
};
const complete = (r: Rule) => r.do.length > 0 && r.do.every((a) => (a.t !== 'label' && a.t !== 'unlabel') || a.label.trim()) && (r.on !== 'moved' || r.sectionId) && (r.on !== 'button' || r.name?.trim());

export function RulesSheet({ p, onClose }: { p: Project; onClose: () => void }) {
  const rules = p.rules || [], lists = p.sections || [];
  const [draft, setDraft] = useState<Rule | null>(null);
  const set = (list: Rule[], label?: string) => actions.updateProject(p.id, { rules: list }, label);
  const done = lists.find((s) => /^(done|finished|completed?)$/i.test(s.name));
  const same = (r: Omit<Rule, 'id'>) => rules.some((x) => x.on === r.on && x.sectionId === r.sectionId && (x.days || 0) === (r.days || 0) && JSON.stringify(x.do) === JSON.stringify(r.do));
  const ideas = ([
    ...(done ? [{ on: 'moved', sectionId: done.id, do: [{ t: 'done' }] }, { on: 'done', do: [{ t: 'move', sectionId: done.id }] }] : []),
    { on: 'due', days: 0, do: [{ t: 'top' }] }, { on: 'due', days: -1, do: [{ t: 'cover', color: 'red' }, { t: 'priority', priority: 1 }] }, { on: 'button', name: 'Next week', do: [{ t: 'date', days: 7 }] },
  ] as Omit<Rule, 'id'>[]).filter((r) => !same(r));
  return (
    <Sheet title="Automations" onClose={onClose}>
      <p className="muted small">When something happens to a card, Margin does the rest. There’s no limit on how many run.</p>
      <ul className="plain settings-list">
        {rules.map((r) => (
          <li key={r.id} className={r.off ? 'off' : ''}>
            <span className="grow">{describeRule(r, p)}</span>
            <label className="small"><input type="checkbox" aria-label={`On: ${describeRule(r, p)}`} checked={!r.off} onChange={(e) => set(rules.map((x) => (x.id === r.id ? { ...x, off: !e.target.checked } : x)))} /> On</label>
            <button className="icon-btn" aria-label={`Remove: ${describeRule(r, p)}`} onClick={() => set(rules.filter((x) => x.id !== r.id), 'Automation removed')}><I.trash /></button>
          </li>
        ))}
      </ul>
      {draft ? <RuleForm r={draft} p={p} onChange={setDraft} onCancel={() => setDraft(null)} onSave={() => { set([...rules, { ...draft, do: draft.do.map((a) => ('label' in a ? { ...a, label: a.label.trim().replace(/^@/, '') } : a)) }]); setDraft(null); }} /> : (
        <>
          <button className="btn primary" onClick={() => setDraft({ id: uid('r_'), on: lists.length ? 'moved' : 'done', sectionId: lists[0]?.id ?? null, do: [{ t: 'top' }] })}><I.plus width={16} height={16} /> New automation</button>
          {ideas.length > 0 && <><h3 className="group-title">Ideas</h3><div className="ideas">{ideas.map((r, i) => <button key={i} className="btn" onClick={() => set([...rules, { ...r, id: uid('r_') }])}><I.plus width={15} height={15} /> {describeRule({ ...r, id: '' }, p)}</button>)}</div></>}
        </>
      )}
    </Sheet>
  );
}

function RuleForm({ r, p, onChange, onSave, onCancel }: { r: Rule; p: Project; onChange: (r: Rule) => void; onSave: () => void; onCancel: () => void }) {
  const lists = p.sections || [];
  const list = (value: string, on: (v: string) => void, label: string) => <select aria-label={label} value={value} onChange={(e) => on(e.target.value)}>{lists.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>;
  const setA = (i: number, a: RuleAction) => onChange({ ...r, do: r.do.map((x, k) => (k === i ? a : x)) });
  const days = r.days || 0;
  return (
    <div className="builder">
      <label>When<select value={r.on} onChange={(e) => onChange({ ...r, on: e.target.value as Rule['on'], sectionId: e.target.value === 'moved' ? lists[0]?.id : null, days: 0 })}>{lists.length > 0 && <option value="moved">A card lands in a list</option>}<option value="done">A card is ticked</option><option value="due">A card’s due date is near</option><option value="button">I press a button on the card</option></select></label>
      {r.on === 'moved' && list(r.sectionId || '', (sectionId) => onChange({ ...r, sectionId }), 'Which list')}
      {r.on === 'button' && <input type="text" aria-label="Button name" placeholder="Button name" value={r.name || ''} onChange={(e) => onChange({ ...r, name: e.target.value })} />}
      {r.on === 'due' && <div className="row"><select aria-label="Before or after" value={days === 0 ? 'on' : days > 0 ? 'before' : 'after'} onChange={(e) => onChange({ ...r, days: e.target.value === 'on' ? 0 : (Math.abs(days) || 1) * (e.target.value === 'before' ? 1 : -1) })}><option value="on">On the day</option><option value="before">Days before</option><option value="after">Days after</option></select>{days !== 0 && <input type="number" min={1} max={365} aria-label="How many days" value={Math.abs(days)} onChange={(e) => onChange({ ...r, days: Math.max(1, Math.min(365, Math.round(Number(e.target.value)) || 1)) * Math.sign(days) })} />}</div>}
      {r.do.map((a, i) => (
        <div key={i} className="act">
          <label>{i ? 'And' : 'Then'}<select value={a.t} onChange={(e) => setA(i, blank(e.target.value as RuleAction['t'], lists))}>{(Object.keys(ACTIONS) as RuleAction['t'][]).filter((t) => t !== 'move' || lists.length).map((t) => <option key={t} value={t}>{ACTIONS[t]}</option>)}</select></label>
          {a.t === 'move' && list(a.sectionId, (sectionId) => setA(i, { ...a, sectionId }), 'Move to')}
          {(a.t === 'label' || a.t === 'unlabel') && <input type="text" aria-label="Label" placeholder="Label" value={a.label} onChange={(e) => setA(i, { ...a, label: e.target.value })} />}
          {a.t === 'priority' && <select aria-label="Priority" value={a.priority} onChange={(e) => setA(i, { ...a, priority: Number(e.target.value) as Priority })}><option value={1}>P1</option><option value={2}>P2</option><option value={3}>P3</option><option value={4}>None</option></select>}
          {a.t === 'cover' && <Swatches label="Colour" value={a.color} onPick={(c: Color | null) => setA(i, { ...a, color: c })} />}
          {(a.t === 'date' || a.t === 'deadline') && <select aria-label="Which day" value={a.days ?? 'clear'} onChange={(e) => setA(i, { ...a, days: e.target.value === 'clear' ? null : Number(e.target.value) })}><option value={0}>Today</option><option value={1}>Tomorrow</option>{[2, 3, 7, 14, 30].map((n) => <option key={n} value={n}>{n} days from now</option>)}<option value="clear">Clear it</option></select>}
          {r.do.length > 1 && <button className="icon-btn" aria-label="Remove this step" onClick={() => onChange({ ...r, do: r.do.filter((_, k) => k !== i) })}><I.x /></button>}
        </div>
      ))}
      <button className="btn ghost" onClick={() => onChange({ ...r, do: [...r.do, { t: 'top' }] })}><I.plus width={15} height={15} /> Another step</button>
      <p className="small muted">{describeRule(r, p)}</p>
      <div className="row"><button className="btn primary" disabled={!complete(r)} onClick={onSave}>Save automation</button><button className="btn" onClick={onCancel}>Cancel</button></div>
    </div>
  );
}
