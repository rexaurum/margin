// Social Studio for assistants (Claude, ChatGPT). An address like /mcp/… works as
// a password, so nothing here can publish or schedule: only read, add a video to the
// library, and leave posts that wait for the person's own tap in Margin.

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { audience, bestTags, bestTimes, contentIdeas, describeSlot, emptySocial, engagement, growth, instantToLocal, isValidDate, localToInstant, PLATFORM, platformName, socialName, todayIn, topItems, addDays, totals, type SocialAccount } from '@margin/shared';
import type { User } from '../auth';
import type { Social } from './index';

const text = (s: string) => ({ content: [{ type: 'text' as const, text: s }] });
const fail = (s: string) => ({ ...text(s), isError: true });
const NOTE = 'Nothing goes out from here: with a date, the post waits in Margin for the user’s one-tap approval, and is sent at that time only after it.';

export function socialTools(server: McpServer, social: Social, user: User, baseUrl: string) {
  const a = social.assistant, when = (iso: string) => { const l = instantToLocal(Date.parse(iso), user.tz); return `${l.date} ${l.time}`; };
  const line = (x: SocialAccount) => `${x.name} on ${platformName(x.platform)} · id:${x.id} · caption limit ${PLATFORM[x.platform].text}${x.followers != null ? ` · ${x.followers} followers` : ''}${x.status !== 'ok' ? ' · needs connecting again' : ''}${x.paused ? ' · paused' : ''}`;

  server.registerTool('social_overview', {
    title: 'Social Studio overview', description: 'The user’s connected social accounts (with ids), brands, scheduled posts, drafts and recent results. Read this before drafting posts.', inputSchema: {}, annotations: { readOnlyHint: true },
  }, async () => {
    const o = a.overview(user.id), show = (s: string[]) => o.posts.filter((p) => s.includes(p.status)).map((p) => `- ${p.scheduledAt ? when(p.scheduledAt) : 'no time'} · ${p.status} · ${socialName(p)} · ${p.accounts.map((i) => o.accounts.find((x) => x.id === i)?.name).filter(Boolean).join(', ')}`);
    return text([`Time zone: ${user.tz}`, `Accounts:\n${o.accounts.map((x) => `- ${line(x)}`).join('\n') || '- none connected yet'}`, o.brands.length ? `Brands: ${o.brands.map((b) => `${b.name}${b.tags ? ` (usual hashtags: ${b.tags})` : ''}`).join('; ')}` : '', `Scheduled:\n${show(['scheduled', 'publishing']).join('\n') || '- nothing'}`, (() => { const w = o.posts.filter((p) => p.status === 'draft' && p.by === 'assistant' && p.scheduledAt && Date.parse(p.scheduledAt) > Date.now()); return w.length ? `Waiting for the user’s OK (also listed under drafts): ${w.length}. They approve at ${baseUrl}/studio/approve` : ''; })(), `Drafts:\n${show(['draft']).join('\n') || '- none'}`, `Recent:\n${show(['posted', 'partial', 'failed', 'missed']).slice(0, 15).join('\n') || '- none'}`].filter(Boolean).join('\n\n'));
  });

  server.registerTool('social_insights', {
    title: 'Social media results', description: 'What the platforms reported for the user’s accounts: totals, follower change, best posts, hashtags and times that did better than usual, and ideas with the evidence behind them. Missing numbers mean the platform doesn’t report them.', inputSchema: { days: z.number().int().min(7).max(120).default(30) }, annotations: { readOnlyHint: true },
  }, async ({ days }) => {
    const d = a.insights(user.id), today = todayIn(user.tz), from = addDays(today, -days), items = d.items.filter((i) => instantToLocal(Date.parse(i.at), user.tz).date >= from), t = totals(items), times = bestTimes(d.items, user.tz);
    if (!d.items.length) return text('No results have been read yet. They appear a few hours after an account is connected.');
    return text([
      `Last ${days} days: ${t.posts} posts, ${t.views ?? 'unknown'} views, ${t.engagement ?? 'unknown'} likes, comments, shares and saves.`,
      `Followers:\n${d.accounts.map((x) => { const g = growth(d.followers, x.id, from, today); return `- ${x.name} on ${platformName(x.platform)}: ${g ? `${g.now}${g.change != null ? ` (${g.change >= 0 ? '+' : ''}${g.change} since ${g.since})` : ''}` : 'unknown'}`; }).join('\n')}`,
      `Best posts:\n${topItems(items, 8).map(({ item, lift }) => `- ${item.text.replace(/\s+/g, ' ').slice(0, 120) || '(no caption)'} · ${platformName(item.platform)} · ${audience(item.metrics) ?? '?'} views, ${engagement(item.metrics) ?? '?'} engagement${lift ? ` · ${lift.toFixed(1)}x usual` : ''}`).join('\n')}`,
      `Good times: ${times.ideas.map((x) => `${describeSlot(x)} (${x.posts} posts)`).join('; ') || `none stands out yet (${times.from} usable posts)`}`,
      `Hashtags: ${bestTags(d.items).map((x) => `${x.tag} (${x.lift.toFixed(1)}x, ${x.posts} posts)`).join(', ') || 'not enough data yet'}`,
      `Ideas:\n${contentIdeas(d.items, d.accounts, today, user.tz).map((x) => `- ${x.text} (${x.why})`).join('\n') || '- none yet'}`,
    ].join('\n\n'));
  });

  server.registerTool('add_social_video', {
    title: 'Add a video to Margin', description: 'Put a video you can read as a file (one you made, or one the user attached) into the user’s Margin library, so a post can use it. Returns a one-time address; upload the file to it from your own shell with curl, then pass the media id to draft_social_post. Use it once per video. It publishes nothing.',
    inputSchema: { file_name: z.string().min(1).max(160).describe('A short name the user will recognise, such as “Lola at ang robot.mp4”'), size_bytes: z.number().int().positive().describe('The exact size of the file, from stat or wc -c') },
  }, async (x) => {
    const mime = /\.mov$/i.test(x.file_name) ? 'video/quicktime' : 'video/mp4', r = a.invite(user.id, { name: x.file_name, mime, size: x.size_bytes });
    if ('error' in r) return fail(r.error);
    const url = `${baseUrl}${r.path}`;
    return text(`Media id: ${r.id}\nThe address takes this one file and ends in an hour. Put your file’s path in place of FILE.\n\n1. Upload it:\ncurl -sS -T FILE "${url}"\n\n2. Add a still, so the user can recognise it (skip this if ffmpeg isn’t there):\nffmpeg -y -loglevel error -ss 1 -i FILE -frames:v 1 -vf "scale=480:-2" still.jpg && curl -sS -T still.jpg "${url}/still"\n\nIt worked when the answer says "ready":true. If a "note" comes back, tell the user. If the upload was cut off, curl -sS "${url}" says how many bytes arrived (got); carry on with: tail -c +$((GOT+1)) FILE | curl -sS -T - "${url}?at=GOT"\n\nIf curl can’t reach Margin from your shell, tell the user their network settings for code don’t allow ${new URL(baseUrl).host}. They can add the video in Margin instead.`);
  });

  server.registerTool('draft_social_post', {
    title: 'Draft a social post', description: `Save a social media draft in Margin: captions, hashtags, videos, a different caption per account, and a time. ${NOTE} Use social_overview first for account ids, and add_social_video first for a video file. Make one post per video. Ask the user, don’t guess, whether a YouTube video is made for kids. Write in the user’s own voice and never invent facts.`,
    inputSchema: {
      text: z.string().max(20_000).describe('The caption shared by all accounts, without hashtags'), hashtags: z.string().max(1000).optional(), title: z.string().max(100).optional().describe('YouTube or Pinterest title'), link: z.string().url().optional(),
      account_ids: z.array(z.string()).max(30).default([]), per_account: z.array(z.object({ account_id: z.string(), text: z.string().max(20_000), hashtags: z.string().max(1000).optional() })).max(30).optional().describe('Different wording for some accounts'),
      suggested_date: z.string().optional().describe('YYYY-MM-DD in the user’s time zone'), suggested_time: z.string().regex(/^\d\d:\d\d$/).optional().describe('HH:MM, 24-hour. 18:00 if left out'),
      media_ids: z.array(z.string()).max(10).optional().describe('From add_social_video, once it answered ready'),
      youtube_privacy: z.enum(['public', 'unlisted', 'private']).optional().describe('public if left out. private means only the user can see it'), made_for_kids: z.boolean().optional().describe('YouTube requires this. Only what the user told you'),
      ai_generated: z.boolean().optional().describe('True if it shows realistic people, places or events that AI made or changed. Adds the platforms’ AI label where they have one'),
    },
  }, async (x) => {
    const mine = new Set(a.overview(user.id).accounts.map((i) => i.id)), bad = [...x.account_ids, ...(x.per_account || []).map((p) => p.account_id)].filter((i) => !mine.has(i));
    if (bad.length) return fail(`No account with id ${bad.join(', ')}. Call social_overview for the list.`);
    if (x.suggested_date && !isValidDate(x.suggested_date)) return fail('suggested_date must be YYYY-MM-DD');
    const at = x.suggested_date ? new Date(localToInstant(x.suggested_date, x.suggested_time || '18:00', user.tz)).toISOString() : null;
    if (at && Date.parse(at) < Date.now()) return fail('That time has passed. Suggest a later one.');
    const media = [...new Set(x.media_ids || [])], have = new Map(a.media(user.id, media).map((m) => [m.id, m])), lost = media.filter((m) => !have.get(m)?.ready);
    if (lost.length) return fail(`${lost.join(', ')} ${have.has(lost[0]) ? 'hasn’t finished uploading, or has been cleared' : 'isn’t in the library'}. Use add_social_video, and wait for ready.`);
    const start = emptySocial(), p = a.draft(user.id, { media, youtube: { ...start.youtube, privacy: x.youtube_privacy || 'public', kids: x.made_for_kids ?? null }, ai: !!x.ai_generated, text: x.text, tags: x.hashtags || '', title: x.title || '', link: x.link || '', accounts: [...new Set([...x.account_ids, ...(x.per_account || []).map((i) => i.account_id)])], per: Object.fromEntries((x.per_account || []).map((i) => [i.account_id, { text: i.text, ...(i.hashtags !== undefined ? { tags: i.hashtags } : {}) }])) }, at, user.tz);
    const todo = a.problems(user.id, p).map((i) => i.text);
    return text(`Saved a draft${at ? ` for ${when(at)}` : ''}: ${socialName(p)}\n${baseUrl}/studio/${p.id}\n${at ? `It’s waiting for the user’s OK at ${baseUrl}/studio/approve and won’t go out without it. Margin sends them a notification.` : 'It has no time yet, so it sits in their drafts.'}${todo.length ? `\nStill to sort out: ${todo.join(' ')}` : ''}`);
  });
}
