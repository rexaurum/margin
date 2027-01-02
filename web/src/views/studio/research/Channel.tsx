import { useState } from 'react';
import { AGENT_JOBS, CHANNEL_TEMPLATES, FORMAT, LANGUAGES, LENGTHS, lengthName, newChannel, PLATFORM, PLATFORMS, platformName, REGIONS, type Agent, type AgentJob, type Channel, type IdeaFormat, type Platform, WEEKDAYS } from '@margin/shared';
import { toast, useData } from '../../../data/store';
import { intel, type IntelData } from '../../../data/intel';
import { useStudio } from '../../../data/social';
import { Badge, newId, Sheet } from '../common';
import { useBusy, WordsInput } from './parts';

export const Pick = <T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) => <label>{label}<select value={value} onChange={(e) => onChange((typeof value === 'number' ? Number(e.target.value) : e.target.value) as T)}>{options.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>;
const Tick = ({ on, onChange, children }: { on: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) => <label className="ri-tick"><input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} /><span>{children}</span></label>;

export function ChannelSheet({ d, channel, start, onClose }: { d: IntelData; channel?: Channel; start?: { name: string; accounts: string[] }; onClose: () => void }) {
  const at = new Date().toISOString(), [c, set] = useState<Channel>(() => channel || newChannel(newId(), at, { name: start?.name || '', accounts: start?.accounts || [] })), [more, setMore] = useState(!!channel), [busy, run] = useBusy(), { data: s } = useStudio(), { projects } = useData(), edit = (f: Partial<Channel>) => set((x) => ({ ...x, ...f }));
  const template = (k: string) => { const t = CHANNEL_TEMPLATES[k]; if (!t) return edit({ template: '' }); const { name: _n, ...f } = t; edit({ template: k, ...f, keywords: [...new Set([...c.keywords, ...f.keywords])] }); };
  const lang = (id: string) => edit({ languages: c.languages.includes(id) ? (c.languages.length > 1 ? c.languages.filter((x) => x !== id) : c.languages) : [...c.languages, id] });
  const save = () => run('save', async () => { await intel.saveChannel(c); toast(channel ? 'Saved' : 'Channel added. Margin is reading its sources now'); onClose(); });
  return (
    <Sheet title={channel ? channel.name : 'New channel'} wide onClose={onClose}>
      <form className="builder ri-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <label>Name<input required maxLength={80} value={c.name} autoFocus={!start && !channel} onChange={(e) => edit({ name: e.target.value })} /></label>
        <Pick label="Start from" value={c.template} options={[['', 'Nothing'], ...Object.entries(CHANNEL_TEMPLATES).map(([k, t]) => [k, t.name] as const)]} onChange={template} />
        <WordsInput id="ch-words" label="Keywords to watch" value={c.keywords} onChange={(keywords) => edit({ keywords })} hint="Specific words find better openings. Places, things, names and prices all work." />
        <label>Who it’s for<input maxLength={300} value={c.audience} placeholder="Filipinos abroad, 25 to 50" onChange={(e) => edit({ audience: e.target.value })} /></label>
        <div className="row"><Pick label="Home country" value={c.country} options={REGIONS.map((r) => [r.id, r.name] as const)} onChange={(country) => edit({ country })} /><Pick label="Main platform" value={c.platform} options={PLATFORMS.map((p) => [p, PLATFORM[p].name] as const)} onChange={(platform: Platform) => edit({ platform })} /></div>
        <fieldset><legend>Languages</legend><div className="toggles">{[...LANGUAGES, ...c.languages.filter((l) => !LANGUAGES.some((x) => x.id === l)).map((l) => ({ id: l, name: l }))].map((l) => <button type="button" key={l.id} className="toggle" aria-pressed={c.languages.includes(l.id)} onClick={() => lang(l.id)}>{l.name}{c.languages[0] === l.id ? ' (main)' : ''}</button>)}<button type="button" className="toggle" onClick={() => { const x = prompt('Another language, such as Hiligaynon')?.trim().toLowerCase().replace(/[^a-z-]/g, ''); if (x && x.length > 1) edit({ languages: [...new Set([...c.languages, x])].slice(0, 6) }); }}>Add…</button></div></fieldset>
        <div className="row"><Pick label="Usual format" value={c.format} options={(Object.keys(FORMAT) as IdeaFormat[]).map((f) => [f, FORMAT[f].name] as const)} onChange={(format: IdeaFormat) => edit({ format })} />{c.format === 'video' && <Pick label="Length" value={c.seconds} options={[...new Set([...LENGTHS, c.seconds])].sort((a, b) => a - b).map((n) => [n, lengthName(n)] as const)} onChange={(seconds) => edit({ seconds })} />}</div>
        {!more ? <button type="button" className="btn ghost" onClick={() => setMore(true)}>More about this channel</button> : <>
          <label>Description<textarea rows={2} maxLength={1000} value={c.about} onChange={(e) => edit({ about: e.target.value })} /></label>
          <label>Niche<input maxLength={300} value={c.niche} onChange={(e) => edit({ niche: e.target.value })} /></label><label>Tone of voice<input maxLength={200} value={c.tone} onChange={(e) => edit({ tone: e.target.value })} /></label>
          <WordsInput id="ch-pillars" label="Content pillars" value={c.pillars} onChange={(pillars) => edit({ pillars })} max={20} /><WordsInput id="ch-avoid" label="Never suggest" value={c.avoid} onChange={(avoid) => edit({ avoid })} max={40} hint="Anything that mentions these is left out." />
          <label>Look<textarea rows={2} maxLength={1000} value={c.look} placeholder="Flat stickman drawings on warm paper" onChange={(e) => edit({ look: e.target.value })} /></label><WordsInput id="ch-colours" label="Colours" value={c.palette} onChange={(palette) => edit({ palette })} max={8} /><label>Recurring characters<input maxLength={1000} value={c.characters} onChange={(e) => edit({ characters: e.target.value })} /></label>
          <fieldset><legend>Also for viewers in</legend><div className="toggles">{REGIONS.filter((r) => r.id !== c.country).map((r) => <button type="button" key={r.id} className="toggle" aria-pressed={c.alsoFor.includes(r.id)} onClick={() => edit({ alsoFor: c.alsoFor.includes(r.id) ? c.alsoFor.filter((x) => x !== r.id) : [...c.alsoFor, r.id] })}>{r.name}</button>)}</div></fieldset>
          <div className="row"><label>Ideas a day, at most<input type="number" min={0} max={30} value={c.perDay} onChange={(e) => edit({ perDay: Math.max(0, Math.min(30, Math.round(Number(e.target.value)))) })} /></label><label>Posts a week you aim for<input type="number" min={0} max={70} value={c.perWeek} onChange={(e) => edit({ perWeek: Math.max(0, Math.min(70, Math.round(Number(e.target.value)))) })} /></label></div>
          <Tick on={c.faceless} onChange={(faceless) => edit({ faceless })}>Nobody appears on camera</Tick>
          <label>Put its tasks in<select value={c.projectId || ''} onChange={(e) => edit({ projectId: e.target.value || null })}><option value="">Inbox</option>{projects.filter((p) => !p.deletedAt && !p.archived).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          {!!s?.accounts.length && <fieldset><legend>Accounts it posts to</legend><div className="ri-accs">{s.accounts.map((a) => <Tick key={a.id} on={c.accounts.includes(a.id)} onChange={(on) => edit({ accounts: on ? [...c.accounts, a.id] : c.accounts.filter((x) => x !== a.id) })}><Badge p={a.platform} /> {a.name}<span className="sr-only"> on {platformName(a.platform)}</span></Tick>)}</div><p className="small muted">Its results come from these, and drafts go to them.</p></fieldset>}
        </>}
        <div className="row"><button className="btn primary" disabled={!!busy || !c.name.trim()}>{busy ? 'Saving…' : channel ? 'Save' : 'Add channel'}</button>{channel && <button type="button" className="btn danger" onClick={() => { const n = d.ideas.filter((i) => i.channelId === c.id).length; if (confirm(`Delete “${c.name}” from Research?${n ? ` Its ${n} ideas, its agents and its reports go too.` : ''} Your social accounts and posts stay.`)) run('del', async () => { await intel.removeChannel(c.id); onClose(); }); }}>Delete</button>}</div>
      </form>
    </Sheet>
  );
}

const EVERY: readonly (readonly [Agent['every'], string])[] = [['data', 'Whenever something new is read'], ['hours', 'Every few hours'], ['day', 'Every day'], ['week', 'Every week'], ['month', 'On the 1st of each month'], ['manual', 'Only when I run it']];
export const describeAgent = (a: Agent) => `${a.every === 'hours' ? (a.hours === 1 ? 'Every hour' : `Every ${a.hours} hours`) : a.every === 'day' ? `Every day at ${a.time}` : a.every === 'week' ? `${WEEKDAYS[a.dow]}s at ${a.time}` : a.every === 'month' ? `The 1st at ${a.time}` : a.every === 'data' ? 'Whenever something new is read' : 'Only when you run it'}`;
export const blankAgent = (channelId: string): Agent => ({ id: newId(), name: '', channelId, jobs: ['trends'], every: 'hours', hours: 6, time: '08:13', dow: 1, minMultiple: 10, minScore: 65, localOnly: false, notify: true, ai: false, on: true, lastAt: null, nextAt: null, lastResult: null });
export function AgentSheet({ d, agent, isNew, onClose }: { d: IntelData; agent: Agent; isNew?: boolean; onClose: () => void }) {
  const [a, set] = useState(agent), [busy, run] = useBusy(), edit = (f: Partial<Agent>) => set((x) => ({ ...x, ...f })), est = d.ai.estimate;
  return (
    <Sheet title={isNew ? 'New agent' : agent.name} onClose={onClose}><form className="builder ri-form" onSubmit={(e) => { e.preventDefault(); run('save', async () => { await intel.saveAgent(a); toast('Saved'); onClose(); }); }}>
      <label>Name<input required maxLength={80} value={a.name} placeholder="Typhoon watch" onChange={(e) => edit({ name: e.target.value })} /></label>
      <Pick label="For" value={a.channelId} options={d.channels.map((c) => [c.id, c.name] as const)} onChange={(channelId) => edit({ channelId })} />
      <fieldset><legend>What it does</legend>{(Object.keys(AGENT_JOBS) as AgentJob[]).map((j) => <Tick key={j} on={a.jobs.includes(j)} onChange={(on) => edit({ jobs: on ? [...a.jobs, j] : a.jobs.filter((x) => x !== j) })}>{AGENT_JOBS[j]}</Tick>)}</fieldset>
      <Pick label="When" value={a.every} options={EVERY} onChange={(every) => edit({ every })} />
      {a.every === 'hours' && <label>Hours between runs<input type="number" min={1} max={168} value={a.hours} onChange={(e) => edit({ hours: Math.max(1, Math.min(168, Math.round(Number(e.target.value)) || 1)) })} /></label>}
      {['day', 'week', 'month'].includes(a.every) && <div className="row">{a.every === 'week' && <Pick label="Day" value={a.dow} options={WEEKDAYS.map((w, i) => [i, w] as const)} onChange={(dow) => edit({ dow })} />}<label>Time<input type="time" required value={a.time} onChange={(e) => edit({ time: e.target.value })} /></label></div>}
      {(a.jobs.includes('trends') || a.jobs.includes('gaps')) && <label>Tell me about openings scoring at least<input type="number" min={0} max={100} value={a.minScore} onChange={(e) => edit({ minScore: Math.max(0, Math.min(100, Math.round(Number(e.target.value)))) })} /></label>}
      {a.jobs.includes('creators') && <Pick label="Tell me about posts at least" value={a.minMultiple} options={[...new Set([2, 5, 10, 25, 50, 100, a.minMultiple])].sort((x, y) => x - y).map((n) => [n, `${n}× their usual`] as const)} onChange={(minMultiple) => edit({ minMultiple })} />}
      <Tick on={a.localOnly} onChange={(localOnly) => edit({ localOnly })}>Only subjects from the channel’s home country</Tick><Tick on={a.notify} onChange={(notify) => edit({ notify })}>Send a notification</Tick>
      {a.jobs.includes('ideas') && <Tick on={a.ai} onChange={(ai) => edit({ ai })}>Write full scripts with my AI provider. {!d.ai.providers.length ? 'None is set up, so this does nothing yet.' : est ? `At most US$${est.toFixed(est < 0.01 ? 4 : 2)} each, inside your limits.` : 'Free with your first provider.'}</Tick>}
      <div className="row"><button className="btn primary" disabled={!!busy || !a.name.trim() || !a.jobs.length}>Save</button>{!isNew && <button type="button" className="btn danger" onClick={() => { if (confirm(`Delete the agent “${agent.name}”?`)) run('del', async () => { await intel.removeAgent(a.id); onClose(); }); }}>Delete</button>}</div>
    </form></Sheet>
  );
}
