import { useState } from 'react';
import { emptySocial, formatDay, formatTime, isValidDate, localToInstant, parseTags, PLATFORM, platformName, todayIn, topItems, type SocialContent, type SocialItem } from '@margin/shared';
import { settings, toast } from '../../data/store';
import { studio, type StudioData, type Writing } from '../../data/social';
import { AccountPicker } from './Composer';
import { Badge, newId, plural, say, Sheet } from './common';

const TASKS: [string, string][] = [['captions', 'Three captions'], ['platforms', 'Fit each account'], ['hashtags', 'Hashtags'], ['video', 'Video title and description']];

export function WritingHelp({ c, d, items, onClose, onUse }: { c: SocialContent; d: StudioData; items: SocialItem[]; onClose: () => void; onUse: (f: Partial<SocialContent> | ((c: SocialContent) => Partial<SocialContent>)) => void }) {
  const [hint, setHint] = useState(''), [busy, setBusy] = useState(''), [got, setGot] = useState<Writing | null>(null);
  const chosen = c.accounts.map((id) => d.accounts.find((a) => a.id === id)).filter((a): a is StudioData['accounts'][number] => !!a);
  const ask = async (task: string) => { setBusy(task); setGot(null); try { setGot(await studio.ask(task, c, hint)); } catch (e) { say(e); } finally { setBusy(''); } };
  const use = (f: Parameters<typeof onUse>[0], text = 'Added to your post') => { onUse(f); toast(text); };
  // the same request for an assistant that's connected to Margin
  const prompt = `Help me with a social media post in Margin.\n\n${c.text.trim() ? `My draft:\n${c.text.trim()}\n\n` : ''}${chosen.length ? `Accounts: ${chosen.map((a) => `${a.name} on ${platformName(a.platform)} (${PLATFORM[a.platform].text} characters)`).join(', ')}\n\n` : ''}${topItems(items, 3).length ? `These did best for me:\n${topItems(items, 3).map((x) => `- ${x.item.text.replace(/\s+/g, ' ').slice(0, 120)}`).join('\n')}\n\n` : ''}${hint.trim() ? `${hint.trim()}\n\n` : ''}Read social_overview and social_insights first. Suggest a caption for each account with hashtags, in the same language and voice as my draft, then save it with draft_social_post. Don’t invent facts.`;
  return (
    <Sheet title="Writing help" onClose={onClose}>
      <div className="builder" style={{ marginTop: 4 }}><label>Anything to keep in mind?<input value={hint} maxLength={2000} placeholder="Funny, in Taglish, for parents" onChange={(e) => setHint(e.target.value)} /></label>
        {d.ai ? <div className="row">{TASKS.map(([k, l]) => <button key={k} className="btn" disabled={!!busy || (k === 'platforms' && !chosen.length)} onClick={() => ask(k)}>{busy === k ? 'Writing…' : l}</button>)}</div>
          : <><p className="small">Ask Claude or ChatGPT, which can read your results and save a draft here through your Margin connection. It costs nothing extra.</p><button className="btn primary" onClick={() => navigator.clipboard.writeText(prompt).then(() => toast('Copied. Paste it to your assistant.'), () => toast('Copying was blocked by the browser.'))}>Copy a request for your assistant</button><p className="muted small">To get suggestions right here instead, add an Anthropic key in Accounts → Writing help.</p></>}
      </div>
      {got && <div className="st-got" aria-live="polite">
        {got.captions?.map((t) => <div key={t} className="st-idea"><p>{t}</p><button className="btn" onClick={() => use({ text: t })}>Use this</button></div>)}
        {got.platforms && <>{got.platforms.map((p) => { const a = d.accounts.find((x) => x.id === p.accountId)!; return <div key={p.accountId} className="st-idea"><p className="small"><Badge p={a.platform} /> {a.name}</p><p>{p.text}{p.tags && <><br /><span className="pv-tag">{parseTags(p.tags).join(' ')}</span></>}</p><button className="btn" onClick={() => use((x) => ({ per: { ...x.per, [p.accountId]: { ...x.per[p.accountId], text: p.text, tags: p.tags } } }))}>Use this</button></div>; })}<button className="btn primary" onClick={() => use((x) => ({ per: { ...x.per, ...Object.fromEntries(got.platforms!.map((p) => [p.accountId, { ...x.per[p.accountId], text: p.text, tags: p.tags }])) } }), 'Added for each account')}>Use all of them</button></>}
        {got.hashtags && <div className="st-idea"><p className="pv-tag">{parseTags(got.hashtags.join(' ')).join(' ')}</p><button className="btn" onClick={() => use((x) => ({ tags: parseTags(`${x.tags} ${got.hashtags!.join(' ')}`).join(' ') }))}>Add these</button></div>}
        {got.title && <div className="st-idea"><p><b>{got.title}</b><br />{got.description}</p><button className="btn" onClick={() => use({ title: got.title!, text: got.description || c.text })}>Use both</button></div>}
        <p className="muted small">Written by Claude from what you gave it. Check facts and names before you post.</p>
      </div>}
    </Sheet>
  );
}

