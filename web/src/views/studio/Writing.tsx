import { useState } from 'react';
import { parseTags, PLATFORM, platformName, topItems, type SocialContent, type SocialItem } from '@margin/shared';
import { toast } from '../../data/store';
import { studio, type StudioData, type Writing } from '../../data/social';
import { Badge, say, Sheet } from './common';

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
