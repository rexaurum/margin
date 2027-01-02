import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { formatDay, todayIn, type Report, type ReportItem } from '@margin/shared';
import { settings, toast } from '../../../data/store';
import { intel, type IntelData } from '../../../data/intel';
import { I } from '../../../ui/icons';
import { Menu } from '../../../ui/Menu';
import { ChannelSheet } from './Channel';
import { ago, IdeaRow, Research, useAsync, useBusy, type Ctx } from './parts';

export const TodayPage = () => <Research bare={(d) => <Start d={d} />}>{(x) => <Today key={x.c.id} {...x} />}</Research>;

function Start({ d }: { d: IntelData }) {
  const [open, setOpen] = useState<{ name: string; accounts: string[] } | null>(null);
  return (
    <div className="ri-start"><h2>What should you make next?</h2><p>Tell Margin about one of your channels. It reads public trends and news for you, scores what fits, and shows its reasons.</p>
      {d.suggestions.length > 0 && <><p className="small muted">From your connected accounts</p><div className="tiles">{d.suggestions.map((s) => <button key={s.accounts[0]} className="ri-pickc" onClick={() => setOpen(s)}><b>{s.name}</b><span className="small muted">{s.accounts.length} {s.accounts.length === 1 ? 'account' : 'accounts'}</span></button>)}</div></>}
      <button className={`btn${d.suggestions.length ? '' : ' primary'}`} onClick={() => setOpen({ name: '', accounts: [] })}><I.plus width={17} height={17} /> {d.suggestions.length ? 'Another channel' : 'Add a channel'}</button>
      <p className="small muted">The sources are free and public. Nothing is ever posted from here.</p>{open && <ChannelSheet d={d} start={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

// the report's sections, under the question each one answers
const ASK: [string, string[]][] = [['What should I make today?', ['What to make', 'Act soon']], ['What’s trending now?', ['Emerging', 'Fastest growing anywhere', 'Creators breaking out']], ['What’s likely next?', ['Coming up', 'Gaps']], ['How should I make it?', ['Formats working for creators you watch', 'When to post', 'Ready to produce']], ['What should I improve?', ['How recent ones did', 'This week', 'Next steps']]];
const Item = ({ i }: { i: ReportItem }) => { const to = i.ideaId ? `/studio/research/ideas/${i.ideaId}` : i.topicId ? `/studio/research/discover?topic=${encodeURIComponent(i.topicId)}` : null; return <li>{to ? <Link to={to}>{i.title}</Link> : i.url ? <a href={i.url} target="_blank" rel="noreferrer">{i.title}</a> : <b>{i.title}</b>}{i.why && <span className="small muted">{i.why}</span>}</li>; };
const Section = ({ s }: { s: Report['sections'][0] }) => <section><h3>{s.title}</h3>{s.note && <p className="small muted">{s.note}</p>}{s.items.length > 0 && <ul className="ri-items">{s.items.map((i, n) => <Item key={n} i={i} />)}</ul>}</section>;

function Today({ d, c, offline }: Ctx) {
  const nav = useNavigate(), today = todayIn(settings.tz), [busy, run] = useBusy(), [note, setNote] = useState(''), r = d.reports.find((x) => x.channelId === c.id && x.kind === 'daily' && x.sections.length), fresh = d.alerts.filter((a) => !a.seen);
  const ideas = d.ideas.filter((i) => i.channelId === c.id && i.stage === 'discovered' && i.score).sort((a, b) => b.createdAt.slice(0, 10).localeCompare(a.createdAt.slice(0, 10)) || (b.score!.opportunity ?? 0) - (a.score!.opportunity ?? 0)), read = d.sources.filter((s) => s.on && s.okAt), on = d.sources.filter((s) => s.on), last = read.map((s) => s.okAt!).sort().pop();
  const suggest = () => run('ideas', async () => { const x = await intel.recommend(c.id); setNote(x.note); toast(x.made.length ? `${x.made.length} new ${x.made.length === 1 ? 'idea' : 'ideas'}` : 'Nothing new right now'); });
  const write = () => run('report', async () => { await intel.makeReport(c.id, 'daily'); toast('Report written'); }), toNote = (x: Report) => run('note', async () => { const n = await intel.reportNote(x.id); toast('Saved as a note'); nav(`/notes/${n.noteId}`); });
  const find = (name: string) => r?.sections.find((s) => s.title === name);
  return (
    <div className="dash ri-today">
      {fresh.length > 0 && <section className="ri-alerts" aria-label="New alerts"><div className="lbl"><h2>New</h2><button className="btn small ghost" disabled={!!busy || offline} onClick={() => run('seen', intel.seen)}>Mark all as seen</button></div><ul>{fresh.slice(0, 5).map((a) => <li key={a.id}><Link to={a.url}>{a.title}</Link><span className="small muted">{a.body.replace(/\.$/, '')} · {ago(a.at)}</span></li>)}</ul>{fresh.length > 5 && <p className="small muted">and {fresh.length - 5} more</p>}</section>}
      <section><div className="lbl"><h2 className="ri-q">What should I make today?</h2><button className="btn small" disabled={!!busy || offline} onClick={suggest}>{busy === 'ideas' ? 'Looking…' : 'Suggest more'}</button></div>
        {ideas.length ? <ul className="pub-list">{ideas.slice(0, Math.max(5, c.perDay)).map((i) => <IdeaRow key={i.id} i={i} d={d} />)}</ul> : <p className="muted">{read.length < on.length / 2 ? `Margin is reading its sources for the first time (${read.length} of ${on.length} so far). Ideas come after that.` : note || 'No new suggestions waiting. Press “Suggest more”, or look around in Discover.'}</p>}
        {ideas.length > 0 && note && <p className="small muted">{note}</p>}
        {find('Act soon') && <Section s={find('Act soon')!} />}</section>
      {r ? <>{ASK.slice(1).map(([q, names]) => { const l = names.map(find).filter((s): s is Report['sections'][0] => !!s); return l.length > 0 && <div key={q}><h2 className="ri-q">{q}</h2><div className="dash-grid">{l.map((s) => <Section key={s.title} s={s} />)}</div></div>; })}
        <div className="row ri-foot"><span className="small muted">Report from {formatDay(r.date, today)}. Sources last read {last ? ago(last) : 'never'}. Scores are estimates from public signals, not promises.</span><button className="btn" disabled={!!busy || offline} onClick={write}>{busy === 'report' ? 'Writing…' : 'Write it again'}</button><button className="btn" disabled={!!busy || offline} onClick={() => toNote(r)}>Save as a note</button>
          <Menu label="Other reports"><button onClick={() => run('w', async () => { const x = await intel.makeReport(c.id, 'weekly'); nav(`/studio/research/reports/${x.report.id}`); })}>Weekly results</button><button onClick={() => run('m', async () => { const x = await intel.makeReport(c.id, 'monthly'); nav(`/studio/research/reports/${x.report.id}`); })}>Monthly results</button><button onClick={() => nav('/studio/research/reports')}>Earlier reports</button></Menu></div></>
        : <div className="empty"><p>Your report is written each morning. You can have one now.</p><button className="btn primary" disabled={!!busy || offline} onClick={write}>{busy === 'report' ? 'Writing…' : 'Write today’s report'}</button></div>}
    </div>
  );
}

export const ReportsPage = () => <Research>{({ d, c }) => { const l = d.reports.filter((r) => r.channelId === c.id); return <><h2 className="ri-q">Reports</h2>{l.length ? <ul className="pub-list">{l.map((r) => <li key={r.id}><Link to={`/studio/research/reports/${r.id}`}><span className="grow"><span className="title">{{ daily: 'Daily research', weekly: 'Weekly results', monthly: 'Monthly results' }[r.kind]}</span><span className="muted small">{formatDay(r.date, todayIn(settings.tz))}</span></span></Link></li>)}</ul> : <p className="empty">No reports yet.</p>}</>; }}</Research>;
export const ReportPage = () => { const { id = '' } = useParams(); return <Research>{({ d }) => <One id={id} d={d} />}</Research>; };
function One({ id, d }: { id: string; d: IntelData }) {
  const nav = useNavigate(), [busy, run] = useBusy(), here = d.reports.find((r) => r.id === id && r.sections.length), { v, error } = useAsync(async () => here || (await intel.report(id)).report, [id, here?.createdAt]), r = here || v;
  if (!r) return <p className="empty" role="status">{error || 'Loading…'}</p>;
  return <div className="dash"><div className="lbl"><h2 className="ri-q">{d.channels.find((c) => c.id === r.channelId)?.name}: {{ daily: 'research', weekly: 'weekly results', monthly: 'monthly results' }[r.kind]}, {formatDay(r.date, todayIn(settings.tz))}</h2></div><div className="dash-grid">{r.sections.map((s) => <Section key={s.title} s={s} />)}</div><div className="row ri-foot"><button className="btn" disabled={!!busy} onClick={() => run('note', async () => { const n = await intel.reportNote(r.id); nav(`/notes/${n.noteId}`); })}>Save as a note</button><button className="btn ghost" onClick={() => print()}>Print</button></div></div>;
}