/** ideas for the next two weeks, saved as drafts on the calendar */
export function PlanAhead({ d, onClose }: { d: StudioData; onClose: () => void }) {
  const [hint, setHint] = useState(''), [accounts, setAccounts] = useState<string[]>([]), [busy, setBusy] = useState(false), [plan, setPlan] = useState<NonNullable<Writing['plan']> | null>(null), [off, setOff] = useState<Set<number>>(new Set());
  const tz = settings.tz, at = (x: { date: string; time: string }) => localToInstant(x.date, x.time, tz), fits = (x: { date: string; time: string }) => isValidDate(x.date) && /^([01]\d|2[0-3]):[0-5]\d$/.test(x.time) && at(x) > Date.now();
  const ask = async () => { setBusy(true); try { const r = await studio.ask('plan', { ...emptySocial(), accounts }, hint); setPlan((r.plan || []).filter(fits)); setOff(new Set()); } catch (e) { say(e); } finally { setBusy(false); } };
  const keep = async () => { const l = plan!.filter((_, i) => !off.has(i)); setBusy(true); try { await studio.bulk(l.map((x) => ({ id: newId(), content: { ...emptySocial(), accounts, text: x.caption }, at: new Date(at(x)).toISOString(), draft: true })), tz); toast(`${plural(l.length, 'draft')} added to your calendar`); onClose(); } catch (e) { say(e); } finally { setBusy(false); } };
  const prompt = `Plan my social media for the next two weeks in Margin.\n\n${hint.trim() ? `${hint.trim()}\n\n` : ''}Read social_overview and social_insights first. Suggest about 7 posts that build on what did best, at times that did well, on days that aren’t taken. Show me the list, and once I agree, save each one with draft_social_post and its suggested date and time. Don’t invent facts.`;
  return (
    <Sheet title="Plan the next two weeks" onClose={onClose}>
      <div className="builder" style={{ marginTop: 4 }}><label>What’s coming up?<input value={hint} maxLength={2000} placeholder="New episode on Thursday, Sinulog later in January" onChange={(e) => setHint(e.target.value)} /></label></div>
      {d.ai ? <div className="pub-form" style={{ marginTop: 14 }}><AccountPicker d={d} chosen={accounts} onChange={setAccounts} /><button className="btn primary" disabled={busy} onClick={ask}>{busy && !plan ? 'Planning…' : plan ? 'Suggest again' : 'Suggest posts'}</button></div>
        : <div style={{ marginTop: 14 }}><p className="small">Your connected assistant can plan this from your results, and save drafts straight to this calendar.</p><button className="btn primary" onClick={() => navigator.clipboard.writeText(prompt).then(() => toast('Copied. Paste it to your assistant.'), () => toast('Copying was blocked by the browser.'))}>Copy a request for your assistant</button></div>}
      {plan && <div className="st-got">{plan.length ? <>{plan.map((x, i) => <label key={i} className="st-idea st-choice"><input type="checkbox" checked={!off.has(i)} onChange={() => setOff((s) => { const n = new Set(s); n.has(i) ? n.delete(i) : n.add(i); return n; })} /><span><b>{formatDay(x.date, todayIn(tz), { long: true })}, {formatTime(x.time)}</b><br />{x.caption}<br /><span className="muted small">{x.why}</span></span></label>)}<button className="btn primary" disabled={busy || off.size === plan.length} onClick={keep}>Add as drafts</button></> : <p className="muted">No usable suggestions came back. Try again with a bit more detail.</p>}</div>}
    </Sheet>
  );
}
